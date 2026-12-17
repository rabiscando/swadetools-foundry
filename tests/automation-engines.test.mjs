import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  isCampaignMaster,
  isCreatorOfResource,
  sanitizeCampaignForPlayer,
  SwadeToolsApiClient,
} from '../scripts/api/swadetools-client.mjs';
import { CampaignBundleImporter, launchEncounterOnTable } from '../scripts/importers/campaign-bundle-importer.mjs';
import { DocumentImporter } from '../scripts/importers/document-importer.mjs';

import { CARD_SUIT_NUMBER, DEFAULT_SOURCE_NAMES, EQUIP_STATE, MODULE_ID, SERVER_PRESETS, SKILL_DEFAULT_ATTR_PTBR, WEAPON_RANGE_TYPE } from '../scripts/constants.mjs';
import { convertCompanionToSwadeActor, convertToSwadeActor, convertVehicleActor } from '../scripts/converters/actor-converter.mjs';
import { convertToSwadeItem } from '../scripts/converters/item-converter.mjs';
import { ItemHydrator } from '../scripts/converters/item-hydrator.mjs';
import { convertToCardsDeck, convertToJournalEntry, convertToRollTable } from '../scripts/converters/misc-converter.mjs';
import { computeActorSyncHash, convertFoundryActorToSwadeTools, stripBaseUrlFromImg } from '../scripts/converters/reverse-actor-converter.mjs';
import {
  adjustActorSanity,
  applyComfortableContainerWeight,
  applySanityAndWealthDerivedData,
  calculateComfortableWeightSavings,
  calculateStoredContainerWeightDeduction,
} from '../scripts/rules/house-rules-engine.mjs';
import {
  calculateSanityInfo,
  foundryWealthToSwadeTools,
  stepFoundryWealthData,
  swadeToolsWealthToFoundry,
} from '../scripts/rules/sanity-wealth-engine.mjs';
import { isCurrencyPhysicalItem } from '../scripts/rules/currency-engine.mjs';
import {
  bindImageFallbackListener,
  buildActiveEffectsFromModifiers,
  clearBrokenImageCache,
  isKnownBrokenImageUrl,
  markBrokenImageUrl,
  mergeNonDestructiveEffects,
  mergeNonDestructiveItemFlags,
  normalizeFormula,
  normalizeRichHtml,
  resolveAuthorCredit,
  resolveImageUrl,
  sanitizeDialogV2ButtonHtml,
  stripAuthorCreditHtml,
} from '../scripts/converters/utils.mjs';
import {
  convertCampaignOverviewToJournal,
  convertChapterToJournal,
} from '../scripts/converters/world-converter.mjs';
import {
  handleAdditionalSwadeActionAnimation,
  resolveAaTranslationCandidates,
} from '../scripts/fx/aa-babele-bridge.mjs';
import { buildAutoAnimationsFlag } from '../scripts/fx/aa-preset-builder.mjs';
import { registerSwadeToolsSequencerDatabase, resolveFxPresetSpec } from '../scripts/fx/fx-registry.mjs';
import {
  DEFAULT_POWER_ICON,
  resolveCategoryFallbackIcon,
  resolveLocalCategoryIcon,
  resolveSmartIconUrl,
  VERIFIED_POWER_ICON_RULES,
} from '../scripts/fx/icon-resolver.mjs';
import { WorldRulesBridge } from '../scripts/rules/world-rules-bridge.mjs';
import { getActiveBaseUrl } from '../scripts/settings.mjs';
import {
  bindWeaponToAmmoItem,
  computeShotsSpentForAttack,
  findLinkedAmmoItem,
  formatWeaponAmmoSummary,
  handleWeaponAttackAmmoConsumption,
  markNativeAmmoConsume,
} from '../scripts/rules/ammo-engine.mjs';
import {
  findSummonableActors,
  inferEvocationConfig,
} from '../scripts/rules/evocation-bridge.mjs';
import {
  collectContainerSubtree,
  moveItemsBetweenActors,
  moveItemWithinActorContainer,
  parseDragDropItemPayload,
  wouldCreateContainerCycle,
} from '../scripts/rules/inventory-dnd-engine.mjs';
import {
  applyTargetEffectToActor,
  buildTargetEffectDocumentData,
  evaluateSceneAuras,
} from '../scripts/rules/target-aura-engine.mjs';
import { reconcileActorEmbeddedItems, SwadeToolsRealtimeSync } from '../scripts/sync/realtime-sync.mjs';

function makeMockActor(id, name, initialItems = [], initialEffects = []) {
  const actor = {
    id,
    _id: id,
    uuid: `Actor.${id}`,
    documentName: 'Actor',
    name,
    type: 'character',
    system: { details: { currency: 0 } },
    flags: { [MODULE_ID]: {} },
    items: [],
    effects: [...initialEffects],
    async update(patch) {
      for (const [k, v] of Object.entries(patch || {})) {
        if (k.startsWith(`flags.${MODULE_ID}.`)) {
          const prop = k.split('.').slice(2).join('.');
          actor.flags[MODULE_ID][prop] = v;
        }
      }
      return actor;
    },
    async createEmbeddedDocuments(docName, docs) {
      if (docName === 'Item') {
        const created = docs.map((d) => wrapMockItem(d, actor));
        actor.items.push(...created);
        return created;
      }
      if (docName === 'ActiveEffect') {
        const created = docs.map((d) => ({ ...d, id: d._id || `ef_${Math.random()}`, parent: actor }));
        actor.effects.push(...created);
        return created;
      }
      return [];
    },
    async updateEmbeddedDocuments(docName, updates) {
      if (docName === 'Item') {
        for (const u of updates) {
          const target = actor.items.find((i) => i.id === u._id);
          if (!target) continue;
          Object.assign(target, u);
        }
      } else if (docName === 'ActiveEffect') {
        for (const u of updates) {
          const ef = actor.effects.find((e) => e.id === u._id);
          if (ef) Object.assign(ef, u);
        }
      }
      return [];
    },
    async deleteEmbeddedDocuments(docName, ids) {
      const idSet = new Set(ids);
      if (docName === 'Item') {
        actor.items = actor.items.filter((i) => !idSet.has(i.id));
      } else if (docName === 'ActiveEffect') {
        actor.effects = actor.effects.filter((e) => !idSet.has(e.id));
      }
      return [];
    },
  };
  actor.items.get = (iid) => actor.items.find((i) => i.id === iid || i._id === iid) || null;
  actor.items.contents = actor.items;
  for (const raw of initialItems) {
    actor.items.push(wrapMockItem(raw, actor));
  }
  return actor;
}

function wrapMockItem(raw, parent) {
  const item = {
    ...structuredClone(raw),
    id: raw._id || raw.id || `item_${Math.random().toString(36).slice(2, 8)}`,
    parent,
    actor: parent,
    toObject() {
      const { parent: _p, actor: _a, toObject: _t, update: _u, ...plain } = this;
      return structuredClone(plain);
    },
    async update(patch) {
      for (const [k, v] of Object.entries(patch || {})) {
        if (k === `flags.${MODULE_ID}.-=containerId` || k === `flags.${MODULE_ID}.-=linkedAmmoId`) {
          const subKey = k.split('.-=')[1];
          delete item.flags?.[MODULE_ID]?.[subKey];
          continue;
        }
        if (k.startsWith(`flags.${MODULE_ID}.`)) {
          item.flags = item.flags || {};
          item.flags[MODULE_ID] = item.flags[MODULE_ID] || {};
          const sub = k.slice(`flags.${MODULE_ID}.`.length);
          item.flags[MODULE_ID][sub] = v;
        } else if (k.startsWith('system.')) {
          const parts = k.slice(7).split('.');
          let cur = item.system;
          for (let i = 0; i < parts.length - 1; i += 1) {
            cur[parts[i]] = cur[parts[i]] || {};
            cur = cur[parts[i]];
          }
          cur[parts[parts.length - 1]] = v;
        }
      }
      return item;
    },
  };
  item._id = item.id;
  return item;
}

test('Inventory DnD: parseDragDropItemPayload & atomic transfer between Cavalo and Irmã Guadalupe into container', async () => {
  const pa = { _id: 'pa1', name: 'Pá', type: 'gear', system: { weight: 3, quantity: 1, equipStatus: 1 }, flags: { [MODULE_ID]: { mountId: 'm1' } } };
  const cavalo = makeMockActor('horse1', 'Cavalo', [pa]);
  const mochila = { _id: 'bag1', name: 'Mochila', type: 'gear', system: { weight: 1, quantity: 1, equipStatus: 1 }, flags: { [MODULE_ID]: { isContainer: true, isComfortable: true } } };
  const irma = makeMockActor('pc1', 'Irmã Guadalupe', [mochila]);

  const parsed = parseDragDropItemPayload({ getData: () => JSON.stringify({ type: 'Item', uuid: 'Actor.horse1.Item.pa1' }) });
  assert.equal(parsed?.uuid, 'Actor.horse1.Item.pa1');

  const paDoc = cavalo.items.get('pa1');
  const res = await moveItemsBetweenActors(cavalo, paDoc, irma, { targetContainerId: 'bag1', copyOnly: false });
  assert.equal(res.movedCount, 1);
  assert.equal(cavalo.items.length, 0, 'Original copy on Cavalo must be deleted');
  assert.equal(irma.items.length, 2, 'Irmã Guadalupe now holds Mochila + Pá');
  const movedPa = irma.items.find((i) => i.name === 'Pá');
  assert.equal(movedPa.flags[MODULE_ID].containerId, 'bag1');
  assert.equal(movedPa.flags[MODULE_ID].mountId, undefined, 'Stale mountId must be stripped');
});

test('Inventory DnD: recursive container subtree move & cycle protection', async () => {
  const outerBag = { _id: 'b1', name: 'Baú', type: 'gear', system: { weight: 5 }, flags: { [MODULE_ID]: { isContainer: true } } };
  const innerPouch = { _id: 'b2', name: 'Bolsinha', type: 'gear', system: { weight: 0.5 }, flags: { [MODULE_ID]: { isContainer: true, containerId: 'b1' } } };
  const coin = { _id: 'c1', name: 'Gema', type: 'gear', system: { weight: 0.1 }, flags: { [MODULE_ID]: { containerId: 'b2' } } };
  const actorA = makeMockActor('a1', 'Origem', [outerBag, innerPouch, coin]);
  const actorB = makeMockActor('b1', 'Destino', []);

  assert.equal(wouldCreateContainerCycle(actorA, 'b1', 'b2'), true);
  assert.equal(collectContainerSubtree(actorA, actorA.items.get('b1')).length, 3);

  const res = await moveItemsBetweenActors(actorA, actorA.items.get('b1'), actorB, { copyOnly: false });
  assert.equal(res.movedCount, 3);
  assert.equal(actorA.items.length, 0);
  assert.equal(actorB.items.length, 3);
  const newOuter = actorB.items.find((i) => i.name === 'Baú');
  const newInner = actorB.items.find((i) => i.name === 'Bolsinha');
  const newGem = actorB.items.find((i) => i.name === 'Gema');
  assert.equal(newInner.flags[MODULE_ID].containerId, newOuter.id);
  assert.equal(newGem.flags[MODULE_ID].containerId, newInner.id);

  // Move Gema out to top-level on Actor B
  await moveItemWithinActorContainer(actorB, newGem, null);
  assert.equal(newGem.flags[MODULE_ID].containerId, undefined);
});

test('Ammo Linking: resolves alias Pistola (Média) <-> Balas (Média) & Flecha <-> Flechas/Virotes without double-deduction', async () => {
  const actorDoc = convertToSwadeActor({
    name: 'Pistoleiro',
    weapons: [
      { id: 'w1', name: 'Colt .45', damage: '2d6+1', range: '12/24/48', rof: 1, shots: 6, ammo: 'Pistola (Média)' },
      { id: 'w2', name: 'Arco Longo', damage: '2d6', range: '15/30/60', rof: 1, shots: 0, ammo: 'Flecha' },
      { id: 'w3', name: 'SMG', damage: '2d6', range: '12/24/48', rof: 3, shots: 30, ammo: 'Pistola (Média)' },
    ],
    gear: [
      { id: 'g1', name: 'Balas (Média)', quantity: 24, weight: 1 },
      { id: 'g2', name: 'Flechas/Virotes', quantity: 10, weight: 1 },
    ],
  });

  const colt = actorDoc.items.find((i) => i.name === 'Colt .45');
  const bow = actorDoc.items.find((i) => i.name === 'Arco Longo');
  const bullets = actorDoc.items.find((i) => i.name === 'Balas (Média)');
  const arrows = actorDoc.items.find((i) => i.name === 'Flechas/Virotes');
  assert.equal(colt.flags[MODULE_ID].linkedAmmoId, bullets._id);
  assert.equal(colt.system.ammo, 'Balas (Média)');
  assert.equal(bow.flags[MODULE_ID].linkedAmmoId, arrows._id);
  assert.equal(bow.system.ammo, 'Flechas/Virotes');
  assert.equal(bullets.system.isAmmo, true);
  assert.equal(arrows.system.isAmmo, true);

  const mock = makeMockActor('gun1', 'Pistoleiro', [colt, bow, bullets, arrows]);
  const liveBow = mock.items.find((i) => i.name === 'Arco Longo');
  const liveColt = mock.items.find((i) => i.name === 'Colt .45');
  const liveArrows = mock.items.find((i) => i.name === 'Flechas/Virotes');

  // Bow (reloadType none) spends directly from Flechas/Virotes on attack
  const resBow = await handleWeaponAttackAmmoConsumption(mock, liveBow, 'formula', {});
  assert.equal(resBow.consumed, 1);
  assert.equal(liveArrows.system.quantity, 9);

  // Damage roll must NOT deduct ammo
  const resDmg = await handleWeaponAttackAmmoConsumption(mock, liveColt, 'damage', {});
  assert.equal(resDmg.consumed, 0);
  assert.equal(liveColt.system.currentShots, 6);

  // Magazine attack deducts 1 unless SWADE core already consumed
  const resShot = await handleWeaponAttackAmmoConsumption(mock, liveColt, 'formula', {});
  assert.equal(resShot.consumed, 1);
  assert.equal(liveColt.system.currentShots, 5);

  markNativeAmmoConsume(liveColt, 1);
  const resSkipDup = await handleWeaponAttackAmmoConsumption(mock, liveColt, 'formula', {});
  assert.equal(resSkipDup.via, 'swade-native');
  assert.equal(liveColt.system.currentShots, 5, 'Must not double-deduct when swadeConsumeItem already ran');

  // Re-bind manually
  await bindWeaponToAmmoItem(liveBow, liveArrows);
  assert.ok(formatWeaponAmmoSummary(mock, liveBow).includes('Flechas/Virotes'));
  assert.equal(computeShotsSpentForAttack({ type: 'weapon', system: { reloadType: 'magazine' } }, 'rofMax', { dice: 3 }), 10);
});

test('ActiveEffects v6.0.4: exact system.pace.ground, targetAttackRanged, encumbranceSteps, conditionals & non-destructive merge', async () => {
  const effects = buildActiveEffectsFromModifiers(
    [
      { type: 'pace', value: 2 },
      { type: 'ranged_penalty', value: -2 },
      { type: 'encumbrance_steps', value: 1 },
      { type: 'attack_ranged', value: 1, is_conditional: true, condition: 'Sem mover' },
    ],
    'Teste Vantagem'
  );
  assert.equal(effects.length, 2);
  const passive = effects[0];
  assert.equal(passive.disabled, false);
  assert.equal(passive.flags[MODULE_ID].managedEffect, true);
  assert.deepEqual(passive.system.changes, [
    { key: 'system.pace.ground', type: 'add', value: '2' },
    { key: 'system.stats.globalMods.targetAttackRanged', type: 'add', value: '-2' },
    { key: 'system.attributes.strength.encumbranceSteps', type: 'add', value: '1' },
  ]);
  const cond = effects[1];
  assert.equal(cond.disabled, true);
  assert.equal(cond.system.conditionalEffect, true);

  // Non-destructive sync keeps manual effects & user-edited autoanimations flags
  const manualEf = { _id: 'man1', name: 'Buff Manual Mestre', type: 'base', system: { changes: [] } };
  const merged = mergeNonDestructiveEffects([manualEf, { _id: 'oldGen', name: 'Teste Vantagem', type: 'base', flags: { [MODULE_ID]: { generated: true, effectKey: 'passive' } } }], [passive]);
  assert.equal(merged.length, 2);
  assert.ok(merged.some((e) => e._id === 'man1'));
  assert.equal(merged.find((e) => e.name === 'Teste Vantagem')._id, 'oldGen');

  const preservedFlags = mergeNonDestructiveItemFlags(
    { autoanimations: { isCustomized: true, menu: 'custom-gm' }, [MODULE_ID]: { linkedAmmoId: 'ammo1' } },
    { autoanimations: { isCustomized: true, menu: 'melee' }, [MODULE_ID]: { managedFlags: { autoanimations: true } } }
  );
  assert.equal(preservedFlags.autoanimations.menu, 'custom-gm');
  assert.equal(preservedFlags[MODULE_ID].linkedAmmoId, 'ammo1');

  // Full item reconciliation preserves manual effect on item
  const edgeItem = wrapMockItem({
    _id: 'e1',
    name: 'Ligeiro',
    type: 'edge',
    system: { description: '', notes: '', source: 'swade', swid: 'ligeiro' },
    effects: [manualEf],
    flags: { [MODULE_ID]: { sourceId: 'ligeiro', baseName: 'Ligeiro' } },
  }, null);
  const mockActor = makeMockActor('aRec', 'Reconcile', []);
  mockActor.items.push(edgeItem);
  edgeItem.parent = mockActor;

  const incomingEdge = convertToSwadeItem({ id: 'ligeiro', name: 'Ligeiro', modifiers: [{ type: 'pace', value: 2 }] }, 'edges');
  await reconcileActorEmbeddedItems(mockActor, [incomingEdge]);
  const updatedEdge = mockActor.items.get('e1');
  assert.equal(updatedEdge.effects.length, 2, 'Manual effect + new managed effect preserved');
});

test('Target Effects, Hybrid Auras & Evocations: statuses, radius/disposition evaluation & creature matching', async () => {
  const powerDoc = convertToSwadeItem(
    {
      id: 'st1',
      name: 'Atordoar',
      pp: 2,
      range: 'Astúcia',
      duration: 'Especial',
      targetEffect: {
        name: 'Atordoar',
        statuses: ['stunned'],
        raiseStatuses: ['stunned', 'vulnerable'],
        duration: { rounds: 1, expiry: 'turnEnd' },
      },
    },
    'powers'
  );
  assert.deepEqual(powerDoc.flags[MODULE_ID].targetEffect.statuses, ['stunned']);

  const efDataRaise = buildTargetEffectDocumentData(powerDoc.flags[MODULE_ID].targetEffect, {
    originUuid: 'Item.st1',
    isRaise: true,
  });
  assert.deepEqual(efDataRaise.statuses, ['stunned', 'vulnerable']);

  const targetActor = makeMockActor('t1', 'Bandido', []);
  await applyTargetEffectToActor(targetActor, powerDoc.flags[MODULE_ID].targetEffect, { originUuid: 'Item.st1', isRaise: false });
  await applyTargetEffectToActor(targetActor, powerDoc.flags[MODULE_ID].targetEffect, { originUuid: 'Item.st1', isRaise: true });
  assert.equal(targetActor.effects.length, 1, 'Same-origin re-application updates rather than stacking');
  assert.deepEqual(targetActor.effects[0].statuses, ['stunned', 'vulnerable']);

  // Aura distance & Ally/Enemy filtering
  const paladin = makeMockActor('p1', 'Paladino', [], [
    {
      id: 'aura1',
      name: 'Segurar a Linha',
      disabled: false,
      system: { changes: [{ key: 'system.stats.toughness.value', type: 'add', value: '1' }] },
      flags: {
        ActiveAuras: { isAura: true, aura: 'Ally', radius: '5', ignoreSelf: true },
        [MODULE_ID]: { aura: { isAura: true, radius: 5, alignment: 'Ally', ignoreSelf: true } },
      },
    },
  ]);
  const nearAlly = makeMockActor('ally1', 'Escudeiro', []);
  const farAlly = makeMockActor('ally2', 'Arqueiro', []);
  const nearEnemy = makeMockActor('orc1', 'Orc', []);

  const tokens = [
    { id: 'tp1', x: 0, y: 0, width: 1, height: 1, disposition: 1, actor: paladin },
    { id: 'ta1', x: 300, y: 0, width: 1, height: 1, disposition: 1, actor: nearAlly },
    { id: 'ta2', x: 1000, y: 0, width: 1, height: 1, disposition: 1, actor: farAlly },
    { id: 'te1', x: 200, y: 0, width: 1, height: 1, disposition: -1, actor: nearEnemy },
  ];
  const plan = evaluateSceneAuras(tokens, { gridSize: 100, gridDistance: 1 });
  assert.equal(plan.toApply.length, 1);
  assert.equal(plan.toApply[0].actor.id, 'ally1');

  // Evocation matching
  const evSpec = inferEvocationConfig({ name: 'Elo Animal' });
  assert.equal(evSpec.roleTag, 'beast');
  const wolf = { id: 'w1', name: 'Lobo Cinzento', type: 'npc', flags: { [MODULE_ID]: { summonTags: ['beast'] } } };
  const matches = findSummonableActors([wolf], evSpec, '');
  assert.equal(matches[0].id, 'w1');
});

test('Audiovisual & Icon Pipelines: FX presets, AA v5 schema, PT-BR->EN override & smart icons', () => {
  const fireball = convertToSwadeItem({ id: 'fb', name: 'Explosão', pp: 2, range: 'Astúcia x2', damage: '2d6', description: 'Explosão Modelo Médio (MBT)' }, 'powers');
  assert.equal(fireball.system.templates.medium, true);
  assert.equal(fireball.flags.autoanimations.version, 5);
  assert.equal(fireball.flags.autoanimations.menu, 'templatefx');
  assert.ok(fireball.flags.autoanimations.primary.sound.enable);
  assert.ok(fireball.img.startsWith('icons/magic/fire/'));

  const sword = convertToSwadeItem({ id: 'sw1', name: 'Espada Longa', damage: 'For+d8', type: 'weapon' }, 'equipment');
  assert.equal(sword.flags.autoanimations.menu, 'melee');
  assert.ok(sword.flags.autoanimations.primary.video.customPath.startsWith('jb2a.sword'));

  const enNames = resolveAaTranslationCandidates({ name: 'Raio Relâmpago', system: { trapping: 'elétrico' } });
  assert.ok(enNames.includes('bolt'));

  const customIconKept = resolveSmartIconUrl({ name: 'Espada', img: 'assets/custom/my-sword.png' }, 'weapon');
  assert.ok(customIconKept.endsWith('assets/custom/my-sword.png'));

  const fxRes = resolveFxPresetSpec({ name: 'Arco Longo', range: '15/30/60', damage: '2d6' }, 'weapon');
  assert.equal(fxRes.menu, 'range');

  const aaAura = buildAutoAnimationsFlag({ name: 'Fervor', aura: { radius: 5 } }, 'edge');
  assert.equal(aaAura.menu, 'aura');
});

test('WorldRulesBridge repairs dangling swade.coreSkillsCompendium when inactive pack is configured', async () => {
  const store = new Map([
    ['swade.coreSkillsCompendium', 'swade-core-rules-ptbr.swade-skills'],
    ['swade.ammoManagement', false],
    ['swade.ammoFromInventory', false],
    ['swade.npcAmmo', false],
    ['swadetools.ruleAutoConsumeAmmo', true],
  ]);
  const prevPacks = globalThis.game?.packs;
  globalThis.game = {
    ...(globalThis.game || {}),
    packs: new Map([['swade.skills', { id: 'swade.skills' }]]),
  };
  try {
    const bridge = new WorldRulesBridge({
      settings: {
        settings: store,
        get: (ns, key) => store.get(`${ns}.${key}`),
        set: async (ns, key, val) => {
          store.set(`${ns}.${key}`, val);
        },
      },
      isGM: () => true,
    });
    await bridge.onWorldSettingsChanged();
    assert.equal(store.get('swade.coreSkillsCompendium'), 'swade.skills');
    assert.equal(store.get('swade.ammoFromInventory'), true);
  } finally {
    if (prevPacks === undefined) delete globalThis.game;
    else globalThis.game.packs = prevPacks;
  }
});

test('HTTPS/proxy URL resolution & WorldRulesBridge localhost:3030 media migration prevent ERR_BLOCKED_BY_CLIENT', async () => {
  const legacyAvatar = 'http://localhost:3030/uploads/avatars/a39727ee-da23-4bd6-b145-26cee0cbeb2f.webp';
  assert.equal(
    resolveImageUrl(legacyAvatar, SERVER_PRESETS.prod),
    `${SERVER_PRESETS.prod}/uploads/avatars/a39727ee-da23-4bd6-b145-26cee0cbeb2f.webp`
  );
  assert.equal(
    resolveImageUrl(legacyAvatar, SERVER_PRESETS.local),
    legacyAvatar,
    'Preserves localhost:3030 when local baseUrl is explicitly used over HTTP'
  );
  assert.equal(
    normalizeRichHtml('<p><img src="http://127.0.0.1:3030/assets/dl/equipment/cavalo.webp" /></p>', {
      baseUrl: SERVER_PRESETS.prod,
    }),
    `<p><img src="${SERVER_PRESETS.prod}/assets/dl/equipment/cavalo.webp" /></p>`
  );
  assert.equal(
    stripBaseUrlFromImg(legacyAvatar, SERVER_PRESETS.prod),
    'uploads/avatars/a39727ee-da23-4bd6-b145-26cee0cbeb2f.webp'
  );

  const prevGame = globalThis.game;
  const embeddedUpdates = [];
  const actorUpdates = [];
  const actorItem = {
    id: 'eq1',
    img: 'http://localhost:3030/assets/dl/equipment/cavalo.webp',
    system: { description: '<img src="http://localhost:3030/assets/dl/equipment/cavalo.webp" />' },
  };
  const irmGuadalupe = {
    id: 'act1',
    img: legacyAvatar,
    prototypeToken: { texture: { src: legacyAvatar } },
    system: { details: { biography: { value: '' } } },
    items: [actorItem],
    update: async (patch, opts) => {
      actorUpdates.push({ patch, opts });
    },
    updateEmbeddedDocuments: async (docName, patches, opts) => {
      embeddedUpdates.push({ docName, patches, opts });
    },
  };
  const legacyCardImg = 'http://localhost:3030/assets/cards/deadlands/WW_Action_Diamond_2.webp';
  const cardStackUpdates = [];
  const cardEmbeddedUpdates = [];
  const actionDeck = {
    id: 'deck1',
    img: 'http://localhost:3030/assets/cards/deadlands/back.webp',
    description: '',
    cards: [
      {
        id: 'card1',
        description: '',
        back: { img: 'http://localhost:3030/assets/cards/deadlands/back.webp', text: '' },
        faces: [{ name: '2 de Ouros', text: '', img: legacyCardImg }],
      },
    ],
    update: async (patch, opts) => cardStackUpdates.push({ patch, opts }),
    updateEmbeddedDocuments: async (docName, patches, opts) =>
      cardEmbeddedUpdates.push({ docName, patches, opts }),
  };

  const msgUpdates = [];
  const initChatMsg = {
    id: 'msg1',
    content: '',
    flags: {
      swade: {
        cards: [
          {
            _id: 'card1',
            description: '',
            back: { img: 'http://localhost:3030/assets/cards/deadlands/back.webp', text: '' },
            faces: [{ name: '2 de Ouros', text: '', img: legacyCardImg }],
          },
        ],
      },
    },
    update: async (patch, opts) => msgUpdates.push({ patch, opts }),
  };

  const worldSettings = new Map([
    [`${MODULE_ID}.serverPreset`, 'local'],
    [`${MODULE_ID}.customBaseUrl`, SERVER_PRESETS.prod],
  ]);
  globalThis.game = {
    settings: { get: (ns, key) => worldSettings.get(`${ns}.${key}`) },
    actors: [irmGuadalupe],
    items: [],
    cards: [actionDeck],
    tables: [],
    playlists: [],
    macros: [],
    scenes: [],
    journal: [],
    combats: [],
    messages: [initChatMsg],
    packs: [],
  };

  try {
    assert.equal(
      getActiveBaseUrl({ protocol: 'https:', hostname: 'foundry.rpgnautas.com.br' }),
      SERVER_PRESETS.prod
    );
    assert.equal(
      getActiveBaseUrl({ protocol: 'http:', hostname: 'localhost' }),
      SERVER_PRESETS.local
    );

    const bridge = new WorldRulesBridge({
      client: { baseUrl: SERVER_PRESETS.prod },
      actors: () => [irmGuadalupe],
      cards: () => [actionDeck],
      isGM: () => true,
    });
    const mig = await bridge.migrateLegacyLocalhostMediaUrls(SERVER_PRESETS.prod);
    assert.equal(mig.actorsUpdated, 1);
    assert.equal(mig.itemsUpdated, 1);
    assert.equal(mig.cardsUpdated, 2);
    assert.equal(mig.messagesUpdated, 1);
    assert.equal(actorUpdates[0].patch.img, `${SERVER_PRESETS.prod}/uploads/avatars/a39727ee-da23-4bd6-b145-26cee0cbeb2f.webp`);
    assert.equal(actorUpdates[0].patch['prototypeToken.texture.src'], `${SERVER_PRESETS.prod}/uploads/avatars/a39727ee-da23-4bd6-b145-26cee0cbeb2f.webp`);
    assert.equal(embeddedUpdates[0].patches[0].img, `${SERVER_PRESETS.prod}/assets/dl/equipment/cavalo.webp`);
    assert.equal(cardStackUpdates[0].patch.img, `${SERVER_PRESETS.prod}/assets/cards/deadlands/back.webp`);
    assert.equal(
      cardEmbeddedUpdates[0].patches[0].faces[0].img,
      `${SERVER_PRESETS.prod}/assets/cards/deadlands/WW_Action_Diamond_2.webp`
    );
    assert.equal(
      msgUpdates[0].patch['flags.swade.cards'][0].faces[0].img,
      `${SERVER_PRESETS.prod}/assets/cards/deadlands/WW_Action_Diamond_2.webp`
    );
  } finally {
    globalThis.game = prevGame;
  }
});

test('Power arcane skill auto-binding and DialogV2 HTML icon sanitization', async () => {
  const actorDoc = convertToSwadeActor(
    {
      id: 'npc_irma',
      name: 'Irmã Guadalupe',
      skills: [{ name: 'Fé', die: 'd8', attribute: 'spirit' }],
      edges: [{ name: 'Antecedente Arcano (Milagres)', category: 'Antecedente' }],
      powers: [{ name: 'Proteção', pp: 1, arcane: 'Milagres' }],
    },
    'characters'
  );
  const importedPower = actorDoc.items.find((i) => i.type === 'power' && i.name === 'Proteção');
  assert.equal(importedPower.system.actions.trait, 'Fé');

  const updates = [];
  const mockActor = {
    id: 'act_irma',
    flags: { [MODULE_ID]: { actorId: 'npc_irma' } },
    items: [
      { id: 'sk1', type: 'skill', name: 'Fé', system: { swid: 'fe' } },
      { id: 'ed1', type: 'edge', name: 'Antecedente Arcano (Milagres)', system: { isArcaneBackground: true } },
      { id: 'pw1', type: 'power', name: 'Proteção', system: { arcane: 'Milagres', actions: { trait: '' } }, flags: {} },
      {
        id: 'pw2',
        type: 'power',
        name: 'Intencional Sem Perícia',
        system: { arcane: 'Milagres', actions: { trait: '' } },
        flags: { 'swade-tools': { skillitem: true } },
      },
    ],
    updateEmbeddedDocuments: async (docName, patches, opts) => {
      updates.push({ docName, patches, opts });
    },
  };
  const bridge = new WorldRulesBridge({ actors: () => [mockActor], isGM: () => true });
  const rep = await bridge.repairActorMissingPowerSkills();
  assert.equal(rep.powersUpdated, 1);
  assert.equal(updates[0].patches[0]._id, 'pw1');
  assert.equal(updates[0].patches[0]['system.actions.trait'], 'Fé');

  // Lightweight DOM mock matching Foundry v14 DialogV2._renderButtons
  function makeMockButton(rawLabel) {
    const children = [];
    const span = {
      tagName: 'SPAN',
      textContent: rawLabel,
      children: [],
    };
    const btn = {
      tagName: 'BUTTON',
      children,
      firstChild: span,
      ownerDocument: {
        createElement: (tag) => ({
          tagName: tag.toUpperCase(),
          className: '',
          attrs: {},
          setAttribute(k, v) {
            this.attrs[k] = v;
          },
        }),
      },
      querySelector: (sel) => children.find((c) => c.tagName === sel.toUpperCase()) || null,
      querySelectorAll: (sel) => (sel === 'span' ? [span] : []),
      insertBefore: (newNode, refNode) => {
        const idx = children.indexOf(refNode);
        if (idx >= 0) children.splice(idx, 0, newNode);
        else children.unshift(newNode);
        btn.firstChild = children[0];
      },
    };
    children.push(span);
    return { btn, span };
  }

  const b1 = makeMockButton('<i class="fas fa-times"></i> Deixar em branco');
  const b2 = makeMockButton('<i class="fas fa-check"></i> Usar Perícia');
  const mockDialogRoot = {
    querySelectorAll: (sel) => (sel.includes('button') ? [b1.btn, b2.btn] : []),
  };
  const fixedCount = sanitizeDialogV2ButtonHtml(mockDialogRoot);
  assert.equal(fixedCount, 2);
  assert.equal(b1.span.textContent, 'Deixar em branco');
  assert.equal(b1.btn.children[0].className, 'fas fa-times');
  assert.equal(b2.span.textContent, 'Usar Perícia');
  assert.equal(b2.btn.children[0].className, 'fas fa-check');
});

test('fx-registry resolves ontoken menu for buff fxHints and WorldRulesBridge repairs range->ontoken flags', async () => {
  const shieldSpec = resolveFxPresetSpec({ name: 'Proteção Arcana', fxHint: { presetKey: 'spell_shield' } }, 'power');
  assert.equal(shieldSpec.menu, 'ontoken');
  assert.equal(shieldSpec.dbSection, 'static');

  const healAa = buildAutoAnimationsFlag({ name: 'Cura', fxHint: { presetKey: 'spell_heal' } }, 'power');
  assert.equal(healAa.menu, 'ontoken');
  assert.equal(healAa.primary.video.dbSection, 'static');

  const boltSpec = resolveFxPresetSpec({ name: 'Raio', fxHint: { presetKey: 'spell_bolt_arcane' } }, 'power');
  assert.equal(boltSpec.menu, 'range');

  const patched = [];
  const prevItems = globalThis.game?.items;
  globalThis.game = { ...(globalThis.game || {}), items: [] };
  try {
    const actor = {
      id: 'a1',
      items: [
        {
          id: 'p1',
          name: 'Proteção',
          type: 'power',
          system: { range: 'Astúcia', description: '' },
          flags: {
            [MODULE_ID]: { managedFlags: { autoanimations: true } },
            autoanimations: { isCustomized: true, menu: 'range' },
          },
        },
        {
          id: 'p2',
          name: 'Raio',
          type: 'power',
          system: { range: 'Astúcia x2', damage: '2d6', description: '' },
          flags: {
            [MODULE_ID]: { managedFlags: { autoanimations: true } },
            autoanimations: { isCustomized: true, menu: 'range' },
          },
        },
      ],
      updateEmbeddedDocuments: async (docName, patches, opts) => patched.push({ docName, patches, opts }),
    };
    const bridge = new WorldRulesBridge({ actors: () => [actor], isGM: () => true });
    const res = await bridge.repairManagedAutoAnimationsFlags();
    assert.equal(res.itemsUpdated, 1);
    assert.equal(patched[0].patches[0]._id, 'p1');
    assert.equal(patched[0].patches[0]['flags.autoanimations'].menu, 'ontoken');
  } finally {
    if (prevItems === undefined) delete globalThis.game.items;
    else globalThis.game.items = prevItems;
  }
});

test('Weight parity: nested comfortable max 0.5x once, walletStatus routing, bankBalance 0kg, stored containers, and batch/catalog precision', async () => {
  const worldCurrencyConfig = {
    system: 'multi',
    currencies: [
      { id: 'dolar', name: 'Dólares', symbol: '$', value: 1, weight: 0.005 },
      { id: 'centavo', name: 'Centavos', symbol: '¢', value: 0.01, weight: 0.0005 },
    ],
  };

  // 1. Authoritative catalog weight & batchSize win over stale stub weight during hydration
  const mockClient = {
    async getCatalogsForSources() {
      return {
        byType: {
          skills: [], edges: [], hindrances: [], powers: [], abilities: [], races: [], vehicles: [], bestiary: [],
          equipment: [
            { id: 'cat-cantil', name: 'Cantil', type: 'Geral', weight: 0.5, source: 'swade' },
            { id: 'cat-ammo', name: 'Cartucho .45', type: 'Geral', weight: 1, batchSize: 12, source: 'deadlands' },
          ],
        },
        homebrew: [],
      };
    },
  };

  const rawPc = {
    id: 'pc-weight-1',
    name: 'Irmã Guadalupe',
    type: 'character',
    source: 'deadlands',
    activeSources: ['swade', 'deadlands'],
    attributes: { strength: 'd4' },
    coins: { dolar: 100, centavo: 16 }, // 100*0.005 + 16*0.0005 = 0.508 kg raw
    bankBalance: { dolar: 500, centavo: 200 }, // MUST weigh 0 kg
    walletStatus: 'container_pouch-1',
    equipment: [
      { id: 'cav-1', instanceId: 'cav-inst', name: 'Cavalo', type: 'Montaria', weight: 500, bestiaryLink: 'Cavalo (SWADE)' },
      { id: 'bag-1', instanceId: 'bag-1', name: 'Mochila Confortável', type: 'gear', weight: 1.5, isContainer: true, isComfortable: true, status: 'carried' },
      { id: 'pouch-1', instanceId: 'pouch-1', name: 'Pochete Confortável', type: 'gear', weight: 1, isContainer: true, isComfortable: true, status: 'container_bag-1' },
      { id: 'rope-1', instanceId: 'rope-1', name: 'Corda', type: 'gear', weight: 4, status: 'container_pouch-1' },
      { id: 'cat-cantil', instanceId: 'cantil-1', name: 'Cantil', weight: 2.5, status: 'carried' }, // stale 2.5 -> hydrated 0.5
      { id: 'cat-ammo', instanceId: 'ammo-1', name: 'Cartucho .45', quantity: 6, weight: 99, status: 'carried' }, // hydrated 1/12 * 6 = 0.5
    ],
    companions: [
      { id: 'companion_cav-inst', linkedItemId: 'cav-inst', name: 'Cavalo', type: 'Montaria' },
    ],
  };

  const hydrated = await ItemHydrator.hydrateActor(rawPc, mockClient);
  assert.equal(hydrated.equipment.find((e) => e.name === 'Cantil').weight, 0.5);
  assert.equal(hydrated.equipment.find((e) => e.name === 'Cartucho .45').weight, 1);

  const baseUrl = SERVER_PRESETS.prod;
  const actorDoc = convertToSwadeActor(hydrated, 'characters', {
    baseUrl,
    worldCurrencyConfig,
    usePhysicalCoins: true,
  });

  // Bank balance creates 0 physical items; wallet coins live inside Pouch (and inherit insideComfortable)
  const coinItems = actorDoc.items.filter((i) => isCurrencyPhysicalItem(i));
  assert.equal(coinItems.length, 2);
  const pouchItem = actorDoc.items.find((i) => i.name === 'Pochete Confortável');
  assert.ok(coinItems.every((c) => c.flags[MODULE_ID].containerId === pouchItem._id));
  assert.ok(coinItems.every((c) => c.flags[MODULE_ID].insideComfortable === true));

  // Batch unit weight (1/12 = 0.083333 * 6 = 0.5 exact to 3 decimals)
  const ammoDoc = actorDoc.items.find((i) => i.name === 'Cartucho .45');
  assert.equal(Number((ammoDoc.system.weight * ammoDoc.system.quantity).toFixed(3)), 0.5);

  // Raw Foundry inventory sum = 1.5 (bag) + 1 (pouch) + 4 (rope) + 0.5 (cantil) + 0.5 (ammo) + 0.508 (coins) = 8.008
  const rawWeight = actorDoc.items
    .filter((i) => i.system && Number(i.system.equipStatus) !== EQUIP_STATE.STORED)
    .reduce((sum, i) => sum + (Number(i.system.weight) || 0) * (Number(i.system.quantity) || 1), 0);

  // Nested comfortable must NOT apply 0.5x twice: savings = 0.5 (pouch) + 2.0 (rope) + 0.254 (coins) = 2.754
  const savings = calculateComfortableWeightSavings(actorDoc, { enabled: true });
  assert.equal(savings, 2.754);

  // Stored container deduction: a CARRIED child inside a STORED container weighs 0
  actorDoc.items.push(
    { _id: 'st-box', id: 'st-box', name: 'Caixote Guardado', type: 'gear', system: { weight: 10, quantity: 1, equipStatus: EQUIP_STATE.STORED }, flags: { [MODULE_ID]: { isContainer: true } } },
    { _id: 'st-gold', id: 'st-gold', name: 'Barra Guardada', type: 'gear', system: { weight: 5, quantity: 1, equipStatus: EQUIP_STATE.CARRIED }, flags: { [MODULE_ID]: { containerId: 'st-box' } } }
  );
  actorDoc.system.details.encumbrance = { value: rawWeight + 5, max: 10 };
  const storedDed = calculateStoredContainerWeightDeduction(actorDoc);
  assert.equal(storedDed, 5);

  const mockBridge = { getWorldRulesState: () => ({ houseRules: { comfortableContainer: true } }) };
  applyComfortableContainerWeight(actorDoc, mockBridge);
  assert.equal(actorDoc.system.details.encumbrance.value, Number((8.008 - 2.754).toFixed(3))); // 5.254

  // Reverse conversion restores walletStatus = container_pouch-1 & hash stability vs hydrated source
  const cleanActorDoc = {
    ...actorDoc,
    items: actorDoc.items.filter((i) => i._id !== 'st-box' && i._id !== 'st-gold'),
  };
  const reversed = convertFoundryActorToSwadeTools(cleanActorDoc, hydrated, { baseUrl, worldCurrencyConfig });
  assert.equal(reversed.walletStatus, 'container_pouch-1');
  assert.deepEqual(reversed.bankBalance, { dolar: 500, centavo: 200 });
  assert.equal(computeActorSyncHash(reversed), computeActorSyncHash(hydrated));

  // 2. Wallet placed on Mount (Cavalo): 0 coin items on PC; coins routed to Mount NPC & preserved on reverse sync
  const mountedRaw = { ...hydrated, walletStatus: 'mount_cav-inst' };
  const mountedPc = convertToSwadeActor(mountedRaw, 'characters', {
    baseUrl,
    worldCurrencyConfig,
    usePhysicalCoins: true,
  });
  assert.equal(mountedPc.items.filter((i) => isCurrencyPhysicalItem(i)).length, 0);

  const cavaloNpc = convertCompanionToSwadeActor(mountedRaw.companions[0], mountedRaw, {
    baseUrl,
    worldCurrencyConfig,
    usePhysicalCoins: true,
  });
  const cavCoins = cavaloNpc.items.filter((i) => isCurrencyPhysicalItem(i));
  assert.equal(cavCoins.length, 2);
  assert.equal(cavCoins.find((c) => c.flags[MODULE_ID].currencyId === 'dolar').system.quantity, 100);

  // Even if PC flags.swadetools.coins dropped to 0 after dragging coins onto Cavalo in Foundry, reverse converter preserves coins + mount walletStatus
  mountedPc.flags[MODULE_ID].coins = { dolar: 0, centavo: 0 };
  const revMounted = convertFoundryActorToSwadeTools(mountedPc, mountedRaw, {
    baseUrl,
    worldCurrencyConfig,
    companionActors: [cavaloNpc],
  });
  assert.equal(revMounted.walletStatus, 'mount_cav-inst');
  assert.deepEqual(revMounted.coins, { dolar: 100, centavo: 16 });
});

test('FX Sequencer registration prioritizes assets/fx/ over external modules and supports fallback', async () => {
  const prevFetch = globalThis.fetch;
  const prevSequencer = globalThis.Sequencer;
  const prevGame = globalThis.game;
  const prevHooks = globalThis.Hooks;
  const prevUi = globalThis.ui;

  try {
    const registered = [];
    const hookCallbacks = new Map();
    globalThis.Hooks = {
      on: (name, fn) => {
        if (!hookCallbacks.has(name)) hookCallbacks.set(name, []);
        hookCallbacks.get(name).push(fn);
      },
      callAll: (name, ...args) => {
        for (const fn of hookCallbacks.get(name) || []) fn(...args);
      },
    };

    const dbEntries = {
      jb2a: [
        { dbPath: 'jb2a.sword.melee.01.white.0', file: 'modules/JB2A_DnD5e/sword_free.webm' },
        { dbPath: 'jb2a.free_only.01', file: 'modules/JB2A_DnD5e/free_only.webm' },
      ],
    };

    globalThis.Sequencer = {
      Database: {
        entries: dbEntries,
        registerEntries: (ns, db, isPrivate = false, override = false) => {
          registered.push({ ns, db, isPrivate, override });
          if (ns === 'jb2a') {
            dbEntries.jb2a = [
              { dbPath: 'jb2a.sword.melee.01.white.0', file: db.sword?.melee?.['01']?.white?.['0'] || '' },
              { dbPath: 'jb2a.free_only.01', file: db.free_only?.['01'] || '' },
            ];
          }
        },
      },
    };

    globalThis.game = {
      user: { isGM: true },
      modules: new Map([
        ['rpgnautas-fx-library', { active: true }],
        ['JB2A_DnD5e', { active: true }],
        ['eskie-effects-free', { active: true }],
      ]),
    };

    const fetchedUrls = [];
    globalThis.fetch = async (url) => {
      fetchedUrls.push(url);
      if (url === 'modules/swadetools/data/fx-sound-manifest.json') {
        return {
          ok: true,
          json: async () => ({
            sounds: [{ key: 'espada_001', file: 'assets/fx/sounds/espada_001.ogg' }],
            weaponSounds: [{ key: 'warhammer', file: 'assets/fx/Weapon Sounds/Warhammer.wav' }],
          }),
        };
      }
      if (url === 'assets/fx/eskie/fx.json') {
        return {
          ok: true,
          json: async () => [
            {
              sequencer_path: 'eskie.attack.melee.generic.01.bludgeoning.heavy.blue.fast.01',
              file: 'Attack/Melee/Generic/Bludgeoning/Heavy/Attack.webm',
            },
          ],
        };
      }
      if (url === 'assets/fx/jb2a/fx.json') {
        return {
          ok: true,
          json: async () => [
            {
              sequencer_path: 'jb2a.sword.melee.01.white.0',
              file: 'Library/Generic/Sword.webm',
            },
          ],
        };
      }
      return { ok: false, json: async () => [] };
    };

    const status = await registerSwadeToolsSequencerDatabase({ force: true });
    assert.deepEqual(status, { swadetools: true, eskie: true, jb2a: true });
    assert.equal(fetchedUrls.includes('assets/fx/eskie/fx.json'), true);
    assert.equal(fetchedUrls.includes('assets/fx/jb2a/fx.json'), true);

    const jb2aCall = registered.find((c) => c.ns === 'jb2a');
    assert.ok(jb2aCall);
    assert.equal(jb2aCall.override, true);
    assert.equal(jb2aCall.db.sword.melee['01'].white['0'], 'assets/fx/jb2a/Library/Generic/Sword.webm');
    assert.equal(jb2aCall.db.free_only['01'], 'modules/JB2A_DnD5e/free_only.webm');

    const eskieCall = registered.find((c) => c.ns === 'eskie');
    assert.ok(eskieCall);
    assert.equal(
      eskieCall.db.attack.melee.generic['01'].bludgeoning.heavy.blue.fast['01'],
      'assets/fx/eskie/Attack/Melee/Generic/Bludgeoning/Heavy/Attack.webm'
    );

    // If an external module re-registers jb2a afterward, assets/fx/ reasserts priority
    dbEntries.jb2a = [{ dbPath: 'jb2a.sword.melee.01.white.0', file: 'modules/JB2A_DnD5e/overwritten.webm' }];
    globalThis.Hooks.callAll('registerSequencerDatabaseEntries', 'jb2a');
    const latestJb2a = registered[registered.length - 1];
    assert.equal(latestJb2a.ns, 'jb2a');
    assert.equal(latestJb2a.db.sword.melee['01'].white['0'], 'assets/fx/jb2a/Library/Generic/Sword.webm');

    // Direct customPath preset resolution supports assets/fx/eskie paths
    const eskieSpec = resolveFxPresetSpec(
      {
        name: 'Maça Pesada',
        fxHint: {
          customPath: 'eskie.attack.melee.generic.01.bludgeoning.heavy.blue.fast.01',
          menu: 'melee',
          soundKey: 'mace',
        },
      },
      'weapon'
    );
    assert.equal(eskieSpec.customPath, 'eskie.attack.melee.generic.01.bludgeoning.heavy.blue.fast.01');
    assert.equal(eskieSpec.soundFile, 'assets/fx/sounds/maça_metal_001.ogg');

    // Graceful fallback + GM notification when assets/fx is absent AND no JB2A module is active
    const warnings = [];
    globalThis.ui = { notifications: { warn: (m) => warnings.push(m) } };
    globalThis.game = { user: { isGM: true }, modules: new Map() };
    globalThis.fetch = async () => ({ ok: false, json: async () => [] });
    const fallbackStatus = await registerSwadeToolsSequencerDatabase({ force: true });
    assert.deepEqual(fallbackStatus, { swadetools: false, eskie: false, jb2a: false });
    assert.equal(warnings.length, 1);
  } finally {
    globalThis.fetch = prevFetch;
    globalThis.Sequencer = prevSequencer;
    globalThis.game = prevGame;
    globalThis.Hooks = prevHooks;
    globalThis.ui = prevUi;
  }
});

test('Campaign privacy: player only views/imports own creations, admin cannot spoil foreign worlds, linkableCampaigns lists only mastered worlds', async () => {
  const playerAdminUser = { username: 'rodrigo', role: 'admin' };
  const campMaster = {
    id: 'camp-gm',
    name: 'Meu Mundo',
    setting: 'deadlands',
    gmUsername: 'Rodrigo',
    members: ['Rodrigo', 'ana'],
    mapData: { imageUrl: 'uploads/maps/gm.webp', markers: [{ id: 'm1', title: 'Segredo', isSecret: true }] },
  };
  const campForeign = {
    id: 'camp-player',
    name: 'Mundo do Outro Mestre',
    setting: 'swade',
    gmUsername: 'OutroMestre',
    members: ['OutroMestre', 'rodrigo'],
    planner: { campaigns: [{ id: 'arc1', name: 'Trama Secreta', chapters: [{ id: 'ch1', name: 'Boss Final' }] }] },
    mapData: { imageUrl: 'uploads/maps/secret.webp', markers: [{ id: 'm2', title: 'Armadilha', isSecret: true }] },
    gmNotes: 'Spoiler pesado',
    rulesConfig: { comfortableContainer: true },
  };

  assert.equal(isCampaignMaster(campMaster, playerAdminUser), true);
  assert.equal(isCampaignMaster(campForeign, playerAdminUser), false);
  assert.equal(isCreatorOfResource({ id: 'a1', ownerUsername: 'Rodrigo' }, playerAdminUser), true);
  assert.equal(isCreatorOfResource({ id: 'a2', ownerUsername: 'OutroMestre' }, playerAdminUser), false);
  assert.equal(isCreatorOfResource({ id: 'a3', ownerUsername: '*' }, playerAdminUser), false);

  const sanitized = sanitizeCampaignForPlayer(campForeign);
  assert.equal(sanitized.currentUserIsGm, false);
  assert.equal(sanitized.planner, undefined);
  assert.equal(sanitized.mapData, undefined);
  assert.equal(sanitized.gmNotes, undefined);

  const requestedUrls = [];
  const client = new SwadeToolsApiClient({
    baseUrl: 'https://apiswadetools.rpgnautas.com.br',
    token: 'tok-test',
    currentUser: playerAdminUser,
    fetchImpl: async (url) => {
      const u = String(url);
      requestedUrls.push(u);
      const makeRes = (data) => ({
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => data,
      });
      if (u.endsWith('/api/v1/campaigns')) return makeRes([campMaster, campForeign]);
      if (u.includes('/api/v1/campaigns/camp-player') && !u.includes('/stories') && !u.includes('/gm-tools')) {
        return makeRes(campForeign);
      }
      if (u.includes('/api/v1/actors/campaign/camp-player')) {
        return makeRes([
          { id: 'pc-mine', name: 'Irmã Guadalupe', type: 'character', ownerUsername: 'rodrigo', campaignId: 'camp-player' },
          { id: 'pc-other', name: 'Heroi Alheio', type: 'character', ownerUsername: 'ana', campaignId: 'camp-player' },
          { id: 'npc-secret', name: 'Vilão Secreto', type: 'npc', isNpc: true, ownerUsername: 'OutroMestre', campaignId: 'camp-player' },
        ]);
      }
      if (u.includes('/api/v1/items/campaign/camp-player')) {
        return makeRes([
          { id: 'it-gm', name: 'Artefato Secreto', type: 'gear', ownerUsername: 'OutroMestre', campaignId: 'camp-player' },
        ]);
      }
      if (u.endsWith('/api/v1/actors/npc-secret')) {
        return makeRes({ id: 'npc-secret', name: 'Vilão Secreto', ownerUsername: 'OutroMestre', campaignId: 'camp-player' });
      }
      return makeRes([]);
    },
  });

  // getCampaigns({ gmOnly: true }) only returns mastered worlds
  const gmOnly = await client.getCampaigns({ gmOnly: true });
  assert.deepEqual(gmOnly.map((c) => c.id), ['camp-gm']);

  // getCampaignBundle on foreign world never fetches /stories or /gm-tools, uses ?scope=creator, and filters to creator-only
  const foreignBundle = await client.getCampaignBundle('camp-player');
  assert.equal(foreignBundle.isGm, false);
  assert.equal(requestedUrls.some((u) => u.includes('/camp-player/stories')), false);
  assert.equal(requestedUrls.some((u) => u.includes('/camp-player/gm-tools')), false);
  assert.equal(requestedUrls.some((u) => u.includes('/actors/campaign/camp-player?scope=creator')), true);
  assert.deepEqual(foreignBundle.actors.map((a) => a.id), ['pc-mine']);
  assert.deepEqual(foreignBundle.items, []);
  assert.deepEqual(foreignBundle.stories, []);
  assert.equal(foreignBundle.campaign.planner, undefined);
  assert.equal(foreignBundle.campaign.mapData, undefined);

  // CampaignBundleImporter & launchEncounterOnTable reject importing foreign worlds
  await assert.rejects(
    () => CampaignBundleImporter.importFullCampaign('camp-player', { client, baseUrl: client.baseUrl }),
    /Acesso negado/
  );
  await assert.rejects(
    () => CampaignBundleImporter.importWorldContent({ campaign: campForeign, stories: [], gmTools: {} }, { client }),
    /Acesso negado/
  );
  await assert.rejects(
    () =>
      CampaignBundleImporter.importSingleWorldEntry(
        { category: 'campaignOverview', raw: { _campaign: campForeign } },
        { client }
      ),
    /Acesso negado/
  );
  await assert.rejects(
    () =>
      CampaignBundleImporter.importSingleChapter({ id: 'ch1', name: 'Segredo' }, campForeign, { client }),
    /Acesso negado/
  );
  await assert.rejects(
    () =>
      CampaignBundleImporter.importSingleEncounter({ id: 'e1', name: 'Emboscada' }, campForeign, { client }),
    /Acesso negado/
  );
  await assert.rejects(
    () => launchEncounterOnTable({ name: 'Emboscada', monsters: [{ name: 'Zumbi' }] }, campForeign, { client }),
    /Acesso negado/
  );

  // WorldRulesBridge rejects applying/pushing/remote-updating foreign campaign rules
  const fakeSettings = new Map();
  const bridge = new WorldRulesBridge({
    client,
    settings: {
      get: (_ns, k) => fakeSettings.get(k),
      set: async (_ns, k, v) => fakeSettings.set(k, v),
    },
    isGM: () => true,
  });
  await assert.rejects(() => bridge.applyCampaignConfigToFoundry(campForeign), /Acesso negado/);
  fakeSettings.set('linkedCampaignId', 'camp-player');
  await assert.rejects(() => bridge.saveWorldRulesAndPush({ pushToCampaign: true }), /Acesso negado/);
  const remoteRuleRes = await bridge.handleRemoteCampaignUpdated(campForeign);
  assert.equal(remoteRuleRes.applied, false);
  assert.equal(remoteRuleRes.reason, 'not-campaign-gm');

  // RealtimeSync ignores remote updates for actors not owned by user in foreign worlds
  const linkedForeignNpc = {
    id: 'f-npc-1',
    type: 'npc',
    name: 'Vilão Secreto',
    system: { details: {} },
    flags: { [MODULE_ID]: { syncEnabled: true, actorId: 'npc-secret', campaignId: 'camp-player' } },
  };
  const sync = new SwadeToolsRealtimeSync({
    client,
    getActors: () => [linkedForeignNpc],
    isEnabled: () => true,
    isGM: () => true,
  });
  const syncRes = await sync.handleRemoteActorUpdated('npc-secret');
  assert.equal(syncRes.applied, false);
  assert.equal(syncRes.reason, 'forbidden-not-owner-or-gm');

  // UI & Template check: Settings links only GM campaigns and Campaigns tab gates GM sub-tabs/actions with selectedCampaignIsGm
  const moduleRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const appSrc = fs.readFileSync(path.join(moduleRoot, 'scripts', 'ui', 'swadetools-app.mjs'), 'utf8');
  const hbsSrc = fs.readFileSync(path.join(moduleRoot, 'templates', 'app-shell.hbs'), 'utf8');
  assert.match(appSrc, /masterCampaigns\s*=\s*this\.#state\.campaigns\.filter\(\(c\)\s*=>\s*this\._isCampaignMaster\(c\)\)/);
  assert.match(hbsSrc, /\{\{#if selectedCampaignIsGm\}\}/);
  assert.match(hbsSrc, /Minhas Criações no Mundo/);
});

test('Sanity & Wealth System: WorldRulesBridge, native SWADE mapping, sheet derivation & round-trip sync', async () => {
  // 1. Sanity calculation & Wealth Die step/conversion helpers
  const cthulhuRaw = {
    id: 'inv-cthulhu-1',
    name: 'Dra. Clara Vance',
    setting: 'sombras-de-cthulhu',
    attributes: { spirit: 'd8', smarts: 'd8', agility: 'd6', strength: 'd6', vigor: 'd6' },
    skills: [
      { name: 'Corrupção', die: 'd10' },
      { name: 'Ocultismo', die: 'd8' },
    ],
    edges: [{ name: 'Bem Resolvido' }, { name: 'Rico' }, { name: 'Famoso' }],
    advances: [
      {
        id: 'adv-oc-1',
        type: 'skill_single',
        skillsChanged: [{ name: 'Ocultismo', prev: 6, new: 8 }],
      },
    ],
    sanityCurrent: 2,
    wealthDie: 'd8',
  };

  const sInfo = calculateSanityInfo(cthulhuRaw);
  assert.equal(sInfo.base, 6);
  assert.equal(sInfo.corruptionPenalty, 2);
  assert.equal(sInfo.occultAdvancePenalty, 1);
  assert.equal(sInfo.max, 3);
  assert.equal(sInfo.current, 2);
  assert.equal(sInfo.hasWellGrounded, true);
  assert.equal(sInfo.recoveryBonus, 2);

  const wFoundry = swadeToolsWealthToFoundry(cthulhuRaw);
  assert.equal(wFoundry.die, 8);
  assert.equal(wFoundry.modifier, 1); // +1 from Famoso
  assert.equal(wFoundry['wild-die'], 6);
  assert.equal(wFoundry.wealthDieStr, 'd8');
  assert.equal(foundryWealthToSwadeTools({ die: 8, modifier: 1 }, cthulhuRaw), 'd8');
  const steppedDown = stepFoundryWealthData({ die: 4, modifier: 1 }, -1, cthulhuRaw);
  assert.equal(steppedDown.die, 0);
  assert.equal(steppedDown['wild-die'], 6);
  assert.equal(steppedDown.wealthDieStr, 'Falência');
  const steppedUp = stepFoundryWealthData({ die: 12, modifier: 1, 'wild-die': { sides: 8 } }, 1, cthulhuRaw);
  assert.equal(steppedUp.die, 12);
  assert.equal(steppedUp.modifier, 2);
  assert.equal(steppedUp['wild-die'], 8);
  assert.equal(steppedUp.wealthDieStr, 'd12+1');

  // 2. Converter round-trip stability & native Foundry schema mapping
  const swadeActor = convertToSwadeActor(cthulhuRaw, 'characters', { sanitySystem: true, wealthSystem: true });
  assert.equal(swadeActor.system.details.wealth.die, 8);
  assert.equal(swadeActor.system.details.wealth.modifier, 1);
  assert.equal(swadeActor.system.details.wealth['wild-die'], 6);
  assert.equal(typeof swadeActor.system.details.wealth['wild-die'], 'number');
  assert.equal(swadeActor.system.additionalStats.sanity.value, 2);
  assert.equal(swadeActor.system.additionalStats.sanity.max, 3);
  assert.equal(swadeActor.items.some((i) => i.flags?.[MODULE_ID]?.isCurrencyItem), false);

  const mockFoundryActor = {
    id: 'fa-cth-1',
    documentName: 'Actor',
    name: swadeActor.name,
    type: swadeActor.type,
    img: swadeActor.img,
    system: structuredClone(swadeActor.system),
    flags: structuredClone(swadeActor.flags),
    items: swadeActor.items.map((it, idx) => ({ ...structuredClone(it), id: it._id || `it-${idx}` })),
    async update(patch) {
      for (const [k, v] of Object.entries(patch || {})) {
        if (k.startsWith(`flags.${MODULE_ID}.`)) {
          const prop = k.slice(`flags.${MODULE_ID}.`.length);
          this.flags[MODULE_ID][prop] = v;
        } else if (k === 'system.additionalStats.sanity.value') {
          this.system.additionalStats.sanity.value = v;
        } else if (k === 'system.additionalStats.sanity.max') {
          this.system.additionalStats.sanity.max = v;
        }
      }
      return this;
    },
  };
  const backRaw = convertFoundryActorToSwadeTools(mockFoundryActor, cthulhuRaw);
  assert.equal(backRaw.sanityCurrent, 2);
  assert.equal(backRaw.maxSanity, 3);
  assert.equal(backRaw.wealthDie, 'd8');
  assert.equal(computeActorSyncHash(cthulhuRaw), computeActorSyncHash(backRaw));

  // 3. Derived data & sanity adjustment on Foundry actor
  const store = new Map([
    [`${MODULE_ID}.linkedCampaignId`, ''],
    [`${MODULE_ID}.worldCurrencyConfig`, null],
    [`${MODULE_ID}.rulePhysicalCurrencyItems`, true],
    [`${MODULE_ID}.ruleComfortableContainer`, false],
    [`${MODULE_ID}.ruleBankingSystem`, false],
    [`${MODULE_ID}.ruleAmmoDie`, false],
    [`${MODULE_ID}.ruleAllowBackgroundEdgesOnAdvance`, false],
    [`${MODULE_ID}.rulePtBrCoreSkills`, true],
    [`${MODULE_ID}.ruleSanitySystem`, true],
    [`${MODULE_ID}.ruleWealthSystem`, true],
    [`${MODULE_ID}.worldCampaignRules`, { sanitySystem: true, wealthSystem: true }],
    ['swade.wealthType', 'wealthDie'],
    ['swade.settingFields', { actor: {}, item: {} }],
  ]);
  const settingsMock = {
    settings: { has: (k) => store.has(k) },
    get: (ns, k) => store.get(`${ns}.${k}`),
    set: async (ns, k, v) => {
      store.set(`${ns}.${k}`, v);
    },
  };
  const pushedPayloads = [];
  const bridge = new WorldRulesBridge({
    client: {
      isAuthenticated: true,
      getCurrentUsername: () => 'gm_user',
      getCampaigns: async () => [{ id: 'camp-1', gmUsername: 'gm_user', rulesConfig: {} }],
      updateCampaign: async (_id, data) => pushedPayloads.push(data),
    },
    settings: settingsMock,
    isGM: () => true,
  });

  const derived = applySanityAndWealthDerivedData(mockFoundryActor, bridge);
  assert.equal(derived.sanity.max, 3);
  assert.equal(derived.sanity.current, 2);
  assert.equal(derived.wealth.baseDie, 'd8');
  assert.equal(derived.wealth.rollBonus, 1);

  await adjustActorSanity(mockFoundryActor, 99); // clamped to max 3
  assert.equal(mockFoundryActor.flags[MODULE_ID].sanityCurrent, 3);
  assert.equal(mockFoundryActor.system.additionalStats.sanity.value, 3);

  // 4. WorldRulesBridge syncs wealthSystem -> swade.wealthType & preserves it even after currency config apply
  await bridge.saveWorldRulesAndPush({
    linkedCampaignId: 'camp-1',
    pushToCampaign: true,
    campaignRules: { sanitySystem: true, wealthSystem: true },
  });
  assert.equal(store.get('swade.wealthType'), 'wealthDie');
  assert.equal(store.get(`${MODULE_ID}.ruleSanitySystem`), true);
  assert.equal(store.get(`${MODULE_ID}.ruleWealthSystem`), true);
  assert.ok(store.get('swade.settingFields').actor.sanity);
  assert.equal(pushedPayloads.at(-1)?.rulesConfig?.settingRules?.sanitySystem, true);
  assert.equal(pushedPayloads.at(-1)?.rulesConfig?.settingRules?.wealthSystem, true);

  await bridge.applyCurrencyConfigToFoundry({
    system: 'single',
    currencies: [{ id: 'usd', name: 'Dólar', symbol: '$', value: 1 }],
  });
  assert.equal(store.get('swade.wealthType'), 'wealthDie');

  // Turning wealthSystem OFF restores currency mode
  await bridge.applyRulesConfigToFoundry({ settingRules: { sanitySystem: false, wealthSystem: false } });
  assert.equal(store.get('swade.wealthType'), 'currency');
  assert.equal(store.get(`${MODULE_ID}.ruleSanitySystem`), false);
});

test('Power Icons & Modifiers: Foundry public/icons verified, scoped modifiers & GM auto-repair preserves custom user art/effects', async () => {
  const foundryPublicRoot = 'f:/FoundryVTT/App/resources/app/public';
  if (fs.existsSync(foundryPublicRoot)) {
    const allPowerIconPaths = [DEFAULT_POWER_ICON, ...VERIFIED_POWER_ICON_RULES.map((r) => r.path)];
    for (const rel of allPowerIconPaths) {
      assert.ok(rel.startsWith('icons/'), `Esperado caminho icons/... para ${rel}`);
      assert.ok(fs.existsSync(path.join(foundryPublicRoot, rel)), `Ícone ausente em Foundry public/: ${rel}`);
    }
  }

  // Legacy asset/icons/... -> native Foundry icons/...
  assert.equal(
    resolveImageUrl('assets/icons/magic/life/heart-cross-green.webp'),
    'icons/magic/life/heart-cross-green.webp'
  );
  assert.equal(
    resolveImageUrl('https://swade.example.com/assets/icons/magic/fire/explosion-fireball-medium-orange.webp'),
    'icons/magic/fire/explosion-fireball-medium-orange.webp'
  );

  // Scoped modifiers on non-damage power + homebrew powerModifiers support
  const cureItem = convertToSwadeItem(
    {
      id: 'cura-1',
      name: 'Cura',
      pp: 3,
      range: 'Toque',
      modifiers: [
        { name: 'Cura Maior', cost: '+10', description: 'Remove Ferimentos Antigos', isUniversal: false },
        { name: 'Perfurante de Armadura (PA)', cost: '+1 a +3', description: 'PA 2..6', isUniversal: true },
        { name: 'Arma Pesada', cost: '+2', description: 'Heavy Weapon', isUniversal: true },
        { name: 'Brilho / Mortalha', cost: '+1', description: 'Glow', isUniversal: true },
      ],
      powerModifiers: [{ name: 'Benção do Padre', cost: '+2', description: 'Homebrew +2' }],
    },
    'powers'
  );
  assert.equal(cureItem.img, 'icons/magic/life/heart-cross-green.webp');
  assert.equal(cureItem.effects.some((e) => e.name.includes('Perfurante de Armadura') || e.name.includes('Arma Pesada')), false);
  assert.equal(cureItem.effects.some((e) => e.name.includes('Cura Maior (+10 PP)')), true);
  assert.equal(cureItem.effects.some((e) => e.name.includes('Benção do Padre (+2 PP)')), true);
  assert.equal(cureItem.effects.some((e) => e.name.includes('Brilho / Mortalha (+1 PP)')), true);

  // GM repairImportedPowers upgrades legacy game-icons & stale modifiers, preserving custom art and manual effects
  const manualEffect = { _id: 'manual-ef-1', name: 'Bônus Manual do Mestre', type: 'base', transfer: false, disabled: false, system: {}, flags: {} };
  const legacyManagedMod = {
    _id: 'old-mod-ap',
    name: 'Perfurante de Armadura (PA)',
    type: 'modifier',
    system: { cost: 1 },
    flags: { swadetools: { isUniversal: true, category: 'damage' } },
  };
  const curePower = {
    id: 'p-cura',
    name: 'Cura',
    type: 'power',
    img: 'assets/game-icons/ffffff/transparent/1x1/delapouite/healing.svg',
    system: {
      description: '<p>Cura ferimentos</p>',
      modifiers: [{ name: 'Perfurante de Armadura (PA)', cost: '+1 a +3', isUniversal: true }],
    },
    effects: [manualEffect, legacyManagedMod],
    flags: { [MODULE_ID]: { swadetoolsItemId: 'cura', baseName: 'Cura' } },
  };
  const customPower = {
    id: 'p-custom',
    name: 'Raio Customizado',
    type: 'power',
    img: 'uploads/custom-bolt.webp',
    system: { damage: '2d6', modifiers: [{ name: 'Dano', cost: '+2', isUniversal: false }] },
    effects: [manualEffect],
    flags: { [MODULE_ID]: { baseName: 'Raio', isCustom: true } },
  };
  const actorDoc = makeMockActor('a-pow', 'Padre Teste', [curePower, customPower]);
  actorDoc.flags = { [MODULE_ID]: { actorId: 'remote-a-pow' } };

  const bridge = new WorldRulesBridge({
    client: {
      isAuthenticated: true,
      getCompendium: async () => [
        {
          id: 'cura',
          name: 'Cura',
          img: 'assets/icons/magic/life/heart-cross-green.webp',
          modifiers: [
            { name: 'Cura Maior', cost: '+10', description: 'Remove ferimentos', isUniversal: false },
            { name: 'Brilho / Mortalha', cost: '+1', description: 'Luz', isUniversal: true },
          ],
        },
      ],
    },
    actors: () => [actorDoc],
    isGM: () => true,
  });

  const repairRes = await bridge.repairImportedPowers();
  assert.equal(repairRes.iconsUpdated, 1);
  const updatedCure = actorDoc.items.find((i) => i.id === 'p-cura');
  const updatedCustom = actorDoc.items.find((i) => i.id === 'p-custom');
  assert.equal(updatedCure.img, 'icons/magic/life/heart-cross-green.webp');
  assert.equal(updatedCustom.img, 'uploads/custom-bolt.webp');
  assert.equal(updatedCure.effects.some((e) => e._id === 'manual-ef-1'), true);
  assert.equal(updatedCure.effects.some((e) => e.name.includes('Perfurante de Armadura')), false);
  assert.equal(updatedCure.effects.some((e) => e.name.includes('Cura Maior (+10 PP)')), true);

  // Embedded Item with Foundry v14 ActiveEffect CRUD semantics (where Item.update({ effects }) does NOT delete old effects)
  const makeFoundryItemWithEffects = (id, name, img, modifiers, initialEffects) => {
    const item = {
      id,
      _id: id,
      name,
      type: 'power',
      img,
      system: { description: '', modifiers },
      effects: [...initialEffects],
      flags: { [MODULE_ID]: { baseName: name } },
      async deleteEmbeddedDocuments(docName, ids) {
        if (docName === 'ActiveEffect') {
          const drop = new Set(ids);
          item.effects = item.effects.filter((e) => !drop.has(e._id || e.id));
        }
        return [];
      },
      async createEmbeddedDocuments(docName, docs) {
        if (docName === 'ActiveEffect') {
          const created = docs.map((d) => ({ ...d, id: d._id }));
          item.effects.push(...created);
          return created;
        }
        return [];
      },
    };
    return item;
  };

  const protMods = [
    { name: 'Receptores Adicionais', cost: '+1', description: 'Novo alvo', isUniversal: false },
    { name: 'Brilho / Mortalha', cost: '+1', description: 'Luz', isUniversal: true, category: 'general' },
    { name: 'Atrasar / Apressar', cost: '+1', description: 'Mov', isUniversal: true, category: 'general' },
    { name: 'Distância Aumentada', cost: '+1/+2', description: 'Dist', isUniversal: true, category: 'range' },
  ];
  const staleCopies = [];
  for (let rep = 0; rep < 6; rep++) {
    for (const [mIdx, m] of protMods.entries()) {
      staleCopies.push({
        _id: `stale-${rep}-${mIdx}`,
        name: m.name,
        type: 'modifier',
        system: { cost: 1 },
        flags: { [MODULE_ID]: { isUniversal: m.isUniversal, category: m.category || 'general' } },
      });
    }
  }
  const protItem = makeFoundryItemWithEffects(
    'p-prot-dup',
    'Proteção',
    'icons/magic/defensive/barrier-shield-dome-blue-purple.webp',
    protMods,
    [
      manualEffect,
      ...staleCopies,
      {
        _id: 'keep-1',
        name: 'Receptores Adicionais (+1 PP)',
        type: 'modifier',
        img: 'icons/magic/defensive/barrier-shield-dome-blue-purple.webp',
        transfer: false,
        disabled: true,
        description: 'Novo alvo',
        system: { changes: [], cost: 1, limit: 1, level: 1 },
        flags: {
          [MODULE_ID]: {
            managedEffect: true,
            powerModifierManaged: true,
            effectKey: 'power-mod:receptores-adicionais',
            isUniversal: false,
            category: 'general',
            rawCost: '+1',
          },
        },
      },
      {
        _id: 'dup-keep-extra',
        name: 'Receptores Adicionais (+1 PP)',
        type: 'modifier',
        img: 'icons/magic/defensive/barrier-shield-dome-blue-purple.webp',
        transfer: false,
        disabled: true,
        description: 'Novo alvo',
        system: { changes: [], cost: 1, limit: 1, level: 1 },
        flags: {
          [MODULE_ID]: {
            managedEffect: true,
            powerModifierManaged: true,
            effectKey: 'power-mod:receptores-adicionais',
            isUniversal: false,
            category: 'general',
            rawCost: '+1',
          },
        },
      },
    ]
  );

  const dupActor = {
    id: 'a-dup',
    name: 'Guadalupe Dup',
    type: 'character',
    items: [protItem],
    flags: { [MODULE_ID]: { actorId: 'remote-dup' } },
    // Intentionally simulate Foundry v14 upsert behavior (does NOT erase omitted embedded effects)
    async updateEmbeddedDocuments(_docName, updates) {
      for (const u of updates) {
        const target = dupActor.items.find((i) => i.id === u._id);
        if (target && Array.isArray(u.effects)) {
          throw new Error('Must NOT pass effects inside Item update when embedded CRUD exists!');
        }
      }
      return [];
    },
  };

  const dupBridge = new WorldRulesBridge({
    client: { isAuthenticated: false },
    actors: () => [dupActor],
    isGM: () => true,
  });

  const dupRepair = await dupBridge.repairImportedPowers();
  assert.equal(dupRepair.effectsUpdated, 1);
  // Expect 1 manual effect + exactly 4 unique SWADEtools modifier effects = 5 (down from 27!)
  assert.equal(protItem.effects.length, 5);
  assert.equal(protItem.effects.some((e) => e._id === 'manual-ef-1'), true);
  assert.equal(protItem.effects.some((e) => e._id === 'keep-1'), true);
  assert.equal(protItem.effects.some((e) => e._id === 'dup-keep-extra'), false);
  assert.equal(protItem.effects.filter((e) => e.type === 'modifier').length, 4);

  // Also test reconcileActorEmbeddedItems deletes duplicate embedded effects via item CRUD without Item.update({ effects })
  protItem.effects.push({
    _id: 'extra-sync-dup',
    name: 'Brilho / Mortalha',
    type: 'modifier',
    flags: { [MODULE_ID]: { isUniversal: true, category: 'general' } },
  });
  await reconcileActorEmbeddedItems(dupActor, [
    {
      _id: 'p-prot-dup',
      name: 'Proteção',
      type: 'power',
      img: 'icons/magic/defensive/barrier-shield-dome-blue-purple.webp',
      system: { modifiers: protMods },
      effects: protItem.effects.filter((e) => e.type === 'modifier' && e._id !== 'extra-sync-dup'),
      flags: { [MODULE_ID]: { baseName: 'Proteção' } },
    },
  ]);
  assert.equal(protItem.effects.some((e) => e._id === 'extra-sync-dup'), false);
  assert.equal(protItem.effects.filter((e) => e.type === 'modifier').length, 4);
  assert.equal(protItem.effects.some((e) => e._id === 'manual-ef-1'), true);
});

test('Machete Mata Regression: For+d6 formula, 2x Machetes MIXED/Lutar, mainHand/offHand round-trip & anti-wipe sync guards', async () => {
  assert.equal(normalizeFormula('For+d6', { validateFoundry: true }), '@str+d6');
  assert.equal(normalizeFormula('3d6–2', { validateFoundry: true }), '3d6-2');
  assert.equal(normalizeFormula('2d8 (Etéreos)', { validateFoundry: true }), '2d8');
  assert.equal(normalizeFormula('Dinamite', { validateFoundry: true }), '');
  assert.equal(normalizeFormula('Especial (MPE)', { validateFoundry: true }), '');

  const rawMacheteMain = {
    id: 'machete_deadlands_01',
    name: 'Machete',
    type: 'Arma',
    subCategory: 'Corpo a Corpo',
    damage: 'For+d6',
    range: '3/6/12',
    shots: 1,
    weight: 1,
    status: 'mainHand',
    instanceId: 'inst-m1',
  };
  const rawMacheteOff = { ...rawMacheteMain, status: 'offHand', instanceId: 'inst-m2' };
  const rawMacheteActor = {
    id: 'l9l1g24dk6s',
    name: 'Machete Mata',
    type: 'npc',
    wildcard: true,
    attributes: { Agilidade: 8, Astúcia: 6, Espírito: 6, Força: 8, Vigor: 8 },
    skills: [{ name: 'Lutar', die: 8 }, { name: 'Atletismo', die: 6 }],
    equipment: [rawMacheteMain, rawMacheteOff],
  };

  const foundryMachete = convertToSwadeActor(rawMacheteActor, { syncEnabled: true });
  const weapons = foundryMachete.items.filter((i) => i.type === 'weapon');
  assert.equal(weapons.length, 2);
  assert.equal(weapons[0].system.damage, '@str+d6');
  assert.equal(weapons[0].system.rangeType, WEAPON_RANGE_TYPE.MIXED);
  assert.equal(weapons[0].system.actions.trait, 'Lutar');
  assert.equal(weapons[0].system.shots, 0);
  assert.equal(weapons[0].system.currentShots, 0);
  assert.equal(weapons[0].system.reloadType, 'none');
  assert.equal(weapons[0].flags.autoanimations.menu, 'melee');
  assert.equal(weapons[0].flags.autoanimations.primary.video.customPath, 'jb2a.falchion.melee.01.white.0');
  assert.equal(weapons[0].flags.autoanimations.primary.sound.file, 'assets/fx/sounds/lamina_pesada_001.ogg');
  assert.equal(weapons[0].flags.autoanimations.meleeSwitch.options.switchType, 'on');
  assert.equal(weapons[0].flags.autoanimations.meleeSwitch.options.detect, 'automatic');
  assert.equal(weapons[0].flags.autoanimations.meleeSwitch.options.isReturning, false);
  assert.equal(weapons[0].flags.autoanimations.meleeSwitch.video.customPath, 'jb2a.dagger.throw.01.white.15ft');
  assert.equal(weapons[0].flags.autoanimations.meleeSwitch.sound.file, 'assets/fx/sounds/adaga_1.ogg');
  assert.equal(weapons[0].system.equipStatus, EQUIP_STATE.MAIN_HAND);
  assert.equal(weapons[1].system.equipStatus, EQUIP_STATE.OFF_HAND);

  const reversePayload = convertFoundryActorToSwadeTools(
    { id: 'fvtt-mm', name: 'Machete Mata', type: 'npc', system: foundryMachete.system, items: foundryMachete.items, flags: foundryMachete.flags },
    rawMacheteActor
  );
  assert.equal(reversePayload.equipment[0].status, 'mainHand');
  assert.equal(reversePayload.equipment[1].status, 'offHand');

  // reconcileActorEmbeddedItems creates BEFORE deletes & aborts delete when creates fail partially
  const partialActor = makeMockActor('a-partial', 'Partial Guard', [
    { id: 'old-w1', name: 'Faca Antiga', type: 'weapon', system: {}, effects: [], flags: {} },
  ]);
  partialActor.createEmbeddedDocuments = async (_type, docs) => {
    // Simulate Foundry skipping invalid item[0]
    const created = docs.slice(1).map((d) => ({ ...d, id: d._id }));
    partialActor.items.push(...created);
    return created;
  };
  const recRes = await reconcileActorEmbeddedItems(partialActor, [
    { _id: 'w-fail', name: 'Arma Inválida', type: 'weapon', system: {}, effects: [] },
    { _id: 'w-ok', name: 'Machete', type: 'weapon', system: {}, effects: [] },
  ]);
  assert.equal(recRes.incomplete, true);
  assert.equal(partialActor.items.some((i) => i.id === 'old-w1'), true);
  assert.equal(partialActor.items.some((i) => i.id === 'w-ok'), true);

  // Sync guards: import guard blocks push, seed hashes Foundry docs accurately, anti-wipe blocks unexpected 0-weapon overwrite
  let pushedCount = 0;
  let lastRemotePayload = null;
  const mockActorDoc = {
    id: 'fvtt-m1',
    name: 'Machete Mata',
    type: 'npc',
    system: foundryMachete.system,
    items: foundryMachete.items,
    flags: { [MODULE_ID]: { actorId: 'l9l1g24dk6s', syncEnabled: true } },
    async update() {
      return this;
    },
  };
  const sync = new SwadeToolsRealtimeSync({
    client: {
      isAuthenticated: true,
      baseUrl: SERVER_PRESETS.prod,
      getActor: async () => rawMacheteActor,
      updateActor: async (_id, data) => {
        pushedCount += 1;
        lastRemotePayload = data;
        return { ...rawMacheteActor, ...data, updatedAt: new Date().toISOString() };
      },
    },
    getActors: () => [mockActorDoc],
    isEnabled: () => true,
    isGM: () => true,
  });

  sync.beginImportGuard('l9l1g24dk6s');
  assert.equal(sync.scheduleLocalPush(mockActorDoc), false);
  sync.endImportGuard('l9l1g24dk6s', 3000);
  assert.equal(sync.scheduleLocalPush(mockActorDoc), false);
  sync.endImportGuard('l9l1g24dk6s', 0);

  sync.seedActorSyncState(rawMacheteActor, mockActorDoc);
  const noChange = await sync.pushActorToRemote(mockActorDoc, { force: true });
  assert.equal(noChange.reason, 'no-semantic-change');
  assert.equal(pushedCount, 0);

  // Simulate bug dropping all weapons from actor without user deleteItem hook -> anti-wipe MUST block push
  const emptyWeaponsActor = {
    ...mockActorDoc,
    items: mockActorDoc.items.filter((i) => i.type !== 'weapon'),
  };
  const wipeBlocked = await sync.pushActorToRemote(emptyWeaponsActor, { force: false });
  assert.equal(wipeBlocked.pushed, false);
  assert.equal(wipeBlocked.reason, 'destructive-wipe-blocked');
  assert.equal(pushedCount, 0);

  // Genuine user deleteItem IS allowed
  sync.markLocalItemDeleted(emptyWeaponsActor, weapons[0], {});
  const manualAllowed = await sync.pushActorToRemote(emptyWeaponsActor, { force: false });
  assert.equal(manualAllowed.pushed, true);
  assert.equal(pushedCount, 1);
  assert.equal(lastRemotePayload.equipment.length, 0);
});

test('Weapon ammo & FX audit: Machete/Soqueira/Flamethrower/Powers resolve cleanly and WorldRulesBridge auto-repairs legacy world items', async () => {
  // 1. Machete even with stale range_bullet fxHint & shots:1 converts as melee falchion + thrown switch + 0 shots
  const machete = convertToSwadeItem({
    id: 'machete_deadlands_01',
    name: 'Machete',
    type: 'Arma',
    subCategory: 'Corpo a Corpo',
    damage: 'For+d6',
    range: '3/6/12',
    shots: 1,
    fxHint: { presetKey: 'range_bullet', soundFile: 'assets/fx/Weapon Sounds/GunShotSnglShotEx PE1097508.mp3' },
  });
  assert.equal(machete.system.shots, 0);
  assert.equal(machete.system.currentShots, 0);
  assert.equal(machete.system.reloadType, 'none');
  assert.equal(machete.flags.autoanimations.menu, 'melee');
  assert.equal(machete.flags.autoanimations.primary.video.animation, 'falchion');
  assert.equal(machete.flags.autoanimations.primary.video.customPath, 'jb2a.falchion.melee.01.white.0');
  assert.equal(machete.flags.autoanimations.primary.sound.file, 'assets/fx/sounds/lamina_pesada_001.ogg');
  assert.equal(machete.flags.autoanimations.meleeSwitch.options.switchType, 'on');
  assert.equal(machete.flags.autoanimations.meleeSwitch.options.detect, 'automatic');
  assert.equal(machete.flags.autoanimations.meleeSwitch.options.isReturning, false);
  assert.equal('switchType' in machete.flags.autoanimations.meleeSwitch, false);
  assert.equal('returning' in machete.flags.autoanimations.meleeSwitch.options, false);
  assert.equal(machete.flags.autoanimations.meleeSwitch.video.customPath, 'jb2a.dagger.throw.01.white.15ft');
  assert.equal(machete.flags.autoanimations.meleeSwitch.sound.file, 'assets/fx/sounds/adaga_1.ogg');

  // 2. Soqueiras de Aço Fantasma -> physical unarmed strike, no arrow/sword, meleeSwitch disabled
  const soqueira = convertToSwadeItem({
    id: 'FsUd8cNylvNCns7P',
    name: 'Soqueiras de Aço Fantasma',
    type: 'Arma',
    subCategory: 'Corpo a Corpo',
    damage: '@for+d4+1',
    range: '',
    shots: 0,
  });
  assert.equal(soqueira.flags.autoanimations.menu, 'melee');
  assert.equal(soqueira.flags.autoanimations.primary.video.animation, 'unarmedstrike');
  assert.equal(soqueira.flags.autoanimations.primary.video.customPath, 'jb2a.unarmed_strike.physical.01.orange');
  assert.equal(soqueira.flags.autoanimations.primary.sound.file, 'assets/fx/sounds/ataque_desarmado_006.ogg');
  assert.equal(soqueira.flags.autoanimations.meleeSwitch.options.switchType, 'off');
  assert.equal(soqueira.flags.autoanimations.meleeSwitch.options.detect, 'automatic');
  assert.equal(soqueira.flags.autoanimations.meleeSwitch.options.isReturning, false);
  assert.equal('switchType' in soqueira.flags.autoanimations.meleeSwitch, false);

  // 3. Lança Chamas Pesado -> fire cone even with stale melee_spear hint
  const flamethrower = convertToSwadeItem({
    id: 'E5Ri57Hs5Y9QK7MM',
    name: 'Lança Chamas Pesado',
    type: 'Arma',
    subCategory: 'À Distância',
    range: 'Cone ou MME',
    shots: 0,
    fxHint: { presetKey: 'melee_spear', soundFile: 'assets/fx/Weapon Sounds/Spear Stab.wav' },
  });
  assert.equal(flamethrower.flags.autoanimations.menu, 'templatefx');
  assert.equal(flamethrower.flags.autoanimations.primary.video.menuType, 'cone');
  assert.equal(flamethrower.flags.autoanimations.primary.video.customPath, 'jb2a.burning_hands.01.orange');
  assert.equal(flamethrower.flags.autoanimations.primary.sound.file, 'assets/fx/Weapon Sounds/Breathe_Fire.mp3.mp3');

  // 4. Powers prioritize power name over sample trapping keywords
  assert.equal(resolveFxPresetSpec({ name: 'Som/Silêncio', trapping: 'uma explosão ensurdecedora' }, 'power').presetKey, 'spell_telekinesis');
  assert.equal(resolveFxPresetSpec({ name: 'Elo Mental', trapping: 'chamas de pensamento' }, 'power').presetKey, 'spell_detect');
  assert.equal(resolveFxPresetSpec({ name: 'Maldição', trapping: 'toque curativo invertido' }, 'power').presetKey, 'spell_curse');
  assert.equal(resolveFxPresetSpec({ name: 'Ferir', trapping: 'farpas brilhantes' }, 'power').presetKey, 'spell_aura_bless');
  assert.equal(resolveFxPresetSpec({ name: 'Raio', trapping: 'gelo cortante', damage: '2d6' }, 'power').presetKey, 'spell_bolt_ice');

  // 5. WorldRulesBridge.repairManagedAutoAnimationsFlags repairs both Machete & Soqueiras on actors and respects user-custom AA
  const updateCalls = [];
  const legacyMachete = {
    id: 'item-m1',
    name: 'Machete',
    type: 'weapon',
    system: { category: 'Corpo a Corpo', range: '3/6/12', shots: 1, currentShots: 0, reloadType: 'self', ammo: '' },
    flags: {
      [MODULE_ID]: { swadetoolsItemId: 'machete_deadlands_01', managedFlags: { autoanimations: true } },
      autoanimations: {
        version: 5,
        isEnabled: true,
        isCustomized: true,
        menu: 'range',
        primary: { video: { animation: 'arrow', customPath: 'jb2a.bullet.01.orange.05ft' }, sound: { file: 'assets/fx/Weapon Sounds/GunShotSnglShotEx PE1097508.mp3' } },
      },
    },
  };
  const legacySoqueira = {
    id: 'item-s1',
    name: 'Soqueiras de Aço Fantasma',
    type: 'weapon',
    system: { category: 'Corpo a Corpo', range: '', shots: 0, currentShots: 0, reloadType: 'none', ammo: '' },
    flags: {
      [MODULE_ID]: { swadetoolsItemId: 'FsUd8cNylvNCns7P', managedFlags: { autoanimations: true } },
      autoanimations: {
        version: 5,
        isEnabled: true,
        isCustomized: true,
        menu: 'melee',
        primary: { video: { animation: 'sword', customPath: 'jb2a.unarmed_strike.magical.01.blue' }, sound: { file: 'assets/fx/sounds/ataque_desarmado_006.ogg' } },
        meleeSwitch: { switchType: 'on', video: { animation: 'dagger' } },
      },
    },
  };
  const customAAWeapon = {
    id: 'item-c1',
    name: 'Machete Customizado',
    type: 'weapon',
    system: { category: 'Corpo a Corpo', range: '', shots: 0, currentShots: 0, reloadType: 'none', ammo: '' },
    flags: {
      [MODULE_ID]: { swadetoolsItemId: 'custom-m1' },
      autoanimations: {
        version: 5,
        isEnabled: true,
        isCustomized: true,
        menu: 'melee',
        primary: { video: { customPath: 'jb2a.sword.melee.fire.orange' }, sound: { file: 'custom.ogg' } },
      },
    },
  };
  const mockActor = {
    id: 'actor-mm',
    items: [legacyMachete, legacySoqueira, customAAWeapon],
    async updateEmbeddedDocuments(_type, patches) {
      updateCalls.push(...patches);
      return patches;
    },
  };

  const bridge = new WorldRulesBridge({
    getSetting: () => true,
    isGM: () => true,
    actors: () => [mockActor],
  });
  const res = await bridge.repairManagedAutoAnimationsFlags();
  assert.equal(res.itemsUpdated, 2);
  assert.equal(updateCalls.length, 2);

  const machetePatch = updateCalls.find((p) => p._id === 'item-m1');
  assert.equal(machetePatch['system.shots'], 0);
  assert.equal(machetePatch['system.currentShots'], 0);
  assert.equal(machetePatch['system.reloadType'], 'none');
  assert.equal(machetePatch['flags.autoanimations'].menu, 'melee');
  assert.equal(machetePatch['flags.autoanimations'].primary.video.customPath, 'jb2a.falchion.melee.01.white.0');

  const soqueiraPatch = updateCalls.find((p) => p._id === 'item-s1');
  assert.equal(soqueiraPatch['flags.autoanimations'].primary.video.customPath, 'jb2a.unarmed_strike.physical.01.orange');
  assert.equal(soqueiraPatch['flags.autoanimations'].meleeSwitch.options.switchType, 'off');
  assert.equal(soqueiraPatch['flags.autoanimations'].meleeSwitch.options.detect, 'automatic');
  assert.equal('switchType' in soqueiraPatch['flags.autoanimations'].meleeSwitch, false);

  assert.equal(updateCalls.some((p) => p._id === 'item-c1'), false);
});

test('mergeNonDestructiveItemFlags and repairManagedAutoAnimationsFlags preserve manual AA edits after ownership handoff', async () => {
  const existingFlags = {
    [MODULE_ID]: { swadetoolsItemId: 'machete_deadlands_01', managedFlags: { autoanimations: false } },
    autoanimations: {
      version: 5,
      isEnabled: true,
      isCustomized: true,
      menu: 'melee',
      primary: { video: { enableCustom: false, animation: 'greatsword', customPath: '' } },
    },
  };
  const incomingFlags = {
    [MODULE_ID]: { swadetoolsItemId: 'machete_deadlands_01', managedFlags: { autoanimations: true } },
    autoanimations: buildAutoAnimationsFlag({ name: 'Machete', system: { category: 'Corpo a Corpo' } }, 'weapon'),
  };

  const merged = mergeNonDestructiveItemFlags(existingFlags, incomingFlags);
  assert.equal(merged[MODULE_ID].managedFlags.autoanimations, false);
  assert.equal(merged.autoanimations.primary.video.animation, 'greatsword');
  assert.equal(merged.autoanimations.primary.video.enableCustom, false);

  const optedOutUncustomized = {
    id: 'item-optout',
    name: 'Machete Editado',
    type: 'weapon',
    system: { category: 'Corpo a Corpo', range: '3/6/12', shots: 0, currentShots: 0, reloadType: 'none', ammo: '' },
    flags: {
      [MODULE_ID]: { swadetoolsItemId: 'machete_deadlands_01', managedFlags: { autoanimations: false } },
      autoanimations: {
        version: 5,
        isEnabled: true,
        isCustomized: false,
        menu: 'melee',
        primary: { video: { enableCustom: false, animation: 'dagger' } },
      },
    },
  };
  const updateCalls = [];
  const bridge = new WorldRulesBridge({
    getSetting: () => true,
    isGM: () => true,
    actors: () => [
      {
        id: 'actor-optout',
        items: [optedOutUncustomized],
        async updateEmbeddedDocuments(_type, patches) {
          updateCalls.push(...patches);
          return patches;
        },
      },
    ],
  });
  const res = await bridge.repairManagedAutoAnimationsFlags();
  assert.equal(res.itemsUpdated, 0);
  assert.equal(updateCalls.length, 0);
});

test('handleAdditionalSwadeActionAnimation triggers AA on Rajada (rofMax) for Pistola Gatling (.36) and skips standard formula/damage hooks', async () => {
  const gatling = convertToSwadeItem({
    id: 'FPNW0eLY1rTYw0M5',
    name: 'Pistola Gatling (.36)',
    type: 'Arma',
    damage: '2d6',
    range: '12/24/48',
    rof: '3',
    shots: 30,
    category: 'Armas',
    subCategory: 'Armas Pessoais Gatling',
    ammo: 'Tambor de Munição Pistola Gatling',
    fxHint: { presetKey: 'range_bullet', soundFile: 'assets/fx/Weapon Sounds/GunShotSnglShotEx PE1097508.mp3' },
  });
  assert.equal(gatling.system.actions.additional.rofMax.dice, 3);
  assert.equal(gatling.flags.autoanimations.menu, 'range');
  assert.equal(gatling.flags.autoanimations.primary.options.repeat, 3);

  const sourceToken = { id: 'tok-src', document: { actorId: 'act-1' }, center: { x: 100, y: 100 } };
  const targetToken = { id: 'tok-tgt', center: { x: 400, y: 100 } };
  const calls = [];
  const deps = {
    playtrigger: 'onAttack',
    game: { user: { id: 'gm-1', targets: new Set([sourceToken, targetToken]) } },
    AutomatedAnimations: {
      async playAnimation(token, item, options) {
        calls.push({ token, item, options });
      },
    },
  };

  // Standard formula / damage must be ignored so aa-swade.js handles them without duplicates
  assert.equal(await handleAdditionalSwadeActionAnimation(sourceToken, gatling, 'formula', {}, 'gm-1', deps), false);
  assert.equal(await handleAdditionalSwadeActionAnimation(sourceToken, gatling, 'damage', {}, 'gm-1', deps), false);
  assert.equal(calls.length, 0);

  // Different userId must not trigger twice
  assert.equal(await handleAdditionalSwadeActionAnimation(sourceToken, gatling, 'rofMax', {}, 'other-user', deps), false);
  assert.equal(calls.length, 0);

  // Additional action rofMax (Rajada CdT 3) triggers AA with overrideRepeat=3 and filters self-target on range
  const ok = await handleAdditionalSwadeActionAnimation(sourceToken, gatling, 'rofMax', { total: 7 }, 'gm-1', deps);
  assert.equal(ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].token, sourceToken);
  assert.equal(calls[0].item, gatling);
  assert.equal(calls[0].options.overrideRepeat, 3);
  assert.deepEqual(calls[0].options.targets, [targetToken]);

  // Respects playtrigger=onDamage for trait actions when item has damage
  assert.equal(
    await handleAdditionalSwadeActionAnimation(sourceToken, gatling, 'rofMax', { total: 7 }, 'gm-1', {
      ...deps,
      playtrigger: 'onDamage',
    }),
    false
  );
  assert.equal(calls.length, 1);
});

test('SWADEtools Compendiums & Decks Compatibility: converts all 270+ catalog files, layered deck backs/orders, and Mergulhadores de Fendas', async () => {
  // 1. Validate every entry in E:/xampp/htdocs/SWADEtools/data (272+ files)
  const swDataDir = 'E:\\xampp\\htdocs\\SWADEtools\\data';
  assert.equal(fs.existsSync(path.join(swDataDir, 'sources.json')), true);
  const sourcesJson = JSON.parse(fs.readFileSync(path.join(swDataDir, 'sources.json'), 'utf8'));
  for (const s of sourcesJson) {
    assert.ok(DEFAULT_SOURCE_NAMES[s.code], `DEFAULT_SOURCE_NAMES missing source code: ${s.code}`);
  }
  assert.equal(SKILL_DEFAULT_ATTR_PTBR.canalizar, 'smarts');
  assert.equal(SKILL_DEFAULT_ATTR_PTBR.imbuir, 'smarts');
  assert.equal(CARD_SUIT_NUMBER['♠'], 4);

  const prefixes = [
    ['equipment-', 'equipment'],
    ['powers-', 'powers'],
    ['edges-', 'edges'],
    ['hindrances-', 'hindrances'],
    ['skills-', 'skills'],
    ['races-', 'races'],
    ['abilities-', 'abilities'],
    ['bestiary-', 'bestiary'],
    ['vehicles-', 'vehicles'],
    ['tables-', 'tables'],
    ['rules-', 'rules'],
    ['decks-', 'decks'],
  ];
  let convertedCount = 0;
  for (const file of fs.readdirSync(swDataDir).filter((f) => f.endsWith('.json'))) {
    const match = prefixes.find(([p]) => file.startsWith(p));
    if (!match) continue;
    const [, ctype] = match;
    const setting = file.slice(match[0].length, -5);
    const parsed = JSON.parse(fs.readFileSync(path.join(swDataDir, file), 'utf8'));
    const list = Array.isArray(parsed) ? parsed : parsed.items || parsed.decks || parsed.entries || [];
    for (const entry of list) {
      const raw = { ...entry, source: entry?.source || setting };
      if (['equipment', 'powers', 'edges', 'hindrances', 'skills', 'races', 'abilities'].includes(ctype)) {
        const doc = convertToSwadeItem(raw, ctype);
        assert.ok(doc?.name && doc?.type, `${file}: invalid converted item`);
      } else if (ctype === 'bestiary' || ctype === 'vehicles') {
        const doc = convertToSwadeActor(ctype === 'vehicles' ? { ...raw, isVehicle: true, type: 'vehicle' } : { ...raw, isNpc: true });
        assert.ok(doc?.name && doc?.type, `${file}: invalid converted actor`);
      } else if (ctype === 'tables') {
        const doc = convertToRollTable(raw);
        assert.ok(Array.isArray(doc?.results), `${file}: invalid converted table`);
      } else if (ctype === 'rules') {
        const doc = convertToJournalEntry(raw);
        assert.ok(Array.isArray(doc?.pages), `${file}: invalid converted journal`);
      } else if (ctype === 'decks') {
        const doc = convertToCardsDeck(raw);
        assert.ok(Array.isArray(doc?.cards), `${file}: invalid converted deck`);
      }
      convertedCount += 1;
    }
  }
  assert.ok(convertedCount > 6500, `Expected >6500 catalog records, got ${convertedCount}`);

  // 2. Deck cover vs backImg, deckType, card order, face values & Joker suit bounds
  const customDeck = convertToCardsDeck({
    id: 'mergulhadores-de-fendas-action',
    name: 'Baralho de Ação de Mergulhadores de Fendas',
    deckType: 'action',
    img: 'assets/compendiums/decks/mergulhadores-de-fendas/mergulhadores-de-fendas-action/cover.webp',
    backImg: 'assets/compendiums/decks/mergulhadores-de-fendas/mergulhadores-de-fendas-action/back.webp',
    cards: [
      { id: 'c1', name: 'Dama de Copas', suit: '♥', value: 'Q', order: 12, img: 'assets/c/q.webp' },
      { id: 'c2', name: 'Coringa Vermelho', suit: 'joker', value: 15, order: 54, isJoker: true, img: 'assets/c/joker.webp' },
    ],
  }, { baseUrl: 'https://apiswadetools.rpgnautas.com.br' });
  assert.equal(customDeck.img, 'https://apiswadetools.rpgnautas.com.br/assets/compendiums/decks/mergulhadores-de-fendas/mergulhadores-de-fendas-action/cover.webp');
  assert.equal(customDeck.cards[0].type, 'poker');
  assert.equal(customDeck.cards[0].value, 12);
  assert.equal(customDeck.cards[0].sort, 12);
  assert.equal(customDeck.cards[0].system.suit, 3);
  assert.equal(customDeck.cards[0].back.img, 'https://apiswadetools.rpgnautas.com.br/assets/compendiums/decks/mergulhadores-de-fendas/mergulhadores-de-fendas-action/back.webp');
  assert.equal(customDeck.cards[1].system.isJoker, true);
  assert.equal(customDeck.cards[1].system.suit, 4);

  // 3. Mergulhadores de Fendas actor binds Canalizar to powers & preserves riftDiverSystem rule
  const diverActor = convertToSwadeActor({
    id: 'mdf-char-1',
    name: 'Kaio Fenda',
    setting: 'mergulhadores-de-fendas',
    skills: [
      { name: 'Canalizar', die: 'd8', attribute: 'smarts' },
      { name: 'Lutar', die: 'd6', attribute: 'agility' },
    ],
    edges: [{ name: 'Antecedente Arcano (Desperto Manifestador)', category: 'Antecedente', arcaneBackground: true }],
    powers: [{ name: 'Aceleração de Fluxo', pp: 2, range: 'Pessoal', duration: '5 rodadas' }],
  });
  const flowPower = diverActor.items.find((i) => i.type === 'power');
  assert.equal(flowPower?.system?.actions?.trait, 'Canalizar');

  // 4. WorldRulesBridge Action Deck (canonical + campaign available) & Adventure Decks (aventura-*) & repairImportedPowers
  const createdDecks = [];
  const savedSettings = new Map([
    ['swadetools.linkedCampaignId', 'camp-mdf'],
    ['swadetools.worldCampaignRules', {}],
    ['swade.actionDeck', ''],
    ['swade.actionDeckDiscardPile', ''],
  ]);
  const bridgeSettings = {
    settings: savedSettings,
    get: (ns, k) => savedSettings.get(`${ns}.${k}`),
    set: async (ns, k, v) => { savedSettings.set(`${ns}.${k}`, v); },
  };
  const fetchedDecks = [];
  const fetchedCatalogSources = [];
  const mockClient = {
    isAuthenticated: true,
    baseUrl: 'https://apiswadetools.rpgnautas.com.br',
    getCurrentUsername: () => 'gm',
    async getCampaignAvailableDecks(cid) {
      return cid === 'camp-mdf'
        ? [{ id: 'deck-mundo-1', selectorValue: 'deck-mundo-1', deckType: 'action', name: 'Baralho da Guilda', setting: 'mergulhadores-de-fendas', img: 'assets/c.webp', backImg: 'assets/b.webp', cards: [] }]
        : [];
    },
    async getCompendium(type, setting) {
      fetchedDecks.push(`${type}:${setting}`);
      if (type === 'decks' && setting === 'aventura-swade') return [{ id: 'adv_swade_deck', name: 'Baralho de Aventura SWADE', deckType: 'adventure', cards: [] }];
      if (type === 'decks' && setting === 'aventura-expansao-br') return [{ id: 'adv_expbr_deck', name: 'Baralho de Aventura Expansão BR', deckType: 'adventure', cards: [] }];
      if (type === 'decks' && setting === 'aventura-deadlands') return [{ id: 'adv_dl_deck', name: 'Baralho de Aventura Deadlands', deckType: 'adventure', cards: [] }];
      if (type === 'decks' && setting === 'mergulhadores-de-fendas') return [{ id: 'mergulhadores-de-fendas-action', name: 'Baralho de Ação de Mergulhadores de Fendas', deckType: 'action', cards: [] }];
      return [];
    },
    async getCatalogsForSources(sources, types) {
      fetchedCatalogSources.push({ sources, types });
      return { byType: { powers: [{ id: 'pwr-1', name: 'Raio', modifiers: [{ name: 'Dano', cost: '+2 PP' }] }] }, homebrew: [] };
    },
  };
  const cardsList = [];
  const bridge = new WorldRulesBridge({
    client: mockClient,
    settings: bridgeSettings,
    isGM: () => true,
    cards: () => cardsList,
    actors: () => [{ id: 'act-p', pack: null, isToken: false, items: [{ id: 'p1', type: 'power', name: 'Raio', img: 'icons/magic/lightning/bolt-blue.webp', flags: { [MODULE_ID]: { source: 'deadlands', swadetoolsItemId: 'pwr-1' } }, system: { modifiers: [] }, effects: [] }] }],
    createCardsDoc: async (doc) => {
      const created = { ...doc, id: `deck-${createdDecks.length + 1}` };
      createdDecks.push(created);
      cardsList.push(created);
      return created;
    },
  });

  await bridge.applyCampaignConfigToFoundry({
    id: 'camp-mdf',
    gmUsername: 'gm',
    rulesConfig: {
      settingRules: { riftDiverSystem: true },
      actionDeck: 'decks:mergulhadores-de-fendas:mergulhadores-de-fendas-action',
      adventureCards: true,
      adventureDecks: ['base', 'exp_br', 'deadlands'],
    },
  });
  assert.equal(bridge.getWorldRulesState().campaignRules.riftDiverSystem, true);
  assert.ok(fetchedDecks.includes('decks:mergulhadores-de-fendas'));
  assert.ok(fetchedDecks.includes('decks:aventura-swade'));
  assert.ok(fetchedDecks.includes('decks:aventura-expansao-br'));
  assert.ok(fetchedDecks.includes('decks:aventura-deadlands'));
  assert.equal(createdDecks.some((d) => d.name === 'Baralho de Ação de Mergulhadores de Fendas'), true);
  assert.equal(createdDecks.some((d) => d.name === 'Baralho de Aventura Expansão BR'), true);

  // Campaign custom action deck fallback via getCampaignAvailableDecks
  const campDeckRes = await bridge.syncActionDeckToFoundry('deck-mundo-1', 'camp-mdf');
  assert.equal(campDeckRes?.deckName, 'Baralho da Guilda');

  // repairImportedPowers uses getCatalogsForSources with item source instead of undefined setting
  await bridge.repairImportedPowers({ client: mockClient });
  assert.equal(fetchedCatalogSources.length, 1);
  assert.equal(fetchedCatalogSources[0].sources.includes('deadlands'), true);

  // 5. SwadeToolsApiClient.getSources skips solo-adventure files while preserving real sources
  const apiClient = new SwadeToolsApiClient({
    baseUrl: 'https://apiswadetools.rpgnautas.com.br',
    token: 'tok',
    fetchImpl: async (u) => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () =>
        String(u).includes('/compendiums/settings')
          ? ['swade', 'mergulhadores-de-fendas', 'aventura-swade', 'adventures', 'adventures-wiseguys', 'adventure-crystal-heart']
          : [{ code: 'swade', name: 'SWADE Regras Básicas' }, { code: 'mergulhadores-de-fendas', name: 'Mergulhadores de Fendas' }],
    }),
  });
  const srcList = await apiClient.getSources();
  assert.equal(srcList.some((s) => s.code === 'mergulhadores-de-fendas'), true);
  assert.equal(srcList.some((s) => s.code === 'aventura-swade' && s.name === 'Cartas de Aventura SWADE'), true);
  assert.equal(srcList.some((s) => s.code.startsWith('adventure')), false);
});

test('Broken Image Repair: normalizes SWADE v6 system/swade paths, provides UI fallbacks & sanitizes 404 assets on import', async () => {
  clearBrokenImageCache();
  DocumentImporter._remoteImageReachableCache.clear();
  try {
    // 1. Legacy singular system/swade/assets/official/* and mis-named assets
    assert.equal(
      resolveImageUrl('system/swade/assets/official/wildcard.svg', 'http://localhost:3030'),
      'systems/swade/assets/ui/wildcard.svg'
    );
    assert.equal(
      resolveImageUrl('system/swade/assets/official/extrabold.svg', 'http://localhost:3030'),
      'systems/swade/assets/ui/wildcard-dark.svg'
    );
    assert.equal(
      resolveImageUrl('assets/rules/criaturas-selvagens/tokens/generico.webp', 'http://localhost:3030'),
      'systems/swade/assets/ui/wildcard.svg'
    );
    assert.equal(
      resolveImageUrl('assets/cartas-de-estado/SAVAGEWORLDS_EA_-_RPPEG-BAE01_-_BA_ESTADO_VERSO.webp', 'http://localhost:3030'),
      'http://localhost:3030/assets/cartas-de-estado/SAVAGEWORLDS_EA_-_RPPEG-BAE01_-_BA_ESTADO_VERSO.jpg'
    );

    // 2. Smart & local fallback resolution for Canhão de 25mm and Capacete de Batalha
    const cannonRaw = { id: '0JP7WKMtnqKeam4u', name: 'Canhão de 25mm', category: 'Armas', img: 'assets/compendiums/equipment/swade/0jp7wkmtnqkeam4u.webp' };
    const helmetRaw = { id: '0PM2nvxEocMWZQRL', name: 'Capacete de Batalha', category: 'Armadura', armor: 6, img: 'assets/compendiums/equipment/swade/0pm2nvxeocmwzqrl.webp' };
    assert.equal(
      resolveCategoryFallbackIcon(cannonRaw, 'equipment', { baseUrl: 'http://localhost:3030' }),
      'http://localhost:3030/assets/game-icons/ffffff/transparent/1x1/delapouite/pirate-cannon.svg'
    );
    assert.equal(resolveLocalCategoryIcon(cannonRaw, 'equipment'), 'icons/weapons/artillery/cannon-simple.webp');
    assert.equal(
      resolveCategoryFallbackIcon(helmetRaw, 'equipment', { baseUrl: 'http://localhost:3030' }),
      'http://localhost:3030/assets/game-icons/ffffff/transparent/1x1/delapouite/light-helm.svg'
    );
    assert.equal(resolveLocalCategoryIcon(helmetRaw, 'equipment'), 'icons/equipment/head/helmet-military-green.webp');

    // 3. UI DOM capture error listener swaps failed <img> twice cleanly & caches broken URL
    let capturedHandler = null;
    const mockRoot = {
      dataset: {},
      addEventListener(evt, fn, useCapture) {
        if (evt === 'error' && useCapture) capturedHandler = fn;
      },
    };
    bindImageFallbackListener(mockRoot);
    assert.equal(typeof capturedHandler, 'function');

    const attrs = { src: 'http://localhost:3030/assets/compendiums/equipment/swade/0jp7wkmtnqkeam4u.webp' };
    const fakeImg = {
      tagName: 'IMG',
      currentSrc: attrs.src,
      get src() { return attrs.src; },
      set src(v) { attrs.src = v; },
      getAttribute(k) { return k === 'src' ? attrs.src : null; },
      dataset: {
        fallbackImg: 'http://localhost:3030/assets/game-icons/ffffff/transparent/1x1/delapouite/pirate-cannon.svg',
        secondaryFallback: 'icons/weapons/artillery/cannon-simple.webp',
      },
    };
    capturedHandler({ target: fakeImg });
    assert.equal(isKnownBrokenImageUrl('http://localhost:3030/assets/compendiums/equipment/swade/0jp7wkmtnqkeam4u.webp'), true);
    assert.equal(attrs.src, 'http://localhost:3030/assets/game-icons/ffffff/transparent/1x1/delapouite/pirate-cannon.svg');
    // If primary fallback also fails, switches to secondary local Foundry icon
    fakeImg.currentSrc = attrs.src;
    capturedHandler({ target: fakeImg });
    assert.equal(attrs.src, 'icons/weapons/artillery/cannon-simple.webp');
    assert.equal(
      resolveImageUrl(cannonRaw.img, 'http://localhost:3030', 'icons/weapons/artillery/cannon-simple.webp'),
      'icons/weapons/artillery/cannon-simple.webp'
    );

    // 4. DocumentImporter.sanitizeDocumentImages replaces 404 assets and keeps 200 OK assets
    clearBrokenImageCache();
    DocumentImporter._remoteImageReachableCache.clear();
    const docData = {
      name: 'Capacete de Batalha',
      type: 'armor',
      img: 'http://localhost:3030/assets/compendiums/equipment/swade/0pm2nvxeocmwzqrl.webp',
      items: [
        { name: 'Canhão de 40mm (AE)', type: 'weapon', img: 'http://localhost:3030/assets/compendiums/equipment/swade/0pne6x44d1jaarab.webp' },
      ],
    };
    await DocumentImporter.sanitizeDocumentImages(docData, {
      raw: helmetRaw,
      category: 'equipment',
      fetchImpl: async (url) => ({
        ok: !String(url).includes('0pm2nvxeocmwzqrl.webp'),
        status: String(url).includes('0pm2nvxeocmwzqrl.webp') ? 404 : 200,
      }),
    });
    assert.equal(docData.img, 'icons/equipment/head/helmet-military-green.webp');
    assert.equal(docData.items[0].img, 'http://localhost:3030/assets/compendiums/equipment/swade/0pne6x44d1jaarab.webp');
  } finally {
    clearBrokenImageCache();
    DocumentImporter._remoteImageReachableCache.clear();
  }
});

test('Checklist E2E: Autoria (@murilo) em Mergulhadores de Fendas & Aviso de Conflito LWW no Sync', async () => {
  // 1. Author credit on Mergulhadores de Fendas items, rules journal, table, deck, bestiary and vehicle
  const mdfEquip = convertToSwadeItem(
    { id: 'faca-liga', name: 'Faca Tática de Liga', type: 'Arma', source: 'mergulhadores-de-fendas', description: '<p>Lâmina especial.</p>', author: '@murilo', authorUsername: 'murilo' },
    'equipment',
    { baseUrl: 'http://localhost:3030' }
  );
  assert.equal(mdfEquip.flags.swadetools.author, '@murilo');
  assert.equal(mdfEquip.flags.swadetools.authorUsername, 'murilo');
  assert.match(mdfEquip.system.description, /Autor:<\/strong>\s*@murilo/);
  assert.equal(stripAuthorCreditHtml(mdfEquip.system.description), '<p>Lâmina especial.</p>');

  // Reverse conversion strips the UI credit tag for custom items so round-trip stays clean
  const customMdfItem = convertToSwadeItem(
    { name: 'Relíquia da Fenda', type: 'Equipamento Geral', source: 'homebrew', description: '<p>Lâmina especial.</p>', author: '@murilo' },
    'equipment',
    { baseUrl: 'http://localhost:3030' }
  );
  assert.match(customMdfItem.system.description, /Autor:<\/strong>\s*@murilo/);
  const reversedCustom = convertFoundryActorToSwadeTools({
    id: 'pc-mdf',
    name: 'Kai',
    type: 'character',
    system: { attributes: {}, parry: 2, wounds: { value: 0 }, fatigue: { value: 0 }, bennies: { value: 3, max: 3 }, powerPoints: { general: { value: 0, max: 0 } }, details: { currency: 0, biography: { value: '' } }, advances: { value: 0, list: [] } },
    items: [{ ...customMdfItem, id: 'it-1' }],
    flags: { swadetools: { actorId: 'pc-mdf', syncEnabled: true } },
  });
  assert.equal(reversedCustom.equipment[0].description, '<p>Lâmina especial.</p>');

  const mdfJournal = convertToJournalEntry(
    { id: 'regra-mdf', name: 'MERGULHADORES DE FENDAS', source: 'mergulhadores-de-fendas', pages: [{ name: 'Intro', text: '<p>Texto base.</p>' }], author: '@murilo', authorUsername: 'murilo' },
    { baseUrl: 'http://localhost:3030' }
  );
  assert.equal(mdfJournal.flags.swadetools.author, '@murilo');
  assert.equal(mdfJournal.flags.swadetools.authorUsername, 'murilo');
  assert.match(mdfJournal.pages[0].text.content, /Autor:<\/strong>\s*@murilo/);

  const mdfTable = convertToRollTable(
    { id: 'tab-1', name: 'Como Foi o Seu Despertar?', formula: '1d6', results: [], authorUsername: 'murilo' },
    { baseUrl: 'http://localhost:3030' }
  );
  assert.equal(mdfTable.flags.swadetools.author, '@murilo');
  assert.match(mdfTable.description, /Autor:<\/strong>\s*@murilo/);

  const mdfDeck = convertToCardsDeck(
    { id: 'mdf-deck', name: 'Baralho MDF', deckType: 'action', cards: [], author: 'Lume — agente de Rodrigo' },
    { baseUrl: 'http://localhost:3030' }
  );
  assert.equal(mdfDeck.flags.swadetools.author, 'Lume — agente de Rodrigo');
  assert.match(mdfDeck.description, /Lume — agente de Rodrigo/);

  const mdfBestiary = convertToSwadeActor(
    { id: 'formiga-1', name: 'Formiga Operária Blindada', source: 'mergulhadores-de-fendas', biography: '<p>Inseto gigante.</p>', author: '@murilo', authorUsername: 'murilo' },
    'bestiary',
    { baseUrl: 'http://localhost:3030' }
  );
  assert.equal(mdfBestiary.flags.swadetools.author, '@murilo');
  assert.match(mdfBestiary.system.details.biography.value, /Autor:<\/strong>\s*@murilo/);

  const mdfVeh = convertVehicleActor(
    { id: 'veh-1', name: 'Nave Fendeira', description: '<p>Nave.</p>', authorUsername: 'murilo' },
    { baseUrl: 'http://localhost:3030' }
  );
  assert.equal(mdfVeh.flags.swadetools.authorUsername, 'murilo');
  assert.match(mdfVeh.system.description, /Autor:<\/strong>\s*@murilo/);

  const campOverview = convertCampaignOverviewToJournal(
    { id: 'c1', name: 'Campanha MDF', setting: 'mergulhadores-de-fendas', gmUsername: 'murilo' },
    {}
  );
  assert.equal(campOverview.flags.swadetools.author, '@murilo');
  assert.match(campOverview.pages[0].text.content, /@murilo/);

  const chapJournal = convertChapterToJournal(
    { id: 'ch1', name: 'Cap 1', author: '@murilo', sessions: [] },
    { id: 'c1', name: 'Campanha MDF' }
  );
  assert.equal(resolveAuthorCredit(chapJournal.flags.swadetools), '@murilo');
  assert.match(chapJournal.pages[0].text.content, /@murilo/);

  // 2. Concurrent LWW edit warning notification on simultaneous Foundry + SWADEtools edit
  const prevUi = globalThis.ui;
  const warnings = [];
  globalThis.ui = { notifications: { warn: (m) => warnings.push(m) } };
  try {
    let remoteTsMs = Date.now() + 5_000;
    const pcDoc = {
      id: 'f-pc-lww',
      name: 'Machete Mata',
      type: 'character',
      img: 'systems/swade/assets/ui/wildcard.svg',
      system: {
        attributes: {},
        wounds: { value: 0, max: 3 },
        fatigue: { value: 0, max: 2 },
        bennies: { value: 3, max: 3 },
        powerPoints: { general: { value: 0, max: 0 } },
        pace: { ground: 6, running: { die: 6, mod: 0 } },
        details: { currency: 0, biography: { value: '' }, notes: '', appearance: '', goals: '', archetype: '', species: { name: '' } },
        advances: { value: 0, list: [] },
      },
      items: [],
      flags: { swadetools: { syncEnabled: true, actorId: 'pc-lww', remoteUpdatedAt: new Date(Date.now() - 10_000).toISOString() } },
      async update(patch) {
        if (patch['system.wounds']) this.system.wounds = patch['system.wounds'];
        if (patch['flags.swadetools']) this.flags.swadetools = patch['flags.swadetools'];
      },
      async deleteEmbeddedDocuments() {},
      async updateEmbeddedDocuments() {},
      async createEmbeddedDocuments() { return []; },
    };
    const sync = new SwadeToolsRealtimeSync({
      client: {
        baseUrl: 'http://localhost:3030',
        token: 'tok',
        isAuthenticated: true,
        async verifySession() { return { username: 'gm' }; },
        async getCampaigns() { return []; },
        async getActor() {
          return {
            id: 'pc-lww',
            name: 'Machete Mata',
            type: 'character',
            wounds: 2,
            currentBennies: 1,
            updatedAt: new Date(remoteTsMs).toISOString(),
          };
        },
        async getCatalogsForSources() { return { byType: {}, homebrew: [] }; },
        async updateActor(_id, payload) { return { ...payload, id: 'pc-lww', updatedAt: new Date().toISOString() }; },
      },
      getActors: () => [pcDoc],
      isEnabled: () => true,
      isGM: () => true,
      debounceMs: 1000,
    });

    // Local edit scheduled, then remote edit arrives newer within 15s -> warns cleanly
    sync.scheduleLocalPush(pcDoc, {});
    remoteTsMs = Date.now() + 20_000;
    const res = await sync.handleRemoteActorUpdated('pc-lww');
    assert.equal(res.applied, true);
    assert.equal(warnings.some((w) => /Conflito LWW/i.test(w)), true);
    sync.disconnect();
  } finally {
    globalThis.ui = prevUi;
  }
});
