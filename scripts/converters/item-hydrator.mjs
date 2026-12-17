import { DEFAULT_SOURCE_NAMES } from '../constants.mjs';
import {
  getEquipmentRefIds,
  isMountEquipment,
  isVehicleEquipment,
  parseEquipmentPlacement,
  slugify,
} from './utils.mjs';

const ITEM_CATALOG_TYPES = Object.freeze([
  'skills',
  'edges',
  'hindrances',
  'powers',
  'equipment',
  'abilities',
  'races',
]);

const COMPANION_CATALOG_TYPES = Object.freeze(['bestiary', 'vehicles']);
const ALL_CATALOG_TYPES = Object.freeze([...ITEM_CATALOG_TYPES, ...COMPANION_CATALOG_TYPES]);

const SKIP_SOURCE_CODES = new Set([
  'custom-content',
  'homebrew',
  'personalizado',
  'custom',
  'local',
]);

const HOMEBREW_TYPE_MAP = Object.freeze({
  skill: 'skills',
  skills: 'skills',
  pericia: 'skills',
  edge: 'edges',
  edges: 'edges',
  vantagem: 'edges',
  vantagens: 'edges',
  hindrance: 'hindrances',
  hindrances: 'hindrances',
  complicacao: 'hindrances',
  complicacoes: 'hindrances',
  power: 'powers',
  powers: 'powers',
  poder: 'powers',
  poderes: 'powers',
  equipment: 'equipment',
  equipamento: 'equipment',
  equipamentos: 'equipment',
  weapon: 'equipment',
  weapons: 'equipment',
  armor: 'equipment',
  armors: 'equipment',
  shield: 'equipment',
  shields: 'equipment',
  gear: 'equipment',
  consumable: 'equipment',
  ability: 'abilities',
  abilities: 'abilities',
  specialability: 'abilities',
  'special-ability': 'abilities',
  habilidade: 'abilities',
  race: 'races',
  races: 'races',
  ancestry: 'races',
  ancestralidade: 'races',
  raca: 'races',
  bestiary: 'bestiary',
  monster: 'bestiary',
  npc: 'bestiary',
  monstro: 'bestiary',
  criatura: 'bestiary',
  vehicle: 'vehicles',
  vehicles: 'vehicles',
  veiculo: 'vehicles',
  veiculos: 'vehicles',
});

export function normalizeLookupKey(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripParentheses(text) {
  return String(text || '').replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
}

function extractParenContent(text) {
  const m = String(text || '').match(/\(([^)]+)\)/);
  return m ? normalizeLookupKey(m[1]) : '';
}

function stripSeveritySuffix(id) {
  return String(id || '').replace(/_(major|minor)$/i, '');
}

function detectSeverityFromStub(stub) {
  if (!stub || typeof stub !== 'object') return '';
  if (stub.severity) return stub.severity;
  const id = String(stub.id || stub._id || '');
  if (/_major$/i.test(id)) return 'major';
  if (/_minor$/i.test(id)) return 'minor';
  const paren = extractParenContent(stub.name);
  if (paren === 'maior' || paren === 'major') return 'major';
  if (paren === 'menor' || paren === 'minor') return 'minor';
  return '';
}

function normalizeSourceCode(value) {
  if (!value || typeof value !== 'string') return '';
  const clean = value.trim();
  if (!clean) return '';
  const lower = clean.toLowerCase();
  if (SKIP_SOURCE_CODES.has(lower)) return '';
  if (/^[a-z0-9-]+$/i.test(clean)) return lower;
  return '';
}

const SOURCE_NAME_TO_CODE = new Map(
  Object.entries(DEFAULT_SOURCE_NAMES).map(([code, label]) => [normalizeLookupKey(label), code])
);

function parseEntityLink(linkStr, fallbackName = '', fallbackSource = '') {
  const raw = String(linkStr || '').trim();
  if (!raw) {
    return {
      name: String(fallbackName || '').trim(),
      source: normalizeSourceCode(fallbackSource),
    };
  }
  const m = raw.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  const cleanName = m ? m[1].trim() : raw;
  const parenRaw = m ? m[2].trim() : '';
  const parenNorm = normalizeLookupKey(parenRaw);
  const resolvedSource =
    SOURCE_NAME_TO_CODE.get(parenNorm) ||
    normalizeSourceCode(parenRaw) ||
    normalizeSourceCode(fallbackSource);
  return {
    name: cleanName || String(fallbackName || '').trim(),
    source: resolvedSource,
  };
}

function hasCompanionOrMountData(merged) {
  if (!merged || typeof merged !== 'object') return false;
  if (Array.isArray(merged.companions) && merged.companions.length > 0) return true;
  const equipLists = [merged.equipment, merged.gear, merged.weapons, merged.armor, merged.shields];
  for (const list of equipLists) {
    if (!Array.isArray(list)) continue;
    for (const eq of list) {
      if (!eq || typeof eq !== 'object') continue;
      if (isMountEquipment(eq) || isVehicleEquipment(eq)) return true;
      const p = parseEquipmentPlacement(eq);
      if (p.kind === 'mount' || p.kind === 'vehicle') return true;
    }
  }
  return false;
}

function parseSheetData(rawActor) {
  if (!rawActor?.sheetData) return {};
  if (typeof rawActor.sheetData === 'object') return rawActor.sheetData;
  if (typeof rawActor.sheetData === 'string') {
    try {
      const parsed = JSON.parse(rawActor.sheetData);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

export function mergeActorSheetAndRoot(rawActor) {
  if (!rawActor || typeof rawActor !== 'object') return {};
  const sheet = parseSheetData(rawActor);
  const out = { ...sheet };
  for (const [k, v] of Object.entries(rawActor)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

export function normalizeRawSkills(rawSkills) {
  if (Array.isArray(rawSkills)) {
    return rawSkills
      .filter(Boolean)
      .map((entry) => (typeof entry === 'string' ? { name: entry, die: 'd4' } : { ...entry }));
  }
  if (rawSkills && typeof rawSkills === 'object') {
    return Object.entries(rawSkills)
      .filter(([name, val]) => Boolean(name) && val !== null && val !== undefined)
      .map(([name, val]) => {
        if (typeof val === 'object') {
          return { name, ...val };
        }
        return { name, die: String(val) };
      });
  }
  return [];
}

function normalizeHomebrewItem(hb) {
  if (!hb || typeof hb !== 'object') return null;
  const inner = hb.data && typeof hb.data === 'object' ? hb.data : {};
  const merged = { ...hb, ...inner };
  if (!merged.name && !merged.title) return null;
  if (!merged.name) merged.name = merged.title;
  return merged;
}

function resolveHomebrewCatalogType(hb) {
  const rawType = normalizeLookupKey(hb?.type || hb?.category || hb?.contentType || '');
  return HOMEBREW_TYPE_MAP[rawType] || 'equipment';
}

function buildCatalogIndex(catalogItems = [], homebrewItems = []) {
  const byId = new Map();
  const byName = new Map();
  const byBaseName = new Map();

  const register = (item, priority = 0) => {
    if (!item || typeof item !== 'object') return;
    const entry = { item, priority };
    const idCandidates = [item.id, item._id].filter(Boolean).map((v) => String(v).trim());
    for (const id of idCandidates) {
      if (!byId.has(id) || priority > byId.get(id).priority) {
        byId.set(id, entry);
      }
      const lowerId = id.toLowerCase();
      if (!byId.has(lowerId)) byId.set(lowerId, entry);
    }

    const nameKey = normalizeLookupKey(item.name);
    if (nameKey) {
      if (!byName.has(nameKey)) byName.set(nameKey, []);
      byName.get(nameKey).push(entry);
    }

    const baseKey = normalizeLookupKey(stripParentheses(item.name));
    if (baseKey && baseKey !== nameKey) {
      if (!byBaseName.has(baseKey)) byBaseName.set(baseKey, []);
      byBaseName.get(baseKey).push(entry);
    } else if (baseKey) {
      if (!byBaseName.has(baseKey)) byBaseName.set(baseKey, []);
      byBaseName.get(baseKey).push(entry);
    }
  };

  for (const item of catalogItems) register(item, 1);
  for (const item of homebrewItems) register(item, 2);

  return { byId, byName, byBaseName };
}

function pickBestCandidate(candidates, stubSource, stubParen) {
  if (!Array.isArray(candidates) || !candidates.length) return null;
  const scored = candidates.map((entry) => {
    const item = entry.item;
    let score = entry.priority * 10;
    const itemSource = normalizeSourceCode(item.source);
    if (stubSource && itemSource === stubSource) score += 20;
    else if (itemSource === 'swade') score += 5;
    const itemParen = extractParenContent(item.name);
    if (stubParen && itemParen === stubParen) score += 15;
    else if (!itemParen) score += 8;
    return { item, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.item || null;
}

function findCatalogMatch(stub, index) {
  if (!index) return null;
  const stubObj = typeof stub === 'string' ? { name: stub } : stub;
  if (!stubObj) return null;

  const rawId = String(stubObj.id || stubObj._id || '').trim();
  const baseId = stripSeveritySuffix(rawId);
  const stubSource = normalizeSourceCode(stubObj.source);
  const stubNameKey = normalizeLookupKey(stubObj.name);
  const stubBaseKey = normalizeLookupKey(stripParentheses(stubObj.name));
  const stubParen = extractParenContent(stubObj.name);

  if (rawId) {
    const hit = index.byId.get(rawId) || index.byId.get(rawId.toLowerCase());
    if (hit) return hit.item;
  }

  if (baseId && baseId !== rawId) {
    const hit = index.byId.get(baseId) || index.byId.get(baseId.toLowerCase());
    if (hit) return hit.item;
  }

  if (stubNameKey && index.byName.has(stubNameKey)) {
    const best = pickBestCandidate(index.byName.get(stubNameKey), stubSource, stubParen);
    if (best) return best;
  }

  if (stubBaseKey && index.byBaseName.has(stubBaseKey)) {
    const compatible = index.byBaseName.get(stubBaseKey).filter(({ item }) => {
      const candParen = extractParenContent(item.name);
      return !candParen || !stubParen || candParen === stubParen ||
        stubParen === 'maior' || stubParen === 'menor' ||
        stubParen === 'major' || stubParen === 'minor';
    });
    if (compatible.length) {
      return pickBestCandidate(compatible, stubSource, stubParen);
    }
  }

  return null;
}

function mergeWithCatalog(stub, catalogMatch, categoryHint) {
  const stubObj = typeof stub === 'string' ? { name: stub } : { ...stub };
  if (!catalogMatch) return stubObj;

  const merged = { ...catalogMatch };
  for (const [key, val] of Object.entries(stubObj)) {
    if (val === undefined || val === null) continue;
    if (val === '' && merged[key] !== undefined && merged[key] !== '') continue;
    merged[key] = val;
  }

  // Match CharEngine.hydrateCharacter: authoritative catalog weight & batch sizes win for non-custom catalog items
  if (categoryHint === 'equipment' && !stubObj.isCustom && stubObj.source !== 'homebrew') {
    if (catalogMatch.weight !== undefined && stubObj.customWeight === undefined) {
      merged.weight = catalogMatch.weight;
    }
    for (const batchKey of ['batchSize', 'quantityPerPurchase', 'defaultQuantity', 'ammoQuantity']) {
      if (catalogMatch[batchKey] !== undefined) {
        merged[batchKey] = catalogMatch[batchKey];
      }
    }
  }

  if (categoryHint === 'hindrances') {
    const explicitSeverity = detectSeverityFromStub(stubObj);
    if (explicitSeverity) merged.severity = explicitSeverity;
  }

  if (categoryHint === 'skills') {
    if (stubObj.die !== undefined) merged.die = stubObj.die;
    else if (stubObj.level !== undefined) merged.die = stubObj.level;
    if (!merged.attribute && catalogMatch.attribute) merged.attribute = catalogMatch.attribute;
  }

  if (categoryHint === 'powers' && !stubObj.isCustom && stubObj.source !== 'homebrew') {
    if (Array.isArray(catalogMatch.modifiers) && catalogMatch.modifiers.length > 0) {
      merged.modifiers = catalogMatch.modifiers;
    }
    if (Array.isArray(stubObj.powerModifiers) && stubObj.powerModifiers.length > 0) {
      merged.powerModifiers = stubObj.powerModifiers;
    }
    if (catalogMatch.img && !stubObj.customImg) {
      const stubImg = String(stubObj.img || '').trim().toLowerCase();
      if (!stubImg || stubImg.includes('assets/game-icons/') || stubImg.startsWith('systems/swade/assets/icons/')) {
        merged.img = catalogMatch.img;
      }
    }
    if (catalogMatch.templates && !merged.templates) {
      merged.templates = catalogMatch.templates;
    }
  }

  if (stubObj.name) merged.name = stubObj.name;
  merged._hydrated = true;
  return merged;
}

export class ItemHydrator {
  static collectActorSources(rawActor, defaultSource = '') {
    const sources = new Set(['swade']);
    const merged = mergeActorSheetAndRoot(rawActor);

    const addSource = (val) => {
      const code = normalizeSourceCode(val);
      if (code) sources.add(code);
    };

    addSource(defaultSource);
    addSource(merged.source);
    addSource(merged.setting);
    if (Array.isArray(merged.activeSources)) {
      for (const s of merged.activeSources) addSource(s);
    }

    const inspectList = (list) => {
      if (!Array.isArray(list)) return;
      for (const entry of list) {
        if (entry && typeof entry === 'object') addSource(entry.source);
      }
    };

    const inspectEquipLinks = (list) => {
      if (!Array.isArray(list)) return;
      for (const entry of list) {
        if (!entry || typeof entry !== 'object') continue;
        addSource(entry.source);
        if (entry.bestiaryLink) addSource(parseEntityLink(entry.bestiaryLink).source);
        if (entry.vehicleLink) addSource(parseEntityLink(entry.vehicleLink).source);
      }
    };

    inspectList(normalizeRawSkills(merged.skills));
    inspectList(merged.edges);
    inspectList(merged.hindrances);
    inspectList(merged.powers);
    inspectList(merged.specialAbilities || merged.abilities);
    inspectEquipLinks(merged.equipment);
    inspectList(merged.weapons);
    inspectList(merged.armor);
    inspectList(merged.shields);
    inspectEquipLinks(merged.gear);

    if (Array.isArray(merged.companions)) {
      for (const comp of merged.companions) {
        if (!comp || typeof comp !== 'object') continue;
        addSource(comp.source);
        addSource(comp.bestiaryData?.source);
        addSource(comp.vehicleData?.source);
        if (comp.bestiaryLink) addSource(parseEntityLink(comp.bestiaryLink).source);
        if (comp.vehicleLink) addSource(parseEntityLink(comp.vehicleLink).source);
        inspectList(normalizeRawSkills(comp.bestiaryData?.skills || comp.skills));
        inspectList(comp.bestiaryData?.edges || comp.edges);
        inspectList(comp.bestiaryData?.specialAbilities || comp.bestiaryData?.abilities || comp.specialAbilities);
        inspectList(comp.bestiaryData?.weapons || comp.weapons);
      }
    }

    const race = merged.ancestry || merged.race;
    if (race && typeof race === 'object') addSource(race.source);

    return Array.from(sources);
  }

  static buildIndexes(catalogData = { byType: {}, homebrew: [] }) {
    const hbByType = Object.fromEntries(ALL_CATALOG_TYPES.map((t) => [t, []]));
    for (const rawHb of catalogData.homebrew || []) {
      const hb = normalizeHomebrewItem(rawHb);
      if (!hb) continue;
      const targetType = resolveHomebrewCatalogType(hb);
      if (hbByType[targetType]) hbByType[targetType].push(hb);
    }

    const indexes = {};
    for (const type of ALL_CATALOG_TYPES) {
      indexes[type] = buildCatalogIndex(catalogData.byType?.[type] || [], hbByType[type] || []);
    }
    return indexes;
  }

  static hydrateActorWithIndexes(rawActor, indexes = {}) {
    if (!rawActor || typeof rawActor !== 'object') return rawActor;
    const sheet = parseSheetData(rawActor);
    const src = mergeActorSheetAndRoot(rawActor);

    const hydrateList = (list, catalogType) => {
      if (!Array.isArray(list)) return list;
      const index = indexes[catalogType];
      return list.map((entry) => {
        if (!entry) return entry;
        const match = findCatalogMatch(entry, index);
        return mergeWithCatalog(entry, match, catalogType);
      });
    };

    const normalizedSkills = normalizeRawSkills(src.skills);
    src.skills = hydrateList(normalizedSkills, 'skills');

    if (Array.isArray(src.edges)) src.edges = hydrateList(src.edges, 'edges');
    if (Array.isArray(src.hindrances)) src.hindrances = hydrateList(src.hindrances, 'hindrances');
    if (Array.isArray(src.powers)) src.powers = hydrateList(src.powers, 'powers');

    if (Array.isArray(src.specialAbilities)) {
      src.specialAbilities = hydrateList(src.specialAbilities, 'abilities');
    } else if (Array.isArray(src.abilities)) {
      src.abilities = hydrateList(src.abilities, 'abilities');
    }

    if (Array.isArray(src.equipment)) src.equipment = hydrateList(src.equipment, 'equipment');
    if (Array.isArray(src.weapons)) src.weapons = hydrateList(src.weapons, 'equipment');
    if (Array.isArray(src.armor)) src.armor = hydrateList(src.armor, 'equipment');
    if (Array.isArray(src.shields)) src.shields = hydrateList(src.shields, 'equipment');
    if (Array.isArray(src.gear)) src.gear = hydrateList(src.gear, 'equipment');

    const rawRace = src.ancestry ?? src.race;
    if (rawRace) {
      const raceObj = typeof rawRace === 'string' ? { name: rawRace } : rawRace;
      if (raceObj?.name || raceObj?.id) {
        const hydratedRace = mergeWithCatalog(raceObj, findCatalogMatch(raceObj, indexes.races), 'races');
        if (src.ancestry) src.ancestry = hydratedRace;
        else src.race = hydratedRace;
      }
    }

    // Hydrate companions (mounts, vehicles, allies) by cross-linking equipment photos/links & bestiary/vehicle catalogs
    const allEquipmentEntries = [
      ...(Array.isArray(src.equipment) ? src.equipment : []),
      ...(Array.isArray(src.gear) ? src.gear : []),
      ...(Array.isArray(src.weapons) ? src.weapons : []),
      ...(Array.isArray(src.armor) ? src.armor : []),
      ...(Array.isArray(src.shields) ? src.shields : []),
    ].filter((e) => e && typeof e === 'object');

    const equipByRef = new Map();
    const equipByName = new Map();
    for (const eq of allEquipmentEntries) {
      for (const ref of getEquipmentRefIds(eq)) {
        if (!equipByRef.has(ref)) equipByRef.set(ref, eq);
      }
      const nameKey = normalizeLookupKey(eq.customName || eq.name);
      if (nameKey && !equipByName.has(nameKey)) equipByName.set(nameKey, eq);
    }

    const companionsList = Array.isArray(src.companions)
      ? src.companions.filter((c) => c && typeof c === 'object').map((c) => ({ ...c }))
      : [];

    const registeredCompanionRefs = new Set();
    const registeredCompanionNames = new Set();
    for (const comp of companionsList) {
      if (comp.linkedItemId) registeredCompanionRefs.add(String(comp.linkedItemId).trim());
      if (comp.id) registeredCompanionRefs.add(String(comp.id).trim());
      if (comp._id) registeredCompanionRefs.add(String(comp._id).trim());
      const ck = normalizeLookupKey(comp.name);
      if (ck) registeredCompanionNames.add(ck);
    }

    // Synthesize companion entries for purchased mounts/vehicles when the client hasn't saved them into companions[]
    for (const eq of allEquipmentEntries) {
      if (!isMountEquipment(eq) && !isVehicleEquipment(eq)) continue;
      const refs = getEquipmentRefIds(eq);
      const eqName = eq.customName || eq.name;
      const nameKey = normalizeLookupKey(eqName);
      const alreadyLinked =
        refs.some((r) => registeredCompanionRefs.has(r)) ||
        (nameKey && registeredCompanionNames.has(nameKey));
      if (alreadyLinked) continue;

      const primaryRef = refs[0] || `eq_${slugify(eqName)}`;
      const isVeh = isVehicleEquipment(eq);
      companionsList.push({
        id: `companion_${primaryRef}`,
        linkedItemId: primaryRef,
        name: eqName || (isVeh ? 'Veículo' : 'Montaria'),
        type: isVeh ? 'Veículo' : 'Montaria',
        isVehicle: isVeh,
        isMount: !isVeh,
        img: eq.customImg || eq.img || null,
        bestiaryLink: eq.bestiaryLink || null,
        vehicleLink: eq.vehicleLink || null,
        source: eq.source || src.source || '',
        notes: eq.notes || eq.description || '',
      });
      for (const r of refs) registeredCompanionRefs.add(r);
      if (nameKey) registeredCompanionNames.add(nameKey);
    }

    if (companionsList.length) {
      src.companions = companionsList.map((comp) => {
        const linkedEquip =
          (comp.linkedItemId ? equipByRef.get(String(comp.linkedItemId).trim()) : null) ||
          equipByName.get(normalizeLookupKey(comp.name)) ||
          null;

        const linkedRefs = linkedEquip ? getEquipmentRefIds(linkedEquip) : [];
        if (!comp.linkedItemId && linkedRefs.length) {
          comp.linkedItemId = linkedRefs[0];
        }

        const compTypeLower = String(comp.type || '').toLowerCase();
        const isVeh =
          Boolean(comp.isVehicle || comp.vehicleData) ||
          /ve[ií]culo|vehicle/.test(compTypeLower) ||
          Boolean(linkedEquip && isVehicleEquipment(linkedEquip));

        const rawLink = isVeh
          ? comp.vehicleLink || linkedEquip?.vehicleLink || linkedEquip?.bestiaryLink || ''
          : comp.bestiaryLink || linkedEquip?.bestiaryLink || '';
        const parsedLink = parseEntityLink(
          rawLink,
          comp.name || linkedEquip?.name || '',
          comp.source || linkedEquip?.source || ''
        );

        if (isVeh) {
          const vehStub = {
            id: comp.vehicleId || comp.vehicleData?.id || undefined,
            name: parsedLink.name || comp.name,
            source: parsedLink.source,
          };
          const vehMatch = indexes.vehicles ? findCatalogMatch(vehStub, indexes.vehicles) : null;
          const mergedVeh = {
            ...(vehMatch || {}),
            ...(comp.vehicleData && typeof comp.vehicleData === 'object' ? comp.vehicleData : {}),
          };
          if (vehMatch && (!comp.vehicleData || Object.keys(mergedVeh).length > 0)) {
            comp.vehicleData = mergedVeh;
          }
          comp.img =
            comp.customImg ||
            linkedEquip?.customImg ||
            comp.img ||
            linkedEquip?.img ||
            mergedVeh.img ||
            null;
          comp.description = comp.description || linkedEquip?.description || mergedVeh.description || '';
          comp.isVehicle = true;
          return comp;
        }

        const existingBestiary = comp.bestiaryData && typeof comp.bestiaryData === 'object' ? comp.bestiaryData : null;
        const bestiaryStub = {
          id: comp.bestiaryId || existingBestiary?.id || undefined,
          name: parsedLink.name || comp.name,
          source: parsedLink.source,
        };
        const bestiaryMatch = indexes.bestiary ? findCatalogMatch(bestiaryStub, indexes.bestiary) : null;

        let mergedBestiary = existingBestiary ? { ...existingBestiary } : {};
        if (bestiaryMatch) {
          mergedBestiary = { ...bestiaryMatch, ...mergedBestiary };
          // Keep rich catalog arrays if companion stub carried only empty placeholders
          for (const key of ['skills', 'edges', 'hindrances', 'powers', 'specialAbilities', 'abilities', 'weapons', 'equipment']) {
            if (Array.isArray(bestiaryMatch[key]) && bestiaryMatch[key].length && (!Array.isArray(existingBestiary?.[key]) || !existingBestiary[key].length)) {
              mergedBestiary[key] = bestiaryMatch[key];
            }
          }
          if (bestiaryMatch.attributes && (!existingBestiary?.attributes || !Object.keys(existingBestiary.attributes).length)) {
            mergedBestiary.attributes = { ...bestiaryMatch.attributes };
          }
        }

        if (mergedBestiary && Object.keys(mergedBestiary).length > 0) {
          if (mergedBestiary.skills) mergedBestiary.skills = hydrateList(normalizeRawSkills(mergedBestiary.skills), 'skills');
          if (Array.isArray(mergedBestiary.edges)) mergedBestiary.edges = hydrateList(mergedBestiary.edges, 'edges');
          if (Array.isArray(mergedBestiary.hindrances)) mergedBestiary.hindrances = hydrateList(mergedBestiary.hindrances, 'hindrances');
          if (Array.isArray(mergedBestiary.powers)) mergedBestiary.powers = hydrateList(mergedBestiary.powers, 'powers');
          if (Array.isArray(mergedBestiary.specialAbilities)) mergedBestiary.specialAbilities = hydrateList(mergedBestiary.specialAbilities, 'abilities');
          if (Array.isArray(mergedBestiary.abilities)) mergedBestiary.abilities = hydrateList(mergedBestiary.abilities, 'abilities');
          if (Array.isArray(mergedBestiary.weapons)) mergedBestiary.weapons = hydrateList(mergedBestiary.weapons, 'equipment');
          if (Array.isArray(mergedBestiary.equipment)) mergedBestiary.equipment = hydrateList(mergedBestiary.equipment, 'equipment');
          comp.bestiaryData = mergedBestiary;
        }

        // Photo & name priority: reflect renamed equipment (e.g. renameVehicle) unless companion has distinct custom name
        const parsedLinkName = parsedLink.name || '';
        const eqCustomName = linkedEquip?.customName ? String(linkedEquip.customName).trim() : '';
        if (
          eqCustomName &&
          (!comp.name ||
            (parsedLinkName && normalizeLookupKey(comp.name) === normalizeLookupKey(parsedLinkName)))
        ) {
          comp.name = eqCustomName;
        }
        comp.sourceName =
          comp.sourceName ||
          src.sourceName ||
          DEFAULT_SOURCE_NAMES[src.source] ||
          DEFAULT_SOURCE_NAMES[comp.source] ||
          '';

        // Photo priority: explicit companion custom/equipment photo before generic bestiary art
        comp.img =
          comp.customImg ||
          linkedEquip?.customImg ||
          comp.img ||
          linkedEquip?.img ||
          mergedBestiary?.img ||
          null;
        comp.description = comp.description || linkedEquip?.description || mergedBestiary?.description || '';
        return comp;
      });
    }

    // Remove raw nested sheetData wrapper on the hydrated copy so converters work cleanly on root fields
    if ('sheetData' in src) {
      src._rawSheetData = sheet;
      delete src.sheetData;
    }

    src._hydrated = true;
    return src;
  }

  static async hydrateActor(rawActor, client, { includeHomebrew = true, defaultSource = '' } = {}) {
    if (!rawActor || typeof rawActor !== 'object' || !client) return rawActor;
    if (rawActor._hydrated) return rawActor;

    const merged = mergeActorSheetAndRoot(rawActor);
    const sources = this.collectActorSources(rawActor, defaultSource);
    const types = hasCompanionOrMountData(merged) ? ALL_CATALOG_TYPES : ITEM_CATALOG_TYPES;
    const catalogData = await client.getCatalogsForSources(sources, types, { includeHomebrew });
    const indexes = this.buildIndexes(catalogData);
    return this.hydrateActorWithIndexes(rawActor, indexes);
  }
}
