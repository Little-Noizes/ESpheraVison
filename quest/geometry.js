/*
 * ESpheraVision, Quest see-through viewer: registration geometry.
 *
 * Pure maths, no 3D library, so it can be tested with Node (quest/tests).
 *
 * World frame = WebXR "local-floor": metres, +Y up, floor at y = 0.
 * Mic frame   = the plug-in's map convention (tests/README.md in this repo):
 *               azimuth positive to the mic's LEFT, elevation positive UP,
 *               0 deg azimuth = the red dot on the ZM-1.
 *
 * Registration takes three touched points:
 *   micTop     : the top of the ZM-1
 *   wallAhead  : the point on the wall straight ahead of the red dot
 *   wallSecond : any other point on the same wall, well to one side
 *
 * Assumptions (stated so they can be checked):
 *   - the mic stands upright (its vertical axis is the room's vertical);
 *   - the wall is flat and vertical;
 *   - the mic centre is micRadius below the touched top point.
 */

export const DEG = Math.PI / 180;

export const TEST_SPOTS = [
  { id: 'c',  name: '0 deg',        az:   0, el:  0 },
  { id: 'l',  name: '30 deg left',  az:  30, el:  0 },
  { id: 'r',  name: '30 deg right', az: -30, el:  0 },
  { id: 'u',  name: '20 deg up',    az:   0, el: 20 },
];

export const sub   = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add   = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot   = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len   = (a) => Math.hypot(a[0], a[1], a[2]);

const UP = [0, 1, 0];

/**
 * Build the registration from the three touched points.
 * Returns { ok: true, ... } or { ok: false, reason }.
 */
export function register({ micTop, wallAhead, wallSecond, micRadius = 0.05 }) {
  const mic = [micTop[0], micTop[1] - micRadius, micTop[2]];

  // Facing: horizontal direction from the mic to the wall point straight ahead.
  let f = [wallAhead[0] - mic[0], 0, wallAhead[2] - mic[2]];
  const fLen = len(f);
  if (fLen < 0.3) {
    return { ok: false, step: 'wallAhead', reason: 'The wall point is less than 0.3 m from the mic. Touch the wall, not the mic.' };
  }
  f = scale(f, 1 / fLen);
  const left = cross(UP, f);          // mic's left

  // Wall: the vertical plane through the two wall points.
  let w = [wallSecond[0] - wallAhead[0], 0, wallSecond[2] - wallAhead[2]];
  const wLen = len(w);
  if (wLen < 0.3) {
    return { ok: false, step: 'wallSecond', reason: 'The second wall point is less than 0.3 m from the first. Move further along the wall.' };
  }
  w = scale(w, 1 / wLen);
  let n = cross(w, UP);               // horizontal, square to the wall
  if (dot(sub(mic, wallAhead), n) < 0) n = scale(n, -1);   // point it at the mic side
  const dist = dot(sub(mic, wallAhead), n);
  if (dist < 0.2) {
    return { ok: false, step: 'wallAhead', reason: 'The mic is less than 0.2 m from the wall plane. Check the two wall points.' };
  }

  // Viewer's right when standing on the mic side and looking at the wall.
  const right = cross(UP, n);

  // Skew: how far the mic's facing is turned from square-on, positive to the left.
  const a = scale(n, -1);             // square-on direction, into the wall
  const skewDeg = Math.atan2(dot(f, cross(UP, a)), dot(f, a)) / DEG;

  return {
    ok: true,
    mic, f, left, up: UP,
    wall: { p: [wallAhead[0], wallAhead[1], wallAhead[2]], n, right },
    dist, skewDeg, micRadius,
    secondSpan: wLen,
  };
}

/** Unit vector, in the world frame, for a map direction (degrees). */
export function direction(reg, azDeg, elDeg) {
  const az = azDeg * DEG, el = elDeg * DEG;
  const h = add(scale(reg.f, Math.cos(az)), scale(reg.left, Math.sin(az)));
  return add(scale(h, Math.cos(el)), scale(reg.up, Math.sin(el)));
}

/** Where a ray from the mic along dir meets the wall plane, or null. */
export function hitWall(reg, dir) {
  const denom = dot(dir, reg.wall.n);
  if (denom > -1e-6) return null;     // ray runs along the wall or away from it
  const t = dot(sub(reg.wall.p, reg.mic), reg.wall.n) / denom;
  if (t <= 0) return null;
  return add(reg.mic, scale(dir, t));
}

/** Drop a point onto the wall plane. off = signed distance from the plane, positive on the mic side. */
export function projectToWall(reg, p) {
  const off = dot(sub(p, reg.wall.p), reg.wall.n);
  return { point: sub(p, scale(reg.wall.n, off)), off };
}

/**
 * Position of a wall point as a tape measure would give it:
 * x = metres along the wall to the right of the straight-ahead point (as seen from the mic side),
 * h = height above the floor.
 */
export function wallCoords(reg, p) {
  return { x: dot(sub(p, reg.wall.p), reg.wall.right), h: p[1] };
}

/** Map direction (degrees) of a world point as seen from the mic. */
export function azEl(reg, p) {
  const v = sub(p, reg.mic);
  const fwd = dot(v, reg.f), lft = dot(v, reg.left), upv = dot(v, reg.up);
  return {
    az: Math.atan2(lft, fwd) / DEG,
    el: Math.atan2(upv, Math.hypot(fwd, lft)) / DEG,
  };
}

/** The test spots on the wall: centre point, tape coordinates. */
export function testSpots(reg) {
  const out = [];
  for (const s of TEST_SPOTS) {
    const p = hitWall(reg, direction(reg, s.az, s.el));
    if (p) out.push({ ...s, p, ...wallCoords(reg, p) });
  }
  return out;
}

/** Compare a touched point with the nearest test spot. Distances in metres, in the wall plane. */
export function checkPoint(reg, spots, touched) {
  const { point, off } = projectToWall(reg, touched);
  let best = null;
  for (const s of spots) {
    const d = len(sub(point, s.p));
    if (!best || d < best.d) best = { spot: s, d };
  }
  const ae = azEl(reg, point);
  return { point, off, nearest: best ? best.spot : null, d: best ? best.d : NaN, az: ae.az, el: ae.el };
}

/**
 * The point the hand was resting on just before a confirm (pinch or trigger).
 *
 * Found on the real headset, 26 Dec 2026: when the pinch is made with the same hand as the
 * measuring fingertip, the fingertip moves as the fingers close, and the point taken was up to
 * 10 cm out. So instead of the last position, this looks back from the press for the most recent
 * moment the point was held still: `window` ms long, every sample within `radius` metres of the
 * window's own average. It returns that average.
 *
 *   samples : [{ t: ms, p: [x, y, z] }], oldest first
 *   tPress  : time of the press, same clock as the samples
 * Returns { p, age, n, still } where age is how long before the press the still moment ended,
 * or null if there is no sample in the last `maxAge` ms. If the point was never still, it falls
 * back to the average of the samples between `skip` and 300 ms before the press (still: false).
 */
export function stablePoint(samples, tPress, { window = 150, radius = 0.006, maxAge = 1000, skip = 40, minSamples = 2 } = {}) {
  const recent = samples.filter((s) => tPress - s.t >= 0 && tPress - s.t <= maxAge);
  if (!recent.length) return null;
  const mean = (list) => {
    const m = [0, 0, 0];
    for (const s of list) { m[0] += s.p[0]; m[1] += s.p[1]; m[2] += s.p[2]; }
    return scale(m, 1 / list.length);
  };
  // candidate window ends, newest first
  for (let e = recent.length - 1; e >= 0; e--) {
    const tEnd = recent[e].t;
    if (tPress - tEnd < skip) continue;
    const win = [];
    for (let k = e; k >= 0 && tEnd - recent[k].t <= window; k--) win.push(recent[k]);
    if (win.length < minSamples) continue;
    if (tEnd - win[win.length - 1].t < window * 0.6) continue;      // the window must really span most of its length
    const m = mean(win);
    let ok = true;
    for (const s of win) if (len(sub(s.p, m)) > radius) { ok = false; break; }
    if (ok) return { p: m, age: tPress - tEnd, n: win.length, still: true };
  }
  const fallback = recent.filter((s) => tPress - s.t >= skip && tPress - s.t <= 300);
  const list = fallback.length ? fallback : [recent[recent.length - 1]];
  return { p: mean(list), age: tPress - list[list.length - 1].t, n: list.length, still: false };
}

/**
 * True if a ray from the mic in a map direction lands on the part of the wall that the page
 * draws: within halfWidth metres either side of the straight-ahead point, floor to `top` metres.
 */
export function landsOnWall(reg, azDeg, elDeg, { halfWidth = 2.5, top = 3.0 } = {}) {
  const p = hitWall(reg, direction(reg, azDeg, elDeg));
  if (!p) return false;
  const { x, h } = wallCoords(reg, p);
  return Math.abs(x) <= halfWidth && h >= 0 && h <= top;
}

/**
 * Where the floating instruction panel should sit: straight ahead of the head, `upDeg` above
 * the line of sight, `dist` metres away. So it is in view wherever the head points, and the
 * middle of the view stays clear for the finger and the point being touched.
 *
 *   head    : head position in the world
 *   forward : the head's forward direction (need not be unit length)
 *
 * The panel's height angle is kept between minEl and maxEl so it never ends up overhead or
 * underfoot. With the head pointing nearly straight up or down, "ahead" has no clear compass
 * direction, so the last heading is kept (lastHeading, as returned by the previous call).
 *
 * Returns { p: panel position, dir: unit direction from the head, heading: [x, z] }.
 */
export function panelTarget(head, forward, { upDeg = 16, dist = 0.7, minEl = -55, maxEl = 55, lastHeading = null } = {}) {
  const fl = Math.hypot(forward[0], forward[2]), l = Math.hypot(fl, forward[1]);
  let heading;
  if (l > 1e-9 && fl / l > 0.2) heading = [forward[0] / fl, forward[2] / fl];
  else heading = lastHeading || [0, -1];
  const el0 = l > 1e-9 ? Math.atan2(forward[1], fl) / DEG : 0;
  const el = Math.min(maxEl, Math.max(minEl, el0 + upDeg)) * DEG;
  const dir = [Math.cos(el) * heading[0], Math.sin(el), Math.cos(el) * heading[1]];
  return { p: add(head, scale(dir, dist)), dir, heading };
}

/** Angle in degrees between two points as seen from `eye`. */
export function angleSeen(eye, a, b) {
  const u = sub(a, eye), v = sub(b, eye);
  const lu = len(u), lv = len(v);
  if (lu < 1e-9 || lv < 1e-9) return 0;
  return Math.acos(Math.min(1, Math.max(-1, dot(u, v) / (lu * lv)))) / DEG;
}

/**
 * One step of the panel gliding to its target, round the head rather than through it.
 * `frac` is how much of the way to go this frame, 0..1. Returns the new panel position.
 */
export function panelStep(head, panel, target, frac) {
  const u = sub(panel, head), v = sub(target, head);
  const lu = len(u), lv = len(v);
  if (lu < 1e-6 || lv < 1e-6) return target.slice();
  let a = scale(u, 1 / lu);
  const b = scale(v, 1 / lv);
  // straight behind the head: step sideways first so the blend below has a direction to turn in
  if (dot(a, b) < -0.95) a = [a[0] + 0.3 * a[2], a[1], a[2] - 0.3 * a[0]];
  let d = add(scale(a, 1 - frac), scale(b, frac));
  const ld = len(d);
  d = ld < 1e-6 ? b : scale(d, 1 / ld);
  return add(head, scale(d, lu + (lv - lu) * frac));
}
