/*
 * ESpheraVision, Quest see-through viewer: the map stream (roadmap Phase 6a, Step 2).
 *
 * Pure functions, no 3D library and no browser objects, so they can be tested with Node
 * (quest/tests/stream.test.mjs).
 *
 * One WebSocket message from the helper = the helper's 24-byte header, then the plug-in's
 * packet unchanged (32-byte header, then one byte per map cell). All numbers little-endian.
 * The plug-in's packet is described in audio_plugins/_ESpheraVision_/stream/esv_stream.h.
 *
 * Map layout (the same as the plug-in's display map):
 *   cell (row, col) is at index row * width + col
 *   azimuth   = -hfov/2 + col * hfov / width     positive = the mic's left
 *   elevation = -vfov/2 + row * vfov / height    positive = up
 */

export const DEG = Math.PI / 180;
export const HELPER_HEADER_BYTES = 24;
export const PLUGIN_HEADER_BYTES = 32;
export const MAP_MODES = ['', 'PWD', 'MVDR', 'CroPaC LCMV', 'MUSIC', 'MUSIC (log)', 'Min-Norm', 'Min-Norm (log)'];

const tag = (view, off) => String.fromCharCode(view.getUint8(off), view.getUint8(off + 1), view.getUint8(off + 2), view.getUint8(off + 3));

/**
 * Reads the plug-in's packet starting at `offset` in an ArrayBuffer.
 * Returns { ok: true, frame, width, height, hfov, vfov, mode, source, cells } or { ok: false, reason }.
 * `cells` is a Uint8Array view on the same buffer, not a copy.
 */
export function parsePluginPacket(buffer, offset = 0) {
  const n = buffer.byteLength - offset;
  if (n < PLUGIN_HEADER_BYTES) return { ok: false, reason: 'too short for a map' };
  const v = new DataView(buffer, offset);
  if (tag(v, 0) !== 'ESVM') return { ok: false, reason: 'not a map from the plug-in' };
  const version = v.getUint16(4, true), header = v.getUint16(6, true);
  if (version !== 1) return { ok: false, reason: `map version ${version} is not known to this page` };
  const width = v.getUint16(12, true), height = v.getUint16(14, true);
  const hfov = v.getFloat32(16, true), vfov = v.getFloat32(20, true);
  const encoding = v.getUint8(24), payload = v.getUint32(28, true);
  if (encoding !== 1) return { ok: false, reason: `map encoding ${encoding} is not known to this page` };
  if (header < PLUGIN_HEADER_BYTES || width === 0 || height === 0 || payload !== width * height || n !== header + payload) {
    return { ok: false, reason: 'map size does not add up' };
  }
  if (!(hfov > 0 && hfov <= 360 && vfov > 0 && vfov <= 180)) return { ok: false, reason: 'field of view out of range' };
  return {
    ok: true,
    frame: v.getUint32(8, true), width, height, hfov, vfov,
    mode: v.getUint8(25), source: v.getUint16(26, true),
    cells: new Uint8Array(buffer, offset + header, payload),
  };
}

/** Reads one WebSocket message from the helper. Adds receivedMs (helper's clock) and count. */
export function parseMessage(buffer) {
  if (buffer.byteLength < HELPER_HEADER_BYTES) return { ok: false, reason: 'too short for a message' };
  const v = new DataView(buffer);
  if (tag(v, 0) !== 'ESVH') return { ok: false, reason: 'not a message from the helper' };
  const version = v.getUint16(4, true), header = v.getUint16(6, true);
  if (version !== 1 || header < HELPER_HEADER_BYTES || header > buffer.byteLength) return { ok: false, reason: 'helper message not understood' };
  const p = parsePluginPacket(buffer, header);
  if (!p.ok) return p;
  p.receivedMs = v.getFloat64(8, true);
  p.count = v.getUint32(16, true);
  return p;
}

/** Builds a message the way the helper does. Used by the page's own demo map and by the tests. */
export function buildMessage({ cells, width, height, hfov = 360, vfov = 180, mode = 1, frame = 1, source = 1, receivedMs = 0, count = 1 }) {
  if (cells.length !== width * height) throw new Error('map size does not match width x height');
  const buffer = new ArrayBuffer(HELPER_HEADER_BYTES + PLUGIN_HEADER_BYTES + cells.length);
  const v = new DataView(buffer);
  const put = (off, s) => { for (let i = 0; i < 4; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  put(0, 'ESVH');
  v.setUint16(4, 1, true); v.setUint16(6, HELPER_HEADER_BYTES, true);
  v.setFloat64(8, receivedMs, true); v.setUint32(16, count, true); v.setUint32(20, 0, true);
  const o = HELPER_HEADER_BYTES;
  put(o, 'ESVM');
  v.setUint16(o + 4, 1, true); v.setUint16(o + 6, PLUGIN_HEADER_BYTES, true);
  v.setUint32(o + 8, frame, true);
  v.setUint16(o + 12, width, true); v.setUint16(o + 14, height, true);
  v.setFloat32(o + 16, hfov, true); v.setFloat32(o + 20, vfov, true);
  v.setUint8(o + 24, 1); v.setUint8(o + 25, mode); v.setUint16(o + 26, source, true);
  v.setUint32(o + 28, cells.length, true);
  new Uint8Array(buffer, o + PLUGIN_HEADER_BYTES).set(cells);
  return buffer;
}

/** Direction of a map cell, degrees. */
export function cellDirection(map, row, col) {
  return { az: -map.hfov / 2 + col * map.hfov / map.width, el: -map.vfov / 2 + row * map.vfov / map.height };
}

/**
 * Where a direction (degrees) sits in the map, as fractions 0..1 across and up.
 * A cell's own direction gives exactly col/width and row/height: the drawing code adds half a
 * cell so that the cell's value is read at its centre.
 */
export function directionToMap(map, az, el) {
  return { u: (az + map.hfov / 2) / map.hfov, v: (el + map.vfov / 2) / map.vfov };
}

/** Map value 0..1 in a direction, linear between the four nearest cells. Wraps in azimuth on a full circle. */
export function sampleMap(map, az, el) {
  const { u, v } = directionToMap(map, az, el);
  const full = map.hfov >= 359.999;
  let x = u * map.width, y = v * map.height;
  if (y < 0) y = 0;
  if (y > map.height - 1) y = map.height - 1;
  if (!full) { if (x < 0) x = 0; if (x > map.width - 1) x = map.width - 1; }
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const col = (c) => (full ? ((c % map.width) + map.width) % map.width : Math.min(map.width - 1, Math.max(0, c)));
  const row = (r) => Math.min(map.height - 1, Math.max(0, r));
  const at = (r, c) => map.cells[row(r) * map.width + col(c)];
  const top = at(y0, x0) * (1 - fx) + at(y0, x0 + 1) * fx;
  const bot = at(y0 + 1, x0) * (1 - fx) + at(y0 + 1, x0 + 1) * fx;
  return (top * (1 - fy) + bot * fy) / 255;
}

const unit = (azDeg, elDeg) => {
  const a = azDeg * DEG, e = elDeg * DEG, c = Math.cos(e);
  return [c * Math.cos(a), c * Math.sin(a), Math.sin(e)];
};

/** Angle in degrees between two directions given in degrees. */
export function angleBetween(az1, el1, az2, el2) {
  const a = unit(az1, el1), b = unit(az2, el2);
  const d = Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  return Math.acos(d) / DEG;
}

/**
 * The hotspot: the brightest direction in the map.
 *
 * The plug-in's map has cells 1.8 deg apart and is built from a coarser scan grid, so the single
 * brightest cell jumps about. The centre is therefore taken as the weighted middle of the cells
 * around the brightest one that are within `drop` of its value (default: the top 15%) and within
 * `radius` degrees of it.
 *
 *   accept(az, el) : optional. Only cells for which it returns true are considered, for example
 *                    only directions that land on the registered wall.
 * Returns { az, el, value (0..1), cellAz, cellEl } or null if no cell was accepted or the map is empty.
 */
export function findPeak(map, { accept = null, drop = 0.15, radius = 20 } = {}) {
  const { width, height, cells } = map;
  let best = -1, bestI = -1;
  for (let r = 0; r < height; r++) {
    const el = -map.vfov / 2 + r * map.vfov / height;
    for (let c = 0; c < width; c++) {
      const i = r * width + c, v = cells[i];
      if (v <= best) continue;
      if (accept && !accept(-map.hfov / 2 + c * map.hfov / width, el)) continue;
      best = v; bestI = i;
    }
  }
  if (bestI < 0 || best <= 0) return null;
  const pr = Math.floor(bestI / width), pc = bestI % width;
  const p = cellDirection(map, pr, pc);
  const pu = unit(p.az, p.el);
  const cut = best * (1 - drop), cosR = Math.cos(radius * DEG);
  const span = Math.ceil(radius / (map.vfov / height)) + 1;
  let sx = 0, sy = 0, sz = 0;
  for (let r = Math.max(0, pr - span); r <= Math.min(height - 1, pr + span); r++) {
    const el = -map.vfov / 2 + r * map.vfov / height;
    const cosEl = Math.cos(el * DEG);
    for (let c = 0; c < width; c++) {
      const v = cells[r * width + c];
      if (v < cut) continue;
      const az = -map.hfov / 2 + c * map.hfov / width;
      const u = unit(az, el);
      if (u[0] * pu[0] + u[1] * pu[1] + u[2] * pu[2] < cosR) continue;
      if (accept && !accept(az, el)) continue;
      const w = (v - cut + 1) * cosEl;          // cosEl: cells near the poles cover less of the sphere
      sx += w * u[0]; sy += w * u[1]; sz += w * u[2];
    }
  }
  const n = Math.hypot(sx, sy, sz);
  if (n < 1e-9) return { az: p.az, el: p.el, value: best / 255, cellAz: p.az, cellEl: p.el };
  return {
    az: Math.atan2(sy, sx) / DEG,
    el: Math.asin(Math.max(-1, Math.min(1, sz / n))) / DEG,
    value: best / 255, cellAz: p.az, cellEl: p.el,
  };
}

/**
 * A made-up map with one hotspot, for the page's demo mode and the tests.
 * The lobe is cos(angle)^power: power 12 is about 39 deg wide at half height.
 */
export function demoCells(width, height, azDeg, elDeg, power = 12) {
  const cells = new Uint8Array(width * height);
  const s = unit(azDeg, elDeg);
  for (let r = 0; r < height; r++) {
    const el = -90 + r * 180 / height;
    for (let c = 0; c < width; c++) {
      const u = unit(-180 + c * 360 / width, el);
      const d = u[0] * s[0] + u[1] * s[1] + u[2] * s[2];
      if (d > 0) cells[r * width + c] = Math.round(255 * Math.pow(d, power));
    }
  }
  return cells;
}

/**
 * Works out how far the helper's clock is from this page's clock, so the page can say how old a
 * map is when it arrives. The page sends its time t0, the helper answers with its own time ts,
 * and the answer arrives at t1. The exchange with the shortest round trip is the most trustworthy.
 */
export class ClockSync {
  constructor(keep = 10) { this.keep = keep; this.samples = []; }
  add(t0, t1, ts) {
    if (![t0, t1, ts].every(Number.isFinite) || t1 < t0) return;
    this.samples.push({ rtt: t1 - t0, offset: ts - (t0 + t1) / 2 });
    if (this.samples.length > this.keep) this.samples.shift();
  }
  get best() {
    let b = null;
    for (const s of this.samples) if (!b || s.rtt < b.rtt) b = s;
    return b;
  }
  /** Helper clock minus page clock, ms. null until the first exchange. */
  get offset() { const b = this.best; return b ? b.offset : null; }
  get rtt() { const b = this.best; return b ? b.rtt : null; }
  /** Age in ms of something the helper stamped at `helperMs`, seen by the page at `pageMs`. */
  age(helperMs, pageMs) { const o = this.offset; return o === null ? null : pageMs + o - helperMs; }
}

export function median(values) {
  if (!values.length) return null;
  const a = [...values].sort((x, y) => x - y), m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
