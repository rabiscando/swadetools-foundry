import { EQUIP_STATE, MODULE_ID, RANK_MAP, RANK_NAMES, SERVER_PRESETS } from '../constants.mjs';
import {
  collectPhysicalCurrencyItems,
  swadeToolsCoinsToNativeState,
} from '../rules/currency-engine.mjs';
import { resolveActorWeaponAmmoLinks } from '../rules/ammo-engine.mjs';
import { calculateSanityInfo, swadeToolsWealthToFoundry } from '../rules/sanity-wealth-engine.mjs';
import { convertToSwadeItem } from './item-converter.mjs';
import { mergeActorSheetAndRoot, normalizeLookupKey, normalizeRawSkills } from './item-hydrator.mjs';
import {
  appendAuthorCreditHtml,
  buildSourceFlags,
  getEquipmentRefIds,
  isMountEquipment,
  isUnskilledSkillName,
  isVehicleEquipment,
  normalizeRichHtml,
  parseDie,
  parseEquipmentPlacement,
  parseIntValue,
  parseNullableInt,
  parseNumericPrice,
  parseNumericValue,
  randomId,
  resolveEquipmentOwnerChain,
  resolveImageUrl,
  resolveUnskilledRollModifier,
  stripHtml,
} from './utils.mjs';

const ATTR_KEYS = ['agility', 'smarts', 'spirit', 'strength', 'vigor'];

const ADVANCE_TYPE_MAP = Object.freeze({
  edge: 0,
  vantagem: 0,
  power: 0,
  poder: 0,
  skill_single: 1,
  single_skill: 1,
  pericia: 1,
  skill_dual: 2,
  skills: 2,
  two_skills: 2,
  pericias: 2,
  attribute: 3,
  atributo: 3,
  hindrance: 4,
  complicacao: 4,
  'complicação': 4,
});

function resolveAdvanceType(adv) {
  const rawType = adv?.type;
  if (typeof rawType === 'number' && Number.isFinite(rawType)) {
    return Math.min(4, Math.max(0, Math.trunc(rawType)));
  }
  const str = String(rawType ?? '').trim().toLowerCase();
  if (!str) return 0;
  if (/^[0-4]$/.test(str)) return Number(str);
  if (str === 'skill') {
    return Array.isArray(adv?.skillsChanged) && adv.skillsChanged.length > 1 ? 2 : 1;
  }
  return ADVANCE_TYPE_MAP[str] ?? 0;
}

function resolveAdvanceRank(rawRank, fallbackIdx) {
  if (typeof rawRank === 'number' && Number.isFinite(rawRank)) {
    return Math.min(4, Math.max(0, Math.trunc(rawRank)));
  }
  const str = String(rawRank ?? '').trim().toLowerCase();
  if (!str) return fallbackIdx;
  if (/^[0-4]$/.test(str)) return Number(str);
  return RANK_MAP[str] ?? fallbackIdx;
}

function formatAdvanceNotes(adv) {
  return String(
    adv?.notes ||
      adv?.name ||
      adv?.text ||
      adv?.summary ||
      adv?.label ||
      adv?.edgeName ||
      adv?.powerName ||
      adv?.hindranceName ||
      adv?.attribute ||
      ''
  );
}

function normalizeCreatureSource(rawActor) {
  return mergeActorSheetAndRoot(rawActor);
}

function buildAttributes(rawAttrs = {}, rawActor = {}) {
  const out = {};
  for (const key of ATTR_KEYS) {
    const rawVal = rawAttrs[key];
    out[key] = {
      die: parseDie(rawVal, 4),
      'wild-die': { sides: 6 },
    };
    if (key === 'smarts') {
      const isAnimal =
        Boolean(rawActor.animalSmarts) ||
        Boolean(rawVal && typeof rawVal === 'object' && rawVal.animal) ||
        (typeof rawVal === 'string' && /\(a\)/i.test(rawVal));
      if (isAnimal) out[key].animal = true;
    }
  }
  return out;
}

function parseAdvances(raw) {
  const listRaw = Array.isArray(raw.advances?.list)
    ? raw.advances.list
    : Array.isArray(raw.advances)
      ? raw.advances
      : [];
  const plannedRaw = Array.isArray(raw.plannedAdvances) ? raw.plannedAdvances : [];

  const combinedInput = [
    ...listRaw.map((adv) => ({ ...adv, _planned: Boolean(adv?.planned) })),
    ...plannedRaw.map((adv) => ({ ...adv, _planned: true })),
  ];

  const usedIds = new Set();
  const list = [];
  let nonPlannedIndex = 0;

  for (let idx = 0; idx < combinedInput.length; idx++) {
    const adv = combinedInput[idx];
    if (!adv || typeof adv !== 'object') continue;
    let advId = String(adv.id || randomId(8)).trim() || randomId(8);
    if (usedIds.has(advId)) advId = `${advId}_${idx}`;
    usedIds.add(advId);

    const isPlanned = Boolean(adv._planned);
    const rankFallback = isPlanned
      ? Math.min(4, Math.floor(idx / 4))
      : Math.min(4, Math.floor(nonPlannedIndex / 4));
    if (!isPlanned) nonPlannedIndex++;

    list.push({
      type: resolveAdvanceType(adv),
      notes: formatAdvanceNotes(adv),
      sort: parseIntValue(adv.sort, idx),
      planned: isPlanned,
      id: advId,
      rank: resolveAdvanceRank(adv.rank ?? adv.stage, rankFallback),
    });
  }

  const spentCount = list.length > 0
    ? list.filter((a) => !a.planned).length
    : parseIntValue(raw.advances?.value ?? raw.advancesCount, 0, { min: 0 });
  const rankIdx = spentCount >= 16 ? 4 : spentCount >= 12 ? 3 : spentCount >= 8 ? 2 : spentCount >= 4 ? 1 : 0;

  return {
    mode: 'expanded',
    value: spentCount,
    rank: RANK_NAMES[rankIdx],
    details: String(raw.advances?.details || ''),
    list,
  };
}

function buildPowerPoints(src) {
  const rawPP = src?.powerPoints;
  const out = { general: { value: 0, max: 0 } };
  if (typeof rawPP === 'number') {
    const val = parseNumericValue(src?.currentPP ?? rawPP, rawPP);
    const max = parseNumericValue(src?.maxPP ?? rawPP, rawPP);
    out.general = { value: val, max };
    return out;
  }
  if (rawPP && typeof rawPP === 'object') {
    if ('value' in rawPP || 'max' in rawPP || 'current' in rawPP) {
      const max = parseNumericValue(src?.maxPP ?? rawPP.max ?? rawPP.value, 0);
      const val = parseNumericValue(src?.currentPP ?? rawPP.value ?? rawPP.current ?? max, 0);
      out.general = { value: val, max };
      return out;
    }
    for (const [key, entry] of Object.entries(rawPP)) {
      if (entry && typeof entry === 'object') {
        const max = parseNumericValue(entry.max ?? entry.value, 0);
        const val = parseNumericValue(entry.value ?? entry.current ?? max, 0);
        out[key] = { value: val, max };
      } else if (typeof entry === 'number') {
        out[key] = { value: entry, max: entry };
      }
    }
    return out;
  }
  if (src?.currentPP !== undefined || src?.maxPP !== undefined) {
    const max = parseNumericValue(src.maxPP ?? src.currentPP, 0);
    const val = parseNumericValue(src.currentPP ?? max, 0);
    out.general = { value: val, max };
  }
  return out;
}

export function resolveEmbeddedContainerLinks(items = []) {
  const containerByRef = new Map();
  const referencedAsContainer = new Set();

  for (const item of items) {
    const cid = item?.flags?.swadetools?.containerId;
    if (cid) referencedAsContainer.add(String(cid));
  }

  for (const item of items) {
    const sw = item?.flags?.swadetools;
    if (!sw) continue;
    const refs = [sw.instanceId, sw.swadetoolsItemId, item._id].filter(Boolean).map(String);
    const isParent = Boolean(sw.isContainer) || refs.some((r) => referencedAsContainer.has(r));
    if (!isParent) continue;
    if (!sw.isContainer) sw.isContainer = true;
    for (const r of refs) containerByRef.set(r, item);
  }

  for (const item of items) {
    const sw = item?.flags?.swadetools;
    if (!sw?.containerId) continue;
    const directParent = containerByRef.get(String(sw.containerId));
    if (!directParent) continue;

    sw.containerId = directParent._id;
    sw.containerName = directParent.name || null;

    // Walk all ancestor containers to inherit STORED state across nested containers
    const visited = new Set([item._id]);
    let cursor = directParent;
    let isInsideComfortable = false;
    const chainNames = [];
    for (let depth = 0; depth < 12 && cursor; depth += 1) {
      if (visited.has(cursor._id)) break;
      visited.add(cursor._id);
      if (cursor.name) chainNames.unshift(cursor.name);
      if (cursor.system?.equipStatus === EQUIP_STATE.STORED) {
        item.system.equipStatus = EQUIP_STATE.STORED;
      }
      if (cursor.flags?.swadetools?.isComfortable) {
        isInsideComfortable = true;
      }
      const nextId = cursor.flags?.swadetools?.containerId;
      cursor = nextId ? containerByRef.get(String(nextId)) : null;
    }
    if (chainNames.length) sw.containerPath = chainNames.join(' › ');
    if (isInsideComfortable) sw.insideComfortable = true;
  }

  return items;
}

const ARCANE_SKILL_RULES = Object.freeze([
  { pattern: /desperto\s+manifestador/, candidates: ['canalizar'], canonical: 'Canalizar' },
  { pattern: /desperto\s+imbuidor/, candidates: ['imbuir'], canonical: 'Imbuir' },
  { pattern: /desperto\s+corporal/, candidates: ['foco', 'focus'], canonical: 'Foco' },
  { pattern: /desperto/, candidates: ['fe', 'foco', 'canalizar', 'imbuir', 'faith', 'focus'], canonical: 'Fé' },
  { pattern: /milagres|clerigo|paladino|druida|oraculo|abencoado/, candidates: ['fe', 'faith'], canonical: 'Fé' },
  { pattern: /magia|mago|feiticeiro|bruxo|conjurador|necromante|alta magia/, candidates: ['conjurar', 'conjuracao', 'spellcasting', 'ocultismo'], canonical: 'Conjurar' },
  { pattern: /ciencia estranha|artifice|alquim/, candidates: ['ciencia estranha', 'ciencias estranhas', 'weird science', 'alquimia', 'alchemy', 'consertar', 'conjurar', 'conjuracao'], canonical: 'Ciência Estranha' },
  { pattern: /psionic|psion|dom|gifted/, candidates: ['psionicos', 'psionismo', 'psionics', 'foco', 'focus'], canonical: 'Foco' },
  { pattern: /bardo|musica/, candidates: ['performance', 'atuacao', 'persuasao'], canonical: 'Performance' },
  { pattern: /xaman|ritual|espiritual/, candidates: ['fe', 'ritual', 'conjurar', 'conjuracao', 'ocultismo', 'faith'], canonical: 'Fé' },
  { pattern: /huckster|mascate/, candidates: ['jogatina', 'gambling', 'conjurar', 'spellcasting'], canonical: 'Conjurar' },
  { pattern: /\bchi\b|\bki\b|artes marciais|foco/, candidates: ['foco', 'focus'], canonical: 'Foco' },
]);

const GENERIC_ARCANE_SKILL_PRIORITY = Object.freeze([
  'fe',
  'conjurar',
  'conjuracao',
  'canalizar',
  'imbuir',
  'ciencia estranha',
  'ciencias estranhas',
  'psionicos',
  'psionismo',
  'foco',
  'alquimia',
  'ocultismo',
  'ritual',
  'performance',
  'atuacao',
  'faith',
  'spellcasting',
  'weird science',
  'psionics',
  'focus',
]);

export function resolvePowerSkillForItems(powerItem, items = [], src = {}) {
  if (!powerItem || powerItem.type !== 'power') return null;
  if (String(powerItem.system?.actions?.trait || '').trim()) return null;
  if (powerItem.flags?.['swade-tools']?.skillitem) return null;

  const list = items ? Array.from(items) : [];
  const skills = list.filter((it) => it?.type === 'skill' && !isUnskilledSkillName(it));
  const findOwnedSkill = (candidateNorms = []) => {
    for (const cand of candidateNorms) {
      const hit = skills.find((s) => {
        const nameKey = normalizeLookupKey(s.name || '');
        const swidKey = normalizeLookupKey(s.system?.swid || '');
        return nameKey === cand || swidKey === cand;
      });
      if (hit?.name) return hit.name;
    }
    return null;
  };

  const matchRuleSkill = (text) => {
    const key = normalizeLookupKey(text || '');
    if (!key) return null;
    for (const rule of ARCANE_SKILL_RULES) {
      if (rule.pattern.test(key)) {
        const owned = findOwnedSkill(rule.candidates);
        if (owned) return { owned, canonical: rule.canonical };
        return { owned: null, canonical: rule.canonical };
      }
    }
    return null;
  };

  const fromPowerArcane = matchRuleSkill(powerItem.system?.arcane || '');
  if (fromPowerArcane?.owned) return fromPowerArcane.owned;

  const edges = list.filter(
    (it) =>
      it?.type === 'edge' &&
      (it.system?.isArcaneBackground || /antecedente arcano|arcane background/i.test(String(it.name || '')))
  );
  for (const edge of edges) {
    const fromEdge = matchRuleSkill(`${edge.name || ''} ${edge.system?.category || ''}`);
    if (fromEdge?.owned) return fromEdge.owned;
  }

  const fallbackOwned = findOwnedSkill(GENERIC_ARCANE_SKILL_PRIORITY);
  if (fallbackOwned) return fallbackOwned;

  const explicitActorArcaneSkill = String(src?.arcaneSkill || '').trim();
  if (explicitActorArcaneSkill) return explicitActorArcaneSkill;
  if (skills.length === 0 && fromPowerArcane?.canonical) return fromPowerArcane.canonical;
  return null;
}

export function resolveActorPowerSkillLinks(items = [], src = {}) {
  for (const item of items) {
    if (!item || item.type !== 'power') continue;
    const resolvedSkill = resolvePowerSkillForItems(item, items, src);
    if (!resolvedSkill) continue;
    item.system = item.system || {};
    item.system.actions = item.system.actions || {};
    item.system.actions.trait = resolvedSkill;
  }
  return items;
}

export function partitionActorEquipmentByOwner(src) {
  const buckets = ['weapons', 'armor', 'shields', 'gear', 'equipment'];
  const allEntries = [];
  for (const bucket of buckets) {
    const arr = src?.[bucket];
    if (!Array.isArray(arr)) continue;
    for (const entry of arr) {
      if (entry && typeof entry === 'object') {
        allEntries.push({ bucket, entry });
      }
    }
  }

  const equipByRef = new Map();
  for (const { entry } of allEntries) {
    for (const ref of getEquipmentRefIds(entry)) {
      if (!equipByRef.has(ref)) equipByRef.set(ref, entry);
    }
  }

  const hostRefMap = new Map();
  const mountVehicleEquipByName = new Map();
  const equipHostAliases = new Map();

  for (const { entry } of allEntries) {
    if (!isMountEquipment(entry) && !isVehicleEquipment(entry)) continue;
    const refs = getEquipmentRefIds(entry);
    const kind = isVehicleEquipment(entry) ? 'vehicle' : 'mount';
    const canonical = refs[0] || `eq_${normalizeLookupKey(entry.customName || entry.name)}`;
    for (const r of refs) {
      hostRefMap.set(r, { kind, hostRef: canonical });
      equipHostAliases.set(r, canonical);
    }
    const nk = normalizeLookupKey(entry.customName || entry.name);
    if (nk && !mountVehicleEquipByName.has(nk)) mountVehicleEquipByName.set(nk, entry);
  }

  const companions = Array.isArray(src?.companions) ? src.companions : [];
  for (const comp of companions) {
    if (!comp || typeof comp !== 'object') continue;
    const compTypeLower = String(comp.type || '').toLowerCase();
    const kind =
      Boolean(comp.isVehicle || comp.vehicleData) || /ve[ií]culo|vehicle/.test(compTypeLower)
        ? 'vehicle'
        : 'mount';
    const refs = [
      comp.linkedItemId,
      comp.id,
      comp._id,
      typeof comp.id === 'string' && comp.id.startsWith('companion_') ? comp.id.slice('companion_'.length) : null,
    ]
      .filter(Boolean)
      .map((v) => String(v).trim());

    const linkedByName = mountVehicleEquipByName.get(normalizeLookupKey(comp.name));
    if (linkedByName) refs.push(...getEquipmentRefIds(linkedByName));

    const uniqueRefs = Array.from(new Set(refs));
    const canonical =
      (comp.linkedItemId && equipHostAliases.get(String(comp.linkedItemId).trim())) ||
      uniqueRefs.find((r) => equipHostAliases.has(r) && equipHostAliases.get(r)) ||
      String(comp.linkedItemId || comp.id || uniqueRefs[0] || '');

    for (const r of uniqueRefs) {
      hostRefMap.set(r, { kind, hostRef: canonical });
    }
  }

  const routedByHost = new Map();
  const routedSet = new Set();
  const pcBuckets = { weapons: [], armor: [], shields: [], gear: [], equipment: [] };

  for (const { bucket, entry } of allEntries) {
    if (isMountEquipment(entry) || isVehicleEquipment(entry)) {
      pcBuckets[bucket].push(entry);
      continue;
    }
    const owner = resolveEquipmentOwnerChain(entry, equipByRef, hostRefMap);
    if ((owner.kind === 'mount' || owner.kind === 'vehicle') && owner.hostRef) {
      routedSet.add(entry);
      if (!routedByHost.has(owner.hostRef)) routedByHost.set(owner.hostRef, []);
      routedByHost.get(owner.hostRef).push(entry);
    } else {
      pcBuckets[bucket].push(entry);
    }
  }

  return {
    pcBuckets,
    routedByHost,
    routedSet,
    hostRefMap,
    equipByRef,
    mountVehicleEquipByName,
  };
}

function collectEmbeddedItems(src, options, partition = null) {
  const items = [];
  const pushList = (arr, categoryHint, extraOpts = {}) => {
    if (!Array.isArray(arr)) return;
    for (const entry of arr) {
      if (!entry) continue;
      const obj = typeof entry === 'string' ? { name: entry } : entry;
      if (!obj.name) continue;
      items.push(convertToSwadeItem(obj, categoryHint, { ...options, ...extraOpts }));
    }
  };

  const unskilledMod = resolveUnskilledRollModifier(src, options);
  const skillOptions = {
    ...options,
    unskilledPenalty: unskilledMod === 0 ? false : options.unskilledPenalty,
  };
  let seenUnskilled = false;
  for (const entry of normalizeRawSkills(src.skills)) {
    if (!entry?.name) continue;
    if (isUnskilledSkillName(entry)) {
      if (seenUnskilled) continue;
      seenUnskilled = true;
    }
    items.push(convertToSwadeItem(entry, 'skills', skillOptions));
  }
  if (!seenUnskilled) {
    items.push(
      convertToSwadeItem(
        {
          name: 'Testes Sem Perícias',
          swid: 'unskilled-attempt',
          attribute: '',
          die: { sides: 4, modifier: unskilledMod },
          isCoreSkill: false,
          _explicitUnskilledMod: true,
        },
        'skills',
        skillOptions
      )
    );
  }
  pushList(src.edges, 'edges', {
    edgeChoices: src.edgeChoices || src.sheetData?.edgeChoices || {},
  });
  pushList(src.hindrances, 'hindrances');
  pushList(src.powers, 'powers');
  pushList(src.specialAbilities || src.abilities, 'abilities');

  const part =
    partition ||
    (options?.skipCompanionRouting
      ? {
          pcBuckets: {
            weapons: Array.isArray(src.weapons) ? src.weapons : [],
            armor: Array.isArray(src.armor) ? src.armor : [],
            shields: Array.isArray(src.shields) ? src.shields : [],
            gear: Array.isArray(src.gear) ? src.gear : [],
            equipment: Array.isArray(src.equipment) ? src.equipment : [],
          },
        }
      : partitionActorEquipmentByOwner(src));
  pushList(part.pcBuckets.weapons, 'equipment', { equipped: true });
  pushList(part.pcBuckets.armor, 'equipment', { equipped: true });
  pushList(part.pcBuckets.shields, 'equipment', { equipped: true });
  pushList(part.pcBuckets.gear, 'equipment');
  pushList(part.pcBuckets.equipment, 'equipment');

  const ancestryRaw = src.ancestry || src.race;
  if (ancestryRaw) {
    const raceObj = typeof ancestryRaw === 'string' ? { name: ancestryRaw } : ancestryRaw;
    if (raceObj && typeof raceObj === 'object' && (raceObj.name || raceObj.id)) {
      items.push(convertToSwadeItem(raceObj, 'races', options));
    }
  }

  return resolveActorPowerSkillLinks(resolveActorWeaponAmmoLinks(resolveEmbeddedContainerLinks(items)), src);
}

function getWorldCurrencyConfigSafe() {
  try {
    if (globalThis.game?.settings?.settings?.has?.(`${MODULE_ID}.worldCurrencyConfig`)) {
      return globalThis.game.settings.get(MODULE_ID, 'worldCurrencyConfig');
    }
  } catch {}
  return null;
}

function getRulePhysicalCurrencyItemsSafe() {
  try {
    if (globalThis.game?.settings?.settings?.has?.(`${MODULE_ID}.rulePhysicalCurrencyItems`)) {
      return Boolean(globalThis.game.settings.get(MODULE_ID, 'rulePhysicalCurrencyItems'));
    }
  } catch {}
  return true;
}

function getRuleSanitySystemSafe() {
  try {
    if (globalThis.game?.settings?.settings?.has?.(`${MODULE_ID}.ruleSanitySystem`)) {
      return Boolean(globalThis.game.settings.get(MODULE_ID, 'ruleSanitySystem'));
    }
    const cr = globalThis.game?.settings?.settings?.has?.(`${MODULE_ID}.worldCampaignRules`)
      ? globalThis.game.settings.get(MODULE_ID, 'worldCampaignRules')
      : null;
    if (cr?.sanitySystem !== undefined) return Boolean(cr.sanitySystem);
  } catch {}
  return false;
}

function getRuleWealthSystemSafe() {
  try {
    if (globalThis.game?.settings?.settings?.has?.(`${MODULE_ID}.ruleWealthSystem`)) {
      return Boolean(globalThis.game.settings.get(MODULE_ID, 'ruleWealthSystem'));
    }
    const cr = globalThis.game?.settings?.settings?.has?.(`${MODULE_ID}.worldCampaignRules`)
      ? globalThis.game.settings.get(MODULE_ID, 'worldCampaignRules')
      : null;
    if (cr?.wealthSystem !== undefined) return Boolean(cr.wealthSystem);
  } catch {}
  return false;
}

export function convertToSwadeActor(rawActor, categoryHint = 'bestiary', options = {}) {
  const src = normalizeCreatureSource(rawActor);
  const isVehicle =
    categoryHint === 'vehicles' ||
    String(src.type || '').toLowerCase() === 'vehicle' ||
    String(src.type || '').toLowerCase() === 'veículo';

  if (isVehicle) {
    return convertVehicleActor(src, options);
  }

  const baseUrl = options.baseUrl || SERVER_PRESETS.prod;
  const roleTag = src._swadeRole || '';
  const explicitNpc =
    categoryHint === 'bestiary' ||
    src.isNpc === true ||
    src.type === 'npc' ||
    src.type === 'extra' ||
    roleTag === 'npc' ||
    roleTag === 'extra';

  const actorType = explicitNpc ? 'npc' : 'character';
  const isWildcard =
    actorType === 'character'
      ? true
      : src.wildcard === true || src.wildCard === true || src.isWildcard === true;

  const defaultImg = isWildcard
    ? 'systems/swade/assets/ui/wildcard.svg'
    : 'icons/svg/mystery-man.svg';

  const img = resolveImageUrl(src.img || src.avatar, baseUrl, defaultImg);
  const tokenImg = resolveImageUrl(
    src.prototypeToken?.texture?.src || src.tokenImg || src.img || src.avatar,
    baseUrl,
    img
  );

  const stats = src.stats || {};
  const size = parseIntValue(stats.size ?? src.size, 0);
  const paceVal = parseIntValue(src.pace?.ground ?? stats.pace ?? src.pace, 6, { min: 0 });
  const runDie = parseDie(src.pace?.running?.die ?? src.runningDie, 6).sides;
  const runMod = parseIntValue(src.pace?.running?.mod ?? src.runningMod, 0);
  const toughnessVal = parseIntValue(stats.toughness?.value ?? stats.toughness ?? src.toughness, 4);
  const armorVal = parseIntValue(stats.toughness?.armor ?? stats.armor ?? src.armor, 0);
  const parryVal = parseIntValue(stats.parry?.value ?? stats.parry ?? src.parry, 2);
  const maxWounds = parseIntValue(src.wounds?.max ?? src.maxWounds, isWildcard ? 3 : 0, { min: 0 });
  const woundsVal = parseIntValue(src.wounds?.value ?? src.wounds, 0, { min: 0 });
  const fatigueVal = parseIntValue(src.fatigue?.value ?? src.fatigue, 0, { min: 0 });
  const maxBennies = parseIntValue(src.maxBennies ?? src.bennies?.max, isWildcard ? 3 : 2, { min: 0 });
  const benniesVal = parseIntValue(src.currentBennies ?? src.bennies?.value ?? src.bennies, maxBennies, { min: 0 });

  const ancestryName =
    typeof (src.ancestry || src.race) === 'object'
      ? (src.ancestry || src.race)?.name || ''
      : String(src.ancestry || src.race || '');

  const bioRaw = src.details?.biography?.value ?? src.biography ?? src.description ?? '';
  const notesRaw = src.details?.notes ?? src.notes ?? '';
  const appearanceRaw = src.details?.appearance ?? src.appearance ?? '';
  const goalsRaw = src.details?.goals ?? src.goals ?? '';
  const cleanSource = stripHtml(src.sourceName || src.source || '');

  const flags = buildSourceFlags(src, categoryHint || actorType);
  const remoteActorId = src.id || src._id ? String(src.id || src._id) : null;
  const isLinkedSyncActor =
    categoryHint === 'characters' && Boolean(remoteActorId);

  const worldCurrencyConfig = options.worldCurrencyConfig ?? getWorldCurrencyConfigSafe() ?? src.currencyConfig ?? null;
  const nativeCoins = swadeToolsCoinsToNativeState(src, worldCurrencyConfig);
  const resolvedCurrency =
    src.coins || src.startingGold !== undefined
      ? nativeCoins.totalCurrency
      : parseNumericPrice(src.details?.currency ?? src.currency ?? src.money);

  const partition = options?.skipCompanionRouting ? null : partitionActorEquipmentByOwner(src);
  const walletStatusStr = String(src.walletStatus || 'carried').trim() || 'carried';
  const sanityInfo = calculateSanityInfo(src);
  const wealthData = swadeToolsWealthToFoundry(src);
  const includeSanityStat = Boolean(
    options.sanitySystem ??
      (getRuleSanitySystemSafe() ||
        src.sanityCurrent !== undefined ||
        src.maxSanity !== undefined ||
        String(src.setting || '').toLowerCase() === 'sombras-de-cthulhu')
  );

  Object.assign(flags.swadetools, {
    syncEnabled: options.syncEnabled !== undefined ? Boolean(options.syncEnabled && isLinkedSyncActor) : isLinkedSyncActor,
    actorId: isLinkedSyncActor ? remoteActorId : null,
    remoteUpdatedAt: isLinkedSyncActor ? (src.updatedAt || null) : null,
    campaignId: src.campaignId ? String(src.campaignId) : null,
    ownerUsername: src.ownerUsername ? String(src.ownerUsername) : null,
    role: src._swadeRole || (actorType === 'character' ? 'character' : 'npc'),
    activeSources: Array.isArray(src.activeSources) ? [...src.activeSources] : [],
    bankBalance: src.bankBalance && typeof src.bankBalance === 'object' ? { ...src.bankBalance } : {},
    walletStatus: walletStatusStr,
    wealthDie: wealthData.wealthDieStr,
    sanityCurrent: sanityInfo.current,
    maxSanity: sanityInfo.max,
    sanityMaxAdjustment: sanityInfo.manualAdjustment,
    occultSanityPenalty: sanityInfo.occultAdvancePenalty,
    ...(src.coins || src.startingGold !== undefined || worldCurrencyConfig
      ? { coins: { ...nativeCoins.coins } }
      : {}),
    rawAdvances: Array.isArray(src.advances?.list)
      ? src.advances.list
      : Array.isArray(src.advances)
        ? src.advances
        : [],
    rawPlannedAdvances: Array.isArray(src.plannedAdvances) ? src.plannedAdvances : [],
    companions: Array.isArray(src.companions) ? src.companions : [],
    ...(src.veteranoResult || src.sheetData?.veteranoResult
      ? { veteranoResult: src.veteranoResult || src.sheetData?.veteranoResult }
      : {}),
    ...(src.veteranoMundoSombrioResult || src.sheetData?.veteranoMundoSombrioResult
      ? { veteranoMundoSombrioResult: src.veteranoMundoSombrioResult || src.sheetData?.veteranoMundoSombrioResult }
      : {}),
    ...(src.oracleMystery || src.sheetData?.oracleMystery
      ? { oracleMystery: src.oracleMystery || src.sheetData?.oracleMystery }
      : {}),
    ...(src.meioElfoChoice || src.sheetData?.meioElfoChoice
      ? { meioElfoChoice: src.meioElfoChoice || src.sheetData?.meioElfoChoice }
      : {}),
    ...(src.raceChoice || src.sheetData?.raceChoice
      ? { raceChoice: src.raceChoice || src.sheetData?.raceChoice }
      : {}),
    ...(src.edgeChoices || src.sheetData?.edgeChoices
      ? { edgeChoices: src.edgeChoices || src.sheetData?.edgeChoices }
      : {}),
    ...(Array.isArray(src.summonTags) && src.summonTags.length ? { summonTags: src.summonTags } : {}),
  });

  const embeddedItems = collectEmbeddedItems(src, options, partition);
  const wealthSystemActive = options.wealthSystem ?? getRuleWealthSystemSafe();
  const usePhysicalCoins = !wealthSystemActive && (options.usePhysicalCoins ?? getRulePhysicalCurrencyItemsSafe());
  if ((actorType === 'character' || actorType === 'npc') && !wealthSystemActive) {
    const walletPlacement = parseEquipmentPlacement({ status: walletStatusStr });
    const walletOwner = partition
      ? resolveEquipmentOwnerChain({ status: walletStatusStr }, partition.equipByRef, partition.hostRefMap)
      : {
          kind: walletPlacement.kind === 'mount' || walletPlacement.kind === 'vehicle' ? walletPlacement.kind : 'pc',
          hostRef: walletPlacement.parentRef || null,
        };
    if (walletOwner.kind === 'pc') {
      const isWalletStored = walletStatusStr.toLowerCase() === 'stored';
      const physicalCoinItems = collectPhysicalCurrencyItems(nativeCoins.coins, worldCurrencyConfig, {
        usePhysicalCoins,
        containerId: walletPlacement.kind === 'container' ? (walletPlacement.parentRef || '') : '',
        equipStatus: isWalletStored ? EQUIP_STATE.STORED : EQUIP_STATE.CARRIED,
        walletStatus: walletStatusStr,
      });
      if (physicalCoinItems.length > 0) {
        for (const coinItem of physicalCoinItems) {
          embeddedItems.push(coinItem);
        }
        resolveEmbeddedContainerLinks(embeddedItems);
      }
    }
  }
  const powerPoints = buildPowerPoints(src);
  for (const it of embeddedItems) {
    if (it.type !== 'power') continue;
    const arcaneKey = String(it.system?.arcane || '').trim();
    if (arcaneKey && !powerPoints[arcaneKey]) {
      powerPoints[arcaneKey] = {
        value: powerPoints.general?.value ?? 0,
        max: powerPoints.general?.max ?? 0,
      };
    }
  }

  const skillsOnly = embeddedItems.filter((it) => it.type === 'skill');
  const hasFightingEn = skillsOnly.some((s) => s.system?.swid === 'fighting');
  const fightingPt = skillsOnly.find((s) => s.system?.swid === 'lutar' || s.system?.swid === 'brigar');
  const resolvedParrySwid = String(
    src.details?.parryBaseSwid || (!hasFightingEn && fightingPt ? fightingPt.system.swid : '')
  );

  const doc = {
    _id: randomId(),
    name: src.name || 'Personagem Sem Nome',
    type: actorType,
    img,
    system: {
      attributes: buildAttributes(src.attributes, src),
      pace: {
        base: 'ground',
        ground: paceVal,
        fly: parseNullableInt(src.pace?.fly, { min: 0 }),
        swim: parseNullableInt(src.pace?.swim, { min: 0 }),
        burrow: parseNullableInt(src.pace?.burrow, { min: 0 }),
        running: { die: runDie, mod: runMod },
      },
      stats: {
        size,
        toughness: {
          value: toughnessVal,
          armor: armorVal,
          modifier: parseIntValue(stats.toughness?.modifier, 0),
        },
        parry: {
          value: parryVal,
          shield: parseIntValue(stats.parry?.shield, 0),
          modifier: parseIntValue(stats.parry?.modifier, 0),
        },
      },
      details: {
        autoCalcToughness: src.details?.autoCalcToughness ?? (categoryHint !== 'bestiary'),
        autoCalcParry: src.details?.autoCalcParry ?? true,
        parryBaseSwid: resolvedParrySwid,
        archetype: String(src.concept || src.details?.archetype || ''),
        appearance: normalizeRichHtml(appearanceRaw, options),
        notes: normalizeRichHtml(notesRaw, options),
        goals: normalizeRichHtml(goalsRaw, options),
        biography: {
          value:
            categoryHint === 'characters'
              ? normalizeRichHtml(bioRaw, options)
              : appendAuthorCreditHtml(normalizeRichHtml(bioRaw, options), src),
        },
        species: { name: ancestryName },
        currency: resolvedCurrency,
        wealth: {
          die: wealthData.die,
          modifier: wealthData.modifier,
          'wild-die': wealthData['wild-die'],
        },
      },
      ...(includeSanityStat
        ? {
            additionalStats: {
              ...(src.additionalStats && typeof src.additionalStats === 'object' ? src.additionalStats : {}),
              sanity: {
                label: 'Sanidade',
                dtype: 'Number',
                hasMaxValue: true,
                value: sanityInfo.current,
                max: sanityInfo.max,
              },
            },
          }
        : {}),
      powerPoints,
      bennies: { value: benniesVal, max: maxBennies },
      wounds: { value: woundsVal, max: maxWounds, ignored: 0 },
      fatigue: { value: fatigueVal, max: 2, ignored: 0 },
      advances: parseAdvances(src),
    },
    prototypeToken: {
      name: src.name || 'Token',
      texture: { src: tokenImg },
      actorLink: actorType === 'character' || isWildcard,
      disposition: actorType === 'character' ? 1 : -1,
    },
    items: embeddedItems,
    effects: [],
    folder: null,
    flags,
  };

  if (actorType === 'npc') {
    doc.system.wildcard = isWildcard;
  }

  return doc;
}

function parseTopSpeed(rawSpeed) {
  if (rawSpeed && typeof rawSpeed === 'object') {
    return {
      value: parseNumericValue(rawSpeed.value, 0),
      unit: String(rawSpeed.unit || ''),
    };
  }
  const str = String(rawSpeed ?? '').trim();
  if (!str || str === '-' || str === '—') return { value: 0, unit: '' };
  const match = str.match(/^(\d+(?:[.,]\d+)?)\s*(.*)$/);
  if (!match) return { value: 0, unit: str };
  return {
    value: Number(match[1].replace(',', '.')) || 0,
    unit: (match[2] || '').trim(),
  };
}

function parseVehicleToughness(raw) {
  if (raw.toughness && typeof raw.toughness === 'object') {
    return {
      total: parseNumericValue(raw.toughness.total ?? raw.toughness.value, 0),
      armor: parseNumericValue(raw.toughness.armor ?? raw.armor, 0),
    };
  }
  const str = String(raw.toughness ?? '');
  const armorMatch = str.match(/\((\d+)\)/);
  const total = parseNumericValue(raw.toughnessVal ?? str, 4);
  const armor = armorMatch ? parseInt(armorMatch[1], 10) || 0 : parseNumericValue(raw.armor, 0);
  return { total, armor };
}

function parseCrewCounts(crewStr) {
  const str = String(crewStr ?? '1').trim();
  const plusMatch = str.match(/(\d+)\s*\+\s*(\d+)/);
  if (plusMatch) {
    return {
      required: parseInt(plusMatch[1], 10) || 1,
      optional: parseInt(plusMatch[2], 10) || 0,
    };
  }
  return {
    required: Math.max(1, parseNumericValue(str, 1)),
    optional: 0,
  };
}

function inferDriverSkill(raw) {
  const typeText = `${raw.type || ''} ${raw.category || ''} ${raw.subCategory || ''} ${raw.name || ''}`.toLowerCase();
  if (/aeronave|avi[aã]o|helic[oó]ptero|nave|ca[cç]a|jato|dirig[ií]vel/.test(typeText)) {
    return 'Pilotar';
  }
  if (/embarca|navio|barco|lancha|submarino|iate/.test(typeText)) {
    return 'Navegação';
  }
  return 'Dirigir';
}

export function convertVehicleActor(raw, options = {}) {
  const baseUrl = options.baseUrl || SERVER_PRESETS.prod;
  const img = resolveImageUrl(raw.img || raw.image, baseUrl, 'icons/svg/direction.svg');
  const topspeed = parseTopSpeed(raw.topspeed ?? raw.topSpeed ?? raw.speed);
  const toughness = parseVehicleToughness(raw);
  const crewCounts = parseCrewCounts(raw.crew);

  const descParts = [];
  if (raw.description) descParts.push(normalizeRichHtml(raw.description, options));
  if (raw.notes) descParts.push(`<p>${stripHtml(raw.notes)}</p>`);
  if (typeof raw.weapons === 'string' && raw.weapons.trim()) {
    descParts.push(`<p><strong>Armamentos:</strong> ${raw.weapons.trim()}</p>`);
  }

  const embeddedWeapons = Array.isArray(raw.weapons)
    ? raw.weapons.map((w) => convertToSwadeItem({ ...w, isVehicular: true }, 'equipment', { ...options, equipped: true }))
    : [];
  const embeddedCargo = Array.isArray(raw.equipment)
    ? raw.equipment
        .filter((e) => e && typeof e === 'object' && (e.name || e.customName))
        .map((e) => convertToSwadeItem(e, 'equipment', { ...options, equipped: false }))
    : [];
  const vehicleItems = resolveEmbeddedContainerLinks([...embeddedWeapons, ...embeddedCargo]);

  return {
    _id: randomId(),
    name: raw.name || 'Veículo Sem Nome',
    type: 'vehicle',
    img,
    system: {
      size: parseIntValue(raw.size, 0),
      classification: String(raw.subCategory || raw.category || raw.type || ''),
      handling: parseIntValue(raw.handling, 0),
      cost: parseNumericPrice(raw.price ?? raw.cost),
      topspeed: { ...topspeed, value: Math.max(0, parseNumericValue(topspeed.value, 0)) },
      toughness,
      wounds: { value: 0, max: 3, ignored: 0 },
      crew: {
        required: { max: parseIntValue(crewCounts.required, 1, { min: 0 }) },
        optional: { value: 0, max: parseIntValue(crewCounts.optional, 0, { min: 0 }) },
        members: [],
      },
      driver: {
        skill: inferDriverSkill(raw),
        skillAlternative: '',
      },
      description: appendAuthorCreditHtml(descParts.join('\n'), raw),
    },
    prototypeToken: {
      name: raw.name || 'Veículo',
      texture: { src: img },
      actorLink: false,
      disposition: 0,
    },
    items: vehicleItems,
    effects: [],
    folder: null,
    flags: buildSourceFlags(raw, 'vehicles'),
  };
}

export function convertCompanionToSwadeActor(comp, ownerActorRaw = null, options = {}) {
  if (!comp || typeof comp !== 'object') return null;
  const ownerSrc = ownerActorRaw ? mergeActorSheetAndRoot(ownerActorRaw) : null;
  const ownerId = ownerSrc?.id || ownerSrc?._id || comp.ownerActorId || '';
  const ownerName = ownerSrc?.name || '';
  const compId = String(comp.id || comp._id || `${ownerId || 'comp'}_${comp.name || 'aliado'}`);

  const partition = ownerSrc ? partitionActorEquipmentByOwner(ownerSrc) : null;
  const compRefs = [
    comp.linkedItemId,
    comp.id,
    comp._id,
    typeof comp.id === 'string' && comp.id.startsWith('companion_') ? comp.id.slice('companion_'.length) : null,
  ]
    .filter(Boolean)
    .map((v) => String(v).trim());

  const linkedEquip =
    (comp.linkedItemId ? partition?.equipByRef?.get(String(comp.linkedItemId).trim()) : null) ||
    compRefs.map((r) => partition?.equipByRef?.get(r)).find(Boolean) ||
    partition?.mountVehicleEquipByName?.get(normalizeLookupKey(comp.name)) ||
    null;

  if (linkedEquip) {
    compRefs.push(...getEquipmentRefIds(linkedEquip));
  }

  let canonicalHostRef = null;
  for (const r of compRefs) {
    const hit = partition?.hostRefMap?.get(r);
    if (hit?.hostRef) {
      canonicalHostRef = hit.hostRef;
      break;
    }
  }
  const assignedEquipment =
    (canonicalHostRef && partition?.routedByHost?.get(canonicalHostRef)) ||
    compRefs.map((r) => partition?.routedByHost?.get(r)).find(Boolean) ||
    [];

  const typeLower = String(comp.type || '').toLowerCase();
  const isVehicle =
    Boolean(comp.isVehicle || comp.vehicleData) ||
    /ve[ií]culo|vehicle/.test(typeLower) ||
    Boolean(linkedEquip && isVehicleEquipment(linkedEquip));

  const resolvedImg =
    comp.customImg ||
    linkedEquip?.customImg ||
    comp.img ||
    linkedEquip?.img ||
    comp.bestiaryData?.img ||
    comp.vehicleData?.img ||
    undefined;

  const markInnate = (arr) =>
    Array.isArray(arr)
      ? arr.filter(Boolean).map((entry) => (typeof entry === 'string' ? { name: entry, _companionInnate: true } : { ...entry, _companionInnate: true }))
      : [];

  const ownerWalletStatus = String(ownerSrc?.walletStatus || '').trim();
  const compRefSet = new Set([...compRefs, ...(canonicalHostRef ? [canonicalHostRef] : [])].map(String));
  const walletPlacement = parseEquipmentPlacement({ status: ownerWalletStatus });
  const walletOwner = ownerWalletStatus && partition
    ? resolveEquipmentOwnerChain({ status: ownerWalletStatus }, partition.equipByRef, partition.hostRefMap)
    : null;
  const walletOnThisCompanion =
    Boolean(walletOwner) &&
    walletOwner.kind === (isVehicle ? 'vehicle' : 'mount') &&
    Boolean(walletOwner.hostRef && compRefSet.has(String(walletOwner.hostRef)));

  const ownerWorldCurrencyConfig =
    options.worldCurrencyConfig ?? getWorldCurrencyConfigSafe() ?? ownerSrc?.currencyConfig ?? null;
  const ownerUsePhysicalCoins = options.usePhysicalCoins ?? getRulePhysicalCurrencyItemsSafe();
  const buildCompanionCoinItems = () => {
    if (!walletOnThisCompanion || !ownerSrc) return { coinItems: [], nativeCoins: null };
    const ownerNativeCoins = swadeToolsCoinsToNativeState(ownerSrc, ownerWorldCurrencyConfig);
    const coinItems = collectPhysicalCurrencyItems(ownerNativeCoins.coins, ownerWorldCurrencyConfig, {
      usePhysicalCoins: ownerUsePhysicalCoins,
      containerId: walletPlacement.kind === 'container' ? (walletPlacement.parentRef || '') : '',
      equipStatus: EQUIP_STATE.CARRIED,
      walletStatus: ownerWalletStatus,
    });
    return { coinItems, nativeCoins: ownerNativeCoins };
  };

  if (isVehicle) {
    const baseVeh = comp.vehicleData && typeof comp.vehicleData === 'object' ? comp.vehicleData : {};
    const vehWeapons = Array.isArray(baseVeh.weapons) ? baseVeh.weapons : comp.weapons;
    const vehSource = {
      ...baseVeh,
      ...comp,
      weapons: Array.isArray(vehWeapons) ? markInnate(vehWeapons) : vehWeapons,
      equipment: [...markInnate(baseVeh.equipment), ...assignedEquipment],
      id: compId,
      name: comp.name || baseVeh.name || linkedEquip?.customName || linkedEquip?.name || 'Veículo',
      img: resolvedImg || baseVeh.img,
      description: comp.description || linkedEquip?.description || baseVeh.description || '',
    };
    const vehDoc = convertVehicleActor(vehSource, options);
    const { coinItems: vehCoinItems, nativeCoins: vehCoins } = buildCompanionCoinItems();
    if (vehCoinItems.length > 0) {
      vehDoc.items.push(...vehCoinItems);
      resolveEmbeddedContainerLinks(vehDoc.items);
    }
    vehDoc.prototypeToken.actorLink = true;
    vehDoc.prototypeToken.disposition = 1;
    Object.assign(vehDoc.flags[MODULE_ID], {
      sourceId: compId,
      category: 'companions',
      companionId: compId,
      companionOfActorId: ownerId ? String(ownerId) : null,
      companionOwnerName: ownerName,
      linkedItemId: comp.linkedItemId ? String(comp.linkedItemId) : (linkedEquip ? getEquipmentRefIds(linkedEquip)[0] : null),
      syncEnabled: false,
      actorId: null,
      ...(vehCoins ? { coins: { ...vehCoins.coins }, walletStatus: ownerWalletStatus } : {}),
    });
    return vehDoc;
  }

  const base = comp.bestiaryData && typeof comp.bestiaryData === 'object'
    ? { ...comp.bestiaryData }
    : {};

  const pickArr = (primary, fallback) =>
    Array.isArray(primary) && primary.length ? primary : (Array.isArray(fallback) ? fallback : []);

  const npcSource = {
    ...base,
    id: compId,
    name: comp.name || base.name || linkedEquip?.customName || linkedEquip?.name || 'Aliado / Montaria',
    type: 'npc',
    isNpc: true,
    wildcard: Boolean(comp.isWildCard ?? comp.wildcard ?? base.wildcard ?? false),
    img: resolvedImg || base.img,
    attributes:
      comp.attributes && Object.keys(comp.attributes).length
        ? comp.attributes
        : (base.attributes || {}),
    skills: pickArr(normalizeRawSkills(comp.skills), normalizeRawSkills(base.skills)),
    edges: pickArr(comp.edges, base.edges),
    hindrances: pickArr(comp.hindrances, base.hindrances),
    specialAbilities: pickArr(comp.specialAbilities, base.specialAbilities || base.abilities),
    weapons: markInnate(pickArr(comp.weapons, base.weapons)),
    equipment: [...markInnate(pickArr(comp.equipment, base.equipment)), ...assignedEquipment],
    powers: pickArr(comp.powers, base.powers),
    pace: comp.pace ?? base.stats?.pace ?? base.pace ?? 6,
    stats: {
      ...(base.stats || {}),
      size: comp.size ?? base.stats?.size ?? base.size ?? 0,
      parry: comp.parry ?? base.stats?.parry ?? base.parry ?? 2,
      toughness: comp.toughness ?? base.stats?.toughness ?? base.toughness ?? 4,
      armor: comp.armor ?? base.stats?.armor ?? base.armor ?? 0,
    },
    wounds: comp.wounds ?? base.wounds ?? 0,
    fatigue: comp.fatigue ?? base.fatigue ?? 0,
    maxPP: comp.maxPowerPoints ?? base.maxPP ?? 0,
    currentPP: comp.powerPoints ?? comp.maxPowerPoints ?? base.currentPP ?? 0,
    notes: comp.notes || base.notes || linkedEquip?.notes || '',
    description: comp.description || base.description || linkedEquip?.description || comp.notes || '',
  };

  const doc = convertToSwadeActor(npcSource, 'bestiary', {
    ...options,
    syncEnabled: false,
    skipCompanionRouting: true,
  });
  const { coinItems: compCoinItems, nativeCoins: compCoins } = buildCompanionCoinItems();
  if (compCoinItems.length > 0) {
    doc.items.push(...compCoinItems);
    resolveEmbeddedContainerLinks(doc.items);
  }
  if (compCoins) {
    doc.system.details.currency = compCoins.totalCurrency;
  }
  doc.prototypeToken.actorLink = true;
  doc.prototypeToken.disposition = 1;
  Object.assign(doc.flags[MODULE_ID], {
    sourceId: compId,
    category: 'companions',
    companionId: compId,
    companionOfActorId: ownerId ? String(ownerId) : null,
    companionOwnerName: ownerName,
    linkedItemId: comp.linkedItemId ? String(comp.linkedItemId) : (linkedEquip ? getEquipmentRefIds(linkedEquip)[0] : null),
    syncEnabled: false,
    actorId: null,
    ...(compCoins ? { coins: { ...compCoins.coins }, walletStatus: ownerWalletStatus } : {}),
  });
  return doc;
}
