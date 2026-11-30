// IndexedDB schema for everything Inner Map keeps on the device.
//
//  tiles      key = "<layerId>/<z>/<x>/<y>"  { key, blob, size, regions: [regionId...], storedAt }
//             index "regions" (multiEntry) -> find every tile a region uses.
//             A tile shared by overlapping regions is stored ONCE and reference-counted.
//  regions    key = id (uuid)   downloaded-area metadata and download progress
//  locations  key = localId     saved places cached for offline use
//  outbox     auto-increment    API calls made while offline, replayed when back online
import { openDB } from 'idb';

const DB_NAME = 'inner-map';
// v2 (Stage B): adds `layers` and `features` for KML/KMZ/GeoJSON imports and drawings.
//  layers     key = localId   { localId, serverId, userId, name, source, fileName, visible, bounds, ... }
//  features   key = localId   { localId, serverId, userId, layerLocalId, order, name, description,
//                               geometry (GeoJSON), style, pending }
// v3 (routing): adds `routing` - the road graph of a downloaded area for offline directions.
//  routing    key = regionId  { regionId, userId, bounds, graph, bytes, edges, storedAt }
// v4 (offline search): adds `places` - named places, streets and points of interest extracted
// from the downloaded vector tiles, for offline search. Shared and reference-counted like tiles.
//  places     key = "<layerId>|<layer>|<kind>|<name>|<lat>|<lng>"
//             { key, name, nameLower, layer, kind, category, lat, lng, minZoom, population, regions: [regionId...] }
// v5 (travel history, kept on this device only):
//  travel        key = id   trips, visits and notes of saved places, see offline/travelStore.js
//  travelPhotos  key = id   { id, userId, itemId, thumb (Blob), photo (Blob), bytes, createdAt }
const DB_VERSION = 5;

let dbPromise;

/** Still usable? A connection that is closed or closing throws on transaction(). */
function isOpen(db) {
  try {
    const store = db.objectStoreNames[0];
    if (store) db.transaction(store, 'readonly');
    return true;
  } catch (err) {
    if (err?.name === 'InvalidStateError') return false;
    throw err;
  }
}

/**
 * The database connection, opened once and reused. The browser can close it by itself (for
 * example when the device runs out of storage, or the browser clears data); after that every
 * use failed with "The database connection is closing" until a reload. Now a closed
 * connection is noticed here and a new one is opened.
 */
export async function getDB() {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const p = openOnce();
    const db = await p;
    if (isOpen(db)) return db;
    if (dbPromise === p) dbPromise = null; // closed: open a new connection (unless already done)
  }
  return openOnce();
}

function openOnce() {
  if (!dbPromise) {
    const opening = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('tiles')) {
          const tiles = db.createObjectStore('tiles', { keyPath: 'key' });
          tiles.createIndex('regions', 'regions', { multiEntry: true });
        }
        if (!db.objectStoreNames.contains('regions')) {
          const regions = db.createObjectStore('regions', { keyPath: 'id' });
          regions.createIndex('userId', 'userId');
        }
        if (!db.objectStoreNames.contains('locations')) {
          const locations = db.createObjectStore('locations', { keyPath: 'localId' });
          locations.createIndex('userId', 'userId');
        }
        if (!db.objectStoreNames.contains('outbox')) {
          const outbox = db.createObjectStore('outbox', { keyPath: 'id', autoIncrement: true });
          outbox.createIndex('userId', 'userId');
        }
        if (!db.objectStoreNames.contains('layers')) {
          const layers = db.createObjectStore('layers', { keyPath: 'localId' });
          layers.createIndex('userId', 'userId');
        }
        if (!db.objectStoreNames.contains('features')) {
          const features = db.createObjectStore('features', { keyPath: 'localId' });
          features.createIndex('layerLocalId', 'layerLocalId');
          features.createIndex('userId', 'userId');
        }
        if (!db.objectStoreNames.contains('places')) {
          const places = db.createObjectStore('places', { keyPath: 'key' });
          places.createIndex('regions', 'regions', { multiEntry: true });
        }
        if (!db.objectStoreNames.contains('travel')) {
          const travel = db.createObjectStore('travel', { keyPath: 'id' });
          travel.createIndex('userId', 'userId');
        }
        if (!db.objectStoreNames.contains('travelPhotos')) {
          const photos = db.createObjectStore('travelPhotos', { keyPath: 'id' });
          photos.createIndex('itemId', 'itemId');
          photos.createIndex('userId', 'userId');
        }
        if (!db.objectStoreNames.contains('routing')) {
          const routing = db.createObjectStore('routing', { keyPath: 'regionId' });
          routing.createIndex('userId', 'userId');
        }
      },
      blocked() {
        console.warn('[db] Close other Inner Map tabs to finish upgrading local storage.');
      },
      blocking() {
        // A newer version of the app opened in another tab: let it upgrade, then reload this one.
        dbPromise?.then((db) => db.close());
        dbPromise = null;
        if (typeof window !== 'undefined') window.location.reload(); // not in a Web Worker
      },
      terminated() {
        // the browser closed the connection (storage full, data cleared...): open a new one next time
        console.warn('[db] The browser closed the local database connection - reopening it.');
        if (dbPromise === opening) dbPromise = null;
      },
    });
    dbPromise = opening;
    // a failed open (e.g. no space) must not stick: try again on the next use
    opening.catch(() => {
      if (dbPromise === opening) dbPromise = null;
    });
  }
  return dbPromise;
}

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}
