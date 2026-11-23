// Calls to the backend's /api/routing endpoints.
import api from './api';
import { encodeGraph, decodeGraph, packBytes, unpackGraph, canGzip } from '../../../shared/routing/compact.mjs';

export async function fetchRoutingInfo() {
  const { data } = await api.get('/routing/info');
  return data; // { online: {provider,label,profiles}, offline: {available,bounds,...} }
}

/** Online route through the configured provider (OSRM / GraphHopper / local), proxied by the backend. */
export async function fetchOnlineRoute(profile, from, to) {
  const { data } = await api.get('/routing/route', {
    params: { profile, from: `${from.lat},${from.lng}`, to: `${to.lat},${to.lng}` },
    timeout: 30000,
  });
  return data.route;
}

/**
 * The road data for an area, in the compact format (shared/routing/compact.mjs): returns the
 * gzip file to store as it is (`packed`, a Blob) and the unpacked graph (for its details).
 * A server without the compact format sends JSON - that is converted here.
 */
export async function fetchRoadGraph(bounds, signal) {
  let data;
  try {
    ({ data } = await api.get('/routing/graph', {
      // a phone that cannot gunzip by itself gets it unzipped by the network layer instead
      params: { ...bounds, format: 'compact', ...(canGzip() ? {} : { transport: 'gzip' }) },
      timeout: 120000,
      signal,
      responseType: 'arraybuffer',
      transformResponse: (r) => r,
    }));
  } catch (err) {
    // the error reply is JSON in an ArrayBuffer here: read it, so the server's message shows
    // (and "still preparing" can be recognised) instead of "Request failed with status code 404"
    const body = err.response?.data;
    if (body instanceof ArrayBuffer) {
      try {
        err.response.data = JSON.parse(new TextDecoder().decode(body));
        if (err.response.data?.message) err.message = err.response.data.message;
      } catch {
        /* not JSON */
      }
    }
    throw err;
  }
  let bytes = new Uint8Array(data);
  let graph;
  if (bytes[0] === 0x7b /* "{" - JSON from an older server */) {
    const json = JSON.parse(new TextDecoder().decode(bytes));
    const raw = encodeGraph(json);
    graph = decodeGraph(raw);
    bytes = await packBytes(raw);
  } else {
    graph = await unpackGraph(bytes);
  }
  const packed = new Blob([bytes], { type: 'application/octet-stream' });
  return { graph, packed, bytes: packed.size };
}
