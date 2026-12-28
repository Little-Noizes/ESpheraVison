/*
 * ESpheraVision, Quest see-through viewer. Roadmap Phase 6a, Phase 2a for the background,
 * Phase 6b for the whole room, and section 16 for "one wall" and the noise on / off test.
 *   Step 1: registration test (fixed test spots on the wall).
 *   Step 2: live map (the plug-in's map drawn on the wall).
 *   Phase 2a: background limit. The page listens to the room for 10 seconds with the test
 *             sound off, then draws only sound that is above that background.
 *   Phase 6b: whole room. The map is drawn on every wall, the floor and the ceiling, taken
 *             from the headset's own scan of the room, and on a dome round the mic wherever
 *             no surface is known. Up to 0.3 it was drawn on the one wall taken by touch.
 *
 * What this page does
 *   1. Opens the Quest browser's see-through mode (WebXR "immersive-ar"). The page only
 *      draws on a transparent background. The headset supplies the view of the room.
 *   2. Registers the ZM-1 in the room from three touched points (see geometry.js).
 *   3. Registration test: draws four test spots on the wall at known map directions and
 *      lets the user touch taped marks to read the error in centimetres.
 *   4. Live map: colours each point of the wall by the map value in the direction from the
 *      mic to that point, marks the hotspot, and lets the user touch the loudspeaker to
 *      read how far the hotspot is from it. The map comes from the helper program on the
 *      computer (quest/helper), which gets it from the plug-in window. See stream.js.
 *   5. Background limit (live map only, after the three points): one pinch starts a 10 second
 *      listen. For every direction the page keeps the average level and the loudest level it
 *      heard. Afterwards a direction is drawn only if it is louder than the loudest background
 *      there plus 3 dB, and what is drawn is the level less the average background. Needs
 *      plug-in 0.3.0 or later, which sends the scale of its map (stream.js, Background).
 *   6. Whole room (live map only). The page asks the headset for its scan of the room (WebXR
 *      "plane-detection": on the Quest, the walls, floor and ceiling from Space Setup). Each
 *      becomes a surface (room.js) with the same map drawn on it. The hotspot is put where the
 *      loudest direction first meets a surface, and a thin beam runs from the mic to it, so a
 *      loudspeaker standing clear of the walls is seen to be on the line. With no scan, the map
 *      is on the wall taken by touch and on the floor, out to 3 m from the mic, and on a dome of
 *      that radius for every other direction. The three join up with no step (room.js,
 *      knownSurfaces). The mic only knows direction, not distance: the surfaces are what give
 *      the spot a place.
 *   7. The first question (live map only, from 0.5): 360 room, or one wall. "One wall" is for a
 *      wall, door or window with the test noise on the far side. The map is then drawn on the
 *      wall taken by touch and nowhere else, the hotspot is looked for only among the directions
 *      that land on it, and the colours run over what is on the wall, whatever is louder
 *      elsewhere. The panel says so when something stronger comes from off the wall.
 *   8. The noise test (live map only, from 0.5, after the three points): three listens of 10
 *      seconds, noise ON, noise OFF, noise ON again, each started by a pinch. For every direction
 *      the page then knows the level with the noise on and off, and how well the measurement
 *      repeats (stream.js, OnOffTest). The live map that follows draws what is above the
 *      noise-off level by more than that repeatability allows for, and is averaged over a time
 *      the page picks from the range it measured: a quarter of a second when the noise stands
 *      well clear of the background, up to 8 seconds when it is at or under it. The background
 *      step of 5 is still there, for noise that cannot be switched off: hold a pinch for
 *      2 seconds at the noise test.
 *
 * Controls
 *   The dot   = the measuring point: right index fingertip, or the front of the right
 *               controller (the origin of its pointing ray). "?probe=left" swaps hands.
 *               Blue while it moves, green once it has been held still (ready to confirm).
 *   Confirm   = one quick pinch with the OTHER hand, or a trigger.
 *               The point taken is where the dot was last held still before the press
 *               (geometry.js, stablePoint), so the press itself does not move it.
 *   Start again = hold the trigger or pinch for 2 s. In the live map: 2 s = the noise test
 *               again, 4 s = take the three points again. During the three points of the live
 *               map: 2 s = back to the first question. The panel says which while the press
 *               is held.
 *   The first question = a pinch with the LEFT hand for one wall, with the RIGHT hand for the
 *               360 room (the panel shows the two side by side).
 *   The second question (from 0.5.1, after the three points) = LEFT hand for no test: the live
 *               map at once, with no limit, always showing its loudest spot. RIGHT hand for the
 *               noise test. Up to 0.5.0 "no test" took two holds of 2 s, one at the noise test
 *               and one at the background step. On the headset, 28 Dec 2026, a held hand pinch
 *               was read as a quick one, which started the test instead. A choice this common
 *               must not hang on a timed hold.
 *   The panel = floats straight ahead, just above the middle of the view, and follows the
 *               head (geometry.js, panelTarget). It was to one side until 0.2.0, which put it
 *               out of view on the headset.
 *
 * URL options
 *   ?r=0.05     distance in metres from the top of the mic to its centre
 *   ?tol=0.04   registration test: pass radius in metres
 *   ?pass=5     live map: pass mark in degrees between the hotspot and the touched point
 *   ?floor=0.7  live map: map values below this (0..1) are not drawn on the wall
 *   ?alpha=0.8  live map: how solid the colours are, 0..1
 *   ?globe=0    live map: hide the small globe around the mic
 *   ?tip=0.00   moves the controller's blue dot forward along its ray, metres
 *   ?probe=left use the left hand or controller as the measuring point
 *   ?pup=16     panel: degrees above the middle of the view (negative = below)
 *   ?pdist=0.7  panel: metres from the head
 *   ?beep=0     no confirmation sound when a point is taken
 *   ?bg=10      background: seconds to listen
 *   ?gate=3     background: decibels a direction must be above its loudest background to be drawn
 *   ?smooth=0.25 background: seconds of averaging of the levels before they are compared
 *               (0 = none). It adds that much lag to the picture. After a noise test the page
 *               picks this time itself, unless it is given here.
 *   ?view=wall  live map: no first question, one wall. ?view=room: no first question, 360 room
 *   ?limit=bg   live map: after the three points go straight to the background step, as up to
 *               0.4, with no noise test offered
 *   ?limit=off  live map: no second question and no limit: the live map straight after the three
 *               points, always showing its loudest spot
 *   ?limit=test live map: no second question, straight to the noise test, as in 0.5.0
 *   ?onoff=10   noise test: seconds for each of the three listens
 *   ?k=4        noise test: how many times its own uncertainty a difference must be to count,
 *               and how far above the noise-off level, in the same terms, the live map draws
 *   ?wallw=5    one wall: width in metres of the part of the wall that is drawn on, centred on
 *               the point straight ahead of the mic. ?wallh=3: its height from the floor
 *   ?room=0     live map: do not use the headset's scan of the room
 *   ?dome=0     live map: no dome where no surface is known (with ?room=0 as well: the map is
 *               on the front wall only, as it was up to 0.3)
 *   ?domer=3    radius of the dome in metres. It is made bigger by itself if the mic is more
 *               than two thirds of this from the front wall or the floor.
 *   ?beam=0     live map: no beam from the mic to the hotspot
 *   ?simroom    with ?sim: the preview has a made-up scan of a room 4.4 m x 4 m x 2.6 m
 *   ?sim        preview with made-up points, no headset needed
 *   ?demo       live map with a made-up moving hotspot, no helper needed (?demo=20,10 fixes it
 *               at azimuth 20 deg left, elevation 10 deg up)
 *   ?demodb=20  with ?demo: how far the made-up source is above the made-up background, decibels
 *   ?test       start with the registration test even when the helper is there
 */
import * as THREE from './vendor/three/three.module.min.js';
import { register, testSpots, checkPoint, stablePoint, direction, wallCoords, projectToWall, azEl, panelTarget, angleSeen, panelStep } from './geometry.js';
import { surfaceFromPlane, usablePlane, wallSurface, knownSurfaces, domeCuts, boxRoom, surfaceCorners, firstHit, domeHit, roomSurfaces,
  describeSurfaces, scanChanged, coverage, flatBasis, whereWords, distanceToRay, mapMask } from './room.js';
import { parseMessage, findPeak, angleBetween, ClockSync, median, MAP_MODES, mapLevels, encodeLevels, smoothLevels, Background, gateLevels, demoLevels, LEVEL_MODES, LOG_MODES,
  cellDirection, OnOffTest, maskCells, medianRatio } from './stream.js';

const VERSION = '0.5.1';
const BUILD = '28 Dec 2026';

const query = new URLSearchParams(location.search);
const numParam = (k, d) => { const v = parseFloat(query.get(k)); return Number.isFinite(v) ? v : d; };
const MIC_RADIUS = numParam('r', 0.05);
const TOL = numParam('tol', 0.04);
const PASS_DEG = numParam('pass', 5);
const FLOOR = Math.min(0.98, Math.max(0, numParam('floor', 0.7)));
const ALPHA = Math.min(1, Math.max(0.05, numParam('alpha', 0.8)));
const GLOBE = query.get('globe') !== '0';
const TIP = numParam('tip', 0.0);
const PROBE = query.get('probe') === 'left' ? 'left' : 'right';
const SIM = query.has('sim');
const DEMO = query.has('demo');
const DEMO_FIXED = (() => {
  const m = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(query.get('demo') || '');
  return m ? { az: parseFloat(m[1]), el: parseFloat(m[2]) } : null;
})();
const HOLD_MS = 2000;
const PANEL_UP_DEG = Math.min(40, Math.max(-40, numParam('pup', 16)));
const PANEL_DIST = Math.min(2, Math.max(0.4, numParam('pdist', 0.7)));
const PANEL_FREE_DEG = 10;       // the panel stays put until it is this far from where it should be
const PANEL_W = 0.46, PANEL_H = 0.3055;   // metres; same shape as its 1024 x 680 drawing
const BEEP = query.get('beep') !== '0';
const BG_SECONDS = Math.min(60, Math.max(1, numParam('bg', query.has('sim') ? 2 : 10)));
const GATE_DB = Math.min(20, Math.max(0, numParam('gate', 3)));
const SMOOTH_S = Math.min(20, Math.max(0, numParam('smooth', 0.25)));
const SMOOTH_GIVEN = query.has('smooth');            // the averaging time was set in the address: the page does not pick it
const VIEW_PRESET = query.get('view') === 'wall' ? 'wall' : (query.get('view') === 'room' ? 'room' : null);
// How the live map's limit is set. null = the page asks after the three points (the second
// question). The desktop preview has no hands to answer with, so it takes the noise test.
const LIMIT_PRESET = ['bg', 'off', 'test'].includes(query.get('limit')) ? query.get('limit') : (SIM ? 'test' : null);
const LIMIT_STEP = LIMIT_PRESET === 'bg' ? 'bgReady' : 'rangeReady';   // the step in which a limit is set
const ONOFF_SECONDS = Math.min(60, Math.max(1, numParam('onoff', query.has('sim') ? 2 : 10)));
const ONOFF_BLOCKS = 4;          // each listen of the noise test is cut into this many pieces
const K_SIGMA = Math.min(10, Math.max(1, numParam('k', 4)));
const TAU_STEPS = [0.25, 0.5, 1, 2, 4, 8];           // averaging times the page picks from after a noise test, seconds
const POWER_TAU = 0.5;           // above this averaging time the average is of power, not of decibels (stream.js, smoothLevels)
const STALL_MS = 6000;           // nothing at all from the helper for this long: the connection is dead, start afresh
const LISTEN_LEAD_MS = 1000;     // listening starts this long after the pinch, so the pinch itself, and the tail
                                 // of a test sound that has only just been switched off, are not in it
const ROOM = query.get('room') !== '0';              // draw on the surfaces from the headset's scan of the room
const DOME = query.get('dome') !== '0';              // where no surface is known, draw on a dome round the mic
const DOME_R = Math.min(8, Math.max(1, numParam('domer', 3)));
const BEAM = query.get('beam') !== '0';              // a thin line from the mic to the hotspot
const ROOM_WAIT_MS = 3000;       // how long to wait for the headset's scan of the room before carrying on without it
const FULL_COVER = 0.995;        // this share of all directions meeting a surface counts as a closed room
const NEAR_SURFACE = 0.3;        // a touched point this close to the surface the hotspot is on is taken to be on it, metres
const ROOM_STEPS = ['roomCheck', 'roomAsk', 'roomWait'];
const TOUCH_STEPS = ['micTop', 'wallAhead', 'wallSecond'];
const RANGE_STEPS = ['rangeReady', 'rangeListen', 'rangeWait'];
const OTHER = PROBE === 'right' ? 'left' : 'right';
const WALL_HALF_WIDTH = Math.min(10, Math.max(0.5, numParam('wallw', 5) / 2)), WALL_TOP = Math.min(10, Math.max(1, numParam('wallh', 3)));

const DOT_MOVING = 0x00e5ff, DOT_READY = 0x35d07f;

const $ = (id) => document.getElementById(id);
const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const fmt = (x, n = 2) => (Number.isFinite(x) ? x.toFixed(n) : 'n/a');
const pageNow = () => performance.timeOrigin + performance.now();

/* ------------------------------------------------------------------ state */

let renderer, scene, camera;
let runMode = 'test';          // test | live : what the session shows after registration
let state = 'idle';            // idle | ask | roomCheck | roomAsk | roomWait | micTop | wallAhead | wallSecond | show
                               //      | rangeReady | rangeListen | rangeWait | bgReady | bgListen | live
let view = VIEW_PRESET || 'room';   // room | wall : what the live map is drawn on (the first question)
let pts = {};                  // touched points, plain [x, y, z]
let reg = null;                // result of geometry.register
let spots = [];                // result of geometry.testSpots
let checks = [];               // registration test: results of geometry.checkPoint
let liveChecks = [];           // live map: touched point against the hotspot
let message = '';              // one-line notice on the panel
let notice = null;             // { text, until }: the same, but it goes by itself after a while. Shown when there is no message
let probeKind = 'none';        // what the dot is attached to
let probeReady = false;        // the dot has been held still: a press now takes a good point
let moving = 0;                // presses refused in a row at this step because the hand was moving
let flash = null;              // { text, ok, until }: short notice across the top of the panel
let audio = null;              // for the confirmation sound
let press = null;              // { t0, i, snap }
let panelDirty = true;
let lastPanelDraw = 0;
let helperPresent = false;     // this page is being served by the helper program

const controllers = [], hands = [], inputInfo = [null, null];
const probeBuf = [];           // recent blue dot positions, { t, p: [x, y, z] }
const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpC = new THREE.Vector3();

let probeDot, markers, wallGroup, panel, panelCanvas, panelTex;
let panelPlaced = false, panelFollowing = false, panelHeading = null;
let lastFrameT = 0;
let frameMs = 14;              // time between frames, averaged (14 ms = 72 a second)
let lastStill = null;          // { t, p }: where and when the dot was last seen held still

/* the map stream */
const stream = {
  ws: null, wanted: false, connected: false, everConnected: false,
  frames: 0, map: null, lastArrive: 0, arrivals: [], delays: [],
  status: null, clock: new ClockSync(), pingTimer: 0, retryTimer: 0, demoTimer: 0, error: '',
  lastHeard: 0,        // when anything at all last came from the helper (a map, its state, an answer to a ping)
  lastKick: 0,         // when the connection was last dropped on purpose
  reconnects: 0,       // how many times that has happened
};
/* the background limit (roadmap Phase 2a) */
const bg = {
  data: null,          // stream.js Background: being filled while listening, in use once set
  set: false,          // a background is in use
  t0: 0,               // when the listen was started
  mode: 0,             // the map mode it was taken in
  info: null,          // what finish() reported: maps, average, spreadDb
  avg: null,           // stream.js smoothLevels state: the map's levels averaged over SMOOTH_S
  levels: null,        // = avg.levels, or null when the map has no levels
  raw: null,           // scratch: the newest map's levels
  lastT: 0,            // when the last map went into the average
  gated: null,         // what is drawn once a background is set, one byte per cell
  gate: null,          // stream.js gateLevels result for the newest map
  skipped: false,      // the person chose to carry on without a background
  why: '',             // why there is no background step: '' | 'no-levels'
};
/* the noise on / off test (roadmap section 16) */
const rng = {
  test: null,          // stream.js OnOffTest whose result is in use
  filling: null,       // the one being filled during the three listens. A result in use stays in use until this one is finished
  fillMode: 0,         // the map mode the test being filled was started in
  phase: 0,            // which listen: 0 = noise on, 1 = noise off, 2 = noise on again
  t0: 0,               // when the pinch for this listen was made
  waitT0: 0,           // when the page started waiting for the pinch for the next listen
  set: false,          // a result is in use
  result: null,        // what finish() reported
  mode: 0,             // the map mode it was taken in
  tau: 0.25,           // the averaging time of the live map, seconds
  auto: true,          // the page picked it (false: given in the address)
  ref: null,           // { mean, limit, n } for stream.js gateLevels
  where: null,         // the found spot as the test saw it: { az, el }
  outside: null,       // one wall: the strongest found spot off the wall in the test, { az, el, rangeDb }
  driftDb: null,       // how far the background as a whole has moved since the test, decibels. null = cannot tell
  driftT: 0,           // when that was last worked out
  fill: 0,             // seconds of sound in the live average since it was last started afresh
  count: 0,            // maps in it since then
};
/* the page's own made-up map (?demo) */
// at: { az, el } fixes the made-up source there. auto: the source follows the steps by itself (off for the
// background listen and for the OFF listen of the noise test), as a careful person would switch it.
// mode: the map mode the made-up maps say they are in (1 = PWD), for the tests.
const demo = { on: true, db: numParam('demodb', 20), fan: null, at: null, auto: true, mode: 1 };

/* what is drawn for the live map */
const live = {
  tex: null, texData: null, texW: 0, texH: 0, materials: [],
  globe: null, marker: null, beam: null,
  peak: null,          // hotspot on a surface: { az, el, value, p, n, where, front, x, h, range }
  peakAll: null,       // loudest direction anywhere: { az, el, value }
  mask: null,          // one wall: which map cells look at the wall (room.js mapMask), for the map size in maskFor
  maskFor: '',
  off: null,           // one wall: something stronger off the wall just now, { az, el, db } (db null when not known)
  history: [],         // recent hotspots, { t, d: [x, y, z] unit vector in the world }
};

/* the surfaces of the room (roadmap Phase 6b, room.js) */
const room = {
  feature: false,      // this session was given the headset's scan of the room (WebXR plane detection)
  canCapture: false,   // the headset can be asked, from here, to scan the room
  asked: false,        // it has been asked in this session (it can be asked once)
  t0: 0,               // when the wait for the scan started
  lastRead: -1e9,      // when the scan was last read
  seen: 0,             // planes of any kind in the scan, furniture included
  labels: '',          // what the headset called them, with counts: "wall 4, floor 1, table 2". For the results
  scanned: [],         // room.js surfaces from the scan: walls, floor, ceiling
  surfaces: [],        // what the map is drawn on: the scan, and the wall taken by touch unless the scan has it
  meshes: [],          // one mesh for each surface
  dome: null,          // the dome mesh, when some directions meet no surface
  reach: 0,            // radius of the dome, metres. The touched wall and the known floor count out to here
  mask: null, maskData: null,   // which directions meet a scanned surface: the dome is not drawn there
  share: 0,            // share of all directions from the mic that meet a surface, 0..1
  wallKept: true,      // the wall taken by touch is drawn on (the scan has no wall there)
  note: '',            // why there is no scan, for the results text
  fake: null,          // a made-up scan: the preview (?simroom) and the tests
};

/* ------------------------------------------------------------ page set-up */

function setStatus(text, isError = false) {
  const el = $('status');
  if (!el) return;
  el.textContent = text;
  el.className = isError ? 'err' : '';
}

function reportError(err) {
  const text = 'Error: ' + (err && err.message ? err.message : String(err));
  console.error(err);
  message = text;
  panelDirty = true;
  setStatus(text, true);
}
window.addEventListener('error', (e) => reportError(e.error || e.message));
window.addEventListener('unhandledrejection', (e) => reportError(e.reason));

function initRenderer() {
  if (renderer) return;
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(window.devicePixelRatio || 1);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setClearColor(0x000000, 0);            // transparent: required for see-through
  renderer.xr.enabled = true;
  renderer.domElement.id = 'view';
  document.body.appendChild(renderer.domElement);

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.01, 50);
  camera.position.set(0, 1.6, 0);

  // blue dot
  probeDot = new THREE.Group();
  probeDot.add(new THREE.Mesh(new THREE.SphereGeometry(0.004, 16, 12), new THREE.MeshBasicMaterial({ color: DOT_MOVING })));
  probeDot.add(new THREE.Mesh(new THREE.SphereGeometry(0.012, 16, 12),
    new THREE.MeshBasicMaterial({ color: DOT_MOVING, transparent: true, opacity: 0.3, depthWrite: false })));
  probeDot.visible = false;
  scene.add(probeDot);

  markers = new THREE.Group(); scene.add(markers);
  wallGroup = new THREE.Group(); scene.add(wallGroup);

  // instruction panel
  panelCanvas = document.createElement('canvas');
  panelCanvas.width = 1024; panelCanvas.height = 680;
  panelTex = new THREE.CanvasTexture(panelCanvas);
  panelTex.colorSpace = THREE.SRGBColorSpace;
  panel = new THREE.Mesh(new THREE.PlaneGeometry(PANEL_W, PANEL_H),
    new THREE.MeshBasicMaterial({ map: panelTex, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  panel.renderOrder = 10;
  scene.add(panel);

  // hands and controllers
  for (let i = 0; i < 2; i++) {
    const c = renderer.xr.getController(i);
    c.addEventListener('connected', (e) => {
      inputInfo[i] = { handedness: e.data ? e.data.handedness : 'none', isHand: !!(e.data && e.data.hand) };
      panelDirty = true;
    });
    c.addEventListener('disconnected', () => { inputInfo[i] = null; panelDirty = true; });
    c.addEventListener('selectstart', () => onSelectStart(i));
    c.addEventListener('selectend', () => onSelectEnd(i));
    scene.add(c);
    controllers.push(c);
    const h = renderer.xr.getHand(i);
    scene.add(h);
    hands.push(h);
  }

  window.addEventListener('resize', () => {
    if (renderer.xr.isPresenting) return;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
}

/* ------------------------------------------------------------- blue dot */

// Where is the measuring point now? Prefers the chosen hand, falls back to the other one.
function probePosition(out) {
  const order = [PROBE, PROBE === 'right' ? 'left' : 'right', 'none'];
  for (const side of order) {
    for (let i = 0; i < 2; i++) {
      const info = inputInfo[i];
      if (!info || info.handedness !== side) continue;
      if (info.isHand) {
        const j = hands[i].joints ? hands[i].joints['index-finger-tip'] : null;
        if (j && j.visible) { out.copy(j.position); return side + ' fingertip'; }
      } else if (controllers[i].visible) {
        out.copy(controllers[i].position);
        if (TIP !== 0) out.add(tmpC.set(0, 0, -TIP).applyQuaternion(controllers[i].quaternion));
        return side + ' controller';
      }
    }
  }
  return null;
}

// How long the dot must have stayed put to count as still: 150 ms, or three frames if the
// headset is drawing slowly. With too few frames inside the time, stillness could never be seen
// and every press would be refused as "moving".
// The frame time used is that of the dot's last few positions, not the running average: the
// average stays high for a while after a spell of heavy drawing (the live map on the whole room),
// and the first point taken after it was then refused (GitHub run 51960130223, 0.4.0).
function probeGap() {
  const n = probeBuf.length;
  if (n < 4) return frameMs;
  const gaps = [];
  for (let k = Math.max(1, n - 5); k < n; k++) gaps.push(probeBuf[k].t - probeBuf[k - 1].t);
  gaps.sort((a, b) => a - b);
  return gaps[gaps.length >> 1];
}
const stillWindow = () => Math.min(450, Math.max(150, 3 * probeGap()));

function trackProbe(now) {
  const kind = probePosition(tmpA);
  if (kind) {
    probeDot.position.copy(tmpA);
    probeDot.visible = true;
    probeBuf.push({ t: now, p: [tmpA.x, tmpA.y, tmpA.z] });
  } else {
    probeDot.visible = false;
  }
  while (probeBuf.length && now - probeBuf[0].t > 1300) probeBuf.shift();
  const k = kind || 'none';
  if (k !== probeKind) { probeKind = k; panelDirty = true; }
  // Green = held still just now, so a press takes a good point. Same rule as the press itself.
  // Once green it stays green until the dot has moved 6 mm from where it settled, so one slow
  // frame (which leaves too few positions to judge by) does not flick it back to blue.
  const sp = kind ? stablePoint(probeBuf, now, { skip: 0, maxAge: 400 + stillWindow(), window: stillWindow() }) : null;
  if (sp && sp.still && sp.age <= Math.max(60, 1.5 * probeGap())) lastStill = { t: now, p: sp.p };
  const ready = !!(kind && lastStill && now - lastStill.t <= 400
    && Math.hypot(tmpA.x - lastStill.p[0], tmpA.y - lastStill.p[1], tmpA.z - lastStill.p[2]) <= 0.006);
  if (!ready && lastStill && now - lastStill.t > 400) lastStill = null;
  if (ready !== probeReady) {
    probeReady = ready; panelDirty = true;
    for (const o of probeDot.children) o.material.color.setHex(ready ? DOT_READY : DOT_MOVING);
  }
}

// A short tone from the headset when a point is taken (higher) or refused (lower).
function beep(ok) {
  if (!BEEP || !audio) return;
  try {
    if (audio.state === 'suspended') audio.resume();
    const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
    o.frequency.value = ok ? 880 : 240;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (ok ? 0.09 : 0.2));
    o.connect(g); g.connect(audio.destination);
    o.start(t); o.stop(t + 0.25);
  } catch (e) { /* no sound is not a fault */ }
}

function showFlash(text, ok = true) {
  flash = { text, ok, until: performance.now() + 1600 };
  panelDirty = true;
}

/* ------------------------------------------------------ confirm and hold */

function onSelectStart(i) {
  if (press || state === 'idle') return;
  const now = performance.now();
  press = { t0: now, i, snap: stablePoint(probeBuf, now, { window: stillWindow() }) };
}

function onSelectEnd(i) {
  if (!press || press.i !== i) return;
  const held = performance.now() - press.t0;
  const snap = press.snap;
  press = null;
  notice = null;
  panelDirty = true;
  const act = holdAction(held);
  if (state === 'ask') { chooseView(i); return; }              // the hand that pinched is the answer
  if (state === 'limitAsk') { chooseLimit(i); return; }        // and here too
  if (act === 'noscan') { leaveRoomStep('skipped'); return; }
  if (state === 'roomAsk') { startRoomCapture(); return; }     // any quick pinch or trigger: no point is being taken
  if (ROOM_STEPS.includes(state)) return;
  if (act === 'question') { restart(); state = 'ask'; return; }
  if (act === 'restart') { restart(); return; }
  if (act === 'bgonly') { rng.filling = null; state = 'bgReady'; message = ''; syncMapShown(); return; }
  if (act === 'stoptest') { rng.filling = null; state = 'rangeReady'; message = 'Noise test stopped.'; syncMapShown(); return; }
  if (act === 'skip') { leaveBackgroundStep(); return; }
  if (act === 'stop') { bg.data = bg.set ? bg.data : null; state = 'bgReady'; message = 'Listening stopped.'; syncMapShown(); return; }
  if (act === 'again') { state = LIMIT_PRESET ? LIMIT_STEP : 'limitAsk'; message = ''; live.peak = null; live.history.length = 0; syncMapShown(); return; }
  if (state === 'rangeReady') { startRange(); return; }    // any quick pinch or trigger: no point is being taken
  if (state === 'rangeWait') { listenRange(); return; }
  if (state === 'rangeListen') return;
  if (state === 'bgReady') { startListen(); return; }
  if (state === 'bgListen') return;
  if (!snap) { message = `No hand or controller seen. Hold your ${PROBE} hand in view and try again.`; beep(false); return; }
  // In the three set-up steps a point taken on the move would put the whole map in the wrong
  // place, so it is refused. After two refusals in a row the next one is taken, with a warning,
  // so a hand the headset cannot track steadily does not block the set-up.
  if (!snap.still && TOUCH_STEPS.includes(state) && moving < 2) {
    moving++;
    message = `Not taken: the ${PROBE} ${pointerWord()} was moving. Keep it on the point until the dot turns green, then ${pressWord()}.`;
    showFlash('Not taken', false); beep(false);
    return;
  }
  confirm(snap.p, snap.still);
}

// What letting go of a held press does, by how long it has been held. null = an ordinary press.
function holdAction(held) {
  if (held < HOLD_MS) return null;
  if (state === 'ask' || state === 'limitAsk') return null;   // there, any press is an answer, however long it is held
  if (ROOM_STEPS.includes(state)) return 'noscan';
  const long = held >= 2 * HOLD_MS;
  if (runMode === 'live') {
    // during the three points: back to the first question (unless the address answered it)
    if (TOUCH_STEPS.includes(state)) return VIEW_PRESET ? 'restart' : 'question';
    if (reg) {
      if (state === 'rangeReady') return long ? 'restart' : 'bgonly';
      if (state === 'rangeListen' || state === 'rangeWait') return long ? 'restart' : 'stoptest';
      if (state === 'bgReady') return long ? 'restart' : 'skip';
      if (state === 'bgListen') return long ? 'restart' : 'stop';
      if (state === 'live') return (long || !levelsArriving() || LIMIT_PRESET === 'off') ? 'restart' : 'again';
    }
  }
  return 'restart';
}
const HOLD_WORDS = {
  restart: () => (runMode === 'live' ? 'take the three points again' : 'start again'),
  question: () => 'go back to the first question: one wall or 360 room',
  bgonly: () => 'background only, with no noise test',
  stoptest: () => 'stop the noise test',
  skip: () => (rng.set ? 'keep the test result you have' : bg.set ? 'keep the background you have' : 'carry on without a background'),
  stop: () => 'stop listening',
  again: () => (!LIMIT_PRESET ? 'choose again: no test, or the noise test' : LIMIT_STEP === 'bgReady' ? 'listen to the background again' : 'do the noise test again'),
  noscan: () => 'carry on without a scan of the room',
};

// The limit the live map is using: from the noise test, or from a background-only listen. null = none.
function activeRef() {
  if (rng.set) return { kind: 'onoff', data: rng.ref, mode: rng.mode };
  if (bg.set) return { kind: 'background', data: bg.data, mode: bg.mode };
  return null;
}

/* ------------------------------------- the first question: one wall or 360 room */

// Answered by which hand pinched: left = one wall, right = 360 room, the way the panel shows them.
function chooseView(i) {
  const hand = inputInfo[i] ? inputInfo[i].handedness : 'none';
  if (hand !== 'left' && hand !== 'right') {
    message = `Could not tell which hand that was. ${usingController() ? 'Pull the LEFT trigger' : 'Pinch with your LEFT hand'} for one wall, the RIGHT for the 360 room.`;
    beep(false); panelDirty = true; return;
  }
  setView(hand === 'left' ? 'wall' : 'room');
}

function setView(v) {
  view = v; message = '';
  showFlash(v === 'wall' ? 'One wall' : '360 room'); beep(true);
  enterSetUp();
}

// After the first question: the room scan (360 room only, and only if the headset gave it), then the three points.
function enterSetUp() {
  if (view === 'room' && room.feature) { state = 'roomCheck'; room.t0 = performance.now(); } else state = 'micTop';
  panelDirty = true;
}

/* ------------------------- the second question: no test, or the noise test (from 0.5.1) */

// The step that follows the three points, and a hold of 2 s in the live map.
function limitEntry() {
  if (LIMIT_PRESET === 'off') return 'live';
  return LIMIT_PRESET ? LIMIT_STEP : 'limitAsk';
}

// Forget any limit that is set (noise test or background), and leave the registration alone.
function clearLimit() {
  bg.data = null; bg.set = false; bg.info = null; bg.gate = null; bg.skipped = false; bg.why = '';
  rng.test = null; rng.filling = null; rng.set = false; rng.result = null; rng.ref = null; rng.where = null; rng.outside = null; rng.driftDb = null;
}

// No test: the live map at once, with no limit. It always shows its loudest spot.
function noLimit(announce = true) {
  clearLimit();
  bg.skipped = true;
  state = 'live'; message = '';
  live.peak = null; live.history.length = 0;
  if (announce) { showFlash('No test: live map'); beep(true); }
  if (stream.map) onMap(stream.map, false);
  syncMapShown();
}

// Answered by which hand pinched, as the first question is: left = no test, right = the noise test.
function chooseLimit(i) {
  const hand = inputInfo[i] ? inputInfo[i].handedness : 'none';
  if (hand !== 'left' && hand !== 'right') {
    message = `Could not tell which hand that was. ${usingController() ? 'Pull the LEFT trigger' : 'Pinch with your LEFT hand'} for no test, the RIGHT for the noise test.`;
    beep(false); panelDirty = true; return;
  }
  if (hand === 'left') { noLimit(); return; }
  state = LIMIT_STEP; message = '';
  showFlash('Noise test'); beep(true);
  syncMapShown();
}

const usingController = () => probeKind.includes('controller');
const pointerWord = () => (usingController() ? 'controller' : 'finger');
const pressWord = () => (usingController() ? 'pull the other trigger' : 'pinch with the other hand');

function confirm(p, still = true) {
  const before = state;
  message = '';
  if (state === 'micTop') {
    pts.micTop = p; addMarker(p, 'mic top'); state = 'wallAhead';
  } else if (state === 'wallAhead') {
    pts.wallAhead = p; addMarker(p, 'ahead'); state = 'wallSecond';
  } else if (state === 'wallSecond') {
    pts.wallSecond = p;
    const r = register({ micTop: pts.micTop, wallAhead: pts.wallAhead, wallSecond: pts.wallSecond, micRadius: MIC_RADIUS });
    if (!r.ok) {
      message = r.reason;
      if (r.step === 'wallAhead') { state = 'wallAhead'; trimMarkers(1); } else { state = 'wallSecond'; }
    } else {
      reg = r; spots = testSpots(reg); checks = []; liveChecks = [];
      addMarker(p, 'wall');
      if (runMode === 'live') {
        buildLive();
        // next: the noise test (or the background step), unless the plug-in sends no levels to do it with
        if (stream.map && !stream.map.scale) { state = 'live'; bg.why = 'no-levels'; }
        else if (LIMIT_PRESET === 'off') { noLimit(false); }
        else state = limitEntry();
        if (stream.map) onMap(stream.map, false);
        syncMapShown();
      } else {
        buildWall();
        state = 'show';
      }
      saveResults();
    }
  } else if (state === 'show') {
    const c = checkPoint(reg, spots, p);
    c.pass = c.d <= TOL;
    c.probe = probeKind;
    checks.push(c);
    addCheckMarker(c.point, `${checks.length}: ${fmt(c.d * 100, 1)} cm`, c.pass);
    saveResults();
  } else if (state === 'live') {
    const c = liveCheck(p);
    if (!c) { message = 'No hotspot just now. Try again when the map shows one.'; }
    else {
      c.probe = probeKind;
      liveChecks.push(c);
      addCheckMarker(c.point, `${liveChecks.length}: ${fmt(c.d * 100, 0)} cm, ${fmt(c.deg, 1)} deg`, c.pass, c.n);
      saveResults();
    }
  }
  // say what happened: across the top of the panel, and with a tone (never during the live map,
  // where the room should stay quiet)
  if (TOUCH_STEPS.includes(before)) {
    const taken = !message;
    if (taken) moving = 0;
    showFlash(taken ? `Point ${TOUCH_STEPS.indexOf(before) + 1} taken` : 'Not taken', taken);
    beep(taken);
  } else if (before === 'show') {
    beep(true);
  }
  if (!still && !message && state !== 'idle') message = `The ${pointerWord()} was moving at the press, so this point may be off. Hold a pinch for 2 seconds to start again.`;
  panelDirty = true;
}

function restart() {
  pts = {}; reg = null; spots = []; checks = []; liveChecks = []; message = '';
  live.peak = null; live.history.length = 0;
  clearGroup(markers); clearGroup(wallGroup);
  live.globe = null; live.marker = null; live.beam = null; live.materials.length = 0;
  room.meshes.length = 0; room.dome = null; room.surfaces = []; room.share = 0; room.wallKept = true;   // the scan itself is kept
  moving = 0; flash = null;
  bg.data = null; bg.set = false; bg.info = null; bg.gate = null; bg.skipped = false; bg.why = '';
  rng.test = null; rng.filling = null; rng.set = false; rng.result = null; rng.ref = null; rng.where = null; rng.outside = null; rng.driftDb = null;
  live.mask = null; live.maskFor = ''; live.off = null;
  state = 'micTop';
  panelDirty = true;
}

/* --------------------------------------------------------------- drawing */

function clearGroup(g) {
  while (g.children.length) {
    const o = g.children.pop();
    o.traverse((n) => {
      if (n.geometry) n.geometry.dispose();
      if (n.material) {
        if (n.material.map && n.material.map !== live.tex) n.material.map.dispose();
        n.material.dispose();
      }
    });
  }
}
function trimMarkers(keep) { while (markers.children.length > keep) markers.remove(markers.children[markers.children.length - 1]); }

function textPlane(text, { w = 0.24, h = 0.06, px = 64, color = '#ffffff', bg = 'rgba(0,0,0,0.55)' } = {}) {
  const c = document.createElement('canvas');
  c.height = 128; c.width = Math.round(128 * w / h);
  const g = c.getContext('2d');
  if (bg) { g.fillStyle = bg; roundRect(g, 0, 0, c.width, c.height, 24); g.fill(); }
  g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `600 ${px}px system-ui, Arial, sans-serif`;
  g.fillText(text, c.width / 2, c.height / 2 + 4, c.width - 24);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  m.renderOrder = 5;
  return m;
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y); g.closePath();
}

function addMarker(p, label) {
  const g = new THREE.Group();
  g.position.copy(V(p));
  g.add(new THREE.Mesh(new THREE.SphereGeometry(0.008, 16, 12), new THREE.MeshBasicMaterial({ color: 0x35d07f })));
  const t = textPlane(label, { w: 0.12, h: 0.035, px: 56 });
  t.position.set(0, 0.035, 0);
  t.userData.billboard = true;
  g.add(t);
  markers.add(g);
}

function heatTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  gr.addColorStop(0.0, 'rgba(255,30,0,0.85)');
  gr.addColorStop(0.35, 'rgba(255,150,0,0.6)');
  gr.addColorStop(0.7, 'rgba(255,240,0,0.28)');
  gr.addColorStop(1.0, 'rgba(255,240,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Orientation of anything drawn flat on the wall: x = viewer's right, y = up, z = out of the wall.
function wallQuaternion() {
  const m = new THREE.Matrix4().makeBasis(V(reg.wall.right), V(reg.up), V(reg.wall.n));
  return new THREE.Quaternion().setFromRotationMatrix(m);
}

// The same for any surface: n is its normal, pointing out of it at the viewer.
function surfaceQuaternion(n) {
  const b = flatBasis(n, reg.f);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(b.x), V(b.y), V(b.z)));
}

const white = () => new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide });

// faint 0.5 m grid on the wall, floor to 2.5 m, 2.5 m either side of the straight-ahead point
function addWallGrid() {
  const n = V(reg.wall.n), right = V(reg.wall.right);
  const base = V(reg.wall.p); base.y = 0; base.addScaledVector(n, 0.001);
  const v = [];
  for (let x = -2.5; x <= 2.5001; x += 0.5) {
    const a = base.clone().addScaledVector(right, x), b = a.clone(); b.y = 2.5;
    v.push(a.x, a.y, a.z, b.x, b.y, b.z);
  }
  for (let y = 0; y <= 2.5001; y += 0.5) {
    const a = base.clone().addScaledVector(right, -2.5), b = base.clone().addScaledVector(right, 2.5);
    a.y = b.y = y;
    v.push(a.x, a.y, a.z, b.x, b.y, b.z);
  }
  const gg = new THREE.BufferGeometry();
  gg.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  wallGroup.add(new THREE.LineSegments(gg, new THREE.LineBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.35 })));
}

// the mic as registered: 5 cm wire ball, and a thin line to the straight-ahead point on the wall
function addMicBall() {
  const ball = new THREE.Mesh(new THREE.SphereGeometry(MIC_RADIUS, 16, 10),
    new THREE.MeshBasicMaterial({ color: 0x35d07f, wireframe: true, transparent: true, opacity: 0.6 }));
  ball.position.copy(V(reg.mic)); wallGroup.add(ball);
  if (spots.length) {
    const lg = new THREE.BufferGeometry().setFromPoints([V(reg.mic), V(spots[0].p)]);
    wallGroup.add(new THREE.Line(lg, new THREE.LineBasicMaterial({ color: 0x35d07f, transparent: true, opacity: 0.5 })));
  }
}

function buildWall() {
  clearGroup(wallGroup);
  const quat = wallQuaternion();
  const n = V(reg.wall.n);
  addWallGrid();

  // test spots
  const heat = heatTexture();
  for (const s of spots) {
    const g = new THREE.Group();
    g.position.copy(V(s.p)).addScaledVector(n, 0.003);
    g.quaternion.copy(quat);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.16, 48),
      new THREE.MeshBasicMaterial({ map: heat, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    disc.renderOrder = 1; g.add(disc);
    const ring = new THREE.Mesh(new THREE.RingGeometry(TOL - 0.002, TOL + 0.002, 64), white());
    ring.position.z = 0.001; ring.renderOrder = 2; g.add(ring);
    const hbar = new THREE.Mesh(new THREE.PlaneGeometry(0.30, 0.003), white()); hbar.position.z = 0.001; hbar.renderOrder = 2; g.add(hbar);
    const vbar = new THREE.Mesh(new THREE.PlaneGeometry(0.003, 0.30), white()); vbar.position.z = 0.001; vbar.renderOrder = 2; g.add(vbar);
    const label = textPlane(s.name, { w: 0.22, h: 0.05, px: 60 });
    label.position.set(0, 0.2, 0.001); g.add(label);
    wallGroup.add(g);
  }
  addMicBall();
}

function addCheckMarker(point, label, pass, n = reg.wall.n) {
  const g = new THREE.Group();
  g.position.copy(V(point)).addScaledVector(V(n), 0.006);
  g.quaternion.copy(surfaceQuaternion(n));
  const col = pass ? 0x35d07f : 0xff4d6d;
  const dot = new THREE.Mesh(new THREE.CircleGeometry(0.008, 24),
    new THREE.MeshBasicMaterial({ color: col, depthWrite: false, side: THREE.DoubleSide }));
  dot.renderOrder = 3; g.add(dot);
  const t = textPlane(label, { w: 0.19, h: 0.04, px: 56, color: pass ? '#7dffb5' : '#ff9db0' });
  t.position.set(0, -0.045, 0.001); g.add(t);
  wallGroup.add(g);
}

/* -------------------------------------------------------------- live map */

// The map is drawn by asking, for every point of the surface: which direction is this point in,
// seen from the mic? The colour is the map value in that direction. So the hotspot stays on the
// wall wherever the viewer stands.
const MAP_VERTEX = `
  varying vec3 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;
const MAP_FRAGMENT = `
  uniform sampler2D uMap;
  uniform vec3 uMic, uF, uL, uU;      // mic position, and its front, left and up directions
  uniform vec2 uFov;                  // the map's field of view, radians
  uniform vec2 uHalfCell;             // half a map cell, in texture units
  uniform float uFloor, uOpacity, uFull, uHas;
  uniform sampler2D uMask;            // the dome only: which directions meet a scanned surface (whole sphere, 1 degree cells)
  uniform float uDome;                // 1 = use uMask
  uniform float uReach;               // above 0: this surface is drawn only within this distance of the mic
  uniform vec4 uCut0, uCut1;          // the dome only: planes it stops at (xyz = normal on the mic's side, w = offset). Zero = none
  varying vec3 vWorld;
  vec3 ramp(float s) {                // low to high: blue, green, yellow, red
    vec3 c0 = vec3(0.0, 0.70, 1.0), c1 = vec3(0.10, 0.95, 0.30), c2 = vec3(1.0, 0.92, 0.0), c3 = vec3(1.0, 0.10, 0.0);
    if (s < 0.35) return mix(c0, c1, s / 0.35);
    if (s < 0.70) return mix(c1, c2, (s - 0.35) / 0.35);
    return mix(c2, c3, (s - 0.70) / 0.30);
  }
  void main() {
    if (uHas < 0.5) discard;
    vec3 v = vWorld - uMic;
    if (uReach > 0.0 && length(v) > uReach) discard;
    if (dot(uCut0.xyz, vWorld) + uCut0.w < 0.0 || dot(uCut1.xyz, vWorld) + uCut1.w < 0.0) discard;
    float fwd = dot(v, uF), lft = dot(v, uL), up = dot(v, uU);
    float az = atan(lft, fwd);
    float el = atan(up, length(vec2(fwd, lft)));
    // the dome fills in only where no surface is known: elsewhere the surface itself is drawn on
    if (uDome > 0.5 && texture2D(uMask, vec2((az + 3.14159265) / 6.2831853, (el + 1.57079633) / 3.14159265)).r > 0.5) discard;
    vec2 uv = vec2((az + 0.5 * uFov.x) / uFov.x, (el + 0.5 * uFov.y) / uFov.y);
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) discard;
    float val = texture2D(uMap, uv + uHalfCell).r;
    float s = uFull > 0.5 ? val : clamp((val - uFloor) / max(1.0 - uFloor, 0.001), 0.0, 1.0);
    // on the globe the quiet directions are nearly clear, so the globe does not hide the room
    float a = uFull > 0.5 ? uOpacity * (0.07 + 0.93 * val * val) : uOpacity * smoothstep(0.0, 0.25, s);
    if (a < 0.004) discard;
    gl_FragColor = vec4(ramp(s), a);
  }`;

function ensureMapTexture(w, h) {
  if (live.tex && live.texW === w && live.texH === h) return;
  if (live.tex) live.tex.dispose();
  live.texData = new Uint8Array(w * h * 4);
  live.tex = new THREE.DataTexture(live.texData, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  live.tex.wrapS = THREE.RepeatWrapping;          // azimuth wraps round at the back
  live.tex.wrapT = THREE.ClampToEdgeWrapping;
  live.tex.magFilter = live.tex.minFilter = THREE.LinearFilter;
  live.tex.generateMipmaps = false;
  live.texW = w; live.texH = h;
  for (const m of live.materials) { m.uniforms.uMap.value = live.tex; m.uniforms.uHalfCell.value.set(0.5 / w, 0.5 / h); }
}

// opts: reach (metres), mask (the dome: keep off the scanned surfaces), cuts (the dome: planes it stops at)
function mapMaterial(full, opacity, opts = {}) {
  if (!live.tex) ensureMapTexture(200, 100);
  const fov = stream.map ? [stream.map.hfov * Math.PI / 180, stream.map.vfov * Math.PI / 180] : [2 * Math.PI, Math.PI];
  const m = new THREE.ShaderMaterial({
    vertexShader: MAP_VERTEX, fragmentShader: MAP_FRAGMENT,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: {
      uMap: { value: live.tex },
      uMic: { value: V(reg.mic) }, uF: { value: V(reg.f) }, uL: { value: V(reg.left) }, uU: { value: V(reg.up) },
      uFov: { value: new THREE.Vector2(fov[0], fov[1]) },
      uHalfCell: { value: new THREE.Vector2(0.5 / live.texW, 0.5 / live.texH) },
      uFloor: { value: FLOOR }, uOpacity: { value: opacity }, uFull: { value: full ? 1 : 0 }, uHas: { value: 0 },
      uMask: { value: opts.mask ? room.mask : null }, uDome: { value: opts.mask ? 1 : 0 },
      uReach: { value: opts.reach || 0 },
      uCut0: { value: new THREE.Vector4(...((opts.cuts && opts.cuts[0]) || [0, 0, 0, 0])) },
      uCut1: { value: new THREE.Vector4(...((opts.cuts && opts.cuts[1]) || [0, 0, 0, 0])) },
    },
  });
  live.materials.push(m);
  return m;
}

function buildLive() {
  clearGroup(wallGroup);
  live.materials.length = 0;
  room.meshes.length = 0; room.dome = null;       // they were in the group just cleared
  const quat = wallQuaternion();
  addWallGrid();

  // the surfaces the map is drawn on are made in buildRoom, at the end

  // a small globe round the mic showing the whole map, so a hotspot that is not on this wall can be seen
  if (GLOBE) {
    live.globe = new THREE.Mesh(new THREE.SphereGeometry(0.09, 48, 24), mapMaterial(true, 0.75));
    live.globe.position.copy(V(reg.mic)); live.globe.renderOrder = 1;
    wallGroup.add(live.globe);
  }

  // hotspot marker: cross and a ring at the pass mark
  live.marker = new THREE.Group();
  live.marker.quaternion.copy(quat);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.965, 1.035, 96), white()); ring.renderOrder = 2;
  ring.userData.ring = true; live.marker.add(ring);
  const hbar = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.004), white()); hbar.renderOrder = 2; live.marker.add(hbar);
  const vbar = new THREE.Mesh(new THREE.PlaneGeometry(0.004, 0.16), white()); vbar.renderOrder = 2; live.marker.add(vbar);
  live.marker.visible = false;
  wallGroup.add(live.marker);

  // the beam: a thin line from the mic to the hotspot. The mic knows the direction of a sound, not
  // how far away it is. A loudspeaker standing clear of the walls is somewhere on this line.
  if (BEAM) {
    live.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.0025, 0.0025, 1, 8, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false }));
    live.beam.renderOrder = 2; live.beam.visible = false;
    wallGroup.add(live.beam);
  }
  addMicBall();
  buildRoom();
}

/* ------------------------------------------------------- the whole room */

function dropMapMesh(mesh) {
  wallGroup.remove(mesh);
  mesh.geometry.dispose();
  const i = live.materials.indexOf(mesh.material);
  if (i >= 0) live.materials.splice(i, 1);
  mesh.material.dispose();
}

// One surface as a mesh with the map drawn on it, a few millimetres proud on the mic's side.
function surfaceMesh(s) {
  const lift = dot3(s.n, [reg.mic[0] - s.o[0], reg.mic[1] - s.o[1], reg.mic[2] - s.o[2]]) >= 0 ? 0.003 : -0.003;
  const pos = [];
  for (const c of surfaceCorners(s)) pos.push(c[0] + s.n[0] * lift, c[1] + s.n[1] * lift, c[2] + s.n[2] * lift);
  const tris = THREE.ShapeUtils.triangulateShape(s.poly.map(([a, b]) => new THREE.Vector2(a, b)), []);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(tris.flat());
  const mesh = new THREE.Mesh(g, mapMaterial(false, ALPHA, { reach: s.reach || 0 }));
  mesh.renderOrder = 1;
  return mesh;
}

// Work out what the map is drawn on, and make it. Called after the three points, and again
// whenever the headset's scan of the room changes.
function buildRoom() {
  if (!reg || !live.marker) return;
  for (const m of room.meshes) dropMapMesh(m);
  room.meshes.length = 0;
  if (room.dome) { dropMapMesh(room.dome); room.dome = null; }

  // What is known without a scan. With the dome: the touched wall and the floor, each out to the
  // dome's radius, so that the three join up. Without: the touched wall, 5 m by 3 m, as up to 0.3.
  // One wall (the first question): the touched wall and nothing else, with no scan and no dome.
  const one = view === 'wall';
  const dome = DOME && !one;
  room.reach = dome ? Math.max(DOME_R, 1.5 * Math.max(reg.dist, reg.mic[1])) : 0;
  const known = dome ? knownSurfaces(reg, room.reach) : [wallSurface(reg, WALL_HALF_WIDTH, WALL_TOP)];
  const scanned = ROOM && !one ? room.scanned : [];
  live.mask = null; live.maskFor = '';            // which map cells look at the wall: worked out again when next needed
  room.surfaces = roomSurfaces(scanned, known, reg.mic);
  room.wallKept = room.surfaces.some((s) => s.registered);
  for (const s of room.surfaces) { const m = surfaceMesh(s); room.meshes.push(m); wallGroup.add(m); }

  // Which directions from the mic meet a surface? A quick count is enough to tell a closed room.
  const toWorld = (az, el) => direction(reg, az, el);
  room.share = coverage(reg.mic, toWorld, room.surfaces, { step: 4 }).share;
  if (dome && room.share < FULL_COVER) {
    // The dome stops at the touched wall and the known floor (exact: planes), and keeps off the
    // scanned surfaces (a list of which directions meet one, to 1 degree).
    const scannedIn = room.surfaces.filter((s) => !s.reach);
    if (scannedIn.length) {
      const c = coverage(reg.mic, toWorld, scannedIn);
      if (!room.maskData) {
        room.maskData = new Uint8Array(360 * 180 * 4);
        room.mask = new THREE.DataTexture(room.maskData, 360, 180, THREE.RGBAFormat, THREE.UnsignedByteType);
        room.mask.wrapS = THREE.RepeatWrapping; room.mask.wrapT = THREE.ClampToEdgeWrapping;
        room.mask.magFilter = room.mask.minFilter = THREE.LinearFilter; room.mask.generateMipmaps = false;
      }
      for (let i = 0, j = 0; i < c.mask.length; i++, j += 4) { room.maskData[j] = room.maskData[j + 1] = room.maskData[j + 2] = c.mask[i]; room.maskData[j + 3] = 255; }
      room.mask.needsUpdate = true;
    }
    room.dome = new THREE.Mesh(new THREE.SphereGeometry(room.reach, 64, 32),
      mapMaterial(false, ALPHA, { mask: scannedIn.length > 0, cuts: domeCuts(reg.mic, room.surfaces) }));
    room.dome.position.copy(V(reg.mic)); room.dome.renderOrder = 1;
    wallGroup.add(room.dome);
  }
  live.peak = null; live.history.length = 0;
  syncMapShown();
}

// Where the map direction `dir` (unit, in the world) is drawn: the first surface it meets, or the dome.
function roomHit(dir) {
  return firstHit(reg.mic, dir, room.surfaces) || (room.dome ? domeHit(reg.mic, dir, room.reach) : null);
}

// Read the headset's scan of the room. Every half second is enough: a room does not move.
function readRoom(xrFrame, now) {
  if (!room.feature && !room.fake) return;
  if (now - room.lastRead < (ROOM_STEPS.includes(state) ? 100 : 500)) return;
  room.lastRead = now;
  const list = [];
  const names = {};
  let seen = 0;
  if (room.fake) {
    for (const s of room.fake) { seen++; names[s.label] = (names[s.label] || 0) + 1; list.push(s); }
  } else {
    const planes = xrFrame ? xrFrame.detectedPlanes : null;
    if (!planes) { if (xrFrame) { room.feature = false; room.note = 'this browser gives no room scan'; } return; }
    const ref = renderer.xr.getReferenceSpace();
    for (const plane of planes) {
      seen++;
      const name = String(plane.semanticLabel || 'no label');
      names[name] = (names[name] || 0) + 1;
      const pose = ref ? xrFrame.getPose(plane.planeSpace, ref) : null;
      if (!pose) continue;
      const s = surfaceFromPlane(pose.transform.matrix, plane.polygon, plane.semanticLabel);
      const label = usablePlane(s, reg ? reg.mic[1] : 1.5);
      if (!label) continue;
      s.label = label;
      list.push(s);
    }
  }
  room.seen = seen;
  room.labels = Object.keys(names).sort().map((k) => `${k} ${names[k]}`).join(', ');
  if (!scanChanged(room.scanned, list)) return;
  room.scanned = list;
  if (reg && runMode === 'live' && live.marker && view === 'room') {
    buildRoom();
    if (stream.map) onMap(stream.map, false);
    saveResults();
  }
  panelDirty = true;
}

// The room steps, before the three points. Only when the headset gave this session its room scan.
function leaveRoomStep(why) {
  if (!ROOM_STEPS.includes(state)) return;
  state = 'micTop';
  if (why === 'found') { room.note = ''; showFlash(`Room scan: ${describeSurfaces(room.scanned)}`); }
  else {
    if (why === 'skipped') room.note = 'step skipped';
    else if (why === 'none') room.note = room.seen ? 'the scan has no walls, floor or ceiling' : 'the headset has no scan of this room';
    showFlash(DOME ? 'No room scan: front wall, floor, dome' : 'No room scan: front wall only', false);
  }
  panelDirty = true;
}

function startRoomCapture() {
  const session = renderer.xr.getSession();
  room.asked = true;
  state = 'roomWait'; message = '';
  const failed = (err) => {
    if (state !== 'roomWait') return;
    leaveRoomStep('none');
    message = `The headset did not start a room scan${err && err.message ? ` (${err.message})` : ''}. Carrying on without one.`;
  };
  try {
    const p = session.initiateRoomCapture();
    if (p && p.catch) p.catch(failed);
  } catch (err) { failed(err); }
  panelDirty = true;
}

function roomStep(now) {
  if (!ROOM_STEPS.includes(state)) return;
  if (room.scanned.length) { leaveRoomStep('found'); return; }
  if (!room.feature && !room.fake) { leaveRoomStep('off'); return; }       // the browser turned out to give no scan
  if (state === 'roomCheck' && now - room.t0 > ROOM_WAIT_MS) {
    if (room.canCapture && !room.asked) { state = 'roomAsk'; panelDirty = true; } else leaveRoomStep('none');
  }
}

// What the map is drawn on, in a few words. For the panel and the results.
function roomLine() {
  if (view === 'wall') return { scan: false, wall: true, text: `one wall, ${fmt(2 * WALL_HALF_WIDTH, 1)} m wide and ${fmt(WALL_TOP, 1)} m high` };
  const n = ROOM ? room.scanned.length : 0;
  if (n) {
    const extra = [];
    if (room.wallKept) extra.push('the touched wall');
    if (room.surfaces.some((s) => s.known)) extra.push('the floor');
    if (room.dome) extra.push('a dome');
    return { scan: true, text: `${describeSurfaces(room.scanned)} (headset scan)${extra.length ? ' + ' + extra.join(' + ') : ''}` };
  }
  return { scan: false, text: room.dome ? 'front wall, floor and dome (no room scan)' : 'front wall only' };
}

// One wall: which cells of the plug-in's map look at the wall. null for the 360 room.
function wallMask(map) {
  if (view !== 'wall' || runMode !== 'live' || !reg || !map || !room.surfaces.length) return null;
  const key = `${map.width}x${map.height}:${map.hfov}:${map.vfov}`;
  if (!live.mask || live.maskFor !== key) {
    live.mask = mapMask(reg.mic, (az, el) => direction(reg, az, el), room.surfaces, map).mask;
    live.maskFor = key;
  }
  return live.mask;
}

// The map is on the wall only in the live state: not during the background step.
function syncMapShown() {
  showMap(state === 'live' && !!stream.map);
  panelDirty = true;
}

// Switch the map on or off on everything it is drawn on. Off also when there is nothing to draw
// (every direction at or below the background): the surfaces now cover the whole view, and a
// surface that is not drawn costs the headset nothing.
function showMap(on) {
  const any = on && !(bg.gate && !bg.gate.open);
  for (const m of live.materials) m.uniforms.uHas.value = on ? 1 : 0;
  for (const mesh of room.meshes) mesh.visible = any;
  if (room.dome) room.dome.visible = any;
  if (live.globe) live.globe.visible = any;
}

const levelsArriving = () => !!(stream.map && stream.map.scale && !LOG_MODES.has(stream.map.mode));

// The background step: one press starts the listen.
function startListen() {
  const m = stream.map;
  if (!m || performance.now() - stream.lastArrive > 1500) {
    const l = streamLine();
    message = l.ok ? 'No map is arriving yet, so there is nothing to listen to. Try again in a moment.' : `Cannot listen yet. ${l.text}`;
    beep(false); panelDirty = true; return;
  }
  if (!m.scale) { bg.why = 'no-levels'; state = 'live'; syncMapShown(); return; }
  if (LOG_MODES.has(m.mode)) {
    message = 'The background step does not work in the Log map modes. In the plug-in window set Map mode to PWD, then try again.';
    beep(false); panelDirty = true; return;
  }
  bg.data = new Background(m.cells.length);
  bg.set = false; bg.info = null; bg.gate = null; bg.mode = m.mode; bg.skipped = false;
  bg.levels = null;                // the running average starts afresh: nothing from before the pinch is carried in
  bg.t0 = performance.now();
  state = 'bgListen'; message = '';
  syncMapShown();
}

function finishListen() {
  const r = bg.data.finish({ gateDb: GATE_DB, minMaps: Math.max(8, Math.round(BG_SECONDS * 2)) });
  if (!r.ok) {
    bg.data = null; state = 'bgReady';
    message = `Background not set: ${r.reason}. Check that the map is arriving, then try again.`;
    beep(false); syncMapShown(); return;
  }
  bg.set = true; bg.info = r;
  rng.set = false;                                  // a background-only limit takes the place of a noise test's
  state = 'live'; message = '';
  live.peak = null; live.history.length = 0;
  showFlash('Background set'); beep(true);          // after the listen, so the tone is not in it
  if (stream.map) onMap(stream.map, false);
  syncMapShown();
  saveResults();
}

// Hold for 2 s in the background step: carry on without doing it (again).
function leaveBackgroundStep() {
  if (!activeRef()) { bg.skipped = true; bg.data = null; }
  state = 'live'; message = '';
  live.peak = null; live.history.length = 0;
  if (stream.map) onMap(stream.map, false);
  syncMapShown();
}

/* ------------------------------------------- the noise test: on, off, on */

const mapsArriving = () => !!stream.map && performance.now() - stream.lastArrive <= 1500;

function noMapMessage() {
  const l = streamLine();
  message = l.ok ? 'No map is arriving yet, so there is nothing to listen to. Try again in a moment.' : `Cannot listen yet. ${l.text}`;
  beep(false); panelDirty = true;
}

// The first pinch of the noise test: the listen with the noise on.
function startRange() {
  const m = stream.map;
  if (!mapsArriving()) { noMapMessage(); return; }
  if (!m.scale) { bg.why = 'no-levels'; state = 'live'; syncMapShown(); return; }
  if (!LEVEL_MODES.has(m.mode)) {
    message = `The noise test needs a map of sound level. In the plug-in window set Map mode to PWD, then try again. It is ${MAP_MODES[m.mode] || 'mode ' + m.mode} now.`;
    beep(false); panelDirty = true; return;
  }
  rng.filling = new OnOffTest(m.cells.length, { seconds: ONOFF_SECONDS, blocks: ONOFF_BLOCKS });
  rng.fillMode = m.mode;
  rng.phase = 0;
  listenRange();
}

// A pinch starts the listen for rng.phase (0 = noise on, 1 = noise off, 2 = noise on again).
function listenRange() {
  if (!rng.filling) { state = 'rangeReady'; panelDirty = true; return; }
  if (!mapsArriving()) { noMapMessage(); return; }
  rng.t0 = performance.now();
  state = 'rangeListen'; message = '';
  syncMapShown();
}

// From the frame loop: when a listen has run its time, go on to the next, or work out the result.
function rangeStep(now) {
  if (state !== 'rangeListen' || !rng.filling) return;
  if (now - rng.t0 < LISTEN_LEAD_MS + ONOFF_SECONDS * 1000) return;
  if (rng.phase < 2) {
    const least = Math.max(8, Math.round(ONOFF_SECONDS * 2));
    if (rng.filling.maps(rng.phase) < least) { finishRange(); return; }       // too few maps: finishRange says so
    rng.phase++;
    rng.waitT0 = now;
    state = 'rangeWait';
    showFlash(rng.phase === 1 ? 'Noise ON heard' : 'Noise OFF heard'); beep(true);    // after the listen, so the tone is not in it
    syncMapShown();
  } else finishRange();
}

const tauWords = (t) => (t >= 1 ? `${fmt(t, t % 1 ? 1 : 0)} s` : t > 0 ? `${fmt(t, 2).replace(/0$/, '')} s` : 'no time');

function finishRange() {
  const t = rng.filling;
  rng.filling = null;
  const map = stream.map;
  const mask = wallMask(map);
  const r = map && t && map.cells.length === t.n
    ? t.finish({ k: K_SIGMA, mask, minMaps: Math.max(8, Math.round(ONOFF_SECONDS * 2)) })
    : { ok: false, reason: 'the map changed size during the test' };
  if (!r.ok) {
    state = 'rangeReady';
    message = `Noise test not finished: ${r.reason}. Check that the map is arriving, then try again.`;
    beep(false); syncMapShown(); return;
  }
  rng.test = t; rng.result = r; rng.mode = rng.fillMode; rng.set = true;
  bg.set = false; bg.data = null; bg.info = null; bg.skipped = false;     // the test's limit takes the place of a background-only one
  // How long the live map is averaged for: picked from what the test measured, unless set in the address.
  rng.auto = !SMOOTH_GIVEN;
  rng.tau = SMOOTH_GIVEN ? SMOOTH_S : t.autoTau({ k: K_SIGMA, steps: TAU_STEPS });
  rng.ref = t.reference(rng.tau, K_SIGMA);
  const dirOf = (i) => cellDirection(map, Math.floor(i / map.width), i % map.width);
  rng.where = r.found ? dirOf(r.peak) : null;
  rng.outside = r.outside && r.outside.found ? { ...dirOf(r.outside.peak), rangeDb: r.outside.rangeDb } : null;
  rng.driftDb = null; rng.driftT = 0;
  // The live average starts as the test's own "noise on" average, so the first picture is the
  // result of the test itself. The live map then carries on from it.
  bg.avg = smoothLevels(null, t.on, 1); bg.levels = bg.avg.levels; bg.lastT = performance.now();
  rng.fill = 1e6; rng.count = 1e6;
  state = 'live';
  message = '';
  // advice, shown for a few seconds. The figures stay on the panel's own lines and in the results.
  const advice = r.reversed ? 'The room was louder in the OFF listen than in the ON listens. Was the noise on when asked? Test again.'
    : !r.found ? 'No difference found between noise on and off. Turn the source up or move the mic closer, then test again.'
      : r.rangeDb < 3 ? `Range only ${fmt(r.rangeDb, 1)} dB. A louder source or a closer mic gives a steadier picture.` : '';
  notice = advice ? { text: advice, until: performance.now() + 9000 } : null;
  live.peak = null; live.history.length = 0;
  showFlash(r.found ? `Range ${fmt(r.rangeDb, 1)} dB` : 'No difference found', r.found); beep(true);
  onMap(map, false);
  syncMapShown();
  saveResults();
}

// Has the background as a whole moved since the noise test, by enough to matter? Returns the
// shift in decibels, or null. "Enough" is a quarter of what the test found (or of the least it
// could have found), because that is the size at which a shift starts to hide or fake a spot.
function driftWarning() {
  if (!rng.set || rng.driftDb === null || !rng.result) return null;
  const r = rng.result;
  const moved = Math.abs(Math.pow(10, rng.driftDb / 10) - 1);
  const found = Math.pow(10, (r.found ? r.rangeDb : r.limitDb) / 10) - 1;
  return moved >= Math.max(0.05, 0.25 * found) ? rng.driftDb : null;
}

// The plug-in's Map mode should be PWD: that is the map of sound level. '' if it is, or if no map has come yet.
function modeNote() {
  const m = stream.map;
  if (!m || m.mode === 1) return '';
  return `Map mode is ${MAP_MODES[m.mode] || 'mode ' + m.mode}, not PWD. Set PWD in the plug-in window.`;
}

// A new map has arrived (or the demo made one). isNew = false: draw the same map again.
function onMap(map, isNew = true) {
  const now = performance.now();
  stream.map = map;
  if (isNew) {
    stream.frames++;
    stream.lastArrive = now;
    stream.arrivals.push(now);
    while (stream.arrivals.length && now - stream.arrivals[0] > 2000) stream.arrivals.shift();
    const age = stream.clock.age(map.receivedMs, pageNow());
    if (age !== null && map.receivedMs > 0) { stream.delays.push(age); if (stream.delays.length > 15) stream.delays.shift(); }
  }
  if (!renderer) return;

  // Levels and the limit. `drawn` is what goes on the wall and what the hotspot is looked for in:
  // the plug-in's own 0..1 map, or, once a limit is set (by the noise test or by a background
  // listen), only what is above it. With "one wall", only the directions that land on the wall.
  let drawn = map;
  bg.gate = null; live.off = null;
  const mask = wallMask(map);
  const ref = activeRef();
  const asDrawn = (cells) => ({ width: map.width, height: map.height, hfov: map.hfov, vfov: map.vfov, cells });
  const dirOf = (i) => cellDirection(map, Math.floor(i / map.width), i % map.width);
  if (map.scale && !LOG_MODES.has(map.mode)) {
    // After a noise test the averaging time is the one the test picked. Otherwise ?smooth.
    const tau = ref && ref.kind === 'onoff' ? rng.tau : SMOOTH_S;
    const longAvg = !!ref && ref.kind === 'onoff' && tau > POWER_TAU;
    if (isNew || !bg.levels || bg.levels.length !== map.cells.length) {
      bg.raw = mapLevels(map, bg.raw);
      const dt = (now - bg.lastT) / 1000;
      const fresh = !bg.levels || bg.levels.length !== map.cells.length || dt <= 0 || dt > 1.5;
      if (fresh) { rng.fill = 0; rng.count = 1; } else { rng.fill += dt; rng.count++; }
      let alpha = (tau <= 0 || fresh) ? 1 : 1 - Math.exp(-dt / tau);
      // a long average that has only just started is the plain average of what has come so far
      if (longAvg && !fresh) alpha = Math.max(alpha, 1 / rng.count);
      bg.avg = smoothLevels(bg.levels ? bg.avg : null, bg.raw, alpha, longAvg);
      bg.levels = bg.avg.levels;
      bg.lastT = now;
      if (state === 'bgListen') {
        if (map.mode !== bg.mode || map.cells.length !== bg.data.n) {
          startListen();
          message = 'The map mode changed while listening, so the listen has started again.';
        } else if (now - bg.t0 >= LISTEN_LEAD_MS) bg.data.add(bg.levels);
      }
      if (state === 'rangeListen' && rng.filling) {
        if (map.mode !== rng.fillMode || map.cells.length !== rng.filling.n) {
          rng.filling = null; state = 'rangeReady';
          message = 'The map mode changed during the noise test. Start the test again.';
          beep(false);
        } else {
          // the map as it came, not the running average: the test does its own averaging
          const f = (now - rng.t0 - LISTEN_LEAD_MS) / (ONOFF_SECONDS * 1000);
          if (f >= 0 && f < 1) rng.filling.add(rng.phase, bg.raw, f);
        }
      }
    }
    if (ref && ref.mode === map.mode && ref.data.n === map.cells.length) {
      if (!bg.gated || bg.gated.length !== map.cells.length) bg.gated = new Uint8Array(map.cells.length);
      // while a long average is still filling it is less steady than it will be: ask for more until it is full
      const widen = longAvg && rng.fill < 2 * tau ? Math.sqrt(2 * tau / Math.max(rng.fill, 0.14)) : 1;
      bg.gate = gateLevels(bg.levels, ref.data, bg.gated, { mask, widen });
      drawn = asDrawn(bg.gated);
      // one wall: is something stronger coming from off the wall?
      const o = bg.gate.outside;
      if (o && o.peak >= 0 && (!bg.gate.open || o.excess > 2 * bg.gate.excess)) {
        live.off = { ...dirOf(o.peak), db: LEVEL_MODES.has(map.mode) && o.over > 0 ? 10 * Math.log10(o.over) : null };
      }
      // has the background as a whole moved since the noise test? Once a second is plenty.
      if (ref.kind === 'onoff' && state === 'live' && now - rng.driftT > 1000) {
        rng.driftT = now;
        const g = medianRatio(bg.levels, ref.data.mean, { skip: rng.test.sig });
        // steadied over a few seconds, so that one odd second does not raise the warning
        const d = g === null ? null : 10 * Math.log10(g);
        rng.driftDb = d === null ? null : (rng.driftDb === null ? d : rng.driftDb + 0.3 * (d - rng.driftDb));
      }
    }
  } else {
    bg.levels = null;
    if (isNew && !map.scale && (state === 'bgReady' || state === 'rangeReady' || state === 'limitAsk')) { bg.why = 'no-levels'; state = 'live'; }   // an older plug-in: no limit step
  }
  if (mask && drawn === map) {
    // one wall with no limit in use: the plug-in's own picture, kept to the wall
    if (!bg.gated || bg.gated.length !== map.cells.length) bg.gated = new Uint8Array(map.cells.length);
    const mk = maskCells(map.cells, mask, bg.gated);
    drawn = asDrawn(bg.gated);
    if (mk.peakAll >= 0 && !mask[mk.peakAll] && mk.max < 0.9 * mk.maxAll) live.off = { ...dirOf(mk.peakAll), db: null };
  }

  // texture
  ensureMapTexture(map.width, map.height);
  const d = live.texData, c = drawn.cells;
  for (let i = 0, j = 0; i < c.length; i++, j += 4) { d[j] = d[j + 1] = d[j + 2] = c[i]; d[j + 3] = 255; }
  live.tex.needsUpdate = true;
  for (const m of live.materials) m.uniforms.uFov.value.set(map.hfov * Math.PI / 180, map.vfov * Math.PI / 180);
  showMap(state === 'live');

  // hotspot
  if (reg && state === 'live') {
    const all = findPeak(drawn);
    live.peakAll = all;
    // With a closed room or the dome every direction has somewhere to be drawn. Otherwise only
    // the directions that meet a surface count. With one wall, `drawn` holds nothing else already.
    const everywhere = !!mask || !!room.dome || room.share >= FULL_COVER;
    const onRoom = everywhere ? all : findPeak(drawn, { accept: (az, el) => !!firstHit(reg.mic, direction(reg, az, el), room.surfaces) });
    // "on a surface" only counts if it is the loudest direction, or close to it
    if (onRoom && all && onRoom.value >= 0.9 * all.value) {
      const dir = direction(reg, onRoom.az, onRoom.el);
      live.history.push({ t: now, d: dir });
    }
    while (live.history.length && now - live.history[0].t > 1000) live.history.shift();
    live.peak = smoothedPeak(now, 700);
    if (live.peak && onRoom) live.peak.value = onRoom.value;
    // nothing above the background: no hotspot, at once (not after the 0.7 s average runs out)
    if (bg.gate && !bg.gate.open) { live.peak = null; live.peakAll = null; live.history.length = 0; }
  } else if (state !== 'live') {
    live.peak = null; live.peakAll = null;
  }
  panelDirty = true;
}

// How far the loudest spot is above the background, in decibels. Only for map modes whose values
// are powers (PWD, MVDR). null if there is nothing to say.
function overBackgroundDb() {
  if (!bg.gate || !bg.gate.open || !stream.map || !LEVEL_MODES.has(stream.map.mode)) return null;
  return Number.isFinite(bg.gate.over) ? 10 * Math.log10(bg.gate.over) : null;
}

// Average of the recent hotspot directions, as a point on the surface it meets.
function smoothedPeak(now, spanMs) {
  let x = 0, y = 0, z = 0, n = 0;
  for (const h of live.history) if (now - h.t <= spanMs) { x += h.d[0]; y += h.d[1]; z += h.d[2]; n++; }
  if (!n || !reg) return null;
  const l = Math.hypot(x, y, z);
  if (l < 1e-9) return null;
  const dir = [x / l, y / l, z / l];
  const hit = roomHit(dir);
  if (!hit) return null;
  const p = hit.p;
  const ae = azEl(reg, p), wc = wallCoords(reg, p);
  // on the front wall (the one taken by touch, or the scanned wall in the same place) the tape coordinates hold
  const front = hit.label !== 'dome' && Math.abs(dot3(hit.n, reg.wall.n)) > 0.9 && Math.abs(projectToWall(reg, p).off) <= NEAR_SURFACE;
  return { az: ae.az, el: ae.el, p, n: hit.n, dir, where: hit.label, front, x: wc.x, h: p[1], range: hit.t, count: n };
}

function updateLiveMarker() {
  if (!live.marker) return;
  const stale = performance.now() - stream.lastArrive > 1500;
  const pk = (stale || state !== 'live') ? null : live.peak;
  live.marker.visible = !!pk;
  if (live.beam) live.beam.visible = !!pk;
  if (!pk) return;
  live.marker.position.copy(V(pk.p)).addScaledVector(V(pk.n), 0.005);
  live.marker.quaternion.copy(surfaceQuaternion(pk.n));
  const r = pk.range * Math.tan(PASS_DEG * Math.PI / 180);
  for (const o of live.marker.children) if (o.userData.ring) o.scale.setScalar(r);
  if (live.beam) {
    // from the surface of the mic to the hotspot
    const a = V(reg.mic).addScaledVector(V(pk.dir), MIC_RADIUS), b = V(pk.p);
    live.beam.position.copy(a).add(b).multiplyScalar(0.5);
    live.beam.scale.set(1, Math.max(0.001, a.distanceTo(b)), 1);
    live.beam.quaternion.setFromUnitVectors(tmpB.set(0, 1, 0), tmpC.copy(V(pk.dir)));
  }
}

// Touched point against the hotspot (average over the last second).
// The angle is the one that counts: the angle at the mic between the touched point and the hotspot.
// The distance is given two ways. A point on the surface the hotspot is drawn on (within 30 cm of
// it): the distance along that surface, as before 0.4. A point clear of every surface, such as a
// loudspeaker on a stand: how far the point is from the line from the mic to the hotspot.
function liveCheck(p) {
  const pk = smoothedPeak(performance.now(), 1000);
  if (!pk || performance.now() - stream.lastArrive > 1500) return null;
  const off = dot3([p[0] - pk.p[0], p[1] - pk.p[1], p[2] - pk.p[2]], pk.n);       // positive on the mic side
  const near = pk.where !== 'dome' && Math.abs(off) <= NEAR_SURFACE;
  const point = near ? [p[0] - pk.n[0] * off, p[1] - pk.n[1] * off, p[2] - pk.n[2] * off] : [p[0], p[1], p[2]];
  const ae = azEl(reg, point);
  const deg = angleBetween(ae.az, ae.el, pk.az, pk.el);
  const d = near ? Math.hypot(point[0] - pk.p[0], point[1] - pk.p[1], point[2] - pk.p[2]) : distanceToRay(reg.mic, pk.dir, point);
  const toMic = [reg.mic[0] - point[0], reg.mic[1] - point[1], reg.mic[2] - point[2]];
  const range = Math.hypot(toMic[0], toMic[1], toMic[2]);
  return {
    point, off, d, deg, pass: deg <= PASS_DEG, near, az: ae.az, el: ae.el, range,
    n: near ? pk.n : (range > 1e-6 ? [toMic[0] / range, toMic[1] / range, toMic[2] / range] : pk.n),
    where: pk.where, front: pk.front, peakAz: pk.az, peakEl: pk.el, peakX: pk.x, peakH: pk.h, peakRange: pk.range,
    overDb: overBackgroundDb(), x: wallCoords(reg, point).x, h: point[1],
  };
}

/* ---------------------------------------------------------- map stream */

function streamInfo() {
  const now = performance.now();
  const recent = stream.arrivals.filter((t) => now - t <= 2000);
  const rate = recent.length >= 2 ? (recent.length - 1) * 1000 / (recent[recent.length - 1] - recent[0]) : 0;
  const fresh = stream.frames > 0 && now - stream.lastArrive < 1500;
  return {
    demo: DEMO, connected: stream.connected, frames: stream.frames, fresh,
    rate: fresh ? rate : 0, delayMs: median(stream.delays), rttMs: stream.clock.rtt,
    mode: stream.map ? (MAP_MODES[stream.map.mode] || '') : '',
    helper: stream.status, reconnects: stream.reconnects, error: stream.error,
  };
}

function connectStream() {
  stream.wanted = true;
  if (DEMO) { startDemoMap(); return; }
  if (stream.ws) return;
  let ws;
  try {
    ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
  } catch (e) { stream.error = String(e); scheduleReconnect(); return; }
  ws.binaryType = 'arraybuffer';
  stream.ws = ws;
  ws.onopen = () => {
    stream.connected = true; stream.everConnected = true; stream.error = ''; panelDirty = true;
    stream.lastHeard = performance.now();
    const ping = () => {
      if (stream.ws !== ws) return;
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'ping', t0: pageNow() }));
      watchConnection(ws);
    };
    ping(); setTimeout(ping, 300); setTimeout(ping, 700);
    stream.pingTimer = setInterval(ping, 2000);
    refreshPageStatus();
  };
  ws.onmessage = (e) => {
    stream.lastHeard = performance.now();
    if (typeof e.data === 'string') {
      let m; try { m = JSON.parse(e.data); } catch (err) { return; }
      if (m.type === 'pong') stream.clock.add(m.t0, pageNow(), m.ts);
      else if (m.type === 'status') { stream.status = m; refreshPageStatus(); }
      return;
    }
    const map = parseMessage(e.data);
    if (!map.ok) { stream.error = map.reason; return; }
    stream.error = '';
    onMap(map);
  };
  ws.onclose = () => {
    clearInterval(stream.pingTimer);
    stream.ws = null; stream.connected = false; panelDirty = true;
    refreshPageStatus();
    scheduleReconnect();
  };
  ws.onerror = () => { stream.error = 'connection to the helper failed'; };
}

// Drops a connection that has gone quiet and starts a new one.
// The helper answers every ping and sends its state every second, so silence means the link is
// dead even though the browser still shows it as open. That happens after the headset has been
// asleep or off the Wi-Fi for a moment, and the browser can take minutes to notice by itself.
function dropConnection(ws) {
  clearInterval(stream.pingTimer);
  ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
  try { ws.close(); } catch (e) { /* already gone */ }
  if (stream.ws === ws) stream.ws = null;
  stream.connected = false; stream.status = null;
  stream.reconnects++; stream.lastKick = performance.now();
  panelDirty = true;
  refreshPageStatus();
  scheduleReconnect();
}

function watchConnection(ws) {
  const now = performance.now();
  if (!stream.connected || stream.ws !== ws) return;
  // 1. nothing heard at all
  if (now - stream.lastHeard > STALL_MS) { dropConnection(ws); return; }
  // 2. the helper says it has the map, yet none has reached this page for a while: try a fresh connection
  //    (not if the page cannot read the maps: a new connection would not change that)
  const h = stream.status;
  if (h && h.pluginAlive && !stream.error && now - stream.lastArrive > 4000 && now - stream.lastKick > 10000) { dropConnection(ws); return; }
  refreshPageStatus();
}

function scheduleReconnect() {
  if (!stream.wanted || DEMO) return;
  clearTimeout(stream.retryTimer);
  stream.retryTimer = setTimeout(connectStream, 1000);
}

// ?demo: the page makes its own map, so the live view can be tried with no helper and no plug-in.
function startDemoMap() {
  if (stream.demoTimer) return;
  if (DEMO_FIXED && !demo.at) demo.at = { az: DEMO_FIXED.az, el: DEMO_FIXED.el };
  const t0 = performance.now();
  let frame = 0;
  const tick = () => {
    const t = (performance.now() - t0) / 1000;
    const az = demo.at ? demo.at.az : 25 * Math.sin(2 * Math.PI * t / 16);
    const el = demo.at ? demo.at.el : 5;
    // An even background that wanders a little, plus one source. The source keeps quiet during
    // the background step, as the real test sound should.
    // the same for the OFF listen of the noise test, from the moment the panel asks for the noise off
    const quiet = !demo.on || (demo.auto && (state === 'bgReady' || state === 'bgListen'
      || ((state === 'rangeWait' || state === 'rangeListen') && rng.phase === 1)));
    const r = () => 2 * Math.random() - 1;
    const e = encodeLevels(demoLevels(200, 100, az, el, { sourceDb: quiet ? null : demo.db, wander: [r(), r(), r()], fan: demo.fan }));
    onMap({ ok: true, frame: ++frame, width: 200, height: 100, hfov: 360, vfov: 180, mode: demo.mode, source: 0xDE30,
      cells: e.cells, scale: e.scale, receivedMs: 0, count: frame });
  };
  tick();
  stream.demoTimer = setInterval(tick, 140);
}

function streamLine() {
  const s = streamInfo();
  if (s.demo) return { ok: true, text: 'Demo map, made up by this page. Not from the plug-in.' };
  if (!s.connected) return { ok: false, text: stream.everConnected ? 'Lost the helper on the computer. Trying again...' : 'Connecting to the helper on the computer...' };
  if (!s.fresh) {
    // Say which link is broken. The helper reports whether the plug-in's maps are reaching it.
    const h = s.helper;
    if (h && h.pluginAlive) {
      return { ok: false, text: stream.error
        ? `The computer is sending the map, but this page cannot read it (${stream.error}). The helper and the plug-in may be from different downloads.`
        : 'The computer has the map, but it is not reaching the headset. Connecting again...' };
    }
    return { ok: false, text: 'No map: the helper on the computer is getting none from the plug-in. In Reaper, open the ESpheraVision window and check that sound reaches the track.' };
  }
  const helperDemo = s.helper && s.helper.demo;
  const two = s.helper && s.helper.sources > 1 ? ' Two plug-in windows are sending.' : '';
  const age = s.delayMs !== null ? `, ${fmt(Math.max(0, s.delayMs), 0)} ms old on arrival` : '';
  return { ok: !two, text: `${helperDemo ? 'Helper demo map' : 'Map' + (s.mode ? ' (' + s.mode + ')' : '')}: ${fmt(s.rate, 1)} a second${age}.${two}` };
}

// the line under the buttons on the page itself (not in the headset)
function refreshPageStatus() {
  const el = $('liveStatus');
  if (!el) return;
  if (!helperPresent && !DEMO) { el.textContent = ''; return; }
  const l = stream.wanted ? streamLine() : { ok: true, text: '' };
  const note = l.ok && performance.now() - stream.lastArrive < 1500 ? modeNote() : '';
  el.textContent = note ? `${l.text} ${note}` : l.text;
  el.className = l.ok && !note ? '' : 'err';
}

/* ----------------------------------------------------------------- panel */

// The words on the panel. Written as numbered actions, hand by hand, after the first run on the
// headset (26 Dec 2026) showed the earlier one-sentence steps were not clear enough.
function stepText() {
  const ctl = usingController();
  const A = PROBE.toUpperCase(), B = OTHER.toUpperCase();
  const put = ctl ? `Put the front of the ${A} controller` : `Put your ${A} index finger`;
  const press = ctl ? `Pull the trigger of the ${B} controller once.` : `Make one quick pinch with your ${B} hand (thumb and index finger together).`;
  const pressShort = ctl ? `Pull the ${B} trigger once.` : `One quick pinch with your ${B} hand.`;
  const keep = (what) => `Keep the ${ctl ? 'controller' : 'finger'} still until ${what}.`;
  const pinch = ctl ? 'Pull a trigger once' : 'Make one quick pinch';
  switch (state) {
    case 'ask': return { title: 'What do you want to map?', numbered: false, lines: [], boxes: [
      { head: 'ONE WALL', text: 'A wall, door or window, with the test noise on the far side. The map is drawn on that wall only.',
        how: ctl ? 'Pull the LEFT trigger' : 'Pinch with your LEFT hand' },
      { head: '360 ROOM', text: 'Every wall, the floor and the ceiling, with the test noise in this room.',
        how: ctl ? 'Pull the RIGHT trigger' : 'Pinch with your RIGHT hand' }],
      notes: modeNote() ? [modeNote()] : [] };
    case 'limitAsk': return { title: 'Use the noise test?', numbered: false, lines: [], boxes: [
      { head: 'NO TEST', text: `The map shows the loudest spot${view === 'wall' ? ' on the wall' : ''} at once. Nothing to switch. For noise you can hear clearly.`,
        how: ctl ? 'Pull the LEFT trigger' : 'Pinch with your LEFT hand' },
      { head: 'NOISE TEST', text: 'Noise on, off, on: you switch it each time. For noise close to the background, or under it.',
        how: ctl ? 'Pull the RIGHT trigger' : 'Pinch with your RIGHT hand' }],
      notes: [] };
    case 'rangeReady': {
      const again = !!activeRef();
      const lines = [
        `Turn the test noise ON${view === 'wall' ? ', on the far side of the wall' : ''}. Steady noise, not music.`,
        `${pinch}. The page listens for ${fmt(ONOFF_SECONDS, 0)} seconds.`,
        'It then asks for the noise OFF, and ON again. Stay quiet and still each time.'];
      const notes = ['This measures how far the noise stands above the background.',
        'Noise you cannot switch off? Hold a pinch for 2 seconds: background only.'];
      // room on the panel is short: a warning takes the place of the line that explains the test
      if (modeNote()) notes[0] = modeNote();
      if (stream.status && stream.status.demo) notes[0] = 'The helper is sending its demo map, whose made-up source never stops. The test will find no difference.';
      return { title: again ? 'Noise test, again' : 'Noise test: on, off, on', numbered: true, lines, notes };
    }
    case 'rangeWait': return rng.phase === 1
      ? { title: 'Now turn the noise OFF', numbered: true, lines: [
        'Turn the test noise off. Leave everything else as it is.',
        `${pinch} when it is off. The page listens for ${fmt(ONOFF_SECONDS, 0)} seconds.`],
        notes: ['Listen 2 of 3. After it the page asks for the noise on again.'] }
      : { title: 'Now turn the noise ON again', numbered: true, lines: [
        'Turn the test noise on, at the same level as before.',
        `${pinch} when it is playing. The page listens for ${fmt(ONOFF_SECONDS, 0)} seconds.`],
        notes: ['Listen 3 of 3. Then the live map starts. Leave the noise on.'] };
    case 'rangeListen': return { title: `Listening: noise ${rng.phase === 1 ? 'OFF' : rng.phase === 2 ? 'ON again' : 'ON'} (${rng.phase + 1} of 3)`, numbered: false, lines: [] };
    case 'roomCheck': return { title: 'Looking for the room scan', numbered: false, lines: [
      'Asking the headset for its scan of this room. This takes a few seconds.'] };
    case 'roomAsk': return { title: 'No scan of this room', numbered: true, lines: [
      `To scan the room now: ${ctl ? 'pull a trigger once' : 'make one quick pinch'}. The headset takes over for a minute or two. Look round the room as it asks. Then you come back here.`,
      'To carry on without a scan: hold a pinch for 2 seconds. The map is then drawn on the front wall and the floor, and on a dome round the mic for everything else.'] };
    case 'roomWait': return { title: 'Scanning the room', numbered: false, lines: [
      'Follow the headset. When the scan is done you come back here and this carries on by itself.',
      'Nothing happening? Hold a pinch for 2 seconds to carry on without a scan.'] };
    case 'micTop': return { title: 'Step 1 of 3: top of the mic', numbered: true, lines: [
      `${put} on the very top of the ZYLIA. Keep it there.`, press, keep('this panel shows Step 2')],
      notes: runMode === 'live' && !VIEW_PRESET ? [`Mapping ${view === 'wall' ? 'one wall' : 'the 360 room'}. To change that, hold a pinch for 2 seconds.`] : [] };
    case 'wallAhead': return { title: `Step 2 of 3: the wall, straight ahead`, numbered: true, lines: [
      `${put} on the wall${runMode === 'live' && view === 'wall' ? ' you want to map' : ''}, straight ahead of the red dot on the ZYLIA, at the height of the mic (mark C). Keep it there.`,
      pressShort, keep('this panel shows Step 3')] };
    case 'wallSecond': return { title: 'Step 3 of 3: same wall, to one side', numbered: true, lines: [
      `${put} on the same wall, about 1 m to the left or right of the last point. Keep it there.`,
      pressShort, keep(runMode === 'live' ? 'the map appears' : 'the test spots appear')] };
    case 'show': return { title: 'Check the spots', numbered: true, lines: [
      `${put} on a taped mark. Keep it there.`, pressShort, 'To start again, hold a pinch for 2 seconds.'] };
    case 'bgReady': {
      const again = !!activeRef();
      const lines = [
        'Turn the test sound off. Leave the room as it normally is.',
        `${ctl ? 'Pull a trigger once' : 'Make one quick pinch'} to start a ${fmt(BG_SECONDS, 0)} second listen.`,
        'Stay quiet and still until this panel says Background set.'];
      const notes = ['After that, only sound louder than the background is drawn.',
        `${rng.set ? 'To keep the test result you have' : again ? 'To keep the background you have' : 'To carry on without this step'}, hold a pinch for 2 seconds.`];
      if (stream.map && LOG_MODES.has(stream.map.mode)) notes.unshift('The plug-in is in a Log map mode. This step needs another: set Map mode to PWD in the plug-in window.');
      else if (modeNote()) notes.unshift(modeNote());
      if (stream.status && stream.status.demo) notes.unshift('The helper is sending its demo map, whose made-up source never stops. Skip this step.');
      return { title: again ? 'Background noise, again' : 'Background noise', numbered: true, lines, notes };
    }
    case 'bgListen': return { title: 'Listening to the background', numbered: false, lines: [] };
    case 'live': return { title: 'Live map', numbered: false, small: true, lines: [
      `${activeRef() ? 'Only sound above the background is drawn. ' : ''}You can walk around. Do not move the mic.`,
      `To check a point: ${A} ${ctl ? 'controller' : 'index finger'} on it, keep it there, ${ctl ? `pull the ${B} trigger once` : `pinch once with the ${B} hand`}.`,
      levelsArriving() && LIMIT_PRESET !== 'off'
        ? `Hold a pinch 2 s: ${!LIMIT_PRESET ? 'test or no test' : LIMIT_STEP === 'bgReady' ? 'background' : 'noise test'} again. 4 s: the three points again.`
        : 'Mic moved? Hold a pinch for 2 seconds to take the three points again.'] };
    default: return { title: '', numbered: false, lines: [] };
  }
}

function dotLine() {
  if (probeKind === 'none') return { colour: '#ffb3b3', text: `No hand seen. Hold your ${PROBE} hand in view.` };
  if (probeReady) return { colour: '#7dffb5', text: `Green dot (${probeKind}): held still. ${usingController() ? 'Pull the other trigger now.' : 'Pinch now.'}` };
  return { colour: '#8fb8d8', text: `Blue dot (${probeKind}): moving. Hold it still on the point.` };
}

function wrapText(g, text, x, y, maxW, lineH) {
  const words = text.split(' '); let line = '';
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (g.measureText(t).width > maxW && line) { g.fillText(line, x, y); y += lineH; line = w; } else line = t;
  }
  if (line) { g.fillText(line, x, y); y += lineH; }
  return y;
}

function skewText() {
  const s = reg.skewDeg;
  if (Math.abs(s) < 0.05) return 'square to the wall';
  return `turned ${fmt(Math.abs(s), 1)} deg ${s > 0 ? 'left' : 'right'} of square`;
}

const side = (x) => (Math.abs(x) < 0.005 ? 'at C' : `${fmt(Math.abs(x), 2)} m ${x > 0 ? 'right' : 'left'} of C`);
const dirText = (az, el) => `${Math.abs(az) >= 179.5 ? 'straight behind' : `${fmt(Math.abs(az), 0)} deg ${az >= 0 ? 'left' : 'right'}`}, ${Math.abs(el) < 0.5 ? 'level' : `${fmt(Math.abs(el), 0)} deg ${el >= 0 ? 'up' : 'down'}`}`;

// What the noise test found, in a few words, for the live panel.
function rangeHead() {
  const r = rng.result;
  const avg = rng.tau > 0 ? `averaging ${tauWords(rng.tau)}` : 'no averaging';
  return r.found ? `Noise test: range ${fmt(r.rangeDb, 1)} dB, ${avg}.` : `Noise test: nothing found (it could see ${fmt(r.limitDb, 1)} dB), ${avg}.`;
}

// The line about the limit in the live state: what set it, and what is above it just now.
function backgroundLine() {
  const ref = activeRef();
  if (ref) {
    const test = ref.kind === 'onoff';
    if (!stream.map || ref.mode !== stream.map.mode) {
      return { ok: false, text: test ? 'The map mode has changed since the noise test, so its limit is off. Hold a pinch for 2 seconds and do the test again.'
        : 'The map mode has changed since the background was taken, so the limit is off. Hold a pinch for 2 seconds to listen again.' };
    }
    const head = test ? rangeHead() + ' ' : '';
    if (!bg.gate || !bg.gate.open) return { ok: true, quiet: true, text: head + 'Nothing above the background just now.' };
    const db = overBackgroundDb();
    return { ok: true, text: head + (db === null ? 'Something is above the background.' : `${test ? 'Now: loudest' : 'Loudest'} spot${test ? '' : ':'} ${fmt(db, db < 3 ? 1 : 0)} dB above the background.`) };
  }
  if (bg.why === 'no-levels') return { ok: false, text: 'No background limit: this plug-in build sends no levels. It needs ESpheraVision 0.3.0 or later.' };
  if (stream.map && LOG_MODES.has(stream.map.mode)) return { ok: false, text: 'No background limit in the Log map modes.' };
  return { ok: false, text: 'No background limit: the map always shows its loudest spot.' };
}

// Things to put right, for the live panel. Each is one or two lines.
function liveWarnings() {
  const out = [];
  const note = modeNote();
  if (note && mapsArriving() && !bg.skipped) out.push(note);      // with no limit in use any map mode will do
  if (live.off) {
    out.push(`Stronger sound from off the wall: ${dirText(live.off.az, live.off.el)}, seen from the red dot${live.off.db === null ? '' : ` (${fmt(live.off.db, 1)} dB above the background)`}. A reflection, or another path.`);
  }
  const drift = driftWarning();
  if (drift !== null) out.push(`The background has moved ${drift > 0 ? '+' : '-'}${fmt(Math.abs(drift), 1)} dB since the noise test. Hold a pinch for 2 seconds and test again.`);
  return out;
}

function hotspotLine() {
  const pk = live.peak;
  if (pk) {
    const dir = dirText(pk.az, pk.el);
    if (pk.front) return { ok: true, text: `Hotspot: ${side(pk.x)}, ${fmt(pk.h, 2)} m above floor (${dir}).` };
    if (pk.where === 'dome') return { ok: true, text: `Loudest direction: ${dir}, seen from the red dot. No surface is known there, so it is on the dome.` };
    const flat = pk.where === 'floor' || pk.where === 'ceiling';
    return { ok: true, text: `Hotspot: on ${whereWords(pk.where, pk.az)}${flat ? '' : `, ${fmt(pk.h, 2)} m above floor`}, ${fmt(pk.range, 1)} m from the mic (${dir}).` };
  }
  const a = live.peakAll;
  if (a && view !== 'wall') return { ok: false, text: `Loudest direction is not on a known surface: ${dirText(a.az, a.el)}, seen from the red dot. See the globe on the mic.` };
  return { ok: false, text: view === 'wall' && runMode === 'live' ? 'No hotspot on the wall yet.' : 'No hotspot yet.' };
}

function drawPanel(now) {
  const g = panelCanvas.getContext('2d');
  const W = panelCanvas.width, H = panelCanvas.height;
  const FONT = 'system-ui, Arial, sans-serif';
  g.clearRect(0, 0, W, H);
  g.fillStyle = 'rgba(12,16,22,0.88)'; roundRect(g, 0, 0, W, H, 36); g.fill();
  g.textAlign = 'left'; g.textBaseline = 'top';

  g.fillStyle = '#8fb8d8'; g.font = `500 30px ${FONT}`;
  g.fillText(runMode !== 'live' ? 'ESpheraVision registration test'
    : `ESpheraVision live map${state === 'ask' ? '' : view === 'wall' ? ': one wall' : ': 360 room'}`, 40, 28);
  g.textAlign = 'right'; g.fillText(`v${VERSION}`, W - 40, 28); g.textAlign = 'left';

  // what just happened, across the top for a moment
  if (flash && now < flash.until) {
    g.fillStyle = flash.ok ? '#1f8f55' : '#a8324a'; roundRect(g, 24, 14, W - 48, 58, 22); g.fill();
    g.fillStyle = '#ffffff'; g.font = `700 38px ${FONT}`; g.textAlign = 'center';
    g.fillText(flash.text, W / 2, 24); g.textAlign = 'left';
  }

  const step = stepText();
  g.fillStyle = '#ffffff'; g.font = `700 50px ${FONT}`;
  g.fillText(step.title, 40, 84, W - 80);
  // in the live map: what the map is being drawn on, beside the title
  if (state === 'live' && reg) {
    const r = roomLine();
    const x0 = 40 + g.measureText(step.title).width + 18;   // measured in the title's own font, which is still set
    g.fillStyle = r.scan || r.wall ? '#9fe0c0' : '#ffd166'; g.font = `400 27px ${FONT}`;
    g.fillText(`on: ${r.text}`, x0, 101, W - 40 - x0);
  }
  const big = TOUCH_STEPS.includes(state) || state === 'bgReady' || state === 'rangeReady' || state === 'rangeWait' || state === 'roomCheck' || state === 'roomWait';
  const px = step.small ? 31 : (big ? 40 : 36), lineH = step.small ? 39 : (big ? 49 : 45);
  g.font = `400 ${px}px ${FONT}`;
  let y = 156;
  step.lines.forEach((line, k) => {
    const indent = step.numbered ? 54 : 34;
    g.fillStyle = step.numbered ? '#ffd166' : '#8fb8d8';
    g.fillText(step.numbered ? `${k + 1}.` : '-', 40, y);
    g.fillStyle = '#e8eef4';
    y = wrapText(g, line, 40 + indent, y, W - 80 - indent, lineH) + (step.small ? 2 : 8);
  });
  y += 4;

  // the two questions: the two answers side by side, each under the hand that gives it
  if (step.boxes) {
    const top = 158, bottom = H - 128, gap = 20, bw = (W - 80 - gap) / 2;
    step.boxes.forEach((b, k) => {
      const x = 40 + k * (bw + gap);
      g.fillStyle = 'rgba(255,255,255,0.08)'; roundRect(g, x, top, bw, bottom - top, 24); g.fill();
      g.strokeStyle = '#ffd166'; g.lineWidth = 3; roundRect(g, x, top, bw, bottom - top, 24); g.stroke();
      g.textAlign = 'center';
      g.fillStyle = '#ffffff'; g.font = `700 52px ${FONT}`;
      g.fillText(b.head, x + bw / 2, top + 22, bw - 30);
      g.textAlign = 'left';
      g.fillStyle = '#e8eef4'; g.font = `400 31px ${FONT}`;
      wrapText(g, b.text, x + 24, top + 100, bw - 48, 39);
      g.textAlign = 'center';
      g.fillStyle = '#ffd166'; g.font = `700 34px ${FONT}`;
      g.fillText(b.how, x + bw / 2, bottom - 56, bw - 30);
      g.textAlign = 'left';
    });
    g.font = `400 27px ${FONT}`; g.fillStyle = '#ffd166';
    let ny = bottom + 8;
    for (const note of step.notes) ny = wrapText(g, note, 40, ny, W - 80, 33);
  }

  if ((state === 'bgReady' || state === 'rangeReady' || state === 'rangeWait' || state === 'micTop') && step.notes) {
    g.font = `400 29px ${FONT}`;
    const sl = streamLine();
    if (!sl.ok && state !== 'micTop') { g.fillStyle = '#ffb3b3'; y = wrapText(g, sl.text, 40, y, W - 80, 36) + 2; }
    g.fillStyle = '#c8d3dd';
    for (const note of step.notes) y = wrapText(g, note, 40, y, W - 80, 36) + 2;
  }

  if (state === 'bgListen' || state === 'rangeListen') {
    const test = state === 'rangeListen';
    const total = (test ? ONOFF_SECONDS : BG_SECONDS) * 1000, done = Math.max(0, now - (test ? rng.t0 : bg.t0) - LISTEN_LEAD_MS);
    const left = Math.max(0, Math.ceil((total - done) / 1000));
    g.fillStyle = '#ffd166'; g.font = `700 150px ${FONT}`; g.textAlign = 'center';
    g.fillText(`${left}`, W / 2, 170);
    g.fillStyle = '#e8eef4'; g.font = `400 40px ${FONT}`;
    g.fillText(!test ? 'Stay quiet and still. Test sound off.'
      : `Stay quiet and still. Test noise ${rng.phase === 1 ? 'OFF' : 'ON'}.`, W / 2, 350);
    g.textAlign = 'left';
    g.fillStyle = 'rgba(255,255,255,0.15)'; g.fillRect(60, 420, W - 120, 16);
    g.fillStyle = '#35d07f'; g.fillRect(60, 420, (W - 120) * Math.min(1, done / total), 16);
    g.fillStyle = '#8fb8d8'; g.font = `400 29px ${FONT}`;
    const fresh = performance.now() - stream.lastArrive < 1500;
    g.fillStyle = fresh ? '#8fb8d8' : '#ffb3b3';
    const heard = test ? (rng.filling ? rng.filling.maps(rng.phase) : 0) : (bg.data ? bg.data.maps : 0);
    if (fresh) g.fillText(`${heard} maps heard so far.`, 60, 456, W - 120);
    else wrapText(g, streamLine().text, 60, 456, W - 120, 36);
  }

  if (state === 'show' && reg) {
    g.fillStyle = '#9fe0c0'; g.font = `400 30px ${FONT}`;
    g.fillText(`Mic to wall ${fmt(reg.dist)} m, mic centre ${fmt(reg.mic[1])} m above floor, ${skewText()}`, 40, y, W - 80);
    y += 42;
    g.font = `500 32px ${FONT}`;
    const last = checks.slice(-4);
    const first = checks.length - last.length;
    last.forEach((c, k) => {
      g.fillStyle = c.pass ? '#7dffb5' : '#ff9db0';
      g.fillText(`${first + k + 1}. ${c.nearest.name}: ${fmt(c.d * 100, 1)} cm  ${c.pass ? 'PASS' : 'OVER'}  (off wall ${fmt(Math.abs(c.off) * 100, 1)} cm)`, 40, y, W - 80);
      y += 40;
    });
    if (!checks.length) { g.fillStyle = '#c8d3dd'; g.fillText(`Pass is ${fmt(TOL * 100, 0)} cm or less: the mark sits inside the white ring.`, 40, y, W - 80); }
  }

  if (state === 'live' && reg) {
    g.font = `400 30px ${FONT}`;
    const s = streamLine();
    g.fillStyle = s.ok ? '#9fe0c0' : '#ffb3b3';
    y = wrapText(g, s.text, 40, y, W - 80, 37) + 2;
    const b = backgroundLine();
    g.fillStyle = b.ok ? '#9fe0c0' : '#ffd166';
    y = wrapText(g, b.text, 40, y, W - 80, 37) + 2;
    if (!b.quiet) {                                  // with nothing above the background there is no hotspot to describe
      const h = hotspotLine();
      g.fillStyle = h.ok ? '#ffffff' : '#ffd166';
      y = wrapText(g, h.text, 40, y, W - 80, 37) + 2;
    }
    g.fillStyle = '#ffd166';
    for (const w of liveWarnings()) { if (y < H - 110) y = wrapText(g, w, 40, y, W - 80, 37) + 2; }
    g.font = `500 30px ${FONT}`;
    const last = y < H - 150 ? liveChecks.slice(-2) : (y < H - 110 ? liveChecks.slice(-1) : []);
    const first = liveChecks.length - last.length;
    last.forEach((c, k) => {
      g.fillStyle = c.pass ? '#7dffb5' : '#ff9db0';
      g.fillText(`${first + k + 1}. ${c.near ? 'Hotspot' : 'Beam passes'} ${fmt(c.d * 100, 0)} cm from the touched point (${fmt(c.deg, 1)} deg)  ${c.pass ? 'PASS' : 'OVER'}`, 40, y, W - 80);
      y += 38;
    });
    if (!liveChecks.length && y < H - 96) {
      g.fillStyle = '#c8d3dd'; g.font = `400 28px ${FONT}`;
      g.fillText(`Pass is ${fmt(PASS_DEG, 0)} deg or less: the point sits inside the white ring. Mic to front wall ${fmt(reg.dist)} m.`, 40, y, W - 80);
    }
  }

  const shown = message || (notice && now < notice.until ? notice.text : '');
  if (shown) {
    g.font = `500 32px ${FONT}`;
    g.fillStyle = 'rgba(12,16,22,0.94)'; g.fillRect(30, H - 172, W - 60, 106);
    g.fillStyle = message ? '#ffb3b3' : '#ffd166';
    wrapText(g, shown, 40, H - 166, W - 80, 40);
  }

  // bottom line: while a press is held, what letting go will do. Otherwise what the dot is doing.
  g.font = `400 28px ${FONT}`;
  const held = press ? now - press.t0 : 0;
  // (at the first question holding does nothing special: there is no bar to draw)
  if (held > 0.25 * HOLD_MS && holdAction(HOLD_MS)) {
    const first = holdAction(HOLD_MS), second = holdAction(2 * HOLD_MS);
    const twoStage = first !== second;
    const f = Math.min(1, held / (twoStage ? 2 * HOLD_MS : HOLD_MS));
    g.fillStyle = 'rgba(255,255,255,0.15)'; g.fillRect(40, H - 62, W - 80, 10);
    g.fillStyle = '#ffd166'; g.fillRect(40, H - 62, (W - 80) * f, 10);
    if (twoStage) { g.fillStyle = '#ffffff'; g.fillRect(40 + (W - 80) / 2 - 2, H - 68, 4, 22); }
    const act = holdAction(held);
    let text;
    if (!act) text = `Keep holding to ${HOLD_WORDS[first]()}. Let go now to carry on.`;
    else if (twoStage && act === first) text = `Let go now: ${HOLD_WORDS[first]()}. Keep holding: ${HOLD_WORDS[second]()}.`;
    else text = `Let go now: ${HOLD_WORDS[act]()}.`;
    g.fillStyle = '#ffd166';
    g.fillText(text, 40, H - 44, W - 80);
  } else if (state === 'bgReady' || state === 'bgListen' || ROOM_STEPS.includes(state) || RANGE_STEPS.includes(state) || state === 'ask' || state === 'limitAsk') {
    g.fillStyle = '#8fb8d8';
    g.fillText(state === 'bgListen' ? 'To stop listening, hold a pinch for 2 seconds.'
      : state === 'rangeListen' ? 'To stop the noise test, hold a pinch for 2 seconds.'
      : state === 'roomCheck' ? 'To carry on without waiting, hold a pinch for 2 seconds.'
      : (state === 'ask' || state === 'limitAsk') ? `No point is taken in this step. The ${usingController() ? 'trigger you pull' : 'hand you pinch with'} is the answer.`
      : 'No point is taken in this step: pinch with either hand.', 40, H - 44, W - 80);
  } else {
    const d = dotLine();
    g.fillStyle = d.colour;
    g.fillText(d.text, 40, H - 44, W - 80);
  }
  panelTex.needsUpdate = true;
}

// Where the panel is in the head's view: degrees right of the middle, and degrees above it.
function panelView() {
  if (!panel || !camera) return null;
  const camPos = new THREE.Vector3(), q = new THREE.Quaternion();
  camera.getWorldPosition(camPos); camera.getWorldQuaternion(q);
  const v = panel.position.clone().sub(camPos).applyQuaternion(q.invert());
  return {
    side: Math.atan2(v.x, -v.z) * 180 / Math.PI,
    up: Math.atan2(v.y, Math.hypot(v.x, v.z)) * 180 / Math.PI,
    dist: v.length(), following: panelFollowing,
  };
}

// The panel floats straight ahead of the head, just above the middle of the view. It stays put
// while the head moves a little, so the words do not swim, and glides back as soon as it is
// more than PANEL_FREE_DEG from its place. Until 0.2.0 it sat 32 degrees to one side and only
// moved once it was 37 degrees further off, which on the headset left it out of view.
function updatePanel(dt) {
  const camPos = tmpA, fwd = tmpB;
  camera.getWorldPosition(camPos);
  camera.getWorldDirection(fwd);
  const head = [camPos.x, camPos.y, camPos.z];
  const t = panelTarget(head, [fwd.x, fwd.y, fwd.z], { upDeg: PANEL_UP_DEG, dist: PANEL_DIST, lastHeading: panelHeading });
  panelHeading = t.heading;
  if (!panelPlaced) { panel.position.set(t.p[0], t.p[1], t.p[2]); panelPlaced = true; panelFollowing = false; }
  const at = [panel.position.x, panel.position.y, panel.position.z];
  const off = angleSeen(head, at, t.p), dist = Math.hypot(at[0] - head[0], at[1] - head[1], at[2] - head[2]);
  if (off > PANEL_FREE_DEG || Math.abs(dist - PANEL_DIST) > 0.2) panelFollowing = true;
  if (panelFollowing) {
    const p = panelStep(head, at, t.p, 1 - Math.exp(-dt * 7));
    panel.position.set(p[0], p[1], p[2]);
    if (angleSeen(head, p, t.p) < 1 && Math.abs(Math.hypot(p[0] - head[0], p[1] - head[1], p[2] - head[2]) - PANEL_DIST) < 0.02) panelFollowing = false;
  }
  panel.lookAt(camPos);
}

/* ------------------------------------------------------------ frame loop */

function frame(time, xrFrame) {
  try {
    const now = performance.now();
    const dt = lastFrameT ? Math.min(0.1, (now - lastFrameT) / 1000) : 0.016;
    if (lastFrameT) frameMs += 0.1 * (Math.min(500, now - lastFrameT) - frameMs);
    lastFrameT = now;
    if (renderer.xr.isPresenting) {
      trackProbe(now);
      updatePanel(dt);
      camera.getWorldPosition(tmpA);
      for (const g of markers.children) for (const o of g.children) if (o.userData.billboard) o.lookAt(tmpA);
    }
    // The room scan is an extra: if reading it ever fails, carry on without it.
    try { readRoom(xrFrame, now); roomStep(now); } catch (err) {
      room.feature = false; room.fake = null; room.scanned = []; room.note = `reading the scan failed: ${err && err.message ? err.message : err}`;
      if (ROOM_STEPS.includes(state)) state = 'micTop';
      if (reg && runMode === 'live' && live.marker) buildRoom();
      message = 'The room scan could not be read. Carrying on with the front wall, the floor and the dome.';
      panelDirty = true;
    }
    if (state === 'bgListen') {
      if (now - bg.t0 >= LISTEN_LEAD_MS + BG_SECONDS * 1000) finishListen();
      else if (now - lastPanelDraw > 200) panelDirty = true;      // the countdown
    }
    rangeStep(now);
    if (state === 'rangeListen' && now - lastPanelDraw > 200) panelDirty = true;       // the countdown
    // the preview has no hands to pinch with: it starts the listens by itself
    if (SIM && !activeRef() && !bg.skipped && stream.map && stream.map.scale && now - stream.lastArrive < 1000) {
      if (state === 'bgReady') startListen();
      else if (state === 'rangeReady') startRange();
    }
    if (SIM && state === 'rangeWait' && now - rng.waitT0 > 400) listenRange();
    if (live.marker) updateLiveMarker();
    if ((state === 'live' || state === 'bgReady' || state === 'rangeReady' || state === 'rangeWait' || state === 'ask' || state === 'limitAsk' || ROOM_STEPS.includes(state))
      && now - lastPanelDraw > 500) panelDirty = true;     // keep the stream line current
    if (press && now - lastPanelDraw > 80) panelDirty = true;
    if (flash && now >= flash.until) { flash = null; panelDirty = true; }
    if (notice && now >= notice.until) { notice = null; panelDirty = true; }
    if (panelDirty) { drawPanel(now); panelDirty = false; lastPanelDraw = now; }
    renderer.render(scene, camera);
  } catch (err) {
    reportError(err);
  }
}

/* --------------------------------------------------------------- results */

function resultsText() {
  if (!reg) return '';
  const L = [];
  const live_ = runMode === 'live';
  L.push(`ESpheraVision Quest ${live_ ? 'live map (Phase 6a Step 2, whole room Phase 6b, one wall and noise test section 16)' : 'registration test (Phase 6a Step 1)'}, page v${VERSION}`);
  L.push(`When: ${new Date().toString()}`);
  L.push(`Settings: mic top to centre ${fmt(MIC_RADIUS * 100, 1)} cm, pass radius ${fmt(TOL * 100, 1)} cm, tip offset ${fmt(TIP * 100, 1)} cm, probe hand ${PROBE}`);
  L.push(`Mic centre above floor: ${fmt(reg.mic[1], 3)} m`);
  L.push(`Mic to wall: ${fmt(reg.dist, 3)} m`);
  L.push(`Mic facing: ${skewText()} (${fmt(reg.skewDeg, 2)} deg, positive = left)`);
  L.push(`Second wall point was ${fmt(reg.secondSpan, 2)} m from mark C`);
  if (!live_) {
    L.push('Test spots on the wall (x = metres right of mark C, h = metres above floor):');
    for (const s of spots) L.push(`  ${s.name}: x ${fmt(s.x, 3)}, h ${fmt(s.h, 3)}`);
    L.push(`Checks (${checks.length}):`);
    checks.forEach((c, k) => {
      L.push(`  ${k + 1}. nearest ${c.nearest.name}: ${fmt(c.d * 100, 1)} cm ${c.pass ? 'PASS' : 'OVER'}, off wall plane ${fmt(c.off * 100, 1)} cm, seen from mic az ${fmt(c.az, 1)} el ${fmt(c.el, 1)} deg, probe ${c.probe}`);
    });
  } else {
    const s = streamInfo();
    L.push(`Map: ${s.demo ? 'demo made by the page' : (s.helper && s.helper.demo ? 'demo made by the helper' : 'from the plug-in' + (s.mode ? ', ' + s.mode : ''))}, ${stream.frames} maps received, ${fmt(s.rate, 1)} a second at the end`);
    L.push(`Age of a map when it reached the headset (helper to page): ${s.delayMs === null ? 'not measured' : fmt(Math.max(0, s.delayMs), 0) + ' ms (middle of the last 15)'}${s.rttMs === null ? '' : ', network round trip ' + fmt(s.rttMs, 0) + ' ms'}`);
    L.push(`View: ${view === 'wall' ? `one wall (the wall taken by touch, ${fmt(2 * WALL_HALF_WIDTH, 1)} m wide and ${fmt(WALL_TOP, 1)} m high; only directions that land on it are drawn and searched)` : '360 room'}`);
    L.push(`Display: values below ${fmt(FLOOR, 2)} not drawn, pass mark ${fmt(PASS_DEG, 1)} deg`);
    L.push(`Drawn on: ${roomLine().text}. ${fmt(room.share * 100, 0)} % of all directions from the mic meet a surface${room.dome ? `; the rest are on a dome of ${fmt(room.reach, 1)} m radius round the mic` : ''}.${!room.scanned.length && room.note ? ` No room scan: ${room.note}.` : ''}`);
    if (room.seen) L.push(`Headset's scan of the room: ${room.seen} planes (${room.labels}). Walls, floor and ceiling are used, furniture is not.`);
    L.push(`Drawing: ${fmt(frameMs, 0)} ms a frame at the end (14 ms is 72 a second).`);
    if (rng.set && rng.result) {
      const r = rng.result, t = rng.test;
      const where = view === 'wall' ? 'on the wall' : 'anywhere';
      L.push(`Noise test (noise on, off, on again; ${fmt(ONOFF_SECONDS, 0)} s each; ${r.maps.join(', ')} maps; ${MAP_MODES[rng.mode] || 'mode ' + rng.mode}): `
        + (r.found
          ? `range ${fmt(r.rangeDb, 2)} dB at its strongest ${where} (${dirText(rng.where.az, rng.where.el)}, seen from the red dot). The noise is ${fmt(Math.abs(r.leakDb), 1)} dB ${r.leakDb >= 0 ? 'above' : 'under'} the background there. ON and ON again differ by ${fmt(Math.abs(r.repeatDb), 2)} dB there.`
          : `no difference found ${where} between noise on and noise off. Largest seen: ${r.bestDb === null ? 'n/a' : fmt(r.bestDb, 2) + ' dB'}, which is within what the listens disagree by.${r.reversed ? ' The room was louder in the OFF listen than in the ON listens: the noise may have been on and off the other way round.' : ''}`));
      L.push(`Noise test, what it could see: a range down to ${fmt(r.limitDb, 2)} dB (${fmt(K_SIGMA, 1)} times its own uncertainty). A quarter of a listen (${fmt(t.blockSeconds, 1)} s) typically differed from the average by ${fmt(r.scatterDb, 2)} dB. ${fmt(r.share * 100, 0)} % of ${view === 'wall' ? 'the wall' : 'all directions'} showed a difference.`);
      if (view === 'wall') L.push(`Noise test, off the wall: ${rng.outside ? `a difference was also found off the wall, range ${fmt(rng.outside.rangeDb, 2)} dB at ${dirText(rng.outside.az, rng.outside.el)}` : 'no difference found off the wall'}.`);
      L.push(`Live map after the test: drawn where the level is above the noise-off level by more than ${fmt(K_SIGMA, 1)} times its unsteadiness. Averaged over ${tauWords(rng.tau)} (${rng.auto ? 'picked by the page from the range' : 'set in the address'}).`
        + (rng.driftDb === null ? '' : ` Background at the end: ${rng.driftDb >= 0 ? '+' : '-'}${fmt(Math.abs(rng.driftDb), 2)} dB against the test, in the directions where the test found nothing.`));
    } else if (bg.set && bg.info) {
      L.push(`Background limit: set from a ${fmt(BG_SECONDS, 0)} s listen (${bg.info.maps} maps, ${MAP_MODES[bg.mode] || 'mode ' + bg.mode}). A direction is drawn only above its loudest background + ${fmt(GATE_DB, 1)} dB. Levels averaged over ${fmt(SMOOTH_S, 2)} s.`);
      L.push(`Background: ${bg.info.spreadDb === null ? 'evenness not known' : 'loudest direction ' + fmt(bg.info.spreadDb, 1) + ' dB above the quietest'}${LEVEL_MODES.has(bg.mode) ? '' : '. In this map mode the values are not sound levels'}.`);
    } else {
      L.push(`Background limit: not used (${bg.why === 'no-levels' ? 'the plug-in sent no levels: needs ESpheraVision 0.3.0 or later' : bg.skipped ? 'no test and no background step: the map always shows its loudest spot' : 'not set'}).`);
    }
    L.push(`Hotspot checks (${liveChecks.length}). x = metres right of mark C (front wall only), h = metres above floor:`);
    liveChecks.forEach((c, k) => {
      const db = c.overDb === null || c.overDb === undefined ? '' : `; hotspot ${fmt(c.overDb, 1)} dB above the background`;
      if (c.front && c.near) {
        L.push(`  ${k + 1}. touched x ${fmt(c.x, 3)}, h ${fmt(c.h, 3)}; hotspot x ${fmt(c.peakX, 3)}, h ${fmt(c.peakH, 3)}; apart ${fmt(c.d * 100, 1)} cm = ${fmt(c.deg, 2)} deg from the mic, ${c.pass ? 'PASS' : 'OVER'}${db}; touched point off wall plane ${fmt(c.off * 100, 1)} cm; probe ${c.probe}`);
      } else {
        const what = c.where === 'dome' ? 'the dome (no surface known there)' : whereWords(c.where, c.peakAz);
        L.push(`  ${k + 1}. hotspot on ${what}, ${dirText(c.peakAz, c.peakEl)}, ${fmt(c.peakRange, 2)} m from the mic; touched point ${dirText(c.az, c.el)}, ${fmt(c.range, 2)} m from the mic, h ${fmt(c.h, 3)}; `
          + (c.near ? `apart on the surface ${fmt(c.d * 100, 1)} cm` : `the line from the mic to the hotspot passes ${fmt(c.d * 100, 1)} cm from the touched point`)
          + ` = ${fmt(c.deg, 2)} deg from the mic, ${c.pass ? 'PASS' : 'OVER'}${db}; probe ${c.probe}`);
      }
    });
  }
  return L.join('\n');
}

function saveResults() {
  const text = resultsText();
  try { localStorage.setItem(runMode === 'live' ? 'esv-quest-step2-last' : 'esv-quest-step1-last', text); } catch (e) { /* storage can be unavailable */ }
  showResults(text);
}

function showResults(text) {
  const box = $('results'), wrap = $('resultsWrap');
  if (!box || !wrap) return;
  box.textContent = text || '';
  wrap.hidden = !text;
}

/* ----------------------------------------------------------------- start */

async function startSeeThrough(mode) {
  try {
    runMode = mode;
    initRenderer();
    if (BEEP && !audio) {                     // made here, inside the button press, so the browser allows sound
      try { const AC = window.AudioContext || window.webkitAudioContext; if (AC) audio = new AC(); } catch (e) { audio = null; }
    }
    if (mode === 'live') connectStream();
    setStatus('Starting see-through mode...');
    // The room scan is asked for in the live map only, and only as an extra: the session starts without it.
    const wantRoom = mode === 'live' && ROOM;
    const session = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['local-floor'],
      optionalFeatures: wantRoom ? ['hand-tracking', 'plane-detection'] : ['hand-tracking'],
    });
    renderer.xr.setReferenceSpaceType('local-floor');
    await renderer.xr.setSession(session);
    const given = session.enabledFeatures;          // not in every browser: without it, the first frame tells
    room.feature = wantRoom && (given ? Array.from(given).includes('plane-detection') : true);
    room.canCapture = room.feature && typeof session.initiateRoomCapture === 'function';
    room.asked = false; room.scanned = []; room.seen = 0; room.labels = ''; room.lastRead = -1e9;
    room.note = !ROOM ? 'turned off (?room=0)' : (wantRoom && !room.feature ? 'the headset did not give this page its room scan' : '');
    session.addEventListener('end', () => {
      renderer.setAnimationLoop(null);
      if (reg) saveResults();
      state = 'idle'; press = null; panelPlaced = false; panelHeading = null; probeBuf.length = 0;
      room.feature = false; room.canCapture = false;
      document.body.classList.remove('presenting');
      setStatus('See-through mode ended. Results are below.');
    });
    document.body.classList.add('presenting');
    view = VIEW_PRESET || 'room';
    restart();
    // first: one wall or 360 room? Then, for the room: is there a scan of it?
    if (mode === 'live' && !VIEW_PRESET) state = 'ask'; else enterSetUp();
    renderer.setAnimationLoop(frame);
    setStatus('See-through mode is running in the headset.');
  } catch (err) {
    reportError(err);
  }
}

function startPreview(mode) {
  // Preview: made-up points, no headset. Checks the drawing and the maths only.
  runMode = mode;
  initRenderer();
  if (mode === 'live') connectStream();
  document.body.classList.add('presenting', 'sim');
  scene.background = new THREE.Color(0x1c2128);
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(6, 2.7), new THREE.MeshBasicMaterial({ color: 0x3a424d }));
  wall.position.set(0, 1.35, -1.52); scene.add(wall);
  const floor = new THREE.GridHelper(6, 12, 0x566170, 0x39424d); scene.add(floor);
  const framePreview = () => {
    // far enough back that both 30 deg spots fit across the screen, whatever its shape
    const aspect = window.innerWidth / window.innerHeight;
    const back = Math.max(2.7, 1.2 / (Math.tan(camera.fov * Math.PI / 360) * aspect));
    camera.position.set(0.3, 1.6, -1.5 + back);
    camera.lookAt(0, 1.45, -1.5);
    panel.position.set(0.3, 1.09, -1.5 + back - 1.0); panel.lookAt(camera.position); panelPlaced = true;
  };
  framePreview();
  window.addEventListener('resize', framePreview);
  if (mode === 'live' && query.has('simroom')) {
    // a made-up scan: a room 4.4 m wide, 4 m deep, 2.6 m high, its front wall 2 cm behind the touched one
    room.fake = boxRoom([-2.2, 0, -1.52], [2.2, 2.6, 2.5]);
    const box = new THREE.Box3(new THREE.Vector3(-2.2, 0, -1.52), new THREE.Vector3(2.2, 2.6, 2.5));
    scene.add(new THREE.Box3Helper(box, 0x566170));
    readRoom(null, performance.now());
  }
  restart();
  confirm([0, 1.55, 0]);                    // mic top
  confirm([0.0, 1.5, -1.5]);                // mark C
  confirm([1.1, 1.0, -1.5]);                // second wall point
  probeKind = 'right fingertip (preview)';
  if (mode !== 'live') {
    confirm([-0.846, 1.51, -1.495]);        // 2.2 cm from the 30 deg left spot
    confirm([0.93, 1.5, -1.5]);             // 6.4 cm from the 30 deg right spot
  }
  renderer.setAnimationLoop(frame);
  setStatus(mode === 'live'
    ? 'Preview of the live map with made-up registration points. Open this page in the Meta Quest browser for the real thing.'
    : 'Preview with made-up points. Open this page in the Meta Quest browser for the real test.');
}

function detectHelper() {
  // The helper program adds this line to the page when it serves it. A plain web host (GitHub Pages) does not.
  return !!document.querySelector('meta[name="esv-helper"]');
}

function setUpAddressBox() {
  // On the public page: type the computer's address once, and it is remembered for next time.
  const box = $('pcAddress'), go = $('openLive');
  if (!box || !go) return;
  try { box.value = localStorage.getItem('esv-quest-pc-address') || ''; } catch (e) { /* ignore */ }
  go.addEventListener('click', () => {
    const m = /^\s*(?:https?:\/\/)?(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{2,5}))?\/?\s*$/.exec(box.value);
    if (!m) { $('addressNote').textContent = 'Type the numbers shown in the helper window, for example 192.168.1.23'; return; }
    try { localStorage.setItem('esv-quest-pc-address', m[1]); } catch (e) { /* ignore */ }
    // The helper answers plain http on 8080 and forwards to its https address.
    location.href = m[2] && m[2] !== '8080' ? `https://${m[1]}:${m[2]}/` : `http://${m[1]}:8080/`;
  });
}

async function boot() {
  $('version').textContent = `Page v${VERSION}, ${BUILD}`;
  try {
    showResults(localStorage.getItem('esv-quest-step2-last') || localStorage.getItem('esv-quest-step1-last') || '');
  } catch (e) { /* ignore */ }
  $('copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('results').textContent); $('copy').textContent = 'Copied'; }
    catch (e) { $('copy').textContent = 'Copy failed: select the text by hand'; }
  });
  setUpAddressBox();

  helperPresent = DEMO ? false : detectHelper();
  const liveAvailable = helperPresent || DEMO;
  document.body.classList.toggle('has-live', liveAvailable);
  document.body.classList.toggle('no-live', !liveAvailable);
  if (SIM) { startPreview(liveAvailable && !query.has('test') ? 'live' : 'test'); return; }

  const btn = $('start'), btnLive = $('startLive');
  let supported = false;
  if (navigator.xr && navigator.xr.isSessionSupported) {
    try { supported = await navigator.xr.isSessionSupported('immersive-ar'); } catch (e) { supported = false; }
  }
  if (liveAvailable) { connectStream(); refreshPageStatus(); }       // so the page shows whether maps are arriving before the headset view starts
  if (supported) {
    btn.disabled = false;
    btn.addEventListener('click', () => startSeeThrough('test'));
    if (btnLive) {
      btnLive.disabled = !liveAvailable;
      btnLive.addEventListener('click', () => startSeeThrough('live'));
    }
    setStatus(liveAvailable
      ? 'Ready. Press Start live map, then allow the browser to enter see-through mode.'
      : 'Ready. Press Start, then allow the browser to enter see-through mode.');
  } else {
    btn.disabled = true;
    if (btnLive) btnLive.disabled = true;
    setStatus(window.isSecureContext
      ? 'This browser has no see-through (immersive-ar) mode. Open this page in the Meta Quest browser.'
      : 'This page must be opened over https for see-through mode.', true);
  }
}

boot();

// Used by the automated tests (quest/tests) to read the state.
window.__esv = {
  get state() { return state; }, get mode() { return runMode; }, get reg() { return reg; }, get spots() { return spots; },
  get checks() { return checks; }, get liveChecks() { return liveChecks; },
  get probeKind() { return probeKind; }, get message() { return message || (notice ? notice.text : ''); },
  get probeReady() { return probeReady; }, get frameMs() { return frameMs; }, get flash() { return flash ? flash.text : ''; },
  get panel() { return panelView(); }, panelImage() { drawPanel(performance.now()); return panelCanvas.toDataURL('image/png'); }, get panelText() { const t = stepText(); return [t.title, ...t.lines, ...(t.boxes || []).map((b) => `${b.head}: ${b.text} ${b.how}`), ...(t.notes || [])].join(' | '); },
  get peak() { return live.peak; }, get peakAll() { return live.peakAll; },
  get stream() { return streamInfo(); }, get helperPresent() { return helperPresent; },
  get markerVisible() { return !!(live.marker && live.marker.visible); },
  get background() {
    return { set: bg.set, maps: bg.data ? bg.data.maps : 0, mode: bg.mode, why: bg.why, skipped: bg.skipped,
      open: !!(bg.gate && bg.gate.open), above: bg.gate ? bg.gate.above : 0, overDb: overBackgroundDb(),
      line: backgroundLine().text, seconds: BG_SECONDS, gateDb: GATE_DB, spreadDb: bg.info ? bg.info.spreadDb : null };
  },
  get view() { return view; },
  // the noise test: where it has got to, and what it found
  get range() {
    const r = rng.result;
    return { set: rng.set, phase: rng.phase, listening: state === 'rangeListen', maps: rng.filling ? [0, 1, 2].map((p) => rng.filling.maps(p)) : (r ? r.maps : []),
      found: !!(r && r.found), rangeDb: r ? r.rangeDb : null, leakDb: r ? r.leakDb : null, limitDb: r ? r.limitDb : null,
      repeatDb: r ? r.repeatDb : null, scatterDb: r ? r.scatterDb : null, share: r ? r.share : null, above: r ? r.above : 0,
      tau: rng.tau, auto: rng.auto, where: rng.where, outside: rng.outside, driftDb: rng.driftDb, driftWarning: driftWarning(),
      seconds: ONOFF_SECONDS, k: K_SIGMA, kind: activeRef() ? activeRef().kind : 'none' };
  },
  get off() { return live.off; },
  get warnings() { return liveWarnings(); },
  get modeNote() { return modeNote(); },
  get maskCells() { let n = 0; if (live.mask) for (const v of live.mask) n += v; return n; },
  get room() {
    return { feature: room.feature, canCapture: room.canCapture, asked: room.asked, seen: room.seen, scanned: room.scanned.length,
      surfaces: room.surfaces.map((s) => s.label), meshes: room.meshes.length, dome: !!room.dome, share: room.share,
      wallKept: room.wallKept, reach: room.reach, line: roomLine().text, note: room.note, labels: room.labels,
      beam: !!(live.beam && live.beam.visible) };
  },
  // For the tests and the preview: a made-up scan (a list of room.js surfaces, or null for none).
  setRoom(list) { room.fake = list; room.lastRead = -1e9; if (!list) { room.scanned = []; if (reg && live.marker) { buildRoom(); if (stream.map) onMap(stream.map, false); } } },
  boxRoom,
  get hotspotLine() { return hotspotLine().text; },
  // Preview only: move the camera.
  lookFrom(pos, at) { camera.position.set(pos[0], pos[1], pos[2]); camera.lookAt(at[0], at[1], at[2]); camera.updateMatrixWorld(true); },
  demo,                                         // the page's made-up map: demo.on, demo.db, demo.fan, demo.at
  // For the tests: makes this page deaf to the helper, the way a dead connection is, without closing it.
  testStall() { if (stream.ws) { stream.ws.onmessage = null; stream.lastHeard = performance.now(); } },
  get streamLine() { return streamLine().text; },
  holdText(ms) { const a = holdAction(ms); return a ? HOLD_WORDS[a]() : ''; },
  resultsText,
  // Colour drawn at a point in the room, [r, g, b, a] 0..255. Preview only (one flat screen).
  pixelAt(point) {
    const ndc = V(point).project(camera);
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const x = Math.round((ndc.x * 0.5 + 0.5) * (size.x - 1)), y = Math.round((ndc.y * 0.5 + 0.5) * (size.y - 1));
    updateLiveMarker();
    renderer.render(scene, camera);
    const gl = renderer.getContext(), px = new Uint8Array(4);
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return [...px];
  },
};
