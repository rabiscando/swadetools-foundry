import { MODULE_ID } from '../constants.mjs';
import { normalizeLookupKey } from '../converters/item-hydrator.mjs';
import { parseDie, parseIntValue } from '../converters/utils.mjs';

function toArray(collection) {
  if (!collection) return [];
  if (Array.isArray(collection)) return collection;
  if (Array.isArray(collection.contents)) return collection.contents;
  if (typeof collection[Symbol.iterator] === 'function') return Array.from(collection);
  return [];
}

function normalizeNameList(entries = []) {
  return toArray(entries)
    .map((entry) => {
      if (!entry) return '';
      if (typeof entry === 'string') return normalizeLookupKey(entry);
      return normalizeLookupKey(entry.customName || entry.name || '');
    })
    .filter(Boolean);
}

function hasAnyTrait(names, targets) {
  return targets.some((t) => names.includes(normalizeLookupKey(t)));
}

function extractSpiritSidesFromSource(src = {}) {
  const attrs = src.attributes || {};
  const rawSpirit = attrs.spirit ?? attrs.Espírito ?? attrs.Espirito ?? src.Espírito ?? src.spirit ?? 4;
  if (rawSpirit && typeof rawSpirit === 'object' && rawSpirit.die !== undefined) {
    return parseDie(rawSpirit.die, 4).sides || 4;
  }
  return parseDie(rawSpirit, 4).sides || 4;
}

function extractSkillDieFromList(skills = [], targetName) {
  const target = normalizeLookupKey(targetName);
  if (Array.isArray(skills)) {
    for (const s of skills) {
      if (!s || typeof s !== 'object') continue;
      const key = normalizeLookupKey(s.customName || s.name || '');
      if (key === target) {
        return parseDie(s.system?.die ?? s.die ?? s.value ?? s.level, 0);
      }
    }
    return { sides: 0, modifier: 0 };
  }
  if (skills && typeof skills === 'object') {
    for (const [k, v] of Object.entries(skills)) {
      if (normalizeLookupKey(k) === target) {
        return parseDie(v?.die ?? v, 0);
      }
    }
  }
  return { sides: 0, modifier: 0 };
}

function countOccultAdvanceSteps(advancesList = [], explicitPenalty = 0) {
  let steps = 0;
  for (const adv of toArray(advancesList)) {
    if (!adv || adv.planned) continue;
    if ((adv.type === 'skill_single' || adv.type === 'skill_dual') && Array.isArray(adv.skillsChanged)) {
      for (const sc of adv.skillsChanged) {
        if (!sc || normalizeLookupKey(sc.name) !== 'ocultismo') continue;
        if (sc.prev !== undefined && sc.new !== undefined) {
          const prevS = parseInt(sc.prev, 10) || 0;
          const newS = parseInt(sc.new, 10) || 0;
          if (prevS === 0 && newS >= 4) {
            steps += 1 + Math.max(0, Math.floor((newS - 4) / 2));
          } else if (newS > prevS) {
            steps += Math.max(1, Math.floor((newS - prevS) / 2));
          }
        } else {
          steps += 1;
        }
      }
    }
  }
  const fallback = parseIntValue(explicitPenalty, 0, { min: 0 });
  return steps > 0 ? steps : fallback;
}

export function normalizeActorTraitsInput(actorOrRaw = {}) {
  if (!actorOrRaw || typeof actorOrRaw !== 'object') {
    return {
      spiritSides: 4,
      skills: [],
      edgeNames: [],
      hindranceNames: [],
      advances: [],
      occultSanityPenalty: 0,
      sanityMaxAdjustment: 0,
      sanityCurrent: undefined,
      wealthDie: undefined,
      detailsWealth: null,
    };
  }

  // Foundry Actor document / mock with items collection & system
  const isFoundryDoc = Boolean(actorOrRaw.documentName === 'Actor' || actorOrRaw.system?.attributes);
  if (isFoundryDoc) {
    const sys = actorOrRaw.system || {};
    const flags = actorOrRaw.flags?.[MODULE_ID] || {};
    const items = toArray(actorOrRaw.items);
    const skillItems = items.filter((i) => i?.type === 'skill');
    const edgeItems = items.filter((i) => i?.type === 'edge');
    const hindranceItems = items.filter((i) => i?.type === 'hindrance');
    const statSanity = sys.additionalStats?.sanity;
    const rawCurrent =
      flags.sanityCurrent !== undefined && flags.sanityCurrent !== null
        ? flags.sanityCurrent
        : statSanity?.value;

    return {
      spiritSides: parseDie(sys.attributes?.spirit?.die, 4).sides || 4,
      skills: skillItems,
      edgeNames: normalizeNameList(edgeItems),
      hindranceNames: normalizeNameList(hindranceItems),
      advances: Array.isArray(flags.rawAdvances) ? flags.rawAdvances : toArray(sys.advances?.list),
      occultSanityPenalty: flags.occultSanityPenalty ?? 0,
      sanityMaxAdjustment: flags.sanityMaxAdjustment ?? 0,
      sanityCurrent: rawCurrent,
      wealthDie: flags.wealthDie,
      detailsWealth: sys.details?.wealth || null,
    };
  }

  // SWADEtools raw / converted character payload
  const rawCurrent =
    actorOrRaw.sanityCurrent !== undefined && actorOrRaw.sanityCurrent !== null
      ? actorOrRaw.sanityCurrent
      : actorOrRaw.sanity;
  const rawAdvances = Array.isArray(actorOrRaw.advances?.list)
    ? actorOrRaw.advances.list
    : Array.isArray(actorOrRaw.advances)
      ? actorOrRaw.advances
      : [];

  return {
    spiritSides: extractSpiritSidesFromSource(actorOrRaw),
    skills: actorOrRaw.skills || [],
    edgeNames: normalizeNameList(actorOrRaw.edges || []),
    hindranceNames: normalizeNameList(actorOrRaw.hindrances || []),
    advances: rawAdvances,
    occultSanityPenalty: actorOrRaw.occultSanityPenalty ?? 0,
    sanityMaxAdjustment: actorOrRaw.sanityMaxAdjustment ?? 0,
    sanityCurrent: rawCurrent,
    wealthDie: actorOrRaw.wealthDie,
    detailsWealth: actorOrRaw.details?.wealth || null,
  };
}

export function calculateSanityInfo(actorOrRaw = {}) {
  const input = normalizeActorTraitsInput(actorOrRaw);
  const spiritSides = input.spiritSides || 4;
  const base = 2 + Math.floor(spiritSides / 2);

  const corruptDie = extractSkillDieFromList(input.skills, 'Corrupção');
  let corruptionPenalty = 0;
  if ((corruptDie.sides || 0) > 6) {
    corruptionPenalty = Math.floor((corruptDie.sides - 6) / 2);
    if (corruptDie.sides >= 12 && (corruptDie.modifier || 0) > 0) {
      corruptionPenalty += corruptDie.modifier;
    }
  }

  const occultAdvancePenalty = countOccultAdvanceSteps(input.advances, input.occultSanityPenalty);
  const manualAdjustment = parseIntValue(input.sanityMaxAdjustment, 0);
  const max = Math.max(0, base - corruptionPenalty - occultAdvancePenalty + manualAdjustment);

  const hasCurrent =
    input.sanityCurrent !== undefined && input.sanityCurrent !== null && String(input.sanityCurrent).trim() !== '';
  const current = hasCurrent ? Math.max(0, Math.min(max, parseInt(input.sanityCurrent, 10) || 0)) : max;

  const hasVeryWellGrounded = hasAnyTrait(input.edgeNames, ['muito bem resolvido', 'very well-grounded', 'very well grounded']);
  const hasWellGrounded =
    hasVeryWellGrounded || hasAnyTrait(input.edgeNames, ['bem resolvido', 'well-grounded', 'well grounded']);

  return {
    spiritSides,
    base,
    corruptionPenalty,
    occultAdvancePenalty,
    manualAdjustment,
    max,
    current,
    hasWellGrounded,
    hasVeryWellGrounded,
    recoveryBonus: hasWellGrounded ? 2 : 0,
  };
}

export function calculateWealthTraits(actorOrRaw = {}) {
  const input = normalizeActorTraitsInput(actorOrRaw);
  const hasPoverty = hasAnyTrait(input.hindranceNames, ['pobreza', 'poverty']);
  const hasFilthyRich = hasAnyTrait(input.edgeNames, ['podre de rico', 'filthy rich']);
  const hasRich = hasAnyTrait(input.edgeNames, ['rico', 'rich']);

  let baseSides = 6;
  if (hasPoverty) baseSides = 4;
  else if (hasFilthyRich) baseSides = 10;
  else if (hasRich) baseSides = 8;

  const isVeryFamous = hasAnyTrait(input.edgeNames, ['muito famoso', 'very famous']);
  const isFamous = isVeryFamous || hasAnyTrait(input.edgeNames, ['famoso', 'famous']);
  const rollBonus = isVeryFamous ? 2 : isFamous ? 1 : 0;

  return { baseSides, baseDie: `d${baseSides}`, rollBonus, isFamous, isVeryFamous };
}

function resolveNumericWealthWildDie(detailsWealth = null) {
  const rawWild = detailsWealth?.['wild-die'];
  const val = typeof rawWild === 'object' && rawWild !== null ? rawWild.sides : rawWild;
  const num = parseInt(val, 10);
  return Number.isFinite(num) && num >= 0 ? num : 6;
}

export function swadeToolsWealthToFoundry(actorOrRaw = {}) {
  const input = normalizeActorTraitsInput(actorOrRaw);
  const traits = calculateWealthTraits(actorOrRaw);
  const wildDieSides = resolveNumericWealthWildDie(input.detailsWealth);
  const raw = input.wealthDie !== undefined && input.wealthDie !== null ? String(input.wealthDie).trim() : '';

  if (!raw) {
    return {
      die: traits.baseSides,
      modifier: traits.rollBonus,
      'wild-die': wildDieSides,
      wealthDieStr: traits.baseDie,
      traits,
    };
  }

  if (/^(0|fal[eê]ncia|falid[oa]|bankrupt)$/i.test(raw)) {
    return {
      die: 0,
      modifier: traits.rollBonus,
      'wild-die': wildDieSides,
      wealthDieStr: 'Falência',
      traits,
    };
  }

  const parsed = parseDie(raw, traits.baseSides);
  if ((parsed.sides || 0) < 4) {
    return {
      die: 0,
      modifier: traits.rollBonus,
      'wild-die': wildDieSides,
      wealthDieStr: 'Falência',
      traits,
    };
  }

  const cappedDie = Math.min(12, parsed.sides);
  const modFromDie = (parsed.modifier || 0) + (parsed.sides > 12 ? Math.floor((parsed.sides - 12) / 2) : 0);
  const wealthDieStr = modFromDie > 0 ? `d${cappedDie}+${modFromDie}` : modFromDie < 0 ? `d${cappedDie}${modFromDie}` : `d${cappedDie}`;
  return {
    die: cappedDie,
    modifier: modFromDie + traits.rollBonus,
    'wild-die': wildDieSides,
    wealthDieStr,
    traits,
  };
}

export function foundryWealthToSwadeTools(detailsWealth = null, actorOrRaw = {}) {
  const traits = calculateWealthTraits(actorOrRaw);
  if (!detailsWealth || typeof detailsWealth !== 'object') {
    const input = normalizeActorTraitsInput(actorOrRaw);
    return input.wealthDie || traits.baseDie;
  }
  const die = Number(detailsWealth.die ?? traits.baseSides);
  if (!Number.isFinite(die) || die < 4) return 'Falência';

  const totalMod = parseInt(detailsWealth.modifier ?? 0, 10) || 0;
  const extraMod = totalMod - traits.rollBonus;
  const capped = Math.min(12, Math.max(4, Math.trunc(die)));
  if (extraMod > 0) return `d${capped}+${extraMod}`;
  if (extraMod < 0) return `d${capped}${extraMod}`;
  return `d${capped}`;
}

export function stepFoundryWealthData(detailsWealth = null, delta = 0, actorOrRaw = {}) {
  const traits = calculateWealthTraits(actorOrRaw);
  const rawStr = foundryWealthToSwadeTools(detailsWealth, actorOrRaw);
  let sides = 0;
  let mod = 0;
  if (!/^(0|fal[eê]ncia|falid[oa]|bankrupt)$/i.test(rawStr)) {
    const parsed = parseDie(rawStr, traits.baseSides);
    sides = parsed.sides || traits.baseSides;
    mod = parsed.modifier || 0;
  }

  const dir = delta >= 0 ? 1 : -1;
  let rem = Math.abs(Math.trunc(delta));
  while (rem > 0) {
    if (dir > 0) {
      if (sides === 0) {
        sides = 4;
        mod = 0;
      } else if (sides < 12) {
        sides += 2;
      } else {
        mod += 1;
      }
    } else {
      if (sides === 0) break;
      if (sides >= 12 && mod > 0) mod -= 1;
      else if (sides > 4) sides -= 2;
      else {
        sides = 0;
        mod = 0;
      }
    }
    rem -= 1;
  }

  const nextWealthDieStr = sides < 4 ? 'Falência' : mod > 0 ? `d${sides}+${mod}` : `d${sides}`;
  return {
    die: sides < 4 ? 0 : sides,
    modifier: mod + traits.rollBonus,
    'wild-die': resolveNumericWealthWildDie(detailsWealth),
    wealthDieStr: nextWealthDieStr,
  };
}
