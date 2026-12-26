/*
 * Tests for the map stream and the hotspot maths (quest/stream.js) and for the two
 * functions added to geometry.js in Phase 6a Step 2. Run with:  node --test tests/
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMessage, parsePluginPacket, buildMessage, cellDirection, directionToMap, sampleMap,
  findPeak, angleBetween, demoCells, ClockSync, median,
} from '../stream.js';
import { register, stablePoint, landsOnWall, direction, hitWall, wallCoords } from '../geometry.js';

// The fixed example packet. The plug-in's own builder (tests/test_stream.c, GOLDEN) and the
// helper (quest/helper/test_helper.py, GOLDEN_PACKET) are checked against the same bytes.
const GOLDEN_HEX = '4553564d' + '0100' + '2000' + '07000000' + '0400' + '0200' + '0000b443' + '00003443'
  + '01' + '01' + '3412' + '08000000' + '004080ff00ff00ff';
const hexToBuffer = (hex) => Uint8Array.from(hex.match(/../g).map((h) => parseInt(h, 16))).buffer;
const close = (a, b, tol, label) => assert.ok(Math.abs(a - b) <= tol, `${label}: ${a} vs ${b} (tolerance ${tol})`);

test('the page reads the same example packet as the plug-in writes', () => {
  const p = parsePluginPacket(hexToBuffer(GOLDEN_HEX));
  assert.equal(p.ok, true);
  assert.deepEqual([p.frame, p.width, p.height, p.hfov, p.vfov, p.mode, p.source], [7, 4, 2, 360, 180, 1, 0x1234]);
  assert.deepEqual([...p.cells], [0x00, 0x40, 0x80, 0xff, 0x00, 0xff, 0x00, 0xff]);
});

test('a helper message round trip keeps every field', () => {
  const cells = demoCells(200, 100, 20, 10);
  const buf = buildMessage({ cells, width: 200, height: 100, mode: 2, frame: 77, source: 9, receivedMs: 1766700000123.5, count: 5 });
  assert.equal(buf.byteLength, 24 + 32 + 20000);
  const m = parseMessage(buf);
  assert.equal(m.ok, true);
  assert.deepEqual([m.frame, m.width, m.height, m.mode, m.source, m.count, m.receivedMs], [77, 200, 100, 2, 9, 5, 1766700000123.5]);
  assert.deepEqual([...m.cells.slice(0, 50)], [...cells.slice(0, 50)]);
  assert.equal(m.cells.length, 20000);
});

test('messages that are not maps are refused with a reason', () => {
  const good = buildMessage({ cells: new Uint8Array(8), width: 4, height: 2 });
  const edit = (fn) => { const b = good.slice(0); fn(new DataView(b)); return b; };
  const bad = [
    new ArrayBuffer(3),
    edit((v) => v.setUint8(0, 88)),                 // not from the helper
    edit((v) => v.setUint8(24, 88)),                // not from the plug-in
    edit((v) => v.setUint16(24 + 4, 2, true)),      // unknown version
    edit((v) => v.setUint8(24 + 24, 2)),            // unknown encoding
    edit((v) => v.setUint32(24 + 28, 9, true)),     // size does not add up
    edit((v) => v.setUint16(24 + 12, 0, true)),     // no columns
    good.slice(0, good.byteLength - 1),             // one byte missing
  ];
  for (const b of bad) {
    const r = parseMessage(b);
    assert.equal(r.ok, false);
    assert.equal(typeof r.reason, 'string');
  }
});

test('cell directions follow the plug-in layout', () => {
  const map = { width: 200, height: 100, hfov: 360, vfov: 180 };
  assert.deepEqual(cellDirection(map, 0, 0), { az: -180, el: -90 });
  assert.deepEqual(cellDirection(map, 50, 100), { az: 0, el: 0 });
  close(cellDirection(map, 99, 199).az, 178.2, 1e-9, 'last column');
  close(cellDirection(map, 99, 199).el, 88.2, 1e-9, 'last row');
  const uv = directionToMap(map, 0, 0);
  assert.deepEqual(uv, { u: 0.5, v: 0.5 });
  assert.deepEqual(directionToMap(map, -180, -90), { u: 0, v: 0 });
});

test('reading the map between cells is linear and wraps round at the back', () => {
  const cells = new Uint8Array(200 * 100);
  const map = { width: 200, height: 100, hfov: 360, vfov: 180, cells };
  cells[50 * 200 + 100] = 255;                      // az 0, el 0
  close(sampleMap(map, 0, 0), 1, 1e-9, 'on the cell');
  close(sampleMap(map, 0.9, 0), 0.5, 1e-9, 'half way to the next column');
  close(sampleMap(map, 0, 0.9), 0.5, 1e-9, 'half way to the next row');
  close(sampleMap(map, 1.8, 0), 0, 1e-9, 'next cell');
  cells.fill(0);
  cells[50 * 200 + 0] = 255;                        // az -180, the same direction as +180
  close(sampleMap(map, 179.1, 0), 0.5, 1e-9, 'just short of +180 reads half of the -180 cell');
  close(sampleMap(map, -180, 0), 1, 1e-9, 'at -180');
});

test('the hotspot is found to a fraction of a cell, wherever it is', () => {
  const cases = [[0, 0], [20, 10], [-33.3, 7.7], [12.34, -21.7], [91, 0.4], [-178.9, 3], [179.5, -12], [40, 60], [-75, -55]];
  let worst = 0;
  for (const [az, el] of cases) {
    const map = { width: 200, height: 100, hfov: 360, vfov: 180, cells: demoCells(200, 100, az, el) };
    const p = findPeak(map);
    const err = angleBetween(p.az, p.el, az, el);
    worst = Math.max(worst, err);
    assert.ok(err < 0.6, `hotspot at ${az}, ${el} found at ${p.az.toFixed(2)}, ${p.el.toFixed(2)}: ${err.toFixed(2)} deg off`);
    assert.equal(p.value, 1);
  }
  console.log(`# worst hotspot error over ${cases.length} directions: ${worst.toFixed(2)} deg (cells are 1.8 deg apart)`);
});

test('the hotspot of an empty map is null, and a filter can leave the loudest one out', () => {
  const empty = { width: 200, height: 100, hfov: 360, vfov: 180, cells: new Uint8Array(20000) };
  assert.equal(findPeak(empty), null);
  // two sources: a strong one behind, a weaker one in front
  const back = demoCells(200, 100, 170, 0), front = demoCells(200, 100, 10, 5);
  const cells = new Uint8Array(20000);
  for (let i = 0; i < cells.length; i++) cells[i] = Math.max(back[i], Math.round(front[i] * 0.8));
  const map = { width: 200, height: 100, hfov: 360, vfov: 180, cells };
  const all = findPeak(map);
  assert.ok(angleBetween(all.az, all.el, 170, 0) < 0.6);
  const frontOnly = findPeak(map, { accept: (az) => Math.abs(az) < 80 });
  assert.ok(angleBetween(frontOnly.az, frontOnly.el, 10, 5) < 0.8, `front hotspot at ${frontOnly.az}, ${frontOnly.el}`);
  close(frontOnly.value, 0.8, 0.01, 'weaker source value');
  assert.equal(findPeak(map, { accept: () => false }), null);
});

test('angle between directions', () => {
  close(angleBetween(0, 0, 30, 0), 30, 1e-9, 'along the horizon');
  close(angleBetween(0, 0, 0, 20), 20, 1e-9, 'straight up');
  close(angleBetween(179, 0, -179, 0), 2, 1e-9, 'across the back');
  close(angleBetween(10, 90, -120, 90), 0, 1e-5, 'the top is one point');
});

test('clock difference comes from the exchange with the shortest round trip', () => {
  const c = new ClockSync(5);
  assert.equal(c.offset, null);
  assert.equal(c.age(1000, 500), null);
  // helper clock is 2500 ms ahead of the page clock
  c.add(1000, 1080, 1000 + 2500 + 60);      // slow and lopsided: 80 ms round trip
  c.add(2000, 2006, 2000 + 2500 + 3);       // quick: 6 ms round trip, symmetric
  c.add(3000, 3040, 3000 + 2500 + 10);      // slow
  close(c.offset, 2500, 1e-9, 'offset');
  assert.equal(c.rtt, 6);
  // a map the helper stamped at helper time 12500 and the page sees at page time 10035 is 35 ms old
  close(c.age(12500, 10035), 35, 1e-9, 'age of a map');
  c.add(5, 4, 9);                            // nonsense is ignored
  c.add(NaN, 1, 2);
  assert.equal(c.samples.length, 3);
  for (let i = 0; i < 10; i++) c.add(i, i + 50, i);
  assert.equal(c.samples.length, 5);         // old exchanges are dropped
  assert.equal(median([5, 1, 9]), 5);
  assert.equal(median([4, 2]), 3);
  assert.equal(median([]), null);
});

test('the point taken is where the hand was last still, not where the pinch dragged it', () => {
  // 90 samples a second. Still on the point, then the fingertip moves 4 cm over the last 0.2 s as the fingers close.
  const samples = [];
  const point = [0.3, 1.2, -1.5];
  for (let t = 0; t <= 1000; t += 11) {
    const jitter = 0.001 * Math.sin(t / 7);
    const drag = t > 800 ? 0.04 * (t - 800) / 200 : 0;
    samples.push({ t, p: [point[0] + jitter, point[1] - drag, point[2] + drag / 2] });
  }
  const s = stablePoint(samples, 1000);
  assert.equal(s.still, true);
  const miss = Math.hypot(s.p[0] - point[0], s.p[1] - point[1], s.p[2] - point[2]);
  assert.ok(miss < 0.003, `miss ${(miss * 1000).toFixed(1)} mm`);
  assert.ok(s.age >= 150 && s.age <= 260, `still moment ended ${s.age} ms before the press`);
  // the old rule (average of 60 to 300 ms before the press) would have been about a centimetre out
  const old = samples.filter((q) => 1000 - q.t >= 60 && 1000 - q.t <= 300);
  const oldY = old.reduce((a, q) => a + q.p[1], 0) / old.length;
  assert.ok(Math.abs(oldY - point[1]) > 0.008, 'the old rule is visibly worse on this example');
});

test('a hand that is still at the press gives the latest position', () => {
  const samples = [];
  for (let t = 0; t <= 1000; t += 11) samples.push({ t, p: t < 500 ? [0, 1, 0] : [0.5, 1.5, -1.5] });
  const s = stablePoint(samples, 1000);
  assert.equal(s.still, true);
  assert.deepEqual(s.p.map((x) => +x.toFixed(6)), [0.5, 1.5, -1.5]);
  assert.ok(s.age < 60);
});

test('a hand that never stops still gives a point, flagged as moving', () => {
  const samples = [];
  for (let t = 0; t <= 1000; t += 11) samples.push({ t, p: [t / 1000, 1, 0] });      // 1 m a second
  const s = stablePoint(samples, 1000);
  assert.equal(s.still, false);
  assert.ok(s.p[0] > 0.7 && s.p[0] < 0.96);
  assert.equal(stablePoint([], 1000), null);
  assert.equal(stablePoint([{ t: 0, p: [0, 0, 0] }], 5000), null);               // too old
  // a slow frame rate (10 a second) still finds the still point
  const slow = [];
  for (let t = 0; t <= 1000; t += 100) slow.push({ t, p: [0.2, 1.1, -1.4] });
  assert.equal(stablePoint(slow, 1030).still, true);
});

test('which map directions land on the drawn part of the wall', () => {
  const reg = register({ micTop: [0, 1.55, 0], wallAhead: [0, 1.5, -1.5], wallSecond: [1, 1.5, -1.5] });
  assert.equal(reg.ok, true);
  assert.equal(landsOnWall(reg, 0, 0), true);
  assert.equal(landsOnWall(reg, 30, 0), true);          // 0.87 m to the left
  assert.equal(landsOnWall(reg, 58, 0), true);          // 2.40 m
  assert.equal(landsOnWall(reg, 61, 0), false);         // 2.71 m, past the 2.5 m edge
  assert.equal(landsOnWall(reg, 0, 44), true);          // 1.45 m above the mic centre: 2.95 m high
  assert.equal(landsOnWall(reg, 0, 47), false);         // above 3 m
  assert.equal(landsOnWall(reg, 0, -44), true);         // just above the floor
  assert.equal(landsOnWall(reg, 0, -46), false);        // below the floor
  assert.equal(landsOnWall(reg, 180, 0), false);        // behind the mic
  assert.equal(landsOnWall(reg, 90, 0), false);         // along the wall
  // and the point it lands on is where the tape measure says
  const p = hitWall(reg, direction(reg, -30, 0));
  close(wallCoords(reg, p).x, 1.5 * Math.tan(Math.PI / 6), 1e-9, '30 deg right lands 0.866 m right of C');
});

test('held still is still seen when the headset draws slowly, if the window is three frames long', () => {
  const steady = (stepMs) => { const out = []; for (let t = 0; t <= 1000; t += stepMs) out.push({ t, p: [0.2, 1.3, -0.5] }); return out; };
  const last = (list) => list[list.length - 1].t;
  // The usual rule wants samples covering at least 90 ms inside a 150 ms window. Frames 80 ms apart
  // give two samples 80 ms apart, and frames 160 ms apart give one: neither can ever count as still.
  for (const step of [80, 160]) {
    const list = steady(step);
    assert.equal(stablePoint(list, last(list), { skip: 0 }).still, false, `usual 150 ms window fails with frames ${step} ms apart`);
    const wide = stablePoint(list, last(list), { skip: 0, window: Math.min(450, Math.max(150, 3 * step)) });
    assert.equal(wide.still, true, `a window of three frames sees it at ${step} ms`);
    assert.equal(wide.age, 0);
    // and it still refuses a hand that is moving
    const moving = list.map((s, k) => ({ t: s.t, p: [0.2 + 0.02 * k, 1.3, -0.5] }));
    assert.equal(stablePoint(moving, last(list), { skip: 0, window: Math.min(450, Math.max(150, 3 * step)) }).still, false);
  }
  // at the headset's normal 72 frames a second the window stays 150 ms
  assert.equal(Math.min(450, Math.max(150, 3 * 14)), 150);
});
