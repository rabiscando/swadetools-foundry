import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

import { SwadeToolsApiClient, SwadeToolsAuthError } from '../scripts/api/swadetools-client.mjs';
import {
  RemoteBuilderEngine,
  SwadeToolsServerUnavailableError,
} from '../scripts/rules/remote-builder-engine.mjs';
import { EQUIP_STATE, MODULE_ID } from '../scripts/constants.mjs';
import { convertCompanionToSwadeActor, convertToSwadeActor, convertVehicleActor } from '../scripts/converters/actor-converter.mjs';
import {
  convertCampaignAudioToPlaylist,
  convertCampaignOverviewToJournal,
  convertChapterToJournal,
  convertSwadeToolsMarkdownToHtml,
  convertWorldMapToSceneAndJournal,
  extractPlannerTree,
  resolveMapMarkerIcon,
} from '../scripts/converters/world-converter.mjs';
import { CampaignBundleImporter, launchEncounterOnTable, resolveEncounterActors } from '../scripts/importers/campaign-bundle-importer.mjs';
import { DocumentImporter } from '../scripts/importers/document-importer.mjs';
import { convertToSwadeItem } from '../scripts/converters/item-converter.mjs';
import { ItemHydrator } from '../scripts/converters/item-hydrator.mjs';
import {
  convertToCardsDeck,
  convertToJournalEntry,
  convertToRollTable,
} from '../scripts/converters/misc-converter.mjs';
import {
  computeActorSyncHash,
  convertFoundryActorToSwadeTools,
} from '../scripts/converters/reverse-actor-converter.mjs';
import {
  isUnskilledSkillName,
  normalizeRichHtml,
  parseDie,
  parseRequirements,
  resolveImageUrl,
  slugify,
  stripHtml,
} from '../scripts/converters/utils.mjs';
import {
  applyComfortableContainerWeight,
  calculateComfortableWeightSavings,
  checkBackgroundEdgeOnAdvance,
  depositToVirtualBank,
  handleAmmoDieReload,
  resolveItemContainerInfo,
  stepDownAmmoDie,
  withdrawFromVirtualBank,
} from '../scripts/rules/house-rules-engine.mjs';
import {
  addCoinsToMap,
  computeTotalCoinsWeight,
  computeTotalCurrencyValue,
  consolidateCoinsOptimal,
  convertBetweenCurrencies,
  isCurrencyPhysicalItem,
  legacySfcToCoinsMap,
  migrateActorLegacySfcToNative,
  nativeActorCoinsToSwadeTools,
  removeCoinsFromMap,
  swadeToolsCoinsToNativeState,
} from '../scripts/rules/currency-engine.mjs';
import { WorldRulesBridge } from '../scripts/rules/world-rules-bridge.mjs';
import { matchExistingItem, shouldSyncFoundryActor, SwadeToolsRealtimeSync } from '../scripts/sync/realtime-sync.mjs';

const BASE = 'https://apiswadetools.rpgnautas.com.br';

test('parseDie bounds sides and extracts modifiers including negative and >12', () => {
  assert.deepEqual(parseDie('d8'), { sides: 8, modifier: 0 });
  assert.deepEqual(parseDie('d12+2'), { sides: 12, modifier: 2 });
  assert.deepEqual(parseDie('d4-2'), { sides: 4, modifier: -2 });
  assert.deepEqual(parseDie('d14'), { sides: 12, modifier: 1 });
  assert.deepEqual(parseDie({ sides: 10, modifier: 1 }), { sides: 10, modifier: 1 });
});

test('resolveImageUrl resolves relative SWADEtools paths and preserves Foundry native paths', () => {
  assert.equal(
    resolveImageUrl('assets/rules/swade-core-rules-ptbr/assets/art/bestiary/Lion.webp', BASE),
    'https://apiswadetools.rpgnautas.com.br/assets/rules/swade-core-rules-ptbr/assets/art/bestiary/Lion.webp'
  );
  assert.equal(
    resolveImageUrl('/uploads/avatars/hero.webp', BASE),
    'https://apiswadetools.rpgnautas.com.br/uploads/avatars/hero.webp'
  );
  assert.equal(
    resolveImageUrl('systems/swade/assets/icons/weapon.svg', BASE),
    'systems/swade/assets/icons/weapon.svg'
  );
  assert.equal(
    resolveImageUrl('data:image/webp;base64,AAAA', BASE),
    'data:image/webp;base64,AAAA'
  );
});

test('normalizeRichHtml resolves img src and handles missing @UUID compendiums gracefully', () => {
  const html = '<p><img src="assets/rules/swade-core-rules-ptbr/assets/art/X.webp" /> @UUID[Compendium.swade-core-rules-ptbr.swade-rules.abc]{Armadura Pesada} @UUID[Compendium.missing-mod.pack.xyz]{Regra Faltante}</p>';
  const activePacks = new Set(['swade-core-rules-ptbr.swade-rules']);
  const out = normalizeRichHtml(html, { baseUrl: BASE, activePacks });
  assert.match(out, /https:\/\/apiswadetools\.rpgnautas\.com\.br\/assets\/rules\/swade-core-rules-ptbr\/assets\/art\/X\.webp/);
  assert.match(out, /@UUID\[Compendium\.swade-core-rules-ptbr\.swade-rules\.abc\]\{Armadura Pesada\}/);
  assert.match(out, /<strong>Regra Faltante<\/strong>/);
});

test('equipment converts cleanly to weapon, armor, shield, and gear using SWADE v6 actions.trait', () => {
  const cannon = convertToSwadeItem({
    id: '0JP7WKMtnqKeam4u',
    name: 'Canhão de 25mm',
    type: 'Arma',
    description: '<p>Arma Pesada (AP)</p>',
    price: 75000,
    weight: 0,
    damage: '3d8',
    range: '50/100/200',
    rof: '3',
    ap: '4',
    shots: '0',
    subCategory: 'À Distância',
    source: 'swade',
    sourceName: 'SWADE Regras Básicas',
  }, 'equipment', { baseUrl: BASE });

  assert.equal(cannon.type, 'weapon');
  assert.equal(cannon.system.actions.trait, 'Atirar');
  assert.equal('skill' in cannon.system.actions, false);
  assert.equal(cannon.system.ap, 4);
  assert.equal(cannon.system.rof, 3);
  assert.equal(cannon.system.isHeavyWeapon, true);

  const helm = convertToSwadeItem({
    id: '0PM2nvxEocMWZQRL',
    name: 'Capacete de Batalha',
    type: 'Armadura',
    armor: 6,
    minStr: 'd6',
    price: 100,
    weight: 1,
  }, 'equipment', { baseUrl: BASE });

  assert.equal(helm.type, 'armor');
  assert.equal(helm.system.armor, 6);
  assert.deepEqual(helm.system.locations, { head: true, torso: false, arms: false, legs: false });

  const shield = convertToSwadeItem({
    name: 'Escudo Grande',
    type: 'Escudo',
    parry: 2,
    cover: -4,
    minStr: 'd8',
  }, 'equipment', { baseUrl: BASE });
  assert.equal(shield.type, 'shield');
  assert.equal(shield.system.parry, 2);
  assert.equal(shield.system.cover, -4);
});

test('edge and hindrance produce v14 ActiveEffect format (system.changes + type add) and requirements', () => {
  const reqs = parseRequirements('Experiente, Agilidade d8, Lutar d10');
  assert.equal(reqs[0].type, 'rank');
  assert.equal(reqs[0].value, 1);
  assert.equal(reqs[1].type, 'attribute');
  assert.equal(reqs[1].selector, 'agility');
  assert.equal(reqs[2].type, 'skill');
  assert.equal(reqs[2].selector, 'lutar');

  const edge = convertToSwadeItem({
    id: 'edge1',
    name: 'Sorte Grande',
    category: 'Antecedente',
    requirements: 'Novato, Sorte',
    modifiers: [
      { type: 'bennies', value: 2 },
      { type: 'skill_bonus', target: 'Persuadir', value: 1 },
    ],
  }, 'edges', { baseUrl: BASE });

  assert.equal(edge.type, 'edge');
  assert.equal(edge.effects.length, 1);
  assert.equal(edge.effects[0].system.changes[0].key, 'system.bennies.max');
  assert.equal(edge.effects[0].system.changes[0].type, 'add');
  assert.equal(edge.effects[0].system.changes[1].key, '@Skill{Persuadir}[system.die.modifier]');

  const hindrance = convertToSwadeItem({
    name: 'Excesso de Confiança',
    major: true,
    modifiers: [{ type: 'toughness', value: 1 }],
  }, 'hindrances', { baseUrl: BASE });
  assert.equal(hindrance.type, 'hindrance');
  assert.equal(hindrance.system.severity, 'major');
  assert.equal(hindrance.system.major, true);
});

test('power converts range formulas and creates modifier ActiveEffects', () => {
  const power = convertToSwadeItem({
    name: 'Falar Idioma',
    rank: 'Novato',
    pp: '1',
    range: 'Astúcia',
    duration: '10 minutos',
    trapping: 'Palavras',
    modifiers: [{ name: 'Distância Aumentada', cost: '+1', description: 'Dobra alcance', isUniversal: true }],
  }, 'powers', { baseUrl: BASE });

  assert.equal(power.type, 'power');
  assert.equal(power.system.range, '@sma');
  assert.equal(power.system.pp, 1);
  assert.equal(power.effects.length, 1);
  assert.equal(power.effects[0].type, 'modifier');
  assert.equal(power.effects[0].transfer, false);
  assert.equal(power.effects[0].system.cost, 1);
});

test('ancestry maps to dedicated ancestry type and retains racial ActiveEffects', () => {
  const race = convertToSwadeItem({
    name: 'Guardião',
    description: '<p><img src="assets/rules/swade-core-rules-ptbr/assets/art/CelestialsAndGaurdians.webp" /></p>',
    modifiers: [{ type: 'attribute_start', target: 'vigor', value: 'd6' }],
  }, 'races', { baseUrl: BASE });

  assert.equal(race.type, 'ancestry');
  assert.match(race.system.description, /https:\/\/apiswadetools\.rpgnautas\.com\.br\/assets\/rules/);
  assert.equal(race.effects[0].system.changes[0].key, 'system.attributes.vigor.die.sides');
  assert.equal(race.effects[0].system.changes[0].type, 'upgrade');
  assert.equal(race.effects[0].system.changes[0].value, '6');
});

test('vehicle uses SWADE v6.0.4 schema (topspeed.value and toughness.total)', () => {
  const tank = convertVehicleActor({
    id: 'swade_veiculo_1',
    name: 'T-80 MBT',
    size: '8',
    handling: -1,
    topSpeed: '43 mph',
    toughness: '52 (32)',
    crew: '3+0',
    price: 2200000,
    description: '<p>Armadura Pesada</p>',
  }, { baseUrl: BASE });

  assert.equal(tank.type, 'vehicle');
  assert.equal(tank.system.topspeed.value, 43);
  assert.equal(tank.system.topspeed.unit, 'mph');
  assert.equal(tank.system.toughness.total, 52);
  assert.equal(tank.system.toughness.armor, 32);
  assert.equal('value' in tank.system.toughness, false);
  assert.equal(tank.system.crew.required.max, 3);
  assert.equal(tank.system.crew.optional.max, 0);
  assert.equal(tank.system.driver.skill, 'Dirigir');
});

test('bestiary NPC and character sheetData convert completely with normalized @str formulas', () => {
  const lion = convertToSwadeActor({
    id: 'lion1',
    name: 'Leão',
    img: 'assets/rules/swade-core-rules-ptbr/assets/art/bestiary/Lion.webp',
    wildcard: false,
    attributes: { agility: 'd8', smarts: 'd6 (A)', spirit: 'd10', strength: 'd12', vigor: 'd8' },
    stats: { pace: 8, parry: 6, toughness: 7, size: 1 },
    skills: [{ name: 'Lutar', die: 'd8' }, { name: 'Testes Sem Perícias', die: 'd4-2' }],
    weapons: [{ name: 'Mordida/Garras', damage: '@for+d6', ap: '0', img: 'assets/dl/equipment/garras-combate.webp' }],
  }, 'bestiary', { baseUrl: BASE });

  assert.equal(lion.type, 'npc');
  assert.equal(lion.system.wildcard, false);
  assert.equal(lion.system.attributes.smarts.animal, true);
  assert.equal(lion.system.details.autoCalcToughness, false);
  assert.equal(lion.system.pace.ground, 8);
  assert.equal(lion.img, 'https://apiswadetools.rpgnautas.com.br/assets/rules/swade-core-rules-ptbr/assets/art/bestiary/Lion.webp');
  assert.equal(lion.items.find((i) => i.name === 'Testes Sem Perícias').system.die.modifier, -2);
  assert.equal(lion.items.find((i) => i.name === 'Mordida/Garras').system.damage, '@str+d6');

  const pc = convertToSwadeActor({
    id: 'pc1',
    name: 'Valeros',
    avatar: '/uploads/avatars/valeros.webp',
    sheetData: {
      concept: 'Caçador',
      attributes: { agility: 'd8', smarts: 'd6', spirit: 'd6', strength: 'd8', vigor: 'd8' },
      equipment: [
        { name: 'Rifle', type: 'Arma', damage: '2d8', range: '24/48/96', ap: 2, rof: 1, shots: 8 },
        { name: 'Jaqueta', type: 'Armadura', armor: 2 },
      ],
      powerPoints: { value: 10, max: 10 },
      advances: [{ notes: 'Nova Perícia' }],
    },
  }, 'characters', { baseUrl: BASE });

  assert.equal(pc.type, 'character');
  assert.equal(pc.img, 'https://apiswadetools.rpgnautas.com.br/uploads/avatars/valeros.webp');
  assert.equal(pc.system.details.autoCalcToughness, true);
  assert.equal(pc.system.powerPoints.general.max, 10);
  assert.equal(pc.system.advances.value, 1);
  assert.equal(pc.items.find((i) => i.name === 'Rifle').type, 'weapon');
  assert.equal(pc.items.find((i) => i.name === 'Jaqueta').type, 'armor');
});

test('RollTable, JournalEntry and CardsDeck emit Foundry v14 schemas', () => {
  const table = convertToRollTable({
    name: 'Choque de Retorno',
    formula: '2d6',
    results: [{ range: [2, 3], text: '<p>Catástrofe</p>' }],
  }, { baseUrl: BASE });
  assert.equal(table.results[0].type, 'text');
  assert.equal(table.results[0].description, '<p>Catástrofe</p>');

  const journal = convertToJournalEntry({
    name: 'Regras de Combate',
    pages: [{ name: 'Ações', text: '<p>Texto</p>' }],
  }, { baseUrl: BASE });
  assert.equal(journal.pages[0].type, 'text');
  assert.equal(journal.pages[0].text.content, '<p>Texto</p>');

  const deck = convertToCardsDeck({
    name: 'SWADE Baralho de Ação',
    img: 'assets/cards/swade/Action_Deck_Cards_Back.webp',
    cards: [
      { name: 'Ás de Ouros', suit: 'diamonds', value: 14, img: 'assets/cards/swade/Ace.webp' },
      { name: 'Coringa Vermelho', suit: '', value: 15, img: 'assets/cards/swade/Joker.webp' },
    ],
  }, { baseUrl: BASE });
  assert.equal(deck.type, 'deck');
  assert.equal(deck.cards[0].type, 'poker');
  assert.equal(deck.cards[0].system.suit, 2);
  assert.equal(deck.cards[1].system.isJoker, true);
});

test('SwadeToolsApiClient authenticates and throws SwadeToolsAuthError on HTTP 401', async () => {
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/api/v1/auth/login')) {
      return { ok: true, status: 200, headers: new Map([['content-type', 'application/json']]), json: async () => ({ token: 'jwt-123', user: { username: 'gm' } }) };
    }
    if (url.endsWith('/api/v1/auth/me')) {
      return { ok: false, status: 401, headers: new Map([['content-type', 'application/json']]), json: async () => ({ error: 'expired' }) };
    }
    return { ok: true, status: 200, headers: new Map([['content-type', 'application/json']]), json: async () => [] };
  };

  const client = new SwadeToolsApiClient({ baseUrl: BASE, fetchImpl: mockFetch });
  const loginRes = await client.login('gm', 'secret');
  assert.equal(loginRes.token, 'jwt-123');
  assert.equal(client.isAuthenticated, true);

  await assert.rejects(() => client.verifySession(), SwadeToolsAuthError);
});

test('ItemHydrator hydrates dehydrated PC/NPC stubs, Object skills, _minor hindrances, and string ancestry', async () => {
  const mockClient = {
    async getCatalogsForSources(sources) {
      assert.ok(sources.includes('swade'));
      return {
        byType: {
          skills: [
            { id: 'sk-occult', name: 'Ocultismo', attribute: 'smarts', description: '<p>Conhecimento arcano.</p>', source: 'swade' },
          ],
          edges: [
            { id: 'ed-scholar', name: 'Erudito', category: 'Profissional', description: '<p>+2 em duas perícias.</p>', modifiers: [{ type: 'skill_bonus', target: 'Ocultismo', value: 2 }], source: 'swade' },
          ],
          hindrances: [
            { id: 'anemic', name: 'Anêmico', description: '<p>-2 em Vigor.</p>', source: 'swade' },
          ],
          powers: [
            { id: 'pw-bolt', name: 'Raio', pp: 1, range: 'Astúcia x2', damage: '2d6', description: '<p>Projétil místico.</p>', source: 'swade' },
          ],
          equipment: [
            { id: 'eq-armor', name: 'Cota de Malha', type: 'armor', armor: 3, minStr: 'd8', description: '<p>Malha metálica.</p>', source: 'swade' },
            { id: 'eq-staff', name: 'Cajado Arcano', type: 'gear', weight: 4, description: '<p>Canalizador.</p>', source: 'swade' },
          ],
          abilities: [],
          races: [
            { id: 'rc-human', name: 'Humano', description: '<p>Versátil: +1 Vantagem.</p>', source: 'swade' },
          ],
        },
        homebrew: [],
      };
    },
  };

  const stubActor = {
    id: 'actor-123',
    name: 'Mago Errante',
    type: 'character',
    race: 'Humano',
    attributes: { agility: 'd6', smarts: 'd10', spirit: 'd8', strength: 'd4', vigor: 'd6' },
    skills: { Ocultismo: 'd10' },
    edges: [{ name: 'Erudito (Ocultismo)', source: 'swade' }],
    hindrances: [{ id: 'anemic_minor', name: 'Anêmico', source: 'swade' }],
    powers: [{ id: 'pw-bolt', customTrapping: 'Fogo Azul', arcaneSkill: 'Conjurar' }],
    equipment: [
      { id: 'eq-armor', instanceId: 'inst-1', status: 'equipped', coverage: ['head', 'torso'], customName: 'Malha Rúnica' },
      { id: 'eq-staff', instanceId: 'inst-2', status: 'stored', isArcaneDevice: true, devicePP: 7, deviceMaxPP: 10 },
    ],
    currentPP: 9,
    maxPP: 15,
    wounds: 1,
    bennies: 2,
    currentBennies: 2,
  };

  const hydrated = await ItemHydrator.hydrateActor(stubActor, mockClient);
  assert.equal(hydrated.skills[0].attribute, 'smarts');
  assert.equal(hydrated.edges[0].description, '<p>+2 em duas perícias.</p>');
  assert.equal(hydrated.hindrances[0].severity, 'minor');

  const actorDoc = convertToSwadeActor(hydrated, 'characters', { baseUrl: BASE });
  assert.equal(actorDoc.flags.swadetools.syncEnabled, true);
  assert.equal(actorDoc.flags.swadetools.actorId, 'actor-123');
  assert.equal(actorDoc.system.wounds.value, 1);
  assert.equal(actorDoc.system.bennies.value, 2);
  assert.equal(actorDoc.system.powerPoints.general.value, 9);
  assert.equal(actorDoc.system.powerPoints.general.max, 15);

  const armorItem = actorDoc.items.find((i) => i.name === 'Malha Rúnica');
  assert.equal(armorItem.type, 'armor');
  assert.equal(armorItem.system.armor, 3);
  assert.equal(armorItem.system.equipStatus, EQUIP_STATE.EQUIPPED);
  assert.deepEqual(armorItem.system.locations, { head: true, torso: true, arms: false, legs: false });

  const staffItem = actorDoc.items.find((i) => i.name === 'Cajado Arcano');
  assert.equal(staffItem.system.equipStatus, EQUIP_STATE.STORED);
  assert.equal(staffItem.system.isArcaneDevice, true);
  assert.equal(staffItem.system.powerPoints.value, 7);
  assert.equal(staffItem.system.powerPoints.max, 10);

  const ancestryItem = actorDoc.items.find((i) => i.type === 'ancestry');
  assert.equal(ancestryItem.name, 'Humano');
  assert.match(ancestryItem.system.description, /Versátil/);
});

test('convertFoundryActorToSwadeTools preserves round-trip integrity and computeActorSyncHash ignores timestamps', () => {
  const actorDoc = convertToSwadeActor({
    id: 'pc-1',
    name: 'Kael',
    type: 'character',
    attributes: { agility: 'd8', smarts: 'd6', spirit: 'd8', strength: 'd6', vigor: 'd6' },
    skills: [{ id: 's1', name: 'Atirar', die: 'd8', source: 'swade' }],
    equipment: [{ id: 'w1', name: 'Arco', type: 'weapon', damage: '2d6', status: 'equipped', quantity: 1 }],
    currentBennies: 3,
    wounds: 0,
    currentPP: 5,
    maxPP: 10,
    updatedAt: '2026-11-30T10:00:00Z',
  }, 'characters', { baseUrl: BASE });

  const payload1 = convertFoundryActorToSwadeTools(actorDoc, { id: 'pc-1', campaignId: 'camp-9', activeSources: ['swade'] }, { baseUrl: BASE });
  assert.equal(payload1.campaignId, 'camp-9');
  assert.equal(payload1.wounds, 0);
  assert.equal(payload1.currentBennies, 3);
  assert.equal(payload1.currentPP, 5);
  assert.equal(payload1.maxPP, 10);
  assert.equal(payload1.equipment[0].status, 'equipped');

  const h1 = computeActorSyncHash({ ...payload1, updatedAt: '2026-11-30T10:00:00Z' });
  const h2 = computeActorSyncHash({ ...payload1, updatedAt: '2026-11-30T12:00:00Z' });
  assert.equal(h1, h2);

  const changedPayload = { ...payload1, wounds: 2 };
  assert.notEqual(computeActorSyncHash(changedPayload), h1);
});

test('SwadeToolsRealtimeSync scopes exclusively to linked PCs/NPCs, respects anti-loop flags and LWW', async () => {
  const bestiaryNpc = { id: 'best-1', type: 'npc', flags: { swadetools: { syncEnabled: false, sourceId: 'lich' } } };
  assert.equal(shouldSyncFoundryActor(bestiaryNpc), false);

  const tokenNpc = { id: 'tok-1', type: 'character', isToken: true, flags: { swadetools: { syncEnabled: true, actorId: 'pc-1' } } };
  assert.equal(shouldSyncFoundryActor(tokenNpc), false);

  const remoteActor = {
    id: 'pc-1',
    name: 'Lyra',
    type: 'character',
    attributes: { agility: 'd8', smarts: 'd6', spirit: 'd8', strength: 'd6', vigor: 'd6' },
    skills: [{ name: 'Lutar', die: 'd8' }],
    wounds: 2,
    currentBennies: 1,
    updatedAt: new Date(Date.now() + 60_000).toISOString(),
  };

  let putCalls = [];
  let actorUpdates = [];
  let itemOps = [];

  const linkedActor = {
    id: 'foundry-pc-1',
    name: 'Lyra',
    type: 'character',
    img: 'icons/svg/mystery-man.svg',
    system: {
      attributes: { agility: { die: { sides: 8, modifier: 0 } } },
      wounds: { value: 0, max: 3 },
      fatigue: { value: 0, max: 2 },
      bennies: { value: 3, max: 3 },
      powerPoints: { general: { value: 0, max: 0 } },
      pace: { ground: 6, running: { die: 6, mod: 0 } },
      details: { currency: 0, biography: { value: '' }, notes: '', appearance: '', goals: '', archetype: '', species: { name: '' } },
      advances: { value: 0, list: [] },
    },
    items: [
      { id: 'old-anc', _id: 'old-anc', type: 'ancestry', name: 'Elfo', flags: {} },
    ],
    flags: {
      swadetools: {
        syncEnabled: true,
        actorId: 'pc-1',
        remoteUpdatedAt: '2026-11-29T00:00:00Z',
      },
    },
    async update(patch, opts) {
      actorUpdates.push({ patch, opts });
      if (patch.name) this.name = patch.name;
      if (patch['system.wounds']) this.system.wounds = patch['system.wounds'];
      if (patch['flags.swadetools']) this.flags.swadetools = patch['flags.swadetools'];
    },
    async deleteEmbeddedDocuments(type, ids, opts) {
      itemOps.push({ op: 'delete', type, ids, opts });
      this.items = this.items.filter((i) => !ids.includes(i.id));
    },
    async updateEmbeddedDocuments(type, docs, opts) {
      itemOps.push({ op: 'update', type, docs, opts });
    },
    async createEmbeddedDocuments(type, docs, opts) {
      itemOps.push({ op: 'create', type, docs, opts });
      const created = [];
      for (const d of docs) {
        const doc = { ...d, id: d._id };
        this.items.push(doc);
        created.push(doc);
      }
      return created;
    },
  };

  const mockClient = {
    baseUrl: BASE,
    token: 'tok',
    isAuthenticated: true,
    async verifySession() { return { username: 'gm' }; },
    async getCampaigns() { return []; },
    async getActor(id) { return id === 'pc-1' ? remoteActor : null; },
    async getCatalogsForSources() { return { byType: {}, homebrew: [] }; },
    async updateActor(id, payload) {
      putCalls.push({ id, payload });
      return { ...payload, id, updatedAt: new Date().toISOString() };
    },
  };

  const sync = new SwadeToolsRealtimeSync({
    client: mockClient,
    getActors: () => [bestiaryNpc, linkedActor],
    isEnabled: () => true,
    isGM: () => true,
    debounceMs: 10,
  });

  // 1. Anti-loop: ignore Foundry hooks triggered by swadetoolsSync itself
  assert.equal(sync.scheduleLocalPush(linkedActor, { swadetoolsSync: true }), false);
  assert.equal(sync.scheduleLocalPush(bestiaryNpc, {}), false);

  // 2. Pull remote actor_updated -> applies with { swadetoolsSync: true } and creates before deleting items safely
  const pullRes = await sync.handleRemoteActorUpdated('pc-1');
  assert.equal(pullRes.applied, true);
  assert.equal(actorUpdates[0].opts.swadetoolsSync, true);
  assert.equal(linkedActor.system.wounds.value, 2);
  assert.equal(itemOps[0].op, 'create');
  assert.equal(itemOps[0].opts.swadetoolsSync, true);
  assert.equal(itemOps.some((o) => o.op === 'delete' && o.opts?.swadetoolsSync === true), true);

  // 3. Re-applying identical remote event skips write (anti-loop / hash stability)
  const prevUpdateCount = actorUpdates.length;
  const redundantRes = await sync.handleRemoteActorUpdated('pc-1');
  assert.equal(redundantRes.applied, false);
  assert.equal(actorUpdates.length, prevUpdateCount);

  // 4. Local Foundry edit pushes to SWADEtools API
  linkedActor.system.wounds.value = 3;
  assert.equal(sync.scheduleLocalPush(linkedActor, {}), true);
  // While local edit is pending in debounce queue and newer than an older remoteUpdatedAt, remote pull yields to local (LWW)
  remoteActor.updatedAt = new Date(Date.now() - 10_000).toISOString();
  const lwwRes = await sync.handleRemoteActorUpdated('pc-1');
  assert.equal(lwwRes.applied, false);
  assert.equal(lwwRes.reason, 'local-newer');

  await new Promise((r) => setTimeout(r, 30));
  assert.equal(putCalls.length, 1);
  assert.equal(putCalls[0].id, 'pc-1');
  assert.equal(putCalls[0].payload.wounds, 3);
});

function createMockSettingsStore(initial = {}) {
  const store = new Map(Object.entries(initial));
  const registered = new Map(Object.keys(initial).map((k) => [k, true]));
  return {
    settings: registered,
    get(ns, key) {
      return store.get(`${ns}.${key}`);
    },
    async set(ns, key, val) {
      store.set(`${ns}.${key}`, val);
    },
  };
}

test('WorldRulesBridge syncs SWADEtools rulesConfig + native multi-currency (5+ coins) without touching SFC settings', async () => {
  const mockSettings = createMockSettingsStore({
    [`${MODULE_ID}.linkedCampaignId`]: '',
    [`${MODULE_ID}.worldCurrencyConfig`]: null,
    [`${MODULE_ID}.ruleComfortableContainer`]: false,
    [`${MODULE_ID}.ruleBankingSystem`]: false,
    [`${MODULE_ID}.ruleAmmoDie`]: false,
    [`${MODULE_ID}.ruleAllowBackgroundEdgesOnAdvance`]: false,
    [`${MODULE_ID}.rulePhysicalCurrencyItems`]: true,
    'swade.noPowerPoints': false,
    'swade.jokersWild': true,
    'swade.enableConviction': true,
    'swade.grittyDamage': false,
    'swade.woundCap': false,
    'swade.ammoManagement': false,
    'swade.ammoFromInventory': true,
    'swade.wealthType': 'die',
    'swade.currencyName': '$',
    'swade.pcStartingCurrency': 500,
    'swade.applyEncumbrance': false,
    'sfc.coinMap': { keep: 'untouched' },
    'sfc.useCoinItems': false,
  });

  const campaignUpdates = [];
  const campaign = {
    id: 'camp-rules-1',
    name: 'Campanha Teste',
    rulesConfig: {
      comfortableContainer: true,
      bankingSystem: true,
      ammoDie: true,
      allowBackgroundEdgesOnAdvance: false,
      woundLimit: true,
      customUntouchedFlag: 'keep-me',
      settingRules: {
        noPowerPoints: true,
        jokersWild: false,
        conviction: false,
        grittyDamage: true,
        duels: true,
      },
    },
    currencyConfig: {
      system: 'multi',
      startingGoldType: 'custom',
      startingGoldCustom: 250,
      currencies: [
        { id: 'pc', name: 'Peça de Cobre', symbol: 'PC', value: 0.01, weight: 0.02 },
        { id: 'pp', name: 'Peça de Prata', symbol: 'PP', value: 0.1, weight: 0.02 },
        { id: 'pe', name: 'Peça de Electro', symbol: 'PE', value: 0.5, weight: 0.02 },
        { id: 'po', name: 'Peça de Ouro', symbol: 'PO', value: 1, weight: 0.02 },
        { id: 'pl', name: 'Peça de Platina', symbol: 'PL', value: 10, weight: 0.02 },
      ],
    },
  };

  const bridge = new WorldRulesBridge({
    client: {
      isAuthenticated: true,
      async getCampaigns() { return [campaign]; },
      async updateCampaign(id, payload) {
        campaignUpdates.push({ id, payload });
        return { ...campaign, ...payload };
      },
    },
    settings: mockSettings,
    modules: new Map([['sfc', { active: true }]]),
    isGM: () => true,
  });

  await bridge.applyCampaignConfigToFoundry(campaign);
  const state = bridge.getWorldRulesState();

  assert.equal(state.linkedCampaignId, 'camp-rules-1');
  assert.equal(state.sfcConflictActive, true);
  assert.equal(state.isMultiCurrency, true);
  assert.equal(state.activeCurrencies.length, 5);
  assert.equal(state.activeCurrencies[4].symbol, 'PL');
  assert.equal(state.usePhysicalCoins, true);
  assert.equal(state.houseRules.comfortableContainer, true);
  assert.equal(state.houseRules.bankingSystem, true);
  assert.equal(state.houseRules.ammoDie, true);
  assert.equal(state.houseRules.allowBackgroundEdgesOnAdvance, false);
  assert.equal(mockSettings.get('swade', 'noPowerPoints'), true);
  assert.equal(mockSettings.get('swade', 'jokersWild'), false);
  assert.equal(mockSettings.get('swade', 'enableConviction'), false);
  assert.equal(mockSettings.get('swade', 'grittyDamage'), true);
  assert.equal(mockSettings.get('swade', 'woundCap'), true);
  assert.equal(mockSettings.get('swade', 'ammoManagement'), true);
  assert.equal(mockSettings.get('swade', 'ammoFromInventory'), false);
  assert.equal(mockSettings.get('swade', 'wealthType'), 'currency');
  assert.equal(mockSettings.get('swade', 'currencyName'), 'Peça de Ouro');
  assert.equal(mockSettings.get('swade', 'pcStartingCurrency'), 250);

  // SWADEtools never overwrites external SFC settings
  assert.deepEqual(mockSettings.get('sfc', 'coinMap'), { keep: 'untouched' });
  assert.equal(mockSettings.get('sfc', 'useCoinItems'), false);

  // Pushing updated rule from Foundry -> SWADEtools preserves untouched settingRules keys
  await bridge.saveWorldRulesAndPush({
    houseRules: { ...state.houseRules, allowBackgroundEdgesOnAdvance: true },
    swadeRules: { ...state.swadeRules, grittyDamage: false },
  });
  assert.equal(campaignUpdates.length, 1);
  assert.equal(campaignUpdates[0].id, 'camp-rules-1');
  assert.equal(campaignUpdates[0].payload.rulesConfig.allowBackgroundEdgesOnAdvance, true);
  assert.equal(campaignUpdates[0].payload.rulesConfig.customUntouchedFlag, 'keep-me');
  assert.equal(campaignUpdates[0].payload.rulesConfig.settingRules.duels, true);
  assert.equal(campaignUpdates[0].payload.rulesConfig.settingRules.grittyDamage, false);
});

test('Container weight reduction, Virtual Bank, Ammo Die roll, Background Edge warning & native coin round-trip', async () => {
  const worldCurrencyConfig = {
    system: 'multi',
    currencies: [
      { id: 'pc', name: 'Cobre', symbol: 'PC', value: 0.01, weight: 0.02 },
      { id: 'po', name: 'Ouro', symbol: 'PO', value: 1, weight: 0.02 },
    ],
  };

  // Forward actor conversion resolves container_<instanceId>, native flags.swadetools.coins + physical currency gear items, bankBalance, ammoDie
  const converted = convertToSwadeActor({
    id: 'pc-house-1',
    name: 'Aventureiro',
    type: 'character',
    equipment: [
      { id: 'eq-bag', instanceId: 'bag-1', name: 'Mochila Confortável', type: 'gear', weight: 2, isContainer: true, isComfortable: true, status: 'equipped' },
      { id: 'eq-rope', instanceId: 'rope-1', name: 'Corda', type: 'gear', weight: 10, quantity: 1, status: 'container_bag-1' },
      { id: 'eq-chest', instanceId: 'chest-1', name: 'Baú Guardado', type: 'gear', weight: 20, quantity: 1, status: 'stored' },
      { id: 'eq-pistol', instanceId: 'gun-1', name: 'Pistola', type: 'weapon', damage: '2d6', shots: 6, currentShots: 2, ammoDie: 'd10', status: 'equipped' },
    ],
    coins: { pc: 50, po: 40 },
    bankBalance: { po: 100 },
  }, 'characters', { baseUrl: BASE, worldCurrencyConfig });

  assert.equal(converted.flags.sfc, undefined);
  assert.deepEqual(converted.flags.swadetools.coins, { pc: 50, po: 40 });
  assert.equal(converted.system.details.currency, 40.5);
  assert.equal(converted.flags.swadetools.bankBalance.po, 100);

  const coinItems = converted.items.filter((i) => isCurrencyPhysicalItem(i));
  assert.equal(coinItems.length, 2);
  assert.equal(coinItems.find((i) => i.flags.swadetools.currencyId === 'po')?.system.quantity, 40);

  const bagItem = converted.items.find((i) => i.name === 'Mochila Confortável');
  const ropeItem = converted.items.find((i) => i.name === 'Corda');
  const pistolItem = converted.items.find((i) => i.name === 'Pistola');
  assert.equal(ropeItem.flags.swadetools.containerId, bagItem._id);
  assert.equal(pistolItem.flags.swadetools.ammoDie, 'd10');

  // Inject a leftover SFC physical coin Gear item to make sure reverse converter excludes both native and legacy coin items from equipment
  converted.items.push({ _id: 'sfc-coin-1', id: 'sfc-coin-1', type: 'gear', name: 'Ouro Legado', system: { weight: 0.02, quantity: 40 }, flags: { sfc: { type: 'silver' } } });

  // 1. Recipiente Confortável weight reduction (-50% of 10 = -5)
  converted.system.details.encumbrance = { value: 13.8, max: 20 };
  const savings = calculateComfortableWeightSavings(converted, { enabled: true });
  assert.equal(savings, 5);

  const mockBridge = {
    getWorldRulesState: () => ({
      sfcConflictActive: false,
      isMultiCurrency: true,
      usePhysicalCoins: true,
      worldCurrencyConfig,
      houseRules: {
        comfortableContainer: true,
        bankingSystem: true,
        ammoDie: true,
        allowBackgroundEdgesOnAdvance: false,
        physicalCurrencyItems: true,
      },
    }),
  };

  applyComfortableContainerWeight(converted, mockBridge);
  assert.equal(converted.system.details.encumbrance.value, 8.8);

  // Reverse conversion restores container_bag-1, bankBalance, coins (without coin physical gear items in equipment)
  const reversed = convertFoundryActorToSwadeTools(converted, {}, { baseUrl: BASE, worldCurrencyConfig });
  assert.equal(reversed.equipment.find((e) => e.name === 'Corda').status, 'container_bag-1');
  assert.equal(reversed.equipment.some((e) => e._id === 'sfc-coin-1' || isCurrencyPhysicalItem(e)), false);
  assert.equal(reversed.coins.po, 40);
  assert.equal(reversed.coins.pc, 50);
  assert.equal(reversed.bankBalance.po, 100);

  // 2. Virtual Bank Deposit & Withdraw updates native coins + system.details.currency
  const actorState = {
    type: 'character',
    flags: structuredClone(converted.flags),
    system: { details: { currency: 40.5 } },
    items: [],
    async update(patch) {
      if (patch['flags.swadetools.bankBalance']) this.flags.swadetools.bankBalance = patch['flags.swadetools.bankBalance'];
      if (patch['flags.swadetools.coins']) this.flags.swadetools.coins = patch['flags.swadetools.coins'];
      if (patch['system.details.currency'] !== undefined) this.system.details.currency = patch['system.details.currency'];
    },
  };
  const depRes = await depositToVirtualBank(actorState, 'po', 15, { rulesBridge: mockBridge });
  assert.equal(depRes.success, true);
  assert.equal(actorState.flags.swadetools.coins.po, 25);
  assert.equal(actorState.system.details.currency, 25.5);
  assert.equal(actorState.flags.swadetools.bankBalance.po, 115);

  const wdrRes = await withdrawFromVirtualBank(actorState, 'po', 5, { rulesBridge: mockBridge });
  assert.equal(wdrRes.success, true);
  assert.equal(actorState.flags.swadetools.coins.po, 30);
  assert.equal(actorState.system.details.currency, 30.5);
  assert.equal(actorState.flags.swadetools.bankBalance.po, 110);

  // 3. Ammo Die Roll (1-2 steps down & reloads; Vazio blocks)
  assert.equal(stepDownAmmoDie('d12'), 'd10');
  assert.equal(stepDownAmmoDie('d4'), 'Vazio');
  const gunDoc = {
    id: 'gun-1',
    name: 'Pistola',
    type: 'weapon',
    actor: { id: 'a1', name: 'PistolaUser', items: [] },
    system: { shots: 6, currentShots: 1, ammo: '' },
    flags: { [MODULE_ID]: { ammoDie: 'd6' } },
    async update(patch) {
      if (patch['flags.swadetools.ammoDie']) this.flags[MODULE_ID].ammoDie = patch['flags.swadetools.ammoDie'];
      if (patch['system.currentShots'] !== undefined) this.system.currentShots = patch['system.currentShots'];
    },
  };
  const reloadDrop = await handleAmmoDieReload(gunDoc, {
    rulesBridge: mockBridge,
    rollDieFn: async () => ({ total: 2 }),
    notifier: { warn() { }, info() { } },
    chatCreator: async () => { },
  });
  assert.equal(reloadDrop.handled, true);
  assert.equal(reloadDrop.nextDie, 'd4');
  assert.equal(gunDoc.system.currentShots, 6);

  gunDoc.flags[MODULE_ID].ammoDie = 'Vazio';
  const reloadEmpty = await handleAmmoDieReload(gunDoc, {
    rulesBridge: mockBridge,
    notifier: { warn() { }, info() { } },
    chatCreator: async () => { },
  });
  assert.equal(reloadEmpty.empty, true);

  // 4. Background Edge Warning on Advance (warns without blocking when rule is false & advances > 0)
  const warnings = [];
  const bgEdge = {
    name: 'Sangue Nobre',
    type: 'edge',
    system: { category: 'Antecedente' },
    parent: { documentName: 'Actor', name: 'Kael', system: { advances: { value: 2, list: [{}, {}] } } },
  };
  const edgeWarn = checkBackgroundEdgeOnAdvance(bgEdge, {}, {
    rulesBridge: mockBridge,
    notifier: { warn: (m) => warnings.push(m) },
    chatCreator: async () => { },
  });
  assert.equal(edgeWarn.warned, true);
  assert.equal(warnings.length, 1);

  // Native helper round-trip
  const nativeState = swadeToolsCoinsToNativeState({ coins: { pc: 12, po: 8 } }, worldCurrencyConfig);
  assert.equal(nativeState.totalCurrency, 8.12);
  assert.deepEqual(
    nativeActorCoinsToSwadeTools({ flags: { [MODULE_ID]: { coins: nativeState.coins } } }, worldCurrencyConfig),
    { pc: 12, po: 8 }
  );
});

test('Currency Engine: legacy SFC migration, converter/exchange, automatic change, weight & single mode', async () => {
  const multiCfg = {
    system: 'multi',
    currencies: [
      { id: 'pc', name: 'Peça de Cobre', symbol: 'PC', value: 0.01, weight: 0.01 },
      { id: 'pp', name: 'Peça de Prata', symbol: 'PP', value: 0.1, weight: 0.01 },
      { id: 'po', name: 'Peça de Ouro', symbol: 'PO', value: 1, weight: 0.02 },
      { id: 'pl', name: 'Peça de Platina', symbol: 'PL', value: 10, weight: 0.02 },
      { id: 'pm', name: 'Moeda Astral', symbol: 'MA', value: 100, weight: 0.05 },
    ],
  };

  // 1. Legacy SFC migration strips flags.sfc + removes legacy sfc items + creates native coins & physical gear items
  const legacyActor = {
    id: 'act-leg-1',
    name: 'Veterano Legado',
    type: 'character',
    system: { details: { currency: 0 } },
    flags: {
      sfc: { copperCount: 25, silverCount: 14, goldCount: 3, platCount: 1 },
    },
    items: [
      { _id: 'old-sfc-1', id: 'old-sfc-1', name: 'Ouro SFC', type: 'gear', system: { quantity: 3 }, flags: { sfc: { type: 'gold' } } },
    ],
    async update(patch) {
      if (patch['system.details.currency'] !== undefined) this.system.details.currency = patch['system.details.currency'];
      if (patch[`flags.${MODULE_ID}.coins`]) this.flags[MODULE_ID] = { ...(this.flags[MODULE_ID] || {}), coins: patch[`flags.${MODULE_ID}.coins`] };
      if (patch[`flags.${MODULE_ID}.migratedFromSfc`]) this.flags[MODULE_ID].migratedFromSfc = true;
      if ('flags.-=sfc' in patch) delete this.flags.sfc;
    },
    async deleteEmbeddedDocuments(_t, ids) {
      this.items = this.items.filter((i) => !ids.includes(i.id || i._id));
    },
    async updateEmbeddedDocuments(_t, docs) {
      for (const d of docs) {
        const idx = this.items.findIndex((i) => (i.id || i._id) === d._id);
        if (idx >= 0) this.items[idx] = { ...this.items[idx], ...d };
      }
    },
    async createEmbeddedDocuments(_t, docs) {
      this.items.push(...docs.map((d) => ({ ...d, id: d._id })));
    },
  };

  assert.deepEqual(legacySfcToCoinsMap(legacyActor, multiCfg), { pc: 25, pp: 14, po: 3, pl: 1, pm: 0 });
  const migRes = await migrateActorLegacySfcToNative(legacyActor, multiCfg, { usePhysicalCoins: true });
  assert.equal(migRes.migrated, true);
  assert.equal(legacyActor.flags.sfc, undefined);
  assert.deepEqual(legacyActor.flags[MODULE_ID].coins, { pc: 25, pp: 14, po: 3, pl: 1, pm: 0 });
  assert.equal(legacyActor.system.details.currency, 14.65);
  assert.equal(legacyActor.items.some((i) => Boolean(i.flags?.sfc)), false);
  assert.equal(legacyActor.items.filter((i) => isCurrencyPhysicalItem(i)).length, 4);

  // Comfortable container also cuts physical currency item weight by 50%
  const backpack = { _id: 'bp-1', id: 'bp-1', name: 'Pochete Confortável', type: 'gear', system: { weight: 0, equipStatus: EQUIP_STATE.EQUIPPED }, flags: { [MODULE_ID]: { isContainer: true, isComfortable: true } } };
  const poItem = legacyActor.items.find((i) => i.flags?.[MODULE_ID]?.currencyId === 'po');
  poItem.flags[MODULE_ID].containerId = 'bp-1';
  const coinBagActor = {
    ...legacyActor,
    system: { details: { encumbrance: { value: computeTotalCoinsWeight({ pc: 0, pp: 0, po: 100, pl: 0, pm: 0 }, multiCfg) } } },
    items: [backpack, { ...poItem, system: { ...poItem.system, quantity: 100, weight: 0.02 } }],
  };
  assert.equal(calculateComfortableWeightSavings(coinBagActor, { enabled: true }), 1);

  // 2. Add, Remove w/ automatic change, Exchange converter & Optimal Consolidation
  const added = addCoinsToMap({ pc: 0, pp: 0, po: 2, pl: 0, pm: 0 }, multiCfg, { mode: 'currency', currencyAmount: 1.25 });
  assert.equal(added.success, true);
  assert.equal(added.totalCurrency, 3.25);
  assert.deepEqual(added.coins, { pc: 5, pp: 2, po: 3, pl: 0, pm: 0 });

  const spent = removeCoinsFromMap({ pc: 0, pp: 0, po: 2, pl: 0, pm: 0 }, multiCfg, { mode: 'currency', currencyAmount: 0.35 });
  assert.equal(spent.success, true);
  assert.equal(spent.totalCurrency, 1.65);
  assert.deepEqual(spent.coins, { pc: 5, pp: 6, po: 1, pl: 0, pm: 0 });

  const conv = convertBetweenCurrencies({ pc: 250, pp: 0, po: 0, pl: 0, pm: 0 }, multiCfg, 'pc', 'po', 250);
  assert.equal(conv.success, true);
  assert.equal(conv.outputAmount, 2);
  assert.equal(conv.consumedFromAmount, 200);
  assert.equal(conv.coins.pc, 50);
  assert.equal(conv.coins.po, 2);

  const opt = consolidateCoinsOptimal({ pc: 150, pp: 12, po: 11, pl: 0, pm: 0 }, multiCfg);
  assert.equal(opt.success, true);
  assert.equal(opt.coins.pl, 1);
  assert.equal(opt.coins.po, 3);
  assert.equal(opt.coins.pp, 7);
  assert.equal(opt.coins.pc, 0);
  assert.equal(computeTotalCurrencyValue(opt.coins, multiCfg), 13.7);

  // 3. Single currency mode keeps physical gear items disabled and maps directly to system.details.currency
  const singleCfg = {
    system: 'single',
    currencies: [{ id: 'dollars', name: 'Dólares', symbol: '$', value: 1, weight: 0.01 }],
  };
  const singleActor = convertToSwadeActor({
    id: 'pc-single-1',
    name: 'Pistoleiro',
    type: 'character',
    startingGold: 500,
    goldSpent: 120,
  }, 'characters', { baseUrl: BASE, worldCurrencyConfig: singleCfg });
  assert.equal(singleActor.system.details.currency, 380);
  assert.equal(singleActor.items.some((i) => isCurrencyPhysicalItem(i)), false);
});

test('advances mapping converts SWADEtools string types/ranks, plannedAdvances, and Foundry Collection round-trip', () => {
  const macheteLike = {
    id: 'machete-1',
    name: 'Machete Mata',
    type: 'character',
    attributes: { agility: 'd8', smarts: 'd6', spirit: 'd6', strength: 'd8', vigor: 'd8' },
    skills: [{ name: 'Lutar', die: 'd10' }, { name: 'Atirar', die: 'd8' }],
    powers: [{ name: 'Raio', arcane: 'Magia', pp: 1 }],
    powerPoints: 10,
    advances: [
      { id: 'a1', type: 'attribute', name: 'Atributo: Agilidade d6->d8', attribute: 'agility' },
      { id: 'a2', type: 'edge', name: 'Rápido no Gatilho', stage: 'Novato' },
      { id: 'a3', type: 'skill_single', name: 'Lutar d8->d10', skillsChanged: [{ name: 'Lutar', prev: 8, new: 10 }] },
      { id: 'a4', type: 'skill_dual', name: 'Furtividade & Perceber', skillsChanged: [{ name: 'Furtividade', prev: 4, new: 6 }, { name: 'Perceber', prev: 4, new: 6 }] },
      { id: 'a5', type: 'hindrance', name: 'Remover Complicação: Caolho', rank: 'Experiente' },
      { id: 'a6', type: 'power', name: 'Novo Poder: Dissipar' },
    ],
    plannedAdvances: [
      { id: 'p1', type: 'edge', name: 'Matador de Gigantes', stage: 'Veterano' },
    ],
  };

  const converted = convertToSwadeActor(macheteLike, 'characters');
  const adv = converted.system.advances;
  assert.equal(adv.value, 6);
  assert.equal(adv.rank, 'Seasoned');
  assert.equal(adv.list.length, 7);
  assert.deepEqual(
    adv.list.map((a) => a.type),
    [3, 0, 1, 2, 4, 0, 0]
  );
  assert.equal(adv.list[1].notes, 'Rápido no Gatilho');
  assert.equal(adv.list[4].rank, 1);
  assert.equal(adv.list[5].planned, false);
  assert.equal(adv.list[6].planned, true);
  assert.equal(adv.list[6].rank, 2);
  assert.equal(converted.system.details.parryBaseSwid, 'lutar');
  assert.deepEqual(converted.system.powerPoints.Magia, { value: 10, max: 10 });

  // Simulate Foundry v14 expanded mode converting advances.list into a Collection object
  const collectionList = {
    contents: converted.system.advances.list,
    [Symbol.iterator]() {
      return this.contents[Symbol.iterator]();
    },
  };
  const liveActorMock = {
    ...converted,
    system: {
      ...converted.system,
      advances: { ...converted.system.advances, list: collectionList },
    },
  };

  const reversed = convertFoundryActorToSwadeTools(liveActorMock, macheteLike);
  assert.equal(reversed.advances.length, 6);
  assert.equal(reversed.plannedAdvances.length, 1);
  assert.equal(reversed.advances[2].type, 'skill_single');
  assert.equal(reversed.advances[2].skillsChanged[0].name, 'Lutar');
  assert.equal(reversed.plannedAdvances[0].name, 'Matador de Gigantes');
  assert.equal(computeActorSyncHash(macheteLike), computeActorSyncHash(reversed));
});

test('slugify, Edge requirements deduplication, batchSize weight, and weapon reloadType satisfy SWADE v6 schemas', () => {
  const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const longName =
    'Bote: Pode saltar 1d6 quadros para ganhar +4 no seu ataque e dano. No entanto, ao realizar esta manobra seu Aparar é reduzido';
  const swid = slugify(longName);
  assert.ok(swid.length <= 64);
  assert.ok(SLUG_REGEX.test(swid), `Invalid SWID generated: ${swid}`);
  assert.notEqual(slugify('any'), 'any');
  assert.ok(SLUG_REGEX.test(slugify('any')));

  const dedupedReqs = parseRequirements([
    { type: 'rank', value: 'Experiente' },
    { type: 'rank', value: 'Veterano' },
    { type: 'wildCard', value: true },
    { type: 'wildCard', value: false },
    { type: 'attribute', selector: 'Força', value: 'd8' },
  ]);
  assert.equal(dedupedReqs.filter((r) => r.type === 'rank').length, 1);
  assert.equal(dedupedReqs.find((r) => r.type === 'rank').value, 1);
  assert.equal(dedupedReqs.filter((r) => r.type === 'wildCard').length, 1);
  assert.equal(dedupedReqs.find((r) => r.type === 'attribute').selector, 'forca');

  // Deadlands ammo batchSize normalization (weight 2 for 50 rounds -> 0.04 per bullet, qty 50 -> total 2 lbs)
  const ammoItem = convertToSwadeItem(
    { name: 'Munição Média (Revólver)', weight: 2, ammoQuantity: 50, price: 2 },
    'equipment'
  );
  assert.equal(ammoItem.system.quantity, 50);
  assert.equal(ammoItem.system.weight, 0.04);
  assert.equal(ammoItem.flags[MODULE_ID].batchSize, 50);

  // Ranged weapon with shots > 0 receives valid non-'none' reloadType
  const revolver = convertToSwadeItem(
    { name: 'Colt Peacemaker (.45)', type: 'weapon', damage: '2d6+1', range: '12/24/48', rof: 1, ap: 1, shots: 6 },
    'equipment'
  );
  assert.equal(revolver.system.reloadType, 'single');
  assert.equal(revolver.system.shots, 6);
  assert.equal(revolver.system.ap, 1);
});

test('convertCompanionToSwadeActor converts mounts, allies, and vehicles cleanly', () => {
  const horse = convertCompanionToSwadeActor(
    {
      id: 'comp_1',
      name: 'Relâmpago',
      type: 'Montaria',
      bestiaryData: {
        name: 'Cavalo de Guerra',
        attributes: { agility: 'd8', smarts: 'd4(A)', spirit: 'd6', strength: 'd12', vigor: 'd10' },
        skills: [{ name: 'Lutar', die: 'd6' }],
        pace: 10,
      },
      notes: 'Corcel treinado',
    },
    { id: 'pc-99', name: 'Xerife' }
  );
  assert.equal(horse.type, 'npc');
  assert.equal(horse.name, 'Relâmpago');
  assert.equal(horse.prototypeToken.actorLink, true);
  assert.equal(horse.prototypeToken.disposition, 1);
  assert.equal(horse.flags[MODULE_ID].companionOfActorId, 'pc-99');
  assert.equal(horse.flags[MODULE_ID].sourceId, 'comp_1');

  const wagon = convertCompanionToSwadeActor(
    {
      id: 'comp_veh_1',
      name: 'Diligência Blindada',
      type: 'Veículo',
      vehicleData: { name: 'Diligência Blindada', size: 4, handling: -1, toughness: '14 (4)', crew: '1+4', topSpeed: '20 km/h' },
    },
    { id: 'pc-99', name: 'Xerife' }
  );
  assert.equal(wagon.type, 'vehicle');
  assert.equal(wagon.system.size, 4);
  assert.equal(wagon.system.crew.required.max, 1);
  assert.equal(wagon.system.crew.optional.max, 4);
});

test('WorldRulesBridge syncs PT-BR coreSkills/parry and imports + binds actionDeck', async () => {
  const settings = createMockSettingsStore({
    [`${MODULE_ID}.linkedCampaignId`]: 'camp-1',
    [`${MODULE_ID}.rulePtBrCoreSkills`]: true,
    'swade.coreSkills': 'Athletics, Common Knowledge, Notice, Persuasion, Stealth',
    'swade.parryBaseSkill': 'Fighting',
    'swade.parryBaseSwid': 'fighting',
    'swade.actionDeck': '',
  });
  const worldCards = [];
  const bridge = new WorldRulesBridge({
    client: {
      baseUrl: BASE,
      isAuthenticated: true,
      async getCompendium(type, src) {
        if (type === 'decks' && src === 'deadlands') {
          return [{ id: 'deadlands-deck', name: 'Baralho Deadlands', source: 'deadlands', cards: [{ name: 'Ás de Espadas', suit: 'espadas', value: 14 }] }];
        }
        return [];
      },
    },
    settings,
    cards: () => worldCards,
    isGM: () => true,
    createCardsDoc: async (doc) => {
      const created = { ...doc, id: 'created-deck-123' };
      worldCards.push(created);
      return created;
    },
  });

  await bridge.applyCampaignConfigToFoundry({
    id: 'camp-1',
    name: 'Oeste Estranho',
    rulesConfig: { actionDeck: 'deadlands', ptBrCoreSkills: true },
  });

  assert.equal(settings.get('swade', 'coreSkills'), 'Atletismo, Conhecimento Comum, Perceber, Persuasão, Furtividade');
  assert.equal(settings.get('swade', 'parryBaseSwid'), 'lutar');
  assert.equal(settings.get('swade', 'actionDeck'), 'created-deck-123');
});

test('world-converter transforms SWADEtools markdown, planner chapters, GM tools, map Scene (v14 levels), and playlist', () => {
  const html = convertSwadeToolsMarkdownToHtml(
    '> 🤫 **[SEGREDO DO MESTRE]**\n> O xerife trabalha para os trilhos.\n\n> 📜 **[LER EM VOZ ALTA PARA OS JOGADORES]**\n> O trem apita na neblina.\n\n![Mapa](uploads/cena.webp)\n[audio:uploads/trem.ogg]',
    { baseUrl: BASE }
  );
  assert.ok(html.includes('<section class="secret">'));
  assert.ok(html.includes('<blockquote><p><strong>📜 Ler em Voz Alta</strong></p>'));
  assert.ok(html.includes(`${BASE}/uploads/cena.webp`));
  assert.ok(html.includes(`<audio controls src="${BASE}/uploads/trem.ogg">`));

  const campaign = {
    id: 'camp-dl',
    name: 'San Gabriel',
    setting: 'deadlands',
    description: 'Praga estranha no Colorado.',
    mapData: {
      imageUrl: 'uploads/maps/san-gabriel.webp',
      width: 2000,
      height: 1000,
      markers: [
        { id: 'm1', title: 'Mina de San Pedro', x: 500, y: 250, category: 'dungeon', color: '#e74c3c', description: 'Mina abandonada', gmNotes: 'Tem zumbis', isSecret: false },
        { id: 'm2', title: 'Covil Secreto', x: 100, y: 100, category: 'danger', color: '#8e44ad', isSecret: true },
      ],
    },
    planner: {
      campaigns: [
        {
          id: 'arc1',
          name: 'Livro 1',
          chapters: [
            {
              id: 'ch1',
              name: 'Capítulo 1: A Praga',
              description: 'Introdução',
              sessions: [
                {
                  id: 's1',
                  name: 'Sessão 1',
                  audioTrack: 'uploads/audio/saloon.ogg',
                  parts: [
                    { id: 'p1', type: 'location', name: 'Saloon Estrela', atmosphere: 'Tenso', dangerLevel: 'Medo 2', clues: 'Perceber d6', description: '[audio:uploads/audio/mina.ogg]\nUm saloon agitado.' },
                    {
                      id: 'p2',
                      type: 'encounter',
                      name: 'Emboscada na Mina',
                      description: 'Tiros na entrada.',
                      monsters: [{ name: 'Pistoleiro', source: 'deadlands', qty: 3 }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  };

  const tree = extractPlannerTree(campaign, [], { baseUrl: BASE });
  assert.equal(tree.chapters.length, 1);
  assert.equal(tree.encounters.length, 1);
  assert.equal(tree.audioTracks.length, 2);

  const actorLookup = new Map([['deadlands::pistoleiro', { id: 'actor-pist-1', name: 'Pistoleiro' }]]);
  const chJournal = convertChapterToJournal(tree.chapters[0], campaign, { actorLookup, baseUrl: BASE });
  assert.equal(chJournal.name, 'Capítulo 1: A Praga');
  assert.equal(chJournal.pages.length, 4);
  const encPage = chJournal.pages.find((p) => p.name.includes('Emboscada na Mina'));
  assert.ok(encPage.text.content.includes('@UUID[Actor.actor-pist-1]{Pistoleiro}'));
  assert.ok(encPage.text.content.includes('3x'));

  const overview = convertCampaignOverviewToJournal(campaign, {
    diary: 'Notas privadas',
    factions: [{ name: 'Ferrovia Wasatch', status: 'Hostil', notes: 'Controla o vale' }],
    clocks: [{ name: 'Contágio', filled: 2, segments: 6 }],
  });
  assert.equal(overview.pages.length, 3);
  assert.equal(overview.pages[1].ownership.default, 0);
  assert.ok(overview.pages[2].text.content.includes('■■□□□□'));

  const mapDocs = convertWorldMapToSceneAndJournal(campaign, { baseUrl: BASE });
  assert.equal(mapDocs.scene.levels[0]._id, 'defaultLevel0000');
  assert.equal(mapDocs.scene.levels[0].background.src, `${BASE}/uploads/maps/san-gabriel.webp`);
  assert.equal(mapDocs.scene.notes.length, 2);
  // Inverted Y from Leaflet bottom-left (250 on 1000 height -> 750)
  assert.equal(mapDocs.scene.notes[0].x, 500);
  assert.equal(mapDocs.scene.notes[0].y, 750);
  assert.equal(mapDocs.scene.notes[1].global, false);
  assert.equal(mapDocs.journal.pages[1].ownership.default, 0);

  const playlist = convertCampaignAudioToPlaylist(campaign, tree, { baseUrl: BASE });
  assert.equal(playlist.sounds.length, 2);
});

test('resolveEncounterActors and launchEncounterOnTable spawn qty tokens and combatants', async () => {
  const upserted = [];
  const resolved = await resolveEncounterActors(
    [{ name: 'Zumbi do Oeste', source: 'deadlands', qty: 2 }],
    { id: 'c1', name: 'Deadlands' },
    {
      client: {
        async getCatalogsForSources() {
          return {
            byType: {
              bestiary: [
                { id: 'b-zumbi', name: 'Zumbi do Oeste', source: 'deadlands', type: 'npc', attributes: { vigor: 'd8' } },
              ],
            },
            homebrew: [],
          };
        },
      },
      existingActors: () => [],
      upsertFn: async (_docName, _colKey, data) => {
        const doc = { ...data, id: 'world-zumbi-1', async getTokenDocument(overrides) { return { name: data.name, actorId: 'world-zumbi-1', ...overrides }; } };
        upserted.push(doc);
        return { status: 'created', doc };
      },
    }
  );
  assert.equal(upserted.length, 1);

  const spawnedTokens = [];
  const addedCombatants = [];
  const mockScene = {
    id: 'scene-1',
    width: 1000,
    height: 1000,
    grid: { size: 100 },
    async createEmbeddedDocuments(type, docs) {
      if (type === 'Token') {
        const res = docs.map((d, idx) => ({ ...d, id: `tok-${idx}` }));
        spawnedTokens.push(...res);
        return res;
      }
      return [];
    },
  };
  const mockCombat = {
    async createEmbeddedDocuments(type, docs) {
      if (type === 'Combatant') addedCombatants.push(...docs);
      return docs;
    },
  };

  const launchRes = await launchEncounterOnTable(
    { name: 'Ataque no Cemitério', monsters: [{ name: 'Zumbi do Oeste', source: 'deadlands', qty: 2 }] },
    { id: 'c1', name: 'Deadlands' },
    { scene: mockScene, combat: mockCombat, actorLookup: resolved.actorLookup }
  );
  assert.equal(launchRes.spawnedTokens, 2);
  assert.equal(launchRes.combatantsAdded, 2);
  assert.equal(addedCombatants[0].tokenId, 'tok-0');
});

test('Irmã Guadalupe mounts, vehicles, nested comfortable containers, bestiary photo/stats hydration, and bidirectional sync round-trip', async () => {
  const irmãGuadalupe = {
    id: 'pc-guadalupe',
    name: 'Irmã Guadalupe',
    type: 'character',
    source: 'deadlands',
    activeSources: ['swade', 'deadlands'],
    attributes: { agility: 'd6', smarts: 'd8', spirit: 'd10', strength: 'd6', vigor: 'd6' },
    skills: [{ id: 'sk-cav', name: 'Cavalgar', die: 'd6', source: 'swade' }],
    equipment: [
      {
        id: 'k5JBa4vEiFilwwjj',
        instanceId: 'eq-cav-1',
        name: 'Cavalo',
        type: 'Montaria',
        weight: 500,
        price: 150,
        source: 'deadlands',
        bestiaryLink: 'Cavalo (SWADE Regras Básicas)',
        img: 'assets/dl/equipment/cavalo.webp',
      },
      {
        id: 'eq-bag',
        instanceId: 'eq-alforje',
        name: 'Alforje',
        type: 'gear',
        weight: 3,
        isContainer: true,
        isComfortable: true,
        status: 'mount_eq-cav-1',
      },
      {
        id: 'eq-tent',
        instanceId: 'eq-barraca',
        name: 'Barraca',
        type: 'gear',
        weight: 10,
        status: 'container_eq-alforje',
      },
      {
        id: 'eq-gun',
        instanceId: 'eq-pistola',
        name: 'Pistola',
        type: 'weapon',
        damage: '2d6',
        range: '12/24/48',
        shots: 6,
        weight: 4,
        status: 'carried',
      },
      {
        id: 'eq-pack',
        instanceId: 'eq-mochila',
        name: 'Mochila Confortável',
        type: 'gear',
        weight: 2,
        isContainer: true,
        isComfortable: true,
        status: 'carried',
      },
      {
        id: 'eq-rope',
        instanceId: 'eq-corda',
        name: 'Corda',
        type: 'gear',
        weight: 8,
        status: 'container_eq-mochila',
      },
      {
        id: 'veh-stage',
        instanceId: 'eq-veh-1',
        name: 'Diligência',
        type: 'Veículo',
        weight: 2000,
        img: 'assets/dl/vehicles/stagecoach.webp',
      },
      {
        id: 'eq-chest',
        instanceId: 'eq-bau',
        name: 'Baú da Diligência',
        type: 'gear',
        weight: 20,
        status: 'vehicle_eq-veh-1',
      },
    ],
    companions: [
      {
        id: 'companion_eq-cav-1',
        linkedItemId: 'eq-cav-1',
        name: 'Cavalo',
        type: 'Montaria',
        pace: 6,
        parry: 4,
        toughness: 8,
        size: 2,
        notes: 'Montaria de viagem.',
      },
      {
        id: 'companion_eq-veh-1',
        linkedItemId: 'eq-veh-1',
        name: 'Diligência',
        type: 'Veículo',
        vehicleData: { handling: -1, toughness: '14 (2)', size: 4 },
      },
    ],
  };

  let requestedTypes = [];
  const mockClient = {
    async getCatalogsForSources(sources, types) {
      requestedTypes = types;
      return {
        byType: {
          bestiary: [
            {
              id: 'O4Thiju7aNVVt25D',
              name: 'Cavalo',
              source: 'swade',
              img: 'assets/rules/Horse.webp',
              wildcard: false,
              attributes: { agility: 'd8', smarts: 'd4', spirit: 'd6', strength: 'd12', vigor: 'd8' },
              stats: { pace: 6, parry: 4, toughness: 8, size: 2 },
              skills: [{ name: 'Lutar', die: 'd4' }, { name: 'Perceber', die: 'd6' }],
              specialAbilities: [{ name: 'Coice', description: '+2 de dano após correr.' }],
              weapons: [{ name: 'Cascos / Coice', damage: '@for+d4' }],
            },
          ],
          vehicles: [],
          equipment: [],
          skills: [],
          edges: [],
          hindrances: [],
          powers: [],
          abilities: [],
          races: [],
        },
        homebrew: [],
      };
    },
  };

  const hydrated = await ItemHydrator.hydrateActor(irmãGuadalupe, mockClient);
  assert.ok(requestedTypes.includes('bestiary'));
  assert.ok(requestedTypes.includes('vehicles'));
  assert.equal(hydrated.companions[0].img, 'assets/dl/equipment/cavalo.webp');
  assert.equal(hydrated.companions[0].bestiaryData.attributes.strength, 'd12');
  assert.equal(hydrated.companions[0].bestiaryData.specialAbilities[0].name, 'Coice');

  // PC Actor conversion: Mount/Vehicle items stay STORED (0 lbs) and mount/vehicle cargo moves out
  const pcDoc = convertToSwadeActor(hydrated, 'characters', { baseUrl: BASE });
  const pcHorseStub = pcDoc.items.find((i) => i.name === 'Cavalo');
  const pcVehStub = pcDoc.items.find((i) => i.name === 'Diligência');
  assert.equal(pcHorseStub.system.equipStatus, EQUIP_STATE.STORED);
  assert.equal(pcHorseStub.flags.swadetools.isMount, true);
  assert.equal(pcVehStub.system.equipStatus, EQUIP_STATE.STORED);
  assert.equal(pcVehStub.flags.swadetools.isVehicle, true);

  assert.equal(pcDoc.items.some((i) => i.name === 'Alforje' || i.name === 'Barraca' || i.name === 'Baú da Diligência'), false);
  const pcPack = pcDoc.items.find((i) => i.name === 'Mochila Confortável');
  const pcRope = pcDoc.items.find((i) => i.name === 'Corda');
  assert.equal(pcRope.flags.swadetools.containerId, pcPack._id);
  assert.equal(calculateComfortableWeightSavings(pcDoc, { enabled: true }), 4);

  // Cavalo NPC conversion: inherits Cavalo photo + bestiary stats/abilities + Alforje/Barraca with comfortable container
  const cavaloDoc = convertCompanionToSwadeActor(hydrated.companions[0], hydrated, { baseUrl: BASE });
  assert.equal(cavaloDoc.type, 'npc');
  assert.equal(cavaloDoc.img, `${BASE}/assets/dl/equipment/cavalo.webp`);
  assert.equal(cavaloDoc.system.attributes.strength.die.sides, 12);
  assert.equal(cavaloDoc.flags.swadetools.companionOfActorId, 'pc-guadalupe');
  assert.equal(cavaloDoc.flags.swadetools.linkedItemId, 'eq-cav-1');

  const innateKick = cavaloDoc.items.find((i) => i.name === 'Cascos / Coice');
  assert.equal(innateKick.flags.swadetools.isCompanionInnate, true);

  const cavAlforje = cavaloDoc.items.find((i) => i.name === 'Alforje');
  const cavBarraca = cavaloDoc.items.find((i) => i.name === 'Barraca');
  assert.ok(cavAlforje);
  assert.ok(cavBarraca);
  assert.equal(cavAlforje.system.equipStatus, EQUIP_STATE.CARRIED);
  assert.equal(cavBarraca.flags.swadetools.containerId, cavAlforje._id);
  assert.equal(cavBarraca.flags.swadetools.insideComfortable, true);
  assert.equal(calculateComfortableWeightSavings(cavaloDoc, { enabled: true }), 5);

  // Vehicle conversion: receives Baú da Diligência cargo item and equipment photo
  const vehDoc = convertCompanionToSwadeActor(hydrated.companions[1], hydrated, { baseUrl: BASE });
  assert.equal(vehDoc.type, 'vehicle');
  assert.equal(vehDoc.img, `${BASE}/assets/dl/vehicles/stagecoach.webp`);
  assert.ok(vehDoc.items.find((i) => i.name === 'Baú da Diligência'));

  // Apply comfortable savings onto Vehicle cargo too
  vehDoc.system.cargo = { value: 20 };
  const alforjeOnVeh = convertToSwadeItem({ instanceId: 'vbag', name: 'Baú Forrado', type: 'gear', weight: 2, isContainer: true, isComfortable: true, status: 'carried' }, 'equipment', {});
  const rifleOnVeh = convertToSwadeItem({ instanceId: 'vrif', name: 'Rifle', type: 'weapon', weight: 8, status: `container_${alforjeOnVeh._id}` }, 'equipment', {});
  alforjeOnVeh.id = alforjeOnVeh._id;
  vehDoc.items.push(alforjeOnVeh, rifleOnVeh);
  const vehRulesBridge = { getWorldRulesState: () => ({ houseRules: { comfortableContainer: true } }) };
  assert.equal(applyComfortableContainerWeight(vehDoc, vehRulesBridge), 4);
  assert.equal(vehDoc.system.cargo.value, 16);

  // Reverse conversion reconstructs PC + Cavalo + Vehicle items cleanly without leaking Coice into PC equipment
  const cavaloForReverse = { ...cavaloDoc, id: 'foundry-cav-1', items: cavaloDoc.items.map((i) => ({ ...i, id: i._id })) };
  const vehForReverse = { ...vehDoc, id: 'foundry-veh-1', items: vehDoc.items.filter((i) => i.name === 'Baú da Diligência').map((i) => ({ ...i, id: i._id })) };
  const reversed = convertFoundryActorToSwadeTools(pcDoc, hydrated, {
    baseUrl: BASE,
    companionActors: [cavaloForReverse, vehForReverse],
  });

  assert.equal(reversed.equipment.some((e) => e.name === 'Cascos / Coice'), false);
  const revAlforje = reversed.equipment.find((e) => e.name === 'Alforje');
  const revBarraca = reversed.equipment.find((e) => e.name === 'Barraca');
  const revBau = reversed.equipment.find((e) => e.name === 'Baú da Diligência');
  const revRope = reversed.equipment.find((e) => e.name === 'Corda');
  assert.equal(revAlforje.status, 'mount_eq-cav-1');
  assert.equal(revBarraca.status, 'container_eq-alforje');
  assert.equal(revBau.status, 'vehicle_eq-veh-1');
  assert.equal(revRope.status, 'container_eq-mochila');

  // Hash differentiates item moved between PC carried and mount_xxx
  const movedHash = computeActorSyncHash({
    ...reversed,
    equipment: reversed.equipment.map((e) => (e.name === 'Pistola' ? { ...e, status: 'mount_eq-cav-1' } : e)),
  });
  assert.notEqual(computeActorSyncHash(reversed), movedHash);

  // Editing Companion Actor in Foundry schedules owner PC push in SwadeToolsRealtimeSync
  const barracaOnCavalo = cavaloForReverse.items.find((i) => i.name === 'Barraca');
  barracaOnCavalo.system.quantity = 2;

  const pushTriggered = [];
  const sync = new SwadeToolsRealtimeSync({
    client: {
      baseUrl: BASE,
      token: 'tok',
      isAuthenticated: true,
      async getActor() { return hydrated; },
      async updateActor(_id, payload) { pushTriggered.push(payload); return { ...payload, updatedAt: new Date().toISOString() }; },
    },
    getActors: () => [
      { ...pcDoc, id: 'foundry-pc-guadalupe', async update() {} },
      cavaloForReverse,
    ],
    isEnabled: () => true,
    isGM: () => true,
    debounceMs: 10,
  });
  assert.equal(sync.scheduleLocalPush(cavaloForReverse, {}), true);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(pushTriggered.length, 1);
  assert.ok(pushTriggered[0].equipment.some((e) => e.name === 'Alforje' && e.status === 'mount_eq-cav-1'));
  assert.equal(pushTriggered[0].equipment.find((e) => e.name === 'Barraca')?.quantity, 2);
});

test('Realtime sync remaps nested containerIds without breaking existing containers, syncs horse rename, and preserves multi-currency hash stability', async () => {
  const rawCurrencyConfig = {
    system: 'multi',
    currencies: [
      { id: 'pl', name: 'Dólares', symbol: '$', value: 1, weight: 0.001 },
      { id: 'po', name: 'Centavos', symbol: '¢', value: 0.01, weight: 0.01 },
    ],
  };

  const remoteActor = {
    id: 'pc-guad-sync',
    name: 'Irmã Guadalupe',
    type: 'character',
    source: 'deadlands',
    attributes: { agility: 'd6', smarts: 'd8', spirit: 'd10', strength: 'd6', vigor: 'd6' },
    skills: [{ id: 'sk-fe', name: 'Fé', die: 'd8', source: 'swade' }],
    coins: { pl: 48, po: 30 },
    equipment: [
      { id: 'eq-cav', instanceId: 'inst-cav', name: 'Cavalo', customName: 'Cavalo', type: 'Montaria', weight: 500, status: 'stored', bestiaryLink: 'Cavalo (SWADE Regras Básicas)' },
      { id: 'eq-cinto', instanceId: 'inst-cinto', name: 'Cinto de armas', type: 'gear', weight: 1, isContainer: true, isComfortable: true, status: 'worn' },
      { id: 'eq-coldre', instanceId: 'inst-coldre', name: 'Coldre de saque rápido', type: 'gear', weight: 1, isContainer: true, status: 'container_inst-cinto' },
      { id: 'eq-colt', instanceId: 'inst-colt', name: 'Colt Peacemaker (.45)', type: 'weapon', damage: '2d6+1', range: '12/24/48', shots: 6, weight: 4, status: 'container_inst-coldre' },
    ],
    companions: [
      { id: 'companion_inst-cav', linkedItemId: 'inst-cav', name: 'Cavalo', type: 'Montaria', pace: 6, parry: 4, toughness: 8, size: 2 },
    ],
    updatedAt: new Date(Date.now() + 5000).toISOString(),
  };

  const initialPc = convertToSwadeActor(remoteActor, 'characters', { baseUrl: BASE, worldCurrencyConfig: rawCurrencyConfig });

  // Verify initial round-trip hash matches remoteActor identically (even with raw currencyConfig and default weapon shots)
  const roundTripInitial = convertFoundryActorToSwadeTools(
    { ...initialPc, id: 'f-guad-1', items: initialPc.items.map((i) => ({ ...i, id: i._id })) },
    remoteActor,
    { baseUrl: BASE, worldCurrencyConfig: rawCurrencyConfig }
  );
  assert.deepEqual(roundTripInitial.coins, { pl: 48, po: 30 });
  assert.equal(computeActorSyncHash(roundTripInitial), computeActorSyncHash(remoteActor));

  // Build live Foundry actor holding OLD persistent item _ids
  const cintoOldId = initialPc.items.find((i) => i.name === 'Cinto de armas')._id;
  const coldreOldId = initialPc.items.find((i) => i.name === 'Coldre de saque rápido')._id;

  const updatedOps = [];
  const foundryPc = {
    ...initialPc,
    id: 'f-guad-1',
    items: initialPc.items.map((i) => ({ ...i, id: i._id })),
    async update(patch) {
      if (patch['flags.swadetools']) this.flags.swadetools = patch['flags.swadetools'];
    },
    async deleteEmbeddedDocuments() {},
    async updateEmbeddedDocuments(_type, updates) {
      updatedOps.push(...updates);
      for (const upd of updates) {
        const idx = this.items.findIndex((x) => x.id === upd._id);
        if (idx >= 0) {
          assert.equal('type' in upd, false);
          assert.equal('folder' in upd, false);
          this.items[idx] = { ...this.items[idx], ...upd, id: upd._id, _id: upd._id };
        }
      }
    },
    async createEmbeddedDocuments(_type, created) {
      for (const doc of created) this.items.push({ ...doc, id: doc._id });
    },
  };

  // Rename horse via equipment item (window.renameVehicle style)
  remoteActor.equipment[0].name = 'Pé de Pano';
  remoteActor.equipment[0].customName = 'Pé de Pano';
  remoteActor.updatedAt = new Date(Date.now() + 20_000).toISOString();

  let syncedCompanionName = '';
  const sync = new SwadeToolsRealtimeSync({
    client: {
      baseUrl: BASE,
      token: 'tok',
      isAuthenticated: true,
      async getActor() { return remoteActor; },
      async getCatalogsForSources() {
        return {
          byType: {
            bestiary: [{ id: 'O4Thiju7aNVVt25D', name: 'Cavalo', source: 'swade', attributes: { strength: 'd12' } }],
            vehicles: [], skills: [], edges: [], hindrances: [], powers: [], equipment: [], abilities: [], races: [],
          },
          homebrew: [],
        };
      },
    },
    rulesBridge: { getWorldRulesState: () => ({ worldCurrencyConfig: rawCurrencyConfig }) },
    getActors: () => [foundryPc],
    isEnabled: () => true,
    isGM: () => true,
    syncCompanions: async (hydrated) => {
      syncedCompanionName = hydrated.companions[0].name;
    },
  });

  const res = await sync.handleRemoteActorUpdated('pc-guad-sync');
  assert.equal(res.applied, true);
  assert.equal(syncedCompanionName, 'Pé de Pano');

  // Assert container hierarchy preserved OLD persistent Foundry _ids (NOT dangling new random _ids!)
  const coldreAfter = foundryPc.items.find((i) => i.name === 'Coldre de saque rápido');
  const coltAfter = foundryPc.items.find((i) => i.name === 'Colt Peacemaker (.45)');
  assert.equal(coldreAfter.flags.swadetools.containerId, cintoOldId);
  assert.equal(coltAfter.flags.swadetools.containerId, coldreOldId);

  // Verify resolveItemContainerInfo builds full breadcrumb & half-weight metadata cleanly
  const itemsById = new Map(foundryPc.items.map((it) => [it.id, it]));
  const coltInfo = resolveItemContainerInfo(coltAfter, itemsById, { comfortableRuleEnabled: true });
  assert.equal(coltInfo.depth, 2);
  assert.equal(coltInfo.chainPath, 'Cinto de armas › Coldre de saque rápido');
  assert.equal(coltInfo.isComfortApplied, true);
  assert.equal(coltInfo.totalRawWeight, 4);
  assert.equal(coltInfo.effectiveWeight, 2);
});

test('convertWorldMapToSceneAndJournal maps SVG/FA marker icons, tints, Level visibility and clamped coords', () => {
  assert.equal(
    resolveMapMarkerIcon('svg:assets/game-assets/icons/ffffff/transparent/1x1/delapouite/saloon.svg', 'poi', BASE),
    `${BASE}/assets/game-icons/ffffff/transparent/1x1/delapouite/saloon.svg`
  );
  assert.equal(resolveMapMarkerIcon('fa-fort', 'poi', BASE), 'icons/svg/castle.svg');
  assert.equal(resolveMapMarkerIcon('fa-cross', 'poi', BASE), 'icons/svg/temple.svg');
  assert.equal(resolveMapMarkerIcon('', 'danger', BASE), 'icons/svg/skull.svg');

  const res = convertWorldMapToSceneAndJournal(
    {
      id: 'xzi5tknde8',
      name: 'Deadlands',
      setting: 'deadlands',
      mapData: {
        imageUrl: 'uploads/maps/deadlands.webp',
        width: 4488,
        height: 3543,
        markers: [
          {
            id: 'marker_saloon',
            title: 'Dodge',
            x: 2761,
            y: 1721,
            icon: 'svg:assets/game-assets/icons/ffffff/transparent/1x1/delapouite/saloon.svg',
            color: '#34495e',
            category: 'poi',
            isSecret: false,
            description: 'Cidade movimentada.',
          },
          {
            id: 'marker_fort',
            title: 'Forte Secreto',
            x: 5000,
            y: -10,
            icon: 'fa-fort',
            color: '#e74c3c',
            category: 'poi',
            isSecret: true,
            gmNotes: 'Guarnição oculta.',
          },
        ],
      },
    },
    { baseUrl: BASE }
  );

  assert.ok(res?.scene && res?.journal);
  assert.equal(res.scene.width, 4488);
  assert.equal(res.scene.height, 3543);
  assert.equal(res.scene.levels.length, 1);
  assert.deepEqual(res.scene.levels[0].visibility.levels, [res.scene.initialLevel]);
  assert.equal(res.scene.notes.length, 2);

  const [dodgeNote, fortNote] = res.scene.notes;
  assert.equal(dodgeNote.x, 2761);
  assert.equal(dodgeNote.y, 3543 - 1721);
  assert.equal(dodgeNote.texture.src, `${BASE}/assets/game-icons/ffffff/transparent/1x1/delapouite/saloon.svg`);
  assert.notEqual(dodgeNote.texture.tint, '#34495e'); // dark color lightened for visibility on dark ControlIcon backing
  assert.equal(dodgeNote.global, true);
  assert.deepEqual(dodgeNote.levels, [res.scene.initialLevel]);

  assert.equal(fortNote.x, 4488); // clamped
  assert.equal(fortNote.y, 3543); // clamped bottom
  assert.equal(fortNote.texture.src, 'icons/svg/castle.svg');
  assert.equal(fortNote.texture.tint, '#e74c3c');
  assert.equal(fortNote.global, false);

  const emptyRes = convertWorldMapToSceneAndJournal(
    { id: 'c-empty', name: 'Empty', mapData: { imageUrl: 'uploads/maps/empty.webp', width: 1000, height: 800, markers: [] } },
    { baseUrl: BASE }
  );
  assert.equal(emptyRes.journal.pages.length, 1);
  assert.equal(emptyRes.scene.notes.length, 0);
});

test('DocumentImporter remaps Scene levels on update, checks mixed world collections, and restores Actor currency', async () => {
  const prevGame = globalThis.game;
  const prevFoundry = globalThis.foundry;
  const settingsStore = new Map([['core.notesDisplayToggle', false]]);

  globalThis.foundry = { utils: { deepClone: (v) => structuredClone(v), randomID: () => 'rnd1234567890123' } };
  globalThis.game = {
    folders: [],
    actors: [],
    scenes: [{ id: 'sc-old', name: 'Mapa: Deadlands', flags: { [MODULE_ID]: { sourceId: 'world_map_xzi5tknde8' } } }],
    journal: [{ id: 'jr-old', name: 'Deadlands — Visão Geral & GM Tools', flags: { [MODULE_ID]: { sourceId: 'overview_xzi5tknde8' } } }],
    playlists: [{ id: 'pl-old', name: 'Trilhas Sonoras', flags: { [MODULE_ID]: { sourceId: 'playlist_xzi5tknde8' } } }],
    settings: {
      settings: settingsStore,
      get: (ns, k) => settingsStore.get(`${ns}.${k}`),
      set: async (ns, k, v) => { settingsStore.set(`${ns}.${k}`, v); },
    },
  };

  try {
    const existingSet = await DocumentImporter.findExistingIdsInWorld(
      [
        { id: 'overview_xzi5tknde8', _categoryOverride: 'campaignOverview' },
        { id: 'world_map_xzi5tknde8', _categoryOverride: 'campaignMapScene' },
        { id: 'playlist_xzi5tknde8', _categoryOverride: 'campaignPlaylist' },
      ],
      'campaignOverview'
    );
    assert.equal(existingSet.has('id:overview_xzi5tknde8'), true);
    assert.equal(existingSet.has('id:world_map_xzi5tknde8'), true);
    assert.equal(existingSet.has('id:playlist_xzi5tknde8'), true);

    let levelPatch = null;
    let scenePatch = null;
    let createdNotes = [];
    const existingScene = {
      documentName: 'Scene',
      levels: new Map([
        [
          'customLevelId999',
          {
            id: 'customLevelId999',
            async update(p) {
              levelPatch = p;
            },
          },
        ],
      ]),
      notes: [{ id: 'oldNote1' }],
      async update(p) {
        scenePatch = p;
      },
      async deleteEmbeddedDocuments() {},
      async createEmbeddedDocuments(type, docs) {
        if (type === 'Note') createdNotes = docs;
      },
    };

    const mapDocs = convertWorldMapToSceneAndJournal(
      {
        id: 'xzi5tknde8',
        name: 'Deadlands',
        mapData: {
          imageUrl: 'uploads/maps/dl.webp',
          width: 1000,
          height: 800,
          markers: [{ id: 'm1', title: 'Ponto 1', x: 100, y: 100, icon: 'fa-fort' }],
        },
      },
      { baseUrl: BASE }
    );

    await DocumentImporter._updateExistingDocument(existingScene, mapDocs.scene, { docName: 'Scene', collectionKey: 'scenes' });
    assert.equal(scenePatch.initialLevel, 'customLevelId999');
    assert.deepEqual(levelPatch.visibility.levels, ['customLevelId999']);
    assert.deepEqual(createdNotes[0].levels, ['customLevelId999']);
    assert.equal(settingsStore.get('core.notesDisplayToggle'), true);

    // Post-create Actor currency restoration when SWADE _preCreate overwrote details.currency
    let actorUpdated = null;
    const simulatedActor = {
      documentName: 'Actor',
      type: 'character',
      system: { details: { currency: 500 } }, // SWADE default starting currency overwrite
      async update(patch) {
        actorUpdated = patch;
      },
    };
    await DocumentImporter._ensurePostCreateCompatibility(
      simulatedActor,
      { type: 'character', system: { details: { currency: 78.3 } } },
      { destination: 'world' }
    );
    assert.deepEqual(actorUpdated, { 'system.details.currency': 78.3 });
  } finally {
    globalThis.game = prevGame;
    globalThis.foundry = prevFoundry;
  }
});

test('WorldRulesBridge syncs full SWADE v6 setting rules, campaign rules, discard pile & adventure decks', async () => {
  const store = new Map([
    ['swade.noPowerPoints', false],
    ['swade.jokersWild', true],
    ['swade.enableConviction', false],
    ['swade.grittyDamage', false],
    ['swade.woundCap', false],
    ['swade.enableWoundPace', true],
    ['swade.hardChoices', false],
    ['swade.dumbLuck', false],
    ['swade.unarmoredHero', false],
    ['swade.heroesNeverDie', false],
    ['swade.alwaysGeneralPP', false],
    ['swade.applyEncumbrance', false],
    ['swade.armorStacking', 'core'],
    ['swade.staticGmBennies', false],
    ['swade.gmBennies', 0],
    ['swade.ammoManagement', false],
    ['swade.ammoFromInventory', false],
    ['swade.coreSkills', 'Athletics'],
    ['swade.parryBaseSkill', 'Fighting'],
    ['swade.parryBaseSwid', 'fighting'],
    ['swade.actionDeck', ''],
    ['swade.actionDeckDiscardPile', ''],
    [`${MODULE_ID}.worldCampaignRules`, {}],
    [`${MODULE_ID}.rulePtBrCoreSkills`, true],
    [`${MODULE_ID}.ruleComfortableContainer`, false],
    [`${MODULE_ID}.ruleBankingSystem`, false],
    [`${MODULE_ID}.ruleAmmoDie`, false],
    [`${MODULE_ID}.ruleAllowBackgroundEdgesOnAdvance`, false],
    [`${MODULE_ID}.linkedCampaignId`, ''],
  ]);

  const cardsList = [];
  let createdCount = 0;
  const bridge = new WorldRulesBridge({
    client: {
      isAuthenticated: true,
      baseUrl: BASE,
      async getCompendium(_type, source) {
        if (source === 'deadlands') {
          return [
            { id: 'dl-action', name: 'Baralho de Ação Deadlands', source: 'deadlands', cards: [] },
            { id: 'dl-adv', name: 'Cartas de Aventura Deadlands', source: 'deadlands', cards: [] },
          ];
        }
        return [{ id: 'sw-adv', name: 'Cartas de Aventura SWADE', source: 'swade', cards: [] }];
      },
    },
    settings: {
      settings: store,
      get: (ns, k) => store.get(`${ns}.${k}`),
      set: async (ns, k, v) => { store.set(`${ns}.${k}`, v); },
    },
    cards: () => cardsList,
    createCardsDoc: async (data) => {
      createdCount += 1;
      const doc = { ...data, id: `cards_${createdCount}` };
      cardsList.push(doc);
      return doc;
    },
    isGM: () => true,
  });

  await bridge.applyRulesConfigToFoundry({
    bloodGuts: true,
    fanatics: true,
    hardToKill: false,
    noBennies: true,
    woundPenalties: false,
    woundLimit: true,
    actionDeck: 'deadlands',
    adventureCards: true,
    adventureDecks: ['base', 'deadlands'],
    settingRules: {
      conviction: true,
      grittyDamage: true,
      hardChoices: true,
      dumbLuck: true,
      unarmoredHero: true,
      heroesNeverDie: true,
      alwaysGeneralPP: true,
      applyEncumbrance: true,
      swpfClassFeatures: true,
      duels: true,
      shoddyEquipment: true,
    },
  });

  const state = bridge.getWorldRulesState();
  assert.equal(state.swadeRules.conviction, true);
  assert.equal(state.swadeRules.grittyDamage, true);
  assert.equal(state.swadeRules.woundCap, true);
  assert.equal(state.swadeRules.enableWoundPace, false);
  assert.equal(state.swadeRules.hardChoices, true);
  assert.equal(state.swadeRules.dumbLuck, true);
  assert.equal(state.swadeRules.unarmoredHero, true);
  assert.equal(state.swadeRules.heroesNeverDie, true);
  assert.equal(state.swadeRules.alwaysGeneralPP, true);
  assert.equal(state.swadeRules.applyEncumbrance, true);
  assert.equal(state.swadeRules.armorStacking, 'swpf');
  assert.equal(store.get('swade.staticGmBennies'), true);
  assert.equal(store.get('swade.gmBennies'), 0);
  assert.equal(state.campaignRules.fanatics, true);
  assert.equal(state.campaignRules.noBennies, true);
  assert.equal(state.campaignRules.duels, true);
  assert.equal(state.campaignRules.shoddyEquipment, true);
  assert.equal(state.actionDeckName, 'Baralho de Ação Deadlands');
  assert.ok(store.get('swade.actionDeckDiscardPile'));
  assert.equal(cardsList.some((c) => c.type === 'pile'), true);
  assert.equal(cardsList.some((c) => /Cartas de Aventura SWADE/i.test(c.name)), true);
  assert.equal(cardsList.some((c) => /Cartas de Aventura Deadlands/i.test(c.name)), true);
});

test('Fallback image icons point to valid Foundry v14 / SWADE v6 assets', () => {
  const pc = convertToSwadeActor({ id: 'a1', name: 'Hero', type: 'character' }, 'characters', { baseUrl: BASE });
  assert.equal(pc.img, 'systems/swade/assets/ui/wildcard.svg');
  const veh = convertVehicleActor({ id: 'v1', name: 'Carroça' }, { baseUrl: BASE });
  assert.equal(veh.img, 'icons/svg/direction.svg');
  const deck = convertToCardsDeck({ id: 'd1', name: 'Deck' }, { baseUrl: BASE });
  assert.equal(deck.img, 'systems/swade/assets/actionDeck/Action_Deck_Cards_Back.png');
});

test('RemoteBuilderEngine bloqueia com SwadeToolsServerUnavailableError quando servidor estiver offline', async () => {
  const offlineClient = new SwadeToolsApiClient({
    baseUrl: 'http://127.0.0.1:59999',
    token: 'tok',
    fetchImpl: async () => {
      throw new TypeError('fetch failed');
    },
  });

  const engineOfflineScript = new RemoteBuilderEngine({
    client: offlineClient,
    loadScript: async (url) => {
      throw new SwadeToolsServerUnavailableError(`Inacessível: ${url}`);
    },
  });

  await assert.rejects(
    () => engineOfflineScript.loadBuilderContext({ setting: 'swade' }),
    (err) => err instanceof SwadeToolsServerUnavailableError
  );

  // Even if scripts succeed, failure on /api/builder/config also blocks creation/editing
  const prevChars = {
    CharEngine: globalThis.CharEngine,
    SWADE_PLANNED_ADVANCES: globalThis.SWADE_PLANNED_ADVANCES,
    SWADE_ADVANCE_PICKER: globalThis.SWADE_ADVANCE_PICKER,
    SWADE_BUILDER_RULES: globalThis.SWADE_BUILDER_RULES,
  };
  try {
    const engineOfflineApi = new RemoteBuilderEngine({
      client: offlineClient,
      loadScript: async (_url, key) => {
        globalThis[key] = { __stub: true };
      },
    });
    await assert.rejects(
      () => engineOfflineApi.loadBuilderContext({ setting: 'swade' }),
      (err) => err instanceof SwadeToolsServerUnavailableError
    );
  } finally {
    for (const [k, v] of Object.entries(prevChars)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

test('RemoteBuilderEngine carrega engines vivas do SWADEtools nos modos Com Mundo e Sem Mundo', async () => {
  const swadetoolsJsDir = 'E:\\xampp\\htdocs\\SWADEtools\\js';
  assert.equal(fs.existsSync(path.join(swadetoolsJsDir, 'builder-rules.js')), true);

  const savedGlobals = {
    window: globalThis.window,
    document: globalThis.document,
    CharEngine: globalThis.CharEngine,
    SWADE_PLANNED_ADVANCES: globalThis.SWADE_PLANNED_ADVANCES,
    SWADE_ADVANCE_PICKER: globalThis.SWADE_ADVANCE_PICKER,
    SWADE_BUILDER_RULES: globalThis.SWADE_BUILDER_RULES,
  };

  try {
    globalThis.window = globalThis;
    globalThis.document = {
      querySelectorAll: () => [],
      querySelector: () => null,
      getElementById: () => null,
      body: { style: {} },
    };

    const loadOrder = [];
    const mockCampaign = {
      id: 77,
      name: 'Deadlands Estrada Sombria',
      setting: 'deadlands',
      activeSources: ['swade', 'deadlands'],
      startingAdvances: 2,
      startingRank: 'Novice',
      charRules: { restrictBooks: true, allowHomebrew: false, maxRank: 'Veterano' },
      allowedCustomContent: ['hb-edge-world'],
      excludedItems: ['edge:swade:Banida'],
      currencyConfig: {
        system: 'single',
        startingGoldType: 'custom',
        startingGoldCustom: 300,
        currencies: [{ id: 'doll', name: 'Dólar', symbol: '$', value: 1 }],
      },
    };

    const jsonRes = (data) => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => data,
      text: async () => JSON.stringify(data),
    });

    const mockFetch = async (url) => {
      const u = String(url);
      if (u.includes('/api/v1/builder/config?campaignId=77')) {
        return jsonRes({
          rulesVersion: '1.0.0',
          sources: [{ code: 'swade', name: 'SWADE' }, { code: 'deadlands', name: 'Deadlands' }],
          campaign: mockCampaign,
          prioritizedHomebrew: [
            { id: 'hb-edge-world', name: 'Bala Benta da Fronteira', type: 'edge', rank: 'Novato' },
            { id: 'hb-blocked', name: 'Homebrew Bloqueada', type: 'edge', rank: 'Novato' },
          ],
        });
      }
      if (u.includes('/api/v1/builder/config')) {
        return jsonRes({
          rulesVersion: '1.0.0',
          sources: [{ code: 'swade', name: 'SWADE' }, { code: 'sci-fi', name: 'Sci-Fi' }],
          campaign: null,
          prioritizedHomebrew: [],
        });
      }
      if (u.includes('/api/v1/compendiums/edges/')) {
        const src = u.includes('/deadlands') ? 'deadlands' : u.includes('/sci-fi') ? 'sci-fi' : 'swade';
        const items =
          src === 'deadlands'
            ? [{ id: 'dl-1', name: 'Saque Rápido', source: 'deadlands', rank: 'Novato' }]
            : src === 'sci-fi'
              ? [{ id: 'sf-1', name: 'Cibernético', source: 'sci-fi', rank: 'Novato' }]
              : [
                  { id: 'sw-1', name: 'Sorte', source: 'swade', rank: 'Novato' },
                  { id: 'sw-ban', name: 'Banida', source: 'swade', rank: 'Novato' },
                ];
        return jsonRes(items);
      }
      if (u.includes('/api/v1/compendiums/races/')) {
        if (u.includes('/swade')) {
          return jsonRes([
            { id: 'race-hum', name: 'Humano', source: 'swade', description: '<p>Adapt&aacute;vel</p>' },
            { id: 'race-gua', name: 'Guardião', source: 'swade', description: '' },
            { id: 'race-and', name: 'Andróide', source: 'swade', description: '' },
          ]);
        }
        return jsonRes([]);
      }
      if (u.includes('/api/v1/compendiums/vehicles/')) {
        if (u.includes('/deadlands')) {
          return jsonRes([{ id: 'veh-dl-1', name: 'Diligência', source: 'deadlands', price: 200 }]);
        }
        return jsonRes([]);
      }
      if (u.includes('/api/v1/compendiums/skills/')) {
        if (u.includes('/swade')) {
          return jsonRes([{ id: 'sk-1', name: 'Conhecimento Acadêmico', attribute: 'smarts', source: 'swade' }]);
        }
        return jsonRes([]);
      }
      if (u.includes('/api/v1/compendiums/bestiary/')) {
        if (u.includes('/deadlands')) {
          return jsonRes([{ id: 'beast-corvo', name: 'Corvo Sombrio', type: 'Animal', pace: 4, parry: 4, toughness: 2, size: -3, source: 'deadlands' }]);
        }
        return jsonRes([]);
      }
      if (u.includes('/api/v1/compendiums/')) {
        return jsonRes([]);
      }
      return { ok: false, status: 404, headers: { get: () => 'application/json' }, json: async () => ({ error: 'not found' }), text: async () => '{"error":"not found"}' };
    };

    const client = new SwadeToolsApiClient({
      baseUrl: 'https://swadetools.test',
      token: 'jwt-ok',
      fetchImpl: mockFetch,
    });

    const engineLoader = new RemoteBuilderEngine({
      client,
      loadScript: async (url) => {
        const fileName = url.split('/').pop().split('?')[0];
        loadOrder.push(fileName);
        const code = fs.readFileSync(path.join(swadetoolsJsDir, fileName), 'utf8');
        vm.runInThisContext(code, { filename: fileName });
      },
    });

    // 1) Com Mundo
    const worldCtx = await engineLoader.loadBuilderContext({ campaignId: '77' });
    assert.deepEqual(loadOrder, ['char-engine.js', 'planned-advances.js', 'advance-picker.js', 'builder-rules.js']);
    assert.equal(worldCtx.effectiveConfig.mode, 'world');
    assert.equal(worldCtx.effectiveConfig.startingAdvances, 2);
    assert.equal(worldCtx.effectiveConfig.startingGold, 300);
    assert.deepEqual(
      worldCtx.catalogs.edges.map((e) => e.name),
      ['Bala Benta da Fronteira', 'Sorte', 'Saque Rápido']
    );
    assert.deepEqual(
      worldCtx.catalogs.races.map((r) => r.name),
      ['Humano']
    );
    assert.equal(worldCtx.catalogs.equipment.some((eq) => eq.name === 'Diligência' && eq.isVehicle), true);
    assert.equal(
      worldCtx.engines.SWADE_BUILDER_RULES.ATTR_NAMES_PT[
        worldCtx.engines.SWADE_BUILDER_RULES.getSkillLinkedAttr('Conhecimento Acadêmico', worldCtx.catalogs.skills)
      ],
      'Astúcia'
    );
    assert.equal(stripHtml('<p>cria&ccedil;&atilde;o e exposi&ccedil;&atilde;o &ndash; S&atilde;o</p>'), 'criação e exposição – São');

    const worldBlank = worldCtx.engines.SWADE_BUILDER_RULES.createBlankCharacter({
      setting: worldCtx.effectiveConfig.setting,
      campaignConfig: worldCtx.effectiveConfig,
      playerName: 'Player1',
    });
    worldBlank.id = 'builder-pc-1';
    worldBlank.name = 'Xerife Silas';
    const pickerEdges = worldCtx.engines.SWADE_ADVANCE_PICKER.buildItemsForType('edge', {
      targetStage: 'Novato',
      state: worldBlank,
      compendium: worldCtx.catalogs,
      scope: {
        allowedSources: worldCtx.effectiveConfig.activeSources,
        excludedList: worldCtx.effectiveConfig.excludedItems,
        isSourceAllowedFn: worldCtx.engines.SWADE_PLANNED_ADVANCES.isItemSourceAllowed,
      },
    });
    assert.equal(pickerEdges.some((it) => it.name === 'Saque Rápido' && it.status === 'met'), true);

    // Sub-picker para Antecedente Arcano em Progressos & validação da etapa dedicada de Poderes
    const abTestEdge = {
      id: 'ab-dl-test',
      name: 'Antecedente Arcano (Milagres)',
      rank: 'Novato',
      category: 'Antecedente',
      source: 'deadlands',
      description: '<p><b>Poderes Iniciais:</b> 3.</p>',
    };
    const abTestPowers = [
      { id: 'pw-1', name: 'Cura', rank: 'Novato', pp: 3, range: 'Toque', duration: 'Instantânea', source: 'swade' },
      { id: 'pw-2', name: 'Raio', rank: 'Novato', pp: 1, range: 'Astúcia x2', duration: 'Instantânea', source: 'swade' },
      { id: 'pw-3', name: 'Proteção', rank: 'Novato', pp: 1, range: 'Toque', duration: '5', source: 'swade' },
    ];
    const pickerArcane = worldCtx.engines.SWADE_ADVANCE_PICKER.buildItemsForType('edge', {
      targetStage: 'Novato',
      state: { ...worldBlank, skills: { ...worldBlank.skills, Fé: 6 }, attributes: { ...worldBlank.attributes, spirit: 6 } },
      compendium: { edges: [...worldCtx.catalogs.edges, abTestEdge], powers: abTestPowers },
      scope: { allowBgEdges: true },
    });
    const abPickerRow = pickerArcane.find((it) => it.name === 'Antecedente Arcano (Milagres)');
    assert.equal(Boolean(abPickerRow?.hasPowerSubPicker), true);
    assert.equal(abPickerRow.requiredPowerPicks, 3);
    assert.equal(abPickerRow.subItems.some((sp) => sp.name === 'Cura'), true);

    const arcaneBlank = {
      ...worldBlank,
      concept: 'Padre Pistoleiro',
      race: { id: 'humano', name: 'Humano', source: 'swade' },
      edges: [abTestEdge],
      powers: [abTestPowers[0]],
    };
    const stepMap = worldCtx.engines.SWADE_BUILDER_RULES.getStepCompletionMap(
      ['concept', 'race', 'hindrances', 'attributes', 'skills', 'edges', 'powers', 'equipment', 'advances'],
      arcaneBlank,
      {
        builderConfig: worldCtx.effectiveConfig,
        compendiums: { ...worldCtx.catalogs, edges: [...worldCtx.catalogs.edges, abTestEdge], powers: abTestPowers },
        charEngine: worldCtx.engines.CharEngine,
      }
    );
    assert.equal(stepMap.powers.valid, false);
    assert.equal(stepMap.equipment.unlocked, false);

    // Ameaçador (complicação obrigatória) & Arma Predileta (perícia d8+ + isSignatureWeapon no AdvancePicker)
    const ameacador = {
      id: 'edge-ameacador',
      name: 'Ameaçador',
      rank: 'Novato',
      category: 'Sociais',
      source: 'swade',
      requirements: 'Novato, qualquer um dentre Sanguinário, Desagradável, Sem Escrúpulos ou Feio',
    };
    const armaPred = {
      id: 'edge-arma-pred',
      name: 'Arma Predileta',
      rank: 'Novato',
      category: 'Combate',
      source: 'swade',
      requirements: 'Novato, perícia com a arma escolhida em d8+',
    };
    assert.equal(
      worldCtx.engines.SWADE_PLANNED_ADVANCES.checkEdgeRequirementsAgainstSimState(
        ameacador,
        'Novato',
        { attributes: worldBlank.attributes, skills: worldBlank.skills, edges: [], hindrances: [], wildCard: true },
        [ameacador, armaPred]
      ).valid,
      false
    );
    assert.equal(
      worldCtx.engines.SWADE_PLANNED_ADVANCES.checkEdgeRequirementsAgainstSimState(
        ameacador,
        'Novato',
        { attributes: worldBlank.attributes, skills: worldBlank.skills, edges: [], hindrances: [{ name: 'Feio' }], wildCard: true },
        [ameacador, armaPred]
      ).valid,
      true
    );
    const sigItems = worldCtx.engines.SWADE_ADVANCE_PICKER.buildItemsForType('edge', {
      targetStage: 'Novato',
      state: { ...worldBlank, skills: { ...worldBlank.skills, Atirar: 8 } },
      compendium: { edges: [armaPred, ameacador] },
    });
    const sigRow = sigItems.find((x) => x.name === 'Arma Predileta');
    assert.equal(sigRow?.isSignatureWeapon, true);
    assert.equal(sigRow?.status, 'met');

    // Round-trip de edgeChoices (Arma Predileta + Erudito), Oráculo e Veterano Foundry <-> SWADEtools
    const sigActor = {
      ...worldBlank,
      skills: { Atirar: 8 },
      oracleMystery: 'chama',
      meioElfoChoice: 'adaptavel',
      veteranoResult: {
        roll: 1,
        resolvedHindranceName: 'Má Sorte',
        resolvedMajor: true,
        card: { val: '2', suit: '♠' },
        effect: { name: 'Mau Agouro', desc: 'Você ganha a Complicação Má Sorte.' },
      },
      veteranoMundoSombrioResult: {
        roll: 3,
        resolvedHindranceName: 'Cego',
        resolvedMajor: true,
        needsMajorChoice: true,
        chosenMajorHindranceName: 'Cego',
        effect: { name: 'Complicação Maior', desc: 'Ganhe uma Complicação Maior.' },
      },
      edges: [
        { ...armaPred, instanceId: 'edge_sig_1' },
        { id: 'edge_er', name: 'Erudito', instanceId: 'edge_er_1', rank: 'Novato', source: 'swade' },
        {
          id: 'edge_vet_dl',
          name: 'Veterano do Oeste Estranho',
          instanceId: 'edge_vet_1',
          rank: 'Novato',
          source: 'deadlands',
          veteranoResult: {
            roll: 1,
            card: { val: '2', suit: '♠' },
            effect: { name: 'Mau Agouro', desc: 'Você ganha a Complicação Má Sorte.' },
          },
        },
      ],
      hindrances: [
        {
          id: 'veterano_hindrance',
          name: 'Má Sorte',
          severity: 'Maior',
          type: 'Maior',
          major: true,
          instanceId: 'hind_veterano',
          fromVeteran: true,
          permanent: true,
          noCreationPoints: true,
          sourceEdgeName: 'Veterano do Oeste Estranho',
        },
      ],
      edgeChoices: {
        edge_sig_1: { weapon: 'Colt Peacemaker (.45)', skill: 'Atirar' },
        edge_er_1: ['Ocultismo', 'Pesquisar'],
      },
    };
    const sigFoundry = convertToSwadeActor(sigActor, 'characters', { baseUrl: BASE });
    const sigEdgeDoc = sigFoundry.items.find((it) => it.type === 'edge' && it.name === 'Arma Predileta');
    assert.deepEqual(sigEdgeDoc?.flags?.[MODULE_ID]?.edgeChoice, { weapon: 'Colt Peacemaker (.45)', skill: 'Atirar' });
    const vetEdgeDoc = sigFoundry.items.find((it) => it.type === 'edge' && it.name === 'Veterano do Oeste Estranho');
    assert.equal(vetEdgeDoc?.flags?.[MODULE_ID]?.veteranoResult?.card?.val, '2');
    const vetHindDoc = sigFoundry.items.find((it) => it.type === 'hindrance' && it.name === 'Má Sorte');
    assert.equal(vetHindDoc?.flags?.[MODULE_ID]?.fromVeteran, true);
    assert.equal(vetHindDoc?.flags?.[MODULE_ID]?.noCreationPoints, true);
    const sigReverse = convertFoundryActorToSwadeTools({ ...sigFoundry, items: sigFoundry.items }, {});
    assert.deepEqual(sigReverse.edgeChoices?.edge_sig_1, { weapon: 'Colt Peacemaker (.45)', skill: 'Atirar' });
    assert.deepEqual(sigReverse.edgeChoices?.edge_er_1, ['Ocultismo', 'Pesquisar']);
    assert.equal(sigReverse.oracleMystery, 'chama');
    assert.equal(sigReverse.meioElfoChoice, 'adaptavel');
    assert.equal(sigReverse.veteranoResult?.card?.val, '2');
    assert.equal(sigReverse.veteranoMundoSombrioResult?.chosenMajorHindranceName, 'Cego');
    assert.equal(sigReverse.hindrances?.[0]?.fromVeteran, true);
    assert.ok((worldCtx.catalogs.bestiary || []).some((b) => b.name === 'Corvo Sombrio'));
    assert.deepEqual(
      {
        minorOnly: worldCtx.engines.SWADE_BUILDER_RULES.getHindranceSeverityInfo({ name: 'Desastrado', major: false }),
        majorOnly: worldCtx.engines.SWADE_BUILDER_RULES.getHindranceSeverityInfo({ name: 'Cego', major: true }),
        both: worldCtx.engines.SWADE_BUILDER_RULES.getHindranceSeverityInfo({
          name: 'Fobia',
          major: false,
          description: '(MENOR OU MAIOR) Medo extremo.',
        }),
      },
      {
        minorOnly: { type: 'Menor', canMinor: true, canMajor: false, label: 'Menor', shortLabel: 'Menor (1 pt)' },
        majorOnly: { type: 'Maior', canMinor: false, canMajor: true, label: 'Maior', shortLabel: 'Maior (2 pts)' },
        both: { type: 'Ambos', canMinor: true, canMajor: true, label: 'Ambos', shortLabel: 'Ambos (Menor / Maior)' },
      }
    );

    const worldFoundry = convertToSwadeActor(worldBlank, 'characters', { baseUrl: BASE });
    assert.equal(worldFoundry.name, 'Xerife Silas');
    assert.equal(worldFoundry.system.details.currency, 300);
    assert.equal(worldFoundry.flags[MODULE_ID].actorId, 'builder-pc-1');

    // 2) Sem Mundo (Modo Livre)
    const freeCtx = await engineLoader.loadBuilderContext({
      campaignId: null,
      setting: 'swade',
      customSources: ['swade', 'sci-fi'],
    });
    assert.equal(freeCtx.effectiveConfig.mode, 'standalone');
    assert.equal(freeCtx.effectiveConfig.restrictBooks, false);
    assert.equal(freeCtx.effectiveConfig.startingGold, 500);
    assert.deepEqual(
      freeCtx.catalogs.edges.map((e) => e.name),
      ['Sorte', 'Banida', 'Cibernético']
    );
  } finally {
    for (const [k, v] of Object.entries(savedGlobals)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

test('Foundry v14 / SWADE v6 sheet visual compatibility CSS and module hook', () => {
  const moduleRoot = path.resolve(import.meta.dirname, '..');
  const cssPath = path.resolve(moduleRoot, 'styles', 'swadetools.css');
  const modPath = path.resolve(moduleRoot, 'scripts', 'module.mjs');
  const css = fs.readFileSync(cssPath, 'utf8');
  const modSrc = fs.readFileSync(modPath, 'utf8');

  let balance = 0;
  for (const ch of css) {
    if (ch === '{') balance++;
    else if (ch === '}') balance--;
    assert.ok(balance >= 0, 'Unbalanced closing brace in swadetools.css');
  }
  assert.equal(balance, 0, 'Unclosed CSS brace in swadetools.css');

  assert.match(css, /--st-paperboard-img:\s*url\("\.\.\/\.\.\/\.\.\/systems\/swade\/assets\/paperboard-texture-dark\.webp"\)/);
  assert.match(css, /--st-paperboard-img:\s*url\("\.\.\/\.\.\/\.\.\/systems\/swade\/assets\/paperboard-texture\.webp"\)/);
  assert.match(css, /--st-note-img:\s*url\("\.\.\/\.\.\/\.\.\/systems\/swade\/assets\/skills_bg_dark\.webp"\)/);
  assert.match(css, /--st-note-img:\s*url\("\.\.\/\.\.\/\.\.\/systems\/swade\/assets\/skills_bg\.webp"\)/);
  assert.match(css, /font-family:\s*var\(--font-awesome,\s*"Font Awesome 7 Pro"\)/);
  assert.match(css, /\[data-group="about"\]::after[\s\S]*?content:\s*none;/);
  assert.match(css, /\.armor-display[\s\S]*?isolation:\s*isolate;/);
  assert.match(css, /\.wounds input[\s\S]*?width:\s*2\.8ch;/);
  assert.doesNotMatch(css, /\.wounds input[\s\S]*?width:\s*1\.8ch;/);

  assert.match(modSrc, /swade-compact-sheet/);
  assert.match(modSrc, /swadetools-compact-compat/);
  assert.match(modSrc, /Hooks\.on\('renderCharacterSheet'/);

  // Native currency UI CSS + manifest without external SFC dependency
  assert.match(css, /\.swadetools-currency-panel/);
  assert.match(css, /\.swadetools-currency-dialog\s+\.st-currency-mgr-wrap/);
  const manifest = JSON.parse(fs.readFileSync(path.resolve(moduleRoot, 'module.json'), 'utf8'));
  const reqEntries = manifest.relationships?.requires || [];
  const recEntries = manifest.relationships?.recommends || [];
  const reqIds = reqEntries.map((r) => r.id);
  const recIds = recEntries.map((r) => r.id);
  assert.equal(reqIds.includes('sfc'), false);
  assert.equal(reqIds.includes('ActiveAuras'), false);
  for (const id of ['autoanimations', 'sequencer', 'socketlib']) {
    const dep = reqEntries.find((r) => r.id === id);
    assert.ok(dep, `requires deve conter ${id}`);
    assert.equal(dep.type, 'module');
    assert.match(String(dep.manifest || ''), /^https:\/\/.+\/module\.json$/);
  }
  for (const id of ['JB2A_DnD5e', 'eskie-effects-free', 'psfx', 'portal-lib', 'automated-evocations']) {
    const dep = recEntries.find((r) => r.id === id);
    assert.ok(dep, `recommends deve conter ${id}`);
    assert.equal(dep.type, 'module');
    assert.match(String(dep.manifest || ''), /^https:\/\/.+\/module\.json$/);
  }
  assert.equal(recIds.includes('rpgnautas-fx-library'), false);
  assert.equal(recIds.includes('automated-animation-for-babele'), false);
  assert.equal(recIds.includes('automated-animations-for-all'), false);
  const hbsSrc = fs.readFileSync(path.resolve(moduleRoot, 'templates', 'currency-manager-dialog.hbs'), 'utf8');
  assert.match(hbsSrc, /data-action="convertCoins"/);
});

test('Testes Sem Perícias: fixa em toda ficha (d4-2), nunca comprável no builder e imutável na sincronização', () => {
  assert.equal(isUnskilledSkillName('Testes Sem Perícias'), true);
  assert.equal(isUnskilledSkillName('Sem Perícia'), true);
  assert.equal(isUnskilledSkillName('Unskilled Attempt'), true);
  assert.equal(isUnskilledSkillName({ swid: 'unskilled-attempt', name: 'Outro' }), true);
  assert.equal(isUnskilledSkillName('Lutar'), false);

  // 1) PC criado sem Testes Sem Perícias no payload ainda recebe Testes Sem Perícias (d4-2, attribute '')
  const pcWithoutUnskilled = convertToSwadeActor(
    {
      id: 'pc-unsk-1',
      name: 'Sem Perícia Auto',
      type: 'character',
      attributes: { agility: 'd6', smarts: 'd6', spirit: 'd6', strength: 'd6', vigor: 'd6' },
      skills: [{ name: 'Atirar', die: 'd6' }],
    },
    'characters',
    { baseUrl: BASE }
  );
  const pcUnskilledItem = pcWithoutUnskilled.items.find(
    (i) => i.type === 'skill' && i.system?.swid === 'unskilled-attempt'
  );
  assert.ok(pcUnskilledItem);
  assert.equal(pcUnskilledItem.name, 'Testes Sem Perícias');
  assert.equal(pcUnskilledItem.system.attribute, '');
  assert.deepEqual(pcUnskilledItem.system.die, { sides: 4, modifier: -2 });
  assert.equal(pcUnskilledItem.system.isCoreSkill, false);
  assert.equal(pcUnskilledItem.flags[MODULE_ID].isUnskilledFixed, true);

  // 2) PC vindo do SWADEtools builder ({ 'Testes Sem Perícias': 4 }) mantém d4-2 (não vira d4+0)
  const pcFromBuilder = convertToSwadeActor(
    {
      id: 'pc-unsk-2',
      name: 'Vindo do Builder',
      type: 'character',
      attributes: { agility: 'd6', smarts: 'd6', spirit: 'd6', strength: 'd6', vigor: 'd6' },
      skills: { 'Testes Sem Perícias': 4, Atletismo: 6 },
    },
    'characters',
    { baseUrl: BASE }
  );
  const builderUnskilled = pcFromBuilder.items.filter(
    (i) => i.type === 'skill' && isUnskilledSkillName(i)
  );
  assert.equal(builderUnskilled.length, 1);
  assert.deepEqual(builderUnskilled[0].system.die, { sides: 4, modifier: -2 });
  assert.equal(builderUnskilled[0].system.attribute, '');
  assert.equal(builderUnskilled[0].system.swid, 'unskilled-attempt');

  // 3) NPC de bestiário sem skills ainda recebe Testes Sem Perícias d4-2; regra sem penalidade usa d4+0
  const npcActor = convertToSwadeActor(
    {
      id: 'npc-unsk-1',
      name: 'Capanga',
      wildcard: false,
      attributes: { agility: 'd6', smarts: 'd4', spirit: 'd6', strength: 'd6', vigor: 'd6' },
      skills: [],
    },
    'bestiary',
    { baseUrl: BASE }
  );
  const npcUnskilled = npcActor.items.find((i) => i.type === 'skill' && i.system?.swid === 'unskilled-attempt');
  assert.ok(npcUnskilled);
  assert.deepEqual(npcUnskilled.system.die, { sides: 4, modifier: -2 });

  const noPenaltyActor = convertToSwadeActor(
    {
      id: 'pc-unsk-3',
      name: 'Sem Penalidade',
      type: 'character',
      campaignRulesConfig: { unskilledPenalty: false },
      skills: { 'Testes Sem Perícias': 4 },
    },
    'characters',
    { baseUrl: BASE }
  );
  assert.deepEqual(
    noPenaltyActor.items.find((i) => i.system?.swid === 'unskilled-attempt').system.die,
    { sides: 4, modifier: 0 }
  );

  // 4) Foundry nativo ('Sem Perícia' com swid 'unskilled-attempt') casa em reconcile & preserva sync hash
  const match = matchExistingItem(
    pcUnskilledItem,
    [{ id: 'native-unsk-id', type: 'skill', name: 'Sem Perícia', swid: 'unskilled-attempt', flags: {} }],
    new Set()
  );
  assert.equal(match?.id, 'native-unsk-id');

  const builderBasePayload = {
    id: 'pc-unsk-2',
    name: 'Vindo do Builder',
    type: 'character',
    attributes: { agility: 'd6', smarts: 'd6', spirit: 'd6', strength: 'd6', vigor: 'd6' },
    skills: { Atletismo: 6 },
  };
  const reversedFromFoundry = convertFoundryActorToSwadeTools(pcFromBuilder, builderBasePayload);
  assert.equal(
    computeActorSyncHash(reversedFromFoundry),
    computeActorSyncHash(builderBasePayload)
  );

  // 5) Construtor & Template nunca permitem comprar/alterar/remover Testes Sem Perícias e exibem linha fixa
  const moduleRoot = path.resolve(import.meta.dirname, '..');
  const builderSrc = fs.readFileSync(path.resolve(moduleRoot, 'scripts', 'ui', 'character-builder-app.mjs'), 'utf8');
  const hbsSrc = fs.readFileSync(path.resolve(moduleRoot, 'templates', 'character-builder.hbs'), 'utf8');
  const modSrc = fs.readFileSync(path.resolve(moduleRoot, 'scripts', 'module.mjs'), 'utf8');

  assert.match(builderSrc, /availableSkills\s*=[\s\S]*?!isUnskilled\(s\)/);
  assert.match(builderSrc, /static #onAddSkill[\s\S]*?isUnskilled\(name\)/);
  assert.match(builderSrc, /static #onAdjustSkill[\s\S]*?isUnskilled\(name\)/);
  assert.match(builderSrc, /static #onRemoveSkill[\s\S]*?isUnskilled\(name\)/);
  assert.match(hbsSrc, /data-role="fixed-unskilled-skill"/);
  assert.match(modSrc, /Hooks\.on\('preDeleteItem'/);
  assert.match(modSrc, /Hooks\.on\('preUpdateItem'/);
});

test('Veterano do Oeste Estranho: sorteio automático, escolha Insano, ActiveEffects na ficha e 4 progressos reais', () => {
  const feioActor = convertToSwadeActor(
    {
      id: 'pc-vet-feio',
      name: 'Tex Feio',
      type: 'character',
      veteranoResult: {
        roll: 26,
        card: { val: '8', suit: '♥' },
        effect: { max: 28, name: 'Passou na Fila da Feiura', desc: 'Ganha Feio (Menor).' },
        resolvedHindranceName: 'Feio',
        resolvedMajor: false,
      },
      edges: [
        {
          id: 'e_vet',
          name: 'Veterano do Oeste Estranho',
          source: 'deadlands',
          veteranoResult: {
            roll: 26,
            card: { val: '8', suit: '♥' },
            effect: { name: 'Passou na Fila da Feiura', desc: 'Ganha Feio (Menor).' },
          },
        },
      ],
      hindrances: [
        {
          id: 'h_feio',
          instanceId: 'hind_veterano',
          name: 'Feio',
          major: false,
          severity: 'Menor',
          fromVeteran: true,
          permanent: true,
          noCreationPoints: true,
          sourceEdgeName: 'Veterano do Oeste Estranho',
          modifiers: [
            { type: 'skill_penalty', target: 'Persuadir', value: -1, when_major: false },
            { type: 'skill_penalty', target: 'Persuadir', value: -2, when_major: true },
          ],
        },
      ],
      skills: { Persuadir: 6 },
    },
    'characters',
    { baseUrl: BASE }
  );

  const edgeDoc = feioActor.items.find((i) => i.type === 'edge' && i.name === 'Veterano do Oeste Estranho');
  assert.ok(edgeDoc);
  assert.match(edgeDoc.system.description, /Passou na Fila da Feiura/);
  const hindDoc = feioActor.items.find((i) => i.type === 'hindrance' && i.name === 'Feio');
  assert.ok(hindDoc);
  assert.equal(hindDoc.flags[MODULE_ID].fromVeteran, true);
  assert.equal(hindDoc.flags[MODULE_ID].noCreationPoints, true);
  assert.equal(hindDoc.effects.length, 1);
  assert.equal(hindDoc.effects[0].system.changes.length, 1);
  assert.equal(hindDoc.effects[0].system.changes[0].key, '@Skill{Persuadir}[system.die.modifier]');
  assert.equal(hindDoc.effects[0].system.changes[0].value, '-1');

  const jokerActor = convertToSwadeActor(
    {
      id: 'pc-vet-joker',
      name: 'Tex Imortal',
      type: 'character',
      hindrances: [
        {
          id: 'veterano_hindrance',
          instanceId: 'hind_veterano',
          name: 'Campeão Imortal (Vantagem)',
          major: true,
          severity: 'Maior',
          fromVeteran: true,
          modifiers: [{ type: 'wound_ignore', value: 3 }],
        },
      ],
    },
    'characters',
    { baseUrl: BASE }
  );
  const immortalItem = jokerActor.items.find((i) => i.name === 'Campeão Imortal (Vantagem)');
  assert.equal(immortalItem.effects[0].system.changes[0].key, 'system.wounds.ignored');
  assert.equal(immortalItem.effects[0].system.changes[0].value, '3');

  const moduleRoot = path.resolve(import.meta.dirname, '..');
  const builderSrc = fs.readFileSync(path.resolve(moduleRoot, 'scripts', 'ui', 'character-builder-app.mjs'), 'utf8');
  const hbsSrc = fs.readFileSync(path.resolve(moduleRoot, 'templates', 'character-builder.hbs'), 'utf8');

  assert.match(builderSrc, /#applyVeteranForEdgeInstance/);
  assert.match(builderSrc, /stripVeteranAutoAdvances/);
  assert.match(builderSrc, /veteranMentalMinorHindrance/);
  assert.match(hbsSrc, /data-role="veteran-card-box"/);
  assert.match(hbsSrc, /data-edge-choice="veteranMentalMinorHindrance"/);
  assert.match(hbsSrc, /data-action="drawVeteranResult"/);
  assert.doesNotMatch(hbsSrc, /Automático \(Veterano\)/);
  assert.match(hbsSrc, /data-key="\{\{inspectedRace\.key\}\}"/);
  assert.match(builderSrc, /target\.dataset\.key/);
});

test('reverse-actor-converter: preserva freeEdgesFromRace = 1 para personagem Humano', () => {
  const actor = {
    id: 'actor-hum-1',
    name: 'Clara Humana',
    type: 'character',
    img: 'icons/svg/mystery-man.svg',
    system: {
      attributes: {
        agility: { die: { sides: 6, modifier: 0 }, 'wild-die': { sides: 6 } },
        smarts: { die: { sides: 6, modifier: 0 }, 'wild-die': { sides: 6 } },
        spirit: { die: { sides: 6, modifier: 0 }, 'wild-die': { sides: 6 } },
        strength: { die: { sides: 4, modifier: 0 }, 'wild-die': { sides: 6 } },
        vigor: { die: { sides: 6, modifier: 0 }, 'wild-die': { sides: 6 } },
      },
      details: { species: { name: 'Humano' }, currency: 500 },
      wounds: { value: 0, max: 3 },
      fatigue: { value: 0, max: 2 },
      bennies: { value: 3, max: 3 },
      wildcard: true,
    },
    items: [
      { id: 'anc-1', name: 'Humano', type: 'ancestry', system: { description: '<p>Adapt&aacute;vel</p>' } },
    ],
    flags: {},
  };

  const out = convertFoundryActorToSwadeTools(actor, {}, { baseUrl: BASE });
  assert.equal(out.race?.name, 'Humano');
  assert.equal(out.freeEdgesFromRace, 1);
});
