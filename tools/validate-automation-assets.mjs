import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERIFIED_FX_PRESETS, VERIFIED_SOUND_FILES } from '../scripts/fx/fx-registry.mjs';
import { VERIFIED_SMART_ICON_RULES } from '../scripts/fx/icon-resolver.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MODULE_ROOT = path.resolve(__dirname, '..');
const FOUNDRY_DATA_ROOT = path.resolve(MODULE_ROOT, '..', '..');
const SWADETOOLS_ROOT = 'E:/xampp/htdocs/SWADEtools';

function main() {
  const failures = [];

  // 1. Verify fx-sound-manifest.json sound files exist on disk
  const manifestPath = path.join(MODULE_ROOT, 'data', 'fx-sound-manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  for (const s of [...(manifest.sounds || []), ...(manifest.weaponSounds || [])]) {
    const full = path.join(FOUNDRY_DATA_ROOT, s.file);
    if (!fs.existsSync(full)) failures.push(`Missing manifest sound file: ${s.file}`);
  }

  for (const [k, sFile] of Object.entries(VERIFIED_SOUND_FILES)) {
    const full = path.join(FOUNDRY_DATA_ROOT, sFile);
    if (!fs.existsSync(full)) failures.push(`Missing VERIFIED_SOUND_FILES.${k}: ${sFile}`);
  }

  // 2. Verify jb2a & eskie sequencer paths resolve to actual files on disk
  const seqToFile = new Map();
  for (const [ns, relJson] of [
    ['jb2a', 'assets/fx/jb2a/fx.json'],
    ['eskie', 'assets/fx/eskie/fx.json'],
  ]) {
    const arr = JSON.parse(fs.readFileSync(path.join(FOUNDRY_DATA_ROOT, relJson), 'utf8'));
    const baseDir = `assets/fx/${ns}/`;
    for (const e of arr) {
      if (e?.sequencer_path && e?.file) {
        seqToFile.set(e.sequencer_path, baseDir + String(e.file).replace(/^\/+/, ''));
      }
    }
  }

  for (const [key, seqPath] of Object.entries(VERIFIED_FX_PRESETS)) {
    const diskRel = seqToFile.get(seqPath);
    if (!diskRel) {
      failures.push(`Unindexed VERIFIED_FX_PRESETS.${key}: ${seqPath}`);
    } else if (!fs.existsSync(path.join(FOUNDRY_DATA_ROOT, diskRel))) {
      failures.push(`Missing video asset for VERIFIED_FX_PRESETS.${key}: ${diskRel}`);
    }
  }

  // 3. Verify smart icon rules resolve inside SWADEtools assets & icon-keyword-index.json
  const iconIndex = JSON.parse(
    fs.readFileSync(path.join(MODULE_ROOT, 'data', 'icon-keyword-index.json'), 'utf8')
  );
  const validIconSet = new Set(Object.values(iconIndex.byId || {}));
  for (const rule of VERIFIED_SMART_ICON_RULES) {
    if (!validIconSet.has(rule.path)) {
      failures.push(`Icon path not in icon-keyword-index.json: ${rule.path}`);
    }
    const diskIcon = path.join(SWADETOOLS_ROOT, rule.path);
    if (!fs.existsSync(diskIcon)) {
      failures.push(`Missing SWADEtools icon file: ${rule.path}`);
    }
  }

  // 4. Verify enriched catalog img (game-icons) & fxHint refs across E:/xampp/htdocs/SWADEtools/data/*.json
  const catalogDataDir = path.join(SWADETOOLS_ROOT, 'data');
  let checkedCatalogEntries = 0;
  let legacyMissingImgCount = 0;
  for (const file of fs.readdirSync(catalogDataDir).filter((f) => f.endsWith('.json'))) {
    const parsed = JSON.parse(fs.readFileSync(path.join(catalogDataDir, file), 'utf8'));
    const arr = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.entries)
        ? parsed.entries
        : Array.isArray(parsed?.items)
          ? parsed.items
          : [];
    if (!Array.isArray(arr)) continue;
    for (const entry of arr) {
      if (!entry || typeof entry !== 'object') continue;
      checkedCatalogEntries += 1;
      if (typeof entry.img === 'string' && entry.img.startsWith('assets/')) {
        if (!fs.existsSync(path.join(SWADETOOLS_ROOT, entry.img))) {
          if (entry.img.startsWith('assets/game-icons/')) {
            failures.push(`${file} [${entry.name}]: missing game-icon file ${entry.img}`);
          } else {
            legacyMissingImgCount += 1;
          }
        }
      }
      if (entry.fxHint && typeof entry.fxHint === 'object') {
        if (entry.fxHint.presetKey && !VERIFIED_FX_PRESETS[entry.fxHint.presetKey]) {
          failures.push(`${file} [${entry.name}]: invalid fxHint.presetKey ${entry.fxHint.presetKey}`);
        }
        if (entry.fxHint.soundFile && !fs.existsSync(path.join(FOUNDRY_DATA_ROOT, entry.fxHint.soundFile))) {
          failures.push(`${file} [${entry.name}]: missing fxHint.soundFile ${entry.fxHint.soundFile}`);
        }
      }
    }
  }

  // 5. Verify lang JSON files & module.json
  for (const rel of ['module.json', 'lang/pt-BR.json', 'lang/en.json']) {
    JSON.parse(fs.readFileSync(path.join(MODULE_ROOT, rel), 'utf8'));
  }

  if (failures.length > 0) {
    console.error(`FAIL (${failures.length} asset issues):`);
    for (const f of failures.slice(0, 30)) console.error(' -', f);
    process.exit(1);
  }

  console.log(
    JSON.stringify({
      ok: true,
      soundsChecked: (manifest.sounds?.length || 0) + (manifest.weaponSounds?.length || 0),
      fxPresetsVerified: Object.keys(VERIFIED_FX_PRESETS).length,
      iconRulesVerified: VERIFIED_SMART_ICON_RULES.length,
      catalogEntriesChecked: checkedCatalogEntries,
      legacyMissingImgWarnings: legacyMissingImgCount,
    })
  );
}

main();
