// Place search for choosing a city/region to download.
import { isOnline } from '../offline/connectivity';
// Nominatim usage policy: max 1 request per second, no autocomplete, attribution.
// We only search when the user submits the form, and throttle to 1 req/s.
const GEOCODER_URL = import.meta.env.VITE_GEOCODER_URL || 'https://nominatim.openstreetmap.org/search';
let lastRequest = 0;

// Suggestions while typing (Directions From / To): Photon, an OpenStreetMap search made for
// search-as-you-type (Nominatim's policy forbids that). Results near `near` come first.
const SUGGEST_URL = import.meta.env.VITE_SUGGEST_URL || 'https://photon.komoot.io/api/';

/** Places matching `query` as you type: [{ id, name, meta, lat, lng }]. Pass an AbortSignal to cancel. */
export async function suggestPlaces(query, { near = null, signal, limit = 6 } = {}) {
  const q = query.trim();
  if (q.length < 2 || !isOnline()) return [];
  const params = new URLSearchParams({ q, limit: String(limit), lang: 'en' });
  if (near?.lat != null) {
    params.set('lat', near.lat.toFixed(4));
    params.set('lon', near.lng.toFixed(4));
  }
  // give up after 6 s (Photon can be slow or down); the caller's signal still cancels it
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 6000);
  signal?.addEventListener('abort', () => ctl.abort(), { once: true });
  let res;
  try {
    res = await fetch(`${SUGGEST_URL}?${params}`, { signal: ctl.signal, headers: { Accept: 'application/json' } });
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new Error(`Place search failed (HTTP ${res.status}).`);
  const data = await res.json();
  const seen = new Set();
  return (data.features || [])
    .map((f) => {
      const p = f.properties || {};
      const [lng, lat] = f.geometry?.coordinates || [];
      const street = [p.housenumber, p.street].filter(Boolean).join(' ');
      const name = p.name || street || p.city || p.state || p.country;
      // details: the area it is in, without repeating the name
      const meta = [p.name ? street : '', p.district || p.locality, p.city, p.state, p.country]
        .filter((v, i, a) => v && v !== name && a.indexOf(v) === i)
        .join(', ');
      return { id: `${p.osm_type}${p.osm_id}`, name, meta, lat, lng };
    })
    .filter((r) => {
      if (!r.name || !Number.isFinite(r.lat) || !Number.isFinite(r.lng)) return false;
      const key = `${r.name}|${r.meta}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

export async function searchPlaces(query) {
  const q = query.trim();
  if (!q) return [];
  if (!isOnline()) throw new Error('Place search needs an internet connection (or offline mode is on).');

  const wait = 1100 - (Date.now() - lastRequest);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastRequest = Date.now();

  const params = new URLSearchParams({ q, format: 'jsonv2', limit: '6', addressdetails: '0' });
  const res = await fetch(`${GEOCODER_URL}?${params}`, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Place search failed (HTTP ${res.status}).`);
  const results = await res.json();

  return results
    .filter((r) => Array.isArray(r.boundingbox))
    .map((r) => {
      const [south, north, west, east] = r.boundingbox.map(Number);
      return {
        id: r.place_id,
        name: r.display_name,
        type: r.type,
        lat: Number(r.lat),
        lng: Number(r.lon),
        bounds: { south, north, west, east },
      };
    });
}
