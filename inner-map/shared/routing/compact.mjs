// Compact binary road graph ("innermap-routing-2") - the same data as the JSON graph (graph.mjs),
// about 4-5x smaller on the phone. Nothing is rounded or dropped except the OSM node ids, which
// are only used to join overlapping areas (junction positions do that job now).
//
// Layout (all integers are LEB128 varints, "s" = zigzag signed):
//   "IMRG" 2 | meta JSON (profiles, bounds, source, license, builtAt, name) | N E | names
//   nodes   (sorted along a Hilbert curve so neighbours are close): s dLat, s dLon   (1e-6 degrees)
//   classes table: [cls, flags, speed] combinations
//   edges   (sorted by start node): dA, s(B-A), length dm, class index, name index,
//           shape point count, then s dLat, s dLon per point (from the previous point, starting at A)
//
// The file is gzip-compressed for the download and stays compressed on the device; it is only
// unpacked (into typed arrays) when a route is calculated.

const MAGIC = [73, 77, 82, 71]; // "IMRG"
const VERSION = 2;
export const COMPACT_FORMAT = 'innermap-routing-2';

class Writer {
  constructor(size = 1 << 20) {
    this.b = new Uint8Array(size);
    this.p = 0;
  }
  grow(n) {
    if (this.p + n <= this.b.length) return;
    const nb = new Uint8Array(Math.max(this.b.length * 2, this.p + n));
    nb.set(this.b.subarray(0, this.p));
    this.b = nb;
  }
  u(v) {
    this.grow(10);
    while (v >= 128) {
      this.b[this.p++] = (v % 128) | 128;
      v = Math.floor(v / 128);
    }
    this.b[this.p++] = v;
  }
  s(v) {
    this.u(v < 0 ? -2 * v - 1 : 2 * v);
  }
  bytes(x) {
    this.u(x.length);
    this.grow(x.length);
    this.b.set(x, this.p);
    this.p += x.length;
  }
  out() {
    return this.b.slice(0, this.p);
  }
}

/** Position of a point on a 2^16 x 2^16 Hilbert curve (keeps nearby junctions together). */
function hilbert(x, y) {
  let d = 0;
  for (let s = 1 << 15; s > 0; s >>= 1) {
    const rx = (x & s) > 0 ? 1 : 0;
    const ry = (y & s) > 0 ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);
    if (ry === 0) {
      if (rx === 1) {
        x = s - 1 - x;
        y = s - 1 - y;
      }
      const t = x;
      x = y;
      y = t;
    }
  }
  return d;
}

/** JSON graph -> compact bytes (Uint8Array, not compressed). */
export function encodeGraph(g) {
  const N = g.nodeLat.length;
  const E = g.edgeA.length;
  const enc = new TextEncoder();
  const w = new Writer(Math.max(1 << 16, E * 16));
  MAGIC.forEach((c) => w.b[w.p++] = c);
  w.u(VERSION);
  const meta = {
    format: COMPACT_FORMAT,
    profiles: g.profiles || ['car', 'bike', 'foot'],
    bounds: g.bounds || null,
    source: g.source || null,
    license: g.license || null,
    builtAt: g.builtAt || null,
    name: g.name || null,
  };
  w.bytes(enc.encode(JSON.stringify(meta)));
  w.u(N);
  w.u(E);
  w.u(g.names.length);
  for (const n of g.names) w.bytes(enc.encode(n || ''));

  // node order along the Hilbert curve
  let minLa = Infinity, minLo = Infinity, maxLa = -Infinity, maxLo = -Infinity;
  for (let i = 0; i < N; i += 1) {
    const la = g.nodeLat[i], lo = g.nodeLon[i];
    if (la < minLa) minLa = la;
    if (la > maxLa) maxLa = la;
    if (lo < minLo) minLo = lo;
    if (lo > maxLo) maxLo = lo;
  }
  const sc = 65535 / Math.max(maxLa - minLa, maxLo - minLo, 1);
  const key = new Float64Array(N);
  for (let i = 0; i < N; i += 1) key[i] = hilbert(Math.round((g.nodeLon[i] - minLo) * sc), Math.round((g.nodeLat[i] - minLa) * sc));
  const order = Array.from({ length: N }, (_, i) => i).sort((a, b) => key[a] - key[b]);
  const newIdx = new Int32Array(N);
  order.forEach((o, i) => (newIdx[o] = i));
  let pla = 0, plo = 0;
  for (const o of order) {
    w.s(g.nodeLat[o] - pla);
    w.s(g.nodeLon[o] - plo);
    pla = g.nodeLat[o];
    plo = g.nodeLon[o];
  }

  // road class / access / speed combinations (a few dozen) -> one small number per edge
  const combo = new Map();
  const combos = [];
  const comboOf = (e) => {
    const k = `${g.edgeCls[e]},${g.edgeFlags[e]},${g.edgeSpeed[e]}`;
    let j = combo.get(k);
    if (j === undefined) {
      j = combos.length;
      combo.set(k, j);
      combos.push([g.edgeCls[e], g.edgeFlags[e], g.edgeSpeed[e]]);
    }
    return j;
  };
  const eorder = Array.from({ length: E }, (_, i) => i).sort((a, b) => newIdx[g.edgeA[a]] - newIdx[g.edgeA[b]] || newIdx[g.edgeB[a]] - newIdx[g.edgeB[b]]);
  const cIdx = new Uint32Array(E);
  for (const e of eorder) cIdx[e] = comboOf(e);
  w.u(combos.length);
  for (const [c, f, s] of combos) {
    w.u(c);
    w.u(f);
    w.u(s);
  }
  let pa = 0;
  for (const e of eorder) {
    const a = newIdx[g.edgeA[e]];
    const b = newIdx[g.edgeB[e]];
    w.u(a - pa);
    pa = a;
    w.s(b - a);
    w.u(g.edgeLen[e]);
    w.u(cIdx[e]);
    w.u(g.edgeName[e]);
    const s0 = g.shapeOff[e], s1 = g.shapeOff[e + 1];
    w.u((s1 - s0) / 2);
    let la = g.nodeLat[g.edgeA[e]], lo = g.nodeLon[g.edgeA[e]];
    for (let j = s0; j < s1; j += 2) {
      w.s(g.shape[j] - la);
      w.s(g.shape[j + 1] - lo);
      la = g.shape[j];
      lo = g.shape[j + 1];
    }
  }
  return w.out();
}

/** Compact bytes (uncompressed) -> graph with typed arrays, usable by router.mjs / graph.mjs. */
export function decodeGraph(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let p = 0;
  const u = () => {
    let r = 0, m = 1, c;
    do {
      c = b[p++];
      r += (c & 127) * m;
      m *= 128;
    } while (c & 128);
    return r;
  };
  const s = () => {
    const v = u();
    return v % 2 ? -(v + 1) / 2 : v / 2;
  };
  const dec = new TextDecoder();
  const str = () => {
    const l = u();
    const t = dec.decode(b.subarray(p, p + l));
    p += l;
    return t;
  };
  if (MAGIC.some((c, i) => b[i] !== c)) throw new Error('Not Inner Map road data.');
  p = 4;
  const version = u();
  if (version !== VERSION) throw new Error(`Road data version ${version} is not supported - update the app.`);
  const meta = JSON.parse(str());
  const N = u();
  const E = u();
  const names = new Array(u());
  for (let i = 0; i < names.length; i += 1) names[i] = str();
  const nodeLat = new Int32Array(N);
  const nodeLon = new Int32Array(N);
  let la = 0, lo = 0;
  for (let i = 0; i < N; i += 1) {
    la += s();
    lo += s();
    nodeLat[i] = la;
    nodeLon[i] = lo;
  }
  const combos = new Array(u());
  for (let i = 0; i < combos.length; i += 1) combos[i] = [u(), u(), u()];
  const edgeA = new Int32Array(E);
  const edgeB = new Int32Array(E);
  const edgeLen = new Uint32Array(E);
  const edgeCls = new Uint8Array(E);
  const edgeFlags = new Uint16Array(E);
  const edgeSpeed = new Uint16Array(E);
  const edgeName = new Uint32Array(E);
  const shapeOff = new Uint32Array(E + 1);
  let shape = new Int32Array(Math.max(16, E * 4));
  let sp = 0;
  let a = 0;
  for (let e = 0; e < E; e += 1) {
    a += u();
    edgeA[e] = a;
    edgeB[e] = a + s();
    edgeLen[e] = u();
    const c = combos[u()];
    edgeCls[e] = c[0];
    edgeFlags[e] = c[1];
    edgeSpeed[e] = c[2];
    edgeName[e] = u();
    const n = u();
    if (sp + n * 2 > shape.length) {
      const ns = new Int32Array(Math.max(shape.length * 2, sp + n * 2));
      ns.set(shape.subarray(0, sp));
      shape = ns;
    }
    let pla = nodeLat[a], plo = nodeLon[a];
    for (let j = 0; j < n; j += 1) {
      pla += s();
      plo += s();
      shape[sp++] = pla;
      shape[sp++] = plo;
    }
    shapeOff[e + 1] = sp;
  }
  return {
    ...meta,
    names,
    nodeLat,
    nodeLon,
    edgeA,
    edgeB,
    edgeLen,
    edgeCls,
    edgeFlags,
    edgeSpeed,
    edgeName,
    shapeOff,
    shape: shape.slice(0, sp),
  };
}

const isGzip = (b) => b[0] === 0x1f && b[1] === 0x8b;

/** Can this browser gzip / gunzip by itself? (Older Android WebViews cannot.) */
export const canGzip = () => typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';

/** Bytes to store: gzip-compressed where the browser can, otherwise as they are (still compact). */
export async function packBytes(raw) {
  return canGzip() ? gzipBytes(raw) : raw;
}

/** Gzip in the browser or Node (CompressionStream). */
export async function gzipBytes(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Stored/downloaded compact road data (gzip or plain bytes, Blob or buffer) -> graph. */
export async function unpackGraph(data) {
  let bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : new Uint8Array(data);
  if (isGzip(bytes)) {
    if (!canGzip()) throw new Error('This device cannot unpack the road data - update Android System WebView (Play Store) and download the road data again.');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return decodeGraph(bytes);
}
