// Offline map download engine.
//
//  1. Work out every tile inside the chosen bounds for each zoom level of the provider.
//  2. Fetch them from that provider (only providers marked offlineAllowed) with a small
//     worker pool, retries and back-off.
//  3. Store each tile in IndexedDB (vector tiles gzip-compressed). Tiles already on the
//     device are re-used, not downloaded again (dedup between overlapping areas and on resume).
//  4. Persist progress so an interrupted download can be resumed later.
//
// The manager lives at module level, so a download keeps running while the user
// moves between pages of the app.
import { getProvider, providerForRegion, buildTileUrl, downloadZoomRange, DOWNLOAD_LIMITS, SATELLITE_SOURCE, TERRAIN_SOURCE } from '../maps/providers';
import { countTiles, iterateTiles, tileKey, tileRange } from '../maps/tileMath';
import { uuid } from './db';
import { addRegionRef, addRegionRefs, putTile, putTiles, releaseRegion, releaseRegionLayer, compressBlob, canCompress } from './tileStore';
import { saveRegion, getRegion, patchRegion, listRegions, deleteRegionRecord } from './regionStore';
import { getStorageEstimate, requestPersistentStorage, isQuotaError } from './storage';
import { queueMapCreate, queueMapDelete } from './syncService';
import { saveRoutingData, deleteRoutingData } from './routingStore';
import { fetchRoadGraph } from '../services/routingApi';
import { getDB } from './db';

const MAX_RETRIES = 3;
const PERSIST_EVERY_MS = 1000;

const jobs = new Map(); // regionId -> AbortController
const listeners = new Set();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function subscribeDownloads(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Areas deleted in this session: a late progress/status update must not bring them back.
const deletedIds = new Set();

function emit(region) {
  if (!region) return;
  if (!region.deleted && deletedIds.has(region.id)) return;
  listeners.forEach((fn) => fn(region));
}

export function isDownloading(regionId) {
  return regionId ? jobs.has(regionId) : jobs.size > 0;
}

/** Tile count and size estimate for a selection. Zooms are display zooms. */
export function estimateDownload(provider, bounds, zoomMin, zoomMax) {
  if (!bounds || zoomMin > zoomMax) return { tiles: 0, bytes: 0 };
  const { dataZoomMin, dataZoomMax } = downloadZoomRange(provider, zoomMin, zoomMax);
  const tiles = countTiles(bounds, dataZoomMin, dataZoomMax);
  return { tiles, bytes: tiles * provider.averageTileBytes, dataZoomMin, dataZoomMax };
}

// ---- optional data packs of a downloaded area (Stage 4) ------------------------------------
// Stored like map tiles (same IndexedDB store, reference-counted per area), so deleting an area
// frees them and overlapping areas share them. Kept separate from the vector map data.
export const PACKS = {
  satellite: {
    source: SATELLITE_SOURCE,
    label: 'Satellite imagery',
    // Sentinel-2 is ~10 m/pixel: zoom 14 already shows all detail; deeper levels are drawn from it.
    defaultMaxZoom: Math.min(14, SATELLITE_SOURCE.maxDataZoom),
  },
  terrain: {
    source: TERRAIN_SOURCE,
    label: 'Terrain (elevation)',
    // SRTM is ~30 m: zoom 12 is enough for hill shading; deeper zooms are drawn from it.
    defaultMaxZoom: 12,
  },
};

/** Zoom range and tile count of a pack for an area. */
export function estimatePack(packId, bounds, zoomMin, zoomMax) {
  const pack = PACKS[packId];
  if (!pack || !bounds) return { tiles: 0, bytes: 0 };
  const zTo = Math.min(pack.source.maxDataZoom, zoomMax ?? pack.defaultMaxZoom);
  const zFrom = Math.min(zTo, Math.max(0, zoomMin));
  const tiles = countTiles(bounds, zFrom, zTo);
  return { tiles, bytes: tiles * pack.source.averageTileBytes, zFrom, zTo };
}

function newPack(packId, bounds, zoomMin, zoomMax) {
  const { tiles, zFrom, zTo } = estimatePack(packId, bounds, zoomMin, zoomMax);
  const source = PACKS[packId].source;
  return {
    sourceId: source.id,
    label: source.label,
    layerId: source.layerId,
    zoomMin: zFrom,
    zoomMax: zTo,
    tileCount: tiles,
    doneCount: 0,
    missingCount: 0,
    failedCount: 0,
    size: 0,
    status: 'pending',
    error: null,
  };
}

/** Throws a user-readable Error if a download cannot start. */
async function preflight(provider, tileCount) {
  if (!provider) throw new Error('Unknown map provider.');
  if (!provider.offlineAllowed) {
    throw new Error(provider.offlineBlockedReason || `${provider.label} cannot be downloaded for offline use.`);
  }
  if (!navigator.onLine) throw new Error('You are offline. Connect to the internet to download map areas.');
  if (jobs.size > 0) throw new Error('Another download is in progress. Wait for it to finish or cancel it.');
  if (tileCount === 0) throw new Error('The selected area contains no tiles.');
  if (tileCount > DOWNLOAD_LIMITS.maxTilesPerDownload) {
    throw new Error(
      `This selection needs ${tileCount.toLocaleString()} tiles; the limit is ` +
        `${DOWNLOAD_LIMITS.maxTilesPerDownload.toLocaleString()}. Choose a smaller area or a higher minimum zoom.`
    );
  }
  const { available } = await getStorageEstimate();
  const estimate = tileCount * provider.averageTileBytes;
  if (available !== null && estimate > available * 0.9) {
    throw new Error('Not enough browser storage for this area. Delete some downloaded maps or choose a smaller area.');
  }
  // Best effort: ask the browser to keep our data even under storage pressure.
  await requestPersistentStorage().catch(() => false);
}

/**
 * Download the road network of a downloaded area (for offline directions) and store it on the
 * device. Independent of the map tiles: it can be added or retried later.
 */
const routingJobs = new Set(); // regions whose road data is downloading in this tab

export async function downloadRoutingData(regionId) {
  routingJobs.add(regionId);
  try {
    return await downloadRoutingDataJob(regionId);
  } finally {
    routingJobs.delete(regionId);
  }
}

async function downloadRoutingDataJob(regionId) {
  const region = await getRegion(regionId);
  if (!region) throw new Error('Downloaded area not found.');
  if (!navigator.onLine) throw new Error('Connect to the internet to download road data.');
  emit(await patchRegion(regionId, { routing: { status: 'downloading' } }));
  try {
    // A new map area's road data is built on the server a minute or two after the map: wait for
    // it ("Preparing road data…") instead of failing, up to ~20 minutes.
    let fetched = null;
    const giveUpAt = Date.now() + 20 * 60 * 1000;
    while (!fetched) {
      try {
        fetched = await fetchRoadGraph(region.bounds);
      } catch (err) {
        const info = err.response?.data?.errors;
        if (err.response?.status !== 409 || info?.code !== 'road-data-building' || Date.now() > giveUpAt) throw err;
        if (!(await getRegion(regionId))) return; // the map was deleted meanwhile
        emit(await patchRegion(regionId, { routing: { status: 'downloading', waiting: true, progress: info.progress ?? null } }));
        await sleep(Math.max(5, Math.min(60, info.retryAfter || 15)) * 1000);
      }
    }
    emit(await patchRegion(regionId, { routing: { status: 'downloading', waiting: false } }));
    const { graph, packed, bytes } = fetched;
    await saveRoutingData({
      regionId,
      userId: region.userId,
      name: region.name,
      bounds: graph.bounds || region.bounds,
      format: 'innermap-routing-2',
      packed, // compact road data, still gzip-compressed (unpacked only to calculate a route)
      profiles: graph.profiles,
      bytes,
      edges: graph.edgeA.length,
      builtAt: graph.builtAt,
      storedAt: Date.now(),
    });
    emit(await patchRegion(regionId, { routing: { status: 'completed', bytes, edges: graph.edgeA.length, profiles: graph.profiles || ['car', 'bike', 'foot'] } }));
  } catch (err) {
    const message = err.response?.data?.message || err.message || 'Download failed';
    emit(await patchRegion(regionId, { routing: { status: 'failed', error: message } }));
    throw new Error(message);
  }
}

// ---- offline search index ---------------------------------------------------------------
// Built on the device from the area's stored vector tiles (no network needed), so areas that
// were downloaded before this feature existed get an index too.
const indexJobs = new Map(); // regionId -> Promise
const indexWorkers = new Map(); // regionId -> { worker, reject } while the index worker runs

/** Stop a running search-index build (the area is being deleted). */
function cancelSearchIndex(regionId) {
  const w = indexWorkers.get(regionId);
  if (!w) return;
  indexWorkers.delete(regionId);
  w.worker.terminate();
  w.reject(new Error('cancelled'));
}

export function buildSearchIndex(regionId) {
  if (indexJobs.has(regionId)) return indexJobs.get(regionId);
  const job = (async () => {
    const region = await getRegion(regionId);
    const provider = region && providerForRegion(region);
    if (!region || !provider || provider.kind !== 'vector') return null;
    emit(await patchRegion(regionId, { search: { status: 'building' } }));
    const result = await new Promise((resolve, reject) => {
      const worker = new Worker(new URL('../search/placeIndex.worker.js', import.meta.url), { type: 'module' });
      indexWorkers.set(regionId, { worker, reject });
      worker.onmessage = (e) => {
        if (e.data.type === 'done') {
          worker.terminate();
          resolve(e.data);
        } else if (e.data.type === 'error') {
          worker.terminate();
          reject(new Error(e.data.message));
        }
      };
      worker.onerror = (e) => {
        worker.terminate();
        reject(new Error(e.message || 'Search index worker failed'));
      };
      worker.postMessage({ regionId, layerId: region.layerId, maxDataZoom: provider.maxDataZoom });
    });
    indexWorkers.delete(regionId);
    if (deletedIds.has(regionId)) return null;
    const updated = await patchRegion(regionId, {
      search: { status: 'completed', count: result.count, counts: result.counts, builtAt: Date.now() },
    });
    emit(updated);
    window.dispatchEvent(new CustomEvent('innermap:search-index-changed'));
    return updated;
  })()
    .catch(async (err) => {
      indexWorkers.delete(regionId);
      if (deletedIds.has(regionId)) return null; // cancelled: the area was deleted
      console.warn('[search] index failed:', err.message);
      emit(await patchRegion(regionId, { search: { status: 'failed', error: err.message } }));
      return null;
    })
    .finally(() => indexJobs.delete(regionId));
  indexJobs.set(regionId, job);
  return job;
}

/** Index every finished vector area of this user that has no search index yet (one at a time). */
export async function ensureSearchIndexes(userId) {
  const regions = await listRegions(userId);
  for (const r of regions) {
    const provider = providerForRegion(r);
    if (provider?.kind !== 'vector' || !['completed', 'partial'].includes(r.status) || r.doneCount === 0) continue;
    if (r.search?.status === 'completed' || r.search?.status === 'building' || jobs.has(r.id)) continue;
    await buildSearchIndex(r.id);
  }
}

/** Remove a region from the search index; entries no other area uses are deleted. */
async function releaseSearchIndex(regionId) {
  const db = await getDB();
  const tx = db.transaction('places', 'readwrite');
  let cursor = await tx.store.index('regions').openCursor(regionId);
  while (cursor) {
    const rec = cursor.value;
    const left = rec.regions.filter((id) => id !== regionId);
    if (left.length) await cursor.update({ ...rec, regions: left });
    else await cursor.delete();
    cursor = await cursor.continue();
  }
  await tx.done;
  window.dispatchEvent(new CustomEvent('innermap:search-index-changed'));
}

export async function startDownload({ userId, name, bounds, zoomMin, zoomMax, providerId, withRouting = false, packs = [] }) {
  const provider = getProvider(providerId);
  const zMin = Math.max(provider.minZoom, zoomMin);
  const zMax = provider.kind === 'vector' ? provider.maxZoom : Math.min(provider.maxZoom, zoomMax);
  if (zMin > zMax) throw new Error('Minimum zoom must not exceed maximum zoom.');
  const { tiles: tileCount, bytes: roughBytes, dataZoomMin, dataZoomMax } = estimateDownload(provider, bounds, zMin, zMax);
  await preflight(provider, tileCount);
  // the real size of the map, from the server (exact) - shown as "4.1 MB of 10.2 MB" while it runs
  const exact = await exactMapSize(provider, bounds, dataZoomMin, dataZoomMax);
  const packRecords = {};
  for (const id of packs) {
    if (!PACKS[id]) continue;
    if (!PACKS[id].source.offlineAllowed) throw new Error(`${PACKS[id].label} cannot be downloaded for offline use from this source.`);
    packRecords[id] = newPack(id, bounds, zMin, null);
  }

  const region = {
    id: uuid(),
    userId,
    name: name.trim(),
    bounds,
    zoomMin: zMin,
    zoomMax: zMax,
    dataZoomMin,
    dataZoomMax,
    providerId: provider.id,
    providerLabel: provider.label,
    kind: provider.kind,
    layerId: provider.layerId,
    tileCount,
    doneCount: 0,
    missingCount: 0,
    failedCount: 0,
    size: 0,
    estBytes: exact ? exact.bytes : roughBytes,
    estExact: Boolean(exact),
    status: 'downloading',
    error: null,
    serverId: null,
    createdAt: Date.now(),
    wantRouting: Boolean(withRouting),
    routing: withRouting ? { status: 'pending' } : null,
    packs: packRecords,
  };
  await saveRegion(region);
  emit(region);
  run(region, provider); // not awaited - progress arrives through subscribeDownloads()
  return region;
}

export async function resumeDownload(regionId) {
  const region = await getRegion(regionId);
  if (!region) throw new Error('Downloaded area not found.');
  const provider = providerForRegion(region);
  if (!provider) throw new Error('The map provider this area came from is no longer configured.');
  const mainDone = region.status === 'completed';
  if (mainDone) {
    // Only data packs are unfinished.
    if (jobs.size > 0) throw new Error('Another download is in progress. Wait for it to finish or pause it.');
    if (!navigator.onLine) throw new Error('You are offline. Connect to the internet to continue the download.');
    run(region, provider, { packsOnly: true });
    return region;
  }
  await preflight(provider, region.tileCount);
  const exact = region.estExact ? null : await exactMapSize(provider, region.bounds, region.dataZoomMin ?? region.zoomMin, region.dataZoomMax ?? region.zoomMax);
  const next = await patchRegion(regionId, { status: 'downloading', error: null, ...(exact ? { estBytes: exact.bytes, estExact: true } : {}) });
  emit(next);
  run(next, provider);
  return next;
}

/** Add satellite imagery and/or terrain to an area that is already downloaded. */
export async function addPacks(regionId, packIds) {
  const region = await getRegion(regionId);
  if (!region) throw new Error('Downloaded area not found.');
  const provider = providerForRegion(region);
  if (!provider) throw new Error('The map provider this area came from is no longer configured.');
  if (jobs.size > 0) throw new Error('Another download is in progress. Wait for it to finish or pause it.');
  if (!navigator.onLine) throw new Error('You are offline. Connect to the internet to download data packs.');
  const packs = { ...(region.packs || {}) };
  for (const id of packIds) {
    if (!PACKS[id]) continue;
    if (!PACKS[id].source.offlineAllowed) throw new Error(`${PACKS[id].label} cannot be downloaded for offline use from this source.`);
    if (!packs[id] || packs[id].status !== 'completed') packs[id] = { ...newPack(id, region.bounds, region.zoomMin, null), ...(packs[id] ? { doneCount: 0 } : {}) };
  }
  const total = Object.values(packs).reduce((n, p) => n + (p.status === 'completed' ? 0 : p.tileCount), 0);
  if (total > DOWNLOAD_LIMITS.maxTilesPerDownload) {
    throw new Error(`These packs need ${total.toLocaleString()} tiles; the limit is ${DOWNLOAD_LIMITS.maxTilesPerDownload.toLocaleString()}.`);
  }
  const { available } = await getStorageEstimate();
  const bytes = packIds.reduce((n, id) => n + (packs[id] ? packs[id].tileCount * PACKS[id].source.averageTileBytes : 0), 0);
  if (available !== null && bytes > available * 0.9) throw new Error('Not enough browser storage for these packs.');
  const next = await patchRegion(regionId, { packs });
  emit(next);
  run(next, provider, { packsOnly: true });
  return next;
}

/** Remove one data pack from an area (frees its tiles unless another area uses them). */
export async function removePack(regionId, packId) {
  const region = await getRegion(regionId);
  if (!region?.packs?.[packId]) return 0;
  if (jobs.has(regionId)) throw new Error('Pause the download first.');
  const freed = await releaseRegionLayer(regionId, region.packs[packId].layerId);
  const packs = { ...region.packs };
  delete packs[packId];
  emit(await patchRegion(regionId, { packs }));
  return freed;
}

export function cancelDownload(regionId) {
  const ctrl = jobs.get(regionId);
  if (ctrl) ctrl.abort();
}

/** Pause: stop now, keep everything downloaded so far; Resume continues where it stopped. */
export function pauseDownload(regionId) {
  const ctrl = jobs.get(regionId);
  if (ctrl) {
    ctrl.paused = true;
    ctrl.abort();
  }
}

async function fetchTile(provider, z, x, y, signal) {
  const url = buildTileUrl(provider, z, x, y);
  for (let attempt = 0; ; attempt += 1) {
    try {
      const res = await fetch(url, { signal, credentials: 'omit', cache: 'no-store' });
      // 404/204: the server has no tile here (e.g. outside its coverage). Not an error.
      if (res.status === 404 || res.status === 204) return null;
      if (res.ok) {
        const blob = await res.blob();
        return blob.size > 0 ? blob : null;
      }
      const err = new Error(`Tile server answered HTTP ${res.status}`);
      err.retryable = res.status === 429 || res.status >= 500;
      throw err;
    } catch (err) {
      if (signal.aborted) throw err;
      const retryable = err.retryable !== false; // network errors (TypeError) are retryable
      if (!retryable || attempt >= MAX_RETRIES) throw err;
      await sleep(500 * 2 ** attempt);
    }
  }
}

// ---- fast downloads: bundles of tiles from the Inner Map server -------------------------------
// One request returns up to BUNDLE_TILES tiles, already gzip-compressed as the device stores them,
// and they are written in one database transaction - instead of one request, one compression and
// two transactions per tile. Other sources (satellite, terrain) still go tile by tile.
const BUNDLE_TILES = 256;
const BUNDLE_PARALLEL = 4;

/** The Inner Map vector server behind a tile URL template, or null (other sources: tile by tile). */
export function bundleBase(source) {
  const url = source?.url || '';
  if (source?.kind !== 'vector' || !/\/tiles\/vector\/\{z\}\/\{x\}\/\{y\}\.mvt/.test(url)) return null;
  return url.replace(/\/\{z\}\/\{x\}\/\{y\}\.mvt.*$/, '');
}

/** Exact size of the map download from the server: { tiles, bytes } or null when unknown. */
export async function exactMapSize(provider, bounds, zFrom, zTo, signal) {
  const base = bundleBase(provider);
  if (!base || !bounds || !(zFrom <= zTo)) return null;
  const q = new URLSearchParams({ south: bounds.south, west: bounds.west, north: bounds.north, east: bounds.east, minzoom: zFrom, maxzoom: zTo });
  // at most 5 s: the download must not wait on a busy server - without the exact size it starts
  // with the estimate
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 5000);
  signal?.addEventListener('abort', () => ctl.abort(), { once: true });
  try {
    const res = await fetch(`${base}/size?${q}`, { signal: ctl.signal, credentials: 'omit', cache: 'no-store' });
    if (!res.ok) return null;
    const j = await res.json();
    return Number.isFinite(j.bytes) ? j : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function bundleChunks(bounds, zFrom, zTo) {
  const out = [];
  for (let z = zFrom; z <= zTo; z += 1) {
    const r = tileRange(bounds, z);
    const stripW = Math.min(r.xMax - r.xMin + 1, BUNDLE_TILES);
    for (let x0 = r.xMin; x0 <= r.xMax; x0 += stripW) {
      const x1 = Math.min(r.xMax, x0 + stripW - 1);
      const rows = Math.max(1, Math.floor(BUNDLE_TILES / (x1 - x0 + 1)));
      for (let y0 = r.yMin; y0 <= r.yMax; y0 += rows) out.push({ z, x0, x1, y0, y1: Math.min(r.yMax, y0 + rows - 1) });
    }
  }
  return out;
}

function parseBundle(buf) {
  const b = new Uint8Array(buf);
  const v = new DataView(buf);
  if (b.length < 5 || b[0] !== 73 || b[1] !== 77 || b[2] !== 84 || b[3] !== 66) throw new Error('The server did not send a tile bundle.');
  const tiles = [];
  let p = 5;
  while (p + 13 <= b.length) {
    const z = v.getUint8(p);
    const x = v.getUint32(p + 1);
    const y = v.getUint32(p + 5);
    const len = v.getUint32(p + 9);
    p += 13;
    tiles.push({ z, x, y, bytes: b.slice(p, p + len) });
    p += len;
  }
  return tiles;
}

async function fetchBundle(base, c, signal) {
  const url = `${base}/bundle?z=${c.z}&x0=${c.x0}&x1=${c.x1}&y0=${c.y0}&y1=${c.y1}`;
  for (let attempt = 0; ; attempt += 1) {
    try {
      const res = await fetch(url, { signal, credentials: 'omit', cache: 'no-store' });
      if (res.status === 404) {
        const e = new Error('This server cannot send tile bundles.');
        e.noBundles = true;
        throw e;
      }
      if (!res.ok) {
        const e = new Error(`Tile server answered HTTP ${res.status}`);
        e.retryable = res.status === 429 || res.status >= 500;
        throw e;
      }
      return parseBundle(await res.arrayBuffer());
    } catch (err) {
      if (signal.aborted || err.noBundles) throw err;
      if (err.retryable === false || attempt >= MAX_RETRIES) throw err;
      await sleep(500 * 2 ** attempt);
    }
  }
}

/** Bundled download of one vector layer. Returns { counters, stopped, noBundles }. */
async function downloadBundled({ regionId, layerId, base, bounds, zFrom, zTo, controller, onProgress }) {
  const counters = { doneCount: 0, missingCount: 0, failedCount: 0, size: 0 };
  let stopped = null;
  let noBundles = false;
  const stop = (status, message) => {
    if (!stopped) stopped = { status, message };
    controller.abort();
  };
  const chunks = bundleChunks(bounds, zFrom, zTo);
  let next = 0;
  async function worker() {
    while (!controller.signal.aborted && !noBundles) {
      const c = chunks[next];
      next += 1;
      if (!c) return;
      const keys = [];
      for (let x = c.x0; x <= c.x1; x += 1) for (let y = c.y0; y <= c.y1; y += 1) keys.push(tileKey(layerId, c.z, x, y));
      try {
        const existing = await addRegionRefs(keys, regionId);
        for (const size of existing.values()) counters.size += size;
        if (existing.size < keys.length) {
          if (!navigator.onLine) {
            stop('interrupted', 'The internet connection was lost. Resume the download when you are back online.');
            return;
          }
          const tiles = await fetchBundle(base, c, controller.signal);
          const fresh = [];
          for (const t of tiles) {
            const key = tileKey(layerId, t.z, t.x, t.y);
            if (!existing.has(key)) fresh.push({ key, blob: new Blob([t.bytes]), encoding: 'gzip' });
          }
          await putTiles(fresh, regionId);
          for (const t of fresh) counters.size += t.blob.size;
          counters.missingCount += keys.length - existing.size - fresh.length;
        }
      } catch (err) {
        if (err.noBundles) {
          noBundles = true;
          return;
        }
        if (controller.signal.aborted) return;
        if (isQuotaError(err)) {
          stop('failed', 'Browser storage is full. Delete other downloaded maps and resume this download.');
          return;
        }
        if (!navigator.onLine) {
          stop('interrupted', 'The internet connection was lost. Resume the download when you are back online.');
          return;
        }
        counters.failedCount += keys.length;
        console.warn(`[download] bundle z${c.z} failed:`, err.message);
      }
      counters.doneCount += keys.length;
      await onProgress(counters);
    }
  }
  await Promise.all(Array.from({ length: BUNDLE_PARALLEL }, worker));
  return { counters, stopped, noBundles };
}

/**
 * Download every tile of one layer inside bounds (zoom zFrom..zTo) into IndexedDB for regionId.
 * Tiles already on the device are only referenced (dedup / resume). Returns counters and, if it
 * had to stop early, { status, message }.
 */
async function downloadTileSet({ regionId, layerId, source, bounds, zFrom, zTo, compress, controller, onProgress }) {
  // fast path: whole bundles from the Inner Map server (stored as gzip - needs DecompressionStream)
  const base = canCompress ? bundleBase(source) : null;
  if (base) {
    const r = await downloadBundled({ regionId, layerId, base, bounds, zFrom, zTo, controller, onProgress });
    if (!r.noBundles) return r;
    console.info('[download] the server has no bundle download - fetching tile by tile');
  }
  const counters = { doneCount: 0, missingCount: 0, failedCount: 0, size: 0 };
  let stopped = null;
  const tiles = iterateTiles(bounds, zFrom, zTo);
  const stop = (status, message) => {
    if (!stopped) stopped = { status, message };
    controller.abort();
  };

  async function worker() {
    while (!controller.signal.aborted) {
      const next = tiles.next(); // generators are synchronous, so workers never get the same tile
      if (next.done) return;
      const { z, x, y } = next.value;
      const key = tileKey(layerId, z, x, y);
      try {
        const existing = await addRegionRef(key, regionId);
        if (existing) {
          counters.size += existing.size || 0; // duplicate tile: already on the device
        } else {
          if (!navigator.onLine) {
            stop('interrupted', 'The internet connection was lost. Resume the download when you are back online.');
            return;
          }
          const blob = await fetchTile(source, z, x, y, controller.signal);
          if (blob) {
            const stored = compress ? await compressBlob(blob) : { blob, encoding: null };
            await putTile(key, stored.blob, regionId, stored.encoding);
            counters.size += stored.blob.size;
          } else {
            counters.missingCount += 1;
          }
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        if (isQuotaError(err)) {
          stop('failed', 'Browser storage is full. Delete other downloaded maps and resume this download.');
          return;
        }
        if (!navigator.onLine) {
          stop('interrupted', 'The internet connection was lost. Resume the download when you are back online.');
          return;
        }
        counters.failedCount += 1;
        console.warn(`[download] tile ${z}/${x}/${y} failed:`, err.message);
      }
      counters.doneCount += 1;
      await onProgress(counters);
    }
  }

  await Promise.all(Array.from({ length: DOWNLOAD_LIMITS.concurrency }, worker));
  return { counters, stopped };
}

function finalStatus(controller, stopped, counters, noDataMessage) {
  if (stopped) return { status: stopped.status, error: stopped.message };
  if (controller.paused) return { status: 'paused', error: 'Paused. Resume to continue - tiles already downloaded are kept.' };
  if (controller.signal.aborted) return { status: 'cancelled', error: 'Download cancelled. You can resume it or delete it.' };
  if (counters.failedCount > 0) return { status: 'partial', error: `${counters.failedCount} tile(s) could not be downloaded. Retry to fetch them.` };
  if (counters.doneCount > 0 && counters.missingCount === counters.doneCount) return { status: 'failed', error: noDataMessage };
  return { status: 'completed', error: null };
}

async function run(region, provider, { packsOnly = false } = {}) {
  const controller = new AbortController();
  jobs.set(region.id, controller);
  let current = region;

  try {
    // 1. The map itself (vector or raster tiles of the chosen provider).
    if (!packsOnly) {
      let lastPersist = 0;
      let lastEmit = 0;
      // for the speed shown while downloading (MB/s)
      current = { ...current, startedAt: Date.now(), sizeAtStart: current.size || 0 };
      const { counters, stopped } = await downloadTileSet({
        regionId: region.id,
        layerId: region.layerId,
        source: provider,
        bounds: region.bounds,
        // Older records (before data zooms existed) used the display zooms directly.
        zFrom: region.dataZoomMin ?? region.zoomMin,
        zTo: region.dataZoomMax ?? region.zoomMax,
        compress: provider.kind === 'vector',
        controller,
        onProgress: async (c) => {
          const now = Date.now();
          // redraw at most ~6 times a second (a redraw per tile slowed small downloads down)
          if (now - lastEmit >= 160 || c.doneCount >= current.tileCount) {
            lastEmit = now;
            emit({ ...current, ...c, status: 'downloading' });
          }
          if (now - lastPersist >= PERSIST_EVERY_MS) {
            lastPersist = now;
            await patchRegion(region.id, c);
          }
        },
      });
      const { status, error } = finalStatus(controller, stopped, counters, 'The map server had no data for this area. Choose an area inside the server’s coverage.');
      current = await patchRegion(region.id, { ...counters, status, error });
      if (!current) return; // deleted while downloading
      emit(current);

      if (status === 'completed' || status === 'partial') {
        queueMapCreate(current).catch((e) => console.warn('[download] could not queue sync', e));
        if (provider.kind === 'vector') buildSearchIndex(current.id);
        if (current.wantRouting && current.routing?.status !== 'completed') {
          downloadRoutingData(current.id).catch((e) => console.warn('[download] road data failed:', e.message));
        }
      }
      if (status !== 'completed' && status !== 'partial') return; // paused / cancelled / failed: packs wait
    }

    // 2. Optional data packs (satellite imagery, terrain), one after another.
    for (const [packId, pack] of Object.entries(current.packs || {})) {
      if (pack.status === 'completed' || controller.signal.aborted) continue;
      const def = PACKS[packId];
      if (!def) continue;
      let lastPersist = 0;
      let lastEmit = 0;
      const setPack = (patch) => ({ ...current, packs: { ...current.packs, [packId]: { ...current.packs[packId], ...patch } } });
      emit(setPack({ status: 'downloading', error: null }));
      const { counters, stopped } = await downloadTileSet({
        regionId: region.id,
        layerId: def.source.layerId,
        source: def.source,
        bounds: current.bounds,
        zFrom: pack.zoomMin,
        zTo: pack.zoomMax,
        compress: false, // JPEG / PNG are already compressed
        controller,
        onProgress: async (c) => {
          const now = Date.now();
          if (now - lastEmit >= 160) {
            lastEmit = now;
            emit(setPack({ ...c, status: 'downloading' }));
          }
          if (now - lastPersist >= PERSIST_EVERY_MS) {
            lastPersist = now;
            const fresh = await getRegion(region.id);
            if (fresh) await patchRegion(region.id, { packs: { ...fresh.packs, [packId]: { ...fresh.packs?.[packId], ...c, status: 'downloading' } } });
          }
        },
      });
      const { status, error } = finalStatus(controller, stopped, counters, `${def.label}: the source has no data for this area.`);
      const fresh = await getRegion(region.id);
      if (!fresh) return;
      current = await patchRegion(region.id, { packs: { ...fresh.packs, [packId]: { ...fresh.packs?.[packId], ...counters, status, error } } });
      emit(current);
      window.dispatchEvent(new CustomEvent('innermap:packs-changed'));
    }
  } finally {
    jobs.delete(region.id);
    // one more update so pages see the job has ended (Pause/Cancel buttons go away)
    getRegion(region.id).then((r) => r && emit(r)).catch(() => {});
  }
}

/** Called on start-up: a download that was running when the tab closed is now "interrupted". */
export async function recoverInterruptedDownloads(userId) {
  const regions = await listRegions(userId);
  await Promise.all(
    regions
      .filter(
        (r) =>
          ((r.status === 'downloading' || Object.values(r.packs || {}).some((p) => p.status === 'downloading')) && !jobs.has(r.id)) ||
          (r.routing?.status === 'downloading' && !routingJobs.has(r.id))
      )
      .map((r) =>
        patchRegion(r.id, {
          ...(r.status === 'downloading' && !jobs.has(r.id) ? { status: 'interrupted', error: 'The download was interrupted (the app was closed). Resume it to finish.' } : {}),
          // road data whose download was cut off by closing/reloading the app: offer Retry
          ...(r.routing?.status === 'downloading' && !routingJobs.has(r.id)
            ? { routing: { status: 'failed', error: 'Interrupted (the app was closed or reloaded). Retry to download it.' } }
            : {}),
          packs: Object.fromEntries(
            Object.entries(r.packs || {}).map(([k, p]) => [k, p.status === 'downloading' && !jobs.has(r.id) ? { ...p, status: 'interrupted', error: 'Interrupted (the app was closed). Resume to finish.' } : p])
          ),
        })
      )
  );
}

/** Delete a downloaded area and free the tiles nobody else uses. */
export async function deleteRegion(regionId) {
  const ctrl = jobs.get(regionId);
  if (ctrl) {
    ctrl.abort();
    // Let in-flight workers settle before releasing tiles.
    while (jobs.has(regionId)) await sleep(50);
  }
  const region = await getRegion(regionId);
  deletedIds.add(regionId);
  // stop the on-device search index build first: it writes to the same store this cleans
  cancelSearchIndex(regionId);
  await indexJobs.get(regionId)?.catch(() => null);
  // the record goes first, so the list updates at once and nothing can bring the area back
  await deleteRegionRecord(regionId);
  emit({ id: regionId, deleted: true });
  if (region) await queueMapDelete(region);
  const freed = await releaseRegion(regionId);
  await deleteRoutingData(regionId);
  await releaseSearchIndex(regionId).catch((e) => console.warn('[search] release failed:', e.message));
  return freed;
}

/**
 * Storage cleanup for the search index and road data: drop entries of areas that no longer
 * exist (e.g. written by an index build that was still running while its area was deleted).
 * Returns how many entries were removed.
 */
export async function cleanupOrphanAreaData(validRegionIds) {
  const valid = new Set(validRegionIds);
  const db = await getDB();
  let removed = 0;
  const tx = db.transaction(['places', 'routing'], 'readwrite');
  let cursor = await tx.objectStore('places').openCursor();
  while (cursor) {
    const rec = cursor.value;
    const left = (rec.regions || []).filter((id) => valid.has(id));
    if (!left.length) {
      removed += 1;
      await cursor.delete();
    } else if (left.length !== rec.regions.length) {
      await cursor.update({ ...rec, regions: left });
    }
    cursor = await cursor.continue();
  }
  let rc = await tx.objectStore('routing').openCursor();
  while (rc) {
    if (!valid.has(rc.key)) {
      removed += 1;
      await rc.delete();
    }
    rc = await rc.continue();
  }
  await tx.done;
  if (removed) window.dispatchEvent(new CustomEvent('innermap:search-index-changed'));
  return removed;
}
