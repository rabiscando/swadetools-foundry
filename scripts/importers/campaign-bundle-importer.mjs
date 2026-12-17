import { isCampaignMaster } from '../api/swadetools-client.mjs';
import { MODULE_ID } from '../constants.mjs';

function assertCampaignMasterPermission(campaign, client, actionLabel = 'importar conteúdos do mundo') {
  if (campaign?.currentUserIsGm === false) {
    throw new Error(`Acesso negado: apenas o Mestre deste mundo no SWADEtools pode ${actionLabel}.`);
  }
  const activeUsername = client?.getCurrentUsername?.() || '';
  if (campaign && (campaign.gmUsername || activeUsername) && !isCampaignMaster(campaign, activeUsername)) {
    throw new Error(`Acesso negado: apenas o Mestre deste mundo no SWADEtools pode ${actionLabel}.`);
  }
}
import { convertToSwadeActor } from '../converters/actor-converter.mjs';
import { ItemHydrator, normalizeLookupKey } from '../converters/item-hydrator.mjs';
import { parseIntValue, slugify } from '../converters/utils.mjs';
import {
  convertCampaignAudioToPlaylist,
  convertCampaignOverviewToJournal,
  convertChapterToJournal,
  convertEncounterToJournal,
  convertWorldMapToSceneAndJournal,
  extractPlannerTree,
} from '../converters/world-converter.mjs';
import { DocumentImporter } from './document-importer.mjs';

const BESTIARY_SOURCES_TYPES = [
  'bestiary',
  'skills',
  'edges',
  'hindrances',
  'powers',
  'equipment',
  'abilities',
  'races',
];

function collectMonsterSources(monsters = [], campaign = {}) {
  const sources = new Set(['swade']);
  if (campaign.setting) sources.add(String(campaign.setting).toLowerCase());
  for (const s of campaign.activeSources || []) {
    if (s) sources.add(String(s).toLowerCase());
  }
  for (const m of monsters || []) {
    if (m?.source) sources.add(String(m.source).toLowerCase());
  }
  return Array.from(sources);
}

export async function resolveEncounterActors(
  monsters = [],
  campaign = {},
  {
    client,
    baseUrl,
    conflictPolicy = 'update',
    existingActors = () => (globalThis.game?.actors ? Array.from(globalThis.game.actors) : []),
    upsertFn = (docName, colKey, data, opts) => DocumentImporter.upsertWorldDocument(docName, colKey, data, opts),
  } = {}
) {
  const actorLookup = new Map();
  const list = Array.isArray(monsters) ? monsters.filter((m) => m && m.name) : [];
  if (!list.length) return { actorLookup, createdOrUpdated: [] };

  const sources = collectMonsterSources(list, campaign);
  const catalogData = client
    ? await client.getCatalogsForSources(sources, BESTIARY_SOURCES_TYPES, { includeHomebrew: true })
    : { byType: {}, homebrew: [] };

  const bestiaryList = catalogData.byType?.bestiary || [];
  const indexes = ItemHydrator.buildIndexes(catalogData);
  const campName = campaign?.name || 'Campanha';
  const currentActors = typeof existingActors === 'function' ? existingActors() : existingActors || [];
  const createdOrUpdated = [];

  for (const entry of list) {
    const rawName = String(entry.name || '').trim();
    if (!rawName) continue;
    const normName = normalizeLookupKey(rawName);
    const normSrc = String(entry.source || campaign?.setting || 'swade').toLowerCase();
    const lookupKey = `${normSrc}::${normName}`;
    if (actorLookup.has(lookupKey)) continue;

    // 1. Check already existing world Actor by exact name first
    const existingInWorld = currentActors.find(
      (a) => normalizeLookupKey(a.name) === normName && a.type === 'npc'
    );
    if (existingInWorld && conflictPolicy === 'skip') {
      actorLookup.set(lookupKey, existingInWorld);
      actorLookup.set(normName, existingInWorld);
      continue;
    }

    // 2. Match against bestiary catalogs (source-specific first, then any source)
    const match =
      bestiaryList.find(
        (b) => normalizeLookupKey(b.name) === normName && String(b.source || '').toLowerCase() === normSrc
      ) ||
      bestiaryList.find((b) => normalizeLookupKey(b.name) === normName) ||
      null;

    if (!match && existingInWorld) {
      actorLookup.set(lookupKey, existingInWorld);
      actorLookup.set(normName, existingInWorld);
      continue;
    }

    const rawNpc = match
      ? ItemHydrator.hydrateActorWithIndexes(
          globalThis.foundry?.utils?.deepClone ? globalThis.foundry.utils.deepClone(match) : { ...match },
          indexes
        )
      : {
          id: `enc_npc_${slugify(rawName)}_${normSrc}`,
          name: rawName,
          type: 'npc',
          isNpc: true,
          wildcard: Boolean(entry.wildcard || entry.wildCard),
          source: normSrc,
          attributes: { agility: 'd6', smarts: 'd6', spirit: 'd6', strength: 'd6', vigor: 'd6' },
          skills: [{ name: 'Lutar', die: 'd6' }, { name: 'Perceber', die: 'd6' }],
        };

    const docData = convertToSwadeActor(rawNpc, 'bestiary', { baseUrl, syncEnabled: false });
    docData.flags[MODULE_ID].sourceId = `enc_npc_${slugify(rawName)}_${normSrc}`;
    docData.flags[MODULE_ID].campaignId = campaign?.id ? String(campaign.id) : null;

    const res = await upsertFn('Actor', 'actors', docData, {
      folderParts: ['SWADEtools', campName, 'Bestiário de Encontros'],
      conflictPolicy,
    });

    if (res?.doc) {
      actorLookup.set(lookupKey, res.doc);
      if (!actorLookup.has(normName)) actorLookup.set(normName, res.doc);
      createdOrUpdated.push(res.doc);
    }
  }

  return { actorLookup, createdOrUpdated };
}

export async function launchEncounterOnTable(
  encounter,
  campaign = {},
  {
    client,
    baseUrl,
    scene = globalThis.canvas?.scene || null,
    combat = globalThis.game?.combat || null,
    CombatClass = globalThis.Combat || globalThis.CONFIG?.Combat?.documentClass,
    uiRef = globalThis.ui,
    actorLookup: providedLookup = null,
  } = {}
) {
  assertCampaignMasterPermission(campaign, client, 'lançar encontros');
  const monsters = Array.isArray(encounter?.monsters) ? encounter.monsters : [];
  if (!monsters.length) {
    return { spawnedTokens: 0, combatantsAdded: 0, message: 'Encontro sem criaturas configuradas.' };
  }

  let actorLookup = providedLookup;
  if (!actorLookup) {
    const resolved = await resolveEncounterActors(monsters, campaign, {
      client,
      baseUrl,
      conflictPolicy: 'skip',
    });
    actorLookup = resolved.actorLookup;
  }

  const spawnPlan = [];
  for (const m of monsters) {
    const qty = parseIntValue(m?.qty ?? m?.quantity, 1, { min: 1, max: 30 });
    const normName = normalizeLookupKey(m?.name || '');
    const normSrc = String(m?.source || campaign?.setting || 'swade').toLowerCase();
    const actorDoc = actorLookup.get(`${normSrc}::${normName}`) || actorLookup.get(normName);
    if (!actorDoc) continue;
    for (let i = 0; i < qty; i++) {
      spawnPlan.push(actorDoc);
    }
  }

  let spawnedTokens = 0;
  const createdTokens = [];
  if (scene && spawnPlan.length && typeof scene.createEmbeddedDocuments === 'function') {
    const gridSize = scene.grid?.size || 100;
    const centerX = Math.round((scene.width || 1920) / 2);
    const centerY = Math.round((scene.height || 1080) / 2);
    const cols = Math.max(1, Math.ceil(Math.sqrt(spawnPlan.length)));

    const tokenPayloads = [];
    for (let i = 0; i < spawnPlan.length; i++) {
      const actorDoc = spawnPlan[i];
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = centerX + (col - Math.floor(cols / 2)) * gridSize;
      const y = centerY + row * gridSize;

      if (typeof actorDoc.getTokenDocument === 'function') {
        const td = await actorDoc.getTokenDocument({ x, y });
        tokenPayloads.push(td.toObject ? td.toObject() : td);
      } else {
        tokenPayloads.push({
          name: actorDoc.name,
          actorId: actorDoc.id,
          x,
          y,
          disposition: -1,
        });
      }
    }

    const resTokens = await scene.createEmbeddedDocuments('Token', tokenPayloads);
    if (Array.isArray(resTokens)) {
      createdTokens.push(...resTokens);
      spawnedTokens = resTokens.length;
    }
  }

  let targetCombat = combat;
  if (!targetCombat && CombatClass?.create) {
    targetCombat = await CombatClass.create({ scene: scene?.id || null });
  }

  let combatantsAdded = 0;
  if (targetCombat && typeof targetCombat.createEmbeddedDocuments === 'function') {
    const combatantPayloads =
      createdTokens.length > 0
        ? createdTokens.map((tok) => ({
            actorId: tok.actorId,
            tokenId: tok.id,
            sceneId: scene?.id || null,
          }))
        : spawnPlan.map((actorDoc, idx) => ({
            actorId: actorDoc.id,
            name: spawnPlan.length > 1 ? `${actorDoc.name} #${idx + 1}` : actorDoc.name,
            sceneId: scene?.id || null,
          }));

    if (combatantPayloads.length) {
      const added = await targetCombat.createEmbeddedDocuments('Combatant', combatantPayloads);
      combatantsAdded = Array.isArray(added) ? added.length : combatantPayloads.length;
    }
    uiRef?.combat?.render?.(true);
  }

  return {
    spawnedTokens,
    combatantsAdded,
    message: `Encontro "${encounter?.name || 'Combate'}": ${spawnedTokens} token(s) na cena e ${combatantsAdded} combatente(s) no rastreador.`,
  };
}

export class CampaignBundleImporter {
  static async importSingleEncounter(encounter, campaign, { client, baseUrl, conflictPolicy = 'update' } = {}) {
    assertCampaignMasterPermission(campaign, client, 'importar encontros');
    const campName = campaign?.name || 'Campanha';
    const { actorLookup, createdOrUpdated } = await resolveEncounterActors(
      encounter?.monsters || [],
      campaign,
      { client, baseUrl, conflictPolicy }
    );
    const journalData = convertEncounterToJournal(encounter, campaign, { baseUrl, actorLookup });
    const jRes = await DocumentImporter.upsertWorldDocument('JournalEntry', 'journal', journalData, {
      folderParts: ['SWADEtools', campName, 'Encontros'],
      conflictPolicy,
    });
    return { actors: createdOrUpdated, actorLookup, journal: jRes.doc, status: jRes.status };
  }

  static _linkSceneNotesToJournalPages(sceneData, journalDoc, fallbackJournalId) {
    const actualJournalId = journalDoc?.id || fallbackJournalId;
    const createdPages = journalDoc?.pages?.contents || Array.from(journalDoc?.pages || []);
    const pageByMarker = new Map();
    for (const p of createdPages) {
      const mId = p.flags?.[MODULE_ID]?.markerId;
      if (mId) pageByMarker.set(String(mId), p.id);
    }
    sceneData.journal = actualJournalId;
    for (const n of sceneData.notes || []) {
      n.entryId = actualJournalId;
      const mId = n.flags?.[MODULE_ID]?.markerId;
      if (mId && pageByMarker.has(String(mId))) n.pageId = pageByMarker.get(String(mId));
    }
    return sceneData;
  }

  static async importSingleChapter(chapter, campaign, { client, baseUrl, conflictPolicy = 'update' } = {}) {
    assertCampaignMasterPermission(campaign, client, 'importar capítulos e histórias');
    const campName = campaign?.name || 'Campanha';
    const encMonsters = [];
    for (const s of chapter.sessions || []) {
      for (const p of s.parts || []) {
        if (p.type === 'encounter' && Array.isArray(p.monsters)) {
          encMonsters.push(...p.monsters);
        }
      }
    }
    const { actorLookup } = await resolveEncounterActors(encMonsters, campaign, {
      client,
      baseUrl,
      conflictPolicy,
    });
    const journalData = convertChapterToJournal(chapter, campaign, { baseUrl, actorLookup });
    const res = await DocumentImporter.upsertWorldDocument('JournalEntry', 'journal', journalData, {
      folderParts: ['SWADEtools', campName, 'História & Capítulos'],
      conflictPolicy,
    });
    return { journal: res.doc, status: res.status };
  }

  static async importSingleWorldEntry(entry, { client, baseUrl, conflictPolicy = 'update' } = {}) {
    const raw = entry?.raw || {};
    const camp = raw._campaign || { id: raw.campaignId, name: entry?.sourceLabel || 'Campanha' };
    assertCampaignMasterPermission(camp, client, 'importar conteúdos secretos do mundo');
    const campName = camp.name || 'Campanha';

    if (entry.category === 'campaignChapters') {
      const res = await this.importSingleChapter(raw, camp, { client, baseUrl, conflictPolicy });
      return { status: res.status || 'created', doc: res.journal };
    }
    if (entry.category === 'campaignEncounters') {
      const res = await this.importSingleEncounter(raw, camp, { client, baseUrl, conflictPolicy });
      return { status: res.status || 'created', doc: res.journal };
    }
    if (entry.category === 'campaignOverview') {
      const docData = convertCampaignOverviewToJournal(camp, raw._gmTools || {}, { baseUrl });
      return DocumentImporter.upsertWorldDocument('JournalEntry', 'journal', docData, {
        folderParts: ['SWADEtools', campName],
        conflictPolicy,
      });
    }
    if (entry.category === 'campaignMapScene') {
      const mapDocs = convertWorldMapToSceneAndJournal(camp, { baseUrl });
      if (!mapDocs) throw new Error('Mapa sem imagem configurada nesta campanha.');
      const jRes = await DocumentImporter.upsertWorldDocument('JournalEntry', 'journal', mapDocs.journal, {
        folderParts: ['SWADEtools', campName],
        conflictPolicy,
      });
      this._linkSceneNotesToJournalPages(mapDocs.scene, jRes.doc, mapDocs.journal._id);
      return DocumentImporter.upsertWorldDocument('Scene', 'scenes', mapDocs.scene, {
        folderParts: ['SWADEtools', campName],
        conflictPolicy,
      });
    }
    if (entry.category === 'campaignPlaylist') {
      const playlistData = convertCampaignAudioToPlaylist(camp, raw._plannerTree || raw, { baseUrl });
      if (!playlistData) throw new Error('Nenhuma faixa de áudio encontrada nas sessões desta campanha.');
      return DocumentImporter.upsertWorldDocument('Playlist', 'playlists', playlistData, {
        folderParts: ['SWADEtools', campName],
        conflictPolicy,
      });
    }
    return null;
  }

  static async importWorldContent(
    bundle,
    { client, baseUrl, conflictPolicy = 'update', onProgress = null } = {}
  ) {
    const campaign = bundle?.campaign || {};
    if (bundle?.isGm === false) {
      throw new Error('Acesso negado: apenas o Mestre deste mundo no SWADEtools pode importar conteúdos do mundo.');
    }
    assertCampaignMasterPermission(campaign, client, 'importar conteúdos do mundo');
    const stories = bundle?.stories || [];
    const gmTools = bundle?.gmTools || {};
    const campName = campaign.name || 'Campanha';
    const plannerTree = extractPlannerTree(campaign, stories, { baseUrl });
    const stats = { actors: 0, journals: 0, scenes: 0, playlists: 0 };

    const report = (step, label) => onProgress?.({ step, currentName: label });

    // 1. Resolve all encounter monsters across the world
    const allMonsters = plannerTree.encounters.flatMap((e) => e.monsters || []);
    report('encounters', `Preparando criaturas de ${plannerTree.encounters.length} encontro(s)...`);
    const { actorLookup, createdOrUpdated } = await resolveEncounterActors(allMonsters, campaign, {
      client,
      baseUrl,
      conflictPolicy,
    });
    stats.actors += createdOrUpdated.length;

    // 2. World overview + GM tools Journal
    report('overview', 'Importando Visão Geral, Diário & Facções...');
    const overviewData = convertCampaignOverviewToJournal(campaign, gmTools, { baseUrl });
    await DocumentImporter.upsertWorldDocument('JournalEntry', 'journal', overviewData, {
      folderParts: ['SWADEtools', campName],
      conflictPolicy,
    });
    stats.journals += 1;

    // 3. Planner Chapters -> 1 JournalEntry per Chapter with ordered Session & Scene Pages
    for (const chapter of plannerTree.chapters) {
      report('chapters', `Capítulo: ${chapter.name}`);
      const journalData = convertChapterToJournal(chapter, campaign, { baseUrl, actorLookup });
      await DocumentImporter.upsertWorldDocument('JournalEntry', 'journal', journalData, {
        folderParts: ['SWADEtools', campName, 'História & Capítulos'],
        conflictPolicy,
      });
      stats.journals += 1;
    }

    // 4. World Map -> Map Markers Journal + Foundry v14 Scene with Pins
    const mapDocs = convertWorldMapToSceneAndJournal(campaign, { baseUrl });
    if (mapDocs) {
      report('map', `Mapa Interativo: ${campaign.name}`);
      const markerJournalRes = await DocumentImporter.upsertWorldDocument(
        'JournalEntry',
        'journal',
        mapDocs.journal,
        {
          folderParts: ['SWADEtools', campName],
          conflictPolicy,
        }
      );
      stats.journals += 1;

      this._linkSceneNotesToJournalPages(mapDocs.scene, markerJournalRes.doc, mapDocs.journal._id);

      await DocumentImporter.upsertWorldDocument('Scene', 'scenes', mapDocs.scene, {
        folderParts: ['SWADEtools', campName],
        conflictPolicy,
      });
      stats.scenes += 1;
    }

    // 5. Audio Tracks -> Playlist
    const playlistData = convertCampaignAudioToPlaylist(campaign, plannerTree, { baseUrl });
    if (playlistData) {
      report('playlist', 'Importando Trilhas Sonoras da Campanha...');
      await DocumentImporter.upsertWorldDocument('Playlist', 'playlists', playlistData, {
        folderParts: ['SWADEtools', campName],
        conflictPolicy,
      });
      stats.playlists += 1;
    }

    return stats;
  }

  static async importFullCampaign(
    campaignId,
    {
      client,
      rulesBridge,
      sync,
      baseUrl,
      conflictPolicy = 'update',
      onProgress = null,
    } = {}
  ) {
    if (!client || !campaignId) throw new Error('Campanha e cliente API são obrigatórios.');
    onProgress?.({ index: 1, total: 5, currentName: 'Baixando pacote completo da campanha...' });
    const bundle = await client.getCampaignBundle(campaignId);
    const campaign = bundle.campaign || { id: campaignId, name: 'Campanha' };
    if (bundle?.isGm === false) {
      throw new Error('Acesso negado: apenas o Mestre deste mundo no SWADEtools pode importar a campanha completa.');
    }
    assertCampaignMasterPermission(campaign, client, 'importar a campanha completa');
    const campName = campaign.name || 'Campanha';

    // 1. Rules, SFC Currencies, Action Deck & PT-BR Core Skills
    onProgress?.({ index: 2, total: 5, currentName: 'Aplicando Regras, Moedas & Baralho...' });
    if (rulesBridge) {
      await rulesBridge.applyCampaignConfigToFoundry(campaign);
    }

    // 2. Campaign PCs & NPCs (+ auto-import of Companions)
    onProgress?.({ index: 3, total: 5, currentName: `Importando ${bundle.actors.length} personagem(ns) e aliados...` });
    const fullActorsQueue = [];
    for (const summaryActor of bundle.actors) {
      let full = summaryActor;
      if (summaryActor?.id) {
        try {
          full = { ...summaryActor, ...(await client.getActor(summaryActor.id)), _hydratedFullActor: true };
        } catch {}
      }
      fullActorsQueue.push({
        category: 'characters',
        sourceLabel: campName,
        sourceCode: campaign.setting || 'swade',
        categoryLabel: 'Personagens & NPCs',
        raw: full,
      });
    }
    const actorSummary = await DocumentImporter.importBatch(fullActorsQueue, {
      destination: 'world',
      conflictPolicy,
      baseUrl,
      client,
      onSyncedActor: (rawActor, docData) => sync?.seedActorSyncState?.(rawActor, docData),
    });

    // 3. Campaign Items
    onProgress?.({ index: 4, total: 5, currentName: `Importando ${bundle.items.length} item(ns) da campanha...` });
    const itemQueue = (bundle.items || []).map((raw) => ({
      category: 'campaignItems',
      sourceLabel: campName,
      sourceCode: campaign.setting || 'swade',
      categoryLabel: 'Itens da Campanha',
      raw,
    }));
    const itemSummary = await DocumentImporter.importBatch(itemQueue, {
      destination: 'world',
      conflictPolicy,
      baseUrl,
      client,
    });

    // 4. World Content (Stories, Chapters, Sessions, Encounters, GM Tools, Map Scene, Audio Playlist)
    onProgress?.({ index: 5, total: 5, currentName: 'Importando História, Capítulos, Encontros & Mapa...' });
    const worldStats = await this.importWorldContent(bundle, {
      client,
      baseUrl,
      conflictPolicy,
    });

    return {
      campaignName: campName,
      actorsCreatedOrUpdated: actorSummary.created + actorSummary.updated,
      actorsFailed: actorSummary.failed,
      itemsCreatedOrUpdated: itemSummary.created + itemSummary.updated,
      worldStats,
    };
  }
}
