// ESpheraVision Quest viewer: tests of the room surfaces (roadmap Phase 6b).
// Run with:  node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  surfaceFromPlane, surfaceArea, surfaceCentre, surfaceCorners, usablePlane, wallSurface, knownSurfaces, domeCuts, boxRoom,
  hitSurface, firstHit, domeHit, samePlane, roomSurfaces, describeSurfaces, scanChanged, coverage, flatBasis, whereWords, distanceToRay, unit, sub, len, cross, dot,
  mapMask,
} from '../room.js';
import { register, direction, hitWall } from '../geometry.js';

const close = (got, want, tol, label = '') => assert.ok(Math.abs(got - want) <= tol, `${label} got ${got}, want ${want} +/- ${tol}`);
const closeV = (got, want, tol, label = '') => got.forEach((g, i) => close(g, want[i], tol, `${label}[${i}]`));

// Mic 1.5 m up at the origin, red dot towards -z, a wall 1.5 m ahead. As in the other tests.
const reg = register({ micTop: [0, 1.55, 0], wallAhead: [0, 1.5, -1.5], wallSecond: [1.1, 1.0, -1.5] });
const MIC = reg.mic;
// The room: 4.4 m wide, 4 m deep, 2.6 m high. The front wall is the registered one.
const BOX = boxRoom([-2.2, 0, -1.5], [2.2, 2.6, 2.5]);
const ray = (az, el) => direction(reg, az, el);

// A plane the way the headset gives it: pose as a 16-number matrix (column by column), corners in its own x-z plane
const planeMatrix = (xAxis, yAxis, zAxis, pos) => [...xAxis, 0, ...yAxis, 0, ...zAxis, 0, ...pos, 1];

test('a plane from the headset becomes a surface in the right place', () => {
  // a wall 3 m wide and 2.6 m high, standing at x = 2.2, facing -x (into the room). Its own y axis is its normal.
  const m = planeMatrix([0, 0, 1], [-1, 0, 0], [0, 1, 0], [2.2, 1.3, 0.5]);
  const polygon = [{ x: -1.5, z: -1.3 }, { x: 1.5, z: -1.3 }, { x: 1.5, z: 1.3 }, { x: -1.5, z: 1.3 }, { x: -1.5, z: -1.3 }];   // closed: first corner repeated
  const s = surfaceFromPlane(m, polygon, 'wall');
  assert.equal(s.poly.length, 4, 'the repeated corner is dropped');
  closeV(s.n, [-1, 0, 0], 1e-9, 'normal');
  close(surfaceArea(s), 3 * 2.6, 1e-9, 'area');
  closeV(surfaceCentre(s), [2.2, 1.3, 0.5], 1e-9, 'centre');
  const corners = surfaceCorners(s);
  closeV(corners[0], [2.2, 0, -1.0], 1e-9, 'first corner');
  closeV(corners[2], [2.2, 2.6, 2.0], 1e-9, 'opposite corner');
  assert.equal(usablePlane(s), 'wall');
});

test('walls, floor and ceiling are used. Furniture is not', () => {
  const m = planeMatrix([1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0.75, 0]);
  const square = (half) => [[-half, -half], [half, -half], [half, half], [-half, half]];
  for (const label of ['table', 'couch', 'desk', 'screen', 'door', 'window', 'other', 'wall art', 'global mesh']) {
    assert.equal(usablePlane(surfaceFromPlane(m, square(1.5), label)), null, label);
  }
  for (const label of ['wall', 'floor', 'ceiling']) assert.equal(usablePlane(surfaceFromPlane(m, square(1.5), label)), label);
  for (const label of ['WALL_FACE', 'wall face', 'Inner Wall Face', 'invisible_wall_face']) assert.equal(usablePlane(surfaceFromPlane(m, square(1.5), label)), 'wall', label);
  assert.equal(usablePlane(surfaceFromPlane(m, square(1.5), 'FLOOR')), 'floor');
  // no label (systems other than the Quest): big planes are named by how they lie, small ones are left out
  assert.equal(usablePlane(surfaceFromPlane(m, square(1.5), undefined)), 'floor');
  assert.equal(usablePlane(surfaceFromPlane(planeMatrix([1, 0, 0], [0, -1, 0], [0, 0, 1], [0, 2.6, 0]), square(1.5), null), 1.5), 'ceiling');
  assert.equal(usablePlane(surfaceFromPlane(planeMatrix([1, 0, 0], [0, 0, 1], [0, -1, 0], [0, 1.3, -2]), square(1.5), '')), 'wall');
  assert.equal(usablePlane(surfaceFromPlane(m, square(0.4), undefined)), null, 'a small plane with no label');
});

test('the loudest direction lands on the right surface of a box room', () => {
  // [azimuth (left positive), elevation, which surface, where it should land]
  const cases = [
    [0, 0, 'wall', [0, 1.5, -1.5]],                          // straight ahead: front wall
    [30, 0, 'wall', [-1.5 * Math.tan(Math.PI / 6), 1.5, -1.5]],
    [90, 0, 'wall', [-2.2, 1.5, 0]],                          // mic's left: the wall at x = -2.2
    [-90, 0, 'wall', [2.2, 1.5, 0]],                          // mic's right
    [180, 0, 'wall', [0, 1.5, 2.5]],                          // behind
    [0, 80, 'ceiling', [0, 2.6, -1.1 / Math.tan(80 * Math.PI / 180)]],
    [0, -80, 'floor', [0, 0, -1.5 / Math.tan(80 * Math.PI / 180)]],
    [45, 60, 'ceiling', null],
  ];
  for (const [az, el, label, where] of cases) {
    const h = firstHit(MIC, ray(az, el), BOX);
    assert.ok(h, `direction ${az}, ${el} meets something`);
    assert.equal(h.label, label, `direction ${az}, ${el}`);
    if (where) closeV(h.p, where, 1e-6, `direction ${az}, ${el}`);
    // the normal handed back faces the mic
    assert.ok(h.n[0] * (MIC[0] - h.p[0]) + h.n[1] * (MIC[1] - h.p[1]) + h.n[2] * (MIC[2] - h.p[2]) > 0, 'normal faces the mic');
    // and the point really is in that direction from the mic
    closeV(unit(sub(h.p, MIC)), ray(az, el), 1e-9, 'direction kept');
  }
});

test('every direction meets a surface in a closed room, and none outside one', () => {
  let misses = 0, n = 0;
  for (let az = -180; az < 180; az += 7) for (let el = -88; el <= 88; el += 5) { n++; if (!firstHit(MIC, ray(az, el), BOX)) misses++; }
  assert.equal(misses, 0, `${misses} of ${n} directions met nothing`);
  // with only the front wall known, a source behind meets nothing
  const wall = [wallSurface(reg)];
  assert.ok(firstHit(MIC, ray(0, 0), wall));
  assert.equal(firstHit(MIC, ray(150, 0), wall), null);
  assert.equal(firstHit(MIC, ray(0, 85), wall), null, 'straight up misses a wall 3 m high');
});

test('the nearer surface wins, and a ray along a surface meets nothing', () => {
  // two walls one behind the other
  const near = { label: 'wall', o: [-1, 0, -1], u: [1, 0, 0], w: [0, 1, 0], n: [0, 0, 1], poly: [[0, 0], [2, 0], [2, 2.6], [0, 2.6]] };
  const far = { ...near, o: [-1, 0, -3] };
  assert.equal(firstHit(MIC, ray(0, 0), [far, near]).index, 1);
  close(firstHit(MIC, ray(0, 0), [far, near]).t, 1.0, 1e-9, 'distance');
  assert.equal(hitSurface(MIC, [1, 0, 0], near), null, 'ray along the wall');
  assert.equal(hitSurface(MIC, ray(180, 0), near), null, 'wall behind the ray');
});

test('the dome: a point in the same direction, at the dome radius', () => {
  const h = domeHit(MIC, ray(150, 10), 1.5);
  close(len(sub(h.p, MIC)), 1.5, 1e-9, 'radius');
  closeV(unit(sub(h.p, MIC)), ray(150, 10), 1e-9, 'direction');
  assert.equal(h.label, 'dome');
});

test('the wall taken by touch is dropped when the scan has the same wall, and kept when it has not', () => {
  const touched = wallSurface(reg);
  assert.equal(touched.registered, true);
  close(surfaceArea(touched), 5 * 3, 1e-9, 'touched wall area');
  // the scan has the front wall 3 cm further out and turned 2 degrees: same wall
  const t = 2 * Math.PI / 180;
  const scannedFront = { label: 'wall', o: [-2.2, 0, -1.53], u: [Math.cos(t), 0, Math.sin(t)], w: [0, 1, 0], n: [-Math.sin(t), 0, Math.cos(t)], poly: [[0, 0], [4.4, 0], [4.4, 2.6], [0, 2.6]] };
  assert.equal(samePlane(touched, scannedFront), true);
  const withScan = roomSurfaces([scannedFront, BOX[0], BOX[1]], touched);
  assert.equal(withScan.length, 3, 'touched wall dropped');
  assert.ok(withScan.every((s) => !s.registered));
  // a scan with no front wall: the touched one is kept
  const sideOnly = roomSurfaces([BOX[4], BOX[0]], touched);
  assert.equal(sideOnly.length, 3);
  assert.ok(sideOnly.some((s) => s.registered));
  // a parallel wall 1 m behind is a different wall
  assert.equal(samePlane(touched, { ...scannedFront, o: [-2.2, 0, -2.5] }), false);
  // no scan at all
  assert.equal(roomSurfaces([], touched).length, 1);
  assert.equal(describeSurfaces(BOX), '4 walls, floor, ceiling');
  assert.equal(describeSurfaces([touched]), '1 wall');
});

test('a scan that only shimmers is not a change. A plane that moves, turns, comes or goes is', () => {
  const nudge = (s, d, turnDeg = 0) => {
    const t = turnDeg * Math.PI / 180, c = Math.cos(t), sn = Math.sin(t);
    const rot = (v) => [c * v[0] + sn * v[2], v[1], -sn * v[0] + c * v[2]];
    return { ...s, o: [s.o[0] + d, s.o[1], s.o[2] + d], u: rot(s.u), w: rot(s.w), n: rot(s.n) };
  };
  assert.equal(scanChanged(BOX, BOX.map((s) => nudge(s, 0.004, 0.3))), false, 'a 6 mm, 0.3 degree shimmer');
  assert.equal(scanChanged(BOX, BOX.map((s, i) => (i === 2 ? nudge(s, 0.05) : s))), true, 'one wall 7 cm away');
  assert.equal(scanChanged(BOX, BOX.map((s, i) => (i === 3 ? nudge(s, 0, 4) : s))), true, 'one wall turned 4 degrees');
  assert.equal(scanChanged(BOX, BOX.slice(0, 5)), true, 'one plane gone');
  assert.equal(scanChanged(BOX, BOX.map((s, i) => (i === 5 ? { ...s, label: 'floor' } : s))), true, 'a label changed');
  assert.equal(scanChanged([], []), false);
});

test('coverage: a closed room meets every direction, the front wall alone a part of them', () => {
  const full = coverage(MIC, ray, BOX, { step: 4 });
  close(full.share, 1, 1e-9, 'closed room');
  assert.equal(full.mask, null, 'a quick count makes no mask');
  const wall = [wallSurface(reg)];
  const part = coverage(MIC, ray, wall);
  assert.equal(part.mask.length, 360 * 180);
  // the touched wall, 5 m x 3 m seen from 1.5 m, 1.5 m up: its share of the sphere, worked out
  // from the corner formula for a rectangle seen from a point over one of its corners
  const corner = (a, b, d) => Math.atan(a * b / (d * Math.hypot(a, b, d)));
  const want = (2 * corner(2.5, 1.5, 1.5) + 2 * corner(2.5, 1.5, 1.5)) / (4 * Math.PI);
  close(part.share, want, 0.003, 'front wall share');
  // the mask says yes straight ahead and no behind
  const cell = (az, el) => part.mask[Math.floor((el + 90)) * 360 + Math.floor(az + 180)];
  assert.equal(cell(0, 0), 255); assert.equal(cell(30, 10), 255);
  assert.equal(cell(170, 0), 0); assert.equal(cell(0, 80), 0); assert.equal(cell(-90, 0), 0);
  // a room with the ceiling missing: the share lost is the ceiling's
  const open = coverage(MIC, ray, BOX.filter((s) => s.label !== 'ceiling'), { step: 2 });
  assert.ok(open.share > 0.7 && open.share < 0.95, `no ceiling: ${open.share}`);
});

test('something drawn flat on a surface: right, up and out are square to each other', () => {
  const f = reg.f;
  for (const n of [reg.wall.n, [0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, -1], unit([0.3, 0.2, 0.9])]) {
    const b = flatBasis(n, f);
    close(dot(b.x, b.y), 0, 1e-9); close(dot(b.x, b.z), 0, 1e-9); close(dot(b.y, b.z), 0, 1e-9);
    close(len(b.x), 1, 1e-9); close(len(b.y), 1, 1e-9);
    closeV(cross(b.x, b.y), b.z, 1e-9, 'right-handed');
  }
  // on the front wall it is the same as before 0.4: x = the wall's right, y = up
  const b = flatBasis(reg.wall.n, f);
  closeV(b.x, reg.wall.right, 1e-9, 'front wall right'); closeV(b.y, [0, 1, 0], 1e-9, 'front wall up');
  // on the ceiling "up" on the drawing is the mic's forward
  closeV(flatBasis([0, -1, 0], f).y, f, 1e-9, 'ceiling');
});

test('words for where the hotspot is, and the distance from a point to the line to the hotspot', () => {
  assert.equal(whereWords('floor', 10), 'the floor');
  assert.equal(whereWords('ceiling', 10), 'the ceiling');
  assert.equal(whereWords('wall', 10), 'the wall ahead');
  assert.equal(whereWords('wall', 90), "the wall on the mic's left");
  assert.equal(whereWords('wall', -100), "the wall on the mic's right");
  assert.equal(whereWords('wall', 170), 'the wall behind the mic');
  assert.equal(whereWords('wall', -179), 'the wall behind the mic');
  assert.equal(whereWords('wall', 190), 'the wall behind the mic');
  // a loudspeaker on a stand 1 m from the mic, 5 degrees off the line to the hotspot
  const dir = ray(40, 0), spk = [MIC[0] + ray(45, 0)[0], MIC[1], MIC[2] + ray(45, 0)[2]];
  close(distanceToRay(MIC, dir, spk), Math.sin(5 * Math.PI / 180), 1e-9, '1 m away, 5 degrees off');
  close(distanceToRay(MIC, dir, MIC), 0, 1e-12);
  // behind the mic the nearest point of the line is the mic itself
  close(distanceToRay(MIC, ray(0, 0), [0, 1.5, 2]), 2, 1e-9, 'behind');
});

test('no scan: the touched wall, the floor and the dome join up into one closed shape', () => {
  const R = 3;
  const known = knownSurfaces(reg, R);
  assert.deepEqual(known.map((s) => s.label), ['front wall', 'floor']);
  assert.equal(known[0].registered, true);
  const cuts = domeCuts(MIC, known);
  assert.equal(cuts.length, 2);
  const side = (c, p) => c[0] * p[0] + c[1] * p[1] + c[2] * p[2] + c[3];
  for (const c of cuts) assert.ok(side(c, MIC) > 0, 'the mic is on the kept side of each cut');

  // every direction lands on exactly one of the three, never further than R from the mic
  let wallN = 0, floorN = 0, domeN = 0, n = 0;
  for (let az = -180; az < 180; az += 3) for (let el = -87; el <= 87; el += 3) {
    n++;
    const d = ray(az, el);
    const h = firstHit(MIC, d, known);
    const onDome = [MIC[0] + R * d[0], MIC[1] + R * d[1], MIC[2] + R * d[2]];
    const domeKept = cuts.every((c) => side(c, onDome) >= 0);
    if (h) {
      assert.ok(h.t <= R + 1e-9, `surface hit within the reach (${az}, ${el})`);
      assert.ok(h.p[1] >= -1e-9, 'never below the floor');
      assert.ok(h.p[2] >= -1.5 - 1e-9, 'never behind the wall');
      // where a surface is hit, the dome is cut away. One millimetre is allowed for at the join.
      assert.ok(!domeKept || R - h.t < 1e-3, `dome cut away where the ${h.label} is hit (${az}, ${el})`);
      if (h.label === 'floor') floorN++; else wallN++;
    } else {
      assert.ok(domeKept, `the dome is there where no surface is hit (${az}, ${el})`);
      domeN++;
    }
  }
  assert.ok(wallN > 0.15 * n && floorN > 0.1 * n && domeN > 0.4 * n, `wall ${wallN}, floor ${floorN}, dome ${domeN} of ${n}`);

  // at the join the wall and the dome are the same point: 60 degrees to the side, where the wall is 3 m from the mic
  const d60 = ray(60, 0), d59 = ray(59.9, 0), d61 = ray(60.1, 0);
  const onWall = firstHit(MIC, d59, known), past = firstHit(MIC, d61, known);
  assert.equal(onWall.label, 'front wall'); assert.equal(past, null);
  const dome61 = domeHit(MIC, d61, R);
  assert.ok(len(sub(onWall.p, dome61.p)) < 0.03, 'no step between the wall and the dome');
  closeV(onWall.p, hitWall(reg, d59), 1e-9, 'the wall part is the touched wall plane');
  // straight ahead and near it: the same place as before 0.4
  closeV(firstHit(MIC, ray(20, 10), known).p, hitWall(reg, ray(20, 10)), 1e-9, '20 left 10 up');
  // down and forward: the floor in front of the wall, or the wall, whichever comes first
  assert.equal(firstHit(MIC, ray(0, -30), known).label, 'front wall');     // meets the wall 0.63 m up
  assert.equal(firstHit(MIC, ray(0, -60), known).label, 'floor');
  assert.equal(firstHit(MIC, ray(180, -60), known).label, 'floor');        // behind the mic, on the floor
  assert.equal(firstHit(MIC, ray(180, -20), known), null, 'behind and shallow: past the reach, so the dome');

  // with a scan the known floor gives way to the scanned floor, and the touched wall to the scanned wall
  const merged = roomSurfaces(BOX, known, MIC);
  assert.equal(merged.length, 6);
  // a big dome makes the known wall taller than a low room. It is still the same wall.
  const low = boxRoom([-2.2, 0, -1.5], [2.2, 2.3, 2.5]);
  assert.equal(roomSurfaces(low, knownSurfaces(reg, 5), MIC).length, 6, 'low ceiling, 5 m dome');
  assert.ok(merged.every((s) => !s.reach));
  const noFloor = roomSurfaces(BOX.filter((s) => s.label !== 'floor'), known);
  assert.equal(noFloor.filter((s) => s.label === 'floor').length, 1, 'no scanned floor: the known floor is used');
  assert.equal(roomSurfaces([], known).length, 2);
  assert.equal(roomSurfaces([], []).length, 0);
});

test('one wall: which cells of the plug-in map look at the wall', () => {
  // the wall taken by touch, 5 m wide and 3 m high, 1.5 m in front of a mic 1.5 m up
  const wall = wallSurface(reg, 2.5, 3.0);
  const map = { width: 200, height: 100, hfov: 360, vfov: 180 };
  const m = mapMask(MIC, ray, [wall], map);
  const at = (az, el) => m.mask[Math.round((el + 90) / 1.8) * 200 + Math.round((az + 180) / 1.8)];
  assert.equal(at(0, 0), 1, 'straight ahead');
  assert.equal(at(54, 0), 1, '54 deg to the side: 2.06 m along the wall, inside 2.5 m');
  assert.equal(at(63, 0), 0, '63 deg to the side: 2.94 m along the wall, past its edge');
  assert.equal(at(-54, 0), 1); assert.equal(at(-63, 0), 0);
  assert.equal(at(0, 43.2), 1, '43 deg up: 2.91 m above the floor, under the 3 m top');
  assert.equal(at(0, 46.8), 0, '47 deg up: over the top');
  assert.equal(at(0, -43.2), 1, '43 deg down: 9 cm above the floor');
  assert.equal(at(0, -46.8), 0, '47 deg down: that is the floor, not the wall');
  assert.equal(at(180, 0), 0, 'behind the mic'); assert.equal(at(90, 0), 0); assert.equal(at(0, 88.2), 0);
  // the count agrees with the mask, and the share with the quick count used for the whole room
  let n = 0; for (const v of m.mask) n += v;
  assert.equal(n, m.cells);
  close(m.share, coverage(MIC, ray, [wall]).share, 0.01, 'share of all directions that land on the wall');
  assert.ok(m.share > 0.18 && m.share < 0.23, `about a fifth of all directions: ${(m.share * 100).toFixed(1)} %`);
  // a smaller wall has a smaller mask, and a map of another size is followed
  const narrow = mapMask(MIC, ray, [wallSurface(reg, 1.0, 3.0)], map);
  assert.ok(narrow.cells < 0.75 * m.cells && narrow.cells > 0.4 * m.cells, `a wall 2 m wide: ${narrow.cells} cells against ${m.cells}`);
  const coarse = mapMask(MIC, ray, [wall], { width: 100, height: 50, hfov: 360, vfov: 180 });
  assert.equal(coarse.mask.length, 5000); close(coarse.share, m.share, 0.01);
});
