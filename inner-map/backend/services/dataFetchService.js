// For hosting without a permanent disk (e.g. Render's free plan, where the disk is wiped on every
// restart): the map and road files in data/ are not in git (too big for every developer), so at
// start-up any missing file is filled in from
//   1. backend/data-render/ - a copy of the hosted maps that IS in the repo (deployed with the code), or
//   2. DATA_BASE_URL - a download link, e.g. the assets of a GitHub Release
//      (a file "areas/x.pmtiles" is fetched as "<DATA_BASE_URL>/areas__x.pmtiles").
// Every file in data-render/ is used, plus any extra files listed in DATA_FILES (e.g.
// mumbai.pmtiles,areas/x.pmtiles - fetched from DATA_BASE_URL). Files already in data/ are never
// replaced, so nothing changes on a computer that has its own data/ - except that map areas
// bundled in data-render/areas/areas.json are added to an existing areas.json.
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const config = require('../config/env');

const dataDir = path.dirname(config.vectorTilesFile);
const bundledDir = path.join(__dirname, '..', 'data-render');

async function download(url, dest) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} for ${url}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.part`;
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmp));
  fs.renameSync(tmp, dest);
}

/** Every file in data-render/, as paths relative to it (areas/x.pmtiles). */
function bundledFiles(dir = bundledDir, prefix = '') {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? bundledFiles(path.join(dir, d.name), `${prefix}${d.name}/`) : [`${prefix}${d.name}`]
  );
}

/** Add bundled map areas missing from data/areas/areas.json (their files are copied anyway). */
function mergeAreaRegistry() {
  const rel = path.join('areas', 'areas.json');
  const dest = path.join(dataDir, rel);
  const bundled = path.join(bundledDir, rel);
  if (!fs.existsSync(dest) || !fs.existsSync(bundled)) return;
  try {
    const have = JSON.parse(fs.readFileSync(dest, 'utf8'));
    const extra = (JSON.parse(fs.readFileSync(bundled, 'utf8')).areas || []).filter((a) => !(have.areas || []).some((h) => h.id === a.id));
    if (!extra.length) return;
    have.areas = [...(have.areas || []), ...extra];
    fs.writeFileSync(dest, JSON.stringify(have, null, 2));
    console.log(`[data] areas.json: added ${extra.map((a) => a.name).join(', ')} (from data-render)`);
  } catch (err) {
    console.warn('[data] areas.json merge:', err.message);
  }
}

async function ensureDataFiles() {
  // everything bundled with the code, and whatever else DATA_FILES names (no duplicates)
  const files = [...new Set([...bundledFiles(), ...config.dataFiles])];
  mergeAreaRegistry();
  for (const rel of files) {
    const dest = path.join(dataDir, rel);
    if (fs.existsSync(dest)) continue;
    const bundled = path.join(bundledDir, rel);
    if (fs.existsSync(bundled)) {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(bundled, dest);
      console.log(`[data] ${rel}: ${(fs.statSync(dest).size / 1048576).toFixed(1)} MB (from data-render)`);
      continue;
    }
    if (!config.dataBaseUrl) {
      console.warn(`[data] ${rel}: missing (not in data-render/ and no DATA_BASE_URL)`);
      continue;
    }
    const t = Date.now();
    try {
      await download(`${config.dataBaseUrl}/${rel.replace(/\//g, '__')}`, dest);
      console.log(`[data] ${rel}: ${(fs.statSync(dest).size / 1048576).toFixed(1)} MB in ${((Date.now() - t) / 1000).toFixed(0)} s`);
    } catch (err) {
      console.warn(`[data] ${rel}: ${err.message}`); // keep going: the other files may still work
    }
  }
}

module.exports = { ensureDataFiles };
