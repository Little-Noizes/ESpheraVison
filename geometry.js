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
