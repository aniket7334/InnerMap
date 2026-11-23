// Road graphs for offline directions, one per downloaded area, in IndexedDB.
// (Graphs can be a few MB; they never go to MySQL.)
import { getDB } from './db';
import { encodeGraph, packBytes } from '../../../shared/routing/compact.mjs';

/** Metadata only (no graph), for lists and coverage checks. */
export async function listRoutingData(userId) {
  const db = await getDB();
  const all = await db.getAllFromIndex('routing', 'userId', userId);
  return all.map(({ graph, packed, ...meta }) => meta);
}

export async function getRoutingData(regionId) {
  const db = await getDB();
  return db.get('routing', regionId);
}

export async function saveRoutingData(rec) {
  const db = await getDB();
  await db.put('routing', rec);
  window.dispatchEvent(new CustomEvent('innermap:routing-changed'));
}

/**
 * Road data saved by older versions of the app (a plain JSON object, ~5x bigger) -> the compact
 * format. Runs on start-up; nothing has to be downloaded again. Returns the bytes freed.
 */
export async function compactStoredRoutingData() {
  const db = await getDB();
  const keys = await db.getAllKeys('routing');
  let freed = 0;
  for (const key of keys) {
    const rec = await db.get('routing', key);
    if (!rec?.graph || rec.packed) continue;
    const raw = encodeGraph(rec.graph);
    const packed = new Blob([await packBytes(raw)], { type: 'application/octet-stream' });
    const { graph, ...meta } = rec;
    await db.put('routing', { ...meta, format: 'innermap-routing-2', packed, profiles: graph.profiles, bytes: packed.size, compactedAt: Date.now() });
    // keep the area's own record in step (the size shown in Offline maps)
    const region = await db.get('regions', key).catch(() => null);
    if (region?.routing) await db.put('regions', { ...region, routing: { ...region.routing, bytes: packed.size } });
    freed += Math.max(0, (rec.bytes || 0) - packed.size);
  }
  if (freed) window.dispatchEvent(new CustomEvent('innermap:routing-changed'));
  return freed;
}

export async function deleteRoutingData(regionId) {
  const db = await getDB();
  await db.delete('routing', regionId);
  window.dispatchEvent(new CustomEvent('innermap:routing-changed'));
}
