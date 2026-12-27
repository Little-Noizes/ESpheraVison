/*
 * Tests for the map stream and the hotspot maths (quest/stream.js) and for the two
 * functions added to geometry.js in Phase 6a Step 2. Run with:  node --test tests/
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMessage, parsePluginPacket, buildMessage, cellDirection, directionToMap, sampleMap,
  findPeak, angleBetween, demoCells, ClockSync, median,
  mapLevels, encodeLevels, smoothLevels, Background, gateLevels, demoLevels, LEVEL_MODES, LOG_MODES,
  OnOffTest, maskCells, medianRatio,
} from '../stream.js';
import { register, stablePoint, landsOnWall, direction, hitWall, wallCoords } from '../geometry.js';

// The fixed example packet. The plug-in's own builder (tests/test_stream.c, GOLDEN) and the
// helper (quest/helper/test_helper.py, GOLDEN_PACKET) are checked against the same bytes.
const GOLDEN_HEX = '4553564d' + '0100' + '3000' + '07000000' + '0400' + '0200' + '0000b443' + '00003443'
  + '01' + '01' + '3412' + '08000000' + '0000003f' + '00000040' + '01000000' + '00000000' + '004080ff00ff00ff';
// The same example as plug-in 0.2.0 sent it: 32-byte header, no scale. Must still be read.
const GOLDEN_HEX_020 = '4553564d' + '0100' + '2000' + '07000000' + '0400' + '0200' + '0000b443' + '00003443'
  + '01' + '01' + '3412' + '08000000' + '004080ff00ff00ff';
const hexToBuffer = (hex) => Uint8Array.from(hex.match(/../g).map((h) => parseInt(h, 16))).buffer;
const close = (a, b, tol, label) => assert.ok(Math.abs(a - b) <= tol, `${label}: ${a} vs ${b} (tolerance ${tol})`);

test('the page reads the same example packet as the plug-in writes', () => {
  const p = parsePluginPacket(hexToBuffer(GOLDEN_HEX));
  assert.equal(p.ok, true);
  assert.deepEqual([p.frame, p.width, p.height, p.hfov, p.vfov, p.mode, p.source], [7, 4, 2, 360, 180, 1, 0x1234]);
  assert.deepEqual([...p.cells], [0x00, 0x40, 0x80, 0xff, 0x00, 0xff, 0x00, 0xff]);
  assert.deepEqual(p.scale, { min: 0.5, max: 2 }, 'the scale: byte 0 stands for 0.5, byte 255 for 2.0');
  assert.deepEqual([...mapLevels(p)].map((v) => +v.toFixed(4)), [0.5, 0.8765, 1.2529, 2, 0.5, 2, 0.5, 2]);
});

test('a map from plug-in 0.2.0 (32-byte header) is still read, with no scale', () => {
  const p = parsePluginPacket(hexToBuffer(GOLDEN_HEX_020));
  assert.equal(p.ok, true);
  assert.deepEqual([p.frame, p.width, p.height, p.mode, p.source], [7, 4, 2, 1, 0x1234]);
  assert.deepEqual([...p.cells], [0x00, 0x40, 0x80, 0xff, 0x00, 0xff, 0x00, 0xff]);
  assert.equal(p.scale, null);
  // a 48-byte header with the flag clear, or with a scale that is not a number, also means no scale
  const noFlag = hexToBuffer(GOLDEN_HEX); new DataView(noFlag).setUint32(40, 0, true);
  assert.equal(parsePluginPacket(noFlag).scale, null);
  const nan = hexToBuffer(GOLDEN_HEX); new DataView(nan).setFloat32(32, NaN, true);
  assert.equal(parsePluginPacket(nan).scale, null);
  const upsideDown = hexToBuffer(GOLDEN_HEX); new DataView(upsideDown).setFloat32(32, 3, true);
  assert.equal(parsePluginPacket(upsideDown).scale, null);
});

test('a helper message round trip keeps every field', () => {
  const cells = demoCells(200, 100, 20, 10);
  const buf = buildMessage({ cells, width: 200, height: 100, mode: 2, frame: 77, source: 9, receivedMs: 1766700000123.5, count: 5 });
  assert.equal(buf.byteLength, 24 + 48 + 20000);
  const m = parseMessage(buf);
  assert.equal(m.ok, true);
  assert.equal(m.scale, null);
  const withScale = parseMessage(buildMessage({ cells, width: 200, height: 100, scale: { min: 0.25, max: 8 } }));
  assert.deepEqual(withScale.scale, { min: 0.25, max: 8 });
  const old = buildMessage({ cells, width: 200, height: 100, oldHeader: true });
  assert.equal(old.byteLength, 24 + 32 + 20000);
  assert.equal(parseMessage(old).ok, true);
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

// ---- background limit (roadmap Phase 2a)

const W = 200, H = 100;
const dB = (ratio) => 10 * Math.log10(ratio);
// repeatable random numbers, so the tests give the same result every time
const rng = (seed) => () => {
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const wanderer = (seed) => { const r = rng(seed); return () => [2 * r() - 1, 2 * r() - 1, 2 * r() - 1]; };
// one map the way it reaches the page: made-up levels, packed to bytes with a scale, unpacked again
const throughTheWire = (levels) => { const e = encodeLevels(levels); return mapLevels({ cells: e.cells, scale: e.scale }); };
// listens to `maps` background maps and returns the Background
const listen = (maps, next, extra = {}) => {
  const bg = new Background(W * H);
  for (let k = 0; k < maps; k++) bg.add(throughTheWire(demoLevels(W, H, 0, 0, { sourceDb: null, wander: next(), ...extra })));
  const r = bg.finish({ gateDb: 3 });
  assert.equal(r.ok, true);
  return bg;
};
const asMap = (cells) => ({ width: W, height: H, hfov: 360, vfov: 180, cells });

test('levels survive being packed into bytes and unpacked', () => {
  const levels = demoLevels(W, H, 20, 10, { sourceDb: 15, wander: [0.3, -0.8, 0.5] });
  const e = encodeLevels(levels);
  const back = mapLevels({ cells: e.cells, scale: e.scale });
  const step = (e.scale.max - e.scale.min) / 255;
  let worst = 0;
  for (let i = 0; i < levels.length; i++) worst = Math.max(worst, Math.abs(back[i] - levels[i]));
  assert.ok(worst <= step * 0.51, `worst error ${worst} is within half a byte step ${step}`);
  assert.equal(Math.max(...e.cells), 255); assert.equal(Math.min(...e.cells), 0);
});

test('with a background set, a quiet room shows nothing', () => {
  const next = wanderer(1);
  const bg = listen(70, next);                       // 10 seconds at 7 maps a second
  const out = new Uint8Array(W * H);
  let opened = 0;
  for (let k = 0; k < 400; k++) {                    // about a minute of the same background
    if (gateLevels(throughTheWire(demoLevels(W, H, 0, 0, { sourceDb: null, wander: next() })), bg, out).open) opened++;
  }
  assert.equal(opened, 0, 'the gate stayed shut for all 400 maps');
  assert.equal(Math.max(...out), 0, 'and nothing was drawn');
});

test('a source above the background shows, in the right place, with the right level', () => {
  const next = wanderer(2);
  const bg = listen(70, next);
  const out = new Uint8Array(W * H);
  for (const [az, el, db] of [[20, 10, 10], [-60, -5, 20], [150, 30, 40]]) {
    const g = gateLevels(throughTheWire(demoLevels(W, H, az, el, { sourceDb: db, wander: next() })), bg, out);
    assert.equal(g.open, true, `${db} dB source opens the gate`);
    close(dB(g.over), db, 1.0, `${db} dB source reads its level above the background`);
    const pk = findPeak(asMap(out));
    assert.ok(angleBetween(pk.az, pk.el, az, el) < 0.6, `hotspot within 0.6 deg of (${az}, ${el}): got (${pk.az.toFixed(2)}, ${pk.el.toFixed(2)})`);
  }
});

test('the limit: loudest background plus 3 dB', () => {
  const next = wanderer(3);
  const bg = listen(70, next);
  const out = new Uint8Array(W * H);
  // The made-up background wanders up to about 1.6 dB over its average. Plus 3 dB = about 4.6 dB.
  const open = (db) => gateLevels(throughTheWire(demoLevels(W, H, 20, 10, { sourceDb: db, wander: next() })), bg, out).open;
  assert.equal(open(2), false, 'a source 2 dB over the background stays hidden');
  assert.equal(open(3.5), false, 'so does one 3.5 dB over');
  assert.equal(open(6), true, 'one 6 dB over shows');
  // a different limit can be asked for
  const strict = new Background(W * H);
  const n2 = wanderer(3);
  for (let k = 0; k < 70; k++) strict.add(throughTheWire(demoLevels(W, H, 0, 0, { sourceDb: null, wander: n2() })));
  strict.finish({ gateDb: 10 });
  assert.equal(gateLevels(throughTheWire(demoLevels(W, H, 20, 10, { sourceDb: 6, wander: n2() })), strict, out).open, false, 'with a 10 dB limit, 6 dB stays hidden');
  assert.equal(gateLevels(throughTheWire(demoLevels(W, H, 20, 10, { sourceDb: 14, wander: n2() })), strict, out).open, true, 'and 14 dB shows');
});

test('a steady background source drops out, and a quieter new source still shows', () => {
  const next = wanderer(4);
  const fan = { az: 120, el: 0, db: 15 };            // a fan: 15 dB over the rest, there the whole time
  const bg = listen(70, next, { fan });
  const out = new Uint8Array(W * H);
  let opened = 0;
  for (let k = 0; k < 100; k++) if (gateLevels(throughTheWire(demoLevels(W, H, 0, 0, { sourceDb: null, wander: next(), fan })), bg, out).open) opened++;
  assert.equal(opened, 0, 'the fan alone shows nothing');
  const g = gateLevels(throughTheWire(demoLevels(W, H, -30, 5, { sourceDb: 8, wander: next(), fan })), bg, out);
  assert.equal(g.open, true, 'a new source 8 dB over the background, 7 dB quieter than the fan, shows');
  const pk = findPeak(asMap(out));
  assert.ok(angleBetween(pk.az, pk.el, -30, 5) < 1.0, `the hotspot is on the new source, not the fan: (${pk.az.toFixed(1)}, ${pk.el.toFixed(1)})`);
  assert.equal(out[50 * W + Math.round((120 + 180) / 1.8)], 0, 'nothing is drawn at the fan');
});

test('a few stray cells over the limit are not a source', () => {
  const next = wanderer(5);
  const bg = listen(70, next);
  const out = new Uint8Array(W * H);
  const levels = demoLevels(W, H, 0, 0, { sourceDb: null, wander: [0, 0, 0] });
  for (let i = 0; i < 6; i++) levels[4000 + i] *= 100;      // six cells, far over
  const g = gateLevels(levels, bg, out);
  assert.equal(g.open, false); assert.equal(g.above, 6); assert.equal(Math.max(...out), 0);
});

test('listening needs enough maps, and smoothing follows a change at the asked rate', () => {
  const few = new Background(8);
  for (let k = 0; k < 5; k++) few.add(new Float32Array(8).fill(1));
  const r = few.finish({ minMaps: 10 });
  assert.equal(r.ok, false); assert.match(r.reason, /only 5 maps/);
  // the average is taken in decibels: half way between 1 and 100 is 10, not 50.5
  let keep = smoothLevels(null, Float32Array.of(1, 1, 0));
  assert.deepEqual([...keep.levels], [1, 1, 0]);
  keep = smoothLevels(keep, Float32Array.of(100, 1, 0), 0.5);
  close(keep.levels[0], 10, 1e-4, 'half way in decibels'); close(keep.levels[1], 1, 1e-6, 'unchanged cell');
  assert.ok(keep.levels[2] >= 0 && keep.levels[2] < 1e-20, 'a cell at zero stays at zero and does not break the logarithm');
  keep = smoothLevels(keep, Float32Array.of(3, 1, 0), 1);
  assert.deepEqual([...keep.levels], [3, 1, 0]);
  // a loud sound that stops: the ghost is short, and no longer for a louder sound
  const ghost = (db) => {
    let k = smoothLevels(null, Float32Array.of(Math.pow(10, db / 10)));
    const alpha = 1 - Math.exp(-0.14 / 0.25);                  // 7 maps a second, 0.25 s averaging
    let maps = 0;
    while (k.levels[0] > Math.pow(10, 4.6 / 10) && maps < 100) { k = smoothLevels(k, Float32Array.of(1), alpha); maps++; }
    return maps * 0.14;
  };
  assert.ok(ghost(20) <= 0.45, `20 dB sound gone from the picture within 0.45 s of stopping: ${ghost(20).toFixed(2)} s`);
  assert.ok(ghost(40) <= 0.75, `40 dB sound gone within 0.75 s: ${ghost(40).toFixed(2)} s`);
  assert.ok(LEVEL_MODES.has(1) && LEVEL_MODES.has(2) && !LEVEL_MODES.has(4) && LOG_MODES.has(5) && LOG_MODES.has(7));
});

/* --------------------------------- noise on / off test (roadmap section 16, page 0.5) */

// One noise test on made-up sound: `maps` maps for each listen (70 = 10 seconds at 7 a second).
//   db     : how far the source is above the background in its own direction. null = no source at all
//   drift  : the background rises by this many decibels, steadily, from the start of the test to its end
//   step   : the background jumps by this many decibels after the first listen, and stays
//   swap   : the noise is on for the OFF listen and off for the two ON listens
// Returns { t, res, frame }: the test, its result, and frame(db) for more maps of the same room.
const noiseTest = (seed, { db = 1, maps = 70, az = 20, el = 10, drift = 0, step = 0, fan = null, mask = null, swap = false, k = 4 } = {}) => {
  const next = wanderer(seed);
  const t = new OnOffTest(W * H, { seconds: maps / 7, blocks: 4 });
  const still = demoLevels(W, H, az, el, { sourceDb: null, wander: [0, 0, 0], fan });
  let n = 0;
  const frame = (srcDb, phase = 2) => {
    const g = Math.pow(10, (drift * n / (3 * maps) + (phase >= 1 ? step : 0)) / 10);
    const L = demoLevels(W, H, az, el, { sourceDb: srcDb, wander: next(), fan });
    if (g !== 1) for (let i = 0; i < L.length; i++) L[i] += (g - 1) * still[i];      // the background moves, the source does not
    n++;
    return throughTheWire(L);
  };
  for (let p = 0; p < 3; p++) for (let m = 0; m < maps; m++) t.add(p, frame((p === 1) !== swap ? null : db, p), m / maps);
  return { t, res: t.finish({ k, mask }), frame };
};
const cellDir = (i) => ({ az: -180 + (i % W) * 1.8, el: -90 + Math.floor(i / W) * 1.8 });
// a mask the shape of a wall in front of the mic: within 55 deg to either side and 40 deg up or down
const wallMask = () => { const m = new Uint8Array(W * H); for (let i = 0; i < m.length; i++) { const d = cellDir(i); if (Math.abs(d.az) <= 55 && Math.abs(d.el) <= 40) m[i] = 1; } return m; };

test('noise test: a source at the level of the background, and well under it, is found in the right place', () => {
  // range = noise on against noise off. 3 dB = as loud as the background, 1 dB = 6 dB under it.
  for (const [db, under, tol] of [[20, null, 0.3], [3, 0, 0.3], [1, -5.9, 0.25]]) {
    const { res } = noiseTest(11 + Math.round(db * 10), { db });
    assert.equal(res.ok, true); assert.equal(res.found, true, `a source giving a ${db} dB range is found`);
    close(res.rangeDb, db, tol, `the range reads ${db} dB`);
    if (under !== null) close(res.leakDb, under, 1.0, 'and the noise is placed that far above or under the background');
    const d = cellDir(res.peak);
    assert.ok(angleBetween(d.az, d.el, 20, 10) < 3, `found within 3 deg of the source: (${d.az.toFixed(1)}, ${d.el.toFixed(1)})`);
    assert.ok(Math.abs(res.repeatDb) < 0.3, `ON and ON again agree: ${res.repeatDb.toFixed(2)} dB`);
    assert.deepEqual(res.maps, [70, 70, 70]);
  }
  // The background limit of Phase 2a cannot show these: it needs 3 dB over the loudest background.
  const bg = listen(70, wanderer(5));
  assert.equal(gateLevels(throughTheWire(demoLevels(W, H, 20, 10, { sourceDb: 1, wander: [0, 0, 0] })), bg, new Uint8Array(W * H)).open, false,
    'the same 1 dB source stays hidden behind the background-only limit');
});

test('noise test: with no difference between on and off, nothing is found, and the test says how little it could have seen', () => {
  let found = 0, worst = 0;
  for (let s = 1; s <= 40; s++) {
    const { res } = noiseTest(300 + s, { db: null });
    if (res.found) found++;
    worst = Math.max(worst, res.limitDb);
    assert.equal(res.peak, -1); assert.equal(res.rangeDb, null);
  }
  assert.equal(found, 0, 'nothing found in 40 tests of a room with no source');
  assert.ok(worst < 0.7, `each could have seen a range of ${worst.toFixed(2)} dB or less`);
  // a difference smaller than that is not claimed
  let small = 0;
  for (let s = 1; s <= 20; s++) if (noiseTest(700 + s, { db: 0.15 }).res.found) small++;
  assert.ok(small <= 1, `a 0.15 dB range is under what the test can see: found in ${small} of 20`);
});

test('noise test: a background that moves during the test is not taken for the noise', () => {
  let found = 0;
  for (let s = 1; s <= 20; s++) {
    for (const o of [{ drift: 1 }, { drift: 3 }, { step: 1 }, { step: -1 }]) {
      const { res } = noiseTest(900 + 7 * s, { db: null, ...o });
      if (res.found) found++;
    }
  }
  assert.equal(found, 0, 'steady rise of 1 and 3 dB, a jump up and a jump down of 1 dB after the first listen: nothing found in 80 tests');
  // and the test says it saw less well: the two ON listens disagreed
  const calm = noiseTest(41, { db: null }).res, moved = noiseTest(41, { db: null, drift: 1 }).res;
  assert.ok(moved.limitDb > 2 * calm.limitDb, `limit ${calm.limitDb.toFixed(2)} dB in a steady room, ${moved.limitDb.toFixed(2)} dB when the background rose 1 dB`);
  // a source that stands clear of the movement is still found, with about the right range
  const r = noiseTest(43, { db: 3, drift: 1 }).res;
  assert.equal(r.found, true); close(r.rangeDb, 3, 0.5, 'a 3 dB range read through a 1 dB rise of the background');
});

test('noise test: a steady source in the background drops out', () => {
  const fan = { az: 120, el: 0, db: 15 };
  const { res } = noiseTest(51, { db: 1, fan });
  assert.equal(res.found, true);
  const d = cellDir(res.peak);
  assert.ok(angleBetween(d.az, d.el, 20, 10) < 6, `found at the test source, not at the fan: (${d.az.toFixed(1)}, ${d.el.toFixed(1)})`);
  const none = noiseTest(52, { db: null, fan }).res;
  assert.equal(none.found, false, 'the fan alone, on in all three listens, is not found');
});

test('noise test: on and off the wrong way round is noticed', () => {
  const r = noiseTest(61, { db: 6, swap: true }).res;
  assert.equal(r.found, false); assert.equal(r.reversed, true);
  assert.equal(noiseTest(62, { db: null }).res.reversed, false);
  assert.equal(noiseTest(63, { db: 6 }).res.reversed, false);
});

test('noise test: too few maps in a listen is refused with a reason', () => {
  const t = new OnOffTest(8, { seconds: 10, blocks: 4 });
  for (let m = 0; m < 12; m++) { t.add(0, new Float32Array(8).fill(1), m / 12); t.add(2, new Float32Array(8).fill(1), m / 12); }
  for (let m = 0; m < 4; m++) t.add(1, new Float32Array(8).fill(1), m / 4);
  const r = t.finish({ minMaps: 10 });
  assert.equal(r.ok, false); assert.equal(r.phase, 1); assert.match(r.reason, /only 4 maps arrived while listening with the noise off/);
  assert.equal(t.add(5, new Float32Array(8), 0), false, 'there are three listens only');
  assert.equal(t.add(0, new Float32Array(9), 0), false, 'and a map of another size is not taken');
});

test('one wall: the noise test looks on the wall, and reports what it finds off it', () => {
  const mask = wallMask();
  const on = noiseTest(71, { db: 2, az: 20, el: 10, mask }).res;
  assert.equal(on.found, true, 'a source on the wall is found');
  assert.ok(mask[on.peak] === 1 && angleBetween(cellDir(on.peak).az, cellDir(on.peak).el, 20, 10) < 3);
  const off = noiseTest(72, { db: 6, az: 150, el: 0, mask }).res;
  assert.equal(off.found, false, 'a source behind the mic is not found on the wall');
  assert.equal(off.outside.found, true, 'but it is reported as found off the wall');
  assert.ok(angleBetween(cellDir(off.outside.peak).az, cellDir(off.outside.peak).el, 150, 0) < 3);
  close(off.outside.rangeDb, 6, 0.4, 'with its range');
  assert.equal(noiseTest(73, { db: 2 }).res.outside, null, 'with no mask there is no "off the wall"');
});

test('after a noise test the live map picks its averaging time from the range, and stays steady', () => {
  const alphaFor = (tau) => 1 - Math.exp(-0.14 / tau);                      // 7 maps a second
  const expectTau = { 20: [0.25], 3: [0.25, 0.5], 1: [1, 2, 4], 0.5: [4, 8] };
  for (const db of [20, 3, 1, 0.5]) {
    const { t, res, frame } = noiseTest(4242, { db });
    assert.equal(res.found, true, `${db} dB range found`);
    const tau = t.autoTau({ k: 4 });
    assert.ok(expectTau[db].includes(tau), `a ${db} dB range gives an averaging time of ${expectTau[db].join(' or ')} s: got ${tau}`);
    const ref = t.reference(tau, 4);
    assert.equal(ref.mean, t.mean); assert.equal(ref.limit.length, W * H);
    const out = new Uint8Array(W * H);
    let keep = smoothLevels(null, t.on, 1);              // the live average starts as the test's own "noise on" average
    let open = 0, far = 0, lo = Infinity, hi = -Infinity;
    for (let m = 0; m < 200; m++) {                      // half a minute with the noise on
      keep = smoothLevels(keep, frame(db), alphaFor(tau), tau > 0.5);
      const g = gateLevels(keep.levels, ref, out);
      if (!g.open) continue;
      open++;
      const pk = findPeak(asMap(out));
      if (angleBetween(pk.az, pk.el, 20, 10) > 4) far++;
      lo = Math.min(lo, dB(g.over)); hi = Math.max(hi, dB(g.over));
    }
    assert.equal(open, 200, `the ${db} dB source shows on every map`);
    assert.equal(far, 0, 'always within 4 deg of where it is');
    assert.ok(lo > 0.6 * db && hi < 1.4 * db + 0.1, `and reads about its range above the background: ${lo.toFixed(2)} to ${hi.toFixed(2)} dB`);
    // noise off: the picture clears, and stays clear. As the average falls through the limit the
    // picture can come and go for a moment, so "afterwards" starts a little later.
    let cleared = -1, later = 0;
    for (let m = 0; m < 400; m++) {
      keep = smoothLevels(keep, frame(null), alphaFor(tau), tau > 0.5);
      const g = gateLevels(keep.levels, ref, out);
      if (!g.open && cleared < 0) cleared = m * 0.14;
      if (g.open && cleared >= 0 && m * 0.14 > cleared + 1 + 3 * tau) later++;
    }
    assert.ok(cleared >= 0 && cleared <= 1.5 + 2.5 * tau, `noise off: clear after ${cleared.toFixed(1)} s (averaging ${tau} s)`);
    assert.equal(later, 0, 'and nothing shows afterwards');
    // the directions where the test found nothing still read what they read in the test
    close(dB(medianRatio(keep.levels, ref.mean, { skip: t.sig })), 0, 0.15, 'background unchanged since the test');
  }
  // nothing found: the longest averaging time, the best chance of seeing something live
  const none = noiseTest(4243, { db: null });
  assert.equal(none.t.autoTau({ k: 4 }), 8);
  // a longer average has a lower limit
  const lim = (tau) => { const r = none.t.reference(tau, 4); let s = 0; for (let i = 0; i < r.limit.length; i += 50) s += r.limit[i] / r.mean[i]; return s / (r.limit.length / 50); };
  assert.ok(lim(8) < lim(2) && lim(2) < lim(0.25), `limit over the background: ${dB(lim(0.25)).toFixed(2)} dB at 0.25 s, ${dB(lim(2)).toFixed(2)} at 2 s, ${dB(lim(8)).toFixed(2)} at 8 s`);
  // and the page can tell when the background as a whole has moved since the test
  const up = new Float32Array(W * H); for (let i = 0; i < up.length; i++) up[i] = none.t.mean[i] * Math.pow(10, 0.05);
  close(dB(medianRatio(up, none.t.mean, { skip: none.t.sig })), 0.5, 0.01, 'a background 0.5 dB up reads +0.5 dB');
  assert.equal(medianRatio(up, none.t.mean, { skip: new Uint8Array(W * H).fill(1) }), null, 'no directions to judge by: no figure');
});

test('one wall: only the wall is drawn, the colours run over what is on it, and what is off it is counted apart', () => {
  const mask = wallMask();
  const bg = listen(70, wanderer(81));
  const out = new Uint8Array(W * H);
  // a weak source on the wall and a strong one behind the mic
  const both = demoLevels(W, H, 20, 10, { sourceDb: 8, wander: [0, 0, 0] });
  const behind = demoLevels(W, H, 160, 0, { sourceDb: 25, wander: [0, 0, 0] });
  for (let i = 0; i < both.length; i++) both[i] += behind[i] - 1e-4;
  const plain = gateLevels(both, bg, out);
  let pk = findPeak(asMap(out));
  assert.ok(plain.open && angleBetween(pk.az, pk.el, 160, 0) < 1 && plain.outside === null, 'without a mask the hotspot is the strong source behind');
  const g = gateLevels(both, bg, out, { mask });
  pk = findPeak(asMap(out));
  assert.ok(g.open && angleBetween(pk.az, pk.el, 20, 10) < 1.5, `with the wall mask the hotspot is the source on the wall: (${pk.az.toFixed(1)}, ${pk.el.toFixed(1)})`);
  assert.equal(Math.max(...out), 255, 'and the colours run up to full on the wall');
  let drawnOff = 0; for (let i = 0; i < out.length; i++) if (!mask[i] && out[i]) drawnOff++;
  assert.equal(drawnOff, 0, 'nothing is drawn off the wall');
  assert.ok(g.outside.peak >= 0 && angleBetween(cellDir(g.outside.peak).az, cellDir(g.outside.peak).el, 160, 0) < 2, 'the strong source is reported as off the wall');
  assert.ok(g.outside.excess > 2 * g.excess, 'and as the stronger of the two');
  close(dB(g.outside.over), 25, 1.0, 'with its level');
  // only the source behind: nothing on the wall, but it is still reported
  const only = gateLevels(behind, bg, out, { mask });
  assert.equal(only.open, false); assert.equal(Math.max(...out), 0); assert.ok(only.outside.peak >= 0);
  // widen: the margin above the average is multiplied, for a long average that is still filling
  const weak = demoLevels(W, H, 20, 10, { sourceDb: 6, wander: [0, 0, 0] });
  assert.equal(gateLevels(weak, bg, out, { widen: 1 }).open, true);
  assert.equal(gateLevels(weak, bg, out, { widen: 3 }).open, false, 'with three times the margin a 6 dB source no longer clears the limit');
});

test('one wall with no limit: the picture is kept to the wall and stretched to its own loudest spot', () => {
  const mask = wallMask();
  const cells = demoCells(W, H, 160, 0);                       // loudest behind the mic: 255 there
  const wallSpot = demoCells(W, H, 20, 10);
  for (let i = 0; i < cells.length; i++) cells[i] = Math.max(cells[i], Math.round(wallSpot[i] * 0.4));     // 102 on the wall
  const out = new Uint8Array(W * H);
  const r = maskCells(cells, mask, out);
  assert.equal(r.maxAll, 255); assert.equal(r.max, 102); assert.equal(mask[r.peakAll], 0, 'the loudest cell anywhere is off the wall');
  assert.equal(Math.max(...out), 255);
  const pk = findPeak(asMap(out));
  assert.ok(angleBetween(pk.az, pk.el, 20, 10) < 1, 'the hotspot is the spot on the wall');
  let off = 0; for (let i = 0; i < out.length; i++) if (!mask[i] && out[i]) off++;
  assert.equal(off, 0);
  // an empty wall stays empty
  assert.equal(maskCells(demoCells(W, H, 180, 0, 200), mask, out).max, 0); assert.equal(Math.max(...out), 0);
});

test('an average of power reads true on a level that wanders, an average of decibels reads low', () => {
  const r = rng(91);
  let pw = null, lg = null, sum = 0;
  const N = 4000;
  for (let k = 0; k < N; k++) {
    const v = Math.pow(10, (2 * r() - 1) * 3 / 10);            // wanders 3 dB either way
    sum += v;
    const alpha = Math.max(1 / (k + 1), 0);                    // a plain average of everything so far
    pw = smoothLevels(pw, Float32Array.of(v), k ? alpha : 1, true);
    lg = smoothLevels(lg, Float32Array.of(v), k ? alpha : 1, false);
  }
  close(dB(pw.levels[0] / (sum / N)), 0, 0.01, 'the power average is the average');
  assert.ok(dB(lg.levels[0] / (sum / N)) < -0.25, `the decibel average reads low: ${dB(lg.levels[0] / (sum / N)).toFixed(2)} dB`);
  close(Math.exp(pw.log[0]), pw.levels[0], 1e-4 * pw.levels[0], 'and the two halves of the kept state agree');
});

test('after a noise test that found nothing, a room with nothing in it stays empty in the live map', () => {
  // The case that matters for "no leak". The live map compares a running average with the
  // noise-off level, which is itself only a 10 second average: its own uncertainty has to be in
  // the limit, or a faint spot appears and stays put (found 27 Dec 2026, in the page tests, before the first build went out).
  const mask = wallMask();
  let drawn = 0, off = 0, maps = 0;
  for (let s = 1; s <= 12; s++) {
    for (const m of [null, mask]) {
      const { t, res, frame } = noiseTest(8000 + 31 * s, { db: null, mask: m });
      assert.equal(res.found, false);
      const tau = t.autoTau({ k: 4 }), ref = t.reference(tau, 4), out = new Uint8Array(W * H);
      const alpha = 1 - Math.exp(-0.14 / tau);
      let keep = smoothLevels(null, t.on, 1);
      for (let k = 0; k < 200; k++) {
        keep = smoothLevels(keep, frame(null), alpha, tau > 0.5);
        const g = gateLevels(keep.levels, ref, out, { mask: m });
        maps++;
        if (g.open) drawn++;
        if (g.outside && g.outside.peak >= 0) off++;
      }
    }
  }
  assert.ok(drawn <= 0.002 * maps, `something drawn on ${drawn} of ${maps} maps (24 tests, 360 room and one wall)`);
  assert.ok(off <= 0.002 * maps, `"off the wall" raised on ${off} of ${maps} maps`);
  // the limit allows for the noise-off level's own uncertainty: however long the live average, it does not go under that
  const { t } = noiseTest(8001, { db: null });
  const i = 50 * W + 100;
  const floor = t.relB[i] / Math.sqrt(t.offPieces);
  assert.ok(t.liveNoise(i, 1000) >= floor && t.liveNoise(i, 8) > t.liveNoise(i, 1000) && t.liveNoise(i, 0.25) > 2 * t.liveNoise(i, 8),
    'a longer average is steadier, down to the uncertainty of the noise-off level and no further');
});

test('noise test: loud noise that is not steady is still found at its source, and still drawn there', () => {
  // The studio case: loudspeakers in the room, 25 dB over the background, and a test loop that is
  // not steady. A sound's level wanders in proportion to how loud it is, so the scatter has to be
  // taken as a fraction of each listen's own level. Taken in absolute terms (as it was at first),
  // a loop that moves from speaker to speaker was "found" between the speakers, and the limit in
  // each speaker's own direction came out 24 dB up, so the speakers themselves were never drawn.
  const speakers = [[30, 0], [-30, 0], [100, -10]];
  const run = (seed, kind) => {
    const r = rng(seed), w = () => [2 * r() - 1, 2 * r() - 1, 2 * r() - 1];
    let n = 0;
    const frame = (on) => {
      let L;
      if (!on) L = demoLevels(W, H, 0, 0, { sourceDb: null, wander: w() });
      else if (kind === 'loop') { const sp = speakers[Math.floor(n / 21) % 3]; L = demoLevels(W, H, sp[0], sp[1], { sourceDb: 25, wander: w() }); }   // 3 s each
      else L = demoLevels(W, H, 30, 0, { sourceDb: 25 + (kind === 'wandering' ? 6 * r() - 3 : 0), wander: w() });
      if (on) for (let i = 0; i < L.length; i++) L[i] += 1e-4 * 31.6 * (1 + 0.2 * (r() - 0.5));      // the room's own share: every direction, 10 dB under the source
      n++;
      return throughTheWire(L);
    };
    const t = new OnOffTest(W * H, { seconds: 10, blocks: 4 });
    for (let p = 0; p < 3; p++) for (let m = 0; m < 70; m++) t.add(p, frame(p !== 1), m / 70);
    const res = t.finish({ k: 4 });
    const tau = t.autoTau({ k: 4 }), ref = t.reference(tau, 4), out = new Uint8Array(W * H);
    let keep = smoothLevels(null, t.on, 1), onSpeaker = 0;
    for (let m = 0; m < 105; m++) {
      keep = smoothLevels(keep, frame(true), 1 - Math.exp(-0.14 / tau), tau > 0.5);
      if (!gateLevels(keep.levels, ref, out).open) continue;
      const pk = findPeak(asMap(out));
      if (speakers.some((sp) => angleBetween(pk.az, pk.el, sp[0], sp[1]) < 6)) onSpeaker++;
    }
    const at = (az, el) => Math.round((el + 90) / 1.8) * W + Math.round((az + 180) / 1.8);
    return { res, tau, onSpeaker, limitAtSpeaker: dB(ref.limit[at(30, 0)] / ref.mean[at(30, 0)]), peak: cellDir(res.peak) };
  };
  for (const kind of ['steady', 'wandering', 'loop']) {
    const x = run(77, kind);
    assert.equal(x.res.found, true, `${kind}: found`);
    assert.ok(x.res.rangeDb > 18, `${kind}: a large range, ${x.res.rangeDb.toFixed(1)} dB`);
    assert.ok(speakers.some((sp) => angleBetween(x.peak.az, x.peak.el, sp[0], sp[1]) < 6), `${kind}: found at a loudspeaker, not between them: (${x.peak.az.toFixed(0)}, ${x.peak.el.toFixed(0)})`);
    assert.equal(x.tau, 0.25, `${kind}: a loud source needs no long average`);
    assert.ok(x.limitAtSpeaker < 4, `${kind}: the live limit in the speaker's own direction stays near the background: ${x.limitAtSpeaker.toFixed(1)} dB over it`);
    assert.equal(x.onSpeaker, 105, `${kind}: the live hotspot is on a loudspeaker on every map`);
  }
});
