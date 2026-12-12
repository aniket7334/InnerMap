// InnerMap Earth - the start screen: a CesiumJS globe in space, in the style of a desktop
// Earth viewer (menu bar, search + tool bar, map-style thumbnail, camera controls).
//  - Imagery: built-in Natural Earth II (bundled, public domain, offline) under the licensed
//    satellite source (SATELLITE_SOURCE; stored satellite packs are used offline), or local /
//    OpenStreetMap imagery when chosen.
//  - Detail: Inner Map's OpenStreetMap vector data - roads and names over the imagery, or the
//    full map - from downloaded tiles when offline.
//  - Overlays: saved places, imported layers, downloaded areas, live GPS.
//  - Works for signed-out visitors too (online search; saving needs an account).
// No Cesium ion, no Google services, no CDN.
import '../globe/cesiumBase';
import {
  Viewer,
  ImageryLayer,
  TileMapServiceImageryProvider,
  OpenStreetMapImageryProvider,
  UrlTemplateImageryProvider,
  EllipsoidTerrainProvider,
  CesiumTerrainProvider,
  CustomDataSource,
  Credit,
  Color,
  Rectangle,
  Cartesian2,
  Cartesian3,
  Cartographic,
  Matrix4,
  Transforms,
  Math as CesiumMath,
  ArcType,
  PolylineOutlineMaterialProperty,
  CallbackProperty,
  Ellipsoid,
  EllipsoidalOccluder,
  HorizontalOrigin,
  LabelStyle,
  NearFarScalar,
  VerticalOrigin,
  HeightReference,
  buildModuleUrl,
  BoundingSphere,
  HeadingPitchRange,
} from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import '../styles/earth.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useLocation as useRouterLocation } from 'react-router-dom';
import { useAuth } from '../hooks/AuthContext';
import { useConnectivity } from '../hooks/ConnectivityContext';
import { useLocation } from '../hooks/LocationContext';
import { useMapProvider } from '../hooks/ProviderContext';
import { useTypography } from '../hooks/TypographyContext';
import { useRegions } from '../hooks/useRegions';
import { useSavedLocations } from '../hooks/useSavedLocations';
import { useFeatureLayers } from '../hooks/useFeatureLayers';
import { PROVIDERS, SATELLITE_SOURCE, HIRES_IMAGERY_SOURCE, TRAFFIC_SOURCE, HILLSHADE_SOURCE } from '../maps/providers';
import { terrariumTerrain } from '../globe/TerrariumTerrainProvider';
import { TransitImageryProvider } from '../globe/TransitImageryProvider';
import { WorldMapImageryProvider, loadWorldCountries } from '../globe/WorldMapImageryProvider';
import { loadWorldLabels, createWorldLabels } from '../globe/worldLabels';
import { createLocalLabels } from '../globe/localLabels';
import { nearestCity } from '../globe/exploreSearch';
import { distanceMeters } from '../maps/geo';
import { createPhotoMarkers, fetchPlacePhotos, loadWorldPhotos, mergePhotos, searchKey, viewRadiusKm, worldPhotosInView, PHOTOS_MAX_HEIGHT } from '../globe/placePhotos';
import PhotoGallery, { PhotoStrip } from '../components/EarthPhotos';
import EarthSettings, { detailPreset } from '../components/EarthSettings';
import { labelFont } from '../typography/typographyConfig';
import { VectorImageryProvider } from '../globe/VectorImageryProvider';
import { SatelliteImageryProvider } from '../globe/SatelliteImageryProvider';
import { fillFeatures, fillPlaces, fillRegions, createUserEntities, updateUserEntities, setUserTrail } from '../globe/globeEntities';
import { getGlobeOfflineStatus, makeGlobeAvailableOffline, removeGlobeOffline } from '../globe/globeOffline';
import SearchBox from '../components/SearchBox';
import SearchPlaceCard from '../components/SearchPlaceCard';
import { askSignIn } from '../components/SignInPrompt';
import EarthExplore from '../components/EarthExplore';
import MobileBottomNav from '../components/MobileBottomNav';
import NavigationView from '../components/NavigationView';
import { OfflineModeToggle } from '../components/ConnectionNotice';
import { splashState, MIN_SHOW_MS, splashSeen, rememberEarthView, lastEarthView } from '../components/splashState';
import Icon from '../components/Icon';

const WALK_BLUE = Color.fromCssColorString('#1a73e8');
const WALK_GREY = Color.fromCssColorString('#9aa5b1');
import { formatBytes } from '../offline/storage';
import { confirmDialog } from '../components/ConfirmDialog';

const VECTOR = PROVIDERS.find((p) => p.kind === 'vector');
// the server's optional globe datasets (an absolute address in the Android app, where '/' is the app itself)
const GLOBE_DATA_URL = import.meta.env.VITE_GLOBE_DATA_URL || '/globe-data';
const IMAGERY = {
  satellite: `Satellite - ${SATELLITE_SOURCE.label}`,
  naturalEarth: 'Natural Earth (built-in, offline)',
  local: 'Local imagery (Inner Map server)',
  osm: 'Inner Map Online',
};
const STYLES = [
  { id: 'labels', label: 'Satellite with labels', note: 'Names of countries, cities and places, plus streets where map data exists' },
  { id: 'clean', label: 'Satellite only', note: 'Imagery without names' },
  { id: 'map', label: 'Map', note: 'The Inner Map street map' },
];
// Map settings remembered on this device (type, details, visuals).
const BASEMAP_KEY = 'innermap.earth.basemap';
function readBasemap() {
  try {
    return JSON.parse(localStorage.getItem(BASEMAP_KEY)) || {};
  } catch {
    return {};
  }
}
const formatRouteTime = (sec) => {
  const m = Math.round(sec / 60);
  return m < 60 ? `${Math.max(1, m)} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

/** Map pin with a number (search results) as an image for the globe. */
const pinCache = new Map();
function numberedPin(n, color, big) {
  const key = `${n}|${color}|${big}`;
  if (!pinCache.has(key)) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="46" viewBox="0 0 36 46"><path d="M18 45C18 45 34 28 34 17A16 16 0 0 0 2 17C2 28 18 45 18 45z" fill="${color}" stroke="#fff" stroke-width="2.5"/>${
      n === '' ? '<circle cx="18" cy="17" r="6" fill="#fff"/>' : `<text x="18" y="22.5" font-family="Arial, sans-serif" font-size="15" font-weight="700" fill="#fff" text-anchor="middle">${n}</text>`
    }</svg>`;
    pinCache.set(key, `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`);
  }
  return pinCache.get(key);
}

const PHOTOS_KEY = 'innermap.earth.photos';
function readPhotosSetting() {
  try {
    return localStorage.getItem(PHOTOS_KEY) === 'on';
  } catch {
    return false;
  }
}
const START = { lng: 78.9, lat: 21 }; // whole-Earth view over South Asia when no GPS position is known

function rect(b) {
  return Rectangle.fromDegrees(b.west, b.south, b.east, b.north);
}

function unionBounds(list) {
  const valid = list.filter(Boolean);
  if (!valid.length) return null;
  return valid.reduce((a, b) => ({
    west: Math.min(a.west, b.west),
    south: Math.min(a.south, b.south),
    east: Math.max(a.east, b.east),
    north: Math.max(a.north, b.north),
  }));
}

/**
 * Camera height that shows the whole Earth with a margin on this screen: on a tall, narrow phone
 * the width is the limit, so the camera has to be further out than on a wide desktop.
 */
function wholeEarthHeight(viewer) {
  const R = 6371000;
  const f = viewer?.camera.frustum;
  if (!f?.fovy || !f.aspectRatio) return 14500000;
  const fovx = 2 * Math.atan(Math.tan(f.fovy / 2) * f.aspectRatio);
  const half = (Math.min(fovx, f.fovy) / 2) * 0.82;
  return Math.max(14500000, R / Math.sin(half) - R);
}

function formatAltitude(m) {
  if (m == null) return '–';
  if (m >= 10000) return `${Math.round(m / 1000).toLocaleString()} km`;
  if (m >= 1000) return `${(m / 1000).toFixed(1)} km`;
  return `${Math.round(m)} m`;
}

/** Menu bar entry with a drop-down list. items: { label, onClick, href, checked, disabled, sep, hint } */
function MenuButton({ id, label, items, openId, setOpenId }) {
  const open = openId === id;
  return (
    <div className="earth-menu">
      <button
        type="button"
        className={open ? 'open' : ''}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpenId(open ? null : id)}
        onMouseEnter={() => openId && setOpenId(id)}
      >
        {label}
      </button>
      {open && (
        <div className="earth-menu-list" role="menu">
          {items.map((it, i) =>
            it.sep ? (
              <hr key={`sep-${i}`} />
            ) : (
              <button
                key={it.label}
                type="button"
                role={it.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
                aria-checked={it.checked}
                disabled={it.disabled}
                onClick={() => {
                  setOpenId(null);
                  it.onClick?.();
                }}
              >
                <span className="earth-menu-check" aria-hidden="true">
                  {it.checked ? '✓' : ''}
                </span>
                <span className="earth-menu-label">{it.label}</span>
                {it.hint && <span className="earth-menu-hint">{it.hint}</span>}
              </button>
            )
          )}
        </div>
      )}
    </div>
  );
}

function ToolButton({ icon, label, onClick, active, disabled, ...rest }) {
  return (
    <button type="button" className={`earth-tool ${active ? 'on' : ''}`} onClick={onClick} title={label} aria-label={label} aria-pressed={active} disabled={disabled} {...rest}>
      <Icon name={icon} size={20} />
    </button>
  );
}

export default function GlobePage() {
  const { user, logout } = useAuth();
  const uid = user?.id;
  const navigate = useNavigate();
  const routerLocation = useRouterLocation();
  const { status } = useConnectivity();
  const { position, tracking, startTracking, stopTracking, locateOnce, fixStatus, quality, approximate } = useLocation();
  const { coverage } = useMapProvider();
  const { settings: typography, mapLabelKey } = useTypography();
  const typographyRef = useRef(typography);
  typographyRef.current = typography;
  const { regions } = useRegions(uid);
  const { locations, add } = useSavedLocations(uid);
  const { collections } = useFeatureLayers(uid);

  const pageRef = useRef(null);
  const containerRef = useRef(null);
  const viewerRef = useRef(null);
  // false on phone graphics chips that draw the ground atmosphere black (see the viewer set-up)
  const groundHazeOk = useRef(true);
  const [creditsOpen, setCreditsOpen] = useState(false); // phones: map credits shown on tap
  const sourcesRef = useRef({});
  const userEntitiesRef = useRef(null);
  const baseLayerRef = useRef(null);
  const introDone = useRef(false);
  // Loading screen: 'show' until the first imagery is on screen, then 'leaving' (fade + fly-in), then 'gone'.
  // back from another tab (the loading screen was already seen this app start): no loading screen
  const [quickStart] = useState(splashSeen);
  const [splash, setSplash] = useState(quickStart ? 'gone' : 'show');

  const [ready, setReady] = useState(false);
  const [error, setError] = useState(null);
  const [toast, setToast] = useState(null);
  const [globeData, setGlobeData] = useState({ imagery: { available: false }, terrain: { available: false } });
  const [base, setBase] = useState(() => (SATELLITE_SOURCE ? 'satellite' : 'naturalEarth'));
  const savedBasemap = useRef(null);
  if (!savedBasemap.current) savedBasemap.current = readBasemap();
  const sb = savedBasemap.current;
  // The Earth always opens as a satellite globe when online: the "Map" type can be chosen any
  // time, but it is not kept for the next start (the satellite details - with or without names -
  // are). Offline it is a map anyway (satellite needs internet).
  const [mapStyle, setMapStyle] = useState(sb.style === 'clean' ? 'clean' : sb.style === 'map' && sb.names === false ? 'clean' : 'labels');
  const [detail, setDetail] = useState(['clean', 'exploration', 'everything', 'custom'].includes(sb.detail) ? sb.detail : 'everything');
  const [namesPref, setNamesPref] = useState(sb.names ?? true); // names on satellite (kept while the map type shows)
  const [showPlaces, setShowPlaces] = useState(sb.places ?? true);
  const [showLayers, setShowLayers] = useState(sb.layers ?? true);
  const [showRegions, setShowRegions] = useState(sb.regions ?? true);
  const [showGrid, setShowGrid] = useState(sb.grid ?? false);
  const [showSky, setShowSky] = useState(sb.sky ?? true);
  const [terrainOn, setTerrainOn] = useState(sb.relief ?? false); // Terrain view: 3D relief + shading
  const [showTransit, setShowTransit] = useState(sb.transit ?? false);
  const [showTraffic, setShowTraffic] = useState(Boolean(TRAFFIC_SOURCE) && (sb.traffic ?? false));
  const [follow, setFollow] = useState(false);
  // turn-by-turn navigation on the Earth: { route, profile, to, toLabel }
  const [nav, setNav] = useState(null);
  const [offline, setOffline] = useState({ supported: true, ready: false });
  const [caching, setCaching] = useState(null); // { done, total }
  const [menu, setMenu] = useState(null); // open menu id
  const [styleOpen, setStyleOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [dialog, setDialog] = useState(null); // 'help' | 'about' | { type: 'placemark', lat, lng }
  const [placeName, setPlaceName] = useState('');
  const [camera, setCamera] = useState({ lat: null, lng: null, height: null, heading: 0, pitch: -90 });
  const [mobileMenu, setMobileMenu] = useState(false);
  const touchHelp = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
  // Photos layer: famous places with photos (Wikidata + Wikimedia Commons, online only).
  const [showPhotos, setShowPhotos] = useState(readPhotosSetting);
  const [photos, setPhotos] = useState([]);
  const [photosState, setPhotosState] = useState({ status: 'idle' }); // idle | far | loading | ready | error | offline
  const [viewing, setViewing] = useState(null); // photo open in the viewer
  const [photoRetry, setPhotoRetry] = useState(0);
  const photoLayerRef = useRef(null);
  const photoMarkersRef = useRef(null);

  const online = status !== 'offline';
  const serverReachable = status === 'online';
  // Offline (no connection or offline mode) the Earth shows the street map: satellite imagery
  // needs internet, the map comes from this device's downloaded areas. The saved choice is kept
  // and comes back when online.
  const viewStyle = online ? mapStyle : 'map';

  const vectorRegions = useMemo(() => regions.filter((r) => r.layerId === VECTOR?.layerId && r.doneCount > 0), [regions]);
  // Every area with street data: the server's cities, else this device's downloads.
  const detailAreas = useMemo(
    () =>
      coverage?.available
        ? (coverage.areas?.length ? coverage.areas.map((a) => a.bounds) : [coverage.bounds])
        : vectorRegions.map((r) => r.bounds),
    [coverage, vectorRegions]
  );
  const detailBounds = useMemo(() => (detailAreas.length ? unionBounds(detailAreas) : null), [detailAreas]);

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  // Close menus with Escape / outside click.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setMenu(null);
        setStyleOpen(false);
        setAccountOpen(false);
        setMobileMenu(false);
      }
    };
    const onDown = (e) => {
      if (!e.target.closest?.('.earth-menu, .earth-account, .earth-style, .earth-settings, [data-settings-toggle], .earth-mobile-menu, .earth-hamburger')) {
        setMenu(null);
        setAccountOpen(false);
        setStyleOpen(false);
        setMobileMenu(false);
      }
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, []);

  // ------------------------------------------------------------ viewer setup
  useEffect(() => {
    let viewer;
    try {
      viewer = new Viewer(containerRef.current, {
        baseLayer: false, // we add our own layers; the default (Bing via Cesium ion) is never used
        baseLayerPicker: false,
        geocoder: false, // the default geocoder is a Cesium ion service
        homeButton: false,
        sceneModePicker: false,
        navigationHelpButton: false,
        animation: false,
        timeline: false,
        fullscreenButton: false,
        infoBox: true,
        selectionIndicator: true,
        terrainProvider: new EllipsoidTerrainProvider(),
        showRenderLoopErrors: false, // we show our own, clearer message (below)
        requestRenderMode: true, // only redraw when something changes (saves battery)
        // No 4x multisampling: it multiplies the graphics memory of every frame. On laptops with
        // shared (integrated) graphics and little free memory the browser then cannot create, or
        // later takes away, the 3D surface - and the globe stays blank.
        msaaSamples: 1,
        maximumRenderTimeChange: Infinity,
      });
    } catch (err) {
      setError({
        text: `The 3D Earth could not start: ${err.message}. The graphics memory may be full - close other tabs or windows showing 3D maps, games or videos (and other copies of InnerMap), then reload. If it keeps happening, check that hardware acceleration is on in the browser settings.`,
        reload: true,
      });
      return undefined;
    }
    const scene = viewer.scene;
    // Phones and tablets: many mobile graphics chips lack full-precision maths in pixel shaders,
    // which Cesium's logarithmic depth buffer needs - the Earth's surface then disappears when
    // zoomed out (only the names stay). Use the standard depth buffer there, and skip the
    // high-dynamic-range pass (less graphics memory, fewer driver problems).
    try {
      const gl = scene.context._gl;
      const hp = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
      const touch = window.matchMedia?.('(pointer: coarse)').matches;
      if (touch || !hp || hp.precision < 23) {
        scene.logarithmicDepthBuffer = false;
        scene.highDynamicRange = false;
      }
      // Phone graphics chips (seen on an Adreno 619) draw Cesium's ground atmosphere - the haze
      // over the land - as solid black while the whole Earth is in view; close up it fades out,
      // so only the zoomed-out globe went black. Phones get the clean globe without that haze
      // (the glow at the Earth's edge and the stars stay).
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const gpu = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
      if (touch || /adreno|mali|powervr|apple gpu|immortalis|xclipse/i.test(gpu)) groundHazeOk.current = false;
    } catch {
      /* keep Cesium's defaults */
    }
    // The browser can take the graphics memory back at any time (low memory, driver reset): the
    // canvas then goes blank. Say so and offer a reload, instead of leaving an empty screen.
    let contextLost = false;
    const LOST = {
      text: 'The 3D Earth lost its graphics memory (the computer is low on memory, or the graphics driver restarted), so it cannot be drawn. Close other tabs with 3D maps, games or videos, then reload.',
      reload: true,
    };
    const onContextLost = (e) => {
      e.preventDefault();
      contextLost = true;
      setError(LOST);
    };
    scene.canvas.addEventListener('webglcontextlost', onContextLost);
    // Cesium builds the globe surface in web workers served from /cesium. If a deployment lacks
    // those files, rendering stops with an unhelpful "[object Object]": say what is wrong instead.
    let filesMissing = false;
    const MISSING = 'The 3D Earth files (/cesium) are missing from this website, so the globe cannot be drawn. The site needs to be rebuilt with the Cesium files included.';
    const stopRenderError = scene.renderError.addEventListener((_s, err) => {
      // after a lost graphics context Cesium fails in odd ways: keep the clear message
      if (contextLost || scene.context?._gl?.isContextLost?.()) return setError(LOST);
      setError(filesMissing ? MISSING : { text: `The 3D Earth stopped drawing: ${err?.message || 'a background task failed'}. Reload the page to try again.`, reload: true });
    });
    fetch(buildModuleUrl('Workers/createVerticesFromHeightmap.js'), { method: 'HEAD', cache: 'no-store' })
      .then((r) => {
        const type = r.headers.get('content-type') || '';
        if (!r.ok || type.includes('text/html')) {
          filesMissing = true;
          setError(MISSING);
        }
      })
      .catch(() => {}); // offline: the cached copy (if any) is used
    // Space look: stars, atmosphere glow, no day/night shading (whole Earth evenly lit).
    scene.globe.enableLighting = false;
    scene.globe.showGroundAtmosphere = groundHazeOk.current;
    if (scene.skyAtmosphere) scene.skyAtmosphere.show = true;
    if (scene.skyBox) scene.skyBox.show = true;
    scene.backgroundColor = Color.BLACK;
    scene.globe.baseColor = Color.fromCssColorString('#0b1a2e');
    scene.screenSpaceCameraController.enableCollisionDetection = true;
    const stopTileListener = scene.globe.tileLoadProgressEvent.addEventListener(() => scene.requestRender());

    // Natural Earth is always there underneath: the whole planet works offline.
    viewer.imageryLayers.add(
      ImageryLayer.fromProviderAsync(TileMapServiceImageryProvider.fromUrl(buildModuleUrl('Assets/Textures/NaturalEarthII'))),
      0
    );

    const sources = {
      regions: new CustomDataSource('downloaded-areas'),
      layers: new CustomDataSource('layers'),
      places: new CustomDataSource('places'),
      explore: new CustomDataSource('explore-results'),
      exploreRoute: new CustomDataSource('explore-route'),
      user: new CustomDataSource('my-location'),
      searchPin: new CustomDataSource('search-pin'),
    };
    Object.values(sources).forEach((ds) => viewer.dataSources.add(ds));
    sourcesRef.current = sources;
    userEntitiesRef.current = createUserEntities(sources.user);

    // Camera read-out (centre, altitude) and the compass heading.
    viewer.camera.percentageChanged = 0.01;
    const update = () => {
      const c = viewer.camera;
      const canvas = scene.canvas;
      const ray = c.getPickRay(new Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2));
      const hit = ray ? scene.globe.pick(ray, scene) : undefined;
      let carto = hit ? Cartographic.fromCartesian(hit) : null;
      // the globe's tiles may not be loaded yet (phones: the first camera move comes before them), and
      // the camera then stays still, so nothing would ask again: looking down, the point under the
      // camera is the centre (weather, photos, placemark need it). Tilted towards the sky: stays null.
      if (!carto && c.pitch < CesiumMath.toRadians(-60)) carto = c.positionCartographic;
      setCamera({
        lat: carto ? CesiumMath.toDegrees(carto.latitude) : null,
        lng: carto ? CesiumMath.toDegrees(carto.longitude) : null,
        height: c.positionCartographic.height,
        heading: CesiumMath.toDegrees(c.heading),
        pitch: CesiumMath.toDegrees(c.pitch),
      });
    };
    const stopChanged = viewer.camera.changed.addEventListener(update);
    const stopMoveEnd = viewer.camera.moveEnd.addEventListener(update);

    viewerRef.current = viewer;
    window.__innerMapGlobe = viewer; // diagnostics in the browser console
    setReady(true);
    return () => {
      viewerRef.current = null;
      setReady(false);
      stopTileListener();
      stopRenderError();
      scene.canvas.removeEventListener('webglcontextlost', onContextLost);
      stopChanged();
      stopMoveEnd();
      if (!viewer.isDestroyed()) {
        // only a view the user has seen (not the default one of a globe closed before it was shown,
        // e.g. React's development double start)
        const p = introDone.current ? viewer.camera.positionCartographic : null;
        if (p) {
          rememberEarthView({ lng: p.longitude, lat: p.latitude, height: p.height, heading: viewer.camera.heading, pitch: viewer.camera.pitch });
        }
        viewer.destroy();
      }
    };
  }, []);

  // Opening view: start far out over your area (GPS) or South Asia, so the first imagery loaded
  // behind the loading screen is the right one.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!ready || !viewer || introDone.current) return;
    introDone.current = true;
    const target = position || START;
    if (quickStart) {
      // straight to the Earth, on the view it was left at (or the whole Earth over your area)
      const v = lastEarthView();
      viewer.camera.setView(
        v
          ? { destination: Cartesian3.fromRadians(v.lng, v.lat, v.height), orientation: { heading: v.heading, pitch: v.pitch, roll: 0 } }
          : { destination: Cartesian3.fromDegrees(target.lng, target.lat, wholeEarthHeight(viewer)) }
      );
      return;
    }
    // With the 3D loading screen the globe starts at its final view (the loading screen flies
    // there itself and hands over); with the light one it starts far out and flies in.
    const height = splashState.get().mode === '3d' ? wholeEarthHeight(viewer) : Math.max(36000000, wholeEarthHeight(viewer) * 2);
    // hidden behind the loading screen: draw at half resolution (cheaper, so the loading
    // animation stays smooth); full sharpness again for the hand-over
    viewer.resolutionScale = 0.5;
    viewer.camera.setView({ destination: Cartesian3.fromDegrees(target.lng, target.lat, height) });
    splashState.set({ progress: 0.35, step: 'Loading satellite imagery' });
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tell the loading screen how far loading is (real steps: 3D engine, imagery, names).
  useEffect(() => {
    if (splash === 'gone') splashState.set({ phase: 'gone' });
  }, [splash]);

  // Hide the loading screen once the first imagery has loaded (at most 10 s; at least ~1 s so it
  // does not flash). If the 3D view cannot start, hide it at once so the error is visible.
  useEffect(() => {
    if (error) setSplash('gone');
  }, [error]);
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!ready || !viewer || quickStart) return undefined;
    let done = false;
    let sawLoading = false;
    const timers = [];
    const finish = () => {
      if (done) return;
      done = true;
      // the loading screen plays its animation in full, even when everything loads at once
      const s = splashState.get();
      const wait = Math.max(0, (MIN_SHOW_MS[s.mode] || 1000) - (performance.now() - s.startedAt));
      timers.push(setTimeout(() => setSplash((s) => (s === 'show' ? 'leaving' : s)), wait));
    };
    const check = () => {
      if (viewer.isDestroyed()) return;
      viewer.scene.requestRender();
      if (sawLoading && viewer.scene.globe.tilesLoaded) finish();
    };
    let mostQueued = 0;
    const stop = viewer.scene.globe.tileLoadProgressEvent.addEventListener((queued) => {
      if (queued > 0) sawLoading = true;
      else timers.push(setTimeout(check, 80));
      mostQueued = Math.max(mostQueued, queued);
      if (!done && mostQueued > 0) {
        const imagery = 1 - queued / mostQueued;
        const progress = Math.max(splashState.get().progress, 0.35 + imagery * 0.5);
        splashState.set({ progress, step: progress < 0.8 ? 'Loading satellite imagery' : 'Placing country and city names' });
      }
    });
    const poll = setInterval(check, 400);
    timers.push(setTimeout(finish, 10000));
    return () => {
      stop();
      clearInterval(poll);
      timers.forEach(clearTimeout);
    };
  }, [ready]);

  // As the loading screen leaves: the 3D one flies to the globe's exact view and fades over it;
  // with the light one the globe flies in towards the Earth.
  useEffect(() => {
    if (splash !== 'leaving') return undefined;
    const viewer = viewerRef.current;
    if (viewer && !viewer.isDestroyed()) {
      viewer.resolutionScale = 1;
      viewer.scene.requestRender();
      if (splashState.get().mode === '3d') {
        const c = viewer.camera.positionCartographic;
        const r = viewer.scene.canvas.getBoundingClientRect();
        splashState.set({
          phase: 'leaving',
          progress: 1,
          handover: {
            lng: CesiumMath.toDegrees(c.longitude),
            lat: CesiumMath.toDegrees(c.latitude),
            height: c.height,
            fovy: viewer.camera.frustum.fovy,
            rect: { left: r.left, top: r.top, width: r.width, height: r.height },
          },
        });
        return undefined; // the loading screen removes itself when its fade ends
      }
      const target = position || START;
      viewer.camera.flyTo({ destination: Cartesian3.fromDegrees(target.lng, target.lat, wholeEarthHeight(viewer)), duration: 2.4 });
    }
    splashState.set({ phase: 'leaving', progress: 1 });
    const t = setTimeout(() => setSplash('gone'), 650);
    return () => clearTimeout(t);
  }, [splash]); // eslint-disable-line react-hooks/exhaustive-deps

  // ------------------------------------------------------------ local datasets
  useEffect(() => {
    if (!serverReachable) return;
    fetch(`${GLOBE_DATA_URL}/metadata`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setGlobeData(d))
      .catch(() => {});
  }, [serverReachable]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!ready || !viewer) return undefined;
    let cancelled = false;
    if (terrainOn && globeData.terrain.available && serverReachable) {
      CesiumTerrainProvider.fromUrl(`${GLOBE_DATA_URL}/terrain`)
        .then((tp) => {
          if (!cancelled && !viewer.isDestroyed()) viewer.terrainProvider = tp;
        })
        .catch(() => {});
    } else if (terrainOn && online) {
      viewer.terrainProvider = terrariumTerrain(); // open elevation tiles (online)
    } else {
      viewer.terrainProvider = new EllipsoidTerrainProvider();
    }
    // a little exaggeration makes hills readable from far away (like other 3D globes)
    viewer.scene.verticalExaggeration = terrainOn ? 1.6 : 1;
    viewer.scene.requestRender();
    return () => {
      cancelled = true;
    };
  }, [ready, globeData.terrain.available, serverReachable, terrainOn, online]);

  // Terrain view: relief shading over the imagery (online viewing only)
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!ready || !viewer || !terrainOn || !online) return undefined;
    const layer = new ImageryLayer(
      new UrlTemplateImageryProvider({ url: HILLSHADE_SOURCE.url, maximumLevel: HILLSHADE_SOURCE.maxZoom, credit: new Credit(HILLSHADE_SOURCE.attribution) }),
      { alpha: 0.42 }
    );
    viewer.imageryLayers.add(layer, Math.min(3, viewer.imageryLayers.length));
    viewer.scene.requestRender();
    return () => {
      if (!viewer.isDestroyed()) viewer.imageryLayers.remove(layer, true);
    };
  }, [ready, terrainOn, online]);

  // Transit view: rail / metro / tram lines and stations (OpenStreetMap, online)
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!ready || !viewer || !showTransit || !online) return undefined;
    const layer = new ImageryLayer(new TransitImageryProvider());
    viewer.imageryLayers.add(layer);
    viewer.scene.requestRender();
    return () => {
      if (!viewer.isDestroyed()) viewer.imageryLayers.remove(layer, true);
    };
  }, [ready, showTransit, online]);

  // Traffic: live traffic tiles from a configured provider (none without a key - never faked)
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!ready || !viewer || !showTraffic || !online || !TRAFFIC_SOURCE) return undefined;
    const layer = new ImageryLayer(
      new UrlTemplateImageryProvider({ url: TRAFFIC_SOURCE.url, minimumLevel: 0, maximumLevel: TRAFFIC_SOURCE.maxZoom, credit: new Credit(TRAFFIC_SOURCE.attribution) }),
      { minimumTerrainLevel: TRAFFIC_SOURCE.minZoom - 1 }
    );
    viewer.imageryLayers.add(layer);
    viewer.scene.requestRender();
    return () => {
      if (!viewer.isDestroyed()) viewer.imageryLayers.remove(layer, true);
    };
  }, [ready, showTraffic, online]);

  // ------------------------------------------------------------ imagery over Natural Earth
  // offline: a map-style world (land, sea, borders) drawn on the device - satellite needs internet
  const effectiveBase = !online ? 'worldMap' : base === 'local' && !serverReachable ? 'naturalEarth' : base;
  // while online, load the world outlines once so they are cached for offline use
  useEffect(() => {
    if (!ready || !online) return undefined;
    loadWorldCountries('50m').catch(() => {});
    return undefined;
  }, [ready, online]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!ready || !viewer) return undefined;
    let layer = null;
    if (effectiveBase === 'worldMap') {
      layer = new ImageryLayer(new WorldMapImageryProvider());
    } else if (effectiveBase === 'satellite') {
      layer = new ImageryLayer(new SatelliteImageryProvider());
    } else if (effectiveBase === 'osm') {
      layer = new ImageryLayer(new OpenStreetMapImageryProvider({ url: 'https://tile.openstreetmap.org/' }));
    } else if (effectiveBase === 'local' && globeData.imagery.available) {
      const im = globeData.imagery;
      const y = im.scheme === 'tms' ? '{reverseY}' : '{y}';
      layer = new ImageryLayer(
        new UrlTemplateImageryProvider({
          url: `${GLOBE_DATA_URL}/imagery/{z}/{x}/${y}.${im.format}`,
          minimumLevel: im.minZoom,
          maximumLevel: im.maxZoom,
          rectangle: im.bounds ? rect(im.bounds) : undefined,
          credit: new Credit(im.attribution || im.name),
        })
      );
    }
    if (layer) viewer.imageryLayers.add(layer, 1);
    // Close up and online: sharp imagery over Sentinel-2 (online viewing only, never stored).
    let sharp = null;
    if (effectiveBase === 'satellite' && online && HIRES_IMAGERY_SOURCE) {
      const h = HIRES_IMAGERY_SOURCE;
      sharp = new ImageryLayer(
        new UrlTemplateImageryProvider({
          url: h.url,
          maximumLevel: h.maxDataZoom,
          credit: new Credit(h.attribution, true),
        }),
        { minimumTerrainLevel: h.minZoom - 1 }
      );
      viewer.imageryLayers.add(sharp, 2);
    }
    baseLayerRef.current = layer;
    viewer.scene.requestRender();
    return () => {
      if (sharp && !viewer.isDestroyed()) viewer.imageryLayers.remove(sharp, true);
      if (layer && !viewer.isDestroyed()) viewer.imageryLayers.remove(layer, true);
      baseLayerRef.current = null;
    };
  }, [ready, effectiveBase, globeData.imagery, status, online]);

  // ------------------------------------------------------------ street map for the whole world
  // "Map" style: the server's street data covers only its own area (e.g. Mumbai), so with
  // internet the standard OpenStreetMap map is shown everywhere under it (online only).
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!ready || !viewer || mapStyle !== 'map' || !online) return undefined;
    const layer = new ImageryLayer(new OpenStreetMapImageryProvider({ url: 'https://tile.openstreetmap.org/' }));
    const layers = viewer.imageryLayers;
    layers.add(layer);
    // keep it under the server's own street data
    while (layers.indexOf(layer) > 1 && layers.get(layers.indexOf(layer) - 1).imageryProvider instanceof VectorImageryProvider) {
      layers.raise(layers.get(layers.indexOf(layer) - 1));
    }
    viewer.scene.requestRender();
    return () => {
      if (!viewer.isDestroyed()) viewer.imageryLayers.remove(layer, true);
    };
  }, [ready, mapStyle, online]);

  // ------------------------------------------------------------ roads + names / street map
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!ready || !viewer || !VECTOR || !detailBounds || viewStyle === 'clean') return undefined;
    // Over satellite imagery and online, places (temples, hospitals, ATMs...) get map symbols from the
    // local-names layer, so this layer leaves them out; offline it keeps its own place names.
    const symbols = viewStyle !== 'map' && online;
    poisWithSymbolsRef.current = symbols;
    localLabelsRef.current?.refresh();
    const layer = new ImageryLayer(new VectorImageryProvider(VECTOR, detailBounds, typographyRef.current, viewStyle === 'map' ? 'map' : 'labels', { noPois: symbols }));
    viewer.imageryLayers.add(layer);
    viewer.scene.requestRender();
    return () => {
      if (!viewer.isDestroyed()) viewer.imageryLayers.remove(layer, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, viewStyle, online, detailBounds, status, mapLabelKey, vectorRegions.map((r) => `${r.id}:${r.status}`).join()]);

  // ------------------------------------------------------------ world names
  // Countries, states, cities, seas (Natural Earth, served by the app - works offline).
  const [worldNames, setWorldNames] = useState(null);
  const worldLabelsRef = useRef(null);
  const localLabelsRef = useRef(null);
  // read by the local-names loader without re-creating it
  const onlineRef = useRef(online);
  onlineRef.current = online;
  const poisWithSymbolsRef = useRef(false); // satellite + online: places are drawn with map symbols, not by the street-data layer
  const serverNamesRef = useRef(false); // the server's street-data layer draws its own local names
  serverNamesRef.current = !!VECTOR && viewStyle !== 'clean';
  // Hidden in "Clean", and in "Map" while the online OpenStreetMap map (which has its own names) shows.
  const showWorldNames = viewStyle === 'labels' || (viewStyle === 'map' && !online);
  useEffect(() => {
    if (worldNames) return;
    loadWorldLabels()
      .then(setWorldNames)
      .catch(() => {});
  }, [worldNames, status]);
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!ready || !viewer || !worldNames) return undefined;
    const t = typographyRef.current;
    const layer = createWorldLabels(viewer, worldNames, {
      family: labelFont(t).stack,
      scalePlaces: t.mapLabels.scale.places,
      scaleCities: t.mapLabels.scale.cities,
      bold: t.mapLabels.weight === 'bold',
      detailAreas,
      avoid: '.earth-controls, .earth-style, .earth-status, .earth-settings, .earth-explore',
    });
    layer.setVisible(showWorldNames);
    worldLabelsRef.current = layer;
    window.__innerMapWorldLabels = layer; // diagnostics
    // Towns, villages, neighbourhoods, buildings and streets as you zoom in.
    const local = createLocalLabels(viewer, layer, {
      isOnline: () => onlineRef.current,
      skip: (lat, lng, it) => serverNamesRef.current && !(it?.poi && poisWithSymbolsRef.current) && detailAreas.some((b) => lat >= b.south && lat <= b.north && lng >= b.west && lng <= b.east),
    });
    local.setEnabled(showWorldNames);
    localLabelsRef.current = local;
    return () => {
      local.destroy();
      localLabelsRef.current = null;
      layer.destroy();
      worldLabelsRef.current = null;
    };
  }, [ready, worldNames, mapLabelKey, detailAreas]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    worldLabelsRef.current?.setVisible(showWorldNames);
    localLabelsRef.current?.setEnabled(showWorldNames);
  }, [showWorldNames]);
  useEffect(() => {
    localLabelsRef.current?.refresh(); // switch between online (OpenStreetMap) and offline (GeoNames) names
  }, [online]);

  // ------------------------------------------------------------ photos of famous places
  // A satellite-view layer (hidden in the "Map" style). Online only; nothing is stored.
  const photosActive = showPhotos && mapStyle !== 'map';
  const togglePhotos = (on = !showPhotos) => {
    setShowPhotos(on);
    if (on && mapStyle === 'map') setMapStyle('labels');
    try {
      localStorage.setItem(PHOTOS_KEY, on ? 'on' : 'off');
    } catch {
      /* private window: the choice lasts for this visit only */
    }
  };
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!ready || !viewer || !photosActive || !photoLayerRef.current) return undefined;
    const markers = createPhotoMarkers(viewer, photoLayerRef.current, (p) => setViewing(p));
    photoMarkersRef.current = markers;
    return () => {
      markers.destroy();
      photoMarkersRef.current = null;
    };
  }, [ready, photosActive]);
  useEffect(() => {
    photoMarkersRef.current?.setPhotos(photosActive ? photos : []);
  }, [photos, photosActive, ready]);
  useEffect(() => {
    photoMarkersRef.current?.setSelected(viewing?.id ?? null);
  }, [viewing]);

  // Which places to show: from the built-in world list everywhere (whole-Earth view), plus - closer
  // in - the places Wikidata knows around the centre of the view. Debounced after camera moves.
  const [worldPhotos, setWorldPhotos] = useState(null);
  useEffect(() => {
    if (!photosActive || worldPhotos) return;
    loadWorldPhotos()
      .then(setWorldPhotos)
      .catch(() => {});
  }, [photosActive, worldPhotos, status]);

  const photoSearch = useRef(0);
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!ready || !viewer || !photosActive) return undefined;
    if (!online) {
      setPhotos([]);
      setPhotosState({ status: 'offline' });
      return undefined;
    }
    const t = setTimeout(() => {
      if (viewer.isDestroyed()) return;
      const id = ++photoSearch.current;
      const world = worldPhotosInView(worldPhotos, viewer);
      if (camera.lat == null || camera.height > PHOTOS_MAX_HEIGHT) {
        setPhotos(world);
        setPhotosState({ status: worldPhotos ? 'ready' : 'loading' });
        return;
      }
      const center = { lat: camera.lat, lng: camera.lng };
      const q = searchKey(center.lat, center.lng, viewRadiusKm(viewer, center));
      // (the previous places stay until the new search answers - cached searches answer at once)
      setPhotosState((s) => (s.key === q.key && s.status === 'ready' ? s : { status: 'loading', key: q.key }));
      fetchPlacePhotos(q)
        .then((list) => {
          if (id !== photoSearch.current) return;
          setPhotos(mergePhotos(list, world));
          setPhotosState({ status: 'ready', key: q.key });
        })
        .catch((err) => {
          if (id !== photoSearch.current) return;
          setPhotosState(world.length ? { status: 'ready' } : { status: 'error', message: err.message || 'Photos could not be loaded.' });
        });
    }, 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, photosActive, online, worldPhotos, camera.lat, camera.lng, Math.round(camera.height / 1000), camera.heading, photoRetry]);

  const openPhoto = (p) => setViewing(p);
  useEffect(() => {
    window.__innerMapPhotos = { open: setViewing }; // diagnostics in the browser console
    return () => delete window.__innerMapPhotos;
  }, []);

  // ------------------------------------------------------------ map settings
  // Type (satellite / map) x details (clean, exploration, everything, custom) -> the map style and
  // which overlays show. Everything is remembered on this device.
  const mapType = viewStyle === 'map' ? 'map' : 'satellite';
  const chooseType = (t) => {
    if (t === 'map') setMapStyle('map');
    else setMapStyle(namesPref ? 'labels' : 'clean');
  };
  const chooseDetail = (d) => {
    setDetail(d);
    const p = detailPreset(d);
    if (!p) return; // custom: keep what is shown now
    setNamesPref(p.names);
    setShowPlaces(p.places);
    setShowRegions(p.regions);
    setShowLayers(p.layers);
    if (mapStyle !== 'map') setMapStyle(p.names ? 'labels' : 'clean');
  };
  const changeShown = (patch) => {
    setDetail('custom');
    if ('names' in patch) {
      setNamesPref(patch.names);
      if (mapStyle !== 'map') setMapStyle(patch.names ? 'labels' : 'clean');
    }
    if ('places' in patch) setShowPlaces(patch.places);
    if ('regions' in patch) setShowRegions(patch.regions);
    if ('layers' in patch) setShowLayers(patch.layers);
  };
  // View menu styles: "Satellite with labels" / "Satellite only" / "Map"
  const chooseStyle = (id) => {
    if (id === 'map') return chooseType('map');
    if (id === 'clean') return chooseDetail('clean');
    if (detail === 'clean') return chooseDetail('exploration');
    setNamesPref(true);
    return setMapStyle('labels');
  };
  const changeVisual = (key, on) => {
    if (key === 'photos') togglePhotos(on);
    else if (key === 'grid') setShowGrid(on);
    else if (key === 'sky') setShowSky(on);
    else if (key === 'terrain' || key === 'relief') {
      setTerrainOn(on);
      // tilt a little so the mountains show at once
      if (on && camera.pitch < -80 && camera.height < 3000000) tiltTo(-55);
    } else if (key === 'transit') setShowTransit(on);
    else if (key === 'traffic') setShowTraffic(on);
  };
  useEffect(() => {
    try {
      localStorage.setItem(
        BASEMAP_KEY,
        JSON.stringify({ style: mapStyle, detail, names: namesPref, places: showPlaces, regions: showRegions, layers: showLayers, grid: showGrid, sky: showSky, relief: terrainOn, transit: showTransit, traffic: showTraffic })
      );
    } catch {
      /* private window: settings last for this visit only */
    }
  }, [mapStyle, detail, namesPref, showPlaces, showRegions, showLayers, showGrid, showSky, terrainOn, showTransit, showTraffic]);

  // Sky and atmosphere: stars, the glow at the Earth's edge and the haze over the ground.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!ready || !viewer) return;
    const { scene } = viewer;
    if (scene.skyBox) scene.skyBox.show = showSky;
    if (scene.skyAtmosphere) scene.skyAtmosphere.show = showSky;
    scene.globe.showGroundAtmosphere = showSky && groundHazeOk.current;
    scene.requestRender();
  }, [ready, showSky]);

  // Gridlines: latitude/longitude lines every 10° (equator, tropics and polar circles highlighted).
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!ready || !viewer || !showGrid) return undefined;
    const ds = new CustomDataSource('gridlines');
    const line = Color.WHITE.withAlpha(0.35);
    const special = Color.fromCssColorString('#fbbc04').withAlpha(0.8);
    const add = (positions, color, width) =>
      ds.entities.add({ polyline: { positions: Cartesian3.fromDegreesArray(positions), width, material: color, arcType: ArcType.RHUMB } });
    for (let lng = -180; lng < 180; lng += 10) {
      const pts = [];
      for (let lat = -80; lat <= 80; lat += 5) pts.push(lng, lat);
      add(pts, lng === 0 ? special : line, lng === 0 ? 1.6 : 1);
    }
    const parallel = (lat, color, width) => {
      const pts = [];
      for (let lng = -180; lng <= 180; lng += 5) pts.push(lng, lat);
      add(pts, color, width);
    };
    for (let lat = -80; lat <= 80; lat += 10) parallel(lat, lat === 0 ? special : line, lat === 0 ? 1.6 : 1);
    [23.44, -23.44, 66.56, -66.56].forEach((lat) => parallel(lat, special.withAlpha(0.45), 1));
    // labels on the far side of the Earth would show through it: hide them there
    const occluder = new EllipsoidalOccluder(Ellipsoid.WGS84, viewer.camera.positionWC);
    const label = (text, lng, lat) => {
      const position = Cartesian3.fromDegrees(lng, lat);
      return ds.entities.add({
        position,
        label: {
          show: new CallbackProperty(() => {
            occluder.cameraPosition = viewer.camera.positionWC;
            return occluder.isPointVisible(position);
          }, false),
          text,
          font: '12px sans-serif',
          fillColor: Color.WHITE.withAlpha(0.85),
          outlineColor: Color.BLACK,
          outlineWidth: 3,
          style: LabelStyle.FILL_AND_OUTLINE,
          pixelOffset: new Cartesian2(4, -4),
          horizontalOrigin: HorizontalOrigin.LEFT,
          verticalOrigin: VerticalOrigin.BOTTOM,
          translucencyByDistance: new NearFarScalar(2.0e6, 1, 3.0e7, 0.6),
        },
      });
    };
    for (let lat = -80; lat <= 80; lat += 10) for (let lng = -180; lng < 180; lng += 60) label(`${Math.abs(lat)}°${lat > 0 ? 'N' : lat < 0 ? 'S' : ''}`, lng, lat);
    for (let lng = -170; lng <= 180; lng += 10) label(`${Math.abs(lng)}°${lng > 0 && lng < 180 ? 'E' : lng < 0 ? 'W' : ''}`, lng, 0);
    viewer.dataSources.add(ds);
    viewer.scene.requestRender();
    return () => {
      if (!viewer.isDestroyed()) viewer.dataSources.remove(ds, true);
    };
  }, [ready, showGrid]);

  // ------------------------------------------------------------ overlays
  useEffect(() => {
    if (!ready) return;
    fillPlaces(sourcesRef.current.places, showPlaces ? locations : []);
    viewerRef.current?.scene.requestRender();
  }, [ready, locations, showPlaces]);

  useEffect(() => {
    if (!ready) return;
    fillFeatures(sourcesRef.current.layers, showLayers ? collections : []);
    viewerRef.current?.scene.requestRender();
  }, [ready, collections, showLayers]);

  useEffect(() => {
    if (!ready) return;
    fillRegions(sourcesRef.current.regions, showRegions ? vectorRegions : []);
    viewerRef.current?.scene.requestRender();
  }, [ready, vectorRegions, showRegions]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!ready || !viewer) return;
    const live = fixStatus === 'live';
    updateUserEntities(userEntitiesRef.current, position, live, approximate);
    if (position && follow && live) {
      // keep you in the middle, at the zoom and tilt you chose (far out: come down to the street).
      // A rough estimate is not zoomed into: the whole circle of where you may be stays in view.
      const cam = viewer.camera;
      const h = cam.positionCartographic.height;
      const pitch = cam.pitch;
      // GPS just locked on after a rough estimate: come down to street level
      const sharpened = wasApproxRef.current && !approximate;
      wasApproxRef.current = approximate;
      const range = approximate
        ? Math.min(400000, Math.max(3000, position.accuracy * 5))
        : h > 25000 || sharpened
          ? 1500
          : Math.max(250, h / Math.max(0.25, Math.sin(-pitch)));
      cam.flyToBoundingSphere(new BoundingSphere(Cartesian3.fromDegrees(position.lng, position.lat), 0), {
        offset: new HeadingPitchRange(cam.heading, h > 25000 || approximate || sharpened ? -Math.PI / 2 : pitch, range),
        duration: h > 25000 || sharpened ? 2 : 0.9,
      });
    }
    viewer.scene.requestRender();
  }, [ready, position, follow, fixStatus, approximate]);

  const wasApproxRef = useRef(false);
  // ------------------------------------------------------------ live GPS tracking (works offline)
  // A trail of where you have been this session and the distance, from fresh GPS fixes only.
  const [trip, setTrip] = useState({ points: [], km: 0 });
  useEffect(() => {
    if (!tracking || !position || position.restored || fixStatus !== 'live') return;
    if (position.accuracy && position.accuracy > 80) return; // a poor fix would draw a zig-zag
    setTrip((t) => {
      const last = t.points[t.points.length - 1];
      if (last) {
        const d = distanceMeters(last.lat, last.lng, position.lat, position.lng) / 1000;
        if (d < 0.004) return t; // less than ~4 m: not a move
        return { points: [...t.points, { lat: position.lat, lng: position.lng }].slice(-5000), km: t.km + d };
      }
      return { points: [{ lat: position.lat, lng: position.lng }], km: 0 };
    });
  }, [tracking, position, fixStatus]);
  useEffect(() => {
    if (!ready || !userEntitiesRef.current) return;
    // while navigating, the route itself shows the way already travelled (grey): no extra trail
    setUserTrail(userEntitiesRef.current, tracking && !nav ? trip.points : []);
    viewerRef.current?.scene.requestRender();
  }, [ready, trip, tracking, nav]);
  // moving the globe yourself pauses following (the location button brings you back)
  const followRef = useRef(follow);
  followRef.current = follow;
  useEffect(() => {
    const canvas = viewerRef.current?.canvas;
    if (!ready || !canvas) return undefined;
    const pause = () => followRef.current && setFollow(false);
    canvas.addEventListener('pointerdown', pause);
    canvas.addEventListener('wheel', pause, { passive: true });
    return () => {
      canvas.removeEventListener('pointerdown', pause);
      canvas.removeEventListener('wheel', pause);
    };
  }, [ready]);
  const trackTimer = useRef(0);
  useEffect(() => () => clearTimeout(trackTimer.current), []);
  /** Location button: start tracking and follow you; while tracking, bring you back to the middle. */
  const trackMe = () => {
    if (!tracking) {
      setTrip({ points: [], km: 0 });
      startTracking();
    }
    setFollow(true);
    if (position && fixStatus === 'live') {
      const h = viewerRef.current?.camera.positionCartographic.height || 1e7;
      if (approximate) flyToPoint(position.lat, position.lng, Math.min(400000, Math.max(3000, position.accuracy * 5)));
      else if (h > 25000) flyToPoint(position.lat, position.lng, 1500);
      return;
    }
    // no fresh fix yet: after a while show the last known position (GPS works without internet)
    clearTimeout(trackTimer.current);
    trackTimer.current = setTimeout(() => {
      if (positionRef.current && fixStatusRef.current !== 'live') {
        const p = positionRef.current;
        flyToPoint(p.lat, p.lng, 1500);
        setToast('No live GPS fix yet - showing your last known location. Still trying.');
      } else if (!positionRef.current) {
        setToast('No GPS fix yet. Turn on location (GPS) on your phone - it works without internet.');
      }
    }, 9000);
  };
  const stopTrip = () => {
    stopTracking();
    setFollow(false);
    setTrip({ points: [], km: 0 });
    clearTimeout(trackTimer.current);
  };
  const positionRef = useRef(position);
  positionRef.current = position;
  const fixStatusRef = useRef(fixStatus);
  fixStatusRef.current = fixStatus;

  // ------------------------------------------------------------ camera helpers
  const flyToBounds = useCallback((b, duration = 1.6) => {
    const viewer = viewerRef.current;
    if (viewer && b) viewer.camera.flyTo({ destination: rect(b), duration });
  }, []);

  const flyToPoint = useCallback((lat, lng, height = 1500, duration = 2) => {
    viewerRef.current?.camera.flyTo({ destination: Cartesian3.fromDegrees(lng, lat, height), duration });
  }, []);

  const screenCenter = () => {
    const viewer = viewerRef.current;
    const canvas = viewer.scene.canvas;
    const ray = viewer.camera.getPickRay(new Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2));
    return ray ? viewer.scene.globe.pick(ray, viewer.scene) : undefined;
  };

  const orbit = (fn) => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const center = screenCenter();
    if (center) {
      viewer.camera.lookAtTransform(Transforms.eastNorthUpToFixedFrame(center));
      fn(viewer.camera);
      viewer.camera.lookAtTransform(Matrix4.IDENTITY);
    } else {
      fn(viewer.camera);
    }
    viewer.scene.requestRender();
  };

  const zoom = (factor) => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const h = viewer.camera.positionCartographic.height;
    if (factor > 0) viewer.camera.zoomIn(h * factor);
    else viewer.camera.zoomOut(h * -factor);
    viewer.scene.requestRender();
  };

  /** Tilt to a pitch (degrees, -90 = straight down) around the point in the middle of the view. */
  const tiltTo = (deg) =>
    orbit((camera) => {
      camera.rotateUp(CesiumMath.toRadians(deg) - camera.pitch);
    });
  const northUp = () => orbit((camera) => camera.rotateRight(camera.heading));
  const resetView = () => {
    northUp();
    tiltTo(-90);
  };
  const tilted = camera.pitch > -80;
  const toggle3d = () => tiltTo(tilted ? -90 : -45);

  const locate = async () => {
    try {
      const p = position && !position.restored ? position : await locateOnce();
      flyToPoint(p.lat, p.lng, 1500);
    } catch (err) {
      // no fresh fix (GPS works without internet; computers without GPS need internet):
      // go to the last known position, and say so
      if (err?.code !== 1 && position) {
        flyToPoint(position.lat, position.lng, 1500);
        const mins = position.timestamp ? Math.round((Date.now() - position.timestamp) / 60000) : null;
        setToast(`Showing your last known location${mins == null ? '' : mins < 60 ? ` (${Math.max(1, mins)} min ago)` : ` (${Math.round(mins / 60)} h ago)`}. No live GPS fix right now.`);
      } else {
        setToast(
          err?.code === 1
            ? 'Location permission is blocked. Allow location access in the browser, then try again.'
            : 'No GPS fix. Turn on location (GPS) on your phone - it works without internet. Computers without GPS need internet to find their location.'
        );
      }
    }
  };
  const wholeEarth = () => {
    const c = camera.lat != null ? camera : position || START;
    flyToPoint(c.lat, c.lng, wholeEarthHeight(viewerRef.current), 1.8);
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else pageRef.current?.requestFullscreen?.().catch(() => setToast('Full screen is not available in this browser.'));
  };

  // Search result -> fly there.
  const onSearchSelect = (row) => {
    setExploreOpen(false);
    if (row.bounds) flyToBounds(row.bounds);
    else if (row.lat != null) {
      const height = row.zoom ? Math.max(400, 40000000 / 2 ** row.zoom) : 1500;
      flyToPoint(row.lat, row.lng, height);
    }
  };

  // Top search bar: fly there, put a red pin on the place and show its card (like Google Maps)
  const [searchPlace, setSearchPlace] = useState(null);
  const [explorePlace, setExplorePlace] = useState(null); // the Explore panel's place card (desktop search)
  const [directionsTarget, setDirectionsTarget] = useState(null); // card's Directions -> Explore
  const onTopSearchSelect = (row) => {
    onSearchSelect(row);
    if (row?.lat == null && !row?.bounds) return setSearchPlace(null);
    const b = row.bounds;
    const lat = row.lat ?? (b.north + b.south) / 2;
    const lng = row.lng ?? (b.east + b.west) / 2;
    return setSearchPlace({ name: row.name, type: row.type, address: row.address, lat, lng, bounds: b || null, at: Date.now() });
  };
  useEffect(() => {
    const ds = sourcesRef.current?.searchPin;
    if (!ready || !ds) return;
    ds.entities.removeAll();
    const pinned = searchPlace || explorePlace;
    if (pinned?.lat != null) {
      ds.entities.add({
        id: 'search-pin',
        position: Cartesian3.fromDegrees(pinned.lng, pinned.lat),
        billboard: {
          image: numberedPin('', '#ea4335', true),
          width: 36,
          height: 46,
          verticalOrigin: VerticalOrigin.BOTTOM,
          heightReference: HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    }
    viewerRef.current?.scene.requestRender();
  }, [ready, searchPlace, explorePlace]);

  const openMap = (state) => navigate('/map', state ? { state } : undefined);

  // ------------------------------------------------------------ explore panel: area results + directions
  const [exploreResults, setExploreResults] = useState([]);
  const [exploreSelected, setExploreSelected] = useState(null);
  const [exploreRoute, setExploreRoute] = useState(null);
  const [exploreOpen, setExploreOpen] = useState(false); // phones: the panel is a sheet opened on demand
  const [exploreDirections, setExploreDirections] = useState(0); // centre button: open with Directions first
  // the phone bottom bar's centre button (online): open the Explore sheet
  useEffect(() => {
    if (routerLocation.state?.openDialog) setDialog(routerLocation.state.openDialog);
    if (routerLocation.state?.openExplore) {
      setExploreOpen(true);
      setExploreDirections(routerLocation.state.openExplore);
    }
  }, [routerLocation.key]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The area in view (for "Search this area"), or null when too far out to mean a place. */
  const getViewBox = () => {
    const viewer = viewerRef.current;
    if (!viewer || camera.lat == null || camera.height > 2500000) return null;
    const r = viewer.camera.computeViewRectangle(viewer.scene.globe.ellipsoid);
    if (!r) return null;
    return {
      rect: { west: CesiumMath.toDegrees(r.west), south: CesiumMath.toDegrees(r.south), east: CesiumMath.toDegrees(r.east), north: CesiumMath.toDegrees(r.north) },
      center: { lat: camera.lat, lng: camera.lng },
    };
  };
  // numbered pins for the results
  useEffect(() => {
    const ds = sourcesRef.current.explore;
    if (!ready || !ds) return;
    ds.entities.removeAll();
    for (const r of exploreResults) {
      const on = exploreSelected?.id === r.id;
      ds.entities.add({
        id: `explore-${r.id}`,
        position: Cartesian3.fromDegrees(r.lng, r.lat),
        billboard: {
          image: numberedPin(r.n, r.color, on),
          width: on ? 38 : 30,
          height: on ? 48 : 38,
          verticalOrigin: VerticalOrigin.BOTTOM,
          heightReference: HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: on
          ? {
              text: r.name,
              font: '600 14px sans-serif',
              fillColor: Color.WHITE,
              outlineColor: Color.BLACK,
              outlineWidth: 4,
              style: LabelStyle.FILL_AND_OUTLINE,
              verticalOrigin: VerticalOrigin.BOTTOM,
              pixelOffset: new Cartesian2(0, -52),
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            }
          : undefined,
        exploreResult: r,
      });
    }
    viewerRef.current?.scene.requestRender();
  }, [ready, exploreResults, exploreSelected]);
  // a click on a pin selects that result (instead of Cesium's info box)
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!ready || !viewer) return undefined;
    return viewer.selectedEntityChanged.addEventListener((entity) => {
      if (entity?.exploreResult) {
        setExploreSelected(entity.exploreResult);
        setExploreOpen(true);
        viewer.selectedEntity = undefined;
      }
    });
  }, [ready]);
  const selectExplore = (r) => {
    setExploreSelected(r);
    if (r) flyToPoint(r.lat, r.lng, Math.min(Math.max(camera.height || 3000, 900), 4000), 1.4);
  };
  // the route on the globe
  const walkDotsRef = useRef([]); // walking route dots: [{ entity, at (metres along), grey }]
  const [navDone, setNavDone] = useState(0); // metres of the route already travelled (navigation)
  useEffect(() => {
    let changed = false;
    for (const d of walkDotsRef.current) {
      const grey = d.at < navDone;
      if (grey !== d.grey) {
        d.grey = grey;
        d.entity.point.color = grey ? WALK_GREY : WALK_BLUE;
        changed = true;
      }
    }
    if (changed) viewerRef.current?.scene.requestRender();
  }, [navDone]);
  const walkRouteRef = useRef(null); // { route, step } of a walking route shown as dots
  const navDoneRef = useRef(0);
  navDoneRef.current = navDone;
  /** (Re)draw the walking dots about 16 screen pixels apart at the current zoom. */
  const drawWalkDots = () => {
    const w = walkRouteRef.current;
    const ds = sourcesRef.current.exploreRoute;
    const viewer = viewerRef.current;
    if (!w || !ds || !viewer) return;
    const g = w.route.geometry;
    let total = 0;
    for (let i = 1; i < g.length; i += 1) total += distanceMeters(g[i - 1][0], g[i - 1][1], g[i][0], g[i][1]);
    const cam = viewer.camera;
    const h = Math.max(50, cam.positionCartographic.height / Math.max(0.3, Math.sin(-cam.pitch)));
    const metresPerPixel = (2 * h * Math.tan((cam.frustum.fov || 1) / 2)) / Math.max(1, viewer.scene.canvas.clientHeight);
    const step = Math.min(Math.max(4, metresPerPixel * 16), Math.max(4, total / 12));
    if (w.step && Math.abs(step - w.step) / w.step < 0.25) return; // about the same: keep them
    w.step = step;
    for (const d of walkDotsRef.current) ds.entities.remove(d.entity);
    walkDotsRef.current = [];
    const done = navDoneRef.current;
    let acc = 0;
    let next = 0;
    for (let i = 1; i < g.length && walkDotsRef.current.length < 1500; i += 1) {
      const seg = distanceMeters(g[i - 1][0], g[i - 1][1], g[i][0], g[i][1]);
      while (next <= acc + seg) {
        const t = seg ? (next - acc) / seg : 0;
        const grey = next < done;
        const entity = ds.entities.add({
          position: Cartesian3.fromDegrees(g[i - 1][1] + (g[i][1] - g[i - 1][1]) * t, g[i - 1][0] + (g[i][0] - g[i - 1][0]) * t, 4),
          point: { pixelSize: 9, color: grey ? WALK_GREY : WALK_BLUE, outlineColor: Color.WHITE, outlineWidth: 2.5, disableDepthTestDistance: Number.POSITIVE_INFINITY },
        });
        walkDotsRef.current.push({ entity, at: next, grey });
        next += step;
      }
      acc += seg;
    }
    viewer.scene.requestRender();
  };
  const drawWalkDotsRef = useRef(drawWalkDots);
  drawWalkDotsRef.current = drawWalkDots;
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!ready || !viewer) return undefined;
    const onMoved = () => drawWalkDotsRef.current();
    viewer.camera.moveEnd.addEventListener(onMoved);
    // the viewer is destroyed first when leaving the page: it no longer has a camera then
    return () => !viewer.isDestroyed() && viewer.camera.moveEnd.removeEventListener(onMoved);
  }, [ready]);
  const showRoute = (route, fly, alternatives = []) => {
    const ds = sourcesRef.current.exploreRoute;
    const viewer = viewerRef.current;
    setExploreRoute(route);
    // phones: close the sheet so the route itself is in view (the route bar below reopens it)
    if (route && fly !== false && window.matchMedia?.('(max-width: 820px), (max-height: 500px)').matches) setExploreOpen(false);
    if (!ds || !viewer) return;
    ds.entities.removeAll();
    if (!route?.geometry?.length) {
      viewer.scene.requestRender();
      return;
    }
    // drawn a few metres above the surface and also where hills would hide it (depth-fail
    // material): appears at once, without waiting for ground data like a clamped line does
    // the other routes first, in grey, under the chosen one
    for (const alt of alternatives) {
      if (!alt?.geometry?.length) continue;
      const ap = [];
      for (const [lat, lng] of alt.geometry) ap.push(lng, lat, 3);
      const altMaterial = new PolylineOutlineMaterialProperty({ color: Color.fromCssColorString('#9aa9bf'), outlineColor: Color.fromCssColorString('#5b6b80'), outlineWidth: 1.5 });
      ds.entities.add({ polyline: { positions: Cartesian3.fromDegreesArrayHeights(ap), width: 6, arcType: ArcType.GEODESIC, material: altMaterial, depthFailMaterial: altMaterial } });
    }
    walkDotsRef.current = [];
    walkRouteRef.current = null;
    if (route.profile === 'foot') {
      // walking: round blue dots with a white ring (like Google Maps), spaced for the current
      // zoom and re-spaced after zooming; dots already walked past turn grey (navDone effect)
      walkRouteRef.current = { route, step: 0 };
      drawWalkDots();
    } else {
      const pts = [];
      for (const [lat, lng] of route.geometry) pts.push(lng, lat, 4);
      const routeMaterial = new PolylineOutlineMaterialProperty({ color: Color.fromCssColorString('#1a73e8'), outlineColor: Color.WHITE, outlineWidth: 2 });
      ds.entities.add({
        polyline: {
          positions: Cartesian3.fromDegreesArrayHeights(pts),
          width: 7,
          arcType: ArcType.GEODESIC,
          material: routeMaterial,
          depthFailMaterial: routeMaterial,
        },
      });
    }
    const first = route.geometry[0];
    const last = route.geometry[route.geometry.length - 1];
    ds.entities.add({
      position: Cartesian3.fromDegrees(first[1], first[0]),
      point: { pixelSize: 14, color: Color.WHITE, outlineColor: Color.fromCssColorString('#1a73e8'), outlineWidth: 4, heightReference: HeightReference.CLAMP_TO_GROUND, disableDepthTestDistance: Number.POSITIVE_INFINITY },
    });
    ds.entities.add({
      position: Cartesian3.fromDegrees(last[1], last[0]),
      billboard: { image: numberedPin('', '#ea4335', true), width: 34, height: 44, verticalOrigin: VerticalOrigin.BOTTOM, heightReference: HeightReference.CLAMP_TO_GROUND, disableDepthTestDistance: Number.POSITIVE_INFINITY },
    });
    if (fly !== false) {
      let s = 90, n = -90, w = 180, e = -180;
      for (const [lat, lng] of route.geometry) {
        s = Math.min(s, lat);
        n = Math.max(n, lat);
        w = Math.min(w, lng);
        e = Math.max(e, lng);
      }
      const pad = Math.max(n - s, e - w) * 0.25 + 0.002;
      // the route goes in the part of the screen the panel does not cover (desktop)
      let westPad = pad;
      const canvasW = viewer.scene.canvas.clientWidth;
      const panel = document.querySelector('.earth-explore-wrap');
      const covered = panel && getComputedStyle(panel).display !== 'none' && !window.matchMedia?.('(max-width: 820px), (max-height: 500px)').matches ? panel.getBoundingClientRect().right + 16 : 0;
      if (covered && canvasW > covered + 200) westPad = pad + ((e - w + 2 * pad) * covered) / (canvasW - covered);
      flyToBounds({ south: s - pad, north: n + pad, west: w - westPad, east: e + pad }, 1.8);
    }
    viewer.scene.requestRender();
    // the ground-hugging line is built in the background: redraw a few times until it shows
    // (the globe only redraws when something changes)
    for (const ms of [150, 400, 900, 1800, 3000]) setTimeout(() => !viewer.isDestroyed() && viewer.scene.requestRender(), ms);
  };
  /** Start navigation: follow your GPS position along the route, with spoken directions. */
  const startNavigation = (route, end) => {
    const to = route.to || (end?.lat != null ? { lat: end.lat, lng: end.lng } : null);
    if (!to) return;
    showRoute(route, false);
    setExploreOpen(false);
    setStyleOpen(false);
    setMenu(null);
    if (!tracking) {
      setTrip({ points: [], km: 0 });
      startTracking();
    }
    setFollow(true);
    // down to the street, tilted, so the road ahead is in view
    const start = positionRef.current && fixStatusRef.current === 'live' ? positionRef.current : route.from;
    const viewer = viewerRef.current;
    if (viewer && start?.lat != null) {
      viewer.camera.flyToBoundingSphere(new BoundingSphere(Cartesian3.fromDegrees(start.lng, start.lat), 0), {
        offset: new HeadingPitchRange(viewer.camera.heading, -Math.PI / 4, 700),
        duration: 1.6,
      });
    }
    setNavDone(0);
    setNav({ route, profile: route.profile || 'car', to: { lat: to.lat, lng: to.lng }, toLabel: end?.label || to.label || 'Destination' });
  };
  const stopNavigation = () => {
    setNav(null);
    setNavDone(0);
    setExploreOpen(true);
  };
  const openRouteInMap = (route, end) =>
    openMap({
      openDirections: true,
      directionsTo: end?.lat != null ? { label: end.label, lat: end.lat, lng: end.lng } : null,
      focus: end?.lat != null ? { type: 'point', lat: end.lat, lng: end.lng, zoom: 15, label: end.label, at: Date.now() } : undefined,
    });
  /** Download area page for the place in view (the view's box and the nearest city's name). */
  const openDownload = () => {
    const box = camera.height < 150000 ? getViewBox() : null;
    if (!box) return navigate('/download');
    const near = nearestCity(worldNames, camera.lat, camera.lng, 40);
    const p = new URLSearchParams({
      south: box.rect.south.toFixed(5),
      west: box.rect.west.toFixed(5),
      north: box.rect.north.toFixed(5),
      east: box.rect.east.toFixed(5),
      ...(near ? { name: near.name } : {}),
    });
    return navigate(`/download?${p}`);
  };

  const openMapHere = () => {
    if (camera.lat == null) return openMap();
    const z = Math.max(3, Math.min(18, Math.round(Math.log2(40000000 / Math.max(camera.height, 1)))));
    return openMap({ focus: { type: 'point', lat: camera.lat, lng: camera.lng, zoom: z, label: 'Earth view', at: Date.now() } });
  };
  const needAccount = (fn) => () => (uid ? fn() : askSignIn('Saving places, downloads and the 2D map tools need an account.'));

  // ------------------------------------------------------------ placemarks
  const startPlacemark = (where) => {
    if (where === 'gps') {
      locateOnce()
        .then((p) => setDialog({ type: 'placemark', lat: p.lat, lng: p.lng }))
        .catch(() => setToast('Your location is not available.'));
      return;
    }
    if (camera.lat == null) {
      setToast('Point the centre of the view at the Earth first.');
      return;
    }
    setDialog({ type: 'placemark', lat: camera.lat, lng: camera.lng });
  };
  const savePlacemark = async (e) => {
    e.preventDefault();
    if (!placeName.trim() || !dialog) return;
    await add({ name: placeName.trim().slice(0, 100), latitude: dialog.lat, longitude: dialog.lng });
    setToast(status === 'online' ? `Saved “${placeName.trim()}”` : `Saved “${placeName.trim()}” on this device - it will sync when you are online`);
    setPlaceName('');
    setDialog(null);
  };

  // ------------------------------------------------------------ offline files
  const refreshOffline = useCallback(() => getGlobeOfflineStatus().then(setOffline).catch(() => {}), []);
  useEffect(() => {
    refreshOffline();
  }, [refreshOffline, status]);

  const cacheGlobe = useCallback(
    async (quiet = false) => {
      try {
        await makeGlobeAvailableOffline((done, total) => setCaching({ done, total }));
        if (!quiet) setToast('Earth is now available offline.');
      } catch (err) {
        if (!quiet) setError(err.message);
      } finally {
        setCaching(null);
        refreshOffline();
      }
    },
    [refreshOffline]
  );
  // The Earth is the start screen: keep its program files on the device so it opens offline.
  const autoCached = useRef(false);
  useEffect(() => {
    // (after the loading screen: saving the Earth files is heavy and would make it stutter)
    if (autoCached.current || !online || !offline.supported || offline.ready || caching || splash === 'show') return;
    autoCached.current = true;
    cacheGlobe(true);
  }, [online, offline, caching, cacheGlobe, splash]);

  const uncacheGlobe = async () => {
    if (!(await confirmDialog({ title: 'Remove offline Earth files?', message: 'The Earth view will then need a connection to open.', confirmLabel: 'Remove', danger: true }))) return;
    await removeGlobeOffline();
    refreshOffline();
  };

  // ------------------------------------------------------------ menus (real actions only)
  const styleItems = STYLES.map((s) => ({ label: s.label, checked: viewStyle === s.id, onClick: () => chooseStyle(s.id) }));
  const MENUS = [
    {
      id: 'file',
      label: 'File',
      items: [
        { label: 'Download an area for offline use…', onClick: needAccount(() => navigate('/download')) },
        { label: 'Offline maps', onClick: needAccount(() => navigate('/my-maps')) },
        { sep: true },
        offline.ready
          ? offline.upToDate === false
            ? { label: 'Update offline Earth files', onClick: () => cacheGlobe(false), disabled: !online || !!caching }
            : { label: `Remove offline Earth files (${formatBytes(offline.bytes || 0)})`, onClick: uncacheGlobe }
          : { label: 'Make Earth available offline', onClick: () => cacheGlobe(false), disabled: !online || !!caching || !offline.supported },
        ...(uid ? [{ sep: true }, { label: 'Log out', onClick: () => { logout(); navigate('/login'); } }] : []),
      ],
    },
    {
      id: 'edit',
      label: 'Edit',
      items: [
        { label: 'Settings (text, fonts, map labels)…', onClick: needAccount(() => navigate('/settings')) },
        { label: 'Account…', onClick: needAccount(() => navigate('/profile')) },
      ],
    },
    {
      id: 'view',
      label: 'View',
      items: [
        { label: 'Whole Earth', onClick: wholeEarth },
        { label: 'My location', onClick: locate },
        ...(detailBounds ? [{ label: 'Map data area', onClick: () => flyToBounds(detailBounds) }] : []),
        { sep: true },
        ...styleItems,
        { sep: true },
        { label: 'Photos of places (online)', checked: photosActive, onClick: () => togglePhotos(!photosActive) },
        { label: 'Saved places', checked: showPlaces, onClick: () => changeShown({ places: !showPlaces }) },
        { label: 'Downloaded area outlines', checked: showRegions, onClick: () => changeShown({ regions: !showRegions }) },
        ...(collections.length ? [{ label: `Imported layers (${collections.length})`, checked: showLayers, onClick: () => changeShown({ layers: !showLayers }) }] : []),
        { label: 'Gridlines', checked: showGrid, onClick: () => setShowGrid((v) => !v) },
        { label: 'Map settings…', onClick: () => setStyleOpen(true) },
        { sep: true },
        { label: 'North up', onClick: northUp },
        { label: tilted ? 'Look straight down' : 'Tilt view (3D)', onClick: toggle3d },
        { label: 'Open the 2D map here', onClick: openMapHere },
        { label: 'Full screen', onClick: toggleFullscreen },
      ],
    },
    {
      id: 'add',
      label: 'Add',
      items: [
        { label: 'Placemark at the centre of the view', onClick: needAccount(() => startPlacemark('center')) },
        { label: 'Placemark at my location', onClick: needAccount(() => startPlacemark('gps')) },
      ],
    },
    {
      id: 'tools',
      label: 'Tools',
      items: [
        { label: 'Directions…', onClick: needAccount(() => openMap({ openDirections: true })) },
        { label: 'Measure distance and area…', onClick: needAccount(() => openMap({ openMeasure: true })) },
        { sep: true },
        { label: tracking ? 'Stop GPS tracking' : 'Start GPS tracking', onClick: tracking ? stopTracking : startTracking },
        { label: 'Follow my position', checked: follow, disabled: !tracking, onClick: () => setFollow((v) => !v) },
      ],
    },
    {
      id: 'help',
      label: 'Help',
      items: [
        { label: 'Mouse and keyboard controls', onClick: () => setDialog('help') },
        { label: 'About InnerMap', onClick: () => setDialog('about') },
        { label: 'Welcome page', onClick: () => navigate('/welcome') },
      ],
    },
  ];

  const initials = user ? user.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase() : '';
  const cachingPct = caching?.total ? Math.round((caching.done / caching.total) * 100) : null;

  return (
    <div className={`earth ${nav ? 'is-navigating' : ''} ${creditsOpen ? 'credits-open' : ''} ${!nav ? 'with-bottom-nav' : ''}`} ref={pageRef}>
      {/* phones: the same bottom bar as the rest of the app (hidden while navigating and on desktop) */}
      {!nav && (
        <div className="earth-nav-band">
          <MobileBottomNav className="on-earth" />
        </div>
      )}
      <header className="earth-header">
        <div className="earth-menubar">
          <Link to="/" className="earth-logo" aria-label="InnerMap Earth">
            <img src="/icons/logo.svg" alt="" width="30" height="30" />
          </Link>
          <button type="button" className="earth-hamburger" aria-label="Menu" aria-expanded={mobileMenu} onClick={() => setMobileMenu((o) => !o)}>
            <Icon name="menu" size={22} />
          </button>
          <nav className="earth-menus" aria-label="Menu">
            {MENUS.map((m) => (
              <MenuButton key={m.id} id={m.id} label={m.label} items={m.items} openId={menu} setOpenId={setMenu} />
            ))}
          </nav>
        </div>

        <div className="earth-toolbar">
          <div className="earth-search">
            <SearchBox variant="earth" autoPick onSelect={onTopSearchSelect} />
          </div>
          <div className="earth-tools" role="toolbar" aria-label="Tools">
            <ToolButton icon="crosshair" label="Fly to my location" onClick={locate} />
            <span className="earth-sep" />
            <ToolButton icon="pin" label="Add placemark" onClick={needAccount(() => startPlacemark('center'))} />
            <ToolButton icon="route2" label="Directions" onClick={needAccount(() => openMap({ openDirections: true }))} />
            <ToolButton icon="layers" label="Map settings" onClick={() => setStyleOpen((o) => !o)} active={styleOpen} data-settings-toggle="" />
            <span className="earth-sep" />
            <ToolButton icon="ruler" label="Measure distance and area" onClick={needAccount(() => openMap({ openMeasure: true }))} />
            <ToolButton icon="cloudDown" label="Download an area for offline use" onClick={needAccount(() => navigate('/download'))} />
            <ToolButton icon="map" label="Open the 2D map here" onClick={openMapHere} />
          </div>
        </div>

        <div className="earth-account">
          <OfflineModeToggle className="earth-conn" />
          <button type="button" className="earth-icon-btn" onClick={needAccount(() => navigate('/settings'))} title="Settings" aria-label="Settings">
            <Icon name="settings" size={22} />
          </button>
          {user ? (
            <>
              <div className="earth-account-text">
                <span>{user.name}</span>
                <Link to="/my-maps">{regions.length ? `${regions.length} offline map${regions.length === 1 ? '' : 's'}` : 'Go offline'}</Link>
              </div>
              <button type="button" className="earth-avatar" onClick={() => setAccountOpen((o) => !o)} aria-expanded={accountOpen} aria-label="Account menu">
                {initials}
              </button>
              {accountOpen && (
                <div className="earth-menu-list earth-account-menu acc-menu" role="menu">
                  <div className="acc-menu-head">
                    <span className="acc-menu-avatar" aria-hidden="true">{initials}</span>
                    <span className="acc-menu-who">
                      <strong>{user.name}</strong>
                      <span>{user.email}</span>
                    </span>
                  </div>
                  <div className="acc-menu-items">
                    {[
                      ['/my-maps', 'Offline maps', 'layers', '#2563eb'],
                      ['/profile', 'Account & history', 'user', '#7c3aed'],
                      ['/settings', 'Settings', 'settings', '#0891b2'],
                    ].map(([to, label, icon, color]) => (
                      <button key={to} type="button" role="menuitem" className="acc-menu-item" style={{ '--c': color }} onClick={() => navigate(to)}>
                        <span className="acc-menu-ico" aria-hidden="true">
                          <Icon name={icon} size={17} />
                        </span>
                        <span className="acc-menu-label">{label}</span>
                        <Icon name="chevron" size={15} className="acc-menu-chev" />
                      </button>
                    ))}
                  </div>
                  <button type="button" role="menuitem" className="acc-menu-logout" onClick={() => { logout(); navigate('/login'); }}>
                    <Icon name="logout" size={16} />
                    <span>Log out</span>
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="earth-signin">
              <Link to="/login" className="btn-premium btn-premium-sm">
                <Icon name="user" size={16} />
                Sign in
              </Link>
              <Link to="/register" className="earth-register">
                Create account
              </Link>
            </div>
          )}
        </div>
      </header>

      {mobileMenu && (
        <div className="earth-mobile-menu" role="menu">
          {MENUS.map((m) => (
            <section key={m.id}>
              <h3>{m.label}</h3>
              {m.items
                .filter((it) => !it.sep)
                .map((it) => (
                  <button
                    key={it.label}
                    type="button"
                    disabled={it.disabled}
                    onClick={() => {
                      setMobileMenu(false);
                      it.onClick?.();
                    }}
                  >
                    {it.checked !== undefined && <span className="earth-menu-check">{it.checked ? '✓' : ''}</span>}
                    {it.label}
                  </button>
                ))}
            </section>
          ))}
        </div>
      )}

      <div ref={containerRef} className="earth-canvas" />
      <div ref={photoLayerRef} className="earth-photo-layer" aria-label="Photos on the globe" />

      {photosActive && (
        <PhotoStrip
          photos={photos}
          state={photosState}
          selectedId={viewing?.id}
          onOpen={openPhoto}
          onRetry={() => setPhotoRetry((n) => n + 1)}
          onClose={() => togglePhotos(false)}
        />
      )}
      {viewing && (
        <PhotoGallery place={viewing} onClose={() => setViewing(null)} onFly={(p) => { setViewing(null); flyToPoint(p.lat, p.lng, 2500, 2); }} />
      )}

      {error && (
        <div className="earth-error" role="alert">
          <span>{typeof error === 'string' ? error : error.text}</span>
          {error.reload && (
            <button type="button" className="earth-error-reload" onClick={() => window.location.reload()}>
              Reload
            </button>
          )}
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss">
            ×
          </button>
          <Link to="/map">Open the 2D map</Link>
        </div>
      )}
      <div className={`earth-explore-wrap ${exploreOpen ? 'open' : ''} ${styleOpen ? 'covered' : ''}`}>
        <button type="button" className="earth-explore-close" onClick={() => setExploreOpen(false)} aria-label="Close explore">
          <Icon name="close" size={18} />
        </button>
        <EarthExplore
          uid={uid}
          online={online}
          worldNames={worldNames}
          center={camera.lat != null ? { lat: camera.lat, lng: camera.lng, height: camera.height } : null}
          getViewBox={getViewBox}
          onFly={onSearchSelect}
          results={exploreResults}
          onResults={(list) => {
            setExploreResults(list);
            setExploreSelected(null);
          }}
          selected={exploreSelected}
          onSelect={selectExplore}
          onRoute={showRoute}
          onNeedAccount={() => navigate('/login', { state: { from: '/' } })}
          onOpenMap={openRouteInMap}
          onStartNavigation={startNavigation}
          onOpenPhoto={(p) => setViewing(p)}
          directionsFirst={exploreDirections}
          directionsTarget={directionsTarget}
          onPlacePin={setExplorePlace}
        />
      </div>
      {searchPlace && !nav && !exploreOpen && (
        <SearchPlaceCard
          place={searchPlace}
          online={online}
          onClose={() => setSearchPlace(null)}
          onDirections={(p) => {
            setSearchPlace(null);
            setDirectionsTarget({ name: p.name, lat: p.lat, lng: p.lng, at: Date.now() });
            setExploreOpen(true);
          }}
          onSave={async (p) => {
            if (!uid) {
              navigate('/login', { state: { from: '/' } });
              return false;
            }
            await add({ name: p.name.slice(0, 100), latitude: p.lat, longitude: p.lng });
            return true;
          }}
          onOpenPhoto={(p) => setViewing(p)}
        />
      )}
      {nav && (
        <NavigationView
          userId={uid}
          nav={nav}
          onRoute={(r) => {
            showRoute(r, false);
            setNav((n) => (n ? { ...n, route: r } : n));
          }}
          onStop={stopNavigation}
          onProgress={setNavDone}
          following={follow}
          onRecenter={() => setFollow(true)}
        />
      )}
      {exploreRoute && !exploreOpen && !nav && (
        <div className="earth-route-bar" role="status">
          <span className="earth-route-bar-icon">
            <Icon name="navigation" size={18} />
          </span>
          <div>
            <strong>{formatRouteTime(exploreRoute.duration)}</strong>
            <span>{exploreRoute.distance >= 1000 ? `${(exploreRoute.distance / 1000).toFixed(exploreRoute.distance >= 100000 ? 0 : 1)} km` : `${exploreRoute.distance} m`}</span>
          </div>
          <button type="button" onClick={() => setExploreOpen(true)}>
            Details
          </button>
          {exploreRoute.geometry?.length > 1 && (
            <button type="button" className="earth-route-start" onClick={() => startNavigation(exploreRoute, { label: exploreRoute.toLabel })}>
              <Icon name="navigation" size={16} /> Start
            </button>
          )}
        </div>
      )}
      <button type="button" className="earth-explore-fab" onClick={() => setExploreOpen(true)} aria-label="Explore: weather, nearby places, directions">
        <Icon name="compass" size={18} /> Explore
      </button>

      {toast && (
        <div className="earth-toast" role="status">
          {toast}
        </div>
      )}

      {/* bottom-left: map style */}
      {/* phones: the imagery / place-name credits fold into this (i) button (licences need them) */}
      <button
        type="button"
        className={`earth-credit-toggle ${creditsOpen ? 'on' : ''}`}
        onClick={() => setCreditsOpen((o) => !o)}
        aria-expanded={creditsOpen}
        aria-label="Map data credits"
        title="Map data credits"
      >
        i
      </button>
      <div className="earth-style">
        <button type="button" className={`earth-style-thumb view-${viewStyle === 'map' ? 'default' : 'satellite'}`} onClick={() => setStyleOpen((o) => !o)} aria-expanded={styleOpen} title="Map settings" aria-label="Map settings" data-settings-toggle="">
          <span className="view-swatch" />
        </button>
      </div>

      {styleOpen && (
        <EarthSettings
          onClose={() => setStyleOpen(false)}
          type={mapType}
          onType={chooseType}
          offlineMap={!online}
          detail={detail}
          onDetail={chooseDetail}
          shown={{ names: namesPref, places: showPlaces, regions: showRegions, layers: showLayers }}
          onShown={changeShown}
          counts={{ places: locations.length, layers: collections.length }}
          imagery={{
            value: base,
            onChange: setBase,
            options: [
              { value: 'satellite', label: IMAGERY.satellite },
              { value: 'naturalEarth', label: IMAGERY.naturalEarth },
              ...(globeData.imagery.available ? [{ value: 'local', label: globeData.imagery.name }] : []),
              { value: 'osm', label: IMAGERY.osm, disabled: !online },
            ],
            notes: [
              base !== effectiveBase ? 'Not available offline - showing Natural Earth instead.' : null,
            ],
          }}
          visuals={{
            photos: photosActive,
            grid: showGrid,
            sky: showSky,
            relief: terrainOn,
            transit: showTransit,
            traffic: showTraffic,
            trafficAvailable: Boolean(TRAFFIC_SOURCE),
            terrainLocal: globeData.terrain.available && serverReachable,
          }}
          onVisual={changeVisual}
          online={online}
          hint={!detailBounds && mapStyle !== 'clean' && mapStyle !== 'map' ? 'Street names appear where map data is available (server area or your downloads).' : null}
        />
      )}

      {/* right side: download the place in view for offline use (needs internet) */}
      {online && (
        <button type="button" className="earth-download" onClick={openDownload} title="Download this area to use it without internet">
          <span className="earth-download-icon">
            <Icon name="cloudDown" size={18} />
          </span>
          <span className="earth-download-text">
            <strong>Download map</strong>
            <small>{camera.height < 150000 ? 'This area, for offline use' : 'Choose an area for offline use'}</small>
          </span>
        </button>
      )}

      {/* bottom-right: camera controls */}
      <div className="earth-controls" role="toolbar" aria-label="Camera">
        <button
          type="button"
          className={`earth-round earth-track ${tracking ? 'is-tracking' : ''} ${tracking && follow ? 'is-following' : ''}`}
          onClick={trackMe}
          title={tracking ? (follow ? 'Following your location' : 'Back to my location') : 'Track my location (GPS - works without internet)'}
          aria-label={tracking ? 'Back to my location' : 'Track my location'}
          aria-pressed={tracking && follow}
        >
          <Icon name="crosshair" size={20} />
        </button>
        <button type="button" className="earth-round" onClick={resetView} title="Reset view: north up, looking straight down" aria-label="Reset view">
          <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true">
            <circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
            <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5 19 19 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
        <button type="button" className={`earth-round earth-3d ${tilted ? 'on' : ''}`} onClick={toggle3d} title={tilted ? 'Look straight down (2D)' : 'Tilt the view (3D)'} aria-pressed={tilted} aria-label="3D view">
          3D
        </button>
        <button type="button" className="earth-round earth-compass" onClick={northUp} title="North up" aria-label={`Compass, heading ${Math.round((camera.heading + 360) % 360)} degrees. Click for north up`}>
          <svg viewBox="0 0 24 24" width="24" height="24" style={{ transform: `rotate(${-camera.heading}deg)` }} aria-hidden="true">
            <path d="M12 2.5 15 12H9z" fill="#e5484d" />
            <path d="M12 21.5 9 12h6z" fill="#cfd5dd" />
          </svg>
        </button>
        <div className="earth-zoom">
          <button type="button" onClick={() => zoom(-1)} title="Zoom out" aria-label="Zoom out">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path d="M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
          <button type="button" onClick={() => zoom(0.5)} title="Zoom in" aria-label="Zoom in">
            <Icon name="plus" size={20} />
          </button>
        </div>
      </div>

      {/* live GPS tracking */}
      {tracking && (
        <div className={`earth-trackbar ${fixStatus !== 'live' ? 'waiting' : approximate ? 'approx' : 'live'}`} role="status" aria-live="polite">
          <span className="earth-trackbar-dot" aria-hidden="true" />
          <span className="earth-trackbar-main">
            <strong>
              {fixStatus !== 'live'
                ? position
                  ? 'Waiting for GPS'
                  : 'Finding you…'
                : approximate
                  ? `Approximate location · ±${position.accuracy >= 1000 ? `${(position.accuracy / 1000).toFixed(1)} km` : `${Math.round(position.accuracy)} m`}`
                  : 'Live GPS'}
            </strong>
            <small>
              {fixStatus === 'live' && approximate
                ? 'Not a GPS fix - an estimate from Wi-Fi or the mobile network. Turn on GPS (phone: Location, high accuracy) and step outdoors; waiting for GPS…'
                : [
                position?.accuracy && fixStatus === 'live' ? `±${Math.round(position.accuracy)} m${quality === 'poor' ? ' (weak)' : ''}` : null,
                fixStatus === 'live' && position?.speed != null && position.speed >= 0.5 ? `${Math.round(position.speed * 3.6)} km/h` : null,
                trip.km >= 0.01 ? `${trip.km < 1 ? `${Math.round(trip.km * 1000)} m` : `${trip.km.toFixed(2)} km`} travelled` : null,
                fixStatus !== 'live' && position ? 'showing last known' : null,
                !online ? 'no internet needed' : null,
              ]
                .filter(Boolean)
                .join(' · ') || 'GPS on'}
            </small>
          </span>
          {!follow && (
            <button type="button" className="earth-trackbar-btn" onClick={trackMe}>
              <Icon name="crosshair" size={14} /> Follow
            </button>
          )}
          <button type="button" className="earth-trackbar-btn stop" onClick={stopTrip}>
            Stop
          </button>
        </div>
      )}

      {/* offline and zoomed in where nothing is downloaded: the map is only a world outline */}
      {!online &&
        camera.lat != null &&
        camera.height < 60000 &&
        !vectorRegions.some((r) => camera.lat >= r.bounds.south && camera.lat <= r.bounds.north && camera.lng >= r.bounds.west && camera.lng <= r.bounds.east) && (
          <div className="earth-rough-note" role="note">
            <Icon name="layers" size={15} />
            <span>
              <strong>No street map stored for this place.</strong> Offline, only a rough outline of land and sea is shown here, so
              positions near the coast can look off. Download this area while online to see its streets.
            </span>
          </div>
        )}

      {/* bottom status: camera position */}
      <div className="earth-status" aria-live="off">
        {cachingPct != null && <span>Saving Earth for offline use… {cachingPct}%</span>}
        {status === 'offline' && <span>Offline - showing data stored on this device</span>}
        <span className="mono">
          {camera.lat != null ? `${Math.abs(camera.lat).toFixed(4)}°${camera.lat >= 0 ? 'N' : 'S'} ${Math.abs(camera.lng).toFixed(4)}°${camera.lng >= 0 ? 'E' : 'W'}` : 'Space'}
        </span>
        <span>Camera {formatAltitude(camera.height)}</span>
      </div>

      {dialog === 'help' && (
        <div className="confirm-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setDialog(null)}>
          <div className="confirm-dialog earth-dialog" role="dialog" aria-labelledby="earth-help-title">
            <h2 id="earth-help-title">{touchHelp ? 'Touch controls' : 'Mouse and keyboard controls'}</h2>
            {touchHelp ? (
              <dl className="earth-keys">
                <dt>Drag one finger</dt>
                <dd>Spin the Earth / move the map</dd>
                <dt>Pinch</dt>
                <dd>Zoom in and out</dd>
                <dt>Two fingers up / down</dt>
                <dd>Tilt the view</dd>
                <dt>Two fingers, turn</dt>
                <dd>Rotate the view</dd>
                <dt>Compass</dt>
                <dd>Tap to turn north up</dd>
                <dt>Explore (middle button)</dt>
                <dd>Directions, weather and places nearby; offline it opens your downloaded maps</dd>
                <dt>Offline tab</dt>
                <dd>Your downloaded maps, routes and search without internet</dd>
              </dl>
            ) : (
            <dl className="earth-keys">
              <dt>Drag</dt>
              <dd>Spin the Earth / pan</dd>
              <dt>Scroll or + / −</dt>
              <dd>Zoom in and out</dd>
              <dt>Right-drag or Ctrl + drag</dt>
              <dd>Tilt and rotate the view</dd>
              <dt>Middle-drag</dt>
              <dd>Rotate around the centre</dd>
              <dt>/</dt>
              <dd>Search</dd>
              <dt>Compass</dt>
              <dd>Click to turn north up</dd>
              <dt>3D</dt>
              <dd>Tilt the view, or look straight down again</dd>
            </dl>
            )}
            <div className="confirm-actions">
              <button type="button" className="btn btn-primary" onClick={() => setDialog(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      {dialog === 'about' && (
        <div className="confirm-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setDialog(null)}>
          <div className="confirm-dialog earth-dialog about-box" role="dialog" aria-labelledby="earth-about-title">
            <button type="button" className="about-close" aria-label="Close" onClick={() => setDialog(null)}>
              <Icon name="close" size={18} />
            </button>
            <div className="about-hero">
              <img src="/icons/logo.svg" alt="" width="72" height="72" />
              <h2 id="earth-about-title">InnerMap</h2>
              <span className="about-version">Version {__APP_VERSION__}</span>
            </div>
            <p className="about-text">
              InnerMap is your map of the whole world – a 3D Earth, street maps and directions in one app.
              Download the places you need and search, explore and find your way even without internet.
            </p>
            <ul className="about-points">
              <li><Icon name="globe" size={18} /><span>3D Earth with satellite and street views</span></li>
              <li><Icon name="download" size={18} /><span>Offline maps, search and directions</span></li>
              <li><Icon name="shield" size={18} /><span>Your travel history stays on your device</span></li>
            </ul>
            <p className="about-foot">© {new Date().getFullYear()} InnerMap · Updated {__APP_BUILT__}</p>
          </div>
        </div>
      )}
      {dialog?.type === 'placemark' && (
        <div className="confirm-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setDialog(null)}>
          <form className="confirm-dialog earth-dialog" onSubmit={savePlacemark} aria-labelledby="earth-pm-title">
            <h2 id="earth-pm-title">New placemark</h2>
            <p className="mono small">
              {dialog.lat.toFixed(6)}, {dialog.lng.toFixed(6)}
            </p>
            <label className="field">
              <span>Name</span>
              <input autoFocus maxLength={100} value={placeName} onChange={(e) => setPlaceName(e.target.value)} placeholder="e.g. Home, Camp site" />
            </label>
            <div className="confirm-actions">
              <button type="button" className="btn" onClick={() => setDialog(null)}>
                Cancel
              </button>
              <button className="btn btn-primary" disabled={!placeName.trim()}>
                Save placemark
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
