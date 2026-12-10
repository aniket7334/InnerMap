// Account -> Travel history: places visited, routes travelled, saved places, notes and photos,
// searchable - all on this device (offline/travelStore.js). Saved places are shown from Saved
// places itself (one copy); only a note or photos for them are stored here.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSavedLocations } from '../hooks/useSavedLocations';
import { useLocation } from '../hooks/LocationContext';
import {
  PHOTO_SIZES,
  addPhoto,
  decodePath,
  deleteAllTravel,
  deletePhoto,
  deleteTravel,
  listPhotos,
  listTravel,
  readSettings,
  saveNote,
  storageOf,
  writeSettings,
} from '../offline/travelStore';
import { buildKml, downloadBlob, kmlBlob, safeFileName } from '../features/kml';
import { distanceMeters } from '../maps/geo';
import { formatBytes } from '../offline/storage';
import { confirmDialog } from './ConfirmDialog';
import Icon from './Icon';
import MapView from '../maps/MapView';
import '../styles/travel.css';

const MODE = {
  road: { icon: '🚗', label: 'By road' },
  bike: { icon: '🚲', label: 'Cycle / slow road' },
  foot: { icon: '🚶', label: 'On foot' },
  flight: { icon: '✈️', label: 'Flight' },
};
const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'places', label: '📍 Places' },
  { id: 'routes', label: '🛣 Routes' },
  { id: 'saved', label: '⭐ Saved' },
  { id: 'notes', label: '📝 Notes' },
  { id: 'photos', label: '📷 Photos' },
];

const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const duration = (ms) => {
  const m = Math.max(1, Math.round(ms / 60000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};
function dayLabel(ms) {
  const d = new Date(ms);
  const today = new Date();
  const y = new Date(Date.now() - 86400000);
  const same = (a, b) => a.toDateString() === b.toDateString();
  const fmt = d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
  if (same(d, today)) return `Today · ${fmt}`;
  if (same(d, y)) return `Yesterday · ${fmt}`;
  return fmt;
}

function title(item) {
  if (item.type === 'trip') return `${item.from?.name || 'Start'} → ${item.to?.name || 'on the way'}`;
  return item.name || 'Place';
}
function subtitle(item) {
  if (item.type === 'trip') {
    const m = MODE[item.mode] || MODE.road;
    return `${time(item.start)} – ${time(item.end)} · ${item.km >= 1 ? `${item.km.toFixed(1)} km` : `${Math.round(item.km * 1000)} m`} · ${duration(item.end - item.start)} · ${m.label}${item.open ? ' · recording' : ''}`;
  }
  if (item.type === 'visit') return `${time(item.start)} – ${time(item.end)} · stayed ${duration(item.end - item.start)}${item.area ? ` · ${item.area}` : ''}`;
  return `Saved place · ${new Date(item.start).toLocaleDateString()}`;
}
const iconOf = (item) => (item.type === 'trip' ? (MODE[item.mode] || MODE.road).icon : item.type === 'visit' ? '📍' : '⭐');
const iconTone = (item) => (item.type === 'trip' ? (item.mode === 'flight' ? 'fly' : 'trip') : item.type === 'visit' ? 'visit' : 'star');

/** A route drawn as SVG (no map tiles needed - works offline and costs nothing to store). */
export function RouteSvg({ points, width = 84, height = 64, big = false }) {
  const pid = useId().replace(/:/g, '');
  if (!points?.length) return null;
  const lat0 = points.reduce((s, p) => s + p[0], 0) / points.length;
  const k = Math.cos((lat0 * Math.PI) / 180);
  const xs = points.map((p) => p[1] * k);
  const ys = points.map((p) => -p[0]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const pad = big ? 22 : 7;
  const s = Math.min((width - 2 * pad) / Math.max(maxX - minX, 1e-6), (height - 2 * pad) / Math.max(maxY - minY, 1e-6));
  const ox = (width - (maxX - minX) * s) / 2;
  const oy = (height - (maxY - minY) * s) / 2;
  const pts = points.map((_, i) => [ox + (xs[i] - minX) * s, oy + (ys[i] - minY) * s]);
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const [sx, sy] = pts[0];
  const [ex, ey] = pts[pts.length - 1];
  const r = big ? 7 : 3.5;
  return (
    <svg className={big ? 'th-route-big' : 'th-mini'} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <defs>
        <pattern id={`g${pid}`} width="16" height="16" patternUnits="userSpaceOnUse" patternTransform="rotate(18)">
          <path d="M0 8H16M8 0V16" className="th-map-grid" />
        </pattern>
      </defs>
      <rect width={width} height={height} className="th-map-bg" />
      <rect width={width} height={height} fill={`url(#g${pid})`} />
      <path d={d} className="th-route-halo" strokeWidth={big ? 10 : 6} />
      <path d={d} className="th-route-line" strokeWidth={big ? 5.5 : 3} />
      <circle cx={sx} cy={sy} r={r} className="th-start" />
      <circle cx={ex} cy={ey} r={r} className="th-end" />
    </svg>
  );
}

/** Travel records + saved places + photo thumbnails for one user, live. */
function useTravel(userId) {
  const { locations, add: addSaved } = useSavedLocations(userId);
  const [records, setRecords] = useState([]);
  const [photos, setPhotos] = useState([]);
  const urls = useRef(new Map());
  const load = useCallback(async () => {
    const [r, p] = await Promise.all([listTravel(userId), listPhotos(userId)]);
    setRecords(r);
    setPhotos(p.sort((a, b) => a.createdAt - b.createdAt));
  }, [userId]);
  useEffect(() => {
    load();
    const on = () => load();
    window.addEventListener('innermap:travel-changed', on);
    return () => window.removeEventListener('innermap:travel-changed', on);
  }, [load]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);
  const urlOf = useCallback((photo, which = 'thumb') => {
    const key = `${photo.id}:${which}`;
    if (!urls.current.has(key)) urls.current.set(key, URL.createObjectURL(photo[which]));
    return urls.current.get(key);
  }, []);

  const items = useMemo(() => {
    const notesForSaved = new Map(records.filter((r) => r.type === 'saved').map((r) => [r.ref, r]));
    const saved = locations.map((l) => ({
      id: `saved:${l.localId}`,
      type: 'saved',
      ref: l.localId,
      name: l.name,
      lat: l.latitude,
      lng: l.longitude,
      start: Date.parse(l.createdAt) || 0,
      note: notesForSaved.get(l.localId)?.note || '',
    }));
    const travel = records.filter((r) => r.type !== 'saved').map((r) => ({ ...r, points: r.type === 'trip' ? decodePath(r.path) : null }));
    const byItem = new Map();
    for (const p of photos) byItem.set(p.itemId, [...(byItem.get(p.itemId) || []), p]);
    return [...travel, ...saved].map((i) => ({ ...i, photos: byItem.get(i.id) || [] })).sort((a, b) => b.start - a.start);
  }, [records, photos, locations]);

  return { items, records, photos, urlOf, locations, addSaved, reload: load };
}

// ====================================================================== Travel history tab
export default function TravelHistory({ userId }) {
  const { items, records, photos, urlOf, locations, addSaved } = useTravel(userId);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [openId, setOpenId] = useState(null);
  const settings = readSettings(userId);
  const goTo = useNavigate();
  const { tracking } = useLocation();

  const q = query.trim().toLowerCase();
  const shown = items.filter((i) => {
    if (filter === 'places' && i.type !== 'visit') return false;
    if (filter === 'routes' && i.type !== 'trip') return false;
    if (filter === 'saved' && i.type !== 'saved') return false;
    if (filter === 'notes' && !i.note) return false;
    if (filter === 'photos' && !i.photos.length) return false;
    if (!q) return true;
    const text = [title(i), i.area, i.from?.area, i.to?.area, i.note, MODE[i.mode]?.label, dayLabel(i.start)].filter(Boolean).join(' ').toLowerCase();
    return q.split(/\s+/).every((w) => text.includes(w));
  });

  const open = items.find((i) => i.id === openId);
  if (open) return <TravelDetail item={open} userId={userId} urlOf={urlOf} locations={locations} addSaved={addSaved} onBack={() => setOpenId(null)} />;

  const trips = items.filter((i) => i.type === 'trip');
  const store = storageOf(records, photos);
  // group by day for the timeline (search results are one list)
  const groups = [];
  for (const i of shown) {
    const day = q ? 'results' : dayLabel(i.start);
    if (!groups.length || groups[groups.length - 1].day !== day) groups.push({ day, items: [] });
    groups[groups.length - 1].items.push(i);
  }

  return (
    <div className="th">
      {!q && (
        <div className="th-hero">
          <div className="th-hero-head">
            <div>
              <strong>Your travels</strong>
              <span>Private · kept on this device</span>
            </div>
            <span className={`th-rec ${settings.record ? (tracking ? 'live' : 'on') : ''}`}>
              <i aria-hidden="true" />
              {settings.record ? (tracking ? 'Recording' : 'Waiting for GPS') : 'Not recording'}
            </span>
          </div>
          <div className="th-hero-stats">
            <div>
              <b>{items.filter((i) => i.type === 'visit').length}</b>
              <small>places</small>
            </div>
            <div>
              <b>{trips.length}</b>
              <small>routes</small>
            </div>
            <div>
              <b>{Math.round(trips.reduce((n, t) => n + (t.km || 0), 0))} km</b>
              <small>travelled</small>
            </div>
            <div>
              <b>{formatBytes(store.total)}</b>
              <small>stored</small>
            </div>
          </div>
        </div>
      )}

      <div className="th-search">
        <Icon name="search" size={17} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search places, routes, notes…" aria-label="Search travel history" />
        {query && (
          <button type="button" onClick={() => setQuery('')} aria-label="Clear search">
            <Icon name="close" size={14} />
          </button>
        )}
      </div>
      <div className="th-chips" role="tablist" aria-label="Show">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} className={filter === f.id ? 'on' : ''} onClick={() => setFilter(f.id)}>
            {f.label}
          </button>
        ))}
      </div>

      {!q && !settings.record && (
        <div className="th-hint">
          <Icon name="history" size={18} />
          <span>
            Recording is off · turn it on in{' '}
            <button type="button" className="th-hint-link" onClick={() => goTo('/profile?tab=privacy', { replace: true })}>
              Privacy
            </button>
          </span>
        </div>
      )}
      {!q && settings.record && !tracking && (
        <div className="th-hint">
          <Icon name="crosshair" size={18} />
          <span>Recording is on - it works while GPS is on (tap ◎ on the map).</span>
        </div>
      )}

      {q && (
        <div className="th-day">
          {shown.length} result{shown.length === 1 ? '' : 's'} for “{query.trim()}” · works offline
        </div>
      )}
      {!shown.length && (
        <div className="th-empty">
          <span aria-hidden="true">{q || filter !== 'all' ? '🔍' : '🧭'}</span>
          {q || filter !== 'all' ? 'Nothing matches.' : 'No travel history yet - your places and routes will appear here.'}
        </div>
      )}
      {groups.map((g) => (
        <section key={g.day} className="th-dayblock">
          {!q && <div className="th-day">{g.day}</div>}
          <div className="th-list">
            {g.items.map((i) => (
              <button key={i.id} type="button" className="th-card" onClick={() => setOpenId(i.id)}>
                <span className={`th-ic ${iconTone(i)}`} aria-hidden="true">
                  {iconOf(i)}
                </span>
                <span className="th-t">
                  <strong>
                    {highlight(title(i), q)}
                    {i.type === 'visit' && locations.some((l) => distanceMeters(l.latitude, l.longitude, i.lat, i.lng) < 60) && <span className="th-badge">⭐ Saved</span>}
                  </strong>
                  <span className="th-s">{subtitle(i)}</span>
                  {i.note && <span className="th-note">📝 {highlight(i.note.length > 120 ? `${i.note.slice(0, 120)}…` : i.note, q)}</span>}
                  {i.photos.length > 0 && (
                    <span className="th-thumbs">
                      {i.photos.slice(0, 4).map((p) => (
                        <img key={p.id} src={urlOf(p)} alt="" />
                      ))}
                      {i.photos.length > 4 && <span className="th-more">+{i.photos.length - 4}</span>}
                    </span>
                  )}
                </span>
                {i.type === 'trip' && <RouteSvg points={i.points} />}
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function highlight(text, q) {
  if (!q) return text;
  const words = q.split(/\s+/).filter(Boolean);
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'ig');
  return String(text)
    .split(re)
    .map((part, k) => (k % 2 ? <mark key={k}>{part}</mark> : part));
}

// ====================================================================== one item
function TravelDetail({ item, userId, urlOf, locations, addSaved, onBack }) {
  const navigate = useNavigate();
  const [note, setNote] = useState(item.note || '');
  const [noteSaved, setNoteSaved] = useState(false);
  const [viewing, setViewing] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const fileRef = useRef(null);
  const settings = readSettings(userId);
  // also save the note when leaving this screen (Back, or the phone's back button) without
  // tapping outside the note first
  const noteRef = useRef(note);
  noteRef.current = note;
  useEffect(
    () => () => {
      if ((noteRef.current || '') !== (item.note || '')) saveNote(userId, item, noteRef.current).catch(() => {});
    },
    [] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const at = item.type === 'trip' ? item.to || { lat: item.points?.at(-1)?.[0], lng: item.points?.at(-1)?.[1], name: 'End of route' } : item;
  const bounds = useMemo(() => {
    const pts = item.type === 'trip' ? item.points : [[item.lat, item.lng]];
    const lats = pts.map((p) => p[0]);
    const lngs = pts.map((p) => p[1]);
    const pad = item.type === 'trip' ? 0.002 : 0.004;
    return { south: Math.min(...lats) - pad, north: Math.max(...lats) + pad, west: Math.min(...lngs) - pad, east: Math.max(...lngs) + pad };
  }, [item.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const alreadySaved = item.type === 'visit' && locations.some((l) => distanceMeters(l.latitude, l.longitude, item.lat, item.lng) < 60);

  const saveNoteNow = async (text = note) => {
    if ((text || '') === (item.note || '')) return;
    await saveNote(userId, item, text);
    setNoteSaved(true);
    setTimeout(() => setNoteSaved(false), 2000);
  };
  const onFiles = async (e) => {
    const files = [...(e.target.files || [])];
    e.target.value = '';
    setError(null);
    for (const f of files) {
      setBusy(`Adding photo ${files.indexOf(f) + 1} of ${files.length}…`);
      try {
        await addPhoto(userId, item.id, f, settings.photoSize);
      } catch (err) {
        setError(err.message);
      }
    }
    setBusy(null);
  };
  const exportKml = () => {
    const kml = buildKml({
      name: title(item),
      folders: [
        {
          name: 'Route',
          features: [
            {
              name: title(item),
              description: `${subtitle(item)}${item.note ? `\n${item.note}` : ''}`,
              geometry: { type: 'LineString', coordinates: item.points.map(([la, ln]) => [ln, la]) },
              style: { lineColor: '#2563eb', lineWidth: 4 },
            },
          ],
        },
      ],
    });
    downloadBlob(kmlBlob(kml), `${safeFileName(title(item))}.kml`);
  };
  const remove = async () => {
    if (!(await confirmDialog({ title: 'Delete from travel history?', message: `“${title(item)}” and its note and photos will be deleted from this device.`, confirmLabel: 'Delete', danger: true }))) return;
    await deleteTravel(item.id);
    onBack();
  };

  return (
    <div className="th th-detail">
      <div className="th-map-wrap">
        <MapView
          className="th-map"
          interactive={false}
          showUser={false}
          showCoordinates={false}
          showLocateButton={false}
          fitTo={bounds}
          route={item.type === 'trip' ? { geometry: item.points, profile: item.mode === 'foot' ? 'foot' : 'car', mode: 'online' } : null}
          endpoints={item.type === 'trip' ? { start: { lat: item.points[0][0], lng: item.points[0][1] }, end: { lat: item.points.at(-1)[0], lng: item.points.at(-1)[1] } } : null}
          highlight={item.type === 'trip' ? null : { lat: item.lat, lng: item.lng, label: item.name }}
        />
        <button type="button" className="th-float-back" onClick={onBack} aria-label="Back to travel history">
          <Icon name="chevron" size={18} className="th-back-ic" />
        </button>
        <span className={`th-map-chip ${iconTone(item)}`}>
          {iconOf(item)} {item.type === 'trip' ? (MODE[item.mode] || MODE.road).label : item.type === 'visit' ? 'Place visited' : 'Saved place'}
        </span>
      </div>
      <div className="th-sheet">
      <h2>{title(item)}</h2>
      <p className="th-s">
        {dayLabel(item.start)} · {item.type === 'trip' ? 'recorded on this device' : item.type === 'visit' ? `stayed ${duration(item.end - item.start)}` : 'in your saved places'}
      </p>
      {item.type === 'visit' && (
        <div className="th-kv">
          <div>
            <b>{time(item.start)}</b>
            <small>arrived</small>
          </div>
          <div>
            <b>{time(item.end)}</b>
            <small>left</small>
          </div>
          <div>
            <b>{duration(item.end - item.start)}</b>
            <small>stayed</small>
          </div>
        </div>
      )}

      {item.type === 'trip' && (
        <div className="th-kv">
          <div>
            <b>{item.km >= 1 ? `${item.km.toFixed(1)} km` : `${Math.round(item.km * 1000)} m`}</b>
            <small>distance</small>
          </div>
          <div>
            <b>{duration(item.end - item.start)}</b>
            <small>time</small>
          </div>
          <div>
            <b>{Math.round(item.km / Math.max((item.end - item.start) / 3600000, 1 / 60))} km/h</b>
            <small>average</small>
          </div>
        </div>
      )}
      {item.type === 'trip' && (
        <div className="th-stops">
          <div>
            <span className="dot g" />
            {time(item.start)} · {item.from?.name || 'Start'}
          </div>
          <div>
            <span className="dot r" />
            {time(item.end)} · {item.to?.name || 'End'}
          </div>
        </div>
      )}
      {item.type !== 'trip' && (
        <p className="th-s th-coords">
          {item.area ? `${item.area} · ` : ''}
          {item.lat.toFixed(5)}, {item.lng.toFixed(5)}
        </p>
      )}

      <label className="th-label" htmlFor="th-note">
        Note
      </label>
      <textarea id="th-note" className="th-notebox" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} onBlur={(e) => saveNoteNow(e.target.value)} placeholder="Add a note - what you saw, where to park, what to remember…" />
      {noteSaved && <span className="th-saved">Note saved</span>}

      <div className="th-label">Photos</div>
      <div className="th-photos">
        {item.photos.map((p) => (
          <button key={p.id} type="button" onClick={() => setViewing(p)} aria-label="Open photo">
            <img src={urlOf(p)} alt="" />
          </button>
        ))}
        <button type="button" className="th-add" onClick={() => fileRef.current?.click()} aria-label="Add photos">
          +
        </button>
        <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={onFiles} />
      </div>
      {busy && <p className="th-s">{busy}</p>}
      {error && <p className="th-error">{error}</p>}
      <p className="th-s small">Photos are made smaller on this phone ({PHOTO_SIZES[settings.photoSize]?.label.toLowerCase()}) and stay on this device.</p>

      <div className="th-actions">
        {item.type === 'trip' ? (
          <>
            <button type="button" className="btn btn-primary" onClick={() => navigate('/map', { state: { focus: { type: 'bounds', bounds, label: title(item), at: Date.now() } } })}>
              Show on map
            </button>
            <button type="button" className="btn" onClick={() => navigate('/map', { state: { openDirections: true, directionsTo: { label: at.name, lat: at.lat, lng: at.lng } } })}>
              Go again
            </button>
            <button type="button" className="btn" onClick={exportKml}>
              Export KML
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-primary" onClick={() => navigate('/map', { state: { openDirections: true, directionsTo: { label: item.name, lat: item.lat, lng: item.lng } } })}>
              Directions
            </button>
            {item.type === 'visit' &&
              (alreadySaved ? (
                <span className="th-tag">⭐ In saved places</span>
              ) : (
                <button type="button" className="btn" onClick={() => addSaved({ name: item.name.slice(0, 100), latitude: item.lat, longitude: item.lng })}>
                  Save place
                </button>
              ))}
          </>
        )}
        {item.type !== 'saved' && (
          <button type="button" className="btn btn-danger-soft" onClick={remove}>
            Delete
          </button>
        )}
      </div>

      </div>
      {viewing && (
        <div className="th-viewer" role="dialog" aria-label="Photo" onClick={() => setViewing(null)}>
          <img src={urlOf(viewing, 'photo')} alt="" />
          <div className="th-viewer-bar" onClick={(e) => e.stopPropagation()}>
            <span>{formatBytes(viewing.bytes)} · {new Date(viewing.createdAt).toLocaleString()}</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={async () => {
                await deletePhoto(viewing.id);
                setViewing(null);
              }}
            >
              Delete photo
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setViewing(null)}>
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ====================================================================== Privacy tab (travel part)
export function TravelPrivacy({ userId }) {
  const { records, photos } = useTravel(userId);
  const [s, setS] = useState(() => readSettings(userId));
  const set = (patch) => {
    const next = { ...s, ...patch };
    setS(next);
    writeSettings(userId, next);
  };
  const store = storageOf(records, photos);
  const pct = (n) => `${store.total ? Math.max(n ? 2 : 0, (n / store.total) * 100) : 0}%`;
  const removeAll = async () => {
    if (!(await confirmDialog({ title: 'Delete all travel history?', message: 'All places, routes, notes and photos of your travel history will be deleted from this device. Saved places stay.', confirmLabel: 'Delete all', danger: true }))) return;
    await deleteAllTravel(userId);
  };

  return (
    <>
      <section className="card th-sect">
        <h3>Travel history</h3>
        <div className="th-row">
          <div className="th-row-title">
            <span className="th-row-ico" style={{ '--c': '#2563eb' }}><Icon name="route2" size={18} /></span>
            Record travel history
          </div>
          <button type="button" role="switch" aria-checked={s.record} className={`th-switch ${s.record ? 'on' : ''}`} onClick={() => set({ record: !s.record })}>
            <span className="sr-only">Record travel history</span>
          </button>
        </div>
        <div className="th-row">
          <div className="th-row-title">
            <span className="th-row-ico" style={{ '--c': '#16a34a' }}><Icon name="shield" size={18} /></span>
            Stored on
          </div>
          <span className="th-tag">This device</span>
        </div>
        <div className="th-row">
          <div className="th-row-title">
            <span className="th-row-ico" style={{ '--c': '#f59e0b' }}><Icon name="photo" size={18} /></span>
            Photo size
          </div>
          <select value={s.photoSize} onChange={(e) => set({ photoSize: e.target.value })} aria-label="Photo size">
            <option value="light">Light</option>
            <option value="standard">Standard</option>
          </select>
        </div>
        <div className="th-row">
          <div className="th-row-title">
            <span className="th-row-ico" style={{ '--c': '#7c3aed' }}><Icon name="clock" size={18} /></span>
            Delete older than
          </div>
          <select value={s.keepDays} onChange={(e) => set({ keepDays: Number(e.target.value) })} aria-label="Delete history older than">
            <option value={90}>3 months</option>
            <option value={180}>6 months</option>
            <option value={365}>1 year</option>
            <option value={0}>Never</option>
          </select>
        </div>
      </section>

      <section className="card th-sect">
        <h3>Storage · {formatBytes(store.total)} on this device</h3>
        <div className="th-bar" aria-hidden="true">
          <span style={{ width: pct(store.places), background: '#15803d' }} />
          <span style={{ width: pct(store.routes), background: '#2563eb' }} />
          <span style={{ width: pct(store.notes), background: '#7c3aed' }} />
          <span style={{ width: pct(store.photos), background: '#f59e0b' }} />
        </div>
        <div className="th-legend">
          <span>
            <i style={{ background: '#15803d' }} />
            Places {formatBytes(store.places)}
          </span>
          <span>
            <i style={{ background: '#2563eb' }} />
            Routes {formatBytes(store.routes)}
          </span>
          <span>
            <i style={{ background: '#7c3aed' }} />
            Notes {formatBytes(store.notes)}
          </span>
          <span>
            <i style={{ background: '#f59e0b' }} />
            Photos {formatBytes(store.photos)}
          </span>
        </div>
        <button type="button" className="btn btn-danger-soft" onClick={removeAll} disabled={!records.length && !photos.length}>
          Delete all travel history
        </button>
      </section>
    </>
  );
}

