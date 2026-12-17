import {
  ATTR_FORMULA_REPLACEMENTS,
  PTBR_ATTR_MAP,
  RANK_MAP,
  SERVER_PRESETS,
  SKILL_DEFAULT_ATTR_PTBR,
} from '../constants.mjs';

const VALID_DIE_SIDES = [4, 6, 8, 10, 12];

export function randomId(length = 16) {
  if (globalThis.foundry?.utils?.randomID) {
    return globalThis.foundry.utils.randomID(length);
  }
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

export function slugify(text) {
  let slug = String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .substring(0, 64)
    .replace(/-+$/g, '');
  if (!slug) return 'item';
  // "any" is a reserved SWID rejected by SWADE v6 validateSwid
  if (slug === 'any') return 'any-item';
  return slug;
}

const HTML_ENTITY_MAP = Object.freeze({
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  '#39': "'",
  ndash: '–',
  mdash: '—',
  hellip: '…',
  bull: '•',
  ccedil: 'ç',
  Ccedil: 'Ç',
  atilde: 'ã',
  Atilde: 'Ã',
  otilde: 'õ',
  Otilde: 'Õ',
  aacute: 'á',
  Aacute: 'Á',
  eacute: 'é',
  Eacute: 'É',
  iacute: 'í',
  Iacute: 'Í',
  oacute: 'ó',
  Oacute: 'Ó',
  uacute: 'ú',
  Uacute: 'Ú',
  acirc: 'â',
  Acirc: 'Â',
  ecirc: 'ê',
  Ecirc: 'Ê',
  ocirc: 'ô',
  Ocirc: 'Ô',
  agrave: 'à',
  Agrave: 'À',
});

export function decodeHtmlEntities(text) {
  if (!text) return '';
  return String(text).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (full, ent) => {
    if (ent in HTML_ENTITY_MAP) return HTML_ENTITY_MAP[ent];
    if (ent.startsWith('#x') || ent.startsWith('#X')) {
      const cp = parseInt(ent.slice(2), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
    }
    if (ent.startsWith('#')) {
      const cp = parseInt(ent.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
    }
    return full;
  });
}

export function stripHtml(html) {
  if (!html) return '';
  return decodeHtmlEntities(String(html).replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

const DICE_FORMULA_TOKEN =
  '(?:@attributes\\.[a-z_.]+|@[a-z_][a-z0-9_.]*|\\d*d\\d+(?:x\\d*|!\\d*|p|k[hl]?\\d*|min\\d+|max\\d+)?|\\d+(?:\\.\\d+)?|\\([^()]+\\))';
const VALID_FORMULA_REGEX = new RegExp(
  `^\\s*[+-]?\\s*${DICE_FORMULA_TOKEN}(?:\\s*[+\\-*/]\\s*${DICE_FORMULA_TOKEN})*\\s*$`,
  'i'
);

export function isValidFoundryFormula(expr) {
  const raw = String(expr ?? '').trim();
  if (!raw) return true;
  if (typeof globalThis.Roll?.validate === 'function') {
    try {
      return Boolean(globalThis.Roll.validate(raw));
    } catch (_err) {
      return false;
    }
  }
  return VALID_FORMULA_REGEX.test(raw);
}

export function normalizeFormula(expr, { validateFoundry = false } = {}) {
  if (expr === undefined || expr === null) return '';
  let out = String(expr)
    .replace(/[\u2012\u2013\u2014\u2212]/g, '-')
    .replace(/\s*×\s*/g, '*')
    .trim();
  if (!out || out === '-' || out === '—') return '';
  if (validateFoundry) {
    out = out.replace(/\s*\([^)]+\)\s*$/g, '').trim();
  }
  out = out.replace(
    /\b(\d+)\s*x\s*(?=@?(?:for(?:ca|ça)?|str|agi|ast|sma|esp|spi|vig|d\d+))/gi,
    '$1*'
  );
  for (const [pattern, replacement] of ATTR_FORMULA_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }
  if (validateFoundry && out && !isValidFoundryFormula(out)) {
    return '';
  }
  return out;
}

export function normalizePowerRange(rangeVal) {
  const raw = String(rangeVal ?? '').trim();
  if (!raw) return '@sma';
  const lower = raw.toLowerCase();
  if (/^ast[uú]cia\s*[x×*]\s*(\d+)$/i.test(lower)) {
    const m = lower.match(/(\d+)/);
    return `@sma*${m[1]}`;
  }
  if (/^ast[uú]cia$/i.test(lower) || lower === 'smarts') return '@sma';
  if (/^esp[ií]rito$/i.test(lower) || lower === 'spirit') return '@spi';
  if (/^vigor$/i.test(lower)) return '@vig';
  if (/^for[cç]a$/i.test(lower) || lower === 'strength') return '@str';
  if (/^agilidade$/i.test(lower) || lower === 'agility') return '@agi';
  return normalizeFormula(raw);
}

export function parseDie(val, fallbackSides = 4) {
  if (val === undefined || val === null || val === '') {
    return { sides: fallbackSides, modifier: 0 };
  }
  if (typeof val === 'number') {
    return boundTraitDie(val, 0);
  }
  if (typeof val === 'object') {
    const sides = parseInt(val.sides ?? val.value ?? fallbackSides, 10) || fallbackSides;
    const modifier = parseInt(val.modifier ?? 0, 10) || 0;
    return boundTraitDie(sides, modifier);
  }
  const str = String(val).trim().toLowerCase();
  const match = str.match(/d?(\d+)(?:\s*([+-]\s*\d+))?/);
  if (!match) return { sides: fallbackSides, modifier: 0 };
  const sides = parseInt(match[1], 10) || fallbackSides;
  const modifier = match[2] ? parseInt(match[2].replace(/\s+/g, ''), 10) || 0 : 0;
  return boundTraitDie(sides, modifier);
}

export function boundTraitDie(sides, modifier = 0) {
  let boundedSides = Number(sides) || 4;
  let mod = Number(modifier) || 0;
  if (boundedSides > 12) {
    const extraSteps = Math.max(1, Math.round((boundedSides - 12) / 2));
    boundedSides = 12;
    mod += extraSteps;
  } else if (boundedSides < 4) {
    boundedSides = 4;
  } else if (!VALID_DIE_SIDES.includes(boundedSides)) {
    boundedSides = VALID_DIE_SIDES.reduce((prev, curr) =>
      Math.abs(curr - boundedSides) < Math.abs(prev - boundedSides) ? curr : prev
    );
  }
  return { sides: boundedSides, modifier: mod };
}

export function parseAttributeKey(attr) {
  if (!attr) return '';
  const key = String(attr).trim().toLowerCase();
  return PTBR_ATTR_MAP[key] || '';
}

export function inferSkillAttribute(skillName, explicitAttr = '') {
  const direct = parseAttributeKey(explicitAttr);
  if (direct) return direct;
  const key = String(skillName || '').trim().toLowerCase();
  return SKILL_DEFAULT_ATTR_PTBR[key] || '';
}

export function parseNumericPrice(val) {
  if (typeof val === 'number' && !Number.isNaN(val)) return val;
  if (val === undefined || val === null) return 0;
  const str = String(val).trim();
  if (!str || str === '-' || str === '—') return 0;
  const cleaned = str.replace(/[^0-9.,-]/g, '').replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(',', '.');
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : 0;
}

export function parseNumericValue(val, fallback = 0) {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val === undefined || val === null || val === '') return fallback;
  const match = String(val).match(/-?\d+(?:[.,]\d+)?/);
  if (!match) return fallback;
  const num = Number(match[0].replace(',', '.'));
  return Number.isFinite(num) ? num : fallback;
}

export function parseIntValue(val, fallback = 0, { min = null, max = null } = {}) {
  let num = Math.round(parseNumericValue(val, fallback));
  if (!Number.isFinite(num)) num = fallback;
  if (min !== null && num < min) num = min;
  if (max !== null && num > max) num = max;
  return num;
}

export function parseNullableInt(val, { min = null } = {}) {
  if (val === null || val === undefined || val === '') return null;
  const parsed = parseNumericValue(val, NaN);
  if (!Number.isFinite(parsed)) return null;
  const num = Math.round(parsed);
  return min !== null && num < min ? min : num;
}

const LOCAL_SWADETOOLS_ORIGIN_RE = /^http:\/\/(?:localhost|127\.0\.0\.1):(?:3030|3031)(?=[\/?]|$)/i;
const LOCAL_SWADETOOLS_GLOBAL_RE = /http:\/\/(?:localhost|127\.0\.0\.1):(?:3030|3031)(?=[\/?"'\s]|$)/gi;

export function isLocalSwadeToolsUrl(url) {
  return LOCAL_SWADETOOLS_ORIGIN_RE.test(String(url || '').trim());
}

export function isRemoteHttpsContext(locationObj = globalThis.window?.location) {
  if (!locationObj || String(locationObj.protocol || '').toLowerCase() !== 'https:') return false;
  const host = String(locationObj.hostname || '').toLowerCase();
  return Boolean(host && host !== 'localhost' && host !== '127.0.0.1');
}

export function resolveEffectiveBaseUrl(
  baseUrl = SERVER_PRESETS.prod,
  locationObj = globalThis.window?.location
) {
  const clean = String(baseUrl || SERVER_PRESETS.prod).trim().replace(/\/+$/, '');
  if (!clean) return SERVER_PRESETS.prod;
  if (isRemoteHttpsContext(locationObj) && isLocalSwadeToolsUrl(clean)) {
    return SERVER_PRESETS.prod;
  }
  return clean;
}

export function rewriteLegacyLocalSwadeToolsUrl(
  rawUrl,
  baseUrl = SERVER_PRESETS.prod,
  locationObj = globalThis.window?.location
) {
  const str = String(rawUrl || '').trim();
  if (!str) return str;
  const effectiveBase = resolveEffectiveBaseUrl(baseUrl, locationObj);
  if (isLocalSwadeToolsUrl(effectiveBase)) return str;
  return str.replace(LOCAL_SWADETOOLS_GLOBAL_RE, effectiveBase);
}

const BROKEN_REMOTE_IMAGE_URLS = new Set();

export function markBrokenImageUrl(url) {
  const key = String(url || '').trim();
  if (key && /^https?:\/\//i.test(key)) {
    BROKEN_REMOTE_IMAGE_URLS.add(key);
  }
}

export function isKnownBrokenImageUrl(url) {
  const key = String(url || '').trim();
  return Boolean(key && BROKEN_REMOTE_IMAGE_URLS.has(key));
}

export function clearBrokenImageCache() {
  BROKEN_REMOTE_IMAGE_URLS.clear();
}

export function normalizeFoundryBuiltinIconPath(imgPath) {
  const str = String(imgPath || '').trim();
  if (!str) return '';
  const cleaned = str.replace(/^\/+/, '');
  const withoutOrigin = cleaned.replace(/^https?:\/\/[^/]+\/+/, '');

  if (/^systems?\/swade\/assets\/official\/wildcard\.svg$/i.test(withoutOrigin)) {
    return 'systems/swade/assets/ui/wildcard.svg';
  }
  if (/^systems?\/swade\/assets\/official\/extrabold\.svg$/i.test(withoutOrigin)) {
    return 'systems/swade/assets/ui/wildcard-dark.svg';
  }
  if (/^system\/swade\//i.test(withoutOrigin)) {
    return `systems/${withoutOrigin.slice('system/'.length)}`;
  }
  if (/^assets\/cartas-de-estado\/SAVAGEWORLDS_EA_-_RPPEG-BAE01_-_BA_ESTADO_VERSO\.webp$/i.test(withoutOrigin)) {
    return 'assets/cartas-de-estado/SAVAGEWORLDS_EA_-_RPPEG-BAE01_-_BA_ESTADO_VERSO.jpg';
  }
  if (/^assets\/rules\/criaturas-selvagens\/tokens\/generico\.webp$/i.test(withoutOrigin)) {
    return 'systems/swade/assets/ui/wildcard.svg';
  }
  if (/^assets\/icons\//i.test(cleaned)) {
    return `icons/${cleaned.slice('assets/icons/'.length)}`;
  }
  const remoteMatch = str.match(/^https?:\/\/[^/]+\/assets\/icons\/(.+)$/i);
  if (remoteMatch?.[1]) {
    return `icons/${remoteMatch[1]}`;
  }
  return str;
}

export function resolveImageUrl(imgPath, baseUrl = SERVER_PRESETS.prod, fallback = 'icons/svg/mystery-man.svg') {
  const cleanBase = resolveEffectiveBaseUrl(baseUrl);
  const raw = normalizeFoundryBuiltinIconPath(rewriteLegacyLocalSwadeToolsUrl(imgPath, cleanBase));
  if (!raw) return fallback;
  let resolved = raw;
  if (
    !raw.startsWith('http://') &&
    !raw.startsWith('https://') &&
    !raw.startsWith('data:') &&
    !raw.startsWith('systems/') &&
    !raw.startsWith('icons/') &&
    !raw.startsWith('modules/')
  ) {
    const rel = raw.replace(/^\/+/, '');
    const encodedRel = rel.includes('%') ? rel : encodeURI(rel);
    resolved = `${cleanBase}/${encodedRel}`;
  }
  if (isKnownBrokenImageUrl(resolved)) {
    return fallback;
  }
  return resolved;
}

export function bindImageFallbackListener(root, defaultFallback = 'icons/svg/item-bag.svg') {
  if (!root || root.dataset?.swadetoolsImgFallbackBound === 'true') return;
  if (root.dataset) root.dataset.swadetoolsImgFallbackBound = 'true';
  root.addEventListener(
    'error',
    (ev) => {
      const img = ev?.target;
      if (!img || String(img.tagName || '').toUpperCase() !== 'IMG') return;
      const currentAttr = String(img.getAttribute?.('src') || '').trim();
      const failedSrc = String(img.currentSrc || img.src || currentAttr).trim();
      if (failedSrc && /^https?:\/\//i.test(failedSrc)) {
        markBrokenImageUrl(failedSrc);
      }
      const primary = String(img.dataset?.fallbackImg || '').trim();
      const secondary = String(img.dataset?.secondaryFallback || defaultFallback || '').trim();
      if (primary && currentAttr !== primary) {
        delete img.dataset.fallbackImg;
        img.src = primary;
        return;
      }
      if (secondary && currentAttr !== secondary) {
        if (img.dataset) delete img.dataset.secondaryFallback;
        img.src = secondary;
      }
    },
    true
  );
}

export function normalizeRichHtml(html, { baseUrl = SERVER_PRESETS.prod, activePacks = null } = {}) {
  if (!html) return '';
  let out = rewriteLegacyLocalSwadeToolsUrl(String(html), baseUrl);

  // Resolve relative image src inside HTML blocks (e.g. assets/rules/...)
  out = out.replace(/(<img\b[^>]*\bsrc=["'])([^"']+)(["'])/gi, (_full, pre, src, post) => {
    const resolved = resolveImageUrl(src, baseUrl, src);
    return `${pre}${resolved}${post}`;
  });

  // Preserve @UUID links only if the compendium exists locally (or no pack filter was given)
  if (activePacks instanceof Set) {
    out = out.replace(/@UUID\[([^\]]+)\]\{([^}]+)\}/g, (match, uuid, label) => {
      if (uuid.startsWith('Compendium.')) {
        const parts = uuid.split('.');
        const collectionId = parts.length >= 3 ? `${parts[1]}.${parts[2]}` : '';
        if (collectionId && !activePacks.has(collectionId)) {
          return `<strong>${label}</strong>`;
        }
      }
      return match;
    });
  }

  return out;
}

export function parseRequirements(reqInput) {
  const defaultRank = { type: 'rank', selector: '', value: 0, label: '', combinator: 'and' };
  const VALID_TYPES = new Set([
    'wildCard',
    'rank',
    'attribute',
    'skill',
    'power',
    'edge',
    'hindrance',
    'ancestry',
    'other',
  ]);

  if (Array.isArray(reqInput) && reqInput.length > 0 && typeof reqInput[0] === 'object') {
    const out = [];
    let seenRank = false;
    let seenWildCard = false;
    for (const r of reqInput) {
      if (!r || typeof r !== 'object') continue;
      const reqType = VALID_TYPES.has(r.type) ? r.type : 'other';
      // SWADE EdgeData forbids >1 rank or >1 wildCard requirement
      if (reqType === 'rank') {
        if (seenRank) continue;
        seenRank = true;
      } else if (reqType === 'wildCard') {
        if (seenWildCard) continue;
        seenWildCard = true;
      }
      let val = r.value ?? '';
      if (reqType === 'rank') {
        if (typeof val === 'string') {
          val = RANK_MAP[val.trim().toLowerCase()] ?? parseIntValue(val, 0, { min: 0, max: 4 });
        } else {
          val = parseIntValue(val, 0, { min: 0, max: 4 });
        }
      }
      out.push({
        type: reqType,
        selector: r.selector ? slugify(r.selector) : '',
        value: val,
        label: r.label ?? '',
        combinator: r.combinator === 'or' ? 'or' : 'and',
      });
    }
    if (!seenRank) out.unshift(defaultRank);
    return out;
  }

  if (!reqInput || typeof reqInput !== 'string') return [defaultRank];

  const trimmed = reqInput.trim();
  if (!trimmed || /^nenhum(a)?$/i.test(trimmed)) return [defaultRank];

  const parts = trimmed.split(',').map((s) => s.trim()).filter(Boolean);
  const requirements = [];
  let hasRank = false;
  let hasWildCard = false;

  for (const part of parts) {
    const lower = part.toLowerCase();

    if (RANK_MAP[lower] !== undefined) {
      if (!hasRank) {
        hasRank = true;
        requirements.push({ type: 'rank', selector: '', value: RANK_MAP[lower], label: '', combinator: 'and' });
      }
      continue;
    }

    if (lower === 'curinga' || lower === 'carta selvagem' || lower === 'wild card') {
      if (!hasWildCard) {
        hasWildCard = true;
        requirements.push({ type: 'wildCard', selector: '', value: true, label: '', combinator: 'and' });
      }
      continue;
    }

    const attrMatch = lower.match(/^(agilidade|ast[uú]cia|esp[ií]rito|for[cç]a|vigor|agility|smarts|spirit|strength|vigor)\s+d(\d+(?:\+\d+)?)/i);
    if (attrMatch) {
      const attrKey = parseAttributeKey(attrMatch[1]);
      requirements.push({
        type: 'attribute',
        selector: attrKey,
        value: `d${attrMatch[2]}`,
        label: part,
        combinator: 'and',
      });
      continue;
    }

    const skillMatch = part.match(/^(.+?)\s+(d\d+(?:\+\d+)?)$/i);
    if (skillMatch) {
      requirements.push({
        type: 'skill',
        selector: slugify(skillMatch[1]),
        value: skillMatch[2].toLowerCase(),
        label: part,
        combinator: 'and',
      });
      continue;
    }

    requirements.push({
      type: 'other',
      selector: '',
      value: part,
      label: part,
      combinator: 'and',
    });
  }

  if (!hasRank) {
    requirements.unshift(defaultRank);
  }
  return requirements;
}

export function normalizeAuraSpec(auraRaw, itemName = '') {
  if (!auraRaw || typeof auraRaw !== 'object') return null;
  const radius = Math.max(1, parseNumericValue(auraRaw.radius, 5));
  const alignment = String(auraRaw.alignment || auraRaw.aura || 'Ally');
  return {
    isAura: true,
    name: String(auraRaw.name || itemName || 'Aura SWADEtools'),
    radius,
    alignment,
    ignoreSelf: auraRaw.ignoreSelf !== false,
    onlySelf: Boolean(auraRaw.onlySelf),
    modifiers: Array.isArray(auraRaw.modifiers) ? auraRaw.modifiers : [],
    statuses: Array.isArray(auraRaw.statuses) ? auraRaw.statuses : [],
    duration: auraRaw.duration || null,
  };
}

export function buildActiveAurasFlag(auraRaw, itemName = '') {
  const spec = normalizeAuraSpec(auraRaw, itemName);
  if (!spec) return null;
  return {
    isAura: true,
    aura: spec.alignment,
    nameOverride: spec.name,
    radius: String(spec.radius),
    alignment: '',
    type: '',
    customCheck: '',
    ignoreSelf: spec.ignoreSelf,
    height: false,
  };
}

export function isSwadeToolsManagedEffect(effect) {
  const sw = effect?.flags?.swadetools;
  if (!sw || typeof sw !== 'object') return false;
  return Boolean(
    sw.managedEffect === true ||
      sw.generated === true ||
      sw.powerModifierManaged === true ||
      (effect?.type === 'modifier' && ('isUniversal' in sw || 'category' in sw))
  );
}

function safeDeepClone(val) {
  if (globalThis.foundry?.utils?.deepClone) {
    return globalThis.foundry.utils.deepClone(val);
  }
  return val === undefined ? undefined : JSON.parse(JSON.stringify(val));
}

function effectContentSignature(eff) {
  const sw = eff?.flags?.swadetools || null;
  return JSON.stringify({
    name: eff?.name || '',
    type: eff?.type || 'base',
    img: eff?.img || '',
    transfer: Boolean(eff?.transfer),
    description: eff?.description || '',
    changes: Array.isArray(eff?.changes) ? eff.changes : Array.isArray(eff?.system?.changes) ? eff.system.changes : [],
    cost: eff?.system?.cost ?? null,
    limit: eff?.system?.limit ?? null,
    level: eff?.system?.level ?? null,
    statuses: Array.isArray(eff?.statuses) ? eff.statuses : [],
    sw,
  });
}

export function computeManagedEffectDiff(existingEffects = [], incomingEffects = []) {
  const manual = [];
  const prevManaged = [];
  for (const eff of existingEffects || []) {
    const plain = typeof eff?.toObject === 'function' ? eff.toObject() : safeDeepClone(eff);
    if (!plain) continue;
    if (isSwadeToolsManagedEffect(plain)) {
      prevManaged.push(plain);
    } else {
      manual.push(plain);
    }
  }

  const usedPrevIds = new Set();
  const keptManaged = [];
  const toUpdate = [];
  const toCreate = [];

  for (const inc of incomingEffects || []) {
    const cloned = safeDeepClone(inc);
    if (!cloned) continue;
    const incKey = cloned?.flags?.swadetools?.effectKey || '';
    const incSig = effectContentSignature(cloned);

    const findUnused = (pred) =>
      prevManaged.find((p) => {
        const pid = p?._id || p?.id;
        if (pid && usedPrevIds.has(String(pid))) return false;
        return pred(p);
      });

    const matchPrev =
      findUnused((p) => effectContentSignature(p) === incSig) ||
      (incKey ? findUnused((p) => p?.flags?.swadetools?.effectKey === incKey) : null) ||
      findUnused((p) => p?.name === cloned.name && p?.type === cloned.type);

    if (matchPrev) {
      const pid = matchPrev._id || matchPrev.id;
      if (pid) {
        usedPrevIds.add(String(pid));
        cloned._id = pid;
      }
      if (effectContentSignature(matchPrev) === incSig) {
        keptManaged.push(cloned);
      } else {
        toUpdate.push(cloned);
      }
    } else {
      toCreate.push(cloned);
    }
  }

  const idsToDelete = prevManaged
    .map((p) => p?._id || p?.id)
    .filter((id) => Boolean(id) && !usedPrevIds.has(String(id)))
    .map((id) => String(id));

  const mergedAll = [...manual, ...keptManaged, ...toUpdate, ...toCreate];
  const changed = idsToDelete.length > 0 || toUpdate.length > 0 || toCreate.length > 0;
  return { manual, prevManaged, keptManaged, toUpdate, toCreate, idsToDelete, mergedAll, changed };
}

export function mergeNonDestructiveEffects(existingEffects = [], incomingEffects = []) {
  return computeManagedEffectDiff(existingEffects, incomingEffects).mergedAll;
}

export async function reconcileManagedActiveEffects(
  parentDoc,
  incomingEffects = [],
  { syncOpts = { swadetoolsSync: true } } = {}
) {
  if (!parentDoc) return { deleted: 0, updated: 0, created: 0, changed: false };
  const currentArr = (parentDoc.effects ? Array.from(parentDoc.effects) : []).map((ef) =>
    typeof ef?.toObject === 'function' ? ef.toObject() : safeDeepClone(ef)
  );
  const diff = computeManagedEffectDiff(currentArr, incomingEffects);
  if (!diff.changed) {
    return { deleted: 0, updated: 0, created: 0, changed: false };
  }

  if (
    typeof parentDoc.deleteEmbeddedDocuments === 'function' &&
    typeof parentDoc.createEmbeddedDocuments === 'function'
  ) {
    const canUpdate = typeof parentDoc.updateEmbeddedDocuments === 'function';
    const extraDeleteIds = canUpdate
      ? []
      : diff.toUpdate.map((u) => u._id).filter(Boolean);
    const allDeletes = [...diff.idsToDelete, ...extraDeleteIds];
    const allCreates = canUpdate ? diff.toCreate : [...diff.toUpdate, ...diff.toCreate];

    if (allDeletes.length > 0) {
      await parentDoc.deleteEmbeddedDocuments('ActiveEffect', allDeletes, { ...syncOpts });
    }
    if (canUpdate && diff.toUpdate.length > 0) {
      await parentDoc.updateEmbeddedDocuments('ActiveEffect', diff.toUpdate, { ...syncOpts });
    }
    if (allCreates.length > 0) {
      await parentDoc.createEmbeddedDocuments('ActiveEffect', allCreates, { ...syncOpts });
    }
  } else if (typeof parentDoc.update === 'function') {
    await parentDoc.update({ effects: diff.mergedAll }, { ...syncOpts });
    if (Array.isArray(parentDoc.effects)) {
      parentDoc.effects = diff.mergedAll;
    }
  } else if (Array.isArray(parentDoc.effects)) {
    parentDoc.effects = diff.mergedAll;
  }

  return {
    deleted: diff.idsToDelete.length,
    updated: diff.toUpdate.length,
    created: diff.toCreate.length,
    changed: true,
  };
}

const PRESERVED_THIRD_PARTY_FLAG_NS = ['autoanimations', 'ActiveAuras', 'auraeffects', 'automated-evocations'];

export function mergeNonDestructiveItemFlags(existingFlags = {}, incomingFlags = {}) {
  const merged = safeDeepClone(existingFlags || {});
  const inc = safeDeepClone(incomingFlags || {});

  for (const [ns, val] of Object.entries(inc)) {
    if (ns === 'swadetools') {
      const prevSw = existingFlags?.swadetools || {};
      const nextSw = { ...(val || {}) };
      if (!nextSw.linkedAmmoId && prevSw.linkedAmmoId) {
        nextSw.linkedAmmoId = prevSw.linkedAmmoId;
      }
      if (!nextSw.caliber && prevSw.caliber) {
        nextSw.caliber = prevSw.caliber;
      }
      if (!nextSw.containerId && prevSw.containerId && nextSw.isCurrencyItem) {
        nextSw.containerId = prevSw.containerId;
      }
      nextSw.managedFlags = {
        ...(prevSw.managedFlags || {}),
        ...(nextSw.managedFlags || {}),
      };
      for (const ns of PRESERVED_THIRD_PARTY_FLAG_NS) {
        if (prevSw.managedFlags?.[ns] === false) {
          nextSw.managedFlags[ns] = false;
        }
      }
      merged.swadetools = nextSw;
      continue;
    }

    if (PRESERVED_THIRD_PARTY_FLAG_NS.includes(ns)) {
      const hadExisting = existingFlags?.[ns] !== undefined && existingFlags?.[ns] !== null;
      const prevManaged = existingFlags?.swadetools?.managedFlags?.[ns];
      const wasManagedBefore = Boolean(prevManaged);
      if (prevManaged === false || (hadExisting && !wasManagedBefore)) {
        continue;
      }
      merged[ns] = val;
      merged.swadetools = merged.swadetools || {};
      merged.swadetools.managedFlags = merged.swadetools.managedFlags || {};
      merged.swadetools.managedFlags[ns] = true;
      continue;
    }

    merged[ns] = val;
  }

  return merged;
}

function modifierToSwadeChange(mod) {
  if (!mod || !mod.type) return null;
  const rawVal = mod.value ?? 0;
  const numVal = Number(rawVal);

  switch (mod.type) {
    case 'pace':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.pace.ground', type: 'add', value: String(numVal) }
        : null;
    case 'pace_fly':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.pace.fly', type: 'add', value: String(numVal) }
        : null;
    case 'pace_swim':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.pace.swim', type: 'add', value: String(numVal) }
        : null;
    case 'pace_burrow':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.pace.burrow', type: 'add', value: String(numVal) }
        : null;
    case 'run_die':
    case 'running_die': {
      const parsed = parseDie(rawVal, 6);
      return parsed.sides >= 4
        ? { key: 'system.pace.running.die', type: 'upgrade', value: String(parsed.sides) }
        : null;
    }
    case 'run_bonus':
    case 'running_mod':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.pace.running.mod', type: 'add', value: String(numVal) }
        : null;
    case 'toughness':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.stats.toughness.value', type: 'add', value: String(numVal) }
        : null;
    case 'armor': {
      const part = String(mod.target || '').toLowerCase();
      if (part && part !== 'torso' && part !== 'all') return null;
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.stats.toughness.armor', type: 'add', value: String(numVal) }
        : null;
    }
    case 'natural_armor':
    case 'armor_bonus':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.stats.toughness.armor', type: 'add', value: String(numVal) }
        : null;
    case 'parry':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.stats.parry.value', type: 'add', value: String(numVal) }
        : null;
    case 'size':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.stats.size', type: 'add', value: String(numVal) }
        : null;
    case 'bennies':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.bennies.max', type: 'add', value: String(numVal) }
        : null;
    case 'wound_ignore':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.wounds.ignored', type: 'add', value: String(numVal) }
        : null;
    case 'fatigue_ignore':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.fatigue.ignored', type: 'add', value: String(numVal) }
        : null;
    case 'wound_max':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.wounds.max', type: 'add', value: String(numVal) }
        : null;
    case 'fatigue_max':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.fatigue.max', type: 'add', value: String(numVal) }
        : null;
    case 'encumbrance_steps':
    case 'encumbrance_multiplier': {
      const steps = mod.type === 'encumbrance_multiplier' ? (numVal >= 2 ? 1 : numVal) : numVal;
      return Number.isFinite(steps) && steps !== 0
        ? { key: 'system.attributes.strength.encumbranceSteps', type: 'add', value: String(steps) }
        : null;
    }
    case 'skill_bonus':
    case 'skill_penalty':
      return mod.target && Number.isFinite(numVal) && numVal !== 0
        ? { key: `@Skill{${mod.target}}[system.die.modifier]`, type: 'add', value: String(numVal) }
        : null;
    case 'skill_steps':
    case 'skill_die': {
      if (!mod.target) return null;
      const sidesDelta = Math.abs(numVal) <= 3 ? numVal * 2 : numVal;
      return Number.isFinite(sidesDelta) && sidesDelta !== 0
        ? { key: `@Skill{${mod.target}}[system.die.sides]`, type: 'add', value: String(sidesDelta) }
        : null;
    }
    case 'attribute_bonus':
    case 'attribute_penalty': {
      if (String(mod.target || '').toLowerCase() === 'all') {
        return Number.isFinite(numVal) && numVal !== 0
          ? { key: 'system.stats.globalMods.trait', type: 'add', value: String(numVal) }
          : null;
      }
      const attrKey = parseAttributeKey(mod.target);
      return attrKey && Number.isFinite(numVal) && numVal !== 0
        ? { key: `system.attributes.${attrKey}.die.modifier`, type: 'add', value: String(numVal) }
        : null;
    }
    case 'attribute_start':
    case 'attribute_min': {
      const attrKey = parseAttributeKey(mod.target);
      const parsed = parseDie(rawVal, 6);
      return attrKey && parsed.sides > 4
        ? { key: `system.attributes.${attrKey}.die.sides`, type: 'upgrade', value: String(parsed.sides) }
        : null;
    }
    case 'attribute_steps': {
      const attrKey = parseAttributeKey(mod.target);
      const sidesDelta = Math.abs(numVal) <= 3 ? numVal * 2 : numVal;
      return attrKey && Number.isFinite(sidesDelta) && sidesDelta !== 0
        ? { key: `system.attributes.${attrKey}.die.sides`, type: 'add', value: String(sidesDelta) }
        : null;
    }
    case 'trait_bonus':
    case 'trait_global':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.stats.globalMods.trait', type: 'add', value: String(numVal) }
        : null;
    case 'attack_bonus': {
      if (!Number.isFinite(numVal) || numVal === 0) return null;
      const tgt = String(mod.target || '').toLowerCase();
      if (tgt === 'melee' || tgt === 'corpo a corpo') {
        return { key: 'system.stats.globalMods.attackMelee', type: 'add', value: String(numVal) };
      }
      if (tgt === 'ranged' || tgt === 'distancia' || tgt === 'distância') {
        return { key: 'system.stats.globalMods.attackRanged', type: 'add', value: String(numVal) };
      }
      return { key: 'system.stats.globalMods.attack', type: 'add', value: String(numVal) };
    }
    case 'attack_melee':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.stats.globalMods.attackMelee', type: 'add', value: String(numVal) }
        : null;
    case 'attack_ranged':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.stats.globalMods.attackRanged', type: 'add', value: String(numVal) }
        : null;
    case 'ranged_penalty':
    case 'target_ranged_penalty':
    case 'target_attack_ranged':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.stats.globalMods.targetAttackRanged', type: 'add', value: String(numVal) }
        : null;
    case 'target_attack':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.stats.globalMods.targetAttack', type: 'add', value: String(numVal) }
        : null;
    case 'target_attack_melee':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.stats.globalMods.targetAttackMelee', type: 'add', value: String(numVal) }
        : null;
    case 'target_damage':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.stats.globalMods.targetDamage', type: 'add', value: String(numVal) }
        : null;
    case 'damage_bonus':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.stats.globalMods.damage', type: 'add', value: String(numVal) }
        : null;
    case 'ap_bonus':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.stats.globalMods.ap', type: 'add', value: String(numVal) }
        : null;
    case 'benny_trait':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.stats.globalMods.bennyTrait', type: 'add', value: String(numVal) }
        : null;
    case 'benny_damage':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.stats.globalMods.bennyDamage', type: 'add', value: String(numVal) }
        : null;
    case 'gang_up_attack':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.stats.globalMods.gangUpAttack', type: 'add', value: String(numVal) }
        : null;
    case 'gang_up_defend':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.stats.globalMods.gangUpDefend', type: 'add', value: String(numVal) }
        : null;
    case 'weapon_damage':
      return mod.target && rawVal !== ''
        ? { key: `@Weapon{${mod.target}}[system.actions.dmgMod]`, type: 'add', value: String(rawVal) }
        : null;
    case 'weapon_ap':
      return mod.target && Number.isFinite(numVal) && numVal !== 0
        ? { key: `@Weapon{${mod.target}}[system.ap]`, type: 'add', value: String(numVal) }
        : null;
    case 'weapon_parry':
      return mod.target && Number.isFinite(numVal) && numVal !== 0
        ? { key: `@Weapon{${mod.target}}[system.parry]`, type: 'add', value: String(numVal) }
        : null;
    case 'pp_max':
      return Number.isFinite(numVal) && numVal !== 0
        ? { key: 'system.powerPoints.general.max', type: 'add', value: String(numVal) }
        : null;
    case 'initiative_hesitant':
      return { key: 'system.initiative.hasHesitant', type: 'override', value: 'true', priority: 99 };
    case 'initiative_level_headed':
      return { key: 'system.initiative.hasLevelHeaded', type: 'override', value: 'true', priority: 50 };
    case 'initiative_imp_level_headed':
      return { key: 'system.initiative.hasImpLevelHeaded', type: 'override', value: 'true', priority: 55 };
    case 'initiative_quick':
      return { key: 'system.initiative.hasQuick', type: 'override', value: 'true', priority: 50 };
    default:
      return null;
  }
}

export function buildActiveEffectsFromModifiers(modifiers, itemName, img = 'icons/svg/aura.svg', options = {}) {
  const modList = Array.isArray(modifiers) ? modifiers : [];
  const passiveChanges = [];
  const conditionalGroups = new Map();

  for (const mod of modList) {
    if (!mod || !mod.type) continue;
    if (mod.scope === 'target') continue;
    const change = modifierToSwadeChange(mod);
    if (!change) continue;

    if (mod.conditional || mod.is_conditional || mod.when || mod.condition || mod.trigger) {
      const label = String(mod.when || mod.condition || mod.trigger || mod.note || mod.label || 'Condicional');
      if (!conditionalGroups.has(label)) conditionalGroups.set(label, []);
      conditionalGroups.get(label).push(change);
    } else {
      passiveChanges.push(change);
    }
  }

  const effects = [];
  const transfer = options.transfer !== undefined ? Boolean(options.transfer) : true;
  const disabled = Boolean(options.disabled);
  const auraSpec = options.aura ? normalizeAuraSpec(options.aura, itemName) : null;
  const activeAurasFlag = auraSpec ? buildActiveAurasFlag(auraSpec, itemName) : null;

  if (passiveChanges.length > 0 || (auraSpec && options.emitAuraEffect)) {
    effects.push({
      _id: randomId(),
      name: itemName || 'Efeito SWADEtools',
      img,
      type: 'base',
      transfer,
      disabled,
      system: { changes: passiveChanges },
      flags: {
        swadetools: {
          managedEffect: true,
          generated: true,
          effectKey: 'passive',
          ...(auraSpec ? { aura: auraSpec } : {}),
        },
        ...(activeAurasFlag ? { ActiveAuras: activeAurasFlag } : {}),
      },
    });
  }

  for (const [condLabel, condChanges] of conditionalGroups.entries()) {
    effects.push({
      _id: randomId(),
      name: `${itemName || 'Efeito'} (${condLabel})`,
      img,
      type: 'base',
      transfer,
      disabled: true,
      system: {
        changes: condChanges,
        conditionalEffect: true,
      },
      flags: {
        swadetools: {
          managedEffect: true,
          generated: true,
          conditional: true,
          effectKey: `cond:${condLabel}`,
        },
      },
    });
  }

  return effects;
}

export { modifierToSwadeChange };

export function resolveAuthorCredit(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const explicit = String(raw.author || '').trim();
  if (explicit) return explicit;
  const username = String(raw.authorUsername || raw.createdBy || raw.ownerUsername || '')
    .trim()
    .replace(/^@+/, '');
  return username ? `@${username}` : null;
}

export function appendAuthorCreditHtml(html = '', raw = null) {
  const credit = resolveAuthorCredit(raw);
  const base = String(html || '').trim();
  if (!credit) return base;
  if (/data-swadetools-author=["']?1["']?|class=["'][^"']*swadetools-author-credit/i.test(base)) {
    return base;
  }
  const safeCredit = credit
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  const creditBlock = `<p class="swadetools-author-credit" data-swadetools-author="1"><strong>Autor:</strong> ${safeCredit}</p>`;
  return base ? `${base}\n${creditBlock}` : creditBlock;
}

export function stripAuthorCreditHtml(html = '') {
  return String(html || '')
    .replace(/\s*<p\b[^>]*data-swadetools-author=["']?1["']?[^>]*>[\s\S]*?<\/p>/gi, '')
    .trim();
}

export function buildSourceFlags(raw, category) {
  const sourceCode = raw.source || raw.setting || 'custom';
  const sourceName = stripHtml(raw.sourceName || '') || sourceCode;
  const author = resolveAuthorCredit(raw);
  const authorUsername =
    String(raw?.authorUsername || '')
      .trim()
      .replace(/^@+/, '') || null;
  return {
    swadetools: {
      sourceId: String(raw.id || raw._id || slugify(raw.name)),
      category,
      source: sourceCode,
      sourceName,
      ...(author ? { author } : {}),
      ...(authorUsername ? { authorUsername } : {}),
      importedAt: Date.now(),
    },
  };
}

export function getEquipmentRefIds(raw) {
  if (!raw || typeof raw !== 'object') return [];
  const sw = raw.flags?.swadetools || {};
  const candidates = [
    raw.instanceId,
    raw.id,
    raw._id,
    sw.instanceId,
    sw.swadetoolsItemId,
    sw.sourceId,
  ];
  return Array.from(
    new Set(
      candidates
        .filter((v) => v !== undefined && v !== null && String(v).trim() !== '')
        .map((v) => String(v).trim())
    )
  );
}

export function parseEquipmentPlacement(raw) {
  if (!raw || typeof raw !== 'object') {
    return { kind: 'direct', parentRef: null, rawStatus: '' };
  }
  const explicitContainerId = raw.containerId ? String(raw.containerId).trim() : '';
  const rawStatus = String(raw.status || '').trim();
  const lower = rawStatus.toLowerCase();

  if (lower.startsWith('mount_')) {
    return { kind: 'mount', parentRef: rawStatus.slice('mount_'.length).trim() || null, rawStatus };
  }
  if (lower.startsWith('vehicle_')) {
    return { kind: 'vehicle', parentRef: rawStatus.slice('vehicle_'.length).trim() || null, rawStatus };
  }
  if (explicitContainerId) {
    return { kind: 'container', parentRef: explicitContainerId, rawStatus };
  }
  if (lower.startsWith('container_')) {
    return { kind: 'container', parentRef: rawStatus.slice('container_'.length).trim() || null, rawStatus };
  }
  return { kind: 'direct', parentRef: null, rawStatus };
}

export function isVehicleEquipment(raw) {
  if (!raw || typeof raw !== 'object') return false;
  if (raw.isVehicle || raw.vehicleData || raw.vehicleLink || raw.flags?.swadetools?.isVehicle) return true;
  const typeText = `${raw.type || ''} ${raw.category || ''} ${raw.subCategory || ''}`.toLowerCase();
  return /^ve[ií]culo|^vehicle|\bve[ií]culos?\b|\bvehicles?\b/.test(typeText);
}

export function isMountEquipment(raw) {
  if (!raw || typeof raw !== 'object') return false;
  if (isVehicleEquipment(raw)) return false;
  if (raw.isMount || raw.bestiaryLink || raw.flags?.swadetools?.isMount || raw.flags?.swadetools?.bestiaryLink) return true;
  const typeText = `${raw.type || ''} ${raw.category || ''} ${raw.subCategory || ''}`.toLowerCase();
  return /^montaria|^mount\b/.test(typeText);
}

/**
 * Walks nested `container_<id>` chains up to a root owner (`mount` | `vehicle` | `pc`).
 */
export function resolveEquipmentOwnerChain(eq, equipByRef, hostRefMap = new Map()) {
  const placement = parseEquipmentPlacement(eq);
  const visited = new Set(getEquipmentRefIds(eq));

  if ((placement.kind === 'mount' || placement.kind === 'vehicle') && placement.parentRef) {
    const resolved = hostRefMap.get(placement.parentRef) || {
      kind: placement.kind,
      hostRef: placement.parentRef,
    };
    return { kind: resolved.kind || placement.kind, hostRef: resolved.hostRef || placement.parentRef, containerRefs: [] };
  }

  let cursorKind = placement.kind;
  let cursorRef = placement.parentRef;
  const containerRefs = [];

  for (let depth = 0; depth < 12 && cursorRef; depth += 1) {
    if (cursorKind === 'mount' || cursorKind === 'vehicle') {
      const resolved = hostRefMap.get(cursorRef) || { kind: cursorKind, hostRef: cursorRef };
      return { kind: resolved.kind || cursorKind, hostRef: resolved.hostRef || cursorRef, containerRefs };
    }
    if (hostRefMap.has(cursorRef)) {
      const resolved = hostRefMap.get(cursorRef);
      return { kind: resolved.kind, hostRef: resolved.hostRef, containerRefs };
    }
    if (visited.has(cursorRef)) break;
    visited.add(cursorRef);
    containerRefs.push(cursorRef);

    const parentItem = equipByRef?.get?.(cursorRef);
    if (!parentItem) break;
    const parentPlacement = parseEquipmentPlacement(parentItem);
    cursorKind = parentPlacement.kind;
    cursorRef = parentPlacement.parentRef;
  }

  return { kind: 'pc', hostRef: null, containerRefs };
}

export const UNSKILLED_SKILL_NAME = 'Testes Sem Perícias';
const UNSKILLED_SKILL_NORMS = new Set([
  'testes sem pericias',
  'teste sem pericias',
  'testes sem pericia',
  'teste sem pericia',
  'sem pericia',
  'sem pericias',
  'unskilled',
  'unskilled attempt',
]);
const UNSKILLED_SWIDS = new Set([
  'unskilled-attempt',
  'testes-sem-pericias',
  'sem-pericia',
  'unskilled',
]);

export function isUnskilledSkillName(input) {
  if (!input) return false;
  if (typeof input === 'object') {
    const swid = String(input.swid || input.system?.swid || '').toLowerCase().trim();
    if (swid && UNSKILLED_SWIDS.has(swid)) return true;
    return isUnskilledSkillName(
      input.name || input.skillName || input.flags?.swadetools?.baseName || input.baseName || ''
    );
  }
  const norm = String(input)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return UNSKILLED_SKILL_NORMS.has(norm);
}

export function resolveUnskilledRollModifier(src = {}, options = {}) {
  const penaltyEnabled =
    options?.unskilledPenalty !== false &&
    src?.campaignRulesConfig?.unskilledPenalty !== false &&
    src?.rulesConfig?.unskilledPenalty !== false;
  let modifier = penaltyEnabled ? -2 : 0;

  const stripTags = (html) =>
    String(html || '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ');

  const raceDesc = typeof src?.race === 'object' ? src.race?.description : src?.ancestry?.description;
  if (raceDesc && /testes?\s+sem\s+per[ií]cia.*sem.*-2|sem.*-2.*testes?\s+sem\s+per[ií]cia/i.test(stripTags(raceDesc))) {
    modifier = 0;
  }

  for (const edge of Array.isArray(src?.edges) ? src.edges : []) {
    if (!edge) continue;
    const edgeName = typeof edge === 'string' ? edge : edge.name || '';
    const clean = stripTags(typeof edge === 'object' ? edge.description : '');
    if (
      String(edgeName).trim().toLowerCase() === 'diletante' ||
      /testes?\s+sem\s+per[ií]cia.*sem.*-2|sem.*-2.*testes?\s+sem\s+per[ií]cia/i.test(clean)
    ) {
      modifier = 0;
    }
    const modMatch = clean.match(/Testes Sem Per[ií]cias\s+([-+]\d+)/i);
    if (modMatch) modifier = parseInt(modMatch[1], 10);
  }

  for (const hind of Array.isArray(src?.hindrances) ? src.hindrances : []) {
    if (!hind || typeof hind !== 'object') continue;
    const modMatch = stripTags(hind.description).match(/Testes Sem Per[ií]cias\s+([-+]\d+)/i);
    if (modMatch) modifier = parseInt(modMatch[1], 10);
  }

  return modifier;
}

export function sanitizeDialogV2ButtonHtml(rootElement) {
  if (!rootElement?.querySelectorAll) return 0;
  let fixed = 0;
  for (const btn of rootElement.querySelectorAll('footer.form-footer button, .form-footer button, .dialog-buttons button')) {
    const spans = Array.from(btn.querySelectorAll('span'));
    const targets = spans.length ? spans : [btn];
    for (const target of targets) {
      if (target === btn && btn.children?.length > 0) continue;
      const text = String(target.textContent || '');
      if (!/<[a-z/][\s\S]*?>/i.test(text)) continue;
      const iconMatch = text.match(/<i\b[^>]*\bclass=["']([^"']+)["'][^>]*>\s*<\/i>/i);
      let createdIcon = null;
      if (iconMatch) {
        const safeClass = iconMatch[1].replace(/[^a-zA-Z0-9_\-\s]/g, '').trim();
        if (safeClass && !btn.querySelector('i')) {
          createdIcon = btn.ownerDocument.createElement('i');
          createdIcon.className = safeClass;
          createdIcon.setAttribute('aria-hidden', 'true');
        }
      }
      target.textContent = text.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
      if (createdIcon) {
        btn.insertBefore(createdIcon, target === btn ? btn.firstChild : target);
      }
      fixed += 1;
    }
  }
  return fixed;
}

