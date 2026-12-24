/*
 * ESpheraVision, Quest see-through viewer. Roadmap Phase 6a, Step 1: registration test.
 *
 * What this page does
 *   1. Opens the Quest browser's see-through mode (WebXR "immersive-ar"). The page only
 *      draws on a transparent background. The headset supplies the view of the room.
 *   2. Registers the ZM-1 in the room from three touched points (see geometry.js).
 *   3. Draws four test spots on the wall at known map directions and lets the user
 *      touch taped marks to read the error in centimetres.
 *
 * No plug-in, no audio and no network link are involved in Step 1.
 *
 * Controls
 *   Blue dot  = the measuring point: right index fingertip, or the front of the right
 *               controller (the origin of its pointing ray). "?probe=left" swaps hands.
 *   Confirm   = pull a trigger or pinch, either hand. The point is the average of the
 *               blue dot over the 0.3 s before the press, so the press itself does not move it.
 *   Start again = hold the trigger or pinch for 1.5 s.
 *
 * URL options
 *   ?r=0.05     distance in metres from the top of the mic to its centre
 *   ?tol=0.04   pass radius in metres
 *   ?tip=0.00   moves the controller's blue dot forward along its ray, metres
 *   ?probe=left use the left hand or controller as the measuring point
 *   ?sim        preview with made-up points, no headset needed
 */
import * as THREE from './vendor/three/three.module.min.js';
import { register, testSpots, checkPoint } from './geometry.js';

const VERSION = '0.1.0';
const BUILD = '24 Dec 2026';

const query = new URLSearchParams(location.search);
const numParam = (k, d) => { const v = parseFloat(query.get(k)); return Number.isFinite(v) ? v : d; };
const MIC_RADIUS = numParam('r', 0.05);
const TOL = numParam('tol', 0.04);
const TIP = numParam('tip', 0.0);
const PROBE = query.get('probe') === 'left' ? 'left' : 'right';
const SIM = query.has('sim');
const HOLD_MS = 1500;
const PANEL_SIDE_RAD = 32 * Math.PI / 180;

const $ = (id) => document.getElementById(id);
const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const fmt = (x, n = 2) => (Number.isFinite(x) ? x.toFixed(n) : 'n/a');

/* ------------------------------------------------------------------ state */

let renderer, scene, camera;
let state = 'idle';            // idle | micTop | wallAhead | wallSecond | show
let pts = {};                  // touched points, plain [x, y, z]
let reg = null;                // result of geometry.register
let spots = [];                // result of geometry.testSpots
let checks = [];               // results of geometry.checkPoint
let message = '';              // one-line notice on the panel
let probeKind = 'none';        // what the blue dot is attached to
let press = null;              // { t0, i, snap }
let panelDirty = true;
let lastPanelDraw = 0;

const controllers = [], hands = [], inputInfo = [null, null];
const probeBuf = [];           // recent blue dot positions, { t, p: Vector3 }
const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpC = new THREE.Vector3();

let probeDot, markers, wallGroup, panel, panelCanvas, panelTex;
let panelPlaced = false, panelFollowing = false;
let lastFrameT = 0;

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
  probeDot.add(new THREE.Mesh(new THREE.SphereGeometry(0.004, 16, 12), new THREE.MeshBasicMaterial({ color: 0x00e5ff })));
  probeDot.add(new THREE.Mesh(new THREE.SphereGeometry(0.012, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.3, depthWrite: false })));
  probeDot.visible = false;
  scene.add(probeDot);

  markers = new THREE.Group(); scene.add(markers);
  wallGroup = new THREE.Group(); scene.add(wallGroup);

  // instruction panel
  panelCanvas = document.createElement('canvas');
  panelCanvas.width = 1024; panelCanvas.height = 640;
  panelTex = new THREE.CanvasTexture(panelCanvas);
  panelTex.colorSpace = THREE.SRGBColorSpace;
  panel = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.275),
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

function trackProbe(now) {
  const kind = probePosition(tmpA);
  if (kind) {
    probeDot.position.copy(tmpA);
    probeDot.visible = true;
    probeBuf.push({ t: now, p: tmpA.clone() });
  } else {
    probeDot.visible = false;
  }
  while (probeBuf.length && now - probeBuf[0].t > 600) probeBuf.shift();
  const k = kind || 'none';
  if (k !== probeKind) { probeKind = k; panelDirty = true; }
}

// Average of the blue dot over the 0.3 s before the press (skipping the last 60 ms).
function snapshotProbe(now) {
  const sum = new THREE.Vector3(); let n = 0;
  for (const e of probeBuf) {
    const age = now - e.t;
    if (age >= 60 && age <= 300) { sum.add(e.p); n++; }
  }
  if (n > 0) return sum.multiplyScalar(1 / n);
  if (probeBuf.length && now - probeBuf[probeBuf.length - 1].t < 300) return probeBuf[probeBuf.length - 1].p.clone();
  return null;
}

/* ------------------------------------------------------ confirm and hold */

function onSelectStart(i) {
  if (press || state === 'idle') return;
  const now = performance.now();
  press = { t0: now, i, snap: snapshotProbe(now) };
}

function onSelectEnd(i) {
  if (!press || press.i !== i) return;
  const held = performance.now() - press.t0;
  const snap = press.snap;
  press = null;
  panelDirty = true;
  if (held >= HOLD_MS) { restart(); return; }
  if (!snap) { message = 'No hand or controller seen. Hold it in view and try again.'; return; }
  confirm([snap.x, snap.y, snap.z]);
}

function confirm(p) {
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
      reg = r; spots = testSpots(reg); checks = [];
      addMarker(p, 'wall');
      buildWall();
      state = 'show';
      saveResults();
    }
  } else if (state === 'show') {
    const c = checkPoint(reg, spots, p);
    c.pass = c.d <= TOL;
    c.probe = probeKind;
    checks.push(c);
    addCheckMarker(c, checks.length);
    saveResults();
  }
  panelDirty = true;
}

function restart() {
  pts = {}; reg = null; spots = []; checks = []; message = '';
  clearGroup(markers); clearGroup(wallGroup);
  state = 'micTop';
  panelDirty = true;
}

/* --------------------------------------------------------------- drawing */

function clearGroup(g) {
  while (g.children.length) {
    const o = g.children.pop();
    o.traverse((n) => {
      if (n.geometry) n.geometry.dispose();
      if (n.material) { if (n.material.map) n.material.map.dispose(); n.material.dispose(); }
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

function buildWall() {
  clearGroup(wallGroup);
  const quat = wallQuaternion();
  const n = V(reg.wall.n), right = V(reg.wall.right);
  const white = () => new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide });

  // faint 0.5 m grid on the wall, floor to 2.5 m, 2.5 m either side of the straight-ahead point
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

  // the mic as registered: 5 cm wire ball, and a thin line to the 0 deg spot
  const ball = new THREE.Mesh(new THREE.SphereGeometry(MIC_RADIUS, 16, 10),
    new THREE.MeshBasicMaterial({ color: 0x35d07f, wireframe: true, transparent: true, opacity: 0.6 }));
  ball.position.copy(V(reg.mic)); wallGroup.add(ball);
  if (spots.length) {
    const lg = new THREE.BufferGeometry().setFromPoints([V(reg.mic), V(spots[0].p)]);
    wallGroup.add(new THREE.Line(lg, new THREE.LineBasicMaterial({ color: 0x35d07f, transparent: true, opacity: 0.5 })));
  }
}

function addCheckMarker(c, index) {
  const g = new THREE.Group();
  g.position.copy(V(c.point)).addScaledVector(V(reg.wall.n), 0.006);
  g.quaternion.copy(wallQuaternion());
  const col = c.pass ? 0x35d07f : 0xff4d6d;
  const dot = new THREE.Mesh(new THREE.CircleGeometry(0.008, 24),
    new THREE.MeshBasicMaterial({ color: col, depthWrite: false, side: THREE.DoubleSide }));
  dot.renderOrder = 3; g.add(dot);
  const t = textPlane(`${index}: ${fmt(c.d * 100, 1)} cm`, { w: 0.15, h: 0.04, px: 60, color: c.pass ? '#7dffb5' : '#ff9db0' });
  t.position.set(0, -0.045, 0.001); g.add(t);
  wallGroup.add(g);
}

/* ----------------------------------------------------------------- panel */

const STEP_TEXT = {
  idle: ['', ''],
  micTop: ['1 of 3: the mic', 'Put the blue dot on the TOP of the ZM-1. Then pull a trigger or pinch.'],
  wallAhead: ['2 of 3: straight ahead', 'Put the blue dot on wall mark C, straight ahead of the red dot. Then pull a trigger or pinch.'],
  wallSecond: ['3 of 3: the wall', 'Put the blue dot on the same wall, about 1 m to one side. Then pull a trigger or pinch.'],
  show: ['Check the spots', 'Put the blue dot on each taped mark and pull a trigger or pinch. Hold for 2 s to start again.'],
};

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

function drawPanel(now) {
  const g = panelCanvas.getContext('2d');
  const W = panelCanvas.width, H = panelCanvas.height;
  g.clearRect(0, 0, W, H);
  g.fillStyle = 'rgba(12,16,22,0.86)'; roundRect(g, 0, 0, W, H, 36); g.fill();
  g.textAlign = 'left'; g.textBaseline = 'top';

  g.fillStyle = '#8fb8d8'; g.font = '500 30px system-ui, Arial, sans-serif';
  g.fillText('ESpheraVision registration test', 40, 28);
  g.textAlign = 'right'; g.fillText(`v${VERSION}`, W - 40, 28); g.textAlign = 'left';

  const [title, body] = STEP_TEXT[state] || STEP_TEXT.idle;
  g.fillStyle = '#ffffff'; g.font = '700 54px system-ui, Arial, sans-serif';
  g.fillText(title, 40, 78);
  g.font = '400 38px system-ui, Arial, sans-serif'; g.fillStyle = '#e8eef4';
  let y = wrapText(g, body, 40, 150, W - 80, 48) + 10;

  if (state === 'show' && reg) {
    g.fillStyle = '#9fe0c0'; g.font = '400 32px system-ui, Arial, sans-serif';
    g.fillText(`Mic to wall ${fmt(reg.dist)} m, mic centre ${fmt(reg.mic[1])} m above floor, ${skewText()}`, 40, y, W - 80);
    y += 46;
    g.font = '500 34px system-ui, Arial, sans-serif';
    const last = checks.slice(-4);
    const first = checks.length - last.length;
    last.forEach((c, k) => {
      g.fillStyle = c.pass ? '#7dffb5' : '#ff9db0';
      g.fillText(`${first + k + 1}. ${c.nearest.name}: ${fmt(c.d * 100, 1)} cm  ${c.pass ? 'PASS' : 'OVER'}  (off wall ${fmt(Math.abs(c.off) * 100, 1)} cm)`, 40, y, W - 80);
      y += 44;
    });
    if (!checks.length) { g.fillStyle = '#c8d3dd'; g.fillText(`Pass is ${fmt(TOL * 100, 0)} cm or less: the mark sits inside the white ring.`, 40, y, W - 80); }
  }

  if (message) {
    g.fillStyle = '#ffb3b3'; g.font = '500 34px system-ui, Arial, sans-serif';
    wrapText(g, message, 40, H - 150, W - 80, 42);
  }

  // hold-to-restart bar
  if (press) {
    const f = Math.min(1, (now - press.t0) / HOLD_MS);
    if (f > 0.25) {
      g.fillStyle = 'rgba(255,255,255,0.15)'; g.fillRect(40, H - 62, W - 80, 10);
      g.fillStyle = '#ffd166'; g.fillRect(40, H - 62, (W - 80) * f, 10);
    }
  }

  g.fillStyle = probeKind === 'none' ? '#ffb3b3' : '#8fb8d8';
  g.font = '400 28px system-ui, Arial, sans-serif';
  g.fillText(probeKind === 'none' ? 'Blue dot: no hand or controller seen' : `Blue dot: ${probeKind}`, 40, H - 44);
  panelTex.needsUpdate = true;
}

function updatePanel(dt) {
  const camPos = tmpA, flat = tmpB, target = tmpC;
  camera.getWorldPosition(camPos);
  camera.getWorldDirection(flat); flat.y = 0;
  if (flat.lengthSq() < 1e-6) return;
  flat.normalize();
  // Panel heading: 32 deg to the side opposite the measuring hand, so the panel never covers
  // the mic or the wall marks while the blue dot is being placed.
  const a = (PROBE === 'right' ? 1 : -1) * PANEL_SIDE_RAD, ca = Math.cos(a), sa = Math.sin(a);
  const hx = flat.x * ca + flat.z * sa, hz = -flat.x * sa + flat.z * ca;   // rotate about +Y, positive = left
  target.set(camPos.x + hx * 0.75, camPos.y - 0.2, camPos.z + hz * 0.75);
  if (!panelPlaced) { panel.position.copy(target); panelPlaced = true; }
  const dx = panel.position.x - camPos.x, dz = panel.position.z - camPos.z;
  const dist = Math.hypot(dx, dz);
  const cosA = dist > 1e-6 ? (dx * hx + dz * hz) / dist : 1;
  if (cosA < 0.8 || dist > 1.1 || dist < 0.35) panelFollowing = true;      // more than about 37 deg off, or too far or near
  if (panelFollowing) {
    panel.position.lerp(target, 1 - Math.exp(-dt * 5));
    if (panel.position.distanceTo(target) < 0.02) panelFollowing = false;
  }
  panel.lookAt(camPos);
}

/* ------------------------------------------------------------ frame loop */

function frame(time) {
  try {
    const now = performance.now();
    const dt = lastFrameT ? Math.min(0.1, (now - lastFrameT) / 1000) : 0.016;
    lastFrameT = now;
    if (renderer.xr.isPresenting) {
      trackProbe(now);
      updatePanel(dt);
      camera.getWorldPosition(tmpA);
      for (const g of markers.children) for (const o of g.children) if (o.userData.billboard) o.lookAt(tmpA);
    }
    if (press && now - lastPanelDraw > 80) panelDirty = true;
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
  L.push(`ESpheraVision Quest registration test (Phase 6a Step 1), page v${VERSION}`);
  L.push(`When: ${new Date().toString()}`);
  L.push(`Settings: mic top to centre ${fmt(MIC_RADIUS * 100, 1)} cm, pass radius ${fmt(TOL * 100, 1)} cm, tip offset ${fmt(TIP * 100, 1)} cm, probe hand ${PROBE}`);
  L.push(`Mic centre above floor: ${fmt(reg.mic[1], 3)} m`);
  L.push(`Mic to wall: ${fmt(reg.dist, 3)} m`);
  L.push(`Mic facing: ${skewText()} (${fmt(reg.skewDeg, 2)} deg, positive = left)`);
  L.push(`Second wall point was ${fmt(reg.secondSpan, 2)} m from mark C`);
  L.push('Test spots on the wall (x = metres right of mark C, h = metres above floor):');
  for (const s of spots) L.push(`  ${s.name}: x ${fmt(s.x, 3)}, h ${fmt(s.h, 3)}`);
  L.push(`Checks (${checks.length}):`);
  checks.forEach((c, k) => {
    L.push(`  ${k + 1}. nearest ${c.nearest.name}: ${fmt(c.d * 100, 1)} cm ${c.pass ? 'PASS' : 'OVER'}, off wall plane ${fmt(c.off * 100, 1)} cm, seen from mic az ${fmt(c.az, 1)} el ${fmt(c.el, 1)} deg, probe ${c.probe}`);
  });
  return L.join('\n');
}

function saveResults() {
  const text = resultsText();
  try { localStorage.setItem('esv-quest-step1-last', text); } catch (e) { /* storage can be unavailable */ }
  showResults(text);
}

function showResults(text) {
  const box = $('results'), wrap = $('resultsWrap');
  if (!box || !wrap) return;
  box.textContent = text || '';
  wrap.hidden = !text;
}

/* ----------------------------------------------------------------- start */

async function startSeeThrough() {
  try {
    initRenderer();
    setStatus('Starting see-through mode...');
    const session = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['local-floor'],
      optionalFeatures: ['hand-tracking'],
    });
    renderer.xr.setReferenceSpaceType('local-floor');
    await renderer.xr.setSession(session);
    session.addEventListener('end', () => {
      renderer.setAnimationLoop(null);
      state = 'idle'; press = null; panelPlaced = false; probeBuf.length = 0;
      document.body.classList.remove('presenting');
      setStatus('See-through mode ended. Results are below.');
    });
    document.body.classList.add('presenting');
    restart();
    renderer.setAnimationLoop(frame);
    setStatus('See-through mode is running in the headset.');
  } catch (err) {
    reportError(err);
  }
}

function startPreview() {
  // Preview: made-up points, no headset. Checks the drawing and the maths only.
  initRenderer();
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
    panel.position.set(0.3, 1.02, -1.5 + back - 1.0); panel.lookAt(camera.position); panelPlaced = true;
  };
  framePreview();
  window.addEventListener('resize', framePreview);
  restart();
  confirm([0, 1.55, 0]);                    // mic top
  confirm([0.0, 1.5, -1.5]);                // mark C
  confirm([1.1, 1.0, -1.5]);                // second wall point
  probeKind = 'right fingertip (preview)';
  confirm([-0.846, 1.51, -1.495]);          // 2.2 cm from the 30 deg left spot
  confirm([0.93, 1.5, -1.5]);               // 6.4 cm from the 30 deg right spot
  renderer.setAnimationLoop(frame);
  setStatus('Preview with made-up points. Open this page in the Meta Quest browser for the real test.');
}

async function boot() {
  $('version').textContent = `Page v${VERSION}, ${BUILD}`;
  try { showResults(localStorage.getItem('esv-quest-step1-last') || ''); } catch (e) { /* ignore */ }
  $('copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('results').textContent); $('copy').textContent = 'Copied'; }
    catch (e) { $('copy').textContent = 'Copy failed: select the text by hand'; }
  });
  if (SIM) { startPreview(); return; }
  const btn = $('start');
  let supported = false;
  if (navigator.xr && navigator.xr.isSessionSupported) {
    try { supported = await navigator.xr.isSessionSupported('immersive-ar'); } catch (e) { supported = false; }
  }
  if (supported) {
    btn.disabled = false;
    btn.addEventListener('click', startSeeThrough);
    setStatus('Ready. Press Start, then allow the browser to enter see-through mode.');
  } else {
    btn.disabled = true;
    setStatus(window.isSecureContext
      ? 'This browser has no see-through (immersive-ar) mode. Open this page in the Meta Quest browser.'
      : 'This page must be opened over https for see-through mode.', true);
  }
}

boot();

// Used by the automated test (quest/tests/xr-emulator.html) to read the state.
window.__esv = {
  get state() { return state; }, get reg() { return reg; }, get spots() { return spots; },
  get checks() { return checks; }, get probeKind() { return probeKind; }, get message() { return message; },
  resultsText,
};
