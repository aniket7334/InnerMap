// Travel history, kept on this device only (IndexedDB "travel" + "travelPhotos").
//
// Records are small on purpose:
//   trip   { id, userId, type: 'trip', mode, start, end, from, to, path, km, maxKmh, note, open }
//          path = the route as an encoded polyline (5 decimals, ~1 m): about 4-6 bytes per point,
//          points kept every ~15 m - about 1-2 KB for 10 km (raw GPS would be ~150 KB per hour).
//   visit  { id, userId, type: 'visit', start, end, lat, lng, name, area, note }  (~100 bytes)
//   saved  { id: 'saved:<localId>', userId, type: 'saved', ref, note }  notes for a saved place -
//          the saved place itself stays in Saved places (no second copy).
// Photos are resized on the device ("light" ~150 KB, "standard" ~350 KB) with a ~15 KB thumbnail.
import { getDB } from './db';

const SETTINGS_KEY = 'innermap.travel.settings';
export const DEFAULT_SETTINGS = { record: false, photoSize: 'light', keepDays: 365 };
export const PHOTO_SIZES = {
  light: { max: 1280, quality: 0.72, label: 'Light - about 150 KB each' },
  standard: { max: 1920, quality: 0.8, label: 'Standard - about 350 KB each' },
};

export function readSettings(userId) {
  try {
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(localStorage.getItem(`${SETTINGS_KEY}.${userId}`)) || {}) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}
export function writeSettings(userId, s) {
  try {
    localStorage.setItem(`${SETTINGS_KEY}.${userId}`, JSON.stringify(s));
  } catch {
    /* private window */
  }
  window.dispatchEvent(new CustomEvent('innermap:travel-settings'));
}

const changed = () => window.dispatchEvent(new CustomEvent('innermap:travel-changed'));

// ------------------------------------------------------------------ encoded polyline (precision 5)
export function encodePath(points) {
  let out = '';
  let pLat = 0;
  let pLng = 0;
  const enc = (v) => {
    let n = v < 0 ? ~(v << 1) : v << 1;
    let s = '';
    while (n >= 0x20) {
      s += String.fromCharCode((0x20 | (n & 0x1f)) + 63);
      n >>= 5;
    }
    return s + String.fromCharCode(n + 63);
  };
  for (const [lat, lng] of points) {
    const a = Math.round(lat * 1e5);
    const b = Math.round(lng * 1e5);
    out += enc(a - pLat) + enc(b - pLng);
    pLat = a;
    pLng = b;
  }
  return out;
}

export function decodePath(str) {
  const pts = [];
  let i = 0;
  let lat = 0;
  let lng = 0;
  const dec = () => {
    let shift = 0;
    let result = 0;
    let b;
    do {
      b = str.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < (str || '').length) {
    lat += dec();
    lng += dec();
    pts.push([lat / 1e5, lng / 1e5]);
  }
  return pts;
}

// ------------------------------------------------------------------ records
export async function listTravel(userId) {
  const db = await getDB();
  const all = await db.getAllFromIndex('travel', 'userId', userId);
  return all.sort((a, b) => (b.start || 0) - (a.start || 0));
}

export async function putTravel(rec) {
  const db = await getDB();
  await db.put('travel', rec);
  changed();
  return rec;
}

export async function getTravel(id) {
  const db = await getDB();
  return db.get('travel', id);
}

/** Note for any item (trip, visit, or a saved place - stored as a small 'saved:<localId>' record). */
export async function saveNote(userId, item, note) {
  const db = await getDB();
  const id = item.type === 'saved' ? `saved:${item.ref}` : item.id;
  const rec = (await db.get('travel', id)) || (item.type === 'saved' ? { id, userId, type: 'saved', ref: item.ref, start: item.start } : null);
  if (!rec) return null;
  rec.note = note.trim().slice(0, 2000);
  await db.put('travel', rec);
  changed();
  return rec;
}

export async function deleteTravel(id) {
  const db = await getDB();
  const photos = await db.getAllKeysFromIndex('travelPhotos', 'itemId', id);
  const tx = db.transaction(['travel', 'travelPhotos'], 'readwrite');
  await Promise.all([tx.objectStore('travel').delete(id), ...photos.map((k) => tx.objectStore('travelPhotos').delete(k)), tx.done]);
  changed();
}

/** Everything of this user (Privacy -> Delete all travel history). */
export async function deleteAllTravel(userId) {
  const db = await getDB();
  const ids = await db.getAllKeysFromIndex('travel', 'userId', userId);
  const photos = await db.getAllKeysFromIndex('travelPhotos', 'userId', userId);
  const tx = db.transaction(['travel', 'travelPhotos'], 'readwrite');
  await Promise.all([...ids.map((k) => tx.objectStore('travel').delete(k)), ...photos.map((k) => tx.objectStore('travelPhotos').delete(k)), tx.done]);
  changed();
}

/** Remove trips and visits older than `keepDays` (0 = keep everything). Returns how many. */
export async function deleteOlderThan(userId, keepDays) {
  if (!keepDays) return 0;
  const cutoff = Date.now() - keepDays * 86400000;
  const old = (await listTravel(userId)).filter((r) => r.type !== 'saved' && !r.open && (r.end || r.start) < cutoff);
  for (const r of old) await deleteTravel(r.id);
  return old.length;
}

// ------------------------------------------------------------------ photos
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This file is not a photo the app can read.'));
    };
    img.src = url;
  });
}

function resize(img, max, quality) {
  const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  return new Promise((resolve) => c.toBlob((b) => resolve(b), 'image/jpeg', quality));
}

/** Store a photo for an item (resized on the device). itemId: trip/visit id or 'saved:<localId>'. */
export async function addPhoto(userId, itemId, file, size = 'light') {
  const { img, url } = await loadImage(file);
  try {
    const opt = PHOTO_SIZES[size] || PHOTO_SIZES.light;
    const photo = await resize(img, opt.max, opt.quality);
    const thumb = await resize(img, 240, 0.7);
    const rec = { id: crypto.randomUUID(), userId, itemId, photo, thumb, bytes: photo.size + thumb.size, createdAt: Date.now() };
    const db = await getDB();
    await db.put('travelPhotos', rec);
    changed();
    return rec;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function listPhotos(userId) {
  const db = await getDB();
  return db.getAllFromIndex('travelPhotos', 'userId', userId);
}

export async function deletePhoto(id) {
  const db = await getDB();
  await db.delete('travelPhotos', id);
  changed();
}

/** Bytes used, per kind (for the storage bar). */
export function storageOf(records, photos) {
  const size = (r) => new Blob([JSON.stringify(r)]).size;
  const out = { places: 0, routes: 0, notes: 0, photos: 0 };
  for (const r of records) {
    const noteBytes = r.note ? new Blob([r.note]).size : 0;
    out.notes += noteBytes;
    if (r.type === 'visit') out.places += size(r) - noteBytes;
    else if (r.type === 'trip') out.routes += size(r) - noteBytes;
  }
  for (const p of photos) out.photos += p.bytes || 0;
  out.total = out.places + out.routes + out.notes + out.photos;
  return out;
}
