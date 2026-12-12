import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/AuthContext';
import { useConnectivity } from '../hooks/ConnectivityContext';
import { useRegions } from '../hooks/useRegions';
import MapView from '../maps/MapView';
import SearchBox from '../components/SearchBox';
import RoutePanel from '../components/RoutePanel';
import NavigationView from '../components/NavigationView';
import { useLocation } from '../hooks/LocationContext';
import Alert from '../components/Alert';
import Icon from '../components/Icon';
import ProgressBar from '../components/ProgressBar';
import { downloadProgress } from '../offline/downloadProgress';
import { useInitialFit, unionBounds } from '../hooks/useInitialFit';
import { providerForRegion } from '../maps/providers';
import { cancelDownload, cleanupOrphanAreaData, deleteRegion, resumeDownload, pauseDownload, isDownloading, downloadRoutingData } from '../offline/downloadManager';
import { cleanupOrphanTiles } from '../offline/tileStore';
import { listAllRegionIds } from '../offline/regionStore';
import { formatBytes, getStorageEstimate } from '../offline/storage';
import { listServerMaps, deleteServerMap } from '../services/mapService';
import { errorMessage } from '../services/api';
import { confirmDialog } from '../components/ConfirmDialog';
import { listOutbox, subscribePending } from '../offline/syncService';

// what a map that is not ready shows in place of its size
const STATUS_LABEL = {
  downloading: 'Downloading',
  partial: 'Partly downloaded',
  interrupted: 'Interrupted',
  cancelled: 'Cancelled',
  failed: 'Failed',
  paused: 'Paused',
  pending: 'Waiting',
};

/** The three-dot menu of one map. */
function RowMenu({ name, items }) {
  const [open, setOpen] = useState(null); // { top, right } of the menu on screen, or null
  const ref = useRef(null);
  // the menu floats above the scrolling list (fixed position), opening upwards near the bottom
  const toggle = (e) => {
    if (open) return setOpen(null);
    const b = e.currentTarget.getBoundingClientRect();
    const below = window.innerHeight - b.bottom > 170;
    return setOpen({ right: window.innerWidth - b.right, ...(below ? { top: b.bottom + 4 } : { bottom: window.innerHeight - b.top + 4 }) });
  };
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => ref.current && !ref.current.contains(e.target) && setOpen(null);
    const esc = (e) => e.key === 'Escape' && setOpen(null);
    const gone = () => setOpen(null);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    window.addEventListener('scroll', gone, true);
    window.addEventListener('resize', gone);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
      window.removeEventListener('scroll', gone, true);
      window.removeEventListener('resize', gone);
    };
  }, [open]);
  return (
    <div className="om-menu" ref={ref}>
      <button type="button" className="om-dots" onClick={toggle} aria-haspopup="menu" aria-expanded={Boolean(open)} aria-label={`More actions for ${name}`}>
        <Icon name="dots" size={18} />
      </button>
      {open && (
        <div className="om-pop" role="menu" style={open}>
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              className={it.danger ? 'danger' : ''}
              disabled={it.disabled}
              onClick={() => {
                setOpen(null);
                it.onClick();
              }}
            >
              <Icon name={it.icon} size={16} />
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** True on phone-size screens (follows rotation and resizing). */
function usePhone() {
  const query = '(max-width: 820px)';
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(query).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return undefined;
    const on = () => setPhone(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return phone;
}

const totalSize = (r) => (r.size || 0) + Object.values(r.packs || {}).reduce((n, p) => n + (p.size || 0), 0) + (r.routing?.bytes || 0);

export default function MyMapsPage() {
  const { user } = useAuth();
  const { status } = useConnectivity();
  const { regions } = useRegions(user.id);
  const [storage, setStorage] = useState(null);
  const [serverMaps, setServerMaps] = useState(null);
  const [fitTo, setFitTo] = useState(null);
  useInitialFit(unionBounds(regions.map((r) => r.bounds)), setFitTo);
  const [message, setMessage] = useState(null);
  // search + directions over the map (like the Earth page)
  const { position, tracking } = useLocation();
  const mapRef = useRef(null);
  const [place, setPlace] = useState(null); // the picked search result { lat, lng, label }
  const [routeOpen, setRouteOpen] = useState(false);
  const [routePick, setRoutePick] = useState(null); // 'start' | 'end' | null
  const [routePicked, setRoutePicked] = useState(null);
  const [routeView, setRouteView] = useState({ route: null, endpoints: null });
  const [nav, setNav] = useState(null); // turn-by-turn navigation in progress
  const [navDone, setNavDone] = useState(0); // metres of the route already driven
  const navRef = useRef(null);
  navRef.current = nav;
  const [navFollow, setNavFollow] = useState(true); // the map follows you (paused when you move it)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !nav) return undefined;
    const pause = () => setNavFollow(false);
    map.on('dragstart', pause);
    return () => map.off('dragstart', pause);
  }, [nav]);
  const recenter = () => {
    setNavFollow(true);
    if (position && mapRef.current) mapRef.current.setView([position.lat, position.lng], Math.max(mapRef.current.getZoom(), 17));
  };
  const offline = status === 'offline';

  // Phones: the page is a list of your maps; the map shows only for a route (Directions) or when a
  // map is opened ("Open", or a search result). Computers keep the map beside the list.
  const phone = usePhone();
  const [browse, setBrowse] = useState(false);
  const mode = nav ? 'nav' : routeOpen ? (routeView.route ? 'route' : 'form') : browse ? 'browse' : 'list';
  // the map was hidden: once it is on screen again, let it measure its new size, then fit it
  const fitSoon = (fn) =>
    setTimeout(() => {
      mapRef.current?.invalidateSize();
      fn();
    }, 120);
  const fitBox = (b) =>
    mapRef.current?.fitBounds(
      [
        [b.south, b.west],
        [b.north, b.east],
      ],
      { padding: [24, 24] }
    );
  const openMap = (bounds) => {
    setBrowse(true);
    if (phone) fitSoon(() => fitBox(bounds));
    else setFitTo({ ...bounds });
  };
  // Directions opened on phones: start at the top, with the Directions header in view
  useEffect(() => {
    if (!phone || mode !== 'form') return undefined;
    const t = setTimeout(() => panelRef.current?.scrollTo({ top: 0 }), 350);
    return () => clearTimeout(t);
  }, [phone, mode]);
  // a new route on phones: the page opens at the route card (time, Start navigation) under the map
  const panelRef = useRef(null);
  useEffect(() => {
    if (!phone || mode !== 'route') return undefined;
    const top = setTimeout(() => panelRef.current?.scrollTo({ top: 0 }), 450);
    return () => clearTimeout(top);
  }, [phone, mode, routeView.route]);
  useEffect(() => {
    if (!phone || mode !== 'route') return undefined;
    const t = fitSoon(() => {
      const g = routeView.route?.geometry;
      const map = mapRef.current;
      if (g?.length && map) map.fitBounds(g, { paddingTopLeft: [28, 70], paddingBottomRight: [28, 64], maxZoom: 17 });
    });
    return () => clearTimeout(t);
  }, [phone, mode, routeView.route]);

  const pickSearch = (row) => {
    if (!row || row.lat == null) return;
    const label = row.name || row.label || row.title;
    setPlace({ lat: row.lat, lng: row.lng, label });
    const go = () => {
      if (row.bounds) fitBox(row.bounds);
      else mapRef.current?.setView([row.lat, row.lng], Math.max(mapRef.current.getZoom(), 16));
    };
    setBrowse(true);
    if (phone) fitSoon(go);
    else go();
  };
  const onMapClick = (latlng) => {
    if (!routePick) return;
    setRoutePicked({ field: routePick, lat: latlng.lat, lng: latlng.lng, at: Date.now() });
    setRoutePick(null);
  };
  // a new route: show all of it beside the Directions card (above it on phones)
  const showRoute = (v) => {
    if (navRef.current) return; // navigating: the navigation screen owns the route and the map view
    setRouteView(v);
    const g = v?.route?.geometry;
    const map = mapRef.current;
    if (!g?.length || !map) return;
    const phone = map.getContainer().clientWidth < 600;
    map.fitBounds(g, phone ? { paddingTopLeft: [24, 24], paddingBottomRight: [24, 24], maxZoom: 17 } : { paddingTopLeft: [420, 40], paddingBottomRight: [40, 40], maxZoom: 17 });
  };

  const closeRoute = () => {
    setRouteOpen(false);
    setRoutePick(null);
    setRouteView({ route: null, endpoints: null });
  };
  const [busyId, setBusyId] = useState(null);

  const refreshStorage = useCallback(async () => {
    setStorage(await getStorageEstimate());
  }, []);

  const refreshServer = useCallback(async () => {
    try {
      const [maps, queued] = await Promise.all([listServerMaps(), listOutbox(user.id).catch(() => [])]);
      // A map deleted on this device stays on the server until its queued delete is sent (only
      // when online): never list it under "On your other devices" in the meantime.
      const deleting = new Set(queued.filter((op) => op.type === 'map:delete').map((op) => op.payload?.serverId));
      setServerMaps(maps.filter((m) => !deleting.has(m.id)));
    } catch {
      setServerMaps(null);
    }
  }, [user.id]);

  useEffect(() => {
    refreshStorage();
  }, [refreshStorage, regions.length]);

  useEffect(() => {
    refreshServer();
  }, [refreshServer, status, regions.length]);
  // Queued changes (e.g. a deletion) reach the server a moment later: refresh the account list then.
  useEffect(() => subscribePending(() => refreshServer()), [refreshServer]);

  const onDelete = async (r) => {
    if (!(await confirmDialog({ title: 'Delete offline map?', message: `Delete “${r.name}” from this device? You will need internet to download it again.`, confirmLabel: 'Delete', danger: true }))) return;
    setBusyId(r.id);
    try {
      const freed = await deleteRegion(r.id);
      setMessage({ tone: 'success', text: freed ? `Deleted “${r.name}”. Freed ${formatBytes(freed)}.` : `Deleted “${r.name}” from this device.` });
      refreshStorage();
    } catch (err) {
      setMessage({ tone: 'error', text: err.message });
    } finally {
      setBusyId(null);
    }
  };

  // road data for offline directions (from the server's road network for this area)
  const onAddRoads = async (r) => {
    setMessage({ tone: 'info', text: `Downloading road data for “${r.name}”…` });
    try {
      await downloadRoutingData(r.id);
      setMessage({ tone: 'success', text: `Road data for “${r.name}” is ready - offline directions work there now.` });
      refreshStorage();
    } catch (err) {
      setMessage({ tone: 'error', text: err.message });
    }
  };

  const onResume = async (r) => {
    setMessage(null);
    try {
      await resumeDownload(r.id);
    } catch (err) {
      setMessage({ tone: 'error', text: err.message });
    }
  };

  const onCleanup = async () => {
    const ok = await confirmDialog({
      title: 'Clean up storage?',
      message: 'Are you sure you want to delete the unused map data on this device? Your downloaded maps stay.',
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    const ids = await listAllRegionIds();
    const { removed, freed } = await cleanupOrphanTiles(ids);
    // search entries and road data left by areas that no longer exist
    const leftovers = await cleanupOrphanAreaData(ids).catch(() => 0);
    const parts = [];
    if (removed) parts.push(`${removed} unused tile(s), ${formatBytes(freed)}`);
    if (leftovers) parts.push(`${leftovers} leftover search and road entries`);
    setMessage({ tone: 'success', text: parts.length ? `Removed ${parts.join(' and ')}.` : 'Storage is already clean.' });
    refreshStorage();
  };

  const onForgetServer = async (m) => {
    try {
      await deleteServerMap(m.id);
      refreshServer();
    } catch (err) {
      setMessage({ tone: 'error', text: errorMessage(err) });
    }
  };

  const routePanel = routeOpen ? (
    <RoutePanel
      autoFocusEnd={!phone}
      initialEnd={place ? { lat: place.lat, lng: place.lng, label: place.label } : null}
      userId={user.id}
      pick={routePick}
      setPick={setRoutePick}
      picked={routePicked}
      onResult={showRoute}
      onFocusPoint={(p) => mapRef.current?.setView([p.lat, p.lng], Math.max(mapRef.current.getZoom(), 16))}
      onStartNavigation={(n) => {
        setNav(n);
        setNavFollow(true);
        setNavDone(0);
        setRouteView((v) => ({ ...v, route: n.route }));
        if (position && mapRef.current) mapRef.current.setView([position.lat, position.lng], Math.max(mapRef.current.getZoom(), 17));
      }}
      onClose={closeRoute}
    />
  ) : null;

  const localServerIds = new Set(regions.map((r) => r.serverId).filter(Boolean));
  const elsewhere = (serverMaps || []).filter((m) => !localServerIds.has(m.id));
  // what the offline maps on this device take (map, imagery packs, road data): the browser's own
  // total also counts the saved 3D Earth files and space it has not given back yet after a delete
  const mapsBytes = regions.reduce((n, r) => n + totalSize(r), 0);
  const usedPct = storage?.quota ? Math.round((mapsBytes / storage.quota) * 100) : null;

  return (
    <div className={`workspace page-offline-maps om-mode-${phone ? mode : 'desk'}`}>
      <div className="workspace-map">
        <MapView
          className="map-fill"
          regions={regions}
          fitTo={fitTo}
          highlight={routeOpen ? null : place}
          route={routeView.route}
          routeDone={nav ? navDone : 0}
          navigating={Boolean(nav)}
          endpoints={routeOpen && !nav ? routeView.endpoints : nav ? { end: routeView.endpoints?.end || nav.to } : null}
          follow={Boolean(nav) && tracking && navFollow}
          showLocateButton={!nav}
          onReady={(m) => {
            mapRef.current = m;
            window.__innerMapOffline = m; // diagnostics in the browser console
          }}
          onClick={onMapClick}
        >
          {nav && (
            <NavigationView
              userId={user.id}
              nav={nav}
              onRoute={(r) => setRouteView((v) => ({ ...v, route: r }))}
              onProgress={setNavDone}
              following={navFollow}
              onRecenter={recenter}
              onStop={() => {
                setRouteView((v) => ({ ...v, route: nav.route }));
                setNav(null);
                setNavDone(0);
                setRouteOpen(true);
              }}
            />
          )}
          {/* top-left: search and directions, like the Earth page */}
          <div className={`omx ${nav ? 'hidden-while-nav' : ''}`}>
            {!routeOpen ? (
              <section className="omx-card">
                <div className="omx-search-row">
                  <div className="omx-search-box">
                    <SearchBox
                      variant="offline"
                      autoPick
                      placeholder={offline ? 'Search your offline maps' : 'Search any city or place'}
                      onSelect={pickSearch}
                    />
                  </div>
                  <button type="button" className="omx-dir-btn" onClick={() => setRouteOpen(true)} title="Directions" aria-label="Directions">
                    <Icon name="navigation" size={18} />
                  </button>
                </div>
                {place && (
                  <div className="omx-place">
                    <span className="omx-place-pin" aria-hidden="true">
                      <Icon name="pin" size={16} />
                    </span>
                    <span className="omx-place-name">{place.label}</span>
                    <button type="button" className="omx-chip primary" onClick={() => setRouteOpen(true)}>
                      <Icon name="navigation" size={14} /> Directions
                    </button>
                    <button type="button" className="omx-x" onClick={() => setPlace(null)} aria-label="Clear the picked place">
                      <Icon name="close" size={14} />
                    </button>
                  </div>
                )}
                <p className="omx-note">
                  <Icon name={offline ? 'wifiOff' : 'wifi'} size={13} />
                  {offline ? 'Offline: searching places and routing inside your downloaded maps.' : 'Online: search anywhere; directions also work offline in your downloads.'}
                </p>
              </section>
            ) : (
              !phone && routePanel
            )}
          </div>
          {phone && (mode === 'browse' || mode === 'route') && (
            <button type="button" className="om-mapback" onClick={() => (mode === 'route' ? closeRoute() : setBrowse(false))}>
              <Icon name="chevron" size={15} className="om-mapback-ico" /> Offline maps
            </button>
          )}
          {routePick && (
            <div className="map-hint">
              Click the map to set the {routePick === 'start' ? 'start' : 'destination'}{' '}
              <button type="button" className="text-btn on-dark" onClick={() => setRoutePick(null)}>
                Cancel
              </button>
            </div>
          )}
        </MapView>
      </div>

      <aside className="workspace-panel" ref={panelRef}>
        {phone && routePanel && <div className="om-route-slot">{routePanel}</div>}
        <div className="om-listview">
        {phone && (
          <div className="om-top">
            <div className="omx omx-static">
              <div className="omx-search-box">
                <SearchBox variant="offline" autoPick placeholder={offline ? 'Search your offline maps' : 'Search any city or place'} onSelect={pickSearch} />
              </div>
            </div>
          </div>
        )}
        <header className="panel-header row between">
          <div>
            <h1>Offline maps</h1>
          </div>
          {/* downloading needs internet: the button is shown online only */}
          {status !== 'offline' && (
            <Link to="/download" className="btn btn-primary btn-sm omx-download-btn">
              <Icon name="download" size={16} />
              <span>Download area</span>
            </Link>
          )}
        </header>

        {phone && (
          <button type="button" className="om-dircard" onClick={() => setRouteOpen(true)}>
            <span className="om-dircard-ico" aria-hidden="true">
              <Icon name="route2" size={22} />
            </span>
            <span className="om-dircard-text">
              <strong>Directions</strong>
              <small>Routes from your downloaded road data</small>
            </span>
            <span className="om-dircard-go" aria-hidden="true">
              <Icon name="arrowRight" size={18} />
            </span>
          </button>
        )}

        {message && (
          <Alert tone={message.tone} onClose={() => setMessage(null)}>
            {message.text}
          </Alert>
        )}

        <section className="panel-section">
          <span className="section-label">On this device ({regions.length})</span>
          {regions.length === 0 ? (
            <div className="empty om-empty">
              <span className="om-empty-icon" aria-hidden="true">
                <Icon name="layers" size={26} />
              </span>
              <p className="om-empty-title">No offline maps yet</p>
              <p className="om-empty-sub">Download a city once and use its map, search and directions without internet.</p>
              {status !== 'offline' && (
                <Link to="/download" className="btn-premium">
                  <Icon name="download" size={18} />
                  Download an area
                </Link>
              )}
            </div>
          ) : (
            <ul className="om-list">
              {regions.map((r) => {
                const source = providerForRegion(r);
                const running = isDownloading(r.id);
                const packsUnfinished = Object.values(r.packs || {}).some((p) => p.status !== 'completed');
                const canResume =
                  !running &&
                  Boolean(source?.offlineAllowed) &&
                  (['interrupted', 'cancelled', 'partial', 'failed', 'paused'].includes(r.status) || (r.status === 'completed' && packsUnfinished));
                const pct = downloadProgress(r).pct;
                const side =
                  r.routing?.status === 'downloading'
                    ? r.routing.waiting
                      ? `Preparing road data${r.routing.progress != null ? ` ${Math.round(r.routing.progress * 100)}%` : '…'}`
                      : 'Road data…'
                    : r.status === 'completed'
                      ? formatBytes(totalSize(r))
                      : r.status === 'downloading'
                        ? downloadProgress(r).short
                        : STATUS_LABEL[r.status] || r.status;
                const noRoads = r.status === 'completed' && r.routing?.status !== 'completed' && r.routing?.status !== 'downloading';
                const items = [
                  { label: 'Show on map', icon: 'map', onClick: () => openMap(r.bounds) },
                  ...(running
                    ? [
                        { label: 'Pause', icon: 'stop', onClick: () => pauseDownload(r.id) },
                        { label: 'Cancel download', icon: 'close', onClick: () => cancelDownload(r.id) },
                      ]
                    : []),
                  ...(canResume ? [{ label: 'Resume download', icon: 'refresh', onClick: () => onResume(r), disabled: status === 'offline' }] : []),
                  ...(!running && r.status === 'completed' && r.routing?.status !== 'completed' && r.routing?.status !== 'downloading'
                    ? [{ label: status === 'offline' ? 'Add road data (needs internet)' : 'Add road data', icon: 'route', onClick: () => onAddRoads(r), disabled: status === 'offline' }]
                    : []),
                  { label: 'Delete', icon: 'trash', danger: true, onClick: () => onDelete(r), disabled: busyId === r.id },
                ];
                return (
                  <li key={r.id} className={`om-row st-${r.status}`}>
                    <button type="button" className="om-main" onClick={() => openMap(r.bounds)} title={`Show ${r.name} on the map`}>
                      <span className="om-icon" aria-hidden="true">
                        <Icon name="map" size={16} />
                      </span>
                      <span className="om-name">
                        {r.name}
                        {noRoads && <small className="om-noroads">No road data - directions won’t work offline</small>}
                      </span>
                      <span className="om-size">{side}</span>
                    </button>
                    <button type="button" className="om-open" onClick={() => openMap(r.bounds)} aria-label={`Open ${r.name}`}>
                      Open
                    </button>
                    <RowMenu name={r.name} items={items} />
                    {r.status === 'downloading' && <span className="om-progress" style={{ width: `${pct}%` }} aria-hidden="true" />}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="panel-section om-storage">
          <div className="row between">
            <span className="section-label">Storage</span>
            {storage?.quota ? (
              <span className="small muted">
                {formatBytes(mapsBytes)} of {formatBytes(storage.quota)}
              </span>
            ) : null}
          </div>
          {storage?.quota ? (
            <ProgressBar value={mapsBytes} max={storage.quota} tone={usedPct > 85 ? 'danger' : 'primary'} label="Storage used" />
          ) : (
            <p className="muted small">This browser does not report storage usage.</p>
          )}
          <button type="button" className="btn btn-sm om-clean" onClick={onCleanup}>
            <Icon name="trash" size={14} /> Clean up storage
          </button>
        </section>

        {elsewhere.length > 0 && (
          <section className="panel-section">
            <span className="section-label">On your other devices</span>
            <p className="muted small">In your account, but not stored on this device.</p>
            <ul className="item-list">
              {elsewhere.map((m) => {
                const q = new URLSearchParams({
                  ...Object.fromEntries(Object.entries(m.region || {}).map(([k, v]) => [k, String(v)])),
                  name: m.mapName,
                  zmin: String(m.zoomMin),
                  zmax: String(m.zoomMax),
                });
                return (
                  <li key={m.id}>
                    <span className="item-title">{m.mapName}</span>
                    <span className="item-meta">
                      {' '}
                      · zoom {m.zoomMin}–{m.zoomMax} · {formatBytes(m.storageSize)}
                    </span>
                    <div className="item-actions">
                      <Link to={`/download?${q}`}>Download here</Link>
                      <button className="link-btn danger-text" onClick={() => onForgetServer(m)}>
                        Remove from account
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        </div>
      </aside>
    </div>
  );
}
