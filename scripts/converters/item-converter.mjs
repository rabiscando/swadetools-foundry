import { EQUIP_STATE, MODULE_ID, SERVER_PRESETS, WEAPON_RANGE_TYPE } from '../constants.mjs';
import { buildAutoAnimationsFlag } from '../fx/aa-preset-builder.mjs';
import { resolveSmartIconUrl } from '../fx/icon-resolver.mjs';
import { SWADE_ROF_SHOTS } from '../rules/ammo-engine.mjs';
import { inferEvocationConfig } from '../rules/evocation-bridge.mjs';
import {
  appendAuthorCreditHtml,
  buildActiveAurasFlag,
  buildActiveEffectsFromModifiers,
  buildSourceFlags,
  inferSkillAttribute,
  isMountEquipment,
  isUnskilledSkillName,
  isVehicleEquipment,
  normalizeAuraSpec,
  normalizeFormula,
  normalizePowerRange,
  normalizeRichHtml,
  parseDie,
  parseEquipmentPlacement,
  parseIntValue,
  parseNumericPrice,
  parseNumericValue,
  parseRequirements,
  randomId,
  resolveImageUrl,
  slugify,
  stripHtml,
} from './utils.mjs';

const VALID_RELOAD_TYPES = new Set(['none', 'self', 'single', 'full', 'magazine', 'battery', 'pp']);
const VALID_CONSUMABLE_TYPES = new Set(['regular', 'magazine', 'battery']);
const VALID_ABILITY_TYPES = new Set(['special', 'archetype']);

function resolveBatchSize(raw) {
  const batch = parseIntValue(
    raw?.batchSize ?? raw?.quantityPerPurchase ?? raw?.defaultQuantity ?? raw?.ammoQuantity,
    1,
    { min: 1 }
  );
  return batch > 1 ? batch : 1;
}

function resolvePhysicalQuantityAndWeight(raw) {
  const batch = resolveBatchSize(raw);
  const quantity = parseIntValue(raw?.quantity ?? batch, 1, { min: 0 });
  const rawWeight = parseNumericValue(raw?.weight, 0);
  const unitWeight = batch > 1 ? Number((rawWeight / batch).toFixed(6)) : rawWeight;
  return { quantity, weight: unitWeight, batchSize: batch > 1 ? batch : null };
}

export function isNonFirearmMeleeOrThrownWeapon(raw) {
  if (!raw || raw.isArcaneDevice) return false;
  if (String(raw.ammo || raw.caliber || '').trim()) return false;
  const sub = String(raw.subCategory || raw.category || '').toLowerCase();
  const name = String(raw.name || '').toLowerCase();
  const isMeleeOrThrown =
    /corpo a corpo|branca|melee|arremesso|thrown/.test(sub) ||
    /^(tomahawk|porrete|faca|adaga|machete|fac[aã]o|ter[cç]ado|lan[cç]a(?!.*chama|.*foguet|.*granad)|machado|shuriken|zarabatana|funda|estilingue|bumerangue)\b/.test(
      name
    );
  const hasFirearmOrLauncher =
    /rev[oó]lver|peacemaker|pistola|escopeta|ca[cç]adeira|mosquete|rifle|carabina|fuzil|metralhadora|submetralhadora|canh[aã]o|laser|blaster|plasma|besta|arco|bateria|c[eé]lula|lan[cç]a[- ]?chamas|lan[cç]achamas|lan[cç]a[- ]?foguetes?|lan[cç]a[- ]?granadas?|pistola-adaga/.test(
      `${name} ${sub} ${raw.notes || ''} ${raw.description || ''}`
    );
  return isMeleeOrThrown && !hasFirearmOrLauncher;
}

function inferWeaponReloadType(raw, shots, isArcaneDevice = false) {
  const explicit = String(raw?.reloadType || '').trim().toLowerCase();
  if (shots <= 0 || isNonFirearmMeleeOrThrownWeapon(raw)) return 'none';
  if (explicit && VALID_RELOAD_TYPES.has(explicit)) return explicit;
  if (isArcaneDevice || raw?.isArcaneDevice) return 'pp';
  const text = `${raw?.name || ''} ${raw?.subCategory || ''} ${raw?.category || ''} ${raw?.notes || ''} ${raw?.description || ''}`.toLowerCase();
  if (/bateria|c[eé]lula de energia|laser|blaster|plasma|battery/.test(text)) return 'battery';
  if (/carregador|pente|magazine|semiautom|autom[aá]tic|submetralhadora|fuzil de assalto/.test(text)) return 'magazine';
  if (/rev[oó]lver|peacemaker|escopeta|ca[cç]adeira|arco|besta|single|mosquete|carabina de alavanca/.test(text)) return 'single';
  return 'full';
}

const DEFAULT_ITEM_ICONS = Object.freeze({
  weapon: 'systems/swade/assets/icons/weapon.svg',
  armor: 'systems/swade/assets/icons/armor.svg',
  shield: 'systems/swade/assets/icons/shield.svg',
  gear: 'systems/swade/assets/icons/gear.svg',
  consumable: 'systems/swade/assets/icons/consumable.svg',
  edge: 'systems/swade/assets/icons/edge.svg',
  hindrance: 'systems/swade/assets/icons/hindrance.svg',
  power: 'icons/magic/symbols/runes-star-orange.webp',
  skill: 'systems/swade/assets/icons/skill.svg',
  ability: 'systems/swade/assets/icons/ability.svg',
  ancestry: 'systems/swade/assets/icons/ancestry.svg',
  action: 'systems/swade/assets/icons/action.svg',
});

export function resolveSwadeItemType(raw, categoryHint = '') {
  const t = String(raw?.type || '').trim().toLowerCase();
  const cat = String(categoryHint || raw?.compendiumType || '').trim().toLowerCase();

  if (t === 'weapon' || t === 'arma') return 'weapon';
  if (t === 'armor' || t === 'armadura') return 'armor';
  if (t === 'shield' || t === 'escudo') return 'shield';
  if (t === 'consumable' || t === 'consumível' || t === 'consumivel') return 'consumable';
  if (t === 'gear' || t === 'geral' || t === 'equipamento' || t === 'equipment' || t === 'montaria') return 'gear';
  if (t === 'edge' || t === 'vantagem') return 'edge';
  if (t === 'hindrance' || t === 'complicação' || t === 'complicacao') return 'hindrance';
  if (t === 'power' || t === 'poder') return 'power';
  if (t === 'skill' || t === 'perícia' || t === 'pericia') return 'skill';
  if (t === 'ancestry' || t === 'race' || t === 'ancestralidade' || t === 'raça' || t === 'raca') return 'ancestry';
  if (t === 'ability' || t === 'habilidade') return 'ability';
  if (t === 'action' || t === 'ação' || t === 'acao') return 'action';

  if (cat === 'edges') return 'edge';
  if (cat === 'hindrances') return 'hindrance';
  if (cat === 'powers') return 'power';
  if (cat === 'skills') return 'skill';
  if (cat === 'races' || cat === 'ancestries') return 'ancestry';
  if (cat === 'abilities') return 'ability';
  if (cat === 'equipment') {
    if (raw?.damage || raw?.dmg) return 'weapon';
    if (Number(raw?.armor) > 0) return 'armor';
    if (Number(raw?.parry) > 0 || Number(raw?.cover) > 0) return 'shield';
    return 'gear';
  }
  return 'gear';
}

function getRuleSafe(key, fallback = true) {
  try {
    if (globalThis.game?.settings?.settings?.has?.(`${MODULE_ID}.${key}`)) {
      return Boolean(globalThis.game.settings.get(MODULE_ID, key));
    }
  } catch {}
  return fallback;
}

function createBaseItem(raw, swadeType, categoryHint, options) {
  const baseUrl = options.baseUrl || SERVER_PRESETS.prod;
  const fallbackIcon = DEFAULT_ITEM_ICONS[swadeType] || DEFAULT_ITEM_ICONS.gear;
  const useSmartIcons = options.smartIcons ?? getRuleSafe('ruleSmartIcons', true);
  const img = resolveSmartIconUrl(raw, swadeType, {
    baseUrl,
    fallback: fallbackIcon,
    enabled: useSmartIcons,
  });
  const description = appendAuthorCreditHtml(normalizeRichHtml(raw.description || '', options), raw);
  const cleanSource = stripHtml(raw.sourceName || raw.source || '');
  const displayName = raw.customName || raw.name || 'Item Sem Nome';
  const flags = buildSourceFlags(raw, categoryHint || swadeType);

  const placement = parseEquipmentPlacement(raw);
  const extractedContainerId = placement.kind === 'container' ? placement.parentRef : null;
  const isMount = isMountEquipment(raw);
  const isVehicle = isVehicleEquipment(raw);

  Object.assign(flags.swadetools, {
    swadetoolsItemId: raw.id || raw._id ? String(raw.id || raw._id) : null,
    instanceId: raw.instanceId ? String(raw.instanceId) : null,
    baseName: raw.name ? String(raw.name) : null,
    customName: raw.customName ? String(raw.customName) : null,
    status: raw.status ? String(raw.status) : null,
    placementKind: placement.kind,
    isContainer: Boolean(raw.isContainer),
    isComfortable: Boolean(raw.isComfortable),
    containerId: extractedContainerId,
    mountId: placement.kind === 'mount' ? placement.parentRef : null,
    vehicleId: placement.kind === 'vehicle' ? placement.parentRef : null,
    isMount,
    isVehicle,
    bestiaryLink: raw.bestiaryLink ? String(raw.bestiaryLink) : null,
    vehicleLink: raw.vehicleLink ? String(raw.vehicleLink) : null,
    isArcaneDevice: Boolean(raw.isArcaneDevice),
    devicePP: raw.devicePP ?? null,
    deviceMaxPP: raw.deviceMaxPP ?? null,
    powerName: raw.powerName ? String(raw.powerName) : null,
    arcaneSkill: raw.arcaneSkill ? String(raw.arcaneSkill) : null,
    customTrapping: raw.customTrapping ? String(raw.customTrapping) : null,
    customSkill: raw.customSkill ? String(raw.customSkill) : null,
    caliber: raw.caliber ? String(raw.caliber) : null,
    ammoDie: raw.ammoDie ? String(raw.ammoDie) : null,
    ...(raw.linkedAmmoId ? { linkedAmmoId: String(raw.linkedAmmoId) } : {}),
    batchSize: resolveBatchSize(raw) > 1 ? resolveBatchSize(raw) : null,
    ...(raw._companionInnate ? { isCompanionInnate: true } : {}),
  });

  return {
    _id: randomId(),
    name: displayName,
    type: swadeType,
    img,
    system: {
      description,
      notes: stripHtml(raw.notes || ''),
      source: cleanSource,
      swid: slugify(raw.swid || raw.name || displayName),
      additionalStats: {},
    },
    effects: [],
    folder: null,
    sort: 0,
    flags,
  };
}

function resolveEquipStatus(raw, swadeType, fallbackEquipped) {
  // Mount/Vehicle reference items on owner PC must not burden PC encumbrance
  if (isMountEquipment(raw) || isVehicleEquipment(raw)) {
    return EQUIP_STATE.STORED;
  }
  const status = String(raw?.status || '').trim().toLowerCase();
  if (status === 'stored' || status === 'guardado') return EQUIP_STATE.STORED;
  if (
    status === 'carried' ||
    status === 'carregado' ||
    status.startsWith('container_') ||
    status.startsWith('mount_') ||
    status.startsWith('vehicle_')
  ) {
    return EQUIP_STATE.CARRIED;
  }
  if (status === 'off_hand' || status === 'offhand') return EQUIP_STATE.OFF_HAND;
  if (status === 'two_hands' || status === 'twohands') return EQUIP_STATE.TWO_HANDS;
  if (status === 'main_hand' || status === 'mainhand') return EQUIP_STATE.MAIN_HAND;
  if (status === 'worn' || status === 'equipped' || status === 'equipado') {
    if (swadeType === 'weapon') return EQUIP_STATE.MAIN_HAND;
    if (swadeType === 'shield') return EQUIP_STATE.OFF_HAND;
    return EQUIP_STATE.EQUIPPED;
  }
  if (typeof raw?.equipStatus === 'number' && !Number.isNaN(raw.equipStatus)) {
    return parseIntValue(raw.equipStatus, EQUIP_STATE.CARRIED, { min: 0, max: 5 });
  }
  if (fallbackEquipped) {
    if (swadeType === 'weapon') return EQUIP_STATE.MAIN_HAND;
    if (swadeType === 'shield') return EQUIP_STATE.OFF_HAND;
    return EQUIP_STATE.EQUIPPED;
  }
  return EQUIP_STATE.CARRIED;
}

function inferArmorLocations(name = '', explicit = null) {
  const locSource = explicit;
  if (Array.isArray(locSource)) {
    const lowerSet = new Set(locSource.map((l) => String(l).trim().toLowerCase()));
    return {
      head: lowerSet.has('head') || lowerSet.has('cabeca') || lowerSet.has('cabeça'),
      torso: lowerSet.has('torso') || lowerSet.has('peito'),
      arms: lowerSet.has('arms') || lowerSet.has('bracos') || lowerSet.has('braços'),
      legs: lowerSet.has('legs') || lowerSet.has('pernas'),
    };
  }
  if (locSource && typeof locSource === 'object') {
    return {
      head: Boolean(locSource.head),
      torso: locSource.torso !== undefined ? Boolean(locSource.torso) : true,
      arms: Boolean(locSource.arms),
      legs: Boolean(locSource.legs),
    };
  }
  const lower = String(name).toLowerCase();
  if (/capacete|elmo|chap[eé]u|helm|capuz/.test(lower)) {
    return { head: true, torso: false, arms: false, legs: false };
  }
  if (/perneira|bota|greva|cal[cç]a|leg/.test(lower)) {
    return { head: false, torso: false, arms: false, legs: true };
  }
  if (/bra[cç]adeira|manopla|luva|arm/.test(lower)) {
    return { head: false, torso: false, arms: true, legs: false };
  }
  if (/armadura completa|traje|exoesqueleto|poderosa/.test(lower)) {
    return { head: true, torso: true, arms: true, legs: true };
  }
  return { head: false, torso: true, arms: false, legs: false };
}

function inferTemplatesFromItem(raw) {
  const explicit = raw?.templates && typeof raw.templates === 'object' ? raw.templates : {};
  const text = `${raw?.range || ''} ${raw?.damage || ''} ${raw?.notes || ''} ${raw?.description || ''} ${raw?.name || ''}`;
  return {
    scone: Boolean(explicit.scone),
    cone: Boolean(explicit.cone || /\bcone\b|modelo de cone/i.test(text)),
    stream: Boolean(explicit.stream || /\bstream\b|jato\s+d|fluxo/i.test(text)),
    small: Boolean(explicit.small || explicit.sbt || /\bpbt\b|\bsbt\b|modelo pequeno|small blast|explos[aã]o pequena/i.test(text)),
    medium: Boolean(explicit.medium || explicit.mbt || /\bmbt\b|modelo m[eé]dio|medium blast|explos[aã]o m[eé]dia/i.test(text)),
    large: Boolean(explicit.large || explicit.lbt || /\blbt\b|\bgbt\b|modelo grande|large blast|explos[aã]o grande/i.test(text)),
  };
}

function inferWeaponTrait(raw) {
  if (raw.actions?.trait) return raw.actions.trait;
  if (raw.actions?.skill) return raw.actions.skill;
  if (raw.skill) return raw.skill;
  const sub = String(raw.subCategory || raw.category || '').toLowerCase();
  const rangeStr = String(raw.range || '').trim();
  if (sub.includes('arremesso') || sub.includes('thrown')) return 'Atletismo';
  if (/corpo a corpo|branca|melee/.test(sub)) return 'Lutar';
  if (rangeStr && /\d+\s*\/\s*\d+/.test(rangeStr)) return 'Atirar';
  if (sub.includes('dist') || sub.includes('ranged') || sub.includes('fogo') || sub.includes('veic')) {
    return 'Atirar';
  }
  return 'Lutar';
}

const POWER_NON_DAMAGE_NAMES = new Set([
  'protecao arcana',
  'protecao',
  'protecao ambiental',
  'cura',
  'deflexao',
  'dissipar',
  'ressurreicao',
  'simbolo sagrado',
  'santificar',
  'ajuda',
  'santuario',
  'entorpecimento',
  'intangibilidade',
  'detectar',
  'ocultar',
  'adivinhacao',
  'falar idiomas',
  'iluminar',
  'obscurecer',
  'invisibilidade',
  'teleporte',
  'voar',
  'sorte',
  'crescimento',
  'encolhimento',
  'enfeiticar municao',
]);

const POWER_DAMAGE_NAMES = new Set([
  'raio',
  'rajada',
  'explosao',
  'devastacao',
  'campo de dano',
  'ferir',
  'telecinese',
  'furia do loa petro',
  'maos assassinas',
  'halito das profundezas',
  'descarga',
  'golpe',
  'soprar',
]);

const POWER_DRAIN_NAMES = new Set(['drenar pontos de poder', 'drenar vida', 'fome', 'exaurir']);

function normPowerKey(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function resolvePowerModifiers(raw = {}, catalogMatch = null) {
  const out = [];
  const seen = new Set();
  const pushList = (list, markCustom = false) => {
    if (!Array.isArray(list)) return;
    for (const m of list) {
      if (!m) continue;
      const name = typeof m === 'string' ? m.trim() : String(m.name || '').trim();
      if (!name) continue;
      const key = normPowerKey(name);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(
        typeof m === 'string'
          ? { name, cost: '+1', description: '', isUniversal: false, ...(markCustom ? { isCustom: true } : {}) }
          : { ...m, name, ...(markCustom ? { isCustom: true, isUniversal: false } : {}) }
      );
    }
  };
  pushList(raw?.powerModifiers, true);
  pushList(catalogMatch?.modifiers, false);
  pushList(raw?.modifiers, false);
  return out;
}

export function filterApplicablePowerModifiers(modifiers, rawPower = {}) {
  if (!Array.isArray(modifiers)) return [];
  const powerKey = normPowerKey(rawPower?.name || '');
  const cleanDesc = stripHtml(rawPower?.description || '');
  const tpl = rawPower?.templates || rawPower?.system?.templates || inferTemplatesFromItem(rawPower);
  const specificMods = modifiers.filter((m) => m && !m.isUniversal);

  let isDamage = false;
  if (!POWER_NON_DAMAGE_NAMES.has(powerKey)) {
    const rawDmg = String(rawPower?.damage || rawPower?.system?.damage || '').trim();
    if (rawDmg && rawDmg !== '-' && rawDmg !== '—') {
      isDamage = true;
    } else if (POWER_DAMAGE_NAMES.has(powerKey)) {
      isDamage = true;
    } else if (specificMods.some((m) => normPowerKey(m.name) === 'dano')) {
      isDamage = true;
    } else {
      isDamage = cleanDesc.split(/(?<=[.!?])\s+/).some((sent) => {
        if (!sent) return false;
        if (/\b(?:remove|cura|ignora|reduz|imune|anula|absorv|contra ataques|poderes hostis|n[aã]o causa dano|mesma redu[cç][aã]o|ao dano sofrido)\b/i.test(sent)) return false;
        if (/\bse\s+(?:o\s+poder|um\s+ataque|ele)\s+causar\b/i.test(sent)) return false;
        return /\b(?:causa(?:m|r|ndo)?|inflige|desfere)\s+(?:\d*d\d+|dano|for\s*\+\s*d\d+)\b/i.test(sent);
      });
    }
  }
  const isDrain =
    !POWER_NON_DAMAGE_NAMES.has(powerKey) &&
    (POWER_DRAIN_NAMES.has(powerKey) || /\bdrena(?:m|r|ndo)?\s+(?:energia|vida|pontos de poder|for[cç]a|alma)\b/i.test(cleanDesc));
  const hasArea = Boolean(
    tpl?.small ||
      tpl?.medium ||
      tpl?.large ||
      tpl?.cone ||
      tpl?.stream ||
      specificMods.some((m) => /\barea\b|explosao|cone|mbe|mge|mpe/i.test(normPowerKey(m.name)))
  );

  return modifiers.filter((mod) => {
    if (!mod) return false;
    if (!mod.isUniversal) return true;
    const modKey = normPowerKey(mod.name);
    if (/perfurante de armadura|arma pesada|dano persistente/.test(modKey)) return isDamage;
    if (modKey === 'fadiga') return isDamage || isDrain;
    if (modKey === 'seletivo') return hasArea;
    return true;
  });
}

function parsePowerModifierCost(rawCost) {
  const str = String(rawCost ?? '0').trim();
  const match = str.match(/[+-]?\d+/);
  const val = match ? parseInt(match[0], 10) : 0;
  return Number.isFinite(val) ? Math.max(0, val) : 0;
}

function formatPowerModifierLabel(name, rawCost, powerName) {
  const baseName = String(name || `${powerName} Modificador`).trim();
  const costStr = String(rawCost ?? '').trim();
  if (!costStr || /\(\s*[+-]?\d+.*pp\s*\)/i.test(baseName)) return baseName;
  const ppTag = /pp$/i.test(costStr) ? costStr : `${costStr} PP`;
  return `${baseName} (${ppTag})`;
}

export function buildPowerModifierEffects(modifiers, powerName, img) {
  if (!Array.isArray(modifiers)) return [];
  return modifiers.map((mod) => {
    const rawCost = String(mod.cost ?? '0').trim();
    const costVal = parsePowerModifierCost(rawCost);
    const modName = mod.name || `${powerName} Modificador`;
    return {
      _id: randomId(),
      name: formatPowerModifierLabel(modName, rawCost, powerName),
      img,
      type: 'modifier',
      transfer: false,
      disabled: true,
      description: mod.description || '',
      system: {
        changes: [],
        cost: costVal,
        limit: 1,
        level: 1,
      },
      flags: {
        swadetools: {
          managedEffect: true,
          powerModifierManaged: true,
          effectKey: `power-mod:${slugify(modName)}`,
          isUniversal: Boolean(mod.isUniversal),
          category: mod.category || 'general',
          rawCost,
        },
      },
    };
  });
}

function applyArcaneDevice(doc, raw) {
  if (!raw?.isArcaneDevice) return;
  doc.system.isArcaneDevice = true;
  doc.system.arcaneSkillDie = parseDie(raw.arcaneSkillDie ?? 'd6', 6);
  doc.system.powerPoints = {
    value: parseNumericValue(raw.devicePP ?? raw.deviceMaxPP ?? raw.pp, 0),
    max: parseNumericValue(raw.deviceMaxPP ?? raw.devicePP ?? raw.pp, 0),
  };
}

function applyItemAutomationMetadata(doc, raw, swadeType, options = {}) {
  const severity = options.severity || null;
  const rawMods = Array.isArray(raw?.modifiers) ? raw.modifiers : [];
  const filteredMods =
    swadeType === 'hindrance' && severity
      ? rawMods.filter((m) => m && (m.when_major === undefined || Boolean(m.when_major) === (severity === 'major')))
      : rawMods;

  const auraSpec = raw?.aura ? normalizeAuraSpec(raw.aura, doc.name) : null;
  const activeAurasFlag = auraSpec ? buildActiveAurasFlag(auraSpec, doc.name) : null;

  if (auraSpec) {
    doc.flags.swadetools.aura = auraSpec;
    if (activeAurasFlag) {
      doc.flags.ActiveAuras = activeAurasFlag;
      doc.flags.swadetools.managedFlags = { ...(doc.flags.swadetools.managedFlags || {}), ActiveAuras: true };
    }
  }

  const targetMods = filteredMods.filter((m) => m && m.scope === 'target');
  if (raw?.targetEffect && typeof raw.targetEffect === 'object') {
    doc.flags.swadetools.targetEffect = raw.targetEffect;
  } else if (targetMods.length > 0 || (Array.isArray(raw?.targetStatuses) && raw.targetStatuses.length > 0)) {
    doc.flags.swadetools.targetEffect = {
      name: doc.name,
      modifiers: targetMods,
      statuses: Array.isArray(raw?.targetStatuses) ? raw.targetStatuses : [],
      duration: raw?.targetDuration || null,
    };
  }

  if (raw?.selfEffect && typeof raw.selfEffect === 'object') {
    doc.flags.swadetools.selfEffect = raw.selfEffect;
  }

  const summonSpec = inferEvocationConfig(raw);
  if (summonSpec) {
    doc.flags.swadetools.summon = summonSpec;
  }
  if (Array.isArray(raw?.companions) && raw.companions.length) {
    doc.flags['automated-evocations'] = { companions: raw.companions };
    doc.flags.swadetools.managedFlags = {
      ...(doc.flags.swadetools.managedFlags || {}),
      'automated-evocations': true,
    };
  }

  const aaEnabled = options?.autoAnimationsFx ?? getRuleSafe('ruleAutoAnimationsFx', true);
  const aaFlag = buildAutoAnimationsFlag(
    { ...raw, templates: doc.system?.templates || raw?.templates, aura: auraSpec || raw?.aura },
    swadeType,
    { enabled: aaEnabled }
  );
  if (aaFlag) {
    const hadCustomAA =
      raw?.flags?.autoanimations?.isCustomized &&
      !raw?.flags?.swadetools?.managedFlags?.autoanimations;
    doc.flags.autoanimations = aaFlag;
    if (!hadCustomAA) {
      doc.flags.swadetools.managedFlags = {
        ...(doc.flags.swadetools.managedFlags || {}),
        autoanimations: true,
      };
    }
  }

  if (swadeType === 'power') {
    const mergedMods = resolvePowerModifiers(raw);
    const scopedMods = filterApplicablePowerModifiers(mergedMods, raw);
    doc.effects = buildPowerModifierEffects(scopedMods, doc.name, doc.img);
    return;
  }

  if (
    swadeType === 'weapon' ||
    swadeType === 'armor' ||
    swadeType === 'shield' ||
    swadeType === 'gear' ||
    swadeType === 'consumable' ||
    swadeType === 'edge' ||
    swadeType === 'hindrance' ||
    swadeType === 'ancestry' ||
    swadeType === 'ability'
  ) {
    doc.effects = buildActiveEffectsFromModifiers(filteredMods, doc.name, doc.img, {
      transfer: true,
      aura: auraSpec,
      emitAuraEffect: Boolean(auraSpec),
    });
  }
}

export function convertToSwadeItem(raw, categoryHint = '', options = {}) {
  const swadeType = resolveSwadeItemType(raw, categoryHint);
  const doc = createBaseItem(raw, swadeType, categoryHint, options);
  const isEquipped = Boolean(options.equipped ?? raw.equipped);

  switch (swadeType) {
    case 'weapon': {
      const { quantity, weight } = resolvePhysicalQuantityAndWeight(raw);
      const rangeStr = String(raw.range || '').trim();
      const subLower = String(raw.subCategory || raw.category || '').toLowerCase();
      const hasRangedPattern = /\d+\s*\/\s*\d+/.test(rangeStr);
      const isMeleeCategory = /corpo a corpo|branca|melee/.test(subLower);
      const isMeleeOnly = !hasRangedPattern && !rangeStr;
      const rangeType = isMeleeOnly
        ? WEAPON_RANGE_TYPE.MELEE
        : hasRangedPattern && isMeleeCategory
          ? WEAPON_RANGE_TYPE.MIXED
          : WEAPON_RANGE_TYPE.RANGED;
      const rawDamageText = String(raw.damage || raw.dmg || '').trim();
      const normalizedDamage = normalizeFormula(rawDamageText, { validateFoundry: true });
      if (rawDamageText && rawDamageText !== '-' && rawDamageText !== '—' && !normalizedDamage) {
        const dmgNote = `Dano especial: ${rawDamageText}`;
        doc.system.notes = doc.system.notes ? `${doc.system.notes} | ${dmgNote}` : dmgNote;
      }
      const isHeavy =
        Boolean(raw.isHeavyWeapon) ||
        /arma pesada|\(ap\)|\bhw\b/i.test(`${raw.description || ''} ${raw.notes || ''}`);
      const isVehicular =
        Boolean(raw.isVehicular) ||
        /veicular|vehicular/i.test(`${raw.subCategory || ''} ${raw.description || ''}`);
      const nonFirearmMelee = isNonFirearmMeleeOrThrownWeapon(raw);
      const shots = nonFirearmMelee ? 0 : parseIntValue(raw.shots, 0, { min: 0 });
      const currentShots = nonFirearmMelee ? 0 : parseIntValue(raw.currentShots ?? shots, 0, { min: 0 });

      Object.assign(doc.system, {
        quantity,
        weight,
        price: parseNumericPrice(raw.price),
        equippable: true,
        equipStatus: resolveEquipStatus(raw, 'weapon', isEquipped),
        isVehicular,
        isHeavyWeapon: isHeavy,
        damage: normalizedDamage,
        range: rangeStr,
        rangeType,
        rof: Math.max(1, parseIntValue(raw.rof, 1, { min: 1 })),
        ap: parseIntValue(raw.ap, 0),
        parry: parseIntValue(raw.parry, 0),
        minStr: String(raw.minStr || ''),
        shots,
        currentShots,
        reloadType: inferWeaponReloadType(raw, shots, Boolean(raw.isArcaneDevice)),
        ammo: String(raw.ammo || raw.caliber || ''),
        trademark: parseIntValue(raw.trademark, 0, { min: 0 }),
        category: String(raw.subCategory || raw.category || ''),
        templates: inferTemplatesFromItem(raw),
        actions: {
          trait: inferWeaponTrait(raw),
          traitMod: String(raw.actions?.traitMod || raw.actions?.skillMod || ''),
          dmgMod: String(raw.actions?.dmgMod || ''),
          additional: (() => {
            const add = raw.actions?.additional && typeof raw.actions.additional === 'object' ? { ...raw.actions.additional } : {};
            const rofVal = Math.max(1, parseIntValue(raw.rof, 1, { min: 1 }));
            if (shots > 0 && rofVal >= 2 && Object.keys(add).length === 0) {
              add.rofMax = {
                name: `Rajada (CdT ${rofVal})`,
                type: 'trait',
                dice: rofVal,
                resourcesUsed: SWADE_ROF_SHOTS[Math.min(5, rofVal)] || rofVal * 5,
              };
            }
            return add;
          })(),
        },
      });
      applyArcaneDevice(doc, raw);
      break;
    }

    case 'armor': {
      const { quantity, weight } = resolvePhysicalQuantityAndWeight(raw);
      Object.assign(doc.system, {
        quantity,
        weight,
        price: parseNumericPrice(raw.price),
        equippable: true,
        equipStatus: resolveEquipStatus(raw, 'armor', isEquipped),
        armor: parseNumericValue(raw.armor, 0),
        toughness: parseNumericValue(raw.toughness, 0),
        minStr: String(raw.minStr || ''),
        isNaturalArmor: Boolean(raw.isNaturalArmor),
        isHeavyArmor: Boolean(raw.isHeavyArmor),
        locations: inferArmorLocations(raw.name, raw.locations || raw.coverage),
        category: String(raw.subCategory || raw.category || ''),
      });
      applyArcaneDevice(doc, raw);
      break;
    }

    case 'shield': {
      const { quantity, weight } = resolvePhysicalQuantityAndWeight(raw);
      Object.assign(doc.system, {
        quantity,
        weight,
        price: parseNumericPrice(raw.price),
        equippable: true,
        equipStatus: resolveEquipStatus(raw, 'shield', isEquipped),
        parry: parseIntValue(raw.parry, 0),
        cover: parseIntValue(raw.cover, 0),
        minStr: String(raw.minStr || ''),
        category: String(raw.subCategory || raw.category || ''),
      });
      applyArcaneDevice(doc, raw);
      break;
    }

    case 'consumable': {
      const { quantity, weight } = resolvePhysicalQuantityAndWeight(raw);
      const rawSubtype = String(raw.subtype || 'regular').toLowerCase();
      Object.assign(doc.system, {
        quantity,
        weight,
        price: parseNumericPrice(raw.price),
        equippable: false,
        equipStatus: raw.status ? resolveEquipStatus(raw, 'consumable', false) : EQUIP_STATE.CARRIED,
        subtype: VALID_CONSUMABLE_TYPES.has(rawSubtype) ? rawSubtype : 'regular',
        category: String(raw.subCategory || raw.category || ''),
      });
      break;
    }

    case 'gear': {
      const { quantity, weight } = resolvePhysicalQuantityAndWeight(raw);
      Object.assign(doc.system, {
        quantity,
        weight,
        price: parseNumericPrice(raw.price),
        equippable: true,
        equipStatus: resolveEquipStatus(raw, 'gear', isEquipped),
        isAmmo:
          Boolean(raw.isAmmo) ||
          /muni[cç][aã]o|ammunition|\bammo\b|balas?|flechas?|virotes?|cartuchos?|pedras?\s+de\s+funda|dardos?|p[oó]lvora|c[eé]lulas?\s+de\s+energia|baterias?/i.test(
            `${raw.category || ''} ${raw.subCategory || ''} ${raw.name || ''}`
          ),
        category: String(raw.subCategory || raw.category || ''),
      });
      applyArcaneDevice(doc, raw);
      break;
    }

    case 'edge': {
      const cat = String(raw.category || '');
      const isAB = Boolean(raw.isArcaneBackground) || /antecedente arcano|arcane background/i.test(`${raw.name} ${cat}`);
      const ec = raw.edgeChoice || (raw.instanceId && options.edgeChoices?.[raw.instanceId]) || null;
      if (ec) {
        doc.flags.swadetools.edgeChoice = ec;
        const ecText =
          typeof ec === 'object' && !Array.isArray(ec)
            ? [ec.weapon, ec.skill ? `Perícia: ${ec.skill}` : ''].filter(Boolean).join(' · ')
            : Array.isArray(ec)
              ? ec.filter(Boolean).join(', ')
              : String(ec);
        if (ecText && !doc.system.description.includes(ecText)) {
          doc.system.description = `${doc.system.description || ''}<p><strong>Escolha da Vantagem:</strong> ${ecText}</p>`;
        }
      }
      if (raw.veteranoResult && typeof raw.veteranoResult === 'object') {
        doc.flags.swadetools.veteranoResult = raw.veteranoResult;
        const vr = raw.veteranoResult;
        const cardTxt = vr.card ? `[${vr.card.val}${vr.card.suit}] — ${vr.effect?.name || ''}` : '';
        if (cardTxt && !doc.system.description.includes(cardTxt)) {
          doc.system.description = `${doc.system.description || ''}<p><strong>Carta Sorteada:</strong> ${cardTxt}${vr.effect?.desc ? ` (${vr.effect.desc})` : ''}</p>`;
        }
      }
      if (raw.veteranoMundoSombrioResult && typeof raw.veteranoMundoSombrioResult === 'object') {
        doc.flags.swadetools.veteranoMundoSombrioResult = raw.veteranoMundoSombrioResult;
        const vr = raw.veteranoMundoSombrioResult;
        const rollTxt = vr.roll !== undefined ? `1d20 = ${vr.roll} — ${vr.effect?.name || ''}` : '';
        if (rollTxt && !doc.system.description.includes(rollTxt)) {
          doc.system.description = `${doc.system.description || ''}<p><strong>Resultado 1d20:</strong> ${rollTxt}${vr.effect?.desc ? ` (${vr.effect.desc})` : ''}</p>`;
        }
      }
      Object.assign(doc.system, {
        category: cat,
        isArcaneBackground: isAB,
        requirements: parseRequirements(raw.requirements),
      });
      applyItemAutomationMetadata(doc, raw, 'edge', options);
      break;
    }

    case 'hindrance': {
      let severity = 'either';
      if (raw.severity === 'major' || raw.major === true) severity = 'major';
      else if (raw.severity === 'minor' || raw.major === false) severity = 'minor';
      if (raw.fromVeteran) doc.flags.swadetools.fromVeteran = true;
      if (raw.permanent) doc.flags.swadetools.permanent = true;
      if (raw.noCreationPoints) doc.flags.swadetools.noCreationPoints = true;
      if (raw.sourceEdgeName) doc.flags.swadetools.sourceEdgeName = String(raw.sourceEdgeName);
      if (raw.fromVeteran && !doc.system.description.includes('não gera pontos de criação')) {
        doc.system.description = `${doc.system.description || ''}<p><em>Complicação permanente concedida por ${raw.sourceEdgeName || 'Veterano'} (não gera pontos de criação).</em></p>`;
      }
      Object.assign(doc.system, {
        severity,
        major: severity === 'major',
      });
      applyItemAutomationMetadata(doc, raw, 'hindrance', { ...options, severity });
      break;
    }

    case 'power': {
      const ppVal = parseNumericValue(raw.pp, 1);
      const powerMods = filterApplicablePowerModifiers(resolvePowerModifiers(raw), raw);
      if (Array.isArray(raw.powerModifiers) && raw.powerModifiers.length > 0) {
        doc.flags.swadetools.powerModifiers = raw.powerModifiers;
      }
      Object.assign(doc.system, {
        rank: String(raw.rank || 'Novato'),
        pp: ppVal,
        damage: normalizeFormula(raw.damage || '', { validateFoundry: true }),
        range: normalizePowerRange(raw.range),
        duration: String(raw.duration || 'Instantânea'),
        trapping: String(raw.customTrapping || raw.trapping || ''),
        arcane: String(raw.arcane || ''),
        ap: parseNumericValue(raw.ap, 0),
        innate: Boolean(raw.innate),
        modifiers: powerMods,
        templates: inferTemplatesFromItem(raw),
        actions: {
          trait: String(raw.actions?.trait || raw.customSkill || raw.arcaneSkill || ''),
          traitMod: String(raw.actions?.traitMod || ''),
          dmgMod: String(raw.actions?.dmgMod || ''),
          additional: raw.actions?.additional || {},
        },
      });
      applyItemAutomationMetadata(doc, raw, 'power', options);
      break;
    }

    case 'skill': {
      if (isUnskilledSkillName(raw) || isUnskilledSkillName(doc.name)) {
        const rawDieStr = typeof raw.die === 'string' ? raw.die : typeof raw.level === 'string' ? raw.level : '';
        const hasExplicitModStr = /[+-]\s*\d+/.test(rawDieStr);
        const objHasMod =
          typeof raw.die === 'object' &&
          raw.die !== null &&
          raw.die.modifier !== undefined &&
          raw.die.modifier !== '' &&
          (Number(raw.die.modifier) !== 0 || raw._explicitUnskilledMod === true);
        const modifier = hasExplicitModStr
          ? parseDie(rawDieStr, 4).modifier
          : objHasMod
            ? Number(raw.die.modifier)
            : options.unskilledPenalty === false
              ? 0
              : -2;
        doc.name = 'Testes Sem Perícias';
        doc.system.swid = 'unskilled-attempt';
        Object.assign(doc.system, {
          attribute: '',
          die: { sides: 4, modifier },
          'wild-die': { sides: 6 },
          isCoreSkill: false,
        });
        doc.flags.swadetools.baseName = 'Testes Sem Perícias';
        doc.flags.swadetools.isUnskilledFixed = true;
        break;
      }
      const die = parseDie(raw.die ?? raw.level, 4);
      Object.assign(doc.system, {
        attribute: inferSkillAttribute(raw.name, raw.attribute),
        die,
        'wild-die': { sides: 6 },
        isCoreSkill: Boolean(raw.isCoreSkill),
      });
      break;
    }

    case 'ancestry':
      Object.assign(doc.system, {
        threshold: parseIntValue(raw.threshold, 2),
        grants: Array.isArray(raw.grants) ? raw.grants : [],
      });
      applyItemAutomationMetadata(doc, raw, 'ancestry', options);
      break;

    case 'ability': {
      const sub = String(raw.subtype || 'special').toLowerCase();
      Object.assign(doc.system, {
        subtype: VALID_ABILITY_TYPES.has(sub) ? sub : 'special',
        grantsPowers: Boolean(raw.grantsPowers),
        category: String(raw.category || ''),
      });
      applyItemAutomationMetadata(doc, raw, 'ability', options);
      break;
    }

    case 'action':
      Object.assign(doc.system, {
        hidden: Boolean(raw.hidden),
        category: String(raw.category || ''),
        actions: {
          trait: String(raw.actions?.trait || ''),
          traitMod: String(raw.actions?.traitMod || ''),
          dmgMod: String(raw.actions?.dmgMod || ''),
          additional: raw.actions?.additional || {},
        },
      });
      break;

    default:
      break;
  }

  if (
    swadeType === 'weapon' ||
    swadeType === 'armor' ||
    swadeType === 'shield' ||
    swadeType === 'gear' ||
    swadeType === 'consumable'
  ) {
    applyItemAutomationMetadata(doc, raw, swadeType, options);
  }

  return doc;
}
