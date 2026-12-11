// The main map workspace: the map fills the page; tools float over it like a GIS app.
//   top-left     add a place, directions (route panel)
//   top-right    zoom (Leaflet) + layers + full screen
//   bottom-right location: go to me, start/stop tracking, follow
//   bottom-left  GPS read-out (live / last known, accuracy, time) and coordinates
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useLocation as useRouterLocation } from 'react-router-dom';
import SearchBox from '../components/SearchBox';
import SearchPlaceCard from '../components/SearchPlaceCard';
import { useAuth } from '../hooks/AuthContext';
import { useConnectivity } from '../hooks/ConnectivityContext';
import { useLocation } from '../hooks/LocationContext';
import { useRegions } from '../hooks/useRegions';
import { useSavedLocations } from '../hooks/useSavedLocations';
import { useMapProvider } from '../hooks/ProviderContext';
import { useFeatureLayers } from '../hooks/useFeatureLayers';
import { useMapFullscreen } from '../hooks/useMapFullscreen';
import MapView from '../maps/MapView';
import RoutePanel from '../components/RoutePanel';
import Icon from '../components/Icon';
import { CATEGORY_COLOURS, LABEL_FILTER_CATEGORIES, categoryLabel, categoryOf, kindLabel } from '../search/categories';
import { GpsStartupPrompt } from '../components/GpsStatus';
import MeasurePanel from '../components/MeasurePanel';
import NavigationView from '../components/NavigationView';
import { pickOfflineArea, rememberArea, usableMaps } from '../offline/offlineStart';
import { formatDistance } from '../maps/geo';

const VIEW_OPTIONS = [
  { id: 'default', label: 'Default', note: 'Streets, places, landmarks' },
  { id: 'satellite', label: 'Satellite', note: 'Imagery of the Earth from space' },
  { id: 'terrain', label: 'Terrain', note: 'Hill shading + elevation' },
  { id: 'transit', label: 'Transit', note: 'Rail, metro, stations, stops' },
];

/** Details of a business / landmark / place tapped on the map (from the vector data). */
function PlaceCard({ place, onClose, onSave, onDirections }) {
  const category = place.layer === 'pois' ? categoryOf('pois', place.kind) : place.layer === 'roads' ? 'streets' : 'places';
  const colour = CATEGORY_COLOURS[category]?.dot || '#6b717b';
  return (
    <div className="place-card" role="dialog" aria-label={place.name}>
      <div className="place-card-head">
        <span className="place-card-dot" style={{ background: colour }} aria-hidden="true" />
        <div className="place-card-title">
          <strong>{place.name}</strong>
          <span className="muted small">
            {kindLabel(place.kindDetail && place.layer === 'roads' ? place.kind : place.kind)} · {place.layer === 'pois' && category === 'places' ? 'Landmark' : categoryLabel(category)}
          </span>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
          <Icon name="close" size={16} />
        </button>
      </div>
      <p className="muted tiny">
        {place.lat.toFixed(5)}, {place.lng.toFixed(5)} · OpenStreetMap data (no address or opening hours in the offline data)
      </p>
      <div className="place-card-actions">
        <button type="button" className="btn btn-sm btn-primary" onClick={onDirections}>
          <Icon name="route" size={14} /> Directions
        </button>
        <button type="button" className="btn btn-sm" onClick={onSave}>
          <Icon name="pin" size={14} /> Save place
        </button>
      </div>
    </div>
  );
}

function LayerControl({ open, setOpen, provider, providers, setProviderId, overlays, setOverlays, layerCount, mapView, setMapView, poiFilter, setPoiFilter }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open, setOpen]);
  return (
    <div className="ctrl-anchor" ref={ref}>
      <button
        type="button"
        className={`layers-btn ${open ? 'on' : ''}`}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        title="Map view, labels and base map"
        aria-label="Layers"
      >
        <span className={`layers-thumb view-${mapView}`} aria-hidden="true">
          <span className="view-swatch" />
        </span>
        <Icon name="layers" size={16} />
        <span className="layers-label">Layers</span>
        <Icon name="chevronDown" size={14} />
      </button>
      {open && (
        <div className="ctrl-popover" role="dialog" aria-label="Map layers">
          <fieldset>
            <legend>Map view</legend>
            <div className="view-picker" role="radiogroup" aria-label="Map view">
              {VIEW_OPTIONS.map((v) => (
                <label key={v.id} className={`view-option view-${v.id} ${mapView === v.id ? 'active' : ''}`}>
                  <input type="radio" name="map-view" value={v.id} checked={mapView === v.id} onChange={() => setMapView(v.id)} />
                  <span className="view-swatch" aria-hidden="true" />
                  <span className="view-name">{v.label}</span>
                  <small>{v.note}</small>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Business and landmark labels</legend>
            <div className="label-filter">
              {LABEL_FILTER_CATEGORIES.map((c) => (
                <label key={c} className={`label-chip ${poiFilter.includes(c) ? 'on' : ''}`}>
                  <input
                    type="checkbox"
                    checked={poiFilter.includes(c)}
                    onChange={(e) => setPoiFilter(e.target.checked ? [...poiFilter, c] : poiFilter.filter((x) => x !== c))}
                  />
                  <span className="label-chip-dot" style={{ background: CATEGORY_COLOURS[c].dot }} aria-hidden="true" />
                  {c === 'places' ? 'Landmarks' : categoryLabel(c)}
                </label>
              ))}
            </div>
            <div className="label-filter-actions">
              <button type="button" className="link-btn" onClick={() => setPoiFilter(LABEL_FILTER_CATEGORIES)}>
                All
              </button>
              <button type="button" className="link-btn" onClick={() => setPoiFilter([])}>
                None
              </button>
            </div>
          </fieldset>
          <fieldset disabled={mapView === 'satellite'}>
            <legend>Base map{mapView === 'satellite' ? ' (not used in Satellite view)' : ''}</legend>
            {providers.map((p) => (
              <label key={p.id} className="radio-row">
                <input type="radio" name="base" checked={provider.id === p.id} onChange={() => setProviderId(p.id)} />
                <span>
                  {p.label}
                  <small>{p.offlineAllowed ? 'Can be downloaded for offline use' : 'Online only'}</small>
                </span>
              </label>
            ))}
          </fieldset>
          <fieldset>
            <legend>Show</legend>
            {[
              ['regions', 'Downloaded areas'],
              ['places', 'Saved places'],
              ...(layerCount > 0 ? [['layers', `Imported layers & drawings (${layerCount})`]] : []),
            ].map(([key, label]) => (
              <label key={key} className="check">
                <input
                  type="checkbox"
                  checked={overlays[key]}
                  onChange={(e) => setOverlays({ ...overlays, [key]: e.target.checked })}
                />
                {label}
              </label>
            ))}
          </fieldset>
        </div>
      )}
    </div>
  );
}

export default function MapPage() {
  const { user } = useAuth();
  const { status } = useConnectivity();
  const {
    position,
    tracking,
    startTracking,
    stopTracking,
    locateOnce,
    startupPrompt,
    dismissStartupPrompt,
  } = useLocation();
  const { regions } = useRegions(user.id);
  const { locations, add } = useSavedLocations(user.id);
  const { provider, providers, setProviderId, coverage, mapView, setMapView, poiFilter, setPoiFilter } = useMapProvider();
  const [placeCard, setPlaceCard] = useState(null);
  // Measure tool: null when closed.
  const [measure, setMeasure] = useState(null);
  // Navigation mode: { route, profile, to, toLabel } while navigating.
  const [nav, setNav] = useState(null);
  const { collections } = useFeatureLayers(user.id);
  const routerLocation = useRouterLocation();
  const navigate = useNavigate();

  const [overlays, setOverlays] = useState({ regions: true, places: true, layers: true });
  const [layersOpen, setLayersOpen] = useState(false);
  const [follow, setFollow] = useState(false);
  const [addMenu, setAddMenu] = useState(false);
  const [pickMode, setPickMode] = useState(false);
  const [draft, setDraft] = useState(null); // { lat, lng, name }
  const [fitTo, setFitTo] = useState(null);
  const [highlight, setHighlight] = useState(null);
  const [toast, setToast] = useState(null);
  // directions
  const [routeOpen, setRouteOpen] = useState(false);
  const [routePick, setRoutePick] = useState(null); // 'start' | 'end' | null
  const [routePicked, setRoutePicked] = useState(null);
  const [routeView, setRouteView] = useState({ route: null, endpoints: null });
  const mapRef = useRef(null);
  const workspaceRef = useRef(null);
  const fullscreen = useMapFullscreen(workspaceRef, mapRef);

  // Downloaded areas of the active base map that contain data.
  const usable = useMemo(
    () => regions.filter((r) => r.layerId === provider.layerId && r.doneCount > 0 && r.status !== 'downloading'),
    [regions, provider.layerId]
  );

  // Sidebar "Route planner" opens the Directions panel.
  useEffect(() => {
    if (routerLocation.state?.openDirections) {
      setMeasure(null);
      setRouteOpen(true);
    }
    if (routerLocation.state?.openMeasure) {
      setRouteOpen(false);
      setMeasure({ mode: 'distance', points: [], unit: 'auto' });
    }
  }, [routerLocation.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Download page, pre-filled with the area currently on screen.
  const downloadView = () => {
    const b = mapRef.current?.getBounds();
    if (!b) return navigate('/download');
    const p = new URLSearchParams({ south: b.getSouth().toFixed(5), west: b.getWest().toFixed(5), north: b.getNorth().toFixed(5), east: b.getEast().toFixed(5) });
    return navigate(`/download?${p}`);
  };

  // Opening: a search/sidebar target, else the GPS fix, else the newest downloaded area,
  // else the server's data area.
  const focus = routerLocation.state?.focus;
  // a place picked in the search bar: red pin + its card (like Google Maps)
  const [searchPlace, setSearchPlace] = useState(null);
  useEffect(() => {
    if (!focus) return;
    const b = focus.bounds;
    const at = focus.type === 'point' ? { lat: focus.lat, lng: focus.lng } : focus.point || (focus.info && b ? { lat: (b.north + b.south) / 2, lng: (b.east + b.west) / 2 } : null);
    if (focus.type === 'point') {
      mapRef.current?.setView([focus.lat, focus.lng], focus.zoom ?? Math.max(mapRef.current.getZoom(), 17));
    } else {
      setFitTo({ ...focus.bounds });
    }
    setHighlight(at ? { ...at, label: focus.label, pin: !!focus.info } : null);
    setPlaceCard(null);
    setSearchPlace(focus.info && at ? { name: focus.label, type: focus.info.type, address: focus.info.address, ...at, bounds: b || null, at: focus.at } : null);
  }, [focus?.at]); // eslint-disable-line react-hooks/exhaustive-deps

  // GPS-first: when the first live fix of this visit arrives, centre the map on it
  // (unless the page was opened to show something else, e.g. a search result).
  const flyOnFirstFix = useRef(!focus);
  useEffect(() => {
    if (!flyOnFirstFix.current || !position || position.restored || !mapRef.current) return;
    flyOnFirstFix.current = false;
    // offline and outside every downloaded map: stay on the map (there is nothing to see there)
    if (offlineNow && picked && picked.inside === false) return;
    mapRef.current.flyTo([position.lat, position.lng], Math.max(mapRef.current.getZoom(), 16));
  }, [position]);

  // The downloaded area to open on: where you are (GPS), else the one used last, else the newest.
  const offlineMaps = useMemo(() => usableMaps(usable), [usable]);
  const picked = useMemo(() => pickOfflineArea(offlineMaps, position), [offlineMaps, position]);
  // no internet: no network / offline mode, or opened because the internet did not work at start
  const offlineNow = status === 'offline' || (Boolean(routerLocation.state?.offlineStart) && status === 'limited');
  const [activeArea, setActiveArea] = useState(null);
  const showArea = (r) => {
    setActiveArea(r.id);
    rememberArea(r.id);
    setFitTo({ ...r.bounds });
  };

  const autoFitted = useRef(false);
  const startArea = picked?.region.bounds || (provider.kind === 'vector' && coverage?.available ? coverage.bounds : null);
  useEffect(() => {
    if (autoFitted.current || focus || !startArea) return;
    // a live GPS fix inside a downloaded area: the map flies to it (above) - nothing to fit
    if (position && !position.restored && picked?.inside !== false) return;
    autoFitted.current = true;
    if (picked) setActiveArea(picked.region.id);
    setFitTo({ ...startArea });
  }, [startArea, position, focus]); // eslint-disable-line react-hooks/exhaustive-deps

  // opened because there is no internet: the chosen area, even if a live fix arrived first
  const offlineStart = routerLocation.state?.offlineStart;
  useEffect(() => {
    if (!offlineStart || !picked) return;
    setActiveArea(picked.region.id);
    if (picked.inside && position) {
      mapRef.current?.setView([position.lat, position.lng], Math.max(mapRef.current?.getZoom() || 0, 16));
      flyOnFirstFix.current = false;
    } else setFitTo({ ...picked.region.bounds });
  }, [offlineStart?.at, Boolean(picked)]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fit the map to a newly calculated route.
  useEffect(() => {
    const g = routeView.route?.geometry;
    if (!g?.length || nav) return; // while navigating the map follows you instead
    let s = 90;
    let n = -90;
    let w = 180;
    let e = -180;
    g.forEach(([lat, lng]) => {
      s = Math.min(s, lat);
      n = Math.max(n, lat);
      w = Math.min(w, lng);
      e = Math.max(e, lng);
    });
    setFitTo({ south: s, north: n, west: w, east: e });
  }, [routeView.route]);

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const locate = async () => {
    const map = mapRef.current;
    flyOnFirstFix.current = false;
    try {
      const p = await locateOnce();
      map?.flyTo([p.lat, p.lng], Math.max(map.getZoom(), 16));
    } catch {
      // Keep showing the last known position, if any; the error explains why.
      if (position && map) map.flyTo([position.lat, position.lng], Math.max(map.getZoom(), 16));
    }
  };

  const onMapClick = (latlng, _map, queryAt) => {
    if (measure) {
      setMeasure((m) => ({ ...m, points: [...m.points, [latlng.lat, latlng.lng]] }));
      return;
    }
    if (!routePick && !pickMode) {
      const f = queryAt?.(latlng);
      setPlaceCard(f ? { ...f, lat: latlng.lat, lng: latlng.lng } : null);
      return;
    }
    setPlaceCard(null);
    if (routePick) {
      setRoutePicked({ field: routePick, lat: latlng.lat, lng: latlng.lng, at: Date.now() });
      setRoutePick(null);
      return;
    }
    if (!pickMode) return;
    setDraft({ lat: latlng.lat, lng: latlng.lng, name: '' });
    setPickMode(false);
  };

  const addAtMyLocation = async () => {
    setAddMenu(false);
    try {
      const p = await locateOnce();
      setDraft({ lat: p.lat, lng: p.lng, name: '' });
    } catch {
      setToast('No GPS position available. Allow location access or pick the place on the map.');
    }
  };

  const submitDraft = async (e) => {
    e.preventDefault();
    if (!draft?.name.trim()) return;
    await add({ name: draft.name, latitude: draft.lat, longitude: draft.lng });
    setDraft(null);
    setToast(status === 'online' ? 'Place saved' : 'Place saved on this device - it will sync when you are online');
  };

  const closeRoute = () => {
    setRouteOpen(false);
    setRoutePick(null);
    setRouteView({ route: null, endpoints: null });
  };

  return (
    <div
      className={`map-workspace ${fullscreen.active ? 'is-fullscreen' : ''} ${
        fullscreen.mode === 'pseudo' ? 'map-pseudo-fullscreen' : ''
      }`}
      ref={workspaceRef}
    >
      <MapView
        className="map-full"
        view={mapView}
        measure={measure}
        follow={(follow || Boolean(nav)) && tracking}
        places={overlays.places ? locations : []}
        regions={overlays.regions ? regions : []}
        featureCollections={overlays.layers ? collections : []}
        fitTo={fitTo}
        highlight={highlight}
        route={routeView.route}
        endpoints={routeOpen ? routeView.endpoints : null}
        showLocateButton={false}
        onReady={(m) => (mapRef.current = m)}
        onClick={onMapClick}
        onDownloadArea={downloadView}
      >
        {/* top-left: add a place, directions */}
        {nav && (
          <NavigationView
            userId={user.id}
            nav={nav}
            onRoute={(r) => setRouteView((v) => ({ ...v, route: r }))}
            onStop={() => {
              // back to the route planned in Directions (the panel still shows it)
              setRouteView((v) => ({ ...v, route: nav.route }));
              setNav(null);
              setRouteOpen(true);
            }}
          />
        )}
        <div className={`map-ctrl map-ctrl-tools ${nav ? 'hidden-while-nav' : ''}`}>
          <div className="map-search-row">
            <SearchBox variant="map" />
            <button
              type="button"
              className={`btn btn-primary map-directions-btn ${routeOpen ? 'on' : ''}`}
              onClick={() => {
                setMeasure(null);
                if (routeOpen) closeRoute();
                else setRouteOpen(true);
              }}
              aria-expanded={routeOpen}
            >
              <Icon name="directions" size={20} /> <span className="ctrl-label">Directions</span>
            </button>
          </div>
          {offlineNow && (offlineMaps.length > 1 || (picked?.inside === false && position)) && !routeOpen && !measure && (
            <div className="offline-areas" role="region" aria-label="Your downloaded maps">
              {picked?.inside === false && position && (
                <p className="offline-areas-note">
                  You are {formatDistance(picked.meters)} outside your offline maps. The nearest is {picked.region.name}.
                </p>
              )}
              {offlineMaps.length > 1 && (
                <div className="offline-areas-chips">
                  {offlineMaps.map((r) => (
                    <button key={r.id} type="button" className={activeArea === r.id ? 'on' : ''} onClick={() => showArea(r)} aria-pressed={activeArea === r.id}>
                      {r.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {measure && <MeasurePanel state={measure} setState={setMeasure} route={routeView.route} onClose={() => setMeasure(null)} />}
          {addMenu && (
            <div className="ctrl-popover ctrl-menu">
              <button type="button" onClick={addAtMyLocation}>
                <Icon name="crosshair" size={16} /> At my current location
              </button>
              <button
                type="button"
                onClick={() => {
                  setAddMenu(false);
                  setPickMode(true);
                }}
              >
                <Icon name="pin" size={16} /> Pick a point on the map
              </button>
            </div>
          )}
          {draft && (
            <form className="ctrl-popover place-form" onSubmit={submitDraft}>
              <label className="field">
                <span>Name</span>
                <input
                  autoFocus
                  maxLength={100}
                  placeholder="e.g. Home, Camp site"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </label>
              <p className="mono small muted">
                {formatCoord(draft.lat, 5)}, {formatCoord(draft.lng, 5)}
              </p>
              <div className="row">
                <button className="btn btn-primary btn-sm" disabled={!draft.name.trim()}>
                  Save
                </button>
                <button type="button" className="btn btn-sm" onClick={() => setDraft(null)}>
                  Cancel
                </button>
              </div>
            </form>
          )}
          {routeOpen && (
            <RoutePanel
              initialEnd={routerLocation.state?.directionsTo || null}
              // phones: no keyboard on open, so the panel starts at the top with both fields in view
              autoFocusEnd={!window.matchMedia?.('(max-width: 820px)').matches}
              onStartNavigation={(n) => {
                setNav(n);
                setRouteView((v) => ({ ...v, route: n.route }));
                setFollow(true);
                if (position && mapRef.current) mapRef.current.setView([position.lat, position.lng], Math.max(mapRef.current.getZoom(), 17));
                setPlaceCard(null);
              }}
              userId={user.id}
              pick={routePick}
              setPick={setRoutePick}
              picked={routePicked}
              onResult={setRouteView}
              onFocusPoint={(p) => mapRef.current?.setView([p.lat, p.lng], Math.max(mapRef.current.getZoom(), 17))}
              onClose={closeRoute}
            />
          )}
        </div>

        {(pickMode || routePick) && (
          <div className="map-hint">
            {routePick ? `Click the map to set the ${routePick === 'start' ? 'start' : 'destination'}` : 'Click the map to place it'}{' '}
            <button
              type="button"
              className="text-btn on-dark"
              onClick={() => {
                setPickMode(false);
                setRoutePick(null);
              }}
            >
              Cancel
            </button>
          </div>
        )}

        {/* right rail: compass, zoom, location, tools */}
        <div className={`map-rail ${nav ? 'hidden-while-nav' : ''}`}>
          <span className="compass" role="img" aria-label="North is up" title="North is up (the map is always shown north-up)">
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              <path d="M12 3 15 12h-6z" fill="#e5484d" />
              <path d="M12 21 9 12h6z" fill="currentColor" opacity="0.55" />
            </svg>
            <span>N</span>
          </span>
          <div className="rail-group">
            <button type="button" className="ctrl-btn" onClick={() => mapRef.current?.zoomIn()} title="Zoom in" aria-label="Zoom in">
              <Icon name="plus" size={18} />
            </button>
            <button type="button" className="ctrl-btn" onClick={() => mapRef.current?.zoomOut()} title="Zoom out" aria-label="Zoom out">
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                <path d="M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
          </div>
          <div className="rail-group">
            <button type="button" className="ctrl-btn accent" onClick={locate} title="Locate me" aria-label="Locate me">
              <Icon name="crosshair" size={18} />
            </button>
            <button
              type="button"
              className={`ctrl-btn ${tracking ? 'on gps' : ''}`}
              onClick={tracking ? stopTracking : startTracking}
              title={tracking ? 'Stop tracking' : 'Start tracking'}
              aria-label={tracking ? 'Stop tracking' : 'Start tracking'}
              aria-pressed={tracking}
            >
              <Icon name={tracking ? 'stop' : 'play'} size={14} />
            </button>
            <button
              type="button"
              className={`ctrl-btn ${follow ? 'on' : ''}`}
              onClick={() => setFollow((f) => !f)}
              disabled={!tracking}
              title="Keep the map centred on me"
              aria-label="Follow my position"
              aria-pressed={follow}
            >
              <Icon name="navigation" size={16} />
            </button>
          </div>
          <div className="rail-group">
            <button
              type="button"
              className={`ctrl-btn ${measure ? 'on' : ''}`}
              onClick={() => {
                setPlaceCard(null);
                // one tool panel at a time (they share the bottom sheet on phones); the route line stays
                setRouteOpen(false);
                setRoutePick(null);
                setMeasure((m) => (m ? null : { mode: 'distance', points: [], unit: 'auto' }));
              }}
              aria-expanded={Boolean(measure)}
              title="Measure distance and area"
              aria-label="Measure"
            >
              <Icon name="ruler" size={17} />
            </button>
            <button
              type="button"
              className={`ctrl-btn ${addMenu || pickMode || draft ? 'on' : ''}`}
              onClick={() => {
                setPickMode(false);
                setDraft(null);
                setAddMenu((o) => !o);
              }}
              aria-expanded={addMenu}
              title="Add a place"
              aria-label="Add place"
            >
              <Icon name="pin" size={17} />
            </button>
            <button
              type="button"
              className={`ctrl-btn ${fullscreen.active ? 'on' : ''}`}
              onClick={fullscreen.toggle}
              title={fullscreen.active ? 'Exit full screen' : 'Full screen'}
              aria-label={fullscreen.active ? 'Exit full screen' : 'Full screen'}
              aria-pressed={fullscreen.active}
            >
              <Icon name={fullscreen.active ? 'shrink' : 'expand'} size={17} />
            </button>
          </div>
        </div>

        {/* bottom-left: layers; bottom-right: download this area */}
        <div className={`map-ctrl map-ctrl-layers ${nav ? 'hidden-while-nav' : ''}`}>
          <LayerControl
            open={layersOpen}
            setOpen={setLayersOpen}
            provider={provider}
            providers={providers}
            setProviderId={setProviderId}
            overlays={overlays}
            setOverlays={setOverlays}
            layerCount={collections.length}
            mapView={mapView}
            setMapView={setMapView}
            poiFilter={poiFilter}
            setPoiFilter={setPoiFilter}
          />
        </div>

        {/* bottom-left: GPS read-out */}
        {placeCard && (
          <PlaceCard
            place={placeCard}
            onClose={() => setPlaceCard(null)}
            onSave={async () => {
              await add({ name: placeCard.name.slice(0, 100), latitude: placeCard.lat, longitude: placeCard.lng });
              setToast(status === 'online' ? `Saved “${placeCard.name}”` : `Saved “${placeCard.name}” on this device - it will sync when you are online`);
              setPlaceCard(null);
            }}
            onDirections={() => {
              setRouteOpen(true);
              setRoutePicked({ field: 'end', lat: placeCard.lat, lng: placeCard.lng, label: placeCard.name, at: Date.now() });
              setPlaceCard(null);
            }}
          />
        )}
        {searchPlace && !routeOpen && !nav && !placeCard && (
          <SearchPlaceCard
            place={searchPlace}
            online={status !== 'offline'}
            onClose={() => {
              setSearchPlace(null);
              setHighlight(null);
            }}
            onDirections={(p) => {
              setSearchPlace(null);
              setHighlight(null);
              setMeasure(null);
              setRouteOpen(true);
              setRoutePicked({ field: 'end', lat: p.lat, lng: p.lng, label: p.name, autoRoute: true, at: Date.now() });
            }}
            onSave={async (p) => {
              await add({ name: p.name.slice(0, 100), latitude: p.lat, longitude: p.lng });
              setToast(status === 'online' ? `Saved “${p.name}”` : `Saved “${p.name}” on this device - it will sync when you are online`);
              return true;
            }}
          />
        )}
        {/* GPS read-out card (Last known location / Live GPS): paused for now */}
        {startupPrompt && (
          <GpsStartupPrompt
            onAllow={() => {
              flyOnFirstFix.current = true;
              startTracking();
            }}
            onDismiss={dismissStartupPrompt}
          />
        )}

        {toast && (
          <div className="map-toast" role="status">
            {toast}
          </div>
        )}
      </MapView>
    </div>
  );
}
