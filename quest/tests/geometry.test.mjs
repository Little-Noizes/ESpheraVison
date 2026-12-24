// Offline checks of the registration geometry. Run:  node --test quest/tests
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  register, direction, hitWall, wallCoords, azEl, testSpots, checkPoint, projectToWall, len, sub,
} from '../geometry.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} got ${a}, expected ${b} +/- ${tol}`);

// Mic 1.5 m from a wall at z = -1.5, square to it, centre 1.5 m above the floor.
const square = () => register({
  micTop: [0, 1.55, 0],
  wallAhead: [0, 1.2, -1.5],      // touched lower than the mic: height must not matter
  wallSecond: [1.0, 0.8, -1.5],
  micRadius: 0.05,
});

test('square-on setup: frame, distance and skew', () => {
  const r = square();
  assert.ok(r.ok);
  near(r.mic[1], 1.5, 1e-9, 'mic centre height');
  near(r.f[2], -1, 1e-9, 'forward is -Z');
  near(r.left[0], -1, 1e-9, "mic's left is -X");
  near(r.wall.n[2], 1, 1e-9, 'wall normal points at the mic');
  near(r.wall.right[0], 1, 1e-9, "viewer's right is +X");
  near(r.dist, 1.5, 1e-9, 'distance');
  near(r.skewDeg, 0, 1e-9, 'skew');
});

test('test spots land where a tape measure says (roadmap 13.5: 0.87 m and 0.55 m at 1.5 m)', () => {
  const r = square();
  const s = Object.fromEntries(testSpots(r).map((q) => [q.id, q]));
  near(s.c.x, 0, 1e-9, '0 deg x');        near(s.c.h, 1.5, 1e-9, '0 deg height');
  near(s.l.x, -1.5 * Math.tan(Math.PI / 6), 1e-9, '30 left x');
  near(s.l.x, -0.866, 5e-4, '30 left x, rounded');
  near(s.r.x, +0.866, 5e-4, '30 right x');
  near(s.l.h, 1.5, 1e-9, '30 left height');
  near(s.u.x, 0, 1e-9, '20 up x');
  near(s.u.h - 1.5, 0.546, 5e-4, '20 up rise');
});

test('azimuth is positive to the left, elevation positive up', () => {
  const r = square();
  const ae = azEl(r, [-1, 2.0, -1.5]);     // left of and above the straight-ahead point
  assert.ok(ae.az > 0 && ae.el > 0);
});

test('second wall point on either side gives the same wall', () => {
  const a = square();
  const b = register({ micTop: [0, 1.55, 0], wallAhead: [0, 1.2, -1.5], wallSecond: [-0.9, 1.9, -1.5] });
  near(b.wall.n[2], a.wall.n[2], 1e-9); near(b.wall.right[0], a.wall.right[0], 1e-9); near(b.dist, a.dist, 1e-9);
});

test('skewed wall: direction -> wall -> direction round trip', () => {
  // Wall turned 20 deg, mic not square to it.
  const c = Math.cos(20 * Math.PI / 180), s = Math.sin(20 * Math.PI / 180);
  const p0 = [0.3, 1.0, -2.0];
  const along = [c, 0, s];
  const r = register({
    micTop: [0.1, 1.45, 0.2],
    wallAhead: p0,
    wallSecond: [p0[0] + 1.4 * along[0], 0.5, p0[2] + 1.4 * along[2]],
  });
  assert.ok(r.ok);
  assert.ok(Math.abs(r.skewDeg) > 1, 'setup should be skewed');
  for (const [az, el] of [[0, 0], [30, 0], [-30, 0], [0, 20], [-45, -15], [50, 25]]) {
    const hit = hitWall(r, direction(r, az, el));
    assert.ok(hit, `ray ${az},${el} meets the wall`);
    near(projectToWall(r, hit).off, 0, 1e-9, 'hit is on the plane');
    const back = azEl(r, hit);
    near(back.az, az, 1e-9, 'azimuth'); near(back.el, el, 1e-9, 'elevation');
  }
  // 0 deg spot is the touched straight-ahead point, at the mic's height
  const s0 = testSpots(r)[0];
  near(s0.x, 0, 1e-9); near(s0.h, r.mic[1], 1e-9);
});

test('rays that miss the wall return null', () => {
  const r = square();
  assert.equal(hitWall(r, direction(r, 180, 0)), null);   // behind
  assert.equal(hitWall(r, direction(r, 90, 0)), null);    // along the wall
});

test('checkPoint: nearest spot, in-plane distance and off-plane distance', () => {
  const r = square();
  const spots = testSpots(r);
  const c = checkPoint(r, spots, [0.866 + 0.03, 1.5, -1.5 + 0.01]);   // 3 cm right of the 30 right spot, 1 cm proud
  assert.equal(c.nearest.id, 'r');
  near(c.d, 0.03, 5e-4, 'in-plane distance');
  near(c.off, 0.01, 1e-9, 'off-plane distance');
  near(len(sub(c.point, [0.896, 1.5, -1.5])), 0, 1e-9);
});

test('bad input is refused with a reason', () => {
  assert.equal(register({ micTop: [0, 1.5, 0], wallAhead: [0.1, 1.5, 0], wallSecond: [1, 1, -1.5] }).ok, false);
  assert.equal(register({ micTop: [0, 1.5, 0], wallAhead: [0, 1.5, -1.5], wallSecond: [0.1, 1, -1.5] }).ok, false);
});
