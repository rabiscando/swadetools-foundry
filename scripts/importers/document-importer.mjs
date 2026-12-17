import { COMPENDIUM_TYPES, DEFAULT_SOURCE_NAMES, MODULE_ID } from '../constants.mjs';
import {
  convertCompanionToSwadeActor,
  convertToSwadeActor,
  convertVehicleActor,
} from '../converters/actor-converter.mjs';
import { convertToSwadeItem, resolveSwadeItemType } from '../converters/item-converter.mjs';
import { ItemHydrator } from '../converters/item-hydrator.mjs';
import {
  convertToCardsDeck,
  convertToJournalEntry,
  convertToRollTable,
} from '../converters/misc-converter.mjs';
import {
  inferFallbackSwadeType,
  resolveLocalCategoryIcon,
} from '../fx/icon-resolver.mjs';
import {
  isKnownBrokenImageUrl,
  isSwadeToolsManagedEffect,
  markBrokenImageUrl,
  mergeNonDestructiveEffects,
  mergeNonDestructiveItemFlags,
  reconcileManagedActiveEffects,
  stripHtml,
} from '../converters/utils.mjs';
import {
  convertCampaignAudioToPlaylist,
  convertCampaignOverviewToJournal,
  convertChapterToJournal,
  convertEncounterToJournal,
  convertWorldMapToSceneAndJournal,
} from '../converters/world-converter.mjs';
import { reconcileActorEmbeddedItems } from '../sync/realtime-sync.mjs';

const DOC_META_BY_CATEGORY = Object.freeze({
  equipment: { docName: 'Item', collectionKey: 'items', label: 'Equipamentos' },
  powers: { docName: 'Item', collectionKey: 'items', label: 'Poderes' },
  edges: { docName: 'Item', collectionKey: 'items', label: 'Vantagens' },
  hindrances: { docName: 'Item', collectionKey: 'items', label: 'Complicações' },
  skills: { docName: 'Item', collectionKey: 'items', label: 'Perícias' },
  races: { docName: 'Item', collectionKey: 'items', label: 'Ancestralidades' },
  abilities: { docName: 'Item', collectionKey: 'items', label: 'Habilidades Especiais' },
  homebrew: { docName: 'Item', collectionKey: 'items', label: 'Homebrew' },
  campaignItems: { docName: 'Item', collectionKey: 'items', label: 'Itens da Campanha' },
  campaignChapters: { docName: 'JournalEntry', collectionKey: 'journal', label: 'História & Capítulos' },
  campaignEncounters: { docName: 'JournalEntry', collectionKey: 'journal', label: 'Encontros' },
  campaignOverview: { docName: 'JournalEntry', collectionKey: 'journal', label: 'Visão Geral & GM Tools' },
  campaignMapScene: { docName: 'Scene', collectionKey: 'scenes', label: 'Mapa do Mundo' },
  campaignPlaylist: { docName: 'Playlist', collectionKey: 'playlists', label: 'Trilhas Sonoras' },
  vehicles: { docName: 'Actor', collectionKey: 'actors', label: 'Veículos' },
  bestiary: { docName: 'Actor', collectionKey: 'actors', label: 'Bestiário' },
  characters: { docName: 'Actor', collectionKey: 'actors', label: 'Personagens & NPCs' },
  tables: { docName: 'RollTable', collectionKey: 'tables', label: 'Tabelas de Rolagem' },
  rules: { docName: 'JournalEntry', collectionKey: 'journal', label: 'Regras' },
  decks: { docName: 'Cards', collectionKey: 'cards', label: 'Baralhos' },
});

export function getActivePackSet() {
  if (!globalThis.game?.packs) return null;
  return new Set(Array.from(game.packs.keys()));
}

export function getDocumentMeta(category, raw = null) {
  if (category === 'homebrew' && raw) {
    const t = String(raw.type || '').toLowerCase();
    if (t === 'npc' || t === 'character' || t === 'extra') {
      return { docName: 'Actor', collectionKey: 'actors', label: 'Homebrew (Atores)' };
    }
    if (t === 'vehicle' || t === 'veículo') {
      return { docName: 'Actor', collectionKey: 'actors', label: 'Homebrew (Veículos)' };
    }
    if (t === 'table') {
      return { docName: 'RollTable', collectionKey: 'tables', label: 'Homebrew (Tabelas)' };
    }
  }
  return DOC_META_BY_CATEGORY[category] || DOC_META_BY_CATEGORY.equipment;
}

export function convertRawDocument(raw, category, options = {}) {
  const activePacks = options.activePacks ?? getActivePackSet();
  const convOpts = { ...options, activePacks };

  switch (category) {
    case 'bestiary':
    case 'characters':
      return convertToSwadeActor(raw, category, convOpts);
    case 'vehicles':
      return convertVehicleActor(raw, convOpts);
    case 'tables':
      return convertToRollTable(raw, convOpts);
    case 'rules':
      return convertToJournalEntry(raw, convOpts);
    case 'decks':
      return convertToCardsDeck(raw, convOpts);
    case 'campaignChapters':
      return convertChapterToJournal(raw, options.campaign || raw._campaign || {}, convOpts);
    case 'campaignEncounters':
      return convertEncounterToJournal(raw, options.campaign || raw._campaign || {}, convOpts);
    case 'campaignOverview':
      return convertCampaignOverviewToJournal(raw._campaign || raw, raw._gmTools || {}, convOpts);
    case 'campaignMapScene':
      return convertWorldMapToSceneAndJournal(raw._campaign || raw, convOpts)?.scene || { name: raw?.name || 'Mapa', notes: [], levels: [] };
    case 'campaignPlaylist':
      return convertCampaignAudioToPlaylist(raw._campaign || raw, raw._plannerTree || raw, convOpts) || { name: raw?.name || 'Trilhas', sounds: [] };
    case 'homebrew': {
      const t = String(raw?.type || '').toLowerCase();
      if (t === 'npc' || t === 'character' || t === 'extra') {
        return convertToSwadeActor(raw, 'characters', { ...convOpts, syncEnabled: false });
      }
      if (t === 'vehicle' || t === 'veículo') {
        return convertVehicleActor(raw, convOpts);
      }
      if (t === 'table') {
        return convertToRollTable(raw, convOpts);
      }
      return convertToSwadeItem(raw, resolveSwadeItemType(raw), convOpts);
    }
    default:
      return convertToSwadeItem(raw, category, convOpts);
  }
}

export class DocumentImporter {
  static _remoteImageReachableCache = new Map();

  static async checkRemoteImageReachable(url, { fetchImpl = globalThis.fetch, timeoutMs = 1500 } = {}) {
    const cleanUrl = String(url || '').trim();
    if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) return true;
    if (isKnownBrokenImageUrl(cleanUrl)) return false;
    if (this._remoteImageReachableCache.has(cleanUrl)) {
      return this._remoteImageReachableCache.get(cleanUrl);
    }
    if (typeof fetchImpl !== 'function') return true;

    const tryProbe = async (method) => {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
      try {
        return await fetchImpl(cleanUrl, { method, signal: controller?.signal });
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    try {
      let res = await tryProbe('HEAD');
      if (res && (res.status === 405 || res.status === 501)) {
        res = await tryProbe('GET');
      }
      if (res && (res.status === 404 || res.status === 410)) {
        this._remoteImageReachableCache.set(cleanUrl, false);
        markBrokenImageUrl(cleanUrl);
        return false;
      }
      if (res && res.ok) {
        this._remoteImageReachableCache.set(cleanUrl, true);
        return true;
      }
    } catch {
      return true;
    }
    return true;
  }

  static async sanitizeDocumentImages(
    docData,
    { raw = null, category = '', fetchImpl = globalThis.fetch } = {}
  ) {
    if (!docData || typeof docData !== 'object') return docData;
    const urls = new Set();
    const collect = (u) => {
      const s = String(u || '').trim();
      if (/^https?:\/\//i.test(s)) urls.add(s);
    };

    collect(docData.img);
    collect(docData.prototypeToken?.texture?.src);
    for (const item of docData.items || []) collect(item?.img);
    for (const card of docData.cards || []) {
      collect(card?.img);
      collect(card?.back?.img);
    }
    for (const res of docData.results || []) collect(res?.img);

    if (!urls.size) return docData;

    const urlList = Array.from(urls);
    const brokenSet = new Set();
    const batchSize = 6;
    for (let i = 0; i < urlList.length; i += batchSize) {
      const chunk = urlList.slice(i, i + batchSize);
      const checks = await Promise.all(
        chunk.map(async (u) => ({ url: u, ok: await this.checkRemoteImageReachable(u, { fetchImpl }) }))
      );
      for (const chk of checks) {
        if (!chk.ok) brokenSet.add(chk.url);
      }
    }

    if (!brokenSet.size) return docData;

    const mainType = inferFallbackSwadeType(raw || docData, category);
    if (brokenSet.has(docData.img)) {
      docData.img = resolveLocalCategoryIcon(raw || docData, mainType);
    }
    if (docData.prototypeToken?.texture && brokenSet.has(docData.prototypeToken.texture.src)) {
      docData.prototypeToken.texture.src = resolveLocalCategoryIcon(raw || docData, mainType);
    }
    for (const item of docData.items || []) {
      if (item && brokenSet.has(item.img)) {
        item.img = resolveLocalCategoryIcon(item, item.type || 'gear');
      }
    }
    for (const card of docData.cards || []) {
      if (!card) continue;
      if (brokenSet.has(card.img)) card.img = 'icons/svg/card-joker.svg';
      if (card.back && brokenSet.has(card.back.img)) {
        card.back.img = docData.img || 'systems/swade/assets/actionDeck/Action_Deck_Cards_Back.png';
      }
    }
    for (const res of docData.results || []) {
      if (res && brokenSet.has(res.img)) res.img = 'icons/svg/d20-black.svg';
    }
    return docData;
  }

  static async getOrCreateFolderPath(parts, docType) {
    const user = globalThis.game?.user;
    if (user && !user.isGM && !user.can?.('FOLDER_CREATE')) {
      return null;
    }
    let parentId = null;
    for (const rawName of parts) {
      const name = String(rawName || '').trim();
      if (!name) continue;
      let folder = game.folders.find((f) => {
        if (f.name !== name || f.type !== docType) return false;
        const fParent = f.folder?.id || f.folder || null;
        return fParent === parentId;
      });
      if (!folder) {
        try {
          folder = await Folder.create({ name, type: docType, folder: parentId });
        } catch {
          return parentId;
        }
      }
      parentId = folder?.id || parentId;
    }
    return parentId;
  }

  static async resolveCompendium(docName, compendiumId, sourceLabel = 'SWADEtools') {
    if (compendiumId && compendiumId !== '__auto__') {
      const pack = game.packs.get(compendiumId);
      if (pack && pack.documentName === docName && !pack.locked) return pack;
    }

    const safeSlug = `swadetools-${docName.toLowerCase()}`;
    const existing = game.packs.find(
      (p) => p.metadata?.packageName === 'world' && p.metadata?.name === safeSlug && p.documentName === docName
    );
    if (existing) return existing;

    const typeMeta = COMPENDIUM_TYPES.find((t) => t.docType === docName);
    const label = `SWADEtools - ${docName === 'Item' ? 'Itens' : docName === 'Actor' ? 'Atores & Veículos' : typeMeta?.fallbackLabel || docName}`;
    return CompendiumCollection.createCompendium({
      name: safeSlug,
      label,
      type: docName,
      system: 'swade',
      package: 'world',
    });
  }

  static getWorldCollection(collectionKey) {
    return game[collectionKey];
  }

  static getDocumentClass(docName) {
    return CONFIG[docName]?.documentClass || globalThis[docName];
  }

  static async findExistingIdsInWorld(entries, category, { destination = 'world', compendiumId = '__auto__' } = {}) {
    const existingSet = new Set();
    if (!entries?.length) return existingSet;

    if (destination === 'compendium' && compendiumId && compendiumId !== '__auto__') {
      const pack = game.packs.get(compendiumId);
      if (pack) {
        const index = await pack.getIndex({ fields: ['flags.swadetools.sourceId'] });
        for (const row of index) {
          const sid = row.flags?.swadetools?.sourceId;
          if (sid) existingSet.add(`id:${sid}`);
          if (row.name) existingSet.add(`name:${row.name.toLowerCase()}`);
        }
        return existingSet;
      }
    }

    const collectionKeys = new Set();
    for (const raw of entries) {
      const entryMeta = getDocumentMeta(raw?._categoryOverride || category, raw);
      if (entryMeta?.collectionKey) collectionKeys.add(entryMeta.collectionKey);
    }

    for (const collKey of collectionKeys) {
      const collection = this.getWorldCollection(collKey);
      if (!collection) continue;
      for (const doc of collection) {
        const sid = doc.flags?.[MODULE_ID]?.sourceId;
        if (sid) existingSet.add(`id:${sid}`);
        if (doc.name) existingSet.add(`name:${doc.name.toLowerCase()}`);
      }
    }
    return existingSet;
  }

  static async _findExistingDoc(docData, meta, { destination, pack, folderId }) {
    const sourceId = docData.flags?.[MODULE_ID]?.sourceId;
    const actorId = docData.flags?.[MODULE_ID]?.actorId;

    if (destination === 'compendium' && pack) {
      const docs = await pack.getDocuments();
      return (
        docs.find((d) => sourceId && d.flags?.[MODULE_ID]?.sourceId === sourceId) ||
        docs.find((d) => d.name === docData.name) ||
        null
      );
    }

    const collection = this.getWorldCollection(meta.collectionKey);
    if (!collection) return null;

    if (actorId) {
      const byActorId = collection.find(
        (d) => d.flags?.[MODULE_ID]?.actorId === actorId
      );
      if (byActorId) return byActorId;
    }

    const companionOfActorId = docData.flags?.[MODULE_ID]?.companionOfActorId;
    const linkedItemId = docData.flags?.[MODULE_ID]?.linkedItemId;
    if (docData.flags?.[MODULE_ID]?.category === 'companions' && companionOfActorId) {
      const byCompLink = collection.find(
        (d) =>
          d.flags?.[MODULE_ID]?.category === 'companions' &&
          String(d.flags?.[MODULE_ID]?.companionOfActorId || '') === String(companionOfActorId) &&
          ((sourceId && d.flags?.[MODULE_ID]?.sourceId === sourceId) ||
            (linkedItemId && String(d.flags?.[MODULE_ID]?.linkedItemId || '') === String(linkedItemId)))
      );
      if (byCompLink) return byCompLink;
    }

    if (sourceId) {
      const bySource = collection.find(
        (d) =>
          d.flags?.[MODULE_ID]?.sourceId === sourceId &&
          d.flags?.[MODULE_ID]?.category === docData.flags?.[MODULE_ID]?.category
      );
      if (bySource) return bySource;
    }

    return collection.find((d) => d.name === docData.name && (d.folder?.id || null) === (folderId || null)) || null;
  }

  static async _updateExistingDocument(existing, docData, meta) {
    const updatePayload = foundry.utils.deepClone(docData);
    delete updatePayload._id;
    delete updatePayload.folder;
    if (existing.type && updatePayload.type === existing.type) {
      delete updatePayload.type;
    }

    if (existing.documentName === 'Item' && updatePayload.flags) {
      updatePayload.flags = mergeNonDestructiveItemFlags(existing.flags, updatePayload.flags);
    }

    // Scene levels cannot be deleted completely in v14; keep existing primary level ID and remap notes
    const incomingLevels = Array.isArray(updatePayload.levels) ? updatePayload.levels : null;
    if (incomingLevels) delete updatePayload.levels;
    const targetLevel = existing.documentName === 'Scene' && existing.levels?.size
      ? existing.levels.values().next().value
      : null;
    if (targetLevel?.id) {
      updatePayload.initialLevel = targetLevel.id;
    }

    // Embedded collections require explicit sync in Foundry v14 when updating Actors/Tables/Journals/Cards/Scenes/Playlists
    const embeddedKeys = [
      ['items', 'Item'],
      ['effects', 'ActiveEffect'],
      ['pages', 'JournalEntryPage'],
      ['results', 'TableResult'],
      ['cards', 'Card'],
      ['notes', 'Note'],
      ['sounds', 'PlaylistSound'],
    ];

    const embeddedSync = [];
    for (const [prop, embeddedName] of embeddedKeys) {
      if (Array.isArray(updatePayload[prop])) {
        const docsToSync =
          embeddedName === 'Note' && targetLevel?.id
            ? updatePayload[prop].map((n) => ({ ...n, levels: [targetLevel.id] }))
            : updatePayload[prop];
        embeddedSync.push([prop, embeddedName, docsToSync]);
        delete updatePayload[prop];
      }
    }

    const syncOpts = { swadetoolsSync: true, keepId: true };
    await existing.update(updatePayload, syncOpts);

    if (incomingLevels?.length && targetLevel) {
      const lvlPatch = foundry.utils.deepClone(incomingLevels[0]);
      delete lvlPatch._id;
      lvlPatch.visibility = { levels: [targetLevel.id] };
      await targetLevel.update(lvlPatch, syncOpts);
    }

    let hasIncompleteItems = false;
    for (const [prop, embeddedName, newDocs] of embeddedSync) {
      if (existing.documentName === 'Actor' && embeddedName === 'Item') {
        const res = await reconcileActorEmbeddedItems(existing, newDocs, { syncOpts });
        if (res?.incomplete) {
          hasIncompleteItems = true;
          globalThis.ui?.notifications?.warn?.(
            `SwadeTools | Importação de "${existing.name}" teve itens rejeitados pelo sistema (${res.failedItems?.map((f) => f.name).join(', ')}). Sync automático pausado para evitar perdas.`
          );
        }
        continue;
      }
      const current = existing[prop];
      if (!current) continue;

      if (embeddedName === 'ActiveEffect') {
        await reconcileManagedActiveEffects(existing, newDocs, { syncOpts });
        continue;
      }

      const idsToRemove = current.map((d) => d.id);
      if (idsToRemove.length > 0) {
        await existing.deleteEmbeddedDocuments(embeddedName, idsToRemove, syncOpts);
      }
      if (newDocs.length > 0) {
        await existing.createEmbeddedDocuments(embeddedName, newDocs, syncOpts);
      }
    }

    if (existing.documentName === 'Actor') {
      await existing.update(
        hasIncompleteItems
          ? { [`flags.${MODULE_ID}.importIncomplete`]: true }
          : { [`flags.${MODULE_ID}.-=importIncomplete`]: null },
        syncOpts
      ).catch(() => {});
    }

    if (existing.documentName === 'Scene' && embeddedSync.some(([, name, docs]) => name === 'Note' && docs.length > 0)) {
      await this._enableNotesDisplayIfAvailable();
    }

    return existing;
  }

  static async _enableNotesDisplayIfAvailable() {
    try {
      if (globalThis.game?.settings?.settings?.has?.('core.notesDisplayToggle')) {
        if (!globalThis.game.settings.get('core', 'notesDisplayToggle')) {
          await globalThis.game.settings.set('core', 'notesDisplayToggle', true);
        }
      }
    } catch {}
  }

  static async _ensurePostCreateCompatibility(created, docData, { destination = 'world' } = {}) {
    if (!created || destination === 'compendium') return;
    // SWADE CharacterData/NpcData _preCreate resets system.details.currency to pcStartingCurrency unless patched afterwards
    if (
      created.documentName === 'Actor' &&
      docData?.type !== 'vehicle' &&
      docData?.system?.details?.currency !== undefined &&
      Number(created.system?.details?.currency) !== Number(docData.system.details.currency)
    ) {
      await created
        .update({ 'system.details.currency': docData.system.details.currency }, { swadetoolsSync: true })
        .catch(() => {});
    }
    if (created.documentName === 'Scene' && (docData?.notes?.length || created.notes?.size)) {
      await this._enableNotesDisplayIfAvailable();
    }
  }

  static async upsertWorldDocument(docName, collectionKey, docData, { folderParts = [], conflictPolicy = 'update' } = {}) {
    const docClass = this.getDocumentClass(docName);
    if (!docClass) throw new Error(`Classe de documento inválida: ${docName}`);
    const meta = { docName, collectionKey, label: docName };
    let existing = await this._findExistingDoc(docData, meta, { destination: 'world', pack: null, folderId: null });
    let folderId = existing?.folder?.id || null;
    if (!existing || conflictPolicy !== 'update' || !folderId) {
      folderId = folderParts.length ? await this.getOrCreateFolderPath(folderParts, docName) : null;
      if (folderId) docData.folder = folderId;
      if (!existing) {
        existing = await this._findExistingDoc(docData, meta, { destination: 'world', pack: null, folderId });
      }
    }
    if (existing) {
      if (conflictPolicy === 'skip') return { status: 'skipped', doc: existing };
      if (conflictPolicy === 'update') {
        const updated = await this._updateExistingDocument(existing, docData, meta);
        return { status: 'updated', doc: updated };
      }
      docData._id = foundry.utils.randomID(16);
      docData.name = `${docData.name} (Cópia)`;
      if (docData.flags?.[MODULE_ID]) docData.flags[MODULE_ID].sourceId = null;
    }

    const created = await docClass.create(docData, { swadetoolsSync: true, keepId: true });
    await this._ensurePostCreateCompatibility(created, docData, { destination: 'world' });
    return { status: 'created', doc: created };
  }

  static async importActorCompanions(
    rawActor,
    ownerDoc,
    { baseUrl, conflictPolicy = 'update', sourceLabel = '', client = null } = {}
  ) {
    if (!ownerDoc) return [];
    let resolvedRaw = rawActor;
    if (client && resolvedRaw && !resolvedRaw._hydrated) {
      resolvedRaw = await ItemHydrator.hydrateActor(resolvedRaw, client, {
        defaultSource: resolvedRaw?.source || '',
      }).catch(() => resolvedRaw);
    }
    const companions = Array.isArray(resolvedRaw?.companions) ? resolvedRaw.companions : [];
    if (!companions.length) return [];

    const results = [];
    const ownerParentFolder = ownerDoc?.folder?.folder?.name || '';
    const ownerFolderSource = stripHtml(
      resolvedRaw.sourceName ||
      DEFAULT_SOURCE_NAMES[resolvedRaw.source] ||
      sourceLabel ||
      ownerParentFolder ||
      resolvedRaw.source ||
      'Campanha'
    );
    for (const comp of companions) {
      const compData = convertCompanionToSwadeActor(comp, resolvedRaw, { baseUrl });
      if (!compData) continue;
      await this.sanitizeDocumentImages(compData, { raw: comp, category: 'bestiary' });
      if (ownerDoc.ownership) compData.ownership = foundry.utils.deepClone(ownerDoc.ownership);
      const res = await this.upsertWorldDocument('Actor', 'actors', compData, {
        folderParts: ['SWADEtools', ownerFolderSource, 'Companheiros', ownerDoc.name || resolvedRaw.name || 'Aliados'],
        conflictPolicy,
      });
      if (res?.doc) results.push(res.doc);
    }
    return results;
  }

  static async importEntry(
    entry,
    {
      destination = 'world',
      compendiumId = '__auto__',
      conflictPolicy = 'update',
      baseUrl,
      client = null,
      sync = null,
      onSyncedActor = null,
    } = {}
  ) {
    const category = entry.category;
    let raw = entry.raw;
    const meta = getDocumentMeta(category, raw);
    const docClass = this.getDocumentClass(meta.docName);
    if (!docClass) {
      throw new Error(`Classe de documento inválida: ${meta.docName}`);
    }

    if (client && meta.docName === 'Actor' && category !== 'vehicles') {
      raw = await ItemHydrator.hydrateActor(raw, client, {
        defaultSource: entry.sourceCode || raw?.source || '',
      }).catch(() => raw);
    }

    const syncEnabled = destination !== 'compendium' && category === 'characters';
    const docData = convertRawDocument(raw, category, { baseUrl, syncEnabled });
    await this.sanitizeDocumentImages(docData, { raw, category });
    const sourceLabel = stripHtml(raw.sourceName || entry.sourceLabel || raw.source || 'Personalizado');
    const catLabel = entry.categoryLabel || meta.label;

    let pack = null;
    let folderId = null;

    if (destination === 'compendium') {
      pack = await this.resolveCompendium(meta.docName, compendiumId, sourceLabel);
    } else {
      folderId = await this.getOrCreateFolderPath(['SWADEtools', sourceLabel, catLabel], meta.docName);
      docData.folder = folderId;
    }

    const existing = await this._findExistingDoc(docData, meta, { destination, pack, folderId });
    const activeSync = sync || globalThis.game?.swadetoolsApi?.sync || null;
    const guardKeys = [raw?.id, existing?.id].filter(Boolean).map((v) => String(v));
    const startImportGuards = (extraId = null) => {
      if (extraId && !guardKeys.includes(String(extraId))) guardKeys.push(String(extraId));
      for (const gk of guardKeys) activeSync?.beginImportGuard?.(gk);
    };
    const finishImportGuards = () => {
      for (const gk of guardKeys) activeSync?.endImportGuard?.(gk, 3000);
    };
    const seedSync = (savedDoc = null) => {
      if (!syncEnabled) return;
      const targetDoc = savedDoc || docData;
      if (targetDoc?.flags?.[MODULE_ID]?.importIncomplete === true) return;
      if (typeof onSyncedActor === 'function') onSyncedActor(raw, targetDoc);
      else activeSync?.seedActorSyncState?.(raw, targetDoc);
    };

    if (existing) {
      if (conflictPolicy === 'skip') {
        return { status: 'skipped', doc: existing };
      }
      if (conflictPolicy === 'update') {
        startImportGuards(existing.id);
        let updated = existing;
        try {
          updated = await this._updateExistingDocument(existing, docData, meta);
          if (destination === 'world' && category === 'characters') {
            await this.importActorCompanions(raw, updated, { baseUrl, conflictPolicy, sourceLabel, client }).catch(() => {});
          }
          seedSync(updated);
        } finally {
          finishImportGuards();
        }
        return { status: 'updated', doc: updated };
      }
      // duplicate policy: clear sourceId/actorId uniqueness collision by generating a new _id and disabling sync on duplicate copy
      docData._id = foundry.utils.randomID(16);
      docData.name = `${docData.name} (Cópia)`;
      if (docData.flags?.[MODULE_ID]) {
        docData.flags[MODULE_ID].syncEnabled = false;
        docData.flags[MODULE_ID].actorId = null;
      }
    }

    startImportGuards();
    let created = null;
    try {
      const createOptions = destination === 'compendium' && pack ? { pack: pack.collection } : { swadetoolsSync: true };
      created = await docClass.create(docData, createOptions);
      if (created?.id) startImportGuards(created.id);
      await this._ensurePostCreateCompatibility(created, docData, { destination });

      if (meta.docName === 'Actor' && destination === 'world' && created) {
        const expectedCount = Array.isArray(docData.items) ? docData.items.length : 0;
        const actualCount = Number(created.items?.size ?? created.items?.length ?? 0);
        if (actualCount < expectedCount) {
          const rec = await reconcileActorEmbeddedItems(created, docData.items || [], {
            syncOpts: { swadetoolsSync: true, keepId: true },
          });
          if (rec?.incomplete) {
            await created.update({ [`flags.${MODULE_ID}.importIncomplete`]: true }, { swadetoolsSync: true }).catch(() => {});
            globalThis.ui?.notifications?.warn?.(
              `SwadeTools | Importação de "${created.name}" perdeu itens na criação (${rec.failedItems?.map((f) => f.name).join(', ')}). Sync automático pausado.`
            );
          }
        }
      }

      if (destination === 'world' && category === 'characters' && conflictPolicy !== 'duplicate') {
        await this.importActorCompanions(raw, created, { baseUrl, conflictPolicy, sourceLabel, client }).catch(() => {});
      }
      if (conflictPolicy !== 'duplicate') seedSync(created);
    } finally {
      finishImportGuards();
    }
    return { status: 'created', doc: created };
  }

  static async importBatch(queue, options = {}) {
    const summary = { created: 0, updated: 0, skipped: 0, failed: 0, errors: [] };
    const total = queue.length;

    for (let i = 0; i < total; i++) {
      const entry = queue[i];
      if (typeof options.onProgress === 'function') {
        options.onProgress({ index: i + 1, total, currentName: entry.raw?.name || 'Item' });
      }
      try {
        const result = await this.importEntry(entry, options);
        summary[result.status] += 1;
      } catch (err) {
        console.error(`SwadeTools | Falha ao importar "${entry.raw?.name}":`, err);
        summary.failed += 1;
        summary.errors.push({ name: entry.raw?.name || 'Item', message: err.message });
      }
    }

    return summary;
  }
}
