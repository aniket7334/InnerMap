// Opening the downloaded map when there is no internet.
//
// When the app starts without internet (or with a connection that does not reach the internet)
// and the user has downloaded maps, it opens the 2D offline map on the right area instead of the
// 3D Earth:
//   1. the downloaded area where the user is now (GPS),
//   2. otherwise the area used last, otherwise the newest download,
//   3. GPS outside every area: the nearest one, and the app says how far away it is.
import { distanceMeters } from '../maps/geo';
import { SATELLITE_SOURCE } from '../maps/providers';

const LAST_AREA_KEY = 'innermap.last-offline-area';
const STARTED_KEY = 'innermap.offline-start-checked';
const USABLE = new Set(['completed', 'partial']);

/** Downloaded maps that can be shown (finished, or partly downloaded). */
export const usableMaps = (regions) => regions.filter((r) => USABLE.has(r.status) && r.bounds);

export function rememberArea(id) {
  try {
    localStorage.setItem(LAST_AREA_KEY, id);
  } catch {
    /* private window */
  }
}

function lastAreaId() {
  try {
    return localStorage.getItem(LAST_AREA_KEY);
  } catch {
    return null;
  }
}

const inside = (b, p) => p.lat >= b.south && p.lat <= b.north && p.lng >= b.west && p.lng <= b.east;
const areaOf = (b) => (b.north - b.south) * (b.east - b.west);

/** Distance in metres from a point to the nearest edge of an area (0 inside). */
export function distanceToArea(b, p) {
  const lat = Math.min(b.north, Math.max(b.south, p.lat));
  const lng = Math.min(b.east, Math.max(b.west, p.lng));
  return distanceMeters(p.lat, p.lng, lat, lng);
}

/**
 * The area to show: { region, inside: true | false | null, meters } or null without maps.
 * `position` is the GPS fix (live or last known), or null.
 */
export function pickOfflineArea(maps, position) {
  if (!maps.length) return null;
  if (position) {
    const hits = maps.filter((r) => inside(r.bounds, position));
    if (hits.length) {
      // several overlapping areas: the one used last, else the most detailed (smallest)
      const last = hits.find((r) => r.id === lastAreaId());
      return { region: last || [...hits].sort((a, b) => areaOf(a.bounds) - areaOf(b.bounds))[0], inside: true, meters: 0 };
    }
    const near = maps.map((r) => ({ r, d: distanceToArea(r.bounds, position) })).sort((a, b) => a.d - b.d)[0];
    return { region: near.r, inside: false, meters: near.d };
  }
  const last = maps.find((r) => r.id === lastAreaId());
  const newest = [...maps].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
  return { region: last || newest, inside: null, meters: null };
}

/**
 * Does the internet work? Used when the phone has a connection but the Inner Map server does
 * not answer (Wi-Fi without internet, or the server is still waking up). Loads the smallest
 * satellite tile - an image the Earth view loads anyway.
 */
export async function internetWorks(timeoutMs = 4000) {
  const url = SATELLITE_SOURCE.url.replace('{z}', '0').replace('{x}', '0').replace('{y}', '0').replace('{s}', 'a');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    await fetch(url, { mode: 'no-cors', cache: 'no-store', signal: ctrl.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(t);
  }
}

/** The start-up check runs once per app start (going back to the Earth later stays there). */
export function startChecked() {
  try {
    return sessionStorage.getItem(STARTED_KEY) === '1';
  } catch {
    return false;
  }
}
export function markStartChecked() {
  try {
    sessionStorage.setItem(STARTED_KEY, '1');
  } catch {
    /* private window */
  }
}
