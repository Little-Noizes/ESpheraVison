/*
 * Trials of the noise on / off test (stream.js OnOffTest, roadmap section 16) on made-up sound.
 * Not part of the automatic tests: this prints the table in quest/README.md, section
 * "One wall, and the noise test", so that the figures there can be made again.
 *
 *     node tests/noise-test-trials.mjs            (a minute or two)
 *     node tests/noise-test-trials.mjs --compare  (several minutes more: the last block, which
 *                                                  compares four ways of setting the live map's limit)
 *
 * The sound is demoLevels: an even background that wanders from map to map (about 0.6 dB),
 * one source, 7 maps a second, 10 second listens. Random numbers are seeded, so every run
 * prints the same. It says nothing about a real room.
 *
 *   db     : how far the source is above the background in its own direction (the range)
 *   drift  : the background rises by this many decibels, steadily, over the whole test
 *   common : the background as a whole also wanders slowly, by about this much (decibels a map)
 *   step   : the background jumps by this many decibels after the first listen, and stays
 *   fan    : a steady second source in the background
 */
import { demoLevels, encodeLevels, mapLevels, OnOffTest, gateLevels, smoothLevels, findPeak, angleBetween, medianRatio } from '../stream.js';
const W = 200, H = 100;
function rngf(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const wire = (levels) => { const e = encodeLevels(levels); return mapLevels({ cells: e.cells, scale: e.scale }); };
const dB = (x) => 10 * Math.log10(x);
// one run: listens of `maps` each; source dB over background; opts: drift (dB over the whole test), gainNoise (common-mode per-frame sd)
function run(seed, { db = 1, maps = 70, az = 20, el = 10, drift = 0, common = 0, k = 4, fan = null, mask = null, step = 0 } = {}) {
  const r = rngf(seed), w = () => [2 * r() - 1, 2 * r() - 1, 2 * r() - 1];
  const t = new OnOffTest(W * H, { seconds: maps / 7, blocks: 4 });
  let n = 0; const total = 3 * maps;
  let slow = 0;
  const frame = (srcDb, phase) => {
    slow = 0.98 * slow + common * (2 * r() - 1);
    const g = Math.pow(10, (drift * n / total + slow + (step && phase >= 1 ? step : 0)) / 10);
    const L = demoLevels(W, H, az, el, { sourceDb: srcDb, wander: w(), fan });
    // drift and common-mode gain act on the background only: add source separately
    if (g !== 1) { const B = demoLevels(W, H, az, el, { sourceDb: null, wander: [0, 0, 0], fan }); for (let i = 0; i < L.length; i++) L[i] += (g - 1) * B[i]; }
    n++;
    return wire(L);
  };
  for (let p = 0; p < 3; p++) for (let m = 0; m < maps; m++) t.add(p, frame(p === 1 ? null : db, p), m / maps);
  const res = t.finish({ k, mask });
  return { t, res, frame };
}
const pk = (res) => res.found ? { az: -180 + (res.peak % W) * 1.8, el: -90 + Math.floor(res.peak / W) * 1.8 } : null;
for (const db of [20, 6, 3, 2, 1, 0.5, 0.3, 0.2]) {
  let found = 0, err = [], rg = [], lim = [], taus = {};
  for (let s = 1; s <= 20; s++) {
    const { t, res } = run(100 * s + 7, { db });
    if (res.found) { found++; const p = pk(res); err.push(angleBetween(p.az, p.el, 20, 10)); rg.push(res.rangeDb); const tau = t.autoTau(); taus[tau] = (taus[tau] || 0) + 1; }
    lim.push(res.limitDb);
  }
  const mean = (a) => a.length ? (a.reduce((x, y) => x + y, 0) / a.length) : NaN;
  console.log(`source ${db} dB over: found ${found}/20, peak err mean ${mean(err).toFixed(1)} max ${Math.max(...err, 0).toFixed(1)} deg, range mean ${mean(rg).toFixed(2)}, limit ${mean(lim).toFixed(2)} dB, tau ${JSON.stringify(taus)}`);
}
// false alarms: no source at all
for (const [label, o] of [['steady', {}], ['drift 1 dB', { drift: 1 }], ['drift 3 dB', { drift: 3 }], ['slow wander', { common: 0.02 }], ['slow wander big', { common: 0.05 }], ['step +1 dB after ON1', { step: 1 }], ['step -1 dB after ON1', { step: -1 }]]) {
  let fa = 0, lim = [], sc = [];
  for (let s = 1; s <= 60; s++) { const { res } = run(31 * s + 3, { db: null, ...o }); if (res.found) fa++; lim.push(res.limitDb); sc.push(res.scatterDb); }
  console.log(`no source, ${label}: found ${fa}/60, limit median ${lim.sort((a, b) => a - b)[30].toFixed(2)} dB, scatter ${sc.sort((a, b) => a - b)[30].toFixed(2)} dB`);
}
// with source under drift
for (const [label, o] of [['2 dB, drift 1 dB', { db: 2, drift: 1 }], ['1 dB, drift 1 dB', { db: 1, drift: 1 }], ['1 dB, slow wander', { db: 1, common: 0.02 }], ['1 dB, fan 15 dB at 120', { db: 1, fan: { az: 120, el: 0, db: 15 } }]]) {
  let found = 0, err = [], rg = [];
  for (let s = 1; s <= 20; s++) { const { res } = run(77 * s + 1, o); if (res.found) { found++; const p = pk(res); err.push(angleBetween(p.az, p.el, 20, 10)); rg.push(res.rangeDb); } }
  console.log(`${label}: found ${found}/20, peak err max ${Math.max(...err, 0).toFixed(1)}, range ${Math.min(...rg).toFixed(2)}..${Math.max(...rg).toFixed(2)}`);
}
// live: after the test, quiet room and source on
for (const db of [20, 3, 1, 0.5]) {
  const { t, res, frame } = run(4242, { db });
  const tau = t.autoTau(); const ref = t.reference(tau, 4);
  const out = new Uint8Array(W * H);
  let keep = smoothLevels(null, t.on, 1);
  const alpha = 1 - Math.exp(-0.14 / tau), power = tau > 0.5;
  let open = 0, errs = [], over = [];
  for (let m = 0; m < 300; m++) { keep = smoothLevels(keep, frame(db, 2), alpha, power); const g = gateLevels(keep.levels, ref, out); if (g.open) { open++; const p = findPeak({ width: W, height: H, hfov: 360, vfov: 180, cells: out }); errs.push(angleBetween(p.az, p.el, 20, 10)); over.push(dB(g.over)); } }
  let ghost = -1, openQ = 0;
  for (let m = 0; m < 400; m++) { keep = smoothLevels(keep, frame(null, 2), alpha, power); const g = gateLevels(keep.levels, ref, out); if (g.open) { if (m > 10 * tau / 0.14) openQ++; } else if (ghost < 0) ghost = m * 0.14; }
  console.log(`live after ${db} dB test: tau ${tau}; source on: open ${open}/300, peak err max ${Math.max(...errs, 0).toFixed(1)} deg, over ${Math.min(...over).toFixed(2)}..${Math.max(...over).toFixed(2)} dB; source off: clear after ${ghost.toFixed(1)} s, opened later ${openQ}/400; drift ${dB(medianRatio(keep.levels, ref.mean, { skip: t.sig })).toFixed(2)} dB`);
}

// A room with nothing in it, after a test that found nothing: does the live map stay empty?
// This is the case that matters for "no leak": a spot here would be a false one.
{
  const wall = new Uint8Array(W * H);
  for (let i = 0; i < wall.length; i++) { const az = -180 + (i % W) * 1.8, el = -90 + Math.floor(i / W) * 1.8; if (Math.abs(az) <= 55 && Math.abs(el) <= 40) wall[i] = 1; }
  for (const [label, maps, seconds, mask] of [['10 s listens, 360 room', 70, 10, null], ['10 s listens, one wall', 70, 10, wall], ['3 s listens, one wall', 21, 3, wall]]) {
    const N = 100;
    let tests = 0, drawn = 0, off = 0;
    for (let s = 1; s <= N; s++) {
      const r = rngf(9000 + 17 * s), w = () => [2 * r() - 1, 2 * r() - 1, 2 * r() - 1];
      const t = new OnOffTest(W * H, { seconds, blocks: 4 });
      for (let p = 0; p < 3; p++) for (let m = 0; m < maps; m++) t.add(p, wire(demoLevels(W, H, 20, 10, { sourceDb: null, wander: w() })), m / maps);
      t.finish({ k: 4, mask });
      const tau = t.autoTau({ k: 4 }), ref = t.reference(tau, 4), out = new Uint8Array(W * H), alpha = 1 - Math.exp(-0.14 / tau);
      let keep = smoothLevels(null, t.on, 1), opens = 0, offs = 0;
      for (let m = 0; m < 300; m++) {
        keep = smoothLevels(keep, wire(demoLevels(W, H, 20, 10, { sourceDb: null, wander: w() })), alpha, tau > 0.5);
        const g = gateLevels(keep.levels, ref, out, { mask });
        if (g.open) opens++;
        if (g.outside && g.outside.peak >= 0) offs++;
      }
      if (opens) tests++;
      drawn += opens; if (offs) off++;
    }
    console.log(`quiet room after a test with no source, ${label}: something drawn in ${tests} of ${N} tests, on ${drawn} of ${N * 300} maps${mask ? `; "off the wall" raised in ${off} of ${N} tests` : ''}`);
  }
}

// Loud noise that is not steady: the studio case. Loudspeakers 25 dB over the background, with
// the room's own share 10 dB under them in every direction. 'steady' noise, noise whose level
// 'wanders' 3 dB either way from map to map, and a 'loop' that moves from speaker to speaker
// every 3 seconds. The scatter is taken as a fraction of each listen's own level so that these
// do not raise the limit in the speakers' own directions (quest/README.md, traceability note).
{
  const SPK = [[30, 0], [-30, 0], [100, -10]];
  for (const kind of ['steady', 'wanders', 'loop']) {
    for (const seed of [1, 2]) {
      const r = rngf(seed), w = () => [2 * r() - 1, 2 * r() - 1, 2 * r() - 1];
      let n = 0;
      const frame = (on) => {
        let L;
        if (!on) L = demoLevels(W, H, 0, 0, { sourceDb: null, wander: w() });
        else if (kind === 'loop') { const sp = SPK[Math.floor(n / 21) % 3]; L = demoLevels(W, H, sp[0], sp[1], { sourceDb: 25, wander: w() }); }
        else L = demoLevels(W, H, 30, 0, { sourceDb: 25 + (kind === 'wanders' ? 6 * r() - 3 : 0), wander: w() });
        if (on) { const add = 1e-4 * Math.pow(10, 2.5) * 0.1; for (let i = 0; i < L.length; i++) L[i] += add * (1 + 0.2 * (r() - 0.5)); }
        n++;
        return wire(L);
      };
      const t = new OnOffTest(W * H, { seconds: 10, blocks: 4 });
      for (let p = 0; p < 3; p++) for (let m = 0; m < 70; m++) t.add(p, frame(p !== 1), m / 70);
      const res = t.finish({ k: 4 });
      const tau = t.autoTau({ k: 4 }), ref = t.reference(tau, 4), out = new Uint8Array(W * H), alpha = 1 - Math.exp(-0.14 / tau);
      let keep = smoothLevels(null, t.on, 1), open = 0, onSpk = 0;
      for (let m = 0; m < 210; m++) {
        keep = smoothLevels(keep, frame(true), alpha, tau > 0.5);
        if (!gateLevels(keep.levels, ref, out).open) continue;
        open++;
        const p = findPeak({ width: W, height: H, hfov: 360, vfov: 180, cells: out });
        if (SPK.some((sp) => angleBetween(p.az, p.el, sp[0], sp[1]) < 6)) onSpk++;
      }
      const at = (az, el) => Math.round((el + 90) / 1.8) * W + Math.round((az + 180) / 1.8);
      const lim = (i) => dB(ref.limit[i] / ref.mean[i]);
      const q = pk(res);
      console.log(`loud noise, ${kind}: found ${res.found}${q ? `, range ${res.rangeDb.toFixed(1)} dB at (${q.az.toFixed(0)}, ${q.el.toFixed(0)})` : ''}, averaging ${tau} s; live limit ${lim(at(30, 0)).toFixed(1)} dB over the background at speaker 1, ${lim(at(180, 0)).toFixed(1)} dB behind; live: drawn on ${open} of 210 maps, hotspot on a speaker on ${onSpk}`);
    }
  }
}

// --compare: four ways of setting the live map's limit, on the same 100 empty rooms and on weak
// sources. This is where "no direction steadier than three quarters of them" and k = 4 came from
// (quest/README.md, traceability note of 27 Dec 2026).
if (process.argv.includes('--compare')) {
  const N = 100;
  for (const [label, floorQ, kLive] of [['middle direction as the floor, k 4', 0.5, 4], ['three quarters as the floor, k 4 (as built)', 0.75, 4],
    ['middle direction as the floor, k 5', 0.5, 5], ['three quarters as the floor, k 5', 0.75, 5]]) {
    let quietTests = 0, quietMaps = 0;
    const sens = {};
    for (const db of [null, 1, 0.5]) {
      let shown = 0, mapsOpen = 0;
      const tests = db === null ? N : 30;
      for (let s = 1; s <= tests; s++) {
        const r = rngf(9000 + 17 * s + (db ? Math.round(db * 100) : 0)), w = () => [2 * r() - 1, 2 * r() - 1, 2 * r() - 1];
        const t = new OnOffTest(W * H, { seconds: 10, blocks: 4 });
        for (let p = 0; p < 3; p++) for (let m = 0; m < 70; m++) t.add(p, wire(demoLevels(W, H, 20, 10, { sourceDb: p === 1 ? null : db, wander: w() })), m / 70);
        t.finish({ k: 4, liveFloor: floorQ });
        const tau = t.autoTau({ k: kLive }), ref = t.reference(tau, kLive), out = new Uint8Array(W * H), alpha = 1 - Math.exp(-0.14 / tau);
        let keep = smoothLevels(null, t.on, 1), opens = 0;
        for (let m = 0; m < 300; m++) {
          keep = smoothLevels(keep, wire(demoLevels(W, H, 20, 10, { sourceDb: db, wander: w() })), alpha, tau > 0.5);
          if (gateLevels(keep.levels, ref, out).open) opens++;
        }
        if (db === null) { if (opens) quietTests++; quietMaps += opens; } else { if (opens >= 270) shown++; mapsOpen += opens; }
      }
      if (db !== null) sens[db] = `shown on ${(100 * mapsOpen / (30 * 300)).toFixed(0)} % of maps (on 9 maps in 10 or more in ${shown} of 30 tests)`;
    }
    console.log(`limit: ${label}. Empty room: something drawn in ${quietTests} of ${N} tests, ${quietMaps} of ${N * 300} maps. 1 dB source: ${sens[1]}. 0.5 dB source: ${sens[0.5]}`);
  }
}
