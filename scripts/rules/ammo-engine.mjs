import { MODULE_ID } from '../constants.mjs';
import { normalizeLookupKey } from '../converters/item-hydrator.mjs';

export const SWADE_ROF_SHOTS = Object.freeze({
  1: 1,
  2: 5,
  3: 10,
  4: 20,
  5: 40,
});

const AMMO_ALIAS_GROUPS = Object.freeze([
  {
    key: 'arrow_bolt',
    weaponTerms: ['flecha', 'flechas', 'virote', 'virotes', 'arco', 'besta', 'arrow', 'arrows', 'bolt', 'bolts'],
    ammoTerms: ['flechas/virotes', 'flecha', 'flechas', 'virote', 'virotes', 'virote pesado', 'arrow', 'bolt'],
  },
  {
    key: 'small_bullet',
    weaponTerms: ['pistola (pequena)', 'pistola pequena', 'calibre pequeno', '.22', '.25', '.32', 'small', 'balas pequenas'],
    ammoTerms: ['balas (pequena)', 'balas pequenas', 'bala pequena', 'munição pequena', 'municao pequena', '.22', '.32'],
  },
  {
    key: 'medium_bullet',
    weaponTerms: ['pistola (media)', 'pistola (média)', 'pistola media', 'pistola', 'revolver', 'revólver', 'calibre medio', '.38', '.45', '9mm', 'medium', 'balas medias'],
    ammoTerms: ['balas (media)', 'balas (média)', 'balas medias', 'balas médias', 'bala media', 'munição média', 'municao media', '.38', '.45', '9mm'],
  },
  {
    key: 'large_bullet',
    weaponTerms: ['pistola (grande)', 'pistola grande', 'rifle', 'fuzil', 'carabina', 'metralhadora', 'grande', '.30', '.50', 'large', 'heavy', 'balas grandes'],
    ammoTerms: ['balas (grande)', 'balas grandes', 'bala grande', 'munição pesada', 'municao pesada', 'balas de rifle', 'balas de fuzil', '.30-06', '.50'],
  },
  {
    key: 'shotgun_shell',
    weaponTerms: ['escopeta', 'cartucho', 'cartuchos', 'shotgun', 'shell', 'shells', 'calibre 12', 'calibre 20'],
    ammoTerms: ['cartuchos', 'cartucho', 'cartuchos de escopeta', 'shotgun shells', 'chumbo', 'calibre 12'],
  },
  {
    key: 'sling_stone',
    weaponTerms: ['funda', 'pedra', 'pedras', 'pedra de funda', 'bala de chumbo', 'sling'],
    ammoTerms: ['pedras', 'pedra', 'pedras de funda', 'esferas de chumbo', 'balas de funda'],
  },
  {
    key: 'black_powder',
    weaponTerms: ['pólvora', 'polvora', 'mosquete', 'trabuco', 'arcabuz', 'pistola de pederneira', 'esfera de chumbo'],
    ammoTerms: ['polvora', 'pólvora', 'polvora e chumbo', 'esferas de chumbo', 'balas de mosquete', 'carga de polvora'],
  },
  {
    key: 'energy_cell',
    weaponTerms: ['laser', 'energia', 'blaster', 'fuzil laser', 'pistola laser', 'bateria', 'célula', 'celula'],
    ammoTerms: ['celula de energia', 'célula de energia', 'bateria', 'celulas de energia', 'power pack'],
  },
  {
    key: 'darts',
    weaponTerms: ['dardo', 'dardos', 'zarabatana', 'dart'],
    ammoTerms: ['dardos', 'dardo', 'dardos de zarabatana'],
  },
]);

const AMMO_NAME_PATTERN =
  /^(balas?|flechas?|virotes?|cartuchos?|pedras?|dardos?|esferas?|baterias?|c[eé]lulas?\s+de\s+energia|p[oó]lvora|muni[cç][aã]o|arrows?|bolts?|bullets?|shells?)/i;

const GENERIC_SIZE_TOKENS = [
  { re: /\bpequen[oa]s?\b|\bsmall\b/i, tag: 'size:small' },
  { re: /\bm[eé]di[oa]s?\b|\bmedium\b/i, tag: 'size:medium' },
  { re: /\bgrandes?\b|\bpesad[oa]s?\b|\blarge\b|\bheavy\b/i, tag: 'size:large' },
];

export function isAmmoGearItem(item) {
  if (!item) return false;
  if (item.type !== 'gear' && item.type !== 'consumable') return false;
  if (item.system?.isAmmo === true || item.flags?.[MODULE_ID]?.isAmmo === true) return true;
  if (String(item.system?.category || '').toLowerCase() === 'munição' || String(item.system?.category || '').toLowerCase() === 'ammunition') {
    return true;
  }
  return AMMO_NAME_PATTERN.test(String(item.name || '').trim());
}

export function getActorItemsList(actor) {
  if (!actor?.items) return [];
  if (Array.isArray(actor.items)) return actor.items;
  if (typeof actor.items.values === 'function') return Array.from(actor.items.values());
  return Array.from(actor.items);
}

export function getActorAmmoCandidates(actor) {
  return getActorItemsList(actor).filter((it) => isAmmoGearItem(it));
}

function resolveCanonicalGroup(term) {
  const norm = normalizeLookupKey(term);
  if (!norm) return null;
  for (const grp of AMMO_ALIAS_GROUPS) {
    const allTerms = [...grp.weaponTerms, ...grp.ammoTerms].map((t) => normalizeLookupKey(t));
    if (allTerms.some((t) => t && (norm === t || norm.includes(t) || t.includes(norm)))) {
      return grp.key;
    }
  }
  return null;
}

function extractSizeTag(str) {
  const txt = String(str || '');
  for (const entry of GENERIC_SIZE_TOKENS) {
    if (entry.re.test(txt)) return entry.tag;
  }
  return null;
}

function scoreAmmoCandidate(weapon, ammoItem) {
  const wAmmo = String(weapon?.system?.ammo || '').trim();
  const wCaliber = String(weapon?.flags?.[MODULE_ID]?.caliber || '').trim();
  const targetLabel = wAmmo || wCaliber;
  if (!targetLabel) return 0;

  const targetNorm = normalizeLookupKey(targetLabel);
  const ammoNameNorm = normalizeLookupKey(ammoItem?.name || '');
  if (!ammoNameNorm) return 0;

  if (targetNorm === ammoNameNorm) return 100;
  if (ammoNameNorm.includes(targetNorm) || targetNorm.includes(ammoNameNorm)) return 75;

  const weaponGroup = resolveCanonicalGroup(targetLabel) || resolveCanonicalGroup(weapon?.name || '');
  const ammoGroup = resolveCanonicalGroup(ammoItem?.name || '');
  if (weaponGroup && ammoGroup && weaponGroup === ammoGroup) {
    return 85;
  }

  const wSize = extractSizeTag(targetLabel);
  const aSize = extractSizeTag(ammoItem?.name || '');
  if (wSize && aSize && wSize === aSize && /bala|ammo|muni|cartucho|virote|flecha/i.test(ammoItem?.name || '')) {
    return 65;
  }

  const stop = new Set(['de', 'da', 'do', 'para', 'com', 'e', 'ou', 'em']);
  const wTokens = targetNorm.split(' ').filter((t) => t.length > 2 && !stop.has(t));
  const aTokens = new Set(ammoNameNorm.split(' ').filter((t) => t.length > 2 && !stop.has(t)));
  let hits = 0;
  for (const tok of wTokens) {
    if (aTokens.has(tok)) hits += 1;
  }
  return hits > 0 ? hits * 25 : 0;
}

export function findLinkedAmmoItem(actorOrItems, weapon) {
  if (!weapon) return null;
  const items = Array.isArray(actorOrItems) ? actorOrItems : getActorItemsList(actorOrItems);
  const flags = weapon.flags?.[MODULE_ID] || {};

  if (flags.linkedAmmoId) {
    const byId = items.find((it) => String(it.id || it._id) === String(flags.linkedAmmoId));
    if (byId) return byId;
  }

  const ammoName = String(weapon.system?.ammo || '').trim();
  if (ammoName) {
    const normAmmo = normalizeLookupKey(ammoName);
    const exact = items.find(
      (it) => it !== weapon && (it.type === 'gear' || it.type === 'consumable') && normalizeLookupKey(it.name) === normAmmo
    );
    if (exact) return exact;
  }

  const candidates = items.filter((it) => it !== weapon && isAmmoGearItem(it));
  let best = null;
  let bestScore = 0;
  for (const cand of candidates) {
    const score = scoreAmmoCandidate(weapon, cand);
    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  return bestScore >= 60 ? best : null;
}

export function resolveActorWeaponAmmoLinks(items = []) {
  for (const item of items) {
    if (!item || item.type !== 'weapon') continue;
    const isRanged = Number(item.system?.shots || 0) > 0 || Boolean(item.system?.ammo);
    if (!isRanged || item.system?.reloadType === 'pp') continue;
    const matched = findLinkedAmmoItem(items, item);
    if (!matched) continue;
    item.flags = item.flags || {};
    item.flags[MODULE_ID] = item.flags[MODULE_ID] || {};
    if (!item.flags[MODULE_ID].caliber && item.system?.ammo) {
      item.flags[MODULE_ID].caliber = item.system.ammo;
    }
    item.flags[MODULE_ID].linkedAmmoId = String(matched._id || matched.id || '');
    if (matched.name) {
      item.system.ammo = matched.name;
    }
  }
  return items;
}

export async function bindWeaponToAmmoItem(weapon, ammoItem, { updateSystemAmmo = true } = {}) {
  if (!weapon?.update) return false;
  const update = {};
  if (!ammoItem) {
    update[`flags.${MODULE_ID}.-=linkedAmmoId`] = null;
    await weapon.update(update);
    return true;
  }
  const ammoId = String(ammoItem.id || ammoItem._id || '');
  update[`flags.${MODULE_ID}.linkedAmmoId`] = ammoId;
  if (!weapon.flags?.[MODULE_ID]?.caliber && weapon.system?.ammo) {
    update[`flags.${MODULE_ID}.caliber`] = weapon.system.ammo;
  }
  if (updateSystemAmmo && ammoItem.name) {
    update['system.ammo'] = ammoItem.name;
  }
  await weapon.update(update);
  return true;
}

export function computeShotsSpentForAttack(weapon, actionKey, actionDef = null) {
  if (!weapon || weapon.type !== 'weapon') return 0;
  if (weapon.system?.reloadType === 'pp') return 0;

  const isDamageAction =
    actionKey === 'damage' ||
    actionDef?.type === 'damage' ||
    actionDef?.type === 'resist';
  if (isDamageAction) return 0;

  if (actionDef && Number.isFinite(Number(actionDef.resourcesUsed)) && Number(actionDef.resourcesUsed) > 0) {
    return Number(actionDef.resourcesUsed);
  }

  const diceCount = Number(actionDef?.dice || 0);
  if (diceCount >= 2 && weapon.system?.reloadType !== 'self' && weapon.system?.reloadType !== 'none') {
    return SWADE_ROF_SHOTS[Math.min(5, diceCount)] || diceCount * 5;
  }
  return 1;
}

const recentNativeConsumes = new Map();

export function markNativeAmmoConsume(weapon, charges = 1) {
  if (!weapon) return;
  const key = `${weapon.parent?.id || ''}:${weapon.id || weapon._id || ''}`;
  recentNativeConsumes.set(key, {
    charges: Number(charges) || 1,
    ts: Date.now(),
  });
}

function consumeRecentNativeRecord(weapon) {
  if (!weapon) return 0;
  const key = `${weapon.parent?.id || ''}:${weapon.id || weapon._id || ''}`;
  const rec = recentNativeConsumes.get(key);
  if (!rec) return 0;
  recentNativeConsumes.delete(key);
  if (Date.now() - rec.ts > 2000) return 0;
  return rec.charges;
}

function getItemRemainingCount(ammoItem) {
  if (!ammoItem) return 0;
  if (ammoItem.type === 'consumable') {
    const val = ammoItem.system?.charges?.default?.value ?? ammoItem.system?.charges?.value ?? 0;
    const qty = Math.max(1, Number(ammoItem.system?.quantity ?? 1));
    return Number(val) * qty;
  }
  return Number(ammoItem.system?.quantity ?? 0) || 0;
}

async function deductFromAmmoItem(ammoItem, amount) {
  if (!ammoItem || amount <= 0) return { deducted: 0, remaining: getItemRemainingCount(ammoItem) };
  if (ammoItem.type === 'consumable') {
    const curCharges = Number(ammoItem.system?.charges?.default?.value ?? ammoItem.system?.charges?.value ?? 0);
    const nextCharges = Math.max(0, curCharges - amount);
    if (ammoItem.system?.charges?.default !== undefined) {
      await ammoItem.update({ 'system.charges.default.value': nextCharges });
    } else {
      await ammoItem.update({ 'system.charges.value': nextCharges });
    }
    return { deducted: Math.min(amount, curCharges), remaining: nextCharges };
  }
  const curQty = Number(ammoItem.system?.quantity ?? 0) || 0;
  const nextQty = Math.max(0, curQty - amount);
  await ammoItem.update({ 'system.quantity': nextQty });
  return { deducted: Math.min(amount, curQty), remaining: nextQty };
}

export async function handleWeaponAttackAmmoConsumption(actor, weapon, actionKey, _roll, { rulesBridge, notifier } = {}) {
  if (!actor || !weapon || weapon.type !== 'weapon') return { consumed: 0, reason: 'not-weapon' };
  const isRanged = Number(weapon.system?.shots || 0) > 0 || Boolean(weapon.system?.ammo);
  if (!isRanged || weapon.system?.reloadType === 'pp') return { consumed: 0, reason: 'not-ranged' };

  const state = rulesBridge?.getWorldRulesState?.();
  if (state?.houseRules?.autoConsumeAmmo === false) return { consumed: 0, reason: 'disabled' };
  if (state?.houseRules?.ammoDie) {
    // Ammo Die handles supply via reload roll; still keep system.ammo aligned if linked
    const linked = findLinkedAmmoItem(actor, weapon);
    if (linked && linked.name && weapon.system?.ammo !== linked.name && typeof weapon.update === 'function') {
      await weapon.update({
        'system.ammo': linked.name,
        [`flags.${MODULE_ID}.linkedAmmoId`]: String(linked.id || linked._id || ''),
      });
    }
    return { consumed: 0, reason: 'ammo-die-active' };
  }

  const actionDef =
    actionKey && actionKey !== 'formula' && actionKey !== 'damage'
      ? weapon.system?.actions?.additional?.[actionKey] || null
      : null;

  const expectedShots = computeShotsSpentForAttack(weapon, actionKey, actionDef);
  if (expectedShots <= 0) return { consumed: 0, reason: 'non-attack-action' };

  const alreadyNative = consumeRecentNativeRecord(weapon);
  const deltaToDeduct = Math.max(0, expectedShots - alreadyNative);

  // Align weapon.system.ammo name with linked item so native SWADE reload finds it cleanly
  const linkedAmmo = findLinkedAmmoItem(actor, weapon);
  if (linkedAmmo && linkedAmmo.name && weapon.system?.ammo !== linkedAmmo.name && typeof weapon.update === 'function') {
    await weapon.update({
      'system.ammo': linkedAmmo.name,
      [`flags.${MODULE_ID}.linkedAmmoId`]: String(linkedAmmo.id || linkedAmmo._id || ''),
    });
  }

  if (deltaToDeduct <= 0) {
    return { consumed: alreadyNative, via: 'swade-native', ammoItem: linkedAmmo };
  }

  const notify = notifier || globalThis.ui?.notifications;
  const reloadType = weapon.system?.reloadType || 'none';

  // Weapons with magazines/chambers spend from currentShots first unless reloadType === 'none'
  if (reloadType !== 'none' && reloadType !== 'self' && Number(weapon.system?.shots || 0) > 0) {
    const curShots = Number(weapon.system?.currentShots ?? 0) || 0;
    if (curShots <= 0) {
      notify?.warn?.(`${weapon.name}: sem munição no carregador — recarregue antes de disparar.`);
      return { consumed: 0, reason: 'empty-magazine', ammoItem: linkedAmmo };
    }
    const deducted = Math.min(deltaToDeduct, curShots);
    const nextShots = Math.max(0, curShots - deducted);
    await weapon.update({ 'system.currentShots': nextShots });
    if (curShots < deltaToDeduct) {
      notify?.warn?.(`${weapon.name}: disparos parciais (${deducted}/${deltaToDeduct}); pente vazio!`);
    }
    return { consumed: deducted, remainingShots: nextShots, ammoItem: linkedAmmo, via: 'magazine' };
  }

  // Self-reloading weapons (thrown spears, knives, grenades)
  if (reloadType === 'self') {
    const curQty = Number(weapon.system?.quantity ?? 1) || 0;
    if (curQty <= 0) {
      notify?.warn?.(`${weapon.name}: quantidade esgotada.`);
      return { consumed: 0, reason: 'empty-self' };
    }
    const deducted = Math.min(deltaToDeduct, curQty);
    await weapon.update({ 'system.quantity': Math.max(0, curQty - deducted) });
    return { consumed: deducted, remainingQuantity: Math.max(0, curQty - deducted), via: 'self' };
  }

  // Direct inventory ammo (bows, slings, blowguns with reloadType === 'none')
  if (!linkedAmmo) {
    notify?.warn?.(`${weapon.name}: nenhuma munição compatível vinculada no inventário.`);
    return { consumed: 0, reason: 'missing-linked-ammo' };
  }
  const available = getItemRemainingCount(linkedAmmo);
  if (available <= 0) {
    notify?.warn?.(`${weapon.name}: ${linkedAmmo.name} esgotada!`);
    return { consumed: 0, reason: 'empty-inventory-ammo', ammoItem: linkedAmmo };
  }
  const res = await deductFromAmmoItem(linkedAmmo, deltaToDeduct);
  return { consumed: res.deducted, remainingAmmo: res.remaining, ammoItem: linkedAmmo, via: 'linked-inventory' };
}

export function formatWeaponAmmoSummary(actor, weapon) {
  if (!weapon || weapon.type !== 'weapon') return '';
  const isRanged = Number(weapon.system?.shots || 0) > 0 || Boolean(weapon.system?.ammo);
  if (!isRanged || weapon.system?.reloadType === 'pp') return '';

  const linked = findLinkedAmmoItem(actor, weapon);
  const ammoQty = linked ? getItemRemainingCount(linked) : null;
  const maxShots = Number(weapon.system?.shots || 0);
  const curShots = Number(weapon.system?.currentShots || 0);

  if (maxShots > 0 && weapon.system?.reloadType !== 'none') {
    const magPart = `${curShots}/${maxShots}`;
    const resPart = linked ? `${linked.name} (×${ammoQty})` : weapon.system?.ammo || 'Sem vínculo';
    return `${magPart} · ${resPart}`;
  }
  if (linked) {
    return `${linked.name}: ×${ammoQty}`;
  }
  return weapon.system?.ammo ? `Munição: ${weapon.system.ammo} (não vinculada)` : 'Sem munição vinculada';
}
