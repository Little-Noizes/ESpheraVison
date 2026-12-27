/*
 * ESpheraVision, Quest viewer: the surfaces of the room (roadmap Phase 6b, "whole room").
 * No 3D library. Tested on its own: tests/room.test.mjs.
 *
 * Up to page 0.3 the map was drawn on one wall only, the one taken by touch at registration.
 * A source anywhere else showed only on the small globe on the mic. From 0.4 the map is drawn
 * on every surface that is known, and the hotspot is put on the first surface that the loudest
 * direction meets on its way out from the mic.
 *
 * A surface is a flat polygon in the world:
 *
 *   { label, o, u, w, n, poly, registered?, reach? }
 *     o     : a point on it
 *     u, w  : two unit vectors lying in it, square to each other
 *     n     : unit normal
 *     poly  : its corners as [a, b] pairs. corner = o + a*u + b*w
 *     reach : if set, the surface only counts within this many metres of the mic (see knownSurfaces)
 *
 * Where surfaces come from:
 *   - the headset's own scan of the room (WebXR plane detection). On the Quest these are the
 *     walls, floor and ceiling from Space Setup, each a rectangle, each with a label;
 *   - with no scan: the wall taken by touch at registration, and the floor, which the headset
 *     knows the height of (knownSurfaces);
 *   - a made-up box room, for the desktop preview and the tests.
 * Where no surface is known, the map is drawn on a dome: a sphere round the mic. The touched
 * wall and the floor are used out to where the dome cuts them, so the three join up into one
 * closed shape with no step and no overlap: a ball round the mic, sliced by the wall and the floor.
 *
 * Vectors are [x, y, z] arrays in metres, y up, the same frame as geometry.js.
 */

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a); return l > 1e-12 ? scale(a, 1 / l) : [0, 0, 0]; };

/**
 * Labels that mean a wall, the floor or the ceiling. The Quest browser gives 'wall', 'floor'
 * and 'ceiling'. The longer wall names are the Quest's own, kept in case a browser passes them on.
 * Furniture is left out: see usablePlane.
 */
export const ROOM_LABELS = { wall: 'wall', 'wall face': 'wall', 'inner wall face': 'wall', 'invisible wall face': 'wall', floor: 'floor', ceiling: 'ceiling' };

/**
 * A surface from a detected plane.
 *   matrix  : the plane's pose, 16 numbers, column by column (as XRRigidTransform.matrix).
 *             In the plane's own frame the polygon lies in the x-z plane and y is the normal.
 *   polygon : corners in the plane's own frame, objects with x and z (DOMPointReadOnly), or [x, z] pairs
 */
export function surfaceFromPlane(matrix, polygon, label) {
  const u = unit([matrix[0], matrix[1], matrix[2]]);
  const n = unit([matrix[4], matrix[5], matrix[6]]);
  const w = unit([matrix[8], matrix[9], matrix[10]]);
  const o = [matrix[12], matrix[13], matrix[14]];
  const poly = [];
  for (const p of polygon) {
    const a = Array.isArray(p) ? p[0] : p.x, b = Array.isArray(p) ? p[1] : p.z;
    const last = poly[poly.length - 1];
    if (last && Math.abs(last[0] - a) < 1e-6 && Math.abs(last[1] - b) < 1e-6) continue;   // some systems repeat a corner
    poly.push([a, b]);
  }
  // a closed polygon repeats its first corner at the end
  if (poly.length > 3) {
    const f = poly[0], l = poly[poly.length - 1];
    if (Math.abs(f[0] - l[0]) < 1e-6 && Math.abs(f[1] - l[1]) < 1e-6) poly.pop();
  }
  return { label: label || '', o, u, w, n, poly };
}

/** Area in square metres. */
export function surfaceArea(s) {
  let a = 0;
  for (let i = 0, j = s.poly.length - 1; i < s.poly.length; j = i++) a += s.poly[j][0] * s.poly[i][1] - s.poly[i][0] * s.poly[j][1];
  return Math.abs(a) / 2;
}

/** The middle of a surface (average of its corners), in the world. */
export function surfaceCentre(s) {
  let a = 0, b = 0;
  for (const p of s.poly) { a += p[0]; b += p[1]; }
  a /= s.poly.length; b /= s.poly.length;
  return add(s.o, add(scale(s.u, a), scale(s.w, b)));
}

/** The corners of a surface in the world. */
export function surfaceCorners(s) {
  return s.poly.map(([a, b]) => add(s.o, add(scale(s.u, a), scale(s.w, b))));
}

/**
 * Is this plane part of the room itself?
 * Walls, floor and ceiling are. Furniture (table, couch, screen and so on) is left out: a table
 * in front of a wall would otherwise get the same spot as the wall behind it, because the page
 * does not work out which surface the mic can and cannot see. Doors and windows sit inside
 * walls, which are already there.
 * A plane with no label (other systems than the Quest) is used if it is at least 2 m2, and is
 * named by which way it faces and how high it is.
 * Returns the label to use, or null.
 */
export function usablePlane(s, micHeight = 1.5) {
  if (s.poly.length < 3) return null;
  const label = String(s.label || '').toLowerCase().replace(/[_-]+/g, ' ').trim();
  if (Object.prototype.hasOwnProperty.call(ROOM_LABELS, label)) return ROOM_LABELS[label];
  if (label) return null;
  if (surfaceArea(s) < 2) return null;
  if (Math.abs(s.n[1]) > 0.7) return surfaceCentre(s)[1] > micHeight ? 'ceiling' : 'floor';
  return 'wall';
}

/**
 * Has the scan changed enough to draw the room again? The headset keeps refining where its
 * planes are by a millimetre or so. That is not worth a redraw. A plane that has come or gone,
 * or moved by more than `dist` metres or turned by more than `deg` degrees, is.
 */
export function scanChanged(before, after, { dist = 0.03, deg = 2 } = {}) {
  if (before.length !== after.length) return true;
  const cosMax = Math.cos(deg * Math.PI / 180);
  for (let i = 0; i < before.length; i++) {
    const a = before[i], b = after[i];
    if (a.label !== b.label || a.poly.length !== b.poly.length) return true;
    if (len(sub(surfaceCentre(a), surfaceCentre(b))) > dist) return true;
    if (dot(a.n, b.n) < cosMax) return true;
    const aa = surfaceArea(a), ab = surfaceArea(b);
    if (Math.abs(aa - ab) > 0.05 * Math.max(aa, ab, 0.01)) return true;
  }
  return false;
}

/** The wall taken by touch at registration, as a surface: 2 x halfWidth wide, floor to `top`. */
export function wallSurface(reg, halfWidth = 2.5, top = 3.0) {
  return {
    label: 'front wall', registered: true,
    o: [reg.wall.p[0], 0, reg.wall.p[2]],
    u: reg.wall.right.slice(), w: [0, 1, 0], n: reg.wall.n.slice(),
    poly: [[-halfWidth, 0], [halfWidth, 0], [halfWidth, top], [-halfWidth, top]],
  };
}

/**
 * What is known without a scan of the room: the wall taken by touch, and the floor (the headset
 * gives heights above the floor, so the floor is the plane y = 0). Both are given a reach, the
 * radius of the dome: they count, and are drawn on, only within that distance of the mic. Beyond
 * it the dome takes over. Each is made big enough that the reach is what limits it.
 * Returns [wall, floor].
 */
export function knownSurfaces(reg, reach) {
  const right = reg.wall.right, n = reg.wall.n;
  const along = dot(sub(reg.mic, reg.wall.p), right);        // the mic's place along the wall, from mark C
  const base = [reg.wall.p[0], 0, reg.wall.p[2]];            // the foot of the wall under mark C
  const wall = {
    label: 'front wall', registered: true, reach,
    o: base, u: right.slice(), w: [0, 1, 0], n: n.slice(),
    poly: [[along - reach, 0], [along + reach, 0], [along + reach, reg.mic[1] + reach], [along - reach, reg.mic[1] + reach]],
  };
  const floor = {
    label: 'floor', known: true, reach,
    o: base, u: right.slice(), w: n.slice(), n: [0, 1, 0],   // w runs from the wall out past the mic
    poly: [[along - reach, 0], [along + reach, 0], [along + reach, reg.dist + reach], [along - reach, reg.dist + reach]],
  };
  return [wall, floor];
}

/** A box room with its walls square to the axes: four walls, floor, ceiling. For the preview and the tests. */
export function boxRoom(min, max) {
  const [x0, y0, z0] = min, [x1, y1, z1] = max;
  const wx = x1 - x0, wy = y1 - y0, wz = z1 - z0;
  return [
    { label: 'floor', o: [x0, y0, z0], u: [1, 0, 0], w: [0, 0, 1], n: [0, 1, 0], poly: [[0, 0], [wx, 0], [wx, wz], [0, wz]] },
    { label: 'ceiling', o: [x0, y1, z0], u: [1, 0, 0], w: [0, 0, 1], n: [0, -1, 0], poly: [[0, 0], [wx, 0], [wx, wz], [0, wz]] },
    { label: 'wall', o: [x0, y0, z0], u: [1, 0, 0], w: [0, 1, 0], n: [0, 0, 1], poly: [[0, 0], [wx, 0], [wx, wy], [0, wy]] },      // z = z0
    { label: 'wall', o: [x0, y0, z1], u: [1, 0, 0], w: [0, 1, 0], n: [0, 0, -1], poly: [[0, 0], [wx, 0], [wx, wy], [0, wy]] },     // z = z1
    { label: 'wall', o: [x0, y0, z0], u: [0, 0, 1], w: [0, 1, 0], n: [1, 0, 0], poly: [[0, 0], [wz, 0], [wz, wy], [0, wy]] },      // x = x0
    { label: 'wall', o: [x1, y0, z0], u: [0, 0, 1], w: [0, 1, 0], n: [-1, 0, 0], poly: [[0, 0], [wz, 0], [wz, wy], [0, wy]] },     // x = x1
  ];
}

function insidePolygon(a, b, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ai, bi] = poly[i], [aj, bj] = poly[j];
    if ((bi > b) !== (bj > b) && a < (aj - ai) * (b - bi) / (bj - bi) + ai) inside = !inside;
  }
  return inside;
}

/**
 * Where a ray from `origin` along `dir` (unit) meets a surface, or null.
 * Returns { p, t, a, b }: the point, its distance along the ray, and its place on the surface.
 */
export function hitSurface(origin, dir, s) {
  const denom = dot(dir, s.n);
  if (Math.abs(denom) < 1e-9) return null;                 // the ray runs along the surface
  const t = dot(sub(s.o, origin), s.n) / denom;
  if (!(t > 1e-4)) return null;                            // behind the start, or the start is on it
  if (s.reach && t > s.reach) return null;                 // further than this surface counts
  const p = add(origin, scale(dir, t));
  const v = sub(p, s.o);
  const a = dot(v, s.u), b = dot(v, s.w);
  if (!insidePolygon(a, b, s.poly)) return null;
  return { p, t, a, b };
}

/**
 * The first surface a ray meets. Returns { p, t, n, label, index, registered } or null.
 * n is the surface's normal, turned to face the start of the ray.
 */
export function firstHit(origin, dir, surfaces) {
  let best = null;
  for (let i = 0; i < surfaces.length; i++) {
    const h = hitSurface(origin, dir, surfaces[i]);
    if (h && (!best || h.t < best.t)) {
      const s = surfaces[i];
      best = { p: h.p, t: h.t, n: dot(s.n, dir) > 0 ? scale(s.n, -1) : s.n.slice(), label: s.label, index: i, registered: !!s.registered };
    }
  }
  return best;
}

/** Where a ray meets the dome: a sphere of the given radius round the start of the ray. */
export function domeHit(origin, dir, radius) {
  return { p: add(origin, scale(dir, radius)), t: radius, n: scale(dir, -1), label: 'dome', index: -1, registered: false };
}

/**
 * Do two surfaces lie in the same plane, near enough? Used to drop the wall taken by touch when
 * the room scan has the same wall, so it is not drawn twice.
 */
export function samePlane(a, b, { dist = 0.25, deg = 15, at = null } = {}) {
  const c = Math.abs(dot(a.n, b.n));
  if (c < Math.cos(deg * Math.PI / 180)) return false;
  return Math.abs(dot(sub(at || surfaceCentre(a), b.o), b.n)) <= dist;      // compared at one point of a: its middle, or `at`
}

/**
 * The surfaces to draw on, from what is known.
 *   scanned : surfaces from the headset's room scan (may be empty), already filtered by usablePlane
 *   known   : what is known without a scan: the wall taken by touch, and perhaps the floor
 *             (knownSurfaces, or [wallSurface]). May be empty.
 *   origin  : the mic. The touched wall is dropped when a scanned wall lies in the same plane and
 *             covers the point of it straight in front of the mic (without origin: its middle).
 * The known floor is kept unless the scan has a floor.
 */
export function roomSurfaces(scanned, known, origin = null) {
  const out = scanned.slice();
  for (const k of (Array.isArray(known) ? known : (known ? [known] : []))) {
    if (k.label === 'floor') {
      if (!scanned.some((s) => s.label === 'floor')) out.push(k);
      continue;
    }
    const mid = origin ? sub(origin, scale(k.n, dot(sub(origin, k.o), k.n))) : surfaceCentre(k);
    const covered = scanned.some((s) => {
      if (s.label !== 'wall' || !samePlane(k, s, { at: mid })) return false;
      const v = sub(mid, s.o);
      return insidePolygon(dot(v, s.u), dot(v, s.w), s.poly);
    });
    if (!covered) out.push(k);
  }
  return out;
}

/**
 * The planes the dome stops at: one for each surface with a reach. A point P of the dome is kept
 * when dot(n, P) + d >= 0 for every one, that is when it is on the mic's side of the plane.
 * Returns a list of [nx, ny, nz, d].
 */
export function domeCuts(origin, surfaces) {
  const cuts = [];
  for (const s of surfaces) {
    if (!s.reach) continue;
    const n = dot(sub(origin, s.o), s.n) >= 0 ? s.n : scale(s.n, -1);
    cuts.push([n[0], n[1], n[2], -dot(n, s.o)]);
  }
  return cuts;
}

/** A short count of what the scan holds, for the panel: "4 walls, floor, ceiling". */
export function describeSurfaces(surfaces) {
  const n = (label) => surfaces.filter((s) => s.label === label).length;
  const parts = [];
  const walls = n('wall') + n('front wall');
  if (walls) parts.push(walls === 1 ? '1 wall' : `${walls} walls`);
  if (n('floor')) parts.push('floor');
  if (n('ceiling')) parts.push('ceiling');
  return parts.join(', ') || 'no surfaces';
}

/**
 * Which directions from the mic meet a surface?
 *   toWorld(azDeg, elDeg) : unit vector in the world for a map direction (geometry.js direction, with the registration)
 *   width, height         : size of the grid. Cell (row r, column c) looks along
 *                           az = -180 + (c + 0.5) * 360 / width,  el = -90 + (r + 0.5) * 180 / height
 *   step                  : look at every step-th cell only (a quick count)
 * Returns { mask, share }: one byte per cell (255 = meets a surface; null when step > 1), and
 * the share of the whole sphere that meets a surface, 0..1 (cells near the poles count for less).
 */
export function coverage(origin, toWorld, surfaces, { width = 360, height = 180, step = 1 } = {}) {
  const mask = step === 1 ? new Uint8Array(width * height) : null;
  let hit = 0, all = 0;
  for (let r = 0; r < height; r += step) {
    const el = -90 + (r + 0.5) * 180 / height;
    const wgt = Math.cos(el * Math.PI / 180);
    for (let c = 0; c < width; c += step) {
      const az = -180 + (c + 0.5) * 360 / width;
      const yes = !!firstHit(origin, toWorld(az, el), surfaces);
      all += wgt;
      if (yes) { hit += wgt; if (mask) mask[r * width + c] = 255; }
    }
  }
  return { mask, share: all > 0 ? hit / all : 0 };
}

/**
 * Which cells of the plug-in's map look at one of these surfaces? For "one wall" (page 0.5):
 * only the directions that land on the wall are drawn and searched for the hotspot.
 *   map     : anything with width, height, hfov, vfov. Cell (row r, column c) looks along
 *             az = -hfov/2 + c * hfov / width,  el = -vfov/2 + r * vfov / height  (stream.js)
 *   toWorld : as for coverage()
 * Returns { mask, cells, share }: one byte per cell (1 = lands on a surface), how many do, and
 * the share of the whole sphere they cover (0..1, cells near the poles count for less).
 */
export function mapMask(origin, toWorld, surfaces, map) {
  const { width, height, hfov, vfov } = map;
  const mask = new Uint8Array(width * height);
  let cells = 0, hit = 0, all = 0;
  for (let r = 0; r < height; r++) {
    const el = -vfov / 2 + r * vfov / height;
    const wgt = Math.cos(el * Math.PI / 180);
    for (let c = 0; c < width; c++) {
      const yes = !!firstHit(origin, toWorld(-hfov / 2 + c * hfov / width, el), surfaces);
      all += wgt;
      if (yes) { mask[r * width + c] = 1; cells++; hit += wgt; }
    }
  }
  // the share is of the whole sphere, also when the map does not cover all of it
  const whole = all > 0 ? (hit / all) * (hfov / 360) * (Math.sin(Math.min(90, vfov / 2) * Math.PI / 180)) : 0;
  return { mask, cells, share: whole };
}

/**
 * The two directions that lie in a surface, for something drawn flat on it: x to the viewer's
 * right and y up (on a wall), with n pointing out of the surface at the viewer. On the floor
 * and the ceiling "up" on the drawing is the mic's forward direction.
 */
export function flatBasis(n, forward) {
  const ref = Math.abs(n[1]) > 0.9 ? forward : [0, 1, 0];
  const x = unit(cross(ref, n));
  const y = cross(n, x);
  return { x, y, z: n.slice() };
}

/**
 * Plain words for where a hotspot is. az = map azimuth of the hotspot, degrees, left positive.
 * A wall is named by where it is from the mic: ahead of the red dot, to its left or right, or behind.
 */
export function whereWords(label, azDeg) {
  if (label === 'floor') return 'the floor';
  if (label === 'ceiling') return 'the ceiling';
  if (label === 'dome') return 'the dome';
  const a = ((azDeg + 180) % 360 + 360) % 360 - 180;
  if (Math.abs(a) <= 45) return 'the wall ahead';
  if (a > 45 && a < 135) return "the wall on the mic's left";
  if (a < -45 && a > -135) return "the wall on the mic's right";
  return 'the wall behind the mic';
}

/** Distance from point p to the line from `origin` along `dir` (unit). */
export function distanceToRay(origin, dir, p) {
  const v = sub(p, origin);
  const along = Math.max(0, dot(v, dir));
  return len(sub(v, scale(dir, along)));
}

export { dot, sub, add, scale, cross, len, unit };
