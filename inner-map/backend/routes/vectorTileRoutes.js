// GET /tiles/vector/metadata        -> coverage (areas, bounds, zooms, attribution) of the local archives
// GET /tiles/vector/:z/:x/:y.mvt    -> one Mapbox Vector Tile (204 = no data for that tile)
// GET /tiles/vector/size?south=&west=&north=&east=&minzoom=&maxzoom=
//                                   -> { tiles, bytes } exact download size of an area (before it starts)
// GET /tiles/vector/bundle?z=&x0=&x1=&y0=&y1=
//                                   -> many tiles in one binary answer (fast downloads, see pmtilesService)
//
// These are public (no JWT) on purpose: map tiles are not user data, and Leaflet must be
// able to show the basemap on the login screen too.
const router = require('express').Router();
const config = require('../config/env');
const pmtiles = require('../services/pmtilesService');
const { areaNames } = require('../services/areaService');
const { asyncHandler } = require('../middleware/errorHandler');

router.get(
  '/metadata',
  asyncHandler(async (_req, res) => {
    const info = await pmtiles.getInfo(config.vectorTilesFile, config.vectorAreasDir, areaNames());
    res.set('Cache-Control', 'no-cache');
    res.json(info);
  })
);

const MAX_SIZE_TILES = 200000;
const MAX_BUNDLE_TILES = 1024;
const lon2x = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const lat2y = (lat, z) => {
  const r = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
};
const clampT = (v, z) => Math.max(0, Math.min(2 ** z - 1, v));

router.get(
  '/size',
  asyncHandler(async (req, res) => {
    const [south, west, north, east, minzoom, maxzoom] = ['south', 'west', 'north', 'east', 'minzoom', 'maxzoom'].map((k) => Number(req.query[k]));
    if (![south, west, north, east, minzoom, maxzoom].every(Number.isFinite) || south >= north || west >= east || minzoom < 0 || maxzoom > 22 || minzoom > maxzoom) {
      return res.status(400).json({ message: 'Give south, west, north, east, minzoom and maxzoom.' });
    }
    const ranges = [];
    let count = 0;
    for (let z = minzoom; z <= maxzoom; z += 1) {
      const r = { z, x0: clampT(lon2x(west, z), z), x1: clampT(lon2x(east, z), z), y0: clampT(lat2y(north, z), z), y1: clampT(lat2y(south, z), z) };
      count += (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1);
      ranges.push(r);
    }
    if (count > MAX_SIZE_TILES) return res.status(413).json({ message: 'The area is too large to measure.' });
    const out = await pmtiles.measure(config.vectorTilesFile, config.vectorAreasDir, ranges);
    res.set('Cache-Control', 'no-cache');
    return res.json({ ...out, requested: count });
  })
);

router.get(
  '/bundle',
  asyncHandler(async (req, res) => {
    const [z, x0, x1, y0, y1] = ['z', 'x0', 'x1', 'y0', 'y1'].map((k) => Number(req.query[k]));
    const n = 2 ** z;
    const ok = [z, x0, x1, y0, y1].every(Number.isInteger) && z >= 0 && z <= 22 && x0 >= 0 && y0 >= 0 && x1 < n && y1 < n && x0 <= x1 && y0 <= y1;
    if (!ok) return res.status(400).json({ message: 'Invalid tile range' });
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_BUNDLE_TILES) return res.status(413).json({ message: `At most ${MAX_BUNDLE_TILES} tiles per bundle` });
    const { buffer, tiles } = await pmtiles.bundle(config.vectorTilesFile, config.vectorAreasDir, { z, x0, x1, y0, y1 });
    res.set({ 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Tile-Count': String(tiles), 'Access-Control-Expose-Headers': 'X-Tile-Count' });
    return res.send(buffer);
  })
);

router.get(
  '/:z/:x/:y.mvt',
  asyncHandler(async (req, res) => {
    const z = Number(req.params.z);
    const x = Number(req.params.x);
    const y = Number(req.params.y);
    const n = 2 ** z;
    if (![z, x, y].every(Number.isInteger) || z < 0 || z > 22 || x < 0 || y < 0 || x >= n || y >= n) {
      return res.status(400).json({ message: 'Invalid tile coordinates' });
    }
    const tile = await pmtiles.getTile(config.vectorTilesFile, config.vectorAreasDir, z, x, y);
    // 204 = "valid tile address, but no archive has data there" (outside the extracted areas).
    // Not cached for long: the area may be prepared later.
    if (!tile) return res.status(204).set('Cache-Control', 'no-cache').end();
    res.set({
      'Content-Type': 'application/vnd.mapbox-vector-tile',
      'Cache-Control': 'public, max-age=86400',
    });
    return res.send(tile);
  })
);

module.exports = router;
