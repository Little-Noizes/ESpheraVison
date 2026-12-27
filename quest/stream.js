/*
 * ESpheraVision, Quest see-through viewer: the map stream (roadmap Phase 6a, Step 2).
 *
 * Pure functions, no 3D library and no browser objects, so they can be tested with Node
 * (quest/tests/stream.test.mjs).
 *
 * One WebSocket message from the helper = the helper's 24-byte header, then the plug-in's
 * packet unchanged (its header, then one byte per map cell). All numbers little-endian.
 * The plug-in's packet is described in audio_plugins/_ESpheraVision_/stream/esv_stream.h.
 * Plug-in 0.3.0 and later send a 48-byte header that carries the scale of the map (the values
 * that byte 0 and byte 255 stand for). Plug-in 0.2.0 sent 32 bytes and no scale.
 *
 * Background limit (roadmap Phase 2a): mapLevels, smoothLevels, Background, gateLevels below.
 * Noise on / off test (roadmap section 16): OnOffTest, maskCells, medianRatio at the end.
 *
 * Map layout (the same as the plug-in's display map):
 *   cell (row, col) is at index row * width + col
 *   azimuth   = -hfov/2 + col * hfov / width     positive = the mic's left
 *   elevation = -vfov/2 + row * vfov / height    positive = up
 */

export const DEG = Math.PI / 180;
export const HELPER_HEADER_BYTES = 24;
export const PLUGIN_HEADER_BYTES = 32;          // the shortest header there is (plug-in 0.2.0)
export const PLUGIN_HEADER_BYTES_SCALE = 48;    // plug-in 0.3.0 and later: with the scale
/** Map modes whose values are powers, so two of them compare in decibels. */
export const LEVEL_MODES = new Set([1, 2]);
/** Map modes that give a logarithm. The background limit is not used for these. */
export const LOG_MODES = new Set([5, 7]);
export const MAP_MODES = ['', 'PWD', 'MVDR', 'CroPaC LCMV', 'MUSIC', 'MUSIC (log)', 'Min-Norm', 'Min-Norm (log)'];

const tag = (view, off) => String.fromCharCode(view.getUint8(off), view.getUint8(off + 1), view.getUint8(off + 2), view.getUint8(off + 3));

/**
 * Reads the plug-in's packet starting at `offset` in an ArrayBuffer.
 * Returns { ok: true, frame, width, height, hfov, vfov, mode, source, cells, scale } or { ok: false, reason }.
 * `cells` is a Uint8Array view on the same buffer, not a copy.
 * `scale` is { min, max }, the map values that byte 0 and byte 255 stand for, or null if the
 * plug-in did not give one.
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
  let scale = null;
  if (header >= PLUGIN_HEADER_BYTES_SCALE && (v.getUint32(40, true) & 1)) {
    const min = v.getFloat32(32, true), max = v.getFloat32(36, true);
    if (Number.isFinite(min) && Number.isFinite(max) && max >= min) scale = { min, max };
  }
  return {
    ok: true,
    frame: v.getUint32(8, true), width, height, hfov, vfov,
    mode: v.getUint8(25), source: v.getUint16(26, true),
    cells: new Uint8Array(buffer, offset + header, payload),
    scale,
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

/**
 * Builds a message the way the helper does. Used by the tests.
 * `scale` { min, max } gives the 48-byte plug-in header (0.3.0 and later). Without it the plug-in
 * header is 48 bytes with the scale marked as not given, or 32 bytes with `oldHeader` (0.2.0).
 */
export function buildMessage({ cells, width, height, hfov = 360, vfov = 180, mode = 1, frame = 1, source = 1, receivedMs = 0, count = 1, scale = null, oldHeader = false }) {
  if (cells.length !== width * height) throw new Error('map size does not match width x height');
  const pluginHeader = oldHeader ? PLUGIN_HEADER_BYTES : PLUGIN_HEADER_BYTES_SCALE;
  const buffer = new ArrayBuffer(HELPER_HEADER_BYTES + pluginHeader + cells.length);
  const v = new DataView(buffer);
  const put = (off, s) => { for (let i = 0; i < 4; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  put(0, 'ESVH');
  v.setUint16(4, 1, true); v.setUint16(6, HELPER_HEADER_BYTES, true);
  v.setFloat64(8, receivedMs, true); v.setUint32(16, count, true); v.setUint32(20, 0, true);
  const o = HELPER_HEADER_BYTES;
  put(o, 'ESVM');
  v.setUint16(o + 4, 1, true); v.setUint16(o + 6, pluginHeader, true);
  v.setUint32(o + 8, frame, true);
  v.setUint16(o + 12, width, true); v.setUint16(o + 14, height, true);
  v.setFloat32(o + 16, hfov, true); v.setFloat32(o + 20, vfov, true);
  v.setUint8(o + 24, 1); v.setUint8(o + 25, mode); v.setUint16(o + 26, source, true);
  v.setUint32(o + 28, cells.length, true);
  if (!oldHeader) {
    v.setFloat32(o + 32, scale ? scale.min : 0, true); v.setFloat32(o + 36, scale ? scale.max : 0, true);
    v.setUint32(o + 40, scale ? 1 : 0, true); v.setUint32(o + 44, 0, true);
  }
  new Uint8Array(buffer, o + pluginHeader).set(cells);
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

/* ------------------------------------------------- background limit (roadmap Phase 2a) */

/**
 * Turns a map's bytes back into the values the beamformer produced. Needs map.scale.
 * For PWD and MVDR these are powers in the plug-in's own units (not calibrated).
 * `out` is reused if it is the right size.
 */
export function mapLevels(map, out = null) {
  const n = map.cells.length, lo = map.scale.min, k = (map.scale.max - map.scale.min) / 255;
  const L = out && out.length === n ? out : new Float32Array(n);
  const c = map.cells;
  for (let i = 0; i < n; i++) L[i] = lo + c[i] * k;
  return L;
}

/** The opposite of mapLevels: what the plug-in does to its map before sending it. */
export function encodeLevels(levels) {
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < levels.length; i++) { const v = levels[i]; if (v < min) min = v; if (v > max) max = v; }
  const cells = new Uint8Array(levels.length), k = 255 / (max - min + 1e-11);
  for (let i = 0; i < levels.length; i++) cells[i] = Math.round((levels[i] - min) * k);
  return { cells, scale: { min: Math.fround(min), max: Math.fround(max) } };
}

/**
 * Running average over time, cell by cell, of the level IN DECIBELS (the average is taken of the
 * logarithm). Averaging decibels rather than powers matters when a loud sound stops: the picture
 * falls back at the same rate whether the sound was 10 or 40 dB above the background, instead of
 * leaving a ghost that lasts longer the louder the sound was.
 *
 * `keep` is { log, levels } from the previous call, or null to start afresh. It is updated in
 * place and returned. keep.levels is what to use.
 * alpha = 1 takes the new map as it is. alpha = 1 - exp(-dt / tau) gives a time constant tau.
 *
 * power = true averages the level itself (the power), not its logarithm. That is the right
 * average for comparing with the averages of the noise on / off test (OnOffTest), which are
 * averages of power: an average of decibels reads a little low on a level that wanders (0.1 dB
 * for a 1 dB wander), and the test looks for differences of that size. Used for the long
 * averages, where a ghost is not the worry.
 */
export function smoothLevels(keep, levels, alpha = 1, power = false) {
  const n = levels.length, TINY = 1e-30;
  if (!keep || keep.log.length !== n) { keep = { log: new Float32Array(n), levels: new Float32Array(n) }; alpha = 1; }
  const lg = keep.log, out = keep.levels;
  if (alpha >= 1) {
    for (let i = 0; i < n; i++) { const v = levels[i]; out[i] = v; lg[i] = Math.log(v > TINY ? v : TINY); }
  } else if (power) {
    for (let i = 0; i < n; i++) {
      const v = out[i] + alpha * (levels[i] - out[i]);
      out[i] = v; lg[i] = Math.log(v > TINY ? v : TINY);
    }
  } else {
    for (let i = 0; i < n; i++) {
      const v = levels[i];
      lg[i] += alpha * (Math.log(v > TINY ? v : TINY) - lg[i]);
      out[i] = Math.exp(lg[i]);
    }
  }
  return keep;
}

/**
 * The background, direction by direction: what the room sounds like with the test sound off.
 *
 *   add(levels)        once per map while listening
 *   finish({gateDb})   works out, for every direction, the average background and the limit:
 *                      the loudest the background got in that direction while listening,
 *                      plus gateDb decibels
 *
 * After finish(): mean and limit are Float32Arrays, one number per map cell.
 */
export class Background {
  constructor(cellCount) {
    this.n = cellCount;
    this.sum = new Float64Array(cellCount);
    this.max = new Float32Array(cellCount).fill(-Infinity);
    this.maps = 0;
    this.ready = false;
    this.mean = null; this.limit = null; this.gateDb = 0;
  }
  add(levels) {
    if (this.ready || levels.length !== this.n) return false;
    const s = this.sum, m = this.max;
    for (let i = 0; i < this.n; i++) { const v = levels[i]; s[i] += v; if (v > m[i]) m[i] = v; }
    this.maps++;
    return true;
  }
  finish({ gateDb = 3, minMaps = 10 } = {}) {
    if (this.maps < minMaps) return { ok: false, reason: `only ${this.maps} maps arrived while listening` };
    const k = Math.pow(10, gateDb / 10);
    this.mean = new Float32Array(this.n); this.limit = new Float32Array(this.n);
    let lo = Infinity, hi = -Infinity, total = 0;
    for (let i = 0; i < this.n; i++) {
      const mean = this.sum[i] / this.maps;
      this.mean[i] = mean; this.limit[i] = Math.max(this.max[i], 0) * k;
      total += mean; if (mean < lo) lo = mean; if (mean > hi) hi = mean;
    }
    this.gateDb = gateDb; this.ready = true;
    this.sum = null;
    // spreadDb: how uneven the background is across directions (loudest over quietest average)
    return { ok: true, maps: this.maps, average: total / this.n, spreadDb: lo > 0 ? 10 * Math.log10(hi / lo) : null };
  }
}

/**
 * What to draw once a background is set.
 *
 * A cell counts only if its level is above the limit for its direction. What is drawn there is
 * the level MINUS the average background in that direction: for PWD that is the map of what has
 * been added to the room since the background was taken, so a steady background source (a fan,
 * say) drops out and a new, quieter source elsewhere still shows.
 *
 *   bg       : anything with `mean` and `limit`, one number per cell: a Background, or the
 *              reference of the noise on / off test (OnOffTest.reference)
 *   out      : Uint8Array, one byte per cell. 0 = at or under the limit, not drawn.
 *              Otherwise 1..255 = the excess, as a fraction of the largest excess in this map.
 *   minCells : fewer cells than this above the limit counts as nothing (a real source lifts
 *              hundreds of cells; a few stray ones are noise)
 *   mask     : optional, one byte per cell. Only cells where it is not 0 are drawn, and the
 *              scale is the largest excess among those ("one wall": the directions that land on
 *              the wall). What is above the limit elsewhere is counted on its own, in `outside`.
 *   widen    : the margin between the average and the limit is multiplied by this (1 = as it is).
 *              For the first moments of a long average, while it is still filling.
 *
 * Returns { open, above, peak, over, excess, outside }: open = something is above the background;
 * above = number of cells over the limit; peak = index of the cell with the largest excess;
 * over = level at that cell divided by the average background there (10*log10 of it is decibels
 * above the background, for PWD and MVDR); excess = that largest excess itself.
 * outside is null without a mask. With one: { above, peak, over, excess } for the cells the mask
 * leaves out (peak -1 if none is over the limit).
 */
export function gateLevels(levels, bg, out, { minCells = 20, mask = null, widen = 1 } = {}) {
  const n = levels.length, mean = bg.mean, limit = bg.limit;
  let peak = -1, peakX = 0, above = 0;
  let oPeak = -1, oPeakX = 0, oAbove = 0;
  const wide = widen !== 1;
  for (let i = 0; i < n; i++) {
    const L = levels[i];
    if (L > (wide ? mean[i] + (limit[i] - mean[i]) * widen : limit[i])) {
      const x = L - mean[i];
      if (mask && !mask[i]) { oAbove++; if (x > oPeakX) { oPeakX = x; oPeak = i; } continue; }
      above++;
      if (x > peakX) { peakX = x; peak = i; }
    }
  }
  const outside = mask ? { above: oAbove, peak: oAbove >= minCells ? oPeak : -1, excess: oAbove >= minCells ? oPeakX : 0,
    over: oAbove >= minCells && oPeak >= 0 && mean[oPeak] > 0 ? levels[oPeak] / mean[oPeak] : 0 } : null;
  if (peak < 0 || above < minCells) { out.fill(0); return { open: false, above, peak: -1, over: 0, excess: 0, outside }; }
  const k = 255 / peakX;
  for (let i = 0; i < n; i++) {
    const L = levels[i];
    out[i] = (!mask || mask[i]) && L > (wide ? mean[i] + (limit[i] - mean[i]) * widen : limit[i])
      ? Math.max(1, Math.min(255, Math.round((L - mean[i]) * k))) : 0;
  }
  return { open: true, above, peak, over: mean[peak] > 0 ? levels[peak] / mean[peak] : Infinity, excess: peakX, outside };
}

/**
 * Made-up levels for the demo and the tests: an even background that wanders a little from map
 * to map, plus one source. Arbitrary units, like the plug-in's.
 *
 *   sourceDb : how far the source is above the background in its own direction, in decibels.
 *              null = no source.
 *   wander   : three numbers -1..1, different for every map (random), or null for a still background
 *   fan      : optional steady second source in the background, { az, el, db }
 */
export function demoLevels(width, height, azDeg, elDeg, { sourceDb = 20, background = 1e-4, wander = null, fan = null, power = 12 } = {}) {
  const L = new Float32Array(width * height);
  const s = unit(azDeg, elDeg), f = fan ? unit(fan.az, fan.el) : null;
  const src = sourceDb === null ? 0 : background * (Math.pow(10, sourceDb / 10) - 1);
  const fanP = fan ? background * (Math.pow(10, fan.db / 10) - 1) : 0;
  const w = wander || [0, 0, 0];
  for (let r = 0; r < height; r++) {
    const el = -90 + r * 180 / height;
    for (let c = 0; c < width; c++) {
      const u = unit(-180 + c * 360 / width, el);
      let v = background * (1 + 0.25 * (w[0] * u[0] + w[1] * u[1] + w[2] * u[2]));
      if (src > 0) { const d = u[0] * s[0] + u[1] * s[1] + u[2] * s[2]; if (d > 0) v += src * Math.pow(d, power); }
      if (fanP > 0) { const d = u[0] * f[0] + u[1] * f[1] + u[2] * f[2]; if (d > 0) v += fanP * Math.pow(d, power); }
      L[r * width + c] = v;
    }
  }
  return L;
}

/* --------------------------------------- noise on / off test (roadmap section 16) */

/**
 * The plug-in's own 0..1 picture, kept to the cells of a mask ("one wall", with no limit set).
 * The cells the mask leaves out become 0, and the rest are stretched so that the largest of them
 * is 255: the colours then run over what is on the wall, whatever is louder elsewhere.
 * Returns { max, maxAll, peakAll }: the largest byte inside the mask, the largest anywhere, and
 * the index of that one.
 */
export function maskCells(cells, mask, out) {
  let max = 0, maxAll = 0, peakAll = -1;
  for (let i = 0; i < cells.length; i++) {
    const v = cells[i];
    if (v > maxAll) { maxAll = v; peakAll = i; }
    if (mask[i] && v > max) max = v;
  }
  const k = max > 0 ? 255 / max : 0;
  for (let i = 0; i < cells.length; i++) out[i] = mask[i] ? Math.round(cells[i] * k) : 0;
  return { max, maxAll, peakAll };
}

/**
 * The middle value of levels[i] / mean[i] over the cells where `skip` is 0 (or over every cell),
 * looking at every `step`-th cell. Used to see whether the background as a whole has moved since
 * a test: the directions in which the test found nothing should still read what they read then.
 * Returns null if fewer than `least` cells were looked at.
 */
export function medianRatio(levels, mean, { skip = null, step = 7, least = 200 } = {}) {
  const r = [];
  for (let i = 0; i < levels.length; i += step) {
    if (skip && skip[i]) continue;
    if (mean[i] > 0) r.push(levels[i] / mean[i]);
  }
  return r.length >= least ? median(r) : null;
}

const dB = (ratio) => 10 * Math.log10(ratio);

/**
 * The noise on / off test: how far does the test noise stand above the background, direction by
 * direction? Three listens: noise ON, noise OFF, noise ON again.
 *
 * Why three. The background limit of Phase 2a (Background, above) hides anything less than 3 dB
 * above the loudest background it heard. Through a good door the noise arrives at about the
 * level of the background or under it, so nothing shows (Castro's door test, 27 Dec 2026).
 * Averaged over 10 seconds, though, a level is known to a small fraction of a decibel, and the
 * difference between "noise on" and "noise off" can be seen well below the background:
 * 1 dB of difference is a sound 6 dB under the background, 0.5 dB is 9 dB under.
 * ON, OFF, ON rather than ON, OFF: a background that drifts steadily through the test cancels
 * out of (ON + ON again) / 2 - OFF, the two ON listens show how well the measurement repeats,
 * and the test ends with the noise on, which is how the live map wants it.
 *
 *   new OnOffTest(cellCount, { seconds, blocks })
 *        seconds : length of each listen. blocks : each listen is cut into this many pieces.
 *   add(phase, levels, frac)
 *        phase 0 = ON, 1 = OFF, 2 = ON again. levels = one map's levels (mapLevels: powers).
 *        frac = how far through that listen this map came, 0..1.
 *   finish({ k, mask, minMaps, minCells })
 *
 * What finish() works out, for every direction:
 *   on, off   : average level with the noise on (both listens) and off. Averages of power.
 *   D         : on - off. For PWD: the power the noise adds in that direction.
 *   scatter   : how much the average of one piece of a listen differs from its neighbours, as a
 *               fraction of that listen's level, all three listens pooled. This is how steady the
 *               room was, measured, not assumed.
 *   repeat    : ON against ON again, as a fraction of their level.
 *   A direction counts as found if D is more than k times its own uncertainty, where the
 *   uncertainty comes from the scatter and from the repeat. No direction is taken to be steadier
 *   than the typical one (the middle value over all of them).
 *
 * Returns { ok: false, reason, phase } if a listen heard too few maps. Otherwise:
 *   found     : at least minCells directions inside the mask are found
 *   peak      : index of the found cell with the largest D inside the mask (-1 if none)
 *   rangeDb   : there, noise on against noise off, in decibels. "The range."
 *   leakDb    : there, the added sound against the background: 10 log10(D / off). Negative =
 *               the noise through the wall is under the background.
 *   repeatDb  : there, ON against ON again, decibels
 *   limitDb   : the smallest range the test could have seen (middle value inside the mask)
 *   scatterDb : how much a piece of a listen typically differs from the average, decibels
 *   above, share : found cells inside the mask, and as a fraction of the mask
 *   bestDb    : the largest range anywhere inside the mask, found or not
 *   reversed  : nothing found, and the room was louder in the OFF listen than in the ON listens
 *   outside   : null without a mask. With one: { found, peak, rangeDb, above } for the rest.
 *   maps      : maps heard in each listen
 * and the test then holds what the live map needs: mean (= off), on, sig, reference(), autoTau().
 */
export class OnOffTest {
  constructor(cellCount, { seconds = 10, blocks = 4 } = {}) {
    this.n = cellCount; this.K = blocks; this.seconds = seconds;
    this.blockSeconds = seconds / blocks;
    this.sum = [0, 1, 2].map(() => new Array(blocks).fill(null));
    this.cnt = [0, 1, 2].map(() => new Array(blocks).fill(0));
    this.ready = false;
    this.mean = null; this.on = null; this.sig = null; this.relB = null; this.relR = null;
    this.offPieces = blocks;
    this.result = null;
  }
  maps(phase) { return this.cnt[phase].reduce((a, b) => a + b, 0); }
  add(phase, levels, frac) {
    if (this.ready || levels.length !== this.n || !(phase >= 0 && phase <= 2)) return false;
    const b = Math.min(this.K - 1, Math.max(0, Math.floor(frac * this.K)));
    let s = this.sum[phase][b];
    if (!s) s = this.sum[phase][b] = new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) s[i] += levels[i];
    this.cnt[phase][b]++;
    return true;
  }
  finish({ k = 4, mask = null, minMaps = 10, minCells = 20, liveFloor = 0.75 } = {}) {
    const n = this.n;
    const maps = [0, 1, 2].map((p) => this.maps(p));
    for (let p = 0; p < 3; p++) {
      if (maps[p] < minMaps) return { ok: false, phase: p, reason: `only ${maps[p]} maps arrived while listening with the noise ${p === 1 ? 'off' : 'on'}` };
    }
    // The average of each listen, and how its pieces scatter round their own average. The scatter
    // is kept as a fraction of that listen's own level: a sound's level wanders in proportion to
    // how loud it is, so a loud test noise scatters by far more, in absolute terms, than the
    // background it is compared with. Pooled in absolute terms (as it was at first, 27 Dec 2026),
    // a loud noise that was not steady, a loop that moves from speaker to speaker, set a limit so
    // high in its own direction that the speaker itself was not drawn.
    const m = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
    const ssAll = new Float64Array(n), ssOff = new Float64Array(n);     // sums of squares, each as a fraction of its listen's level
    const pieces = [0, 0, 0];
    let dof = 0;
    const piece = new Float64Array(n);
    const TINY = 1e-30;
    for (let p = 0; p < 3; p++) {
      const used = [];
      for (let b = 0; b < this.K; b++) if (this.cnt[p][b] > 0) used.push(b);
      pieces[p] = used.length;
      dof += used.length - 1;
      piece.fill(0);
      for (const b of used) {
        const s = this.sum[p][b], c = this.cnt[p][b];
        for (let i = 0; i < n; i++) { m[p][i] += s[i]; piece[i] += s[i] / c; }
      }
      for (let i = 0; i < n; i++) { m[p][i] /= maps[p]; piece[i] /= used.length; }
      for (const b of used) {
        const s = this.sum[p][b], c = this.cnt[p][b];
        for (let i = 0; i < n; i++) {
          const d = (s[i] / c - piece[i]) / Math.max(piece[i], TINY);
          ssAll[i] += d * d;
          if (p === 1) ssOff[i] += d * d;
        }
      }
    }
    const dofOff = pieces[1] - 1;
    const mean = new Float32Array(n), on = new Float32Array(n);
    const relD = new Float32Array(n), relB = new Float32Array(n), relR = new Float32Array(n);
    const vOn = (1 / pieces[0] + 1 / pieces[2]) / 4, vOff = 1 / pieces[1];
    for (let i = 0; i < n; i++) {
      const off = Math.max(m[1][i], TINY);
      const s2 = dof > 0 ? ssAll[i] / dof : 0;              // scatter of one piece, all three listens, as a fraction of the level
      // ON against ON again, as a fraction of their own level: how far the room moved between them
      const half = Math.abs(m[0][i] - m[2][i]) / Math.max(m[0][i] + m[2][i], TINY);
      mean[i] = off; on[i] = (m[0][i] + m[2][i]) / 2;
      // For the live map the scatter that counts is the background's. All three listens give the
      // steadier figure for it, unless the noise itself is unsteady: so never more than twice
      // what the OFF listen alone shows.
      const s2live = dofOff > 0 ? Math.min(s2, 4 * ssOff[i] / dofOff) : s2;
      relB[i] = Math.sqrt(s2live);
      relR[i] = half;
      relD[i] = Math.sqrt(s2 * (vOn + vOff) + half * half);
    }
    const inMask = (i) => !mask || mask[i];
    // typical(a, q): the value that a share q of the directions are under (0.5 = the middle one)
    const typical = (a, q = 0.5) => { const v = []; for (let i = 0; i < n; i += 3) v.push(a[i]); v.sort((x, y) => x - y); return v[Math.min(v.length - 1, Math.floor(q * v.length))] || 0; };
    // For the test's own verdict: no direction steadier than the middle one. For the live map,
    // which goes on looking for as long as it runs and so has many more chances to be wrong:
    // no direction steadier than three quarters of them (liveFloor).
    const midD = Math.max(typical(relD), 1e-4), midB = Math.max(typical(relB, liveFloor), 1e-4);
    const scatterMid = Math.max(typical(relB), 1e-4);
    const sig = new Uint8Array(n);
    let above = 0, peak = -1, peakD = 0, cells = 0, best = 0, below = 0;
    let oAbove = 0, oPeak = -1, oPeakD = 0;
    const inside = [];
    for (let i = 0; i < n; i++) {
      if (relD[i] < midD) relD[i] = midD;
      if (relB[i] < midB) relB[i] = midB;
      const D = on[i] - mean[i];
      const yes = D > k * relD[i] * mean[i];
      if (yes) sig[i] = 1;
      if (inMask(i)) {
        cells++;
        if (i % 3 === 0) inside.push(relD[i]);
        if (on[i] / mean[i] > best) best = on[i] / mean[i];
        if (yes) { above++; if (D > peakD) { peakD = D; peak = i; } }
        else if (-D > k * relD[i] * mean[i]) below++;
      } else if (yes) { oAbove++; if (D > oPeakD) { oPeakD = D; oPeak = i; } }
    }
    const found = above >= minCells;
    if (!found) peak = -1;
    this.mean = mean; this.on = on; this.sig = sig; this.relB = relB; this.relR = relR;
    this.offPieces = pieces[1];
    this.sum = null; this.ready = true;
    const r = {
      ok: true, found, peak, maps, pieces, dof, above, share: cells ? above / cells : 0,
      // louder with the noise "off" than "on", and nothing found: the two were probably the other way round
      reversed: !found && below >= minCells,
      rangeDb: found ? dB(on[peak] / mean[peak]) : null,
      leakDb: found ? dB((on[peak] - mean[peak]) / mean[peak]) : null,
      repeatDb: found ? dB(Math.max(m[0][peak], TINY) / Math.max(m[2][peak], TINY)) : null,
      limitDb: dB(1 + k * (median(inside) || midD)),
      scatterDb: dB(1 + scatterMid),
      bestDb: best > 0 ? dB(best) : null,
      outside: mask ? { found: oAbove >= minCells, above: oAbove, peak: oAbove >= minCells ? oPeak : -1,
        rangeDb: oAbove >= minCells ? dB(on[oPeak] / mean[oPeak]) : null } : null,
    };
    this.result = r;
    return r;
  }
  /**
   * How far the live map can be expected to stray from the noise-off level in a direction where
   * nothing has changed, when it is averaged with time constant tau. Three things add up:
   *   - the live average itself: the scatter of one piece of a listen, scaled to the averaging
   *     time (a running average of time constant tau weighs about 2 tau seconds);
   *   - the noise-off level it is compared with, which is itself only a 10 second average. This
   *     part does not shrink with a longer live average, and it does not change from map to map:
   *     left out (as it was at first, 27 Dec 2026), it showed as a faint spot that stayed put in
   *     a room with nothing in it;
   *   - what the two ON listens disagreed by.
   * As a fraction of the background.
   */
  liveNoise(i, tau) {
    const t = Math.max(tau, 0.05), b2 = this.relB[i] * this.relB[i];
    return Math.sqrt(b2 * (this.blockSeconds / (2 * t) + 1 / this.offPieces) + this.relR[i] * this.relR[i]);
  }
  /**
   * What gateLevels needs for the live map: { mean, limit, n }.
   * mean = the level with the noise off. limit = that, plus k times the unsteadiness of a live
   * map averaged over tau.
   */
  reference(tau, k = 4) {
    const limit = new Float32Array(this.n);
    for (let i = 0; i < this.n; i++) limit[i] = this.mean[i] * (1 + k * this.liveNoise(i, tau));
    return { mean: this.mean, limit, n: this.n, tau, k };
  }
  /**
   * The shortest averaging time, from `steps`, at which the found spot stands clear of the limit
   * in the live map: its excess at least twice the limit's margin there (so most of the spot
   * shows, not only its very top). The longest of the steps if nothing was found, or if even
   * that is not enough.
   */
  autoTau({ k = 4, steps = [0.25, 0.5, 1, 2, 4, 8] } = {}) {
    const r = this.result, last = steps[steps.length - 1];
    if (!r || !r.found) return last;
    const i = r.peak, e = (this.on[i] - this.mean[i]) / this.mean[i];
    for (const tau of steps) if (e >= 2 * k * this.liveNoise(i, tau)) return tau;
    return last;
  }
}
