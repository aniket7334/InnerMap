// Toolbar search.
//  Offline (as you type): places, streets and businesses of your downloaded areas (on-device
//  index), saved places, offline map names, KML/drawn features, and coordinates.
//  Online (as you type): OpenStreetMap places from Photon, a search made for type-ahead
//  (Nominatim's policy forbids autocomplete). A category with no words (e.g. "Hotels") asks
//  Nominatim once, near you.
//  Filters: category chips + "nearby" distance from your GPS position.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/AuthContext';
import { useConnectivity } from '../hooks/ConnectivityContext';
import { useLocation } from '../hooks/LocationContext';
import { useSavedLocations } from '../hooks/useSavedLocations';
import { useRegions } from '../hooks/useRegions';
import { listLayers, getLayerFeatures } from '../services/featureService';
import { featuresBounds } from '../features/kml';
import { parseCoordinates, searchOffline, searchOnline, searchSaved, suggestOnline, SEARCH_CATEGORIES } from '../search/placeSearch';
import { categoryLabel } from '../search/categories';
import { formatDistance } from '../maps/geo';
import Icon from './Icon';
import MicButton from './MicButton';
import { voiceSupported } from '../voice/voiceInput';

const RADII = [
  { value: 0, label: 'Any distance' },
  { value: 1000, label: 'Within 1 km' },
  { value: 5000, label: 'Within 5 km' },
  { value: 20000, label: 'Within 20 km' },
];


// a small icon on each filter chip
const CHIP_ICON = {
  all: 'search', places: 'pin', streets: 'route2', restaurants: 'food', hotels: 'bed', hospitals: 'medical',
  fuel: 'fuel', shopping: 'bag', grocery: 'cart', atm: 'atm', banks: 'atm', transport: 'train', schools: 'school',
  colleges: 'school', government: 'landmark', parks: 'tree', other: 'dots',
};
// Quick category chips under the map search (same categories as the filter chips).
const QUICK = [
  { id: 'restaurants', label: 'Restaurants', icon: 'food' },
  { id: 'hotels', label: 'Hotels', icon: 'bed' },
  { id: 'hospitals', label: 'Hospitals', icon: 'medical' },
  { id: 'fuel', label: 'Petrol', icon: 'fuel' },
  { id: 'shopping', label: 'Shopping', icon: 'bag' },
];

const SOURCE_BADGE = { offline: 'Offline', saved: 'Saved', online: 'Online', area: 'Offline map', layer: 'Layer', coords: 'Coordinates' };

export default function SearchBox({ onNavigate, onSelect, variant = 'bar', searchButton = false, placeholder, autoPick = false }) {
  const { user } = useAuth();
  const uid = user?.id; // signed-out visitors (Earth start page) get online search only
  const { status } = useConnectivity();
  const { position } = useLocation();
  const { locations, add } = useSavedLocations(uid);
  const { regions } = useRegions(uid);
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [category, setCategory] = useState('all');
  const [radius, setRadius] = useState(0);
  const [features, setFeatures] = useState([]);
  const [offline, setOffline] = useState({ results: [], indexSize: 0, loading: false });
  const [online, setOnline] = useState({ key: '', results: [], loading: false, error: null });
  const [savedIds, setSavedIds] = useState(() => new Set());
  const boxRef = useRef(null);
  const inputRef = useRef(null);

  const origin = position ? { lat: position.lat, lng: position.lng } : null;
  const originIsLive = position && !position.restored;
  const searchKey = `${query.trim()}|${category}|${radius}`;
  const active2 = query.trim().length >= 2 || category !== 'all';

  // Areas with an offline search index.
  const indexedIds = useMemo(() => regions.filter((r) => r.search?.status === 'completed').map((r) => r.id), [regions]);
  const indexing = regions.some((r) => r.search?.status === 'building');
  const hasVectorAreas = regions.some((r) => r.status === 'completed' || r.status === 'partial');

  // Layer feature names (KML / drawings) - indexed once, refreshed when layers change.
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const out = [];
      if (!uid) {
        if (alive) setFeatures([]);
        return;
      }
      for (const layer of await listLayers(uid)) {
        for (const f of await getLayerFeatures(layer.localId)) {
          if (f.name) out.push({ name: f.name, layer: layer.name, geometry: f.geometry });
        }
      }
      if (alive) setFeatures(out);
    };
    load();
    window.addEventListener('innermap:features-changed', load);
    return () => {
      alive = false;
      window.removeEventListener('innermap:features-changed', load);
    };
  }, [uid]);

  useEffect(() => {
    // any tap or click outside closes the suggestions; capture phase, because the 2D map and the
    // Earth stop touch events before they reach the page (so a plain mousedown never came on phones)
    const close = (e) => {
      if (!boxRef.current || boxRef.current.contains(e.target)) return;
      setOpen(false);
      if (boxRef.current.contains(document.activeElement)) document.activeElement.blur();
    };
    document.addEventListener('pointerdown', close, true);
    return () => document.removeEventListener('pointerdown', close, true);
  }, []);

  // "/" focuses the search (when not typing somewhere else).
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
      e.preventDefault();
      inputRef.current?.focus();
      setOpen(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const pickQuick = (id) => {
    if (id) setCategory(id);
    setActive(-1);
    setOpen(true);
    inputRef.current?.focus();
  };

  // Offline index search while typing (debounced).
  useEffect(() => {
    if (!active2 || !indexedIds.length) {
      setOffline({ results: [], indexSize: 0, loading: false });
      return undefined;
    }
    let alive = true;
    setOffline((o) => ({ ...o, loading: true }));
    const t = setTimeout(async () => {
      try {
        const r = await searchOffline({ query, category, regionIds: indexedIds, origin, radiusM: radius || null, limit: 25 });
        if (alive) setOffline({ ...r, loading: false });
      } catch (err) {
        console.warn('[search]', err);
        if (alive) setOffline({ results: [], indexSize: 0, loading: false });
      }
    }, 150);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // origin changes every GPS fix; distances refresh on the next keystroke/filter change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchKey, indexedIds.join(',')]);

  const q = query.trim();
  const coords = useMemo(() => parseCoordinates(q), [q]);

  const rows = useMemo(() => {
    const out = [];
    if (coords) {
      out.push({ id: 'coords', source: 'coords', name: `${coords.lat.toFixed(6)}, ${coords.lng.toFixed(6)}`, type: 'Go to coordinates', lat: coords.lat, lng: coords.lng, zoom: 16 });
    }
    if (category === 'all' || category === 'saved') {
      const saved = searchSaved(locations, q, origin).filter((r) => !radius || (r.distance != null && r.distance <= radius));
      out.push(...saved.slice(0, 5));
    }
    if (category === 'all' && q.length >= 2 && !radius) {
      const ql = q.toLowerCase();
      regions
        .filter((r) => (r.name || '').toLowerCase().includes(ql))
        .slice(0, 3)
        .forEach((r) => out.push({ id: `area-${r.id}`, source: 'area', name: r.name, type: 'Downloaded area', bounds: r.bounds }));
      features
        .filter((f) => f.name.toLowerCase().includes(ql))
        .slice(0, 3)
        .forEach((f, i) =>
          out.push(
            f.geometry.type === 'Point'
              ? { id: `layer-${i}-${f.name}`, source: 'layer', name: f.name, type: f.layer, lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0], zoom: 17 }
              : { id: `layer-${i}-${f.name}`, source: 'layer', name: f.name, type: f.layer, bounds: featuresBounds([f]) }
          )
        );
    }
    out.push(...offline.results);
    // online suggestions: the latest stay while the next ones load, so the list doesn't flicker
    if (status !== 'offline' && (online.key === searchKey || online.loading) && (q.length >= 2 || category !== 'all')) out.push(...online.results);
    // a place named exactly what was said or typed comes first ("Nashik" before "Madhu Nashikkar Rd")
    const exact = q.toLowerCase();
    if (exact.length >= 2) {
      const isExact = (r) => (r.name || '').trim().toLowerCase() === exact;
      return [...out.filter(isExact), ...out.filter((r) => !isExact(r))];
    }
    return out;
  }, [coords, category, locations, q, origin, radius, regions, features, offline.results, online, searchKey, status]);

  const go = (row) => {
    setOpen(false);
    setQuery(row.name);
    if (onSelect) {
      onSelect(row);
      return;
    }
    const focus = row.bounds
      ? { type: 'bounds', bounds: row.bounds, label: row.name, point: row.lat != null ? { lat: row.lat, lng: row.lng } : null }
      : { type: 'point', lat: row.lat, lng: row.lng, label: row.name, zoom: row.zoom };
    // type and address go along for the place card on the map
    navigate('/map', { state: { focus: { ...focus, info: { type: row.type, address: row.address }, at: Date.now() } } });
    onNavigate?.();
  };

  // Online search: suggestions as you type (Photon); a category with no words asks Nominatim once.
  // A newer search cancels the older one.
  const onlineCtl = useRef(null);
  const explicitFor = useRef(null); // a voice / Enter search in progress: typing checks leave it alone
  // explicit: Enter, the search button or voice (one search, not type-ahead) - if the type-ahead
  // service fails then, the regular OpenStreetMap search is used instead
  const runOnline = async (pickFirst = false, text = q, explicit = pickFirst) => {
    const q = text.trim();
    if (status === 'offline' || (q.length < 2 && category === 'all')) {
      // offline: Enter / the search button takes the best match from the downloaded data
      if (pickFirst && rows[0]) go(rows[0]);
      return;
    }
    onlineCtl.current?.abort();
    const ctl = new AbortController();
    onlineCtl.current = ctl;
    const key = `${q}|${category}|${radius}`;
    explicitFor.current = explicit ? key : null;
    setOnline((o) => ({ ...o, loading: true, error: null }));
    try {
      let results;
      if (!q) results = await searchOnline({ query: q, category, origin });
      else {
        try {
          results = await suggestOnline({ query: q, category, origin, signal: ctl.signal });
        } catch (err) {
          if (ctl.signal.aborted) throw err;
          if (!explicit) throw new Error('Suggestions aren\u2019t available right now - press Enter to search.');
          results = await searchOnline({ query: q, category, origin });
        }
      }
      if (ctl.signal.aborted) return;
      const filtered = results.filter((r) => !radius || (r.distance != null && r.distance <= radius));
      setOnline({ key, results: filtered, loading: false, error: filtered.length ? null : `No places found${q ? ` for “${q}”` : ''}.` });
      // Enter / the search button: go straight to the best match (a city name finds the city)
      if (pickFirst && filtered[0]) go(filtered[0]);
    } catch (err) {
      if (ctl.signal.aborted) return;
      setOnline({ key, results: [], loading: false, error: err.message });
    }
  };
  useEffect(() => {
    if (!open || status === 'offline' || (q.length < 2 && category === 'all') || coords) return undefined;
    if (explicitFor.current === searchKey) return undefined;
    const t = setTimeout(() => runOnline(false), q ? 300 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchKey, open, status]);
  useEffect(() => () => onlineCtl.current?.abort(), []);

  const save = async (row, e) => {
    e.stopPropagation();
    await add({ name: row.name.slice(0, 100), latitude: row.lat, longitude: row.lng });
    setSavedIds((s) => new Set(s).add(row.id));
  };

  // Enter / the search button: the highlighted row, else (autoPick) the best online match - the one
  // already shown when its suggestions are in, otherwise searched now
  const submit = () => {
    if (active >= 0 && rows[active]) return go(rows[active]);
    if (autoPick && online.key === searchKey && !online.loading && online.results[0]) return go(online.results[0]);
    return runOnline(autoPick);
  };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(rows.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(-1, a - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    } else if (e.key === 'Escape') {
      if (query) setQuery('');
      else {
        setOpen(false);
        e.currentTarget.blur();
      }
    }
  };

  const clear = () => {
    setQuery('');
    setActive(-1);
    setOnline({ key: '', results: [], loading: false, error: null });
    inputRef.current?.focus();
  };

  const showPanel = open && (active2 || q.length > 0);
  const onlineHere = online.key === searchKey;
  const onlineSearching = status !== 'offline' && (q.length >= 2 || category !== 'all') && !coords;
  let emptyText = null;
  if (onlineSearching) {
    // online: only a short note when nothing matched (suggestions appear as you type)
    if (!rows.length && onlineHere && !online.loading && online.error) emptyText = online.error;
  } else if (active2 && !rows.length && !offline.loading) {
    if (!hasVectorAreas) emptyText = 'No downloaded areas yet: offline search covers the areas you download.';
    else if (!indexedIds.length) emptyText = indexing ? 'Preparing offline search for your downloaded areas…' : 'Your downloaded areas have no search data yet.';
    else if (radius && !origin) emptyText = 'Nearby search needs your location. Turn on GPS, or choose “Any distance”.';
    else emptyText = `No match in your downloaded areas${category !== 'all' ? ` for ${categoryLabel(category)}` : ''}. Places outside the downloaded data are not available offline.`;
  }

  return (
    <div className={`search search-${variant} ${showPanel ? 'is-open' : ''}`} ref={boxRef} role="search">
      <Icon name="search" size={18} className="search-icon" />
      <input
        ref={inputRef}
        type="text"
        inputMode="search"
        value={query}
        placeholder={placeholder || (variant === 'earth' ? 'Search InnerMap Earth' : variant === 'map' ? 'Search places, streets or coordinates' : 'Search places, streets, businesses or coordinates')}
        aria-label="Search places"
        role="combobox"
        aria-expanded={showPanel}
        aria-controls="search-results"
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `search-opt-${active}` : undefined}
        autoComplete="off"
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {query ? (
        <button type="button" className="search-clear" onClick={clear} aria-label="Clear search" title="Clear search">
          <Icon name="close" size={16} />
        </button>
      ) : voiceSupported() ? (
        // say a place: the words go into the search, and the results show as if typed
        <MicButton
          className="search-mic"
          onResult={(said) => {
            setQuery(said);
            setOpen(true);
            setActive(-1);
            // a spoken place is a whole search: run it now (with the fallback if suggestions fail)
            runOnline(false, said, true);
          }}
        />
      ) : (
        <kbd className="search-kbd" aria-hidden="true" title="Press / to search">
          /
        </kbd>
      )}
      {searchButton && (
        <button
          type="button"
          className="search-go"
          onClick={() => {
            // search button: any city, town, address or place worldwide (online), or the
            // downloaded maps when offline - the same as pressing Enter
            if (!q) {
              inputRef.current?.focus();
              setOpen(true);
              return;
            }
            setOpen(true);
            submit();
          }}
          aria-label="Search"
          title="Search for any city, town or place"
        >
          <Icon name="search" size={18} />
        </button>
      )}
      {variant === 'map' && !open && (
        <div className="search-quick" role="group" aria-label="Find nearby">
          {QUICK.map((c) => (
            <button type="button" key={c.id} className={`quick-chip ${category === c.id ? 'active' : ''}`} onClick={() => pickQuick(c.id)}>
              <Icon name={c.icon} size={15} />
              {c.label}
            </button>
          ))}
          <button type="button" className="quick-chip" onClick={() => pickQuick(null)} aria-label="More categories">
            <Icon name="dots" size={15} />
            More
          </button>
        </div>
      )}
      {open && (
        <div className="search-panel" id="search-results">
          <div className="search-filters" role="group" aria-label="Filter by category">
            {SEARCH_CATEGORIES.map((c) => (
              <button
                type="button"
                key={c.id}
                className={`search-chip ${category === c.id ? 'active' : ''}`}
                aria-pressed={category === c.id}
                title={c.hint}
                onClick={() => {
                  setCategory(c.id);
                  setActive(-1);
                  inputRef.current?.focus();
                }}
              >
                {CHIP_ICON[c.id] && <Icon name={CHIP_ICON[c.id]} size={15} />}
                <span>{c.label}</span>
              </button>
            ))}
          </div>
          <div className="search-options">
            <Icon name="crosshair" size={15} className="search-options-icon" />
            <select value={radius} onChange={(e) => setRadius(Number(e.target.value))} aria-label="Distance">
              {RADII.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
            <span className="search-origin">
              {origin ? (originIsLive ? 'Distances from your location' : 'Distances from your last known location') : 'Turn on GPS to see distances'}
            </span>
          </div>

          {showPanel && (
            <div className="search-list" role="listbox" aria-label="Search results">
              {rows.map((r, i) => (
                <div
                  key={r.id}
                  id={`search-opt-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className={`search-row ${i === active ? 'active' : ''}`}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => go(r)}
                >
                  <div className="search-row-text">
                    <span className="search-row-label">{r.name}</span>
                    <span className="search-row-meta">
                      {[r.type, r.address].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                  <div className="search-row-side">
                    {r.distance != null && <span className="search-row-dist">{formatDistance(r.distance)}</span>}
                    <span className={`search-badge badge-${r.source}`}>{SOURCE_BADGE[r.source]}</span>
                  </div>
                  {uid && r.lat != null && r.source !== 'saved' && (
                    <button
                      type="button"
                      className="search-save"
                      onClick={(e) => save(r, e)}
                      disabled={savedIds.has(r.id)}
                      aria-label={savedIds.has(r.id) ? `${r.name} saved` : `Save ${r.name}`}
                      title={savedIds.has(r.id) ? 'Saved' : 'Save this place'}
                    >
                      <Icon name={savedIds.has(r.id) ? 'check' : 'pin'} size={15} />
                    </button>
                  )}
                </div>
              ))}
              {offline.loading && !rows.length && <div className="search-empty">Searching your downloaded areas…</div>}
              {emptyText && <div className="search-empty">{emptyText}</div>}
              {indexing && rows.length > 0 && <div className="search-note">Still preparing offline search for some areas…</div>}
            </div>
          )}

          {showPanel && status === 'offline' && (
            <div className="search-row search-online" aria-disabled="true">
              <Icon name="globe" size={16} />
              <span>Online search needs a connection - showing results stored on this device</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
