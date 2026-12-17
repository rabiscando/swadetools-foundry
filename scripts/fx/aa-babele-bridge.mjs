import { MODULE_ID } from '../constants.mjs';
import { normalizeLookupKey } from '../converters/item-hydrator.mjs';

export const PTBR_TO_EN_AA_TERMS = Object.freeze([
  ['machete', 'falchion'],
  ['facao', 'falchion'],
  ['tercado', 'falchion'],
  ['lanca-chamas', 'burning hands'],
  ['lancachamas', 'burning hands'],
  ['soqueira', 'unarmed strike'],
  ['manopla', 'unarmed strike'],
  ['tomahawk', 'handaxe'],
  ['porrete', 'club'],
  ['shuriken', 'shuriken'],
  ['zarabatana', 'dart'],
  ['funda', 'sling'],
  ['chicote', 'whip'],
  ['espada longa', 'longsword'],
  ['espada curta', 'shortsword'],
  ['montante', 'greatsword'],
  ['espada', 'sword'],
  ['adaga', 'dagger'],
  ['faca', 'dagger'],
  ['punhal', 'dagger'],
  ['machado de batalha', 'battleaxe'],
  ['machadinha', 'handaxe'],
  ['machado', 'axe'],
  ['martelo de guerra', 'warhammer'],
  ['martelo', 'hammer'],
  ['maca', 'mace'],
  ['clava', 'club'],
  ['cajado', 'quarterstaff'],
  ['lanca', 'spear'],
  ['alabarda', 'halberd'],
  ['arco longo', 'longbow'],
  ['arco curto', 'shortbow'],
  ['arco', 'bow'],
  ['besta', 'crossbow'],
  ['revolver', 'revolver'],
  ['pistola', 'pistol'],
  ['escopeta', 'shotgun'],
  ['rifle', 'rifle'],
  ['fuzil', 'rifle'],
  ['metralhadora', 'gun'],
  ['laser', 'laser'],
  ['granada', 'bomb'],
  ['mordida', 'bite'],
  ['garra', 'claws'],
  ['desarmado', 'unarmed strike'],
  ['soco', 'unarmed strike'],
  ['raio', 'bolt'],
  ['explosao', 'fireball'],
  ['rajada', 'burning hands'],
  ['cura', 'healing'],
  ['armadura', 'mage armor'],
  ['deflexao', 'shield'],
  ['medo', 'fear'],
  ['escuridao', 'darkness'],
  ['enredar', 'entangle'],
  ['atordoar', 'stun'],
  ['teleporte', 'misty step'],
  ['detectar arcano', 'detect magic'],
  ['dissipar', 'dispel magic'],
  ['invocar', 'conjuration'],
  ['zumbi', 'undead'],
  ['elo animal', 'animal bond'],
  ['bencao', 'bless'],
  ['fervor', 'bless'],
]);

export function resolveAaTranslationCandidates(item) {
  if (!item) return [];
  const rawNames = [
    item.name,
    item.flags?.[MODULE_ID]?.baseName,
    item.system?.trapping,
  ].filter(Boolean);
  const haystack = rawNames.map((n) => normalizeLookupKey(n)).join(' ');
  if (!haystack) return [];

  const matched = new Set();
  for (const [ptTerm, enTerm] of PTBR_TO_EN_AA_TERMS) {
    if (haystack.includes(ptTerm)) {
      matched.add(enTerm);
    }
  }
  return Array.from(matched);
}

let bridgeRegistered = false;

export function resolveSwadeToken(actorOrToken, canvasObj = globalThis.canvas) {
  if (!actorOrToken) return null;
  if (actorOrToken.document) return actorOrToken;
  const actorId = actorOrToken.id;
  return (
    canvasObj?.tokens?.controlled?.find((t) => t?.document?.actorId === actorId) ??
    actorOrToken.getActiveTokens?.()?.[0] ??
    canvasObj?.tokens?.placeables?.find((t) => t?.document?.actorId === actorId) ??
    null
  );
}

export function filterSelfTargetsForRangeMenu(item, token, targets = []) {
  const list = Array.isArray(targets) ? targets : Array.from(targets || []);
  if (item?.flags?.autoanimations?.menu !== 'range' || !token) return list;
  const sx = Number(token.center?.x ?? token.x ?? 0);
  const sy = Number(token.center?.y ?? token.y ?? 0);
  return list.filter((t) => {
    if (!t || t === token || (token.id && t.id === token.id)) return false;
    const tx = Number(t.center?.x ?? t.x ?? sx);
    const ty = Number(t.center?.y ?? t.y ?? sy);
    return Math.hypot(tx - sx, ty - sy) > 1;
  });
}

export async function handleAdditionalSwadeActionAnimation(
  swadeTokenOrActor,
  swadeItem,
  swadeAction,
  swadeRoll,
  userId,
  deps = {}
) {
  if (!swadeRoll || !swadeItem || !swadeAction) return false;
  if (swadeAction === 'formula' || swadeAction === 'damage') return false;

  const gameObj = deps.game ?? globalThis.game;
  if (userId && gameObj?.user?.id && userId !== gameObj.user.id) return false;

  const addAction = swadeItem.system?.actions?.additional?.[swadeAction];
  if (!addAction || typeof addAction !== 'object') return false;

  const isDamageAction = addAction.type === 'damage';
  const isTraitAction = addAction.type === 'trait' || addAction.type === 'resist';
  if (!isDamageAction && !isTraitAction) return false;

  const aa = deps.AutomatedAnimations ?? globalThis.AutomatedAnimations;
  if (typeof aa?.playAnimation !== 'function') return false;

  let playtrigger = deps.playtrigger;
  if (!playtrigger) {
    playtrigger = 'onDamage';
    try {
      if (gameObj?.settings?.settings?.has?.('autoanimations.playtrigger')) {
        playtrigger = gameObj.settings.get('autoanimations', 'playtrigger') || 'onDamage';
      }
    } catch {}
  }

  const hasItemDamage = Boolean(swadeItem.system?.damage);
  const matchesTrigger =
    !hasItemDamage ||
    (isDamageAction && playtrigger === 'onDamage') ||
    (isTraitAction && playtrigger === 'onAttack');
  if (!matchesTrigger) return false;

  const token = resolveSwadeToken(swadeTokenOrActor, deps.canvas ?? globalThis.canvas);
  if (!token) return false;

  const rawTargets = deps.targets ?? gameObj?.user?.targets ?? [];
  const targets = filterSelfTargetsForRangeMenu(swadeItem, token, rawTargets);
  const diceCount = Number(addAction.dice);
  const overrideRepeat =
    Number.isInteger(diceCount) && diceCount >= 1 ? diceCount : undefined;
  const overrideNames = resolveAaTranslationCandidates(swadeItem);

  await aa.playAnimation(token, swadeItem, {
    targets,
    ...(overrideRepeat ? { overrideRepeat } : {}),
    ...(overrideNames.length ? { overrideNames } : {}),
  });
  return true;
}

export function registerAaBabeleBridge() {
  if (bridgeRegistered || !globalThis.Hooks?.on) return;
  bridgeRegistered = true;

  Hooks.on('aa.getRequiredData', (data) => {
    try {
      if (!data?.item) return;
      if (data.token && Array.isArray(data.targets)) {
        data.targets = filterSelfTargetsForRangeMenu(data.item, data.token, data.targets);
      }
      const enCandidates = resolveAaTranslationCandidates(data.item);
      if (!enCandidates.length) return;
      if (!Array.isArray(data.overrideNames)) data.overrideNames = [];
      for (const candidate of enCandidates) {
        if (!data.overrideNames.includes(candidate)) {
          data.overrideNames.push(candidate);
        }
      }
    } catch (err) {
      console.warn('SwadeTools | Aviso na ponte AA PT-BR:', err);
    }
  });

  Hooks.on('swadeAction', (swadeTokenOrActor, swadeItem, swadeAction, swadeRoll, userId) => {
    handleAdditionalSwadeActionAnimation(
      swadeTokenOrActor,
      swadeItem,
      swadeAction,
      swadeRoll,
      userId
    ).catch((err) => {
      console.warn('SwadeTools | Aviso na animação de ação adicional (Rajada/AA):', err);
    });
  });
}
