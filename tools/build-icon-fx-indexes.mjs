import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MODULE_ROOT = path.resolve(__dirname, '..');
const FOUNDRY_DATA_ROOT = path.resolve(MODULE_ROOT, '..', '..');
const SWADETOOLS_ROOT = 'E:/xampp/htdocs/SWADEtools';

function safeReadJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function listFiles(dirPath, extFilter = null) {
  if (!fs.existsSync(dirPath)) return [];
  return fs
    .readdirSync(dirPath, { withFileTypes: true })
    .filter((d) => d.isFile() && (!extFilter || extFilter.test(d.name)))
    .map((d) => d.name)
    .sort();
}

function main() {
  const dataOutDir = path.join(MODULE_ROOT, 'data');
  fs.mkdirSync(dataOutDir, { recursive: true });

  // 1. Scan Foundry Data/assets/fx/sounds & Weapon Sounds + jb2a/eskie manifests
  const soundsDir = path.join(FOUNDRY_DATA_ROOT, 'assets', 'fx', 'sounds');
  const weaponSoundsDir = path.join(FOUNDRY_DATA_ROOT, 'assets', 'fx', 'Weapon Sounds');
  const jb2aJson = path.join(FOUNDRY_DATA_ROOT, 'assets', 'fx', 'jb2a', 'fx.json');
  const eskieJson = path.join(FOUNDRY_DATA_ROOT, 'assets', 'fx', 'eskie', 'fx.json');

  const soundsFiles = listFiles(soundsDir, /\.(ogg|mp3|wav|webm|flac)$/i).map(
    (name) => ({
      key: name.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '_'),
      file: `assets/fx/sounds/${name}`,
    })
  );

  const weaponSoundsFiles = listFiles(weaponSoundsDir, /\.(ogg|mp3|wav|webm|flac)$/i).map(
    (name) => ({
      key: name.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '_'),
      file: `assets/fx/Weapon Sounds/${name}`,
    })
  );

  const jb2aRaw = safeReadJson(jb2aJson) || [];
  const eskieRaw = safeReadJson(eskieJson) || [];

  const jb2aBySequencer = {};
  for (const e of jb2aRaw) {
    if (e?.sequencer_path && e?.file) {
      jb2aBySequencer[e.sequencer_path] = `assets/fx/jb2a/${e.file.replace(/^\/+/, '')}`;
    }
  }
  const eskieBySequencer = {};
  for (const e of eskieRaw) {
    if (e?.sequencer_path && e?.file) {
      eskieBySequencer[e.sequencer_path] = `assets/fx/eskie/${e.file.replace(/^\/+/, '')}`;
    }
  }

  // Pick curated verified Sequencer keys from jb2a/eskie for fast module lookup
  const jb2aKeys = Object.keys(jb2aBySequencer);
  const eskieKeys = Object.keys(eskieBySequencer);
  const findKey = (keys, regex, fallback = null) => keys.find((k) => regex.test(k)) || fallback;

  const curatedFxPresets = {
    // Melee
    melee_sword: findKey(jb2aKeys, /^jb2a\.sword\.melee\.01\.white/) || findKey(jb2aKeys, /^jb2a\.sword\.melee\./),
    melee_greatsword: findKey(jb2aKeys, /^jb2a\.greatsword\.melee\.standard\.white$/) || findKey(jb2aKeys, /^jb2a\.greatsword\.melee\./),
    melee_axe: findKey(jb2aKeys, /^jb2a\.handaxe\.melee\.standard\.white$/) || findKey(jb2aKeys, /^jb2a\.greataxe\.melee\./),
    melee_dagger: findKey(jb2aKeys, /^jb2a\.dagger\.melee\.02\.white/) || findKey(jb2aKeys, /^jb2a\.dagger\.melee\./),
    melee_spear: findKey(jb2aKeys, /^jb2a\.spear\.melee\./),
    melee_mace: findKey(jb2aKeys, /^jb2a\.mace\.melee\./),
    melee_club: findKey(jb2aKeys, /^jb2a\.club\.melee\./) || findKey(eskieKeys, /bludgeoning.*heavy/i),
    melee_unarmed: findKey(jb2aKeys, /^jb2a\.unarmed_strike\./) || findKey(eskieKeys, /unarmed/i),
    melee_claw: findKey(jb2aKeys, /^jb2a\.claws\./),
    melee_bite: findKey(jb2aKeys, /^jb2a\.bite\./),
    // Ranged
    range_arrow: findKey(jb2aKeys, /^jb2a\.arrow\.physical\.white\./) || findKey(jb2aKeys, /^jb2a\.arrow\./),
    range_bolt: findKey(jb2aKeys, /^jb2a\.bolt\.physical\.white\./) || findKey(jb2aKeys, /^jb2a\.bolt\./),
    range_bullet: findKey(jb2aKeys, /^jb2a\.bullet\.01\./) || findKey(eskieKeys, /bullet|gunshot|projectile/i),
    range_laser: findKey(jb2aKeys, /^jb2a\.lasershot\./) || findKey(jb2aKeys, /^jb2a\.ray_of_frost\./),
    range_thrown_dagger: findKey(jb2aKeys, /^jb2a\.dagger\.throw\./),
    range_thrown_axe: findKey(jb2aKeys, /^jb2a\.handaxe\.throw\./),
    range_thrown_spear: findKey(jb2aKeys, /^jb2a\.spear\.throw\./),
    // Magic / Powers
    spell_bolt_fire: findKey(jb2aKeys, /^jb2a\.fire_bolt\.orange/),
    spell_bolt_ice: findKey(jb2aKeys, /^jb2a\.ray_of_frost\.blue/),
    spell_bolt_lightning: findKey(jb2aKeys, /^jb2a\.chain_lightning\.primary\.blue/) || findKey(jb2aKeys, /^jb2a\.lightning_bolt\./),
    spell_bolt_arcane: findKey(jb2aKeys, /^jb2a\.eldritch_blast\.purple/) || findKey(jb2aKeys, /^jb2a\.magic_missile\.purple/),
    spell_fireball: findKey(jb2aKeys, /^jb2a\.fireball\.explosion\.orange/),
    spell_explosion: findKey(jb2aKeys, /^jb2a\.explosion\.01\.orange/),
    spell_heal: findKey(jb2aKeys, /^jb2a\.healing_generic\.400px\.green/) || findKey(jb2aKeys, /^jb2a\.cure_wounds\./),
    spell_shield: findKey(jb2aKeys, /^jb2a\.shield\.01\.loop\.blue/) || findKey(jb2aKeys, /^jb2a\.shield\.01\.intro\.blue/),
    spell_aura_bless: findKey(jb2aKeys, /^jb2a\.bless\.400px\.intro\.yellow/) || findKey(jb2aKeys, /^jb2a\.bless\./),
    spell_darkness: findKey(jb2aKeys, /^jb2a\.darkness\.black/),
    spell_entangle: findKey(jb2aKeys, /^jb2a\.entangle\.green/),
    spell_fear: findKey(jb2aKeys, /^jb2a\.toll_the_dead\./) || findKey(jb2aKeys, /^jb2a\.fear\./),
    spell_cone_fire: findKey(jb2aKeys, /^jb2a\.burning_hands\.01\.orange/) || findKey(jb2aKeys, /^jb2a\.breath_weapons\.fire\.cone\./),
    spell_telekinesis: findKey(jb2aKeys, /^jb2a\.gust_of_wind\.default/) || findKey(jb2aKeys, /^jb2a\.wall_of_force\.sphere\.blue/),
    spell_invisibility: findKey(jb2aKeys, /^jb2a\.invisibility\./) || findKey(jb2aKeys, /^jb2a\.misty_step\./),
    spell_teleport: findKey(jb2aKeys, /^jb2a\.misty_step\.01\.blue/),
    spell_stun: findKey(jb2aKeys, /^jb2a\.markers\.stun\.purple\.01/) || findKey(jb2aKeys, /^jb2a\.dizzy_stars\./),
    spell_summon: findKey(jb2aKeys, /^jb2a\.magic_signs\.circle\.02\.conjuration\.complete\.blue/) || findKey(jb2aKeys, /^jb2a\.magic_signs\./),
    spell_detect: findKey(jb2aKeys, /^jb2a\.detect_magic\./),
    spell_dispel: findKey(jb2aKeys, /^jb2a\.shatter\.blue/),
  };

  const manifest = {
    generatedAt: new Date().toISOString(),
    jb2aCount: jb2aRaw.length,
    eskieCount: eskieRaw.length,
    curatedPresets: curatedFxPresets,
    sounds: soundsFiles,
    weaponSounds: weaponSoundsFiles,
  };

  fs.writeFileSync(
    path.join(dataOutDir, 'fx-sound-manifest.json'),
    JSON.stringify(manifest, null, 2),
    'utf8'
  );

  // 2. Build compact icon-keyword-index.json from SWADEtools game-icons-index.json
  const iconIndexPath = path.join(SWADETOOLS_ROOT, 'data', 'game-icons-index.json');
  const rawIcons = safeReadJson(iconIndexPath) || [];
  const compactIcons = rawIcons.map((ic) => ({
    id: ic.id,
    path: ic.path,
    tags: ic.tags || '',
    cats: Array.isArray(ic.cats) ? ic.cats : [],
  }));

  // Precompute quick keyword lookup for common icon terms
  const verifiedGameIcons = {};
  for (const ic of compactIcons) {
    verifiedGameIcons[ic.id] = ic.path;
  }

  fs.writeFileSync(
    path.join(dataOutDir, 'icon-keyword-index.json'),
    JSON.stringify({ total: compactIcons.length, byId: verifiedGameIcons }, null, 2),
    'utf8'
  );

  console.log(
    JSON.stringify({
      fxManifestSounds: soundsFiles.length,
      fxManifestWeaponSounds: weaponSoundsFiles.length,
      jb2aEntries: jb2aRaw.length,
      eskieEntries: eskieRaw.length,
      curatedResolved: Object.values(curatedFxPresets).filter(Boolean).length,
      curatedTotal: Object.keys(curatedFxPresets).length,
      iconsIndexed: compactIcons.length,
    })
  );
}

main();
