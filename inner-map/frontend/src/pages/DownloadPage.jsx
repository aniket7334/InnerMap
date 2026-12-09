import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/AuthContext';
import { useConnectivity } from '../hooks/ConnectivityContext';
import { useLocation } from '../hooks/LocationContext';
import { useMapProvider } from '../hooks/ProviderContext';
import { useRegions } from '../hooks/useRegions';
import MapView from '../maps/MapView';
import Alert from '../components/Alert';
import ProgressBar from '../components/ProgressBar';
import Icon from '../components/Icon';
import { DOWNLOAD_LIMITS } from '../maps/providers';
import { boundsAround, boundsAreaKm2, boundsIntersection, toBoundsObject } from '../maps/tileMath';
import { estimateDownload, exactMapSize, startDownload, cancelDownload, pauseDownload, estimatePack, PACKS } from '../offline/downloadManager';
import { downloadProgress } from '../offline/downloadProgress';
import { formatBytes, getStorageEstimate } from '../offline/storage';
import { searchPlaces } from '../services/geocodeService';
import { fetchRoutingInfo } from '../services/routingApi';
import { requestMapArea, fetchMapAreaJob, MAX_AREA_SPAN_DEG } from '../services/mapAreaApi';
import { errorMessage } from '../services/api';

const boundsContain = (outer, inner) =>
  inner.west >= outer.west && inner.east <= outer.east && inner.south >= outer.south && inner.north <= outer.north;

const MODES = [
  { id: 'coverage', label: 'Data area', icon: 'database', vectorOnly: true },
  { id: 'view', label: 'View', icon: 'expand' },
  { id: 'draw', label: 'Draw', icon: 'edit' },
  { id: 'search', label: 'Search', icon: 'search' },
  { id: 'around', label: 'Near me', icon: 'crosshair' },
];

function boundsFromParams(params) {
  const keys = ['south', 'west', 'north', 'east'];
  const values = keys.map((k) => Number(params.get(k)));
  if (values.some((v) => !Number.isFinite(v))) return null;
  const [south, west, north, east] = values;
  return south < north && west < east ? { south, west, north, east } : null;
}

const PREVIEWS = [
  { id: 'default', label: 'Map', icon: 'map' },
  { id: 'satellite', label: 'Satellite', icon: 'globe' },
  { id: 'terrain', label: 'Terrain', icon: 'mountain' },
];

const sameBounds = (a, b) =>
  a && b && a.south === b.south && a.north === b.north && a.west === b.west && a.east === b.east;

export default function DownloadPage() {
  const { user } = useAuth();
  const { status } = useConnectivity();
  const { position, locateOnce } = useLocation();
  const { provider, providers, setProviderId, coverage, refreshCoverage } = useMapProvider();
  const { regions } = useRegions(user.id);
  const [params] = useSearchParams();

  const isVector = provider.kind === 'vector';
  const serverArea = isVector && coverage?.available ? coverage.bounds : null;
  const prefill = useMemo(() => boundsFromParams(params), []); // eslint-disable-line react-hooks/exhaustive-deps

  const zoomOptions = useMemo(() => {
    const out = [];
    for (let z = provider.minZoom; z <= provider.maxZoom; z += 1) out.push(z);
    return out;
  }, [provider]);
  const clampZoom = (z) => Math.min(provider.maxZoom, Math.max(provider.minZoom, z));

  const [mode, setMode] = useState(prefill || !serverArea ? 'view' : 'coverage');
  const [selection, setSelection] = useState(prefill || serverArea);
  const [fitTo, setFitTo] = useState(prefill || serverArea);
  const [name, setName] = useState(params.get('name') || '');
  const [zoomMin, setZoomMin] = useState(() =>
    clampZoom(params.get('zmin') !== null ? Number(params.get('zmin')) || 0 : isVector ? 10 : 8)
  );
  const [zoomMax, setZoomMax] = useState(() =>
    clampZoom(params.get('zmax') !== null ? Number(params.get('zmax')) || 0 : 16)
  );
  const [firstCorner, setFirstCorner] = useState(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [radiusKm, setRadiusKm] = useState(5);
  const [error, setError] = useState(null);
  const [startedId, setStartedId] = useState(null);
  // Offline directions: does the server have road data covering the selection?
  const [routingInfo, setRoutingInfo] = useState(null);
  const [withRouting, setWithRouting] = useState(true);
  useEffect(() => {
    if (status !== 'online') return;
    fetchRoutingInfo()
      .then(setRoutingInfo)
      .catch(() => setRoutingInfo(null));
  }, [status]);
  const mapRef = useRef(null);
  // Preview of the area before downloading (a live view of the source, not a stored picture).
  const [preview, setPreview] = useState('default');
  // Optional data packs.
  const [packs, setPacks] = useState({ satellite: false, terrain: false });
  const [storageInfo, setStorageInfo] = useState(null);
  useEffect(() => {
    getStorageEstimate().then(setStorageInfo).catch(() => {});
  }, [regions.length]);

  // Server coverage can arrive after the first render (metadata request).
  useEffect(() => {
    if (!selection && !prefill && serverArea) {
      setSelection(serverArea);
      setFitTo({ ...serverArea });
      setMode('coverage');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverArea]);

  // Keep zooms valid when the provider changes.
  useEffect(() => {
    setZoomMin((z) => clampZoom(z));
    setZoomMax((z) => clampZoom(z));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider.id]);

  const job = regions.find((r) => r.id === startedId) || regions.find((r) => r.status === 'downloading');
  const activePack = Object.entries(job?.packs || {}).find(([, p]) => p.status === 'downloading');
  const busy = job?.status === 'downloading' || Boolean(activePack);

  // Vector data only exists inside the areas (cities) the server has. A selection inside one is
  // downloaded whole; otherwise the server can prepare that area first, or just the overlap
  // with an existing area is downloaded.
  const dataAreas = useMemo(
    () => (isVector && coverage?.available ? (coverage.areas?.length ? coverage.areas : [{ id: 'server', name: 'Server area', bounds: coverage.bounds }]) : []),
    [isVector, coverage]
  );
  const containing = selection ? dataAreas.find((a) => boundsContain(a.bounds, selection)) : null;
  const overlap = useMemo(() => {
    if (!selection || containing) return null;
    const parts = dataAreas.map((a) => boundsIntersection(selection, a.bounds)).filter(Boolean);
    return parts.sort((a, b) => boundsAreaKm2(b) - boundsAreaKm2(a))[0] || null;
  }, [selection, containing, dataAreas]);
  const target = !isVector || !dataAreas.length ? selection : containing ? selection : overlap;
  const needsPrep = Boolean(isVector && dataAreas.length && selection && !containing);
  const prepTooBig = Boolean(selection && (selection.east - selection.west > MAX_AREA_SPAN_DEG || selection.north - selection.south > MAX_AREA_SPAN_DEG));
  const outsideServerArea = Boolean(selection && dataAreas.length && !target);
  const clipped = Boolean(target && selection && !sameBounds(target, selection));

  // Preparing map data on the server for a new area.
  const [prep, setPrep] = useState(null); // job from the server
  const prepRunning = prep && (prep.status === 'queued' || prep.status === 'running');
  useEffect(() => {
    if (!prepRunning) return undefined;
    const t = setInterval(async () => {
      try {
        const j = await fetchMapAreaJob(prep.id);
        setPrep(j);
        if (j.status === 'done') await refreshCoverage();
      } catch (err) {
        setPrep((p) => ({ ...p, status: 'failed', error: errorMessage(err, 'Lost contact with the server.') }));
      }
    }, 1500);
    return () => clearInterval(t);
  }, [prepRunning, prep?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const prepareArea = async () => {
    setError(null);
    try {
      const out = await requestMapArea(name.trim() || 'Map area', selection);
      if (out.existing) {
        await refreshCoverage();
        return;
      }
      setPrep(out.job);
    } catch (err) {
      setError(errorMessage(err, 'Could not start preparing this area.'));
    }
  };
  const effectiveMax = isVector ? provider.maxZoom : zoomMax;

  const estimate = useMemo(
    () => (target ? estimateDownload(provider, target, zoomMin, effectiveMax) : { tiles: 0, bytes: 0 }),
    [provider, target, zoomMin, effectiveMax]
  );
  // the exact size of the map from the server (a guess from the tile count until it answers)
  const [exactMap, setExactMap] = useState(null); // { key, bytes, tiles }
  const exactKey = target ? [target.south, target.west, target.north, target.east, estimate.dataZoomMin, estimate.dataZoomMax, provider.id].join('|') : '';
  useEffect(() => {
    if (!target || !isVector) return undefined;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      const r = await exactMapSize(provider, target, estimate.dataZoomMin, estimate.dataZoomMax, ctrl.signal);
      if (r) setExactMap({ key: exactKey, bytes: r.bytes, tiles: r.tiles });
    }, 350);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [exactKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const mapBytes = exactMap?.key === exactKey ? exactMap.bytes : null;
  const packEstimates = useMemo(() => {
    const out = {};
    for (const id of Object.keys(PACKS)) out[id] = target ? estimatePack(id, target, zoomMin, null) : { tiles: 0, bytes: 0 };
    return out;
  }, [target, zoomMin]);
  const chosenPacks = Object.keys(PACKS).filter((id) => packs[id] && PACKS[id].source.offlineAllowed);
  const totalTiles = estimate.tiles + chosenPacks.reduce((n, id) => n + packEstimates[id].tiles, 0);
  const totalBytes = (mapBytes ?? estimate.bytes) + chosenPacks.reduce((n, id) => n + packEstimates[id].bytes, 0);
  const totalExact = mapBytes != null && chosenPacks.length === 0;
  const tooBig = totalTiles > DOWNLOAD_LIMITS.maxTilesPerDownload;
  const lowStorage = storageInfo?.available != null && totalBytes > storageInfo.available * 0.9;
  // Our own server's tiles need the API reachable; other providers just need internet.
  const sourceReachable = provider.servedByApp ? status === 'online' : status !== 'offline';

  // road data: the server's main graph and one per map area (built automatically)
  const touches = (rb) => rb && target && target.south < rb.north && target.north > rb.south && target.west < rb.east && target.east > rb.west;
  const coverageList = routingInfo?.offline?.coverage || (routingInfo?.offline?.available ? [routingInfo.offline.bounds] : []);
  const routingAvailable = coverageList.some(touches);
  const roadsPreparing = !routingAvailable ? (routingInfo?.offline?.areas || []).find((a) => touches(a.bounds) && (a.status === 'building' || a.status === 'queued')) : null;

  const canDownload =
    provider.offlineAllowed &&
    sourceReachable &&
    target &&
    name.trim() &&
    !tooBig &&
    !lowStorage &&
    !busy &&
    !prepRunning &&
    zoomMin <= effectiveMax;

  const useCurrentView = () => {
    if (!mapRef.current) return;
    setSelection(toBoundsObject(mapRef.current.getBounds()));
  };

  const onMapClick = (latlng) => {
    if (mode !== 'draw') return;
    if (!firstCorner) {
      setFirstCorner(latlng);
      setSelection(null);
      return;
    }
    setSelection({
      south: Math.min(firstCorner.lat, latlng.lat),
      north: Math.max(firstCorner.lat, latlng.lat),
      west: Math.min(firstCorner.lng, latlng.lng),
      east: Math.max(firstCorner.lng, latlng.lng),
    });
    setFirstCorner(null);
  };

  const doSearch = async (e) => {
    e.preventDefault();
    setError(null);
    setSearching(true);
    try {
      const found = await searchPlaces(query);
      setResults(found);
      if (!found.length) setError('No places found. Try a different spelling.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSearching(false);
    }
  };

  // a city or area picked in the search bar at the top: it becomes the area to download
  useEffect(() => {
    const onPick = (e) => {
      const row = e.detail;
      if (!row) return;
      // places without an outline (a street, a shop): about 3 km around the point
      const b = row.bounds || (row.lat != null ? { south: row.lat - 0.015, north: row.lat + 0.015, west: row.lng - 0.015, east: row.lng + 0.015 } : null);
      if (!b) return;
      setError(null);
      setResults([]);
      setSelection({ ...b });
      setFitTo({ ...b });
      setName(String(row.name || '').split(',')[0].trim());
      setStartedId(null);
    };
    window.addEventListener('innermap:download-pick', onPick);
    return () => window.removeEventListener('innermap:download-pick', onPick);
  }, []);

  const pickResult = (r) => {
    setSelection(r.bounds);
    setFitTo(r.bounds);
    if (!name) setName(r.name.split(',')[0]);
    setResults([]);
  };

  const useAroundMe = async () => {
    setError(null);
    try {
      const p = position || (await locateOnce());
      const b = boundsAround(p.lat, p.lng, radiusKm);
      setSelection(b);
      setFitTo(b);
      if (!name) setName(`Around me (${radiusKm} km)`);
    } catch {
      setError('Could not get your location. Check the location permission.');
    }
  };

  // A map that is already on this device (same name, or nearly the same area with the same map):
  // ask first instead of storing it twice.
  const [duplicate, setDuplicate] = useState(null);
  const findDuplicate = () => {
    if (!target) return null;
    const want = name.trim().toLowerCase();
    const area = boundsAreaKm2(target);
    return (
      regions.find((r) => {
        if (r.status === 'failed' || r.status === 'cancelled' || r.providerId !== provider.id || !r.bounds) return false;
        if (want && (r.name || '').trim().toLowerCase() === want) return true;
        const both = boundsIntersection(target, r.bounds);
        if (!both) return false;
        const shared = boundsAreaKm2(both);
        return shared >= 0.9 * area && shared >= 0.9 * boundsAreaKm2(r.bounds);
      }) || null
    );
  };
  const onDownloadClick = () => {
    const dup = findDuplicate();
    if (dup) setDuplicate(dup);
    else start();
  };

  const start = async () => {
    setDuplicate(null);
    setError(null);
    try {
      const region = await startDownload({
        userId: user.id,
        name,
        bounds: target,
        zoomMin,
        zoomMax: effectiveMax,
        providerId: provider.id,
        withRouting: routingAvailable && withRouting,
        packs: chosenPacks,
      });
      setStartedId(region.id);
    } catch (err) {
      setError(err.message);
    }
  };

  const mapPanel = (
    <div className="workspace-map">
      <MapView
        className="map-fill"
        initialCenter={position ? [position.lat, position.lng] : undefined}
        initialZoom={position ? 12 : undefined}
        selection={selection}
        regions={regions}
        fitTo={fitTo}
        view={preview}
        onReady={(m) => (mapRef.current = m)}
        onClick={onMapClick}
      >
        <div className="preview-switch" role="radiogroup" aria-label="Preview">
          <span className="preview-switch-label">
            <Icon name="eye" size={15} />
            <span>Preview</span>
          </span>
          {PREVIEWS.map((p) => (
            <button
              type="button"
              key={p.id}
              role="radio"
              aria-checked={preview === p.id}
              className={preview === p.id ? 'active' : ''}
              onClick={() => setPreview(p.id)}
            >
              <Icon name={p.icon} size={15} />
              <span>{p.label}</span>
            </button>
          ))}
        </div>
        {mode === 'draw' && (
          <div className="map-hint">{firstCorner ? 'Click the opposite corner' : 'Click the first corner of the area'}</div>
        )}
      </MapView>
    </div>
  );

  return (
    <div className="workspace dl-workspace">
      {mapPanel}
      <aside className="workspace-panel">
      <header className="panel-header">
        <h1>Download area</h1>
      </header>

      {!provider.offlineAllowed && (
        <Alert tone="warning">
          <strong>{provider.label} cannot be downloaded.</strong> {provider.offlineBlockedReason}{' '}
          {providers.some((p) => p.id === 'local-vector') && (
            <button className="link-btn" onClick={() => setProviderId('local-vector')}>
              Switch to Inner Map Offline
            </button>
          )}
        </Alert>
      )}
      {status === 'offline' && <Alert tone="warning">You are offline. Connect to the internet to download maps.</Alert>}
      {status === 'limited' && provider.servedByApp && (
        <Alert tone="warning">The Inner Map server is not reachable, so its map data cannot be downloaded now.</Alert>
      )}
      {isVector && coverage?.available === false && (
        <Alert tone="warning">
          The server has no vector map file yet. Create one as described in <code>backend/data/README.md</code>.
        </Alert>
      )}
      <Alert tone="error" onClose={error ? () => setError(null) : undefined}>
        {error}
      </Alert>

        <section className="panel-section">
          <span className="section-label">Area</span>
          <div className="tabs" role="tablist">
            {MODES.filter((m) => !m.vectorOnly || serverArea).map((m) => (
              <button
                key={m.id}
                role="tab"
                aria-selected={mode === m.id}
                className={`tab ${mode === m.id ? 'active' : ''}`}
                onClick={() => {
                  setMode(m.id);
                  setFirstCorner(null);
                }}
              >
                <Icon name={m.icon} size={15} />
                <span>{m.label}</span>
              </button>
            ))}
          </div>

          <div className="tab-panel">
            {mode === 'coverage' && serverArea && (
              <>
                <div className="area-chips">
                  {dataAreas.map((a) => (
                    <button
                      key={a.id}
                      className={`btn btn-ghost btn-sm ${selection && sameBounds(selection, a.bounds) ? 'active' : ''}`}
                      onClick={() => {
                        setSelection(a.bounds);
                        setFitTo({ ...a.bounds });
                        if (!name) setName(a.name);
                      }}
                    >
                      {a.name}
                    </button>
                  ))}
                </div>
              </>
            )}
            {mode === 'view' && (
              <>
                <p className="muted small">Pan and zoom the map to the area you want, then:</p>
                <button className="btn btn-ghost" onClick={useCurrentView}>
                  Use current map view
                </button>
              </>
            )}
            {mode === 'draw' && <p className="muted small">Click two opposite corners on the map to draw the area.</p>}
            {mode === 'search' && (
              <>
                <form className="row" onSubmit={doSearch}>
                  <input
                    placeholder="e.g. Bandra, Colaba"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  <button className="btn btn-primary" disabled={!query.trim() || searching || status === 'offline'}>
                    <Icon name="search" size={14} /> {searching ? '...' : 'Search'}
                  </button>
                </form>
                {results.length > 0 && (
                  <ul className="result-list">
                    {results.map((r) => (
                      <li key={r.id}>
                        <button onClick={() => pickResult(r)}>
                          <strong>{r.name.split(',')[0]}</strong>
                          <span className="muted small">{r.name}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
            {mode === 'around' && (
              <div className="stack">
                <label className="field">
                  <span>Radius: {radiusKm} km</span>
                  <input
                    type="range"
                    min="1"
                    max="50"
                    value={radiusKm}
                    onChange={(e) => setRadiusKm(Number(e.target.value))}
                  />
                </label>
                <button className="btn btn-ghost" onClick={useAroundMe}>
                  <Icon name="crosshair" size={14} /> Select around my location
                </button>
              </div>
            )}
          </div>
        </section>

        <section className="panel-section">
          <span className="section-label">Details</span>
          <label className="field">
            <span>Name</span>
            <input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder="e.g. Mumbai" />
          </label>

          <div className="row two">
            <label className="field">
              <span>Min zoom</span>
              <select value={zoomMin} onChange={(e) => setZoomMin(Number(e.target.value))}>
                {zoomOptions.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Max zoom</span>
              <select value={effectiveMax} disabled={isVector} onChange={(e) => setZoomMax(Number(e.target.value))}>
                {zoomOptions.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {!isVector && <p className="muted tiny">Zoom 10 ≈ region, 13 ≈ town, 16 ≈ streets, 18 ≈ buildings. Each extra level ≈ 4× more tiles.</p>}
          {routingAvailable ? (
            <label className="check">
              <input type="checkbox" checked={withRouting} onChange={(e) => setWithRouting(e.target.checked)} />
              <span>
                Include road data for offline directions
              </span>
            </label>
          ) : (
            routingInfo && (
              <p className="muted tiny">
                {roadsPreparing
                  ? `Road data for offline directions is being prepared on the server${roadsPreparing.progress != null ? ` (${Math.round(roadsPreparing.progress * 100)}%)` : ''}. Download the map now and add the road data later from Offline maps (⋮ → Add road data), or wait a few minutes.`
                  : 'Road data for offline directions is not on the server for this area yet. It is prepared automatically for every map area the server has (Data area); for another place, prepare the area first.'}
              </p>
            )
          )}
        </section>

        <section className="panel-section">
          <span className="section-label">Data to store offline</span>
          <ul className="pack-list">
            <li>
              <strong>Map</strong> <span className="muted small">({provider.label})</span>
              <span className="pack-size" title={mapBytes != null ? 'Exact size, from the server' : 'Estimate'}>
                {mapBytes != null ? formatBytes(mapBytes) : `~${formatBytes(estimate.bytes)}`}
              </span>
            </li>
            {isVector && (
              <li>
                <strong>Place and business search</strong>
                <span className="pack-size">built on this device</span>
                <small className="muted block">Made from the map data after download; no extra download. Only names that exist in the data.</small>
              </li>
            )}
            {Object.entries(PACKS).map(([id, def]) => {
              const est = packEstimates[id];
              const allowed = def.source.offlineAllowed;
              return (
                <li key={id}>
                  <label className="check">
                    <input type="checkbox" checked={Boolean(packs[id]) && allowed} disabled={!allowed} onChange={(e) => setPacks((p) => ({ ...p, [id]: e.target.checked }))} />
                    <span>
                      <strong>{def.label}</strong>
                      {!allowed && <small className="muted block">Downloading is not allowed for this source.</small>}
                    </span>
                  </label>
                  <span className="pack-size">{target ? `~${formatBytes(est.bytes)}` : '–'}</span>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="panel-section">
          <span className="section-label">Download summary</span>
          <div className="estimate">
            {target ? (
              <>
                <div className="stat stat-area">
                  <Icon name="expand" size={18} />
                  <span className="muted small">Area</span>
                  <strong>{Math.round(boundsAreaKm2(target)).toLocaleString()} km²</strong>
                </div>
                <div className="stat stat-tiles">
                  <Icon name="layers" size={18} />
                  <span className="muted small">Tiles</span>
                  <strong className={tooBig ? 'error-text' : ''}>{totalTiles.toLocaleString()}</strong>
                </div>
                <div className="stat stat-size">
                  <Icon name="cloudDown" size={18} />
                  <span className="muted small">{totalExact ? 'Download size' : 'Est. size'}</span>
                  <strong className={lowStorage ? 'error-text' : ''}>
                    {totalExact ? '' : '~'}
                    {formatBytes(totalBytes)}
                  </strong>
                </div>
                {storageInfo?.available != null && (
                  <div className="stat stat-free">
                    <Icon name="database" size={18} />
                    <span className="muted small">Free storage</span>
                    <strong>{formatBytes(storageInfo.available)}</strong>
                  </div>
                )}
              </>
            ) : (
              <span className="muted small">No area selected yet.</span>
            )}
          </div>
          {zoomMin > effectiveMax && <p className="error-text small">Min zoom must not exceed max zoom.</p>}
          {needsPrep && (
            <div className="prep-box">
              {prepRunning ? (
                <>
                  <strong className="small">Preparing map data for “{prep.name}” on the server…</strong>
                  <ProgressBar value={Math.round((prep.progress || 0) * 100)} max={100} label="Preparing map data" />
                  <span className="muted tiny">
                    {prep.status === 'queued'
                      ? 'Waiting for another area to finish.'
                      : prep.phase === 'tiles'
                        ? `Copying OpenStreetMap data… ${Math.round((prep.progress || 0) * 100)}%`
                        : 'Finding the map data for this area…'}{' '}
                    Usually under a minute for a city. You can stay on this page.
                  </span>
                </>
              ) : (
                <>
                  <p className="small">
                    {outsideServerArea
                      ? 'The server has no offline map data for this area yet.'
                      : 'Only part of this area has offline map data on the server.'}{' '}
                    It can fetch this city’s OpenStreetMap data once - after that it can be downloaded and used offline like the others.
                  </p>
                  {prep?.status === 'failed' && <p className="error-text small">{prep.error}</p>}
                  {prepTooBig ? (
                    <p className="error-text small">Choose a smaller area first: one city at a time (at most about 110 km across).</p>
                  ) : (
                    <button className="btn btn-primary btn-sm" onClick={prepareArea} disabled={status !== 'online'}>
                      <Icon name="download" size={14} /> Prepare map data for this area
                    </button>
                  )}
                  {clipped && !outsideServerArea && <p className="muted tiny">Or download now: only the part inside an existing area is included.</p>}
                </>
              )}
            </div>
          )}
          {prep?.status === 'done' && !needsPrep && (
            <p className="success-text small">Map data for “{prep.name}” is ready on the server. You can download it now.</p>
          )}
          {lowStorage && <p className="error-text small">Not enough free browser storage for this selection. Untick a pack, choose a smaller area or delete other offline maps.</p>}
          {tooBig && (
            <p className="error-text small">
              Too many tiles (limit {DOWNLOAD_LIMITS.maxTilesPerDownload.toLocaleString()}). Make the area smaller or
              raise the minimum zoom.
            </p>
          )}

          {busy ? (
            <div className="job">
              <div className="row between">
                <strong>Downloading “{job.name}”</strong>
                <span className="row">
                  <button className="btn btn-sm" onClick={() => pauseDownload(job.id)}>
                    Pause
                  </button>
                  <button className="btn btn-danger-soft btn-sm" onClick={() => cancelDownload(job.id)}>
                    Cancel
                  </button>
                </span>
              </div>
              {activePack ? (
                <>
                  <ProgressBar value={activePack[1].doneCount} max={activePack[1].tileCount} label={`${PACKS[activePack[0]]?.label} progress`} />
                  <div className="muted small">
                    {PACKS[activePack[0]]?.label}: {activePack[1].doneCount.toLocaleString()} / {activePack[1].tileCount.toLocaleString()} tiles ·{' '}
                    {formatBytes(activePack[1].size)}
                    {activePack[1].failedCount > 0 && ` · ${activePack[1].failedCount} failed`}
                  </div>
                </>
              ) : (
                <>
                  <ProgressBar value={job.doneCount} max={job.tileCount} label="Download progress" />
                  <div className="muted small">
                    Map: {downloadProgress(job).text}
                    {job.failedCount > 0 && ` · ${job.failedCount} tiles failed`}
                  </div>
                </>
              )}
              {Object.keys(job.packs || {}).length > 0 && (
                <p className="muted small">
                  Then: {Object.entries(job.packs).map(([id, p]) => `${PACKS[id]?.label || id} (${p.tileCount.toLocaleString()} tiles)`).join(', ')}
                </p>
              )}
              <p className="muted tiny">You can keep using the app - the download continues in the background.</p>
            </div>
          ) : (
            <button className="btn btn-primary btn-block" disabled={!canDownload} onClick={onDownloadClick}>
              <Icon name="download" /> Download for offline use
            </button>
          )}

          {job && !busy && job.id === startedId && (
            <Alert tone={job.status === 'completed' ? 'success' : 'warning'}>
              {job.status === 'completed'
                ? `“${job.name}” map is ready offline (${formatBytes(job.size)}).${Object.keys(job.packs || {}).length ? ' Data packs continue downloading - see Offline maps.' : ''}`
                : job.error || `Download ${job.status}.`}{' '}
              <Link to="/my-maps" className="btn btn-primary btn-sm dl-done-link">
                <Icon name="layers" size={14} /> View in Offline maps
              </Link>
            </Alert>
          )}
        </section>
      </aside>

      {duplicate && (
        <div className="confirm-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setDuplicate(null)}>
          <div className="confirm-dialog dl-dup-dialog" role="alertdialog" aria-labelledby="dl-dup-title">
            <span className="dl-dup-icon" aria-hidden="true">
              <Icon name="layers" size={24} />
            </span>
            <h2 id="dl-dup-title">Already downloaded</h2>
            <p>
              {(duplicate.name || '').trim().toLowerCase() === name.trim().toLowerCase()
                ? <>A map named <strong>“{duplicate.name}”</strong> is already on this device</>
                : <>This area is already on this device as <strong>“{duplicate.name}”</strong></>}
              {duplicate.size ? ` (${formatBytes(duplicate.size)})` : ''}
              {duplicate.status === 'downloading' ? ' and is downloading now.' : '.'} Download it again anyway?
            </p>
            <div className="confirm-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setDuplicate(null)}>
                Cancel
              </button>
              <Link to="/my-maps" className="btn btn-ghost">
                Open Offline maps
              </Link>
              <button type="button" className="btn btn-primary" onClick={start}>
                Download again
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
