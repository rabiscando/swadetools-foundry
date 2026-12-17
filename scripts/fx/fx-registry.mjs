export const VERIFIED_FX_PRESETS = Object.freeze({
  melee_sword: 'jb2a.sword.melee.01.white.0',
  melee_greatsword: 'jb2a.greatsword.melee.standard.white',
  melee_falchion: 'jb2a.falchion.melee.01.white.0',
  melee_axe: 'jb2a.handaxe.melee.standard.white',
  melee_halberd: 'jb2a.halberd.melee.01.white.0',
  melee_dagger: 'jb2a.dagger.melee.02.white',
  melee_spear: 'jb2a.spear.melee.01.white.0',
  melee_mace: 'jb2a.mace.melee.01.white.0',
  melee_club: 'jb2a.club.melee.01.white.0',
  melee_staff: 'jb2a.quarterstaff.melee.01.white.0',
  melee_unarmed: 'jb2a.unarmed_strike.physical.01.orange',
  melee_claw: 'jb2a.claws.200px.red',
  melee_bite: 'jb2a.bite.200px.red',
  range_arrow: 'jb2a.arrow.physical.white.01.05ft',
  range_bolt: 'jb2a.bolt.physical.white.05ft',
  range_bullet: 'jb2a.bullet.01.orange.05ft',
  range_laser: 'jb2a.lasershot.blue.05ft',
  range_thrown_dagger: 'jb2a.dagger.throw.01.white.15ft',
  range_thrown_axe: 'jb2a.handaxe.throw.01.15ft',
  range_thrown_spear: 'jb2a.spear.throw.01.15ft',
  range_thrown_shuriken: 'jb2a.shuriken.01.15ft',
  range_thrown_dart: 'jb2a.dart.01.throw.physical.white.15ft',
  range_sling: 'jb2a.slingshot.15ft',
  spell_bolt_fire: 'jb2a.fire_bolt.orange.05ft',
  spell_bolt_ice: 'jb2a.ray_of_frost.blue.05ft',
  spell_bolt_lightning: 'jb2a.chain_lightning.primary.blue.05ft',
  spell_bolt_arcane: 'jb2a.eldritch_blast.purple.05ft',
  spell_fireball: 'jb2a.fireball.explosion.orange',
  spell_explosion: 'jb2a.explosion.01.orange',
  spell_heal: 'jb2a.healing_generic.400px.green',
  spell_shield: 'jb2a.shield.01.loop.blue',
  spell_aura_bless: 'jb2a.bless.400px.intro.yellow',
  spell_darkness: 'jb2a.darkness.black',
  spell_entangle: 'jb2a.entangle.green',
  spell_fear: 'jb2a.toll_the_dead.green.bell',
  spell_curse: 'jb2a.condition.curse.01.001.red',
  spell_sleep: 'jb2a.sleep.cloud.01.pink',
  spell_cone_fire: 'jb2a.burning_hands.01.orange',
  spell_telekinesis: 'jb2a.gust_of_wind.default',
  spell_invisibility: 'jb2a.misty_step.01.blue',
  spell_teleport: 'jb2a.misty_step.01.blue',
  spell_stun: 'jb2a.markers.stun.purple.01',
  spell_summon: 'jb2a.magic_signs.circle.02.conjuration.complete.blue',
  spell_detect: 'jb2a.detect_magic.circle.blue',
  spell_dispel: 'jb2a.shatter.blue',
});

const PRESET_MENU_DEFAULTS = Object.freeze({
  melee_sword: { menu: 'melee', dbSection: 'melee', soundKey: 'sword', fallbackAnim: 'sword' },
  melee_greatsword: { menu: 'melee', dbSection: 'melee', soundKey: 'sword', fallbackAnim: 'greatsword' },
  melee_falchion: { menu: 'melee', dbSection: 'melee', soundKey: 'heavy_blade', fallbackAnim: 'falchion' },
  melee_axe: { menu: 'melee', dbSection: 'melee', soundKey: 'axe', fallbackAnim: 'handaxe' },
  melee_halberd: { menu: 'melee', dbSection: 'melee', soundKey: 'axe', fallbackAnim: 'halberd' },
  melee_dagger: { menu: 'melee', dbSection: 'melee', soundKey: 'dagger', fallbackAnim: 'dagger' },
  melee_spear: { menu: 'melee', dbSection: 'melee', soundKey: 'spear', fallbackAnim: 'spear' },
  melee_mace: { menu: 'melee', dbSection: 'melee', soundKey: 'mace', fallbackAnim: 'mace' },
  melee_club: { menu: 'melee', dbSection: 'melee', soundKey: 'mace', fallbackAnim: 'club' },
  melee_staff: { menu: 'melee', dbSection: 'melee', soundKey: 'mace', fallbackAnim: 'quarterstaff' },
  melee_unarmed: { menu: 'melee', dbSection: 'melee', soundKey: 'unarmed', fallbackAnim: 'unarmedstrike' },
  melee_claw: { menu: 'melee', dbSection: 'melee', soundKey: 'roar', fallbackAnim: 'claws' },
  melee_bite: { menu: 'melee', dbSection: 'melee', soundKey: 'bite', fallbackAnim: 'bite' },
  range_arrow: { menu: 'range', dbSection: 'range', soundKey: 'bow', fallbackAnim: 'arrow' },
  range_bolt: { menu: 'range', dbSection: 'range', soundKey: 'crossbow', fallbackAnim: 'bolt' },
  range_bullet: { menu: 'range', dbSection: 'range', soundKey: 'gunshot', fallbackAnim: 'bullet' },
  range_laser: { menu: 'range', dbSection: 'range', soundKey: 'laser', fallbackAnim: 'lasershot' },
  range_thrown_dagger: { menu: 'range', dbSection: 'range', soundKey: 'dagger', fallbackAnim: 'dagger' },
  range_thrown_axe: { menu: 'range', dbSection: 'range', soundKey: 'axe', fallbackAnim: 'handaxe' },
  range_thrown_spear: { menu: 'range', dbSection: 'range', soundKey: 'spear', fallbackAnim: 'spear' },
  range_thrown_shuriken: { menu: 'range', dbSection: 'range', soundKey: 'dagger', fallbackAnim: 'shuriken' },
  range_thrown_dart: { menu: 'range', dbSection: 'range', soundKey: 'bow', fallbackAnim: 'dart' },
  range_sling: { menu: 'range', dbSection: 'range', soundKey: 'dagger', fallbackAnim: 'slingshot' },
  spell_fireball: { menu: 'templatefx', dbSection: 'templatefx', soundKey: 'fireball' },
  spell_explosion: { menu: 'templatefx', dbSection: 'templatefx', soundKey: 'explosion' },
  spell_cone_fire: { menu: 'templatefx', dbSection: 'templatefx', soundKey: 'fire', isCone: true },
  spell_bolt_fire: { menu: 'range', dbSection: 'range', soundKey: 'fire', fallbackAnim: 'firebolt' },
  spell_bolt_ice: { menu: 'range', dbSection: 'range', soundKey: 'ice', fallbackAnim: 'rayoffrost' },
  spell_bolt_lightning: { menu: 'range', dbSection: 'range', soundKey: 'lightning', fallbackAnim: 'lightningbolt' },
  spell_bolt_arcane: { menu: 'range', dbSection: 'range', soundKey: 'arcane', fallbackAnim: 'eldritchblast' },
  spell_telekinesis: { menu: 'range', dbSection: 'range', soundKey: 'magic_generic', fallbackAnim: 'gustofwind' },
  spell_heal: { menu: 'ontoken', dbSection: 'static', playOn: 'target', soundKey: 'heal' },
  spell_shield: { menu: 'ontoken', dbSection: 'static', playOn: 'target', soundKey: 'shield' },
  spell_aura_bless: { menu: 'ontoken', dbSection: 'static', playOn: 'target', soundKey: 'bless' },
  spell_darkness: { menu: 'ontoken', dbSection: 'static', playOn: 'target', soundKey: 'darkness' },
  spell_entangle: { menu: 'ontoken', dbSection: 'static', playOn: 'target', soundKey: 'nature' },
  spell_fear: { menu: 'ontoken', dbSection: 'static', playOn: 'target', soundKey: 'fear' },
  spell_curse: { menu: 'ontoken', dbSection: 'static', playOn: 'target', soundKey: 'fear' },
  spell_sleep: { menu: 'ontoken', dbSection: 'static', playOn: 'target', soundKey: 'magic_generic' },
  spell_invisibility: { menu: 'ontoken', dbSection: 'static', playOn: 'source', soundKey: 'teleport' },
  spell_teleport: { menu: 'ontoken', dbSection: 'static', playOn: 'source', soundKey: 'teleport' },
  spell_stun: { menu: 'ontoken', dbSection: 'static', playOn: 'target', soundKey: 'magic_generic' },
  spell_summon: { menu: 'ontoken', dbSection: 'static', playOn: 'source', soundKey: 'magic_generic' },
  spell_detect: { menu: 'ontoken', dbSection: 'static', playOn: 'source', soundKey: 'magic_generic' },
  spell_dispel: { menu: 'ontoken', dbSection: 'static', playOn: 'target', soundKey: 'explosion' },
});

function resolvePresetDefaults(presetKey, raw, swadeType, { hasRange, hasTemplate }) {
  if (raw?.aura) {
    return {
      menu: 'aura',
      dbSection: 'static',
      playOn: 'source',
      persistent: true,
      size: Number(raw.aura.radius || 3),
      soundKey: 'bless',
    };
  }
  const explicit = PRESET_MENU_DEFAULTS[presetKey];
  if (explicit) {
    if (hasTemplate && explicit.menu === 'range') {
      return { ...explicit, menu: 'templatefx', dbSection: 'templatefx' };
    }
    return explicit;
  }
  if (String(presetKey).startsWith('melee_') || (swadeType === 'weapon' && !hasRange)) {
    return { menu: 'melee', dbSection: 'melee', soundKey: 'sword' };
  }
  if (hasTemplate) {
    return { menu: 'templatefx', dbSection: 'templatefx', soundKey: 'explosion' };
  }
  return { menu: 'range', dbSection: 'range', soundKey: 'gunshot' };
}

export const VERIFIED_SOUND_FILES = Object.freeze({
  sword: 'assets/fx/sounds/espada_001.ogg',
  shortsword: 'assets/fx/sounds/espada_curta_02.ogg',
  heavy_blade: 'assets/fx/sounds/lamina_pesada_001.ogg',
  dagger: 'assets/fx/sounds/adaga_1.ogg',
  whip: 'assets/fx/sounds/chicote_001.ogg',
  axe: 'assets/fx/Weapon Sounds/axe impact.mp3',
  mace: 'assets/fx/sounds/maça_metal_001.ogg',
  hammer: 'assets/fx/Weapon Sounds/Warhammer.wav',
  spear: 'assets/fx/Weapon Sounds/Spear Stab.wav',
  unarmed: 'assets/fx/sounds/ataque_desarmado_006.ogg',
  bite: 'assets/fx/Weapon Sounds/Cartoon Bite sound effect.mp3',
  bow: 'assets/fx/sounds/flecha.ogg',
  crossbow: 'assets/fx/Weapon Sounds/crossbow shoot.mp3',
  gunshot: 'assets/fx/Weapon Sounds/GunShotSnglShotEx PE1097508.mp3',
  shotgun: 'assets/fx/Weapon Sounds/shotgun-firing-4-6746.mp3',
  laser: 'assets/fx/sounds/laser-gun-81720.mp3',
  flamethrower: 'assets/fx/Weapon Sounds/Breathe_Fire.mp3.mp3',
  fire: 'assets/fx/sounds/magia_fogo_01.ogg',
  fireball: 'assets/fx/Weapon Sounds/Fireball Cast.wav',
  ice: 'assets/fx/Weapon Sounds/Pyrexaec-Floe-Ice-Pathmp3.mp3',
  lightning: 'assets/fx/sounds/raio.ogg',
  arcane: 'assets/fx/sounds/projetil_magico_001.ogg',
  enchant: 'assets/fx/sounds/encantamento_01.ogg',
  magic_generic: 'assets/fx/sounds/magia_001.ogg',
  explosion: 'assets/fx/sounds/explosao_magica.ogg',
  heal: 'assets/fx/sounds/cura_001.ogg',
  shield: 'assets/fx/sounds/escudo_01.ogg',
  armor: 'assets/fx/sounds/armadura_001.ogg',
  bless: 'assets/fx/Weapon Sounds/Bless.wav',
  darkness: 'assets/fx/Weapon Sounds/darkness.wav',
  fear: 'assets/fx/Weapon Sounds/Crippling_Fear_target.mp3.mp3',
  teleport: 'assets/fx/sounds/magia_teleporte.ogg',
  nature: 'assets/fx/sounds/magia_natural_04.ogg',
  roar: 'assets/fx/sounds/rugido.ogg',
});

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const PRIORITY_FX_NAMESPACES = new Set(['eskie', 'jb2a']);
const cachedLocalFxEntries = new Map();
const reapplyingNamespaces = new Set();

let seqDbRegistered = false;
let priorityHookRegistered = false;
let warnedMissingAssetsFx = false;
let lastRegistrationResult = { swadetools: false, eskie: false, jb2a: false };

function assignNestedPath(root, parts, value, { overwrite = true } = {}) {
  if (!root || !Array.isArray(parts) || !parts.length) return;
  let cursor = root;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const part = parts[i];
    if (!part || UNSAFE_KEYS.has(part)) return;
    const current = cursor[part];
    if (typeof current === 'string') {
      cursor[part] = { file: current };
    } else if (Array.isArray(current)) {
      const obj = {};
      for (let idx = 0; idx < current.length; idx += 1) {
        if (current[idx] !== undefined) obj[String(idx)] = current[idx];
      }
      cursor[part] = obj;
    } else if (!current || typeof current !== 'object') {
      cursor[part] = {};
    }
    cursor = cursor[part];
  }
  const leaf = parts[parts.length - 1];
  if (!leaf || UNSAFE_KEYS.has(leaf)) return;
  const cloneVal = Array.isArray(value)
    ? [...value]
    : value && typeof value === 'object'
      ? { ...value }
      : value;
  if (typeof cursor[leaf] === 'object' && cursor[leaf] !== null && !Array.isArray(cursor[leaf]) && typeof cloneVal === 'string') {
    if (overwrite || !cursor[leaf].file) {
      cursor[leaf].file = cloneVal;
    }
    return;
  }
  if (overwrite || cursor[leaf] === undefined) {
    cursor[leaf] = cloneVal;
  }
}

function seedExistingSequencerEntries(target, namespace, existingEntries) {
  if (!Array.isArray(existingEntries) || !existingEntries.length) return;
  for (const entry of existingEntries) {
    if (!entry?.dbPath || entry.file == null) continue;
    let key = String(entry.dbPath);
    if (key.startsWith(`${namespace}.`)) key = key.slice(namespace.length + 1);
    const parts = key.split('.').filter(Boolean);
    if (!parts.length) continue;
    assignNestedPath(target, parts, entry.file, { overwrite: false });
  }
}

function applyLocalFxNamespace(namespace, normalizedEntries) {
  if (!globalThis.Sequencer?.Database?.registerEntries || !normalizedEntries?.length) return false;
  const existingEntries = globalThis.Sequencer.Database.entries?.[namespace];
  const hasExisting = Array.isArray(existingEntries) && existingEntries.length > 0;
  const db = {};
  if (hasExisting) {
    seedExistingSequencerEntries(db, namespace, existingEntries);
  }
  for (const item of normalizedEntries) {
    assignNestedPath(db, item.parts, item.filePath, { overwrite: true });
  }
  reapplyingNamespaces.add(namespace);
  try {
    if (hasExisting) {
      globalThis.Sequencer.Database.registerEntries(namespace, db, false, true);
    } else {
      globalThis.Sequencer.Database.registerEntries(namespace, db);
    }
  } finally {
    reapplyingNamespaces.delete(namespace);
  }
  return true;
}

function ensureSequencerPriorityHook() {
  if (priorityHookRegistered || typeof globalThis.Hooks?.on !== 'function') return;
  priorityHookRegistered = true;
  globalThis.Hooks.on('registerSequencerDatabaseEntries', (modName) => {
    if (!PRIORITY_FX_NAMESPACES.has(modName) || reapplyingNamespaces.has(modName)) return;
    const localEntries = cachedLocalFxEntries.get(modName);
    if (!localEntries?.length) return;
    applyLocalFxNamespace(modName, localEntries);
  });
}

async function registerJsonFxNamespace(namespace, jsonPath, assetBaseDir) {
  if (typeof globalThis.fetch !== 'function' || !globalThis.Sequencer?.Database?.registerEntries) return false;
  const resp = await fetch(jsonPath);
  if (!resp.ok) {
    cachedLocalFxEntries.delete(namespace);
    return false;
  }
  const entries = await resp.json();
  if (!Array.isArray(entries)) {
    cachedLocalFxEntries.delete(namespace);
    return false;
  }

  const normalized = [];
  for (const entry of entries) {
    if (!entry?.sequencer_path || !entry?.file) continue;
    let key = String(entry.sequencer_path);
    if (key.startsWith(`${namespace}.`)) key = key.slice(namespace.length + 1);
    const parts = key.split('.').filter(Boolean);
    if (!parts.length) continue;
    const file = String(entry.file).replace(/^\/+/, '');
    normalized.push({ parts, filePath: assetBaseDir + file });
  }
  if (!normalized.length) {
    cachedLocalFxEntries.delete(namespace);
    return false;
  }

  cachedLocalFxEntries.set(namespace, normalized);
  return applyLocalFxNamespace(namespace, normalized);
}

async function registerSoundManifestNamespace() {
  if (typeof globalThis.fetch !== 'function' || !globalThis.Sequencer?.Database?.registerEntries) return false;
  try {
    const resp = await fetch('modules/swadetools/data/fx-sound-manifest.json');
    if (!resp.ok) return false;
    const manifest = await resp.json();
    const swDb = { sounds: {}, weapons: {} };
    for (const s of manifest.sounds || []) {
      if (s?.key && s?.file) swDb.sounds[s.key] = s.file;
    }
    for (const w of manifest.weaponSounds || []) {
      if (w?.key && w?.file) swDb.weapons[w.key] = w.file;
    }
    const hasExisting = Boolean(globalThis.Sequencer.Database.entries?.swadetools);
    if (hasExisting) {
      globalThis.Sequencer.Database.registerEntries('swadetools', swDb, false, true);
    } else {
      globalThis.Sequencer.Database.registerEntries('swadetools', swDb);
    }
    return true;
  } catch (err) {
    console.warn('SwadeTools | Aviso ao registrar banco swadetools no Sequencer:', err);
    return false;
  }
}

export async function registerSwadeToolsSequencerDatabase(options = {}) {
  if (seqDbRegistered && !options.force) return lastRegistrationResult;
  if (!globalThis.Sequencer?.Database?.registerEntries) return lastRegistrationResult;
  seqDbRegistered = true;
  ensureSequencerPriorityHook();

  // Prioritize complete local libraries in assets/fx/ (sounds, eskie, jb2a) even if free modules are active.
  const [swadetoolsOk, eskieOk, jb2aOk] = await Promise.all([
    registerSoundManifestNamespace().catch(() => false),
    registerJsonFxNamespace('eskie', 'assets/fx/eskie/fx.json', 'assets/fx/eskie/').catch(() => false),
    registerJsonFxNamespace('jb2a', 'assets/fx/jb2a/fx.json', 'assets/fx/jb2a/').catch(() => false),
  ]);

  if (!jb2aOk && globalThis.game?.user?.isGM && !warnedMissingAssetsFx) {
    const hasFallbackJb2a =
      Boolean(globalThis.game?.modules?.get?.('JB2A_DnD5e')?.active) ||
      Boolean(globalThis.game?.modules?.get?.('jb2a_patreon')?.active);
    if (!hasFallbackJb2a) {
      warnedMissingAssetsFx = true;
      globalThis.ui?.notifications?.warn?.(
        'SwadeTools | Biblioteca local "assets/fx/jb2a" não encontrada e nenhum módulo JB2A ativo; ative "JB2A_DnD5e" (recomendado) para animações.'
      );
    }
  }

  lastRegistrationResult = { swadetools: Boolean(swadetoolsOk), eskie: Boolean(eskieOk), jb2a: Boolean(jb2aOk) };
  return lastRegistrationResult;
}

function normFxText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function resolveMeleeThrowInfo(nameText, hasThrownRange) {
  if (!hasThrownRange) return {};
  if (/machete|facao|tercado|adaga|faca|punhal|estilete|leque/.test(nameText)) {
    return {
      thrownPath: VERIFIED_FX_PRESETS.range_thrown_dagger,
      thrownSoundFile: VERIFIED_SOUND_FILES.dagger,
      thrownAnim: 'dagger',
    };
  }
  if (/tomahawk|machado|machadinha|alabarda/.test(nameText)) {
    return {
      thrownPath: VERIFIED_FX_PRESETS.range_thrown_axe,
      thrownSoundFile: VERIFIED_SOUND_FILES.axe,
      thrownAnim: 'handaxe',
    };
  }
  if (/\blanca\b|\blanca longa|\bpique\b|\btridente\b|\bazagaia\b/.test(nameText)) {
    return {
      thrownPath: VERIFIED_FX_PRESETS.range_thrown_spear,
      thrownSoundFile: VERIFIED_SOUND_FILES.spear,
      thrownAnim: 'spear',
    };
  }
  return {};
}

function isContradictoryWeaponHint(raw, explicitKey, explicitCustomPath) {
  if (!explicitKey && !explicitCustomPath) return false;
  const nameText = normFxText(raw?.name);
  const subText = normFxText(`${raw?.subCategory || ''} ${raw?.category || ''}`);
  const isMeleeCat = /corpo a corpo|branca|melee/.test(subText);
  if (/lanca[- ]?chamas|lancachamas/.test(nameText) && explicitKey !== 'spell_cone_fire') return true;
  if (/machete|facao|tercado/.test(nameText) && explicitKey && explicitKey !== 'melee_falchion' && !explicitCustomPath) return true;
  if (/soqueira|manopla|cestus|punho|desarmado/.test(nameText) && explicitKey && explicitKey !== 'melee_unarmed' && !explicitCustomPath) return true;
  if (/tomahawk|machad/.test(nameText) && explicitKey === 'melee_sword' && !explicitCustomPath) return true;
  if (/ferir/.test(nameText) && explicitKey === 'spell_bolt_arcane' && !explicitCustomPath) return true;
  if (isMeleeCat && String(explicitKey || '').startsWith('range_')) return true;
  return false;
}

export function resolveFxPresetSpec(raw = {}, swadeType = '') {
  const hint = typeof raw?.fxHint === 'object' && raw.fxHint ? raw.fxHint : {};
  const nameText = normFxText(raw?.name);
  const subText = normFxText(`${raw?.subCategory || ''} ${raw?.category || ''}`);
  const flavorText = normFxText(`${raw?.trapping || raw?.customTrapping || ''}`);
  const text = `${nameText} ${flavorText} ${subText} ${normFxText(raw?.description)}`;
  const hasRangePattern = /\d+\s*\/\s*\d+/.test(String(raw?.range || ''));
  const hasRange = hasRangePattern || Number(raw?.shots || 0) > 0;
  const isMeleeCategory = /corpo a corpo|branca|melee/.test(subText);
  const templates = raw?.templates || {};
  const hasTemplate = Boolean(
    templates.small ||
      templates.medium ||
      templates.large ||
      templates.cone ||
      templates.stream ||
      /\b(pbt|mbt|gbt|lbt|cone)\b|modelo pequeno|modelo m[eé]dio|modelo grande/i.test(text)
  );

  // Explicit preset key or customPath override (supports assets/fx jb2a.* / eskie.* direct paths)
  const explicitKey = typeof raw?.fxHint === 'string' ? raw.fxHint : hint.presetKey;
  const explicitCustomPath = typeof hint.customPath === 'string' ? hint.customPath.trim() : '';
  if (((explicitKey && VERIFIED_FX_PRESETS[explicitKey]) || explicitCustomPath) && !isContradictoryWeaponHint(raw, explicitKey, explicitCustomPath)) {
    const defaults = resolvePresetDefaults(explicitKey || '', raw, swadeType, { hasRange, hasTemplate });
    const soundKey =
      hint.soundKey && VERIFIED_SOUND_FILES[hint.soundKey]
        ? hint.soundKey
        : defaults.soundKey && VERIFIED_SOUND_FILES[defaults.soundKey]
          ? defaults.soundKey
          : null;
    const menu = hint.menu || defaults.menu;
    const dbSection = hint.dbSection || defaults.dbSection;
    const throwInfo = menu === 'melee' ? resolveMeleeThrowInfo(nameText, hasRangePattern) : {};
    return {
      presetKey: explicitKey || 'custom',
      customPath: explicitCustomPath || VERIFIED_FX_PRESETS[explicitKey],
      menu,
      dbSection,
      fallbackAnim: defaults.fallbackAnim,
      isCone: Boolean(defaults.isCone),
      soundFile: hint.soundFile || (soundKey ? VERIFIED_SOUND_FILES[soundKey] : VERIFIED_SOUND_FILES.magic_generic),
      repeat: Math.max(1, Number(raw?.rof || 1)),
      ...throwInfo,
      ...(hint.playOn || defaults.playOn ? { playOn: hint.playOn || defaults.playOn } : {}),
      ...(hint.persistent ?? defaults.persistent ? { persistent: Boolean(hint.persistent ?? defaults.persistent) } : {}),
      ...(defaults.size ? { size: defaults.size } : {}),
    };
  }

  if (swadeType === 'weapon') {
    const weaponText = `${nameText} ${subText} ${flavorText}`;
    if (/lanca[- ]?chamas|lancachamas/.test(weaponText)) {
      return {
        presetKey: 'spell_cone_fire',
        customPath: VERIFIED_FX_PRESETS.spell_cone_fire,
        menu: 'templatefx',
        dbSection: 'templatefx',
        isCone: true,
        soundFile: VERIFIED_SOUND_FILES.flamethrower,
        repeat: 1,
      };
    }

    const isThrownOnly = !isMeleeCategory && (
      subText.includes('arremesso') ||
      subText.includes('thrown') ||
      /^(tomahawk|porrete|faca|adaga|machete|facao|machado.*arremesso|lanca\/dardo|lanca leve|lanca longa.*aco fantasma|shuriken|zarabatana|funda|estilingue|bumerangue|dardo)/.test(nameText)
    );

    if ((hasRange || isThrownOnly) && !isMeleeCategory) {
      if (/shuriken/.test(weaponText)) {
        return {
          presetKey: 'range_thrown_shuriken',
          customPath: VERIFIED_FX_PRESETS.range_thrown_shuriken,
          menu: 'range',
          dbSection: 'range',
          fallbackAnim: 'shuriken',
          soundFile: VERIFIED_SOUND_FILES.dagger,
          repeat: 1,
        };
      }
      if (/zarabatana|dardo/.test(weaponText) && !/pistola|rifle|escopeta|lanca/.test(weaponText)) {
        return {
          presetKey: 'range_thrown_dart',
          customPath: VERIFIED_FX_PRESETS.range_thrown_dart,
          menu: 'range',
          dbSection: 'range',
          fallbackAnim: 'dart',
          soundFile: VERIFIED_SOUND_FILES.bow,
          repeat: 1,
        };
      }
      if (/funda|estilingue|bumerangue/.test(weaponText)) {
        return {
          presetKey: 'range_sling',
          customPath: VERIFIED_FX_PRESETS.range_sling,
          menu: 'range',
          dbSection: 'range',
          fallbackAnim: 'slingshot',
          soundFile: VERIFIED_SOUND_FILES.dagger,
          repeat: 1,
        };
      }
      if (/tomahawk|machado.*arremesso|machadinha.*arremesso/.test(weaponText) && !/pistola|rifle|escopeta|revolver/.test(weaponText)) {
        return {
          presetKey: 'range_thrown_axe',
          customPath: VERIFIED_FX_PRESETS.range_thrown_axe,
          menu: 'range',
          dbSection: 'range',
          fallbackAnim: 'handaxe',
          soundFile: VERIFIED_SOUND_FILES.axe,
          repeat: 1,
        };
      }
      if (/faca|adaga|punhal|arremesso/.test(weaponText) && !/lanca|machado|porrete|pistola|rifle|escopeta|revolver/.test(weaponText)) {
        return {
          presetKey: 'range_thrown_dagger',
          customPath: VERIFIED_FX_PRESETS.range_thrown_dagger,
          menu: 'range',
          dbSection: 'range',
          fallbackAnim: 'dagger',
          soundFile: VERIFIED_SOUND_FILES.dagger,
          repeat: 1,
        };
      }
      if (/lanca|azagaia|dardo/.test(weaponText) && !/pistola|rifle|escopeta|revolver|chamas|foguet|granad/.test(weaponText)) {
        return {
          presetKey: 'range_thrown_spear',
          customPath: VERIFIED_FX_PRESETS.range_thrown_spear,
          menu: 'range',
          dbSection: 'range',
          fallbackAnim: 'spear',
          soundFile: VERIFIED_SOUND_FILES.spear,
          repeat: 1,
        };
      }
      if (/besta|balestra|virote/.test(weaponText)) {
        return {
          presetKey: 'range_bolt',
          customPath: VERIFIED_FX_PRESETS.range_bolt,
          menu: 'range',
          dbSection: 'range',
          fallbackAnim: 'bolt',
          soundFile: VERIFIED_SOUND_FILES.crossbow,
          repeat: 1,
        };
      }
      if (/arco|flecha/.test(weaponText)) {
        return {
          presetKey: 'range_arrow',
          customPath: VERIFIED_FX_PRESETS.range_arrow,
          menu: 'range',
          dbSection: 'range',
          fallbackAnim: 'arrow',
          soundFile: VERIFIED_SOUND_FILES.bow,
          repeat: 1,
        };
      }
      if (/laser|blaster|energia|plasma|feixe/.test(weaponText)) {
        return {
          presetKey: 'range_laser',
          customPath: VERIFIED_FX_PRESETS.range_laser,
          menu: 'range',
          dbSection: 'range',
          fallbackAnim: 'lasershot',
          soundFile: VERIFIED_SOUND_FILES.laser,
          repeat: Math.max(1, Number(raw?.rof || 1)),
        };
      }
      if (/escopeta|cacadeira|shotgun/.test(weaponText)) {
        return {
          presetKey: 'range_bullet',
          customPath: VERIFIED_FX_PRESETS.range_bullet,
          menu: 'range',
          dbSection: 'range',
          fallbackAnim: 'bullet',
          soundFile: VERIFIED_SOUND_FILES.shotgun,
          repeat: Math.max(1, Number(raw?.rof || 1)),
        };
      }
      if (/granada|dinamite|explosiv|foguet/.test(weaponText)) {
        return {
          presetKey: 'spell_explosion',
          customPath: VERIFIED_FX_PRESETS.spell_explosion,
          menu: 'templatefx',
          dbSection: 'templatefx',
          soundFile: VERIFIED_SOUND_FILES.explosion,
          repeat: 1,
        };
      }
      return {
        presetKey: 'range_bullet',
        customPath: VERIFIED_FX_PRESETS.range_bullet,
        menu: 'range',
        dbSection: 'range',
        fallbackAnim: 'bullet',
        soundFile: VERIFIED_SOUND_FILES.gunshot,
        repeat: Math.max(1, Number(raw?.rof || 1)),
      };
    }

    // Melee weapon matching
    const throwInfo = resolveMeleeThrowInfo(nameText, hasRangePattern);
    if (/mordida|presa|abocanhar/.test(weaponText)) {
      return { presetKey: 'melee_bite', customPath: VERIFIED_FX_PRESETS.melee_bite, menu: 'melee', dbSection: 'melee', fallbackAnim: 'bite', soundFile: VERIFIED_SOUND_FILES.bite, repeat: 1 };
    }
    if (/garra|unha/.test(weaponText)) {
      return { presetKey: 'melee_claw', customPath: VERIFIED_FX_PRESETS.melee_claw, menu: 'melee', dbSection: 'melee', fallbackAnim: 'claws', soundFile: VERIFIED_SOUND_FILES.roar, repeat: 1 };
    }
    if (/desarmado|soco|chute|punho|soqueira|manopla|cestus/.test(weaponText)) {
      return { presetKey: 'melee_unarmed', customPath: VERIFIED_FX_PRESETS.melee_unarmed, menu: 'melee', dbSection: 'melee', fallbackAnim: 'unarmedstrike', soundFile: VERIFIED_SOUND_FILES.unarmed, repeat: 1 };
    }
    if (/chicote/.test(weaponText)) {
      return { presetKey: 'melee_dagger', customPath: VERIFIED_FX_PRESETS.melee_dagger, menu: 'melee', dbSection: 'melee', fallbackAnim: 'dagger', soundFile: VERIFIED_SOUND_FILES.whip, repeat: 1 };
    }
    if (/machete|facao|tercado|cimitarra/.test(weaponText)) {
      return { presetKey: 'melee_falchion', customPath: VERIFIED_FX_PRESETS.melee_falchion, menu: 'melee', dbSection: 'melee', fallbackAnim: 'falchion', soundFile: VERIFIED_SOUND_FILES.heavy_blade, repeat: 1, ...throwInfo };
    }
    if (/adaga|faca|punhal|estilete|leque/.test(weaponText)) {
      return { presetKey: 'melee_dagger', customPath: VERIFIED_FX_PRESETS.melee_dagger, menu: 'melee', dbSection: 'melee', fallbackAnim: 'dagger', soundFile: VERIFIED_SOUND_FILES.dagger, repeat: 1, ...throwInfo };
    }
    if (/alabarda|glaive/.test(weaponText)) {
      return { presetKey: 'melee_halberd', customPath: VERIFIED_FX_PRESETS.melee_halberd, menu: 'melee', dbSection: 'melee', fallbackAnim: 'halberd', soundFile: VERIFIED_SOUND_FILES.axe, repeat: 1, ...throwInfo };
    }
    if (/machado|machadinha|tomahawk/.test(weaponText)) {
      return { presetKey: 'melee_axe', customPath: VERIFIED_FX_PRESETS.melee_axe, menu: 'melee', dbSection: 'melee', fallbackAnim: 'handaxe', soundFile: VERIFIED_SOUND_FILES.axe, repeat: 1, ...throwInfo };
    }
    if (/lanca|pique|tridente/.test(weaponText)) {
      return { presetKey: 'melee_spear', customPath: VERIFIED_FX_PRESETS.melee_spear, menu: 'melee', dbSection: 'melee', fallbackAnim: 'spear', soundFile: VERIFIED_SOUND_FILES.spear, repeat: 1, ...throwInfo };
    }
    if (/montante|espada larga|espada longa|katana|claymore|espada|sabre|rapieira|florete/.test(weaponText)) {
      const heavy = /montante|duas maos|claymore/.test(weaponText);
      return {
        presetKey: heavy ? 'melee_greatsword' : 'melee_sword',
        customPath: heavy ? VERIFIED_FX_PRESETS.melee_greatsword : VERIFIED_FX_PRESETS.melee_sword,
        menu: 'melee',
        dbSection: 'melee',
        fallbackAnim: heavy ? 'greatsword' : 'sword',
        soundFile: VERIFIED_SOUND_FILES.sword,
        repeat: 1,
        ...throwInfo,
      };
    }
    if (/martelo|marreta/.test(weaponText)) {
      return { presetKey: 'melee_mace', customPath: VERIFIED_FX_PRESETS.melee_mace, menu: 'melee', dbSection: 'melee', fallbackAnim: 'mace', soundFile: VERIFIED_SOUND_FILES.hammer, repeat: 1, ...throwInfo };
    }
    if (/maca|mangual/.test(weaponText)) {
      return { presetKey: 'melee_mace', customPath: VERIFIED_FX_PRESETS.melee_mace, menu: 'melee', dbSection: 'melee', fallbackAnim: 'mace', soundFile: VERIFIED_SOUND_FILES.mace, repeat: 1, ...throwInfo };
    }
    if (/cajado|bastao/.test(weaponText)) {
      return { presetKey: 'melee_staff', customPath: VERIFIED_FX_PRESETS.melee_staff, menu: 'melee', dbSection: 'melee', fallbackAnim: 'quarterstaff', soundFile: VERIFIED_SOUND_FILES.mace, repeat: 1, ...throwInfo };
    }
    if (/clava|porrete/.test(weaponText)) {
      return { presetKey: 'melee_club', customPath: VERIFIED_FX_PRESETS.melee_club, menu: 'melee', dbSection: 'melee', fallbackAnim: 'club', soundFile: VERIFIED_SOUND_FILES.mace, repeat: 1 };
    }
    return { presetKey: 'melee_sword', customPath: VERIFIED_FX_PRESETS.melee_sword, menu: 'melee', dbSection: 'melee', fallbackAnim: 'sword', soundFile: VERIFIED_SOUND_FILES.sword, repeat: 1, ...throwInfo };
  }

  if (swadeType === 'power') {
    if (raw?.aura) {
      return { presetKey: 'spell_aura_bless', customPath: VERIFIED_FX_PRESETS.spell_aura_bless, menu: 'aura', dbSection: 'static', soundFile: VERIFIED_SOUND_FILES.bless, persistent: true, size: Number(raw.aura.radius || 3) };
    }
    // Prioritize power name so generic trapping examples never misclassify non-attack powers
    if (/cura|reparar|ressurrei|restaura|alivio|vida/.test(nameText)) {
      return { presetKey: 'spell_heal', customPath: VERIFIED_FX_PRESETS.spell_heal, menu: 'ontoken', dbSection: 'static', soundFile: VERIFIED_SOUND_FILES.heal, playOn: 'target' };
    }
    if (/armadura|deflexao|escudo|protecao|barreira|santuario|ancora planar/.test(nameText)) {
      return { presetKey: 'spell_shield', customPath: VERIFIED_FX_PRESETS.spell_shield, menu: 'ontoken', dbSection: 'static', soundFile: /armadura/.test(nameText) ? VERIFIED_SOUND_FILES.armor : VERIFIED_SOUND_FILES.shield, playOn: 'target' };
    }
    if (/escuridao|trevas|cegar|mortalha/.test(nameText)) {
      return { presetKey: 'spell_darkness', customPath: VERIFIED_FX_PRESETS.spell_darkness, menu: hasTemplate ? 'templatefx' : 'ontoken', dbSection: hasTemplate ? 'templatefx' : 'static', soundFile: VERIFIED_SOUND_FILES.darkness };
    }
    if (/enredar|vinhas|teia/.test(nameText)) {
      return { presetKey: 'spell_entangle', customPath: VERIFIED_FX_PRESETS.spell_entangle, menu: hasTemplate ? 'templatefx' : 'ontoken', dbSection: hasTemplate ? 'templatefx' : 'static', soundFile: VERIFIED_SOUND_FILES.nature };
    }
    if (/medo|pavor|panico|horror|horrores/.test(nameText)) {
      return { presetKey: 'spell_fear', customPath: VERIFIED_FX_PRESETS.spell_fear, menu: 'ontoken', dbSection: 'static', soundFile: VERIFIED_SOUND_FILES.fear, playOn: 'target' };
    }
    if (/maldicao|entorpecimento/.test(nameText)) {
      return { presetKey: 'spell_curse', customPath: VERIFIED_FX_PRESETS.spell_curse, menu: 'ontoken', dbSection: 'static', soundFile: VERIFIED_SOUND_FILES.fear, playOn: 'target' };
    }
    if (/sono/.test(nameText)) {
      return { presetKey: 'spell_sleep', customPath: VERIFIED_FX_PRESETS.spell_sleep, menu: 'ontoken', dbSection: 'static', soundFile: VERIFIED_SOUND_FILES.magic_generic, playOn: 'target' };
    }
    if (/atordoar|concussao|confusao|pane|limpeza mental/.test(nameText)) {
      return { presetKey: 'spell_stun', customPath: VERIFIED_FX_PRESETS.spell_stun, menu: 'ontoken', dbSection: 'static', soundFile: VERIFIED_SOUND_FILES.magic_generic, playOn: 'target' };
    }
    if (/zumbi|aliado|invocar|conjurar|fantoche|amigo das feras|simbolo sagrado/.test(nameText)) {
      return { presetKey: 'spell_summon', customPath: VERIFIED_FX_PRESETS.spell_summon, menu: 'ontoken', dbSection: 'static', soundFile: /zumbi/.test(nameText) ? 'assets/fx/sounds/grito_zumbi_02.ogg' : VERIFIED_SOUND_FILES.magic_generic, playOn: 'source' };
    }
    if (/teleporte|voar|viagem planar|abrir portal|caminhada|cavar|andar nas paredes|intangibilidade/.test(nameText)) {
      return { presetKey: 'spell_teleport', customPath: VERIFIED_FX_PRESETS.spell_teleport, menu: 'ontoken', dbSection: 'static', soundFile: VERIFIED_SOUND_FILES.teleport, playOn: 'source' };
    }
    if (/detectar|leitura|visao|adivinh|localizar|videncia|invisibilidade|ocultar|falar idioma|empatia|disfarce|elo mental|iludir|ilusao/.test(nameText)) {
      return { presetKey: 'spell_detect', customPath: VERIFIED_FX_PRESETS.spell_detect, menu: 'ontoken', dbSection: 'static', soundFile: VERIFIED_SOUND_FILES.magic_generic, playOn: 'source' };
    }
    if (/dissipar|exorcismo|banir/.test(nameText)) {
      return { presetKey: 'spell_dispel', customPath: VERIFIED_FX_PRESETS.spell_dispel, menu: 'ontoken', dbSection: 'static', soundFile: VERIFIED_SOUND_FILES.explosion, playOn: 'target' };
    }
    if (/telecinesia|empurrao|som\/silencio|vento/.test(nameText)) {
      return { presetKey: 'spell_telekinesis', customPath: VERIFIED_FX_PRESETS.spell_telekinesis, menu: 'range', dbSection: 'range', fallbackAnim: 'gustofwind', soundFile: VERIFIED_SOUND_FILES.magic_generic };
    }
    if (/ferir|dadiva|morosidade|velocidade|aumentar|reduzir|ajuda|santificar|enfeitic/.test(nameText)) {
      return { presetKey: 'spell_aura_bless', customPath: VERIFIED_FX_PRESETS.spell_aura_bless, menu: 'ontoken', dbSection: 'static', soundFile: VERIFIED_SOUND_FILES.enchant, playOn: 'target' };
    }
    if (/iluminar|luz|obscurecer/.test(nameText)) {
      return { presetKey: 'spell_aura_bless', customPath: VERIFIED_FX_PRESETS.spell_aura_bless, menu: 'ontoken', dbSection: 'static', soundFile: 'assets/fx/sounds/magia_divina_03.ogg', playOn: 'target' };
    }
    if (/explosao|devastacao|rajada|campo de dano|bola de fogo|cone/.test(nameText) || hasTemplate) {
      if (templates.cone || /\bcone\b|rajada|devastacao/.test(nameText)) {
        return { presetKey: 'spell_cone_fire', customPath: VERIFIED_FX_PRESETS.spell_cone_fire, menu: 'templatefx', dbSection: 'templatefx', isCone: true, soundFile: VERIFIED_SOUND_FILES.fire };
      }
      return { presetKey: 'spell_fireball', customPath: VERIFIED_FX_PRESETS.spell_fireball, menu: 'templatefx', dbSection: 'templatefx', soundFile: VERIFIED_SOUND_FILES.fireball };
    }
    if (/gelo|frio|geada|congel/.test(`${nameText} ${flavorText}`)) {
      return { presetKey: 'spell_bolt_ice', customPath: VERIFIED_FX_PRESETS.spell_bolt_ice, menu: 'range', dbSection: 'range', fallbackAnim: 'rayoffrost', soundFile: VERIFIED_SOUND_FILES.ice };
    }
    if (/eletric|relampago|choque|trovao/.test(`${nameText} ${flavorText}`)) {
      return { presetKey: 'spell_bolt_lightning', customPath: VERIFIED_FX_PRESETS.spell_bolt_lightning, menu: 'range', dbSection: 'range', fallbackAnim: 'lightningbolt', soundFile: VERIFIED_SOUND_FILES.lightning };
    }
    if (/fogo|chama|calor|lava/.test(`${nameText} ${flavorText}`)) {
      return { presetKey: 'spell_bolt_fire', customPath: VERIFIED_FX_PRESETS.spell_bolt_fire, menu: 'range', dbSection: 'range', fallbackAnim: 'firebolt', soundFile: VERIFIED_SOUND_FILES.fire };
    }
    if (/\braio\b|dardo|seta|missil/.test(nameText) || String(raw?.damage || '').trim()) {
      return { presetKey: 'spell_bolt_arcane', customPath: VERIFIED_FX_PRESETS.spell_bolt_arcane, menu: 'range', dbSection: 'range', fallbackAnim: 'eldritchblast', soundFile: VERIFIED_SOUND_FILES.arcane };
    }
    return { presetKey: 'spell_aura_bless', customPath: VERIFIED_FX_PRESETS.spell_aura_bless, menu: 'ontoken', dbSection: 'static', soundFile: VERIFIED_SOUND_FILES.magic_generic, playOn: 'target' };
  }

  if (raw?.aura) {
    return { presetKey: 'spell_aura_bless', customPath: VERIFIED_FX_PRESETS.spell_aura_bless, menu: 'aura', dbSection: 'static', soundFile: VERIFIED_SOUND_FILES.bless, persistent: true, size: Number(raw.aura.radius || 5) };
  }

  return null;
}
