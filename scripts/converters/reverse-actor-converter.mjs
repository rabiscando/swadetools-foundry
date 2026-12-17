import { EQUIP_STATE, MODULE_ID, SERVER_PRESETS } from '../constants.mjs';
import {
  isCurrencyPhysicalItem,
  nativeActorCoinsToSwadeTools,
  normalizeCoinMapToWorld,
} from '../rules/currency-engine.mjs';
import {
  calculateSanityInfo,
  foundryWealthToSwadeTools,
  swadeToolsWealthToFoundry,
} from '../rules/sanity-wealth-engine.mjs';
import { mergeActorSheetAndRoot, normalizeLookupKey, normalizeRawSkills } from './item-hydrator.mjs';
import {
  getEquipmentRefIds,
  isMountEquipment,
  isUnskilledSkillName,
  isVehicleEquipment,
  parseDie,
  parseEquipmentPlacement,
  parseNumericPrice,
  parseNumericValue,
  resolveEquipmentOwnerChain,
  stripAuthorCreditHtml,
  stripHtml,
} from './utils.mjs';

function getWorldCurrencyConfigSafe() {
  try {
    if (globalThis.game?.settings?.settings?.has?.(`${MODULE_ID}.worldCurrencyConfig`)) {
      return globalThis.game.settings.get(MODULE_ID, 'worldCurrencyConfig');
    }
  } catch {}
  return null;
}

const ATTR_KEYS = ['agility', 'smarts', 'spirit', 'strength', 'vigor'];

export function formatDieString(die, fallbackSides = 4) {
  const parsed = parseDie(die, fallbackSides);
  const mod = Number(parsed.modifier || 0);
  if (mod > 0) return `d${parsed.sides}+${mod}`;
  if (mod < 0) return `d${parsed.sides}${mod}`;
  return `d${parsed.sides}`;
}

export function stripBaseUrlFromImg(img, baseUrl = '') {
  const raw = String(img || '').trim();
  if (!raw) return '';
  const candidates = [
    baseUrl,
    SERVER_PRESETS.prod,
    SERVER_PRESETS.local,
    'http://localhost:3031',
    'http://127.0.0.1:3030',
    'http://127.0.0.1:3031',
  ]
    .filter(Boolean)
    .map((b) => String(b).replace(/\/+$/, ''));
  for (const normalizedBase of candidates) {
    if (raw.startsWith(`${normalizedBase}/`)) {
      return raw.slice(normalizedBase.length + 1);
    }
  }
  return raw;
}

export function mapEquipStatusToSwadeTools(equipStatus) {
  const state = Number(equipStatus);
  if (state === EQUIP_STATE.STORED) return 'stored';
  if (state === EQUIP_STATE.MAIN_HAND) return 'mainHand';
  if (state === EQUIP_STATE.OFF_HAND) return 'offHand';
  if (state === EQUIP_STATE.TWO_HANDS) return 'twoHands';
  if (state === EQUIP_STATE.EQUIPPED) return 'equipped';
  return 'carried';
}

function locationsToCoverage(locations) {
  if (!locations || typeof locations !== 'object') return undefined;
  const out = [];
  if (locations.head) out.push('head');
  if (locations.torso) out.push('torso');
  if (locations.arms) out.push('arms');
  if (locations.legs) out.push('legs');
  return out.length ? out : undefined;
}

const REVERSE_ADVANCE_TYPE = Object.freeze({
  0: 'edge',
  1: 'skill_single',
  2: 'skill_dual',
  3: 'attribute',
  4: 'hindrance',
});

function buildRawAdvanceLookup(flags, baseRemote) {
  const byId = new Map();
  const sources = [
    ...(Array.isArray(flags?.rawAdvances) ? flags.rawAdvances : []),
    ...(Array.isArray(flags?.rawPlannedAdvances) ? flags.rawPlannedAdvances : []),
    ...(Array.isArray(baseRemote?.advances) ? baseRemote.advances : []),
    ...(Array.isArray(baseRemote?.plannedAdvances) ? baseRemote.plannedAdvances : []),
  ];
  for (const adv of sources) {
    if (adv && typeof adv === 'object' && adv.id && !byId.has(String(adv.id))) {
      byId.set(String(adv.id), adv);
    }
  }
  return byId;
}

function reverseMapAdvances(sysAdvances, flags, baseRemote) {
  const rawList = toArray(sysAdvances?.list);
  const byId = buildRawAdvanceLookup(flags, baseRemote);
  const advances = [];
  const plannedAdvances = [];

  for (const adv of rawList) {
    if (!adv || typeof adv !== 'object') continue;
    const orig = adv.id ? byId.get(String(adv.id)) : null;
    const mappedType =
      typeof adv.type === 'number'
        ? REVERSE_ADVANCE_TYPE[adv.type] || 'edge'
        : String(adv.type || 'edge');

    const entry = orig
      ? {
          ...orig,
          id: adv.id || orig.id,
          name: stripHtml(adv.notes || '') || orig.name,
        }
      : {
          id: adv.id || undefined,
          type: mappedType,
          name: stripHtml(adv.notes || '') || 'Avanço',
        };

    if (adv.planned) plannedAdvances.push(entry);
    else advances.push(entry);
  }

  return { advances, plannedAdvances };
}

function toArray(collection) {
  if (!collection) return [];
  if (Array.isArray(collection)) return collection;
  if (Array.isArray(collection.contents)) return collection.contents;
  if (typeof collection[Symbol.iterator] === 'function') return Array.from(collection);
  return [];
}

function buildReverseItemBase(item, { baseUrl = '' } = {}) {
  const flags = item?.flags?.swadetools || {};
  const sys = item?.system || {};
  const swadetoolsItemId = flags.swadetoolsItemId || (flags.sourceId && flags.source ? flags.sourceId : null);
  const source = flags.source && flags.source !== 'custom' ? flags.source : swadetoolsItemId ? undefined : 'homebrew';
  const baseName = flags.baseName || item.name;
  const hasCustomName = Boolean(flags.baseName && item.name && item.name !== flags.baseName);
  const isCustom = !swadetoolsItemId || source === 'homebrew';
  const cleanImg = stripBaseUrlFromImg(item.img, baseUrl);

  const obj = {
    id: swadetoolsItemId || undefined,
    _id: swadetoolsItemId || undefined,
    instanceId: flags.instanceId || item._id || item.id || undefined,
    source: source || undefined,
    name: baseName,
    customName: hasCustomName ? item.name : flags.customName || undefined,
    notes: sys.notes || undefined,
  };

  if (isCustom) {
    obj.isCustom = true;
    obj.description = stripAuthorCreditHtml(sys.description || '');
    if (cleanImg) obj.img = cleanImg;
  } else if (cleanImg && !cleanImg.startsWith('systems/swade/')) {
    obj.customImg = cleanImg;
  }

  return { obj, sys, flags, isCustom };
}

export function reverseMapItem(item, options = {}) {
  const { obj, sys, flags, isCustom } = buildReverseItemBase(item, options);
  const type = item.type;

  switch (type) {
    case 'skill': {
      if (isUnskilledSkillName(item) || String(sys.swid || '').toLowerCase() === 'unskilled-attempt') {
        const mod = parseDie(sys.die, 4).modifier;
        return {
          id: obj.id,
          source: obj.source,
          name: 'Testes Sem Perícias',
          die: formatDieString({ sides: 4, modifier: mod }, 4),
          attribute: '',
        };
      }
      return {
        id: obj.id,
        source: obj.source,
        name: item.name || obj.name,
        die: formatDieString(sys.die, 4),
        attribute: sys.attribute || undefined,
      };
    }

    case 'edge':
      return {
        ...obj,
        name: item.name || obj.name,
        category: sys.category || undefined,
        isArcaneBackground: sys.isArcaneBackground || undefined,
        ...(flags.edgeChoice ? { edgeChoice: flags.edgeChoice } : {}),
        ...(flags.veteranoResult ? { veteranoResult: flags.veteranoResult } : {}),
        ...(flags.veteranoMundoSombrioResult ? { veteranoMundoSombrioResult: flags.veteranoMundoSombrioResult } : {}),
      };

    case 'hindrance': {
      const isMajor = sys.major === true || sys.severity === 'major';
      const sevStr = isMajor ? 'Maior' : 'Menor';
      return {
        ...obj,
        name: item.name || obj.name,
        major: isMajor,
        type: sevStr,
        severity: sevStr,
        ...(flags.fromVeteran ? { fromVeteran: true } : {}),
        ...(flags.permanent ? { permanent: true } : {}),
        ...(flags.noCreationPoints ? { noCreationPoints: true } : {}),
        ...(flags.sourceEdgeName ? { sourceEdgeName: flags.sourceEdgeName } : {}),
      };
    }

    case 'power':
      return {
        ...obj,
        name: item.name || obj.name,
        pp: sys.pp ?? undefined,
        range: sys.range || undefined,
        duration: sys.duration || undefined,
        damage: sys.damage || undefined,
        trapping: sys.trapping || undefined,
        customTrapping: sys.trapping || flags.customTrapping || undefined,
        arcaneSkill: sys.actions?.trait || flags.customSkill || undefined,
        arcane: sys.arcane || undefined,
        rank: sys.rank || undefined,
      };

    case 'ancestry':
      return {
        id: obj.id,
        source: obj.source,
        name: item.name || obj.name,
        ...(isCustom ? { isCustom: true, description: stripAuthorCreditHtml(sys.description || '') } : {}),
      };

    case 'ability':
      return {
        ...obj,
        name: item.name || obj.name,
        subtype: sys.subtype || 'special',
        grantsPowers: Boolean(sys.grantsPowers),
        description: stripAuthorCreditHtml(sys.description || '') || undefined,
      };

    case 'weapon':
    case 'armor':
    case 'shield':
    case 'gear':
    case 'consumable': {
      let status = mapEquipStatusToSwadeTools(sys.equipStatus);
      if (status === 'mainHand' && String(flags.status || '').toLowerCase() === 'equipped') {
        status = 'equipped';
      }
      if (options.forcedPlacementStatus && !flags.containerId) {
        status = options.forcedPlacementStatus;
      } else if (flags.containerId) {
        const containerItem = options.containerLookup?.get?.(String(flags.containerId));
        const containerRef =
          containerItem?.flags?.swadetools?.instanceId ||
          containerItem?.id ||
          containerItem?._id ||
          flags.containerId;
        status = `container_${containerRef}`;
      } else if (flags.mountId && !options.ignoreDirectHostFlag) {
        status = `mount_${flags.mountId}`;
      } else if (flags.vehicleId && !options.ignoreDirectHostFlag) {
        status = `vehicle_${flags.vehicleId}`;
      } else if (flags.isMount || flags.isVehicle) {
        status = flags.status || 'carried';
      }
      const batchSize = Number(flags.batchSize) || 1;
      const eq = {
        ...obj,
        type,
        quantity: parseNumericValue(sys.quantity, 1),
        status,
        weight: Number((parseNumericValue(sys.weight, 0) * batchSize).toFixed(4)),
        price: parseNumericPrice(sys.price),
      };

      if (batchSize > 1) eq.batchSize = batchSize;
      if (flags.isContainer) eq.isContainer = true;
      if (flags.isComfortable) eq.isComfortable = true;
      if (flags.isMount) eq.isMount = true;
      if (flags.isVehicle) eq.isVehicle = true;
      if (flags.bestiaryLink) eq.bestiaryLink = flags.bestiaryLink;
      if (flags.vehicleLink) eq.vehicleLink = flags.vehicleLink;
      if (flags.ammoDie) eq.ammoDie = flags.ammoDie;
      if (type === 'gear' && sys.isAmmo) eq.isAmmo = true;

      if (type === 'weapon') {
        eq.damage = sys.damage || undefined;
        eq.range = sys.range || undefined;
        eq.rof = sys.rof ?? undefined;
        eq.ap = sys.ap ?? undefined;
        eq.parry = sys.parry ?? undefined;
        eq.minStr = sys.minStr || undefined;
        eq.shots = sys.shots ?? undefined;
        eq.currentShots = sys.currentShots ?? undefined;
        eq.ammo = sys.ammo || undefined;
        if (sys.reloadType) eq.reloadType = sys.reloadType;
        if (flags.linkedAmmoId) eq.linkedAmmoId = flags.linkedAmmoId;
        if (flags.caliber) eq.caliber = flags.caliber;
      } else if (type === 'armor') {
        eq.armor = sys.armor ?? undefined;
        eq.toughness = sys.toughness ?? undefined;
        eq.minStr = sys.minStr || undefined;
        eq.coverage = locationsToCoverage(sys.locations);
      } else if (type === 'shield') {
        eq.parry = sys.parry ?? undefined;
        eq.cover = sys.cover ?? undefined;
        eq.minStr = sys.minStr || undefined;
      }

      if (sys.isArcaneDevice || flags.isArcaneDevice) {
        eq.isArcaneDevice = true;
        eq.devicePP = sys.powerPoints?.value ?? flags.devicePP ?? 0;
        eq.deviceMaxPP = sys.powerPoints?.max ?? flags.deviceMaxPP ?? eq.devicePP;
        if (flags.powerName) eq.powerName = flags.powerName;
        if (flags.arcaneSkill) eq.arcaneSkill = flags.arcaneSkill;
      }

      return eq;
    }

    default:
      return null;
  }
}

export function convertFoundryActorToSwadeTools(actor, baseRemote = {}, options = {}) {
  if (!actor) return null;
  const sys = actor.system || {};
  const flags = actor.flags?.swadetools || {};
  const baseUrl = options.baseUrl || '';

  const attributes = {};
  for (const key of ATTR_KEYS) {
    attributes[key] = formatDieString(sys.attributes?.[key]?.die, 4);
  }

  const items = toArray(actor.items);
  const containerLookup = new Map();
  for (const it of items) {
    const k = it.id || it._id;
    if (k) containerLookup.set(String(k), it);
    const inst = it.flags?.swadetools?.instanceId;
    if (inst) containerLookup.set(String(inst), it);
  }

  const skills = [];
  const edges = [];
  const edgeChoices = {};
  const hindrances = [];
  const powers = [];
  const equipment = [];
  const specialAbilities = [];
  let race = null;

  const pcCurrencyItems = [];
  for (const item of items) {
    if (!item?.type) continue;
    // Skip physical currency Gear items because coins sync via flags.swadetools.coins -> char.coins
    if (isCurrencyPhysicalItem(item)) {
      pcCurrencyItems.push(item);
      continue;
    }
    const mapped = reverseMapItem(item, { baseUrl, containerLookup });
    if (!mapped) continue;

    switch (item.type) {
      case 'skill':
        skills.push(mapped);
        break;
      case 'edge':
        if (mapped.edgeChoice && mapped.instanceId) {
          edgeChoices[mapped.instanceId] = mapped.edgeChoice;
        }
        edges.push(mapped);
        break;
      case 'hindrance':
        hindrances.push(mapped);
        break;
      case 'power':
        powers.push(mapped);
        break;
      case 'ancestry':
        race = mapped;
        break;
      case 'ability':
        specialAbilities.push(mapped);
        break;
      case 'weapon':
      case 'armor':
      case 'shield':
      case 'gear':
      case 'consumable':
        equipment.push(mapped);
        break;
      default:
        break;
    }
  }

  const remoteActorId = flags.actorId || baseRemote?.id || baseRemote?._id || '';
  const companionActors = Array.isArray(options.companionActors)
    ? options.companionActors
    : remoteActorId && globalThis.game?.actors
      ? Array.from(globalThis.game.actors).filter(
          (a) => String(a?.flags?.swadetools?.companionOfActorId || '') === String(remoteActorId)
        )
      : [];

  const companionSummaries = new Map();
  const PHYSICAL_EQUIP_TYPES = new Set(['weapon', 'armor', 'shield', 'gear', 'consumable']);
  let companionWalletStatus = null;
  const companionCoinTotals = {};
  let hasCompanionCoins = false;

  for (const compActor of companionActors) {
    if (!compActor) continue;
    const compFlags = compActor.flags?.swadetools || {};
    const compItems = toArray(compActor.items);
    const compContainerLookup = new Map();
    for (const it of compItems) {
      const k = it.id || it._id;
      if (k) compContainerLookup.set(String(k), it);
      const inst = it.flags?.swadetools?.instanceId;
      if (inst) compContainerLookup.set(String(inst), it);
    }

    const hostPrefix = compActor.type === 'vehicle' || compFlags.isVehicle ? 'vehicle_' : 'mount_';
    const hostRef = String(compFlags.linkedItemId || compFlags.companionHostRef || compFlags.companionId || '').trim();
    const forcedPlacementStatus = hostRef ? `${hostPrefix}${hostRef}` : undefined;

    for (const cItem of compItems) {
      if (isCurrencyPhysicalItem(cItem)) {
        hasCompanionCoins = true;
        const currId = String(cItem.flags?.swadetools?.currencyId || '').trim();
        if (currId) {
          companionCoinTotals[currId] =
            (companionCoinTotals[currId] || 0) + Math.max(0, Number(cItem.system?.quantity ?? 0) || 0);
        }
        if (!companionWalletStatus) {
          const cid = cItem.flags?.swadetools?.containerId;
          if (cid) {
            const cObj = compContainerLookup.get(String(cid));
            const cRef = cObj?.flags?.swadetools?.instanceId || cObj?.id || cObj?._id || cid;
            companionWalletStatus = `container_${cRef}`;
          } else if (forcedPlacementStatus) {
            companionWalletStatus = forcedPlacementStatus;
          }
        }
        continue;
      }
      if (!cItem?.type || !PHYSICAL_EQUIP_TYPES.has(cItem.type)) continue;
      if (cItem.flags?.swadetools?.isCompanionInnate) continue;
      if (cItem.system?.isVehicular && hostPrefix === 'vehicle_') continue;
      const mapped = reverseMapItem(cItem, {
        baseUrl,
        containerLookup: compContainerLookup,
        forcedPlacementStatus,
        ignoreDirectHostFlag: true,
      });
      if (mapped) equipment.push(mapped);
    }

    if (compFlags.companionId || compFlags.linkedItemId) {
      companionSummaries.set(String(compFlags.companionId || compFlags.linkedItemId), compActor);
    }
  }

  // Fallback for offline reverse conversion when world companion actors weren't loaded
  if (!companionActors.length && Array.isArray(baseRemote?.equipment) && baseRemote.equipment.length) {
    const baseEquipByRef = new Map();
    const baseHostRefs = new Map();
    for (const bEq of baseRemote.equipment) {
      if (!bEq || typeof bEq !== 'object') continue;
      for (const r of getEquipmentRefIds(bEq)) baseEquipByRef.set(r, bEq);
      if (isMountEquipment(bEq) || isVehicleEquipment(bEq)) {
        const kind = isVehicleEquipment(bEq) ? 'vehicle' : 'mount';
        for (const r of getEquipmentRefIds(bEq)) baseHostRefs.set(r, { kind, hostRef: r });
      }
    }
    const baseComps = Array.isArray(baseRemote?.companions) ? baseRemote.companions : [];
    for (const bc of baseComps) {
      const kind = bc?.isVehicle || bc?.vehicleData ? 'vehicle' : 'mount';
      for (const r of [bc?.linkedItemId, bc?.id].filter(Boolean)) baseHostRefs.set(String(r), { kind, hostRef: String(r) });
    }
    const existingRefs = new Set(equipment.flatMap((e) => getEquipmentRefIds(e)));
    for (const bEq of baseRemote.equipment) {
      if (!bEq || typeof bEq !== 'object' || isMountEquipment(bEq) || isVehicleEquipment(bEq)) continue;
      const chain = resolveEquipmentOwnerChain(bEq, baseEquipByRef, baseHostRefs);
      if (chain.kind === 'mount' || chain.kind === 'vehicle') {
        const refs = getEquipmentRefIds(bEq);
        if (!refs.some((r) => existingRefs.has(r))) {
          equipment.push({ ...bEq });
        }
      }
    }
  }

  if (!race && sys.details?.species?.name) {
    race = { name: sys.details.species.name };
  }

  const wounds = Math.max(0, parseNumericValue(sys.wounds?.value, 0));
  const fatigue = Math.max(0, parseNumericValue(sys.fatigue?.value, 0));
  const bennies = Math.max(0, parseNumericValue(sys.bennies?.value, 0));
  const maxBennies = Math.max(0, parseNumericValue(sys.bennies?.max, actor.type === 'character' ? 3 : 2));
  const currentPP = Math.max(0, parseNumericValue(sys.powerPoints?.general?.value, 0));
  const maxPP = Math.max(0, parseNumericValue(sys.powerPoints?.general?.max, 0));
  const pace = Math.max(0, parseNumericValue(sys.pace?.ground, 6));
  const runningDie = `d${parseDie(sys.pace?.running?.die ?? 6, 6).sides}`;
  const runningMod = parseNumericValue(sys.pace?.running?.mod, 0);
  const currency = parseNumericPrice(sys.details?.currency);
  const { advances, plannedAdvances } = reverseMapAdvances(sys.advances, flags, baseRemote);
  const advancesCount = parseNumericValue(sys.advances?.value, advances.length);
  const wildcard = actor.type === 'character' ? true : Boolean(sys.wildcard);

  const cleanImg = stripBaseUrlFromImg(actor.img, baseUrl);
  const resolvedAvatar = cleanImg && !cleanImg.startsWith('systems/swade/') && !cleanImg.startsWith('icons/')
    ? cleanImg
    : baseRemote?.avatar || cleanImg;

  const worldCurrencyConfig = options.worldCurrencyConfig ?? getWorldCurrencyConfigSafe();
  const pcCoins = nativeActorCoinsToSwadeTools(actor, worldCurrencyConfig, baseRemote?.coins);
  const pcTotalCoinsQty = pcCoins
    ? Object.values(pcCoins).reduce((sum, v) => sum + (Number(v) || 0), 0)
    : 0;
  const resolvedCoins =
    hasCompanionCoins && pcCurrencyItems.length === 0 && pcTotalCoinsQty <= 0
      ? (worldCurrencyConfig?.currencies?.length
          ? normalizeCoinMapToWorld(companionCoinTotals, worldCurrencyConfig)
          : companionCoinTotals)
      : pcCoins;

  let resolvedWalletStatus = flags.walletStatus || baseRemote?.walletStatus || undefined;
  if (pcCurrencyItems.length > 0) {
    const withContainer = pcCurrencyItems.find((it) => it.flags?.swadetools?.containerId);
    if (withContainer) {
      const cid = withContainer.flags.swadetools.containerId;
      const cObj = containerLookup.get(String(cid));
      const cRef = cObj?.flags?.swadetools?.instanceId || cObj?.id || cObj?._id || cid;
      resolvedWalletStatus = `container_${cRef}`;
    } else if (pcCurrencyItems.every((it) => Number(it.system?.equipStatus) === EQUIP_STATE.STORED)) {
      resolvedWalletStatus = 'stored';
    } else {
      resolvedWalletStatus = 'carried';
    }
  } else if (companionWalletStatus) {
    resolvedWalletStatus = companionWalletStatus;
  }

  const resolvedBankBalance =
    flags.bankBalance && typeof flags.bankBalance === 'object'
      ? { ...flags.bankBalance }
      : baseRemote?.bankBalance && typeof baseRemote.bankBalance === 'object'
        ? { ...baseRemote.bankBalance }
        : {};

  const baseCompanions =
    Array.isArray(flags.companions) && flags.companions.length
      ? flags.companions
      : Array.isArray(baseRemote?.companions)
        ? baseRemote.companions
        : null;

  const resolvedCompanions = baseCompanions
    ? baseCompanions.map((comp) => {
        if (!comp || typeof comp !== 'object') return comp;
        const matchedActor =
          companionSummaries.get(String(comp.id || '')) ||
          companionSummaries.get(String(comp.linkedItemId || '')) ||
          companionActors.find((a) => normalizeLookupKey(a.name) === normalizeLookupKey(comp.name));
        if (!matchedActor) return comp;
        const cSys = matchedActor.system || {};
        const cleanCompImg = stripBaseUrlFromImg(matchedActor.img, baseUrl);
        return {
          ...comp,
          name: matchedActor.name || comp.name,
          img: cleanCompImg && !cleanCompImg.startsWith('systems/swade/') && !cleanCompImg.startsWith('icons/')
            ? cleanCompImg
            : comp.img,
          wounds: cSys.wounds?.value !== undefined ? parseNumericValue(cSys.wounds.value, 0) : comp.wounds,
          fatigue: cSys.fatigue?.value !== undefined ? parseNumericValue(cSys.fatigue.value, 0) : comp.fatigue,
          notes: cSys.details?.notes !== undefined ? stripHtml(cSys.details.notes) : comp.notes,
        };
      })
    : undefined;

  const edgeWithVetCard = edges.find((e) => e.veteranoResult);
  const edgeWithVetHorror = edges.find((e) => e.veteranoMundoSombrioResult);
  const resolvedVetCard = flags.veteranoResult || edgeWithVetCard?.veteranoResult || baseRemote?.veteranoResult;
  const resolvedVetHorror =
    flags.veteranoMundoSombrioResult || edgeWithVetHorror?.veteranoMundoSombrioResult || baseRemote?.veteranoMundoSombrioResult;
  const resolvedOracleMystery = flags.oracleMystery || baseRemote?.oracleMystery;
  const resolvedMeioElfoChoice = flags.meioElfoChoice || baseRemote?.meioElfoChoice;
  const mergedEdgeChoices = Object.keys(edgeChoices).length
    ? edgeChoices
    : flags.edgeChoices && typeof flags.edgeChoices === 'object' && Object.keys(flags.edgeChoices).length
      ? flags.edgeChoices
      : undefined;

  const isNpc = actor.type === 'npc';
  const sanityInfo = calculateSanityInfo(actor);
  const resolvedWealthDie = foundryWealthToSwadeTools(sys.details?.wealth, actor);
  const raceNameForEdge = String(race?.name || '');
  const raceHasFreeEdgeMod = Boolean(
    Array.isArray(race?.modifiers) &&
      race.modifiers.some((m) => String(m?.type || '').toLowerCase() === 'free_edge')
  );
  const freeEdgesFromRace =
    raceHasFreeEdgeMod || /^(?:ser(?:es)?\s+)?human(?:o|os|s)?(?:\s*[\(\[-].*)?$/i.test(raceNameForEdge.trim())
      ? 1
      : 0;
  const payloadFields = {
    name: actor.name || baseRemote?.name || 'Personagem',
    type: isNpc ? 'npc' : 'character',
    isNpc,
    wildcard,
    wildCard: wildcard,
    isWildcard: wildcard,
    avatar: resolvedAvatar,
    img: resolvedAvatar,
    concept: String(sys.details?.archetype || ''),
    attributes,
    animalSmarts: Boolean(sys.attributes?.smarts?.animal),
    skills,
    edges,
    ...(mergedEdgeChoices ? { edgeChoices: mergedEdgeChoices } : {}),
    ...(resolvedVetCard ? { veteranoResult: resolvedVetCard } : {}),
    ...(resolvedVetHorror ? { veteranoMundoSombrioResult: resolvedVetHorror } : {}),
    ...(resolvedOracleMystery ? { oracleMystery: resolvedOracleMystery } : {}),
    ...(resolvedMeioElfoChoice ? { meioElfoChoice: resolvedMeioElfoChoice } : {}),
    hindrances,
    powers,
    equipment,
    specialAbilities,
    race,
    ancestry: race,
    freeEdgesFromRace,
    wounds,
    fatigue,
    bennies,
    currentBennies: bennies,
    maxBennies,
    sanityCurrent: sanityInfo.current,
    maxSanity: sanityInfo.max,
    sanityMaxAdjustment: sanityInfo.manualAdjustment,
    occultSanityPenalty: sanityInfo.occultAdvancePenalty,
    wealthDie: resolvedWealthDie,
    currentPP,
    maxPP,
    powerPoints: {
      ...(sys.powerPoints && typeof sys.powerPoints === 'object' ? sys.powerPoints : {}),
      general: { value: currentPP, max: maxPP },
      value: currentPP,
      max: maxPP,
    },
    pace,
    runningDie,
    runningMod,
    currency,
    coins: resolvedCoins,
    ...(resolvedWalletStatus ? { walletStatus: resolvedWalletStatus } : {}),
    bankBalance: resolvedBankBalance,
    biography: String(sys.details?.biography?.value || ''),
    notes: String(sys.details?.notes || ''),
    appearance: String(sys.details?.appearance || ''),
    goals: String(sys.details?.goals || ''),
    advances,
    plannedAdvances,
    advancesCount,
    companions: resolvedCompanions,
    activeSources: flags.activeSources?.length
      ? flags.activeSources
      : Array.isArray(baseRemote?.activeSources)
        ? baseRemote.activeSources
        : undefined,
  };

  const baseSheet =
    baseRemote?.sheetData && typeof baseRemote.sheetData === 'object'
      ? { ...baseRemote.sheetData }
      : {};

  return {
    ...payloadFields,
    campaignId: flags.campaignId || baseRemote?.campaignId || null,
    ownerUsername: flags.ownerUsername || baseRemote?.ownerUsername || undefined,
    sheetData: {
      ...baseSheet,
      ...payloadFields,
    },
  };
}

function canonicalSortValue(val) {
  if (Array.isArray(val)) return val.map(canonicalSortValue);
  if (val && typeof val === 'object') {
    const out = {};
    for (const k of Object.keys(val).sort()) {
      if (val[k] !== undefined) out[k] = canonicalSortValue(val[k]);
    }
    return out;
  }
  return val;
}

function summarizeItemList(list, mapper) {
  if (!Array.isArray(list)) return [];
  return list
    .filter(Boolean)
    .map(mapper)
    .sort((a, b) => (a.key || '').localeCompare(b.key || ''));
}

export function extractCanonicalSyncState(rawOrPayload) {
  if (!rawOrPayload || typeof rawOrPayload !== 'object') return {};
  const src = mergeActorSheetAndRoot(rawOrPayload);

  const attrs = {};
  for (const key of ATTR_KEYS) {
    const rawAttr = src.attributes?.[key];
    attrs[key] = formatDieString(rawAttr?.die ?? rawAttr, 4);
  }

  const skills = summarizeItemList(
    normalizeRawSkills(src.skills).filter((s) => !isUnskilledSkillName(s)),
    (s) => ({
      key: normalizeLookupKey(s.name),
      die: formatDieString(s.die ?? s.level, 4),
    })
  );

  const edges = summarizeItemList(src.edges, (e) => {
    const obj = typeof e === 'string' ? { name: e } : e;
    return { key: normalizeLookupKey(obj.customName || obj.name) };
  });

  const hindrances = summarizeItemList(src.hindrances, (h) => {
    const obj = typeof h === 'string' ? { name: h } : h;
    const isMajor = obj.major === true || normalizeLookupKey(obj.severity || obj.type) === 'maior' || obj.severity === 'major';
    return { key: normalizeLookupKey(obj.name), major: isMajor };
  });

  const powers = summarizeItemList(src.powers, (p) => {
    const obj = typeof p === 'string' ? { name: p } : p;
    return {
      key: normalizeLookupKey(obj.customName || obj.name),
      trapping: String(obj.customTrapping || obj.trapping || ''),
      skill: normalizeLookupKey(obj.arcaneSkill || obj.customSkill || obj.actions?.trait || ''),
    };
  });

  const equipment = summarizeItemList(
    [
      ...(Array.isArray(src.equipment) ? src.equipment : []),
      ...(Array.isArray(src.weapons) ? src.weapons : []),
      ...(Array.isArray(src.armor) ? src.armor : []),
      ...(Array.isArray(src.shields) ? src.shields : []),
      ...(Array.isArray(src.gear) ? src.gear : []),
    ],
    (eq) => {
      const obj = typeof eq === 'string' ? { name: eq } : eq;
      const rawStatus = String(obj.status || (obj.equipped ? 'equipped' : 'carried')).toLowerCase();
      const normStatus =
        rawStatus.startsWith('container_') || rawStatus.startsWith('mount_') || rawStatus.startsWith('vehicle_')
          ? rawStatus
          : rawStatus === 'stored'
            ? 'stored'
            : rawStatus === 'mainhand' || rawStatus === 'main_hand'
              ? 'mainhand'
              : rawStatus === 'offhand' || rawStatus === 'off_hand'
                ? 'offhand'
                : rawStatus === 'twohands' || rawStatus === 'two_hands'
                  ? 'twohands'
                  : rawStatus === 'equipped' || rawStatus === 'worn'
                    ? 'equipped'
                    : 'carried';
      return {
        key: normalizeLookupKey(obj.customName || obj.name),
        qty: parseNumericValue(obj.quantity, 1),
        status: normStatus,
        isContainer: Boolean(obj.isContainer),
        isComfortable: Boolean(obj.isComfortable),
        ammoDie: obj.ammoDie || null,
        ammo: obj.ammo || null,
        caliber: obj.caliber || null,
        notes: stripHtml(obj.notes || ''),
        shots:
          obj.currentShots !== undefined && obj.currentShots !== null
            ? parseNumericValue(obj.currentShots, 0)
            : obj.shots !== undefined && obj.shots !== null
              ? parseNumericValue(obj.shots, 0)
              : null,
      };
    }
  );

  const raceObj = src.ancestry || src.race;
  const raceName = typeof raceObj === 'object' ? raceObj?.name || '' : String(raceObj || '');

  const ppVal = parseNumericValue(
    src.currentPP ?? src.powerPoints?.general?.value ?? src.powerPoints?.value ?? src.powerPoints,
    0
  );
  const ppMax = parseNumericValue(
    src.maxPP ?? src.powerPoints?.general?.max ?? src.powerPoints?.max ?? ppVal,
    ppVal
  );

  const advList = src.advances?.list !== undefined
    ? toArray(src.advances.list).filter((a) => !a?.planned)
    : Array.isArray(src.advances)
      ? src.advances.filter((a) => !a?.planned)
      : [];

  const isWildcard = Boolean(src.wildcard ?? src.wildCard ?? src.isWildcard ?? (src.type !== 'npc' && src.type !== 'extra'));
  const maxBennies = parseNumericValue(src.maxBennies ?? src.bennies?.max, isWildcard ? 3 : 2);
  const bennies = parseNumericValue(src.currentBennies ?? src.bennies?.value ?? src.bennies, maxBennies);

  const normalizeMapNonZero = (obj) => {
    const out = {};
    if (!obj || typeof obj !== 'object') return out;
    for (const [k, v] of Object.entries(obj)) {
      const n = Number(v) || 0;
      if (n !== 0) out[k] = n;
    }
    return out;
  };

  const companions = summarizeItemList(src.companions, (c) => ({
    key: String(c.linkedItemId || c.id || normalizeLookupKey(c.name)),
    name: String(c.name || '').trim(),
    wounds: parseNumericValue(c.wounds, 0),
    fatigue: parseNumericValue(c.fatigue, 0),
    notes: stripHtml(c.notes || ''),
  }));

  const normCoins = normalizeMapNonZero(src.coins);
  const sanityState = calculateSanityInfo(src);
  const wealthState = src.details?.wealth
    ? foundryWealthToSwadeTools(src.details.wealth, src)
    : swadeToolsWealthToFoundry(src).wealthDieStr;
  return canonicalSortValue({
    name: String(src.name || '').trim(),
    wildcard: isWildcard,
    concept: stripHtml(src.concept || src.details?.archetype || ''),
    attributes: attrs,
    animalSmarts: Boolean(src.animalSmarts),
    skills,
    edges,
    ...(src.edgeChoices && Object.keys(src.edgeChoices).length ? { edgeChoices: src.edgeChoices } : {}),
    ...(src.veteranoResult ? { veteranoResult: src.veteranoResult } : {}),
    ...(src.veteranoMundoSombrioResult ? { veteranoMundoSombrioResult: src.veteranoMundoSombrioResult } : {}),
    ...(src.oracleMystery ? { oracleMystery: src.oracleMystery } : {}),
    ...(src.meioElfoChoice ? { meioElfoChoice: src.meioElfoChoice } : {}),
    hindrances,
    powers,
    equipment,
    companions,
    race: normalizeLookupKey(raceName),
    wounds: parseNumericValue(src.wounds?.value ?? src.wounds, 0),
    fatigue: parseNumericValue(src.fatigue?.value ?? src.fatigue, 0),
    bennies,
    maxBennies,
    sanityCurrent: sanityState.current,
    sanityMax: sanityState.max,
    wealthDie: wealthState,
    ppVal,
    ppMax,
    pace: parseNumericValue(src.pace?.ground ?? src.stats?.pace ?? src.pace, 6),
    currency: Object.keys(normCoins).length > 0 ? null : parseNumericPrice(src.details?.currency ?? src.currency ?? src.money),
    coins: normCoins,
    walletStatus: String(src.walletStatus || 'carried').trim().toLowerCase() || 'carried',
    bankBalance: normalizeMapNonZero(src.bankBalance),
    advancesCount: parseNumericValue(src.advancesCount ?? src.advances?.value, advList.length),
    bio: stripHtml(src.details?.biography?.value ?? src.biography ?? ''),
    notes: stripHtml(src.details?.notes ?? src.notes ?? ''),
  });
}

export function computeActorSyncHash(rawOrPayload) {
  const json = JSON.stringify(extractCanonicalSyncState(rawOrPayload));
  let hash = 2166136261;
  for (let i = 0; i < json.length; i++) {
    hash ^= json.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `h${(hash >>> 0).toString(16)}`;
}
