'use strict';

/* ════════ Tuned values ════════ */
const CFG = {
  // fog + breath
  fogStart: 0.06,
  blur: 18, bright: 1.18, tint: '221,241,240', white: 0.68,
  blobs: 8, blobEvery: 3, spreadX: 1.35, blobBlur: 0.72, reach: 0.34, blobAlpha: 0.42, below: 0.05,
  faceEase: 0.4, faceTimeoutMs: 1500, mouthOpenOn: 0.15, mouthOpenOff: 0.10,
  // procedural mist and water effects
  evapEnabled: true, evapRate: 0.027, // alpha removal per second at the warm centre
  dripsEnabled: true, maxDrips: 18, dripSpawnProb: 0.07,
  // breath detection
  thrOn: 0.0012, thrSpan: 0.008, floorDown: 0.05, floorUp: 0.0008, keyIgnoreMs: 300, warmFrames: 45,
  // drawing
  ease1: 0.45, penFollowMs: 28, handGraceMs: 160, releaseMs: 250, starEase: 0.55,
  pinchDown: 0.22, pinchUp: 0.38,
  // fist & palm wipe
  wipeMul: 1.6, palmWipeMul: 2.2, wipeAlpha: 0.36, maxStamps: 40, jump: 0.30,
};
const HANDS_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/';
const FACE_URL  = 'https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh@0.4.1633559619/';
const TAU = Math.PI * 2;

/* ════════ Elements & canvases ════════ */
const $ = id => document.getElementById(id);
const startEl = $('start'), stageEl = $('stage'), view = $('view'), video = $('cam');
const goBtn = $('go'), errEl = $('err'), noteEl = $('note');
const brushEl = $('brush'), hintEl = $('hint'), hudEl = $('hud'), fatalEl = $('fatal'), fatalMsgEl = $('fatal-msg');
const brushValEl = $('brush-val'), paletteEl = $('palette'), fogBtn = $('fog-btn'), evapBtn = $('evap-btn'), dripBtn = $('drip-btn'), clearBtn = $('clear-btn'), backBtn = $('back-btn');
const faceStatusEl = $('status-face'), audioStatusEl = $('status-audio'), modeStatusEl = $('status-mode'), breathMeterEl = $('breath-meter');
const helpBtn = $('help-btn'), helpPanel = $('help-panel');
const vctx = view.getContext('2d');

const fogC   = document.createElement('canvas');  // alpha mask: how much fog at each pixel (never shown directly)
const fctx   = fogC.getContext('2d');
const inkC   = document.createElement('canvas');  // colorful glass-marker ink layer
const ictx   = inkC.getContext('2d');
const frostC = document.createElement('canvas');  // blurred camera, masked by the fog canvas
const fr     = frostC.getContext('2d');
const smallC = document.createElement('canvas');  // low-res camera used to make the blur cheap
const sm     = smallC.getContext('2d');
const trackC = document.createElement('canvas'); // small input keeps model inference responsive
const trackCtx = trackC.getContext('2d');
const hasFilter = 'filter' in CanvasRenderingContext2D.prototype;  // Safari lacks ctx.filter
const grainC = document.createElement('canvas'); grainC.width = 96; grainC.height = 96;
const gctx = grainC.getContext('2d');
for (let i = 0; i < 420; i++) {
  gctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.045)' : 'rgba(205,228,232,0.035)';
  gctx.fillRect(Math.random() * 96, Math.random() * 96, 1.5, 1.5);
}
const grainPat = fr.createPattern(grainC, 'repeat');

let dpr = 1, W = 0, H = 0, bs = 0.25, fogReady = false;

/* ════════ State ════════ */
let running = false, rafId = 0, busy = false, sent = 0, frameN = 0, runToken = 0;
let stream = null, audioCtx = null, analyser = null, micBuf = null, freqBuf = null;
let hands = null, faces = null;
let nextTrackAt = 0, lastStatusAt = 0, micFogActive = false, puffCount = 0;
const tracking = { hands: 'loading', face: 'loading' };
let lastKey = -1e9, spaceDown = false, holdFog = false, showHud = false, saveReq = false, penColor = '', rainbowHue = 0;
let lastT = 0, fps = 0, plumeAcc = 0;

const mic  = { level: 0, floor: null, strength: 0, warm: 0, air: 1 };
const fogCenter = { x: 0, y: 0 }, mouth = { x: 0, y: 0 };
const face = { lastSeen: 0, openRatio: 0, open: false };
let headTilt = 0, faceScale = 0.14, faceYaw = 0;

// Multi-hand support (up to 2 hands)
const handsData = [
  { pts: null, t: 0, ratio: 9, pinch: false, fist: false, fistFrames: 0, palm: false, palmFrames: 0, indexExt: false, width: 0 },
  { pts: null, t: 0, ratio: 9, pinch: false, fist: false, fistFrames: 0, palm: false, palmFrames: 0, indexExt: false, width: 0 }
];
const pens = [
  { down: false, last: null, target: null, ink: null, sampleAt: 0, frameAt: 0 },
  { down: false, last: null, target: null, ink: null, sampleAt: 0, frameAt: 0 }
];
const wipes = [
  { raw: null, last: null, active: false, r: 0 },
  { raw: null, last: null, active: false, r: 0 }
];
const stars = [
  { x: 0, y: 0, on: false },
  { x: 0, y: 0, on: false }
];
const hovers = [
  { x: 0, y: 0, on: false },
  { x: 0, y: 0, on: false }
];

// Procedural water drip particles
const drips = [];
const trailBeads = [];
const plumes = [];
let evapAcc = 0;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const rnd = Math.random;
const eased = (rate, frames) => 1 - Math.pow(1 - rate, frames);

/* ════════ Sizing (canvas capped at CSS pixel density for performance) ════════ */
function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 1);
  const nw = Math.max(2, Math.round(innerWidth * dpr));
  const nh = Math.max(2, Math.round(innerHeight * dpr));
  if (nw === W && nh === H) return;

  let keep = null, keepInk = null;
  if (fogReady) {
    keep = document.createElement('canvas'); keep.width = fogC.width; keep.height = fogC.height; keep.getContext('2d').drawImage(fogC, 0, 0);
    keepInk = document.createElement('canvas'); keepInk.width = inkC.width; keepInk.height = inkC.height; keepInk.getContext('2d').drawImage(inkC, 0, 0);
  }

  const oldW = W, oldH = H;
  W = nw; H = nh;
  if (oldW > 0 && oldH > 0) {
    const sx = W / oldW, sy = H / oldH;
    for (const d of drips) { d.x *= sx; d.y *= sy; d.prevX *= sx; d.prevY *= sy; }
  }
  view.width = W; view.height = H;
  frostC.width = W; frostC.height = H;
  bs = hasFilter ? 0.25 : 0.08;
  smallC.width = Math.max(2, Math.ceil(W * bs)); smallC.height = Math.max(2, Math.ceil(H * bs));
  fogC.width = W; fogC.height = H;
  inkC.width = W; inkC.height = H;
  if (keep) { fctx.drawImage(keep, 0, 0, W, H); ictx.drawImage(keepInk, 0, 0, W, H); } else resetFog();
  fogReady = true;
  if (oldW > 0 && oldH > 0) {
    const sx = W / oldW, sy = H / oldH;
    fogCenter.x *= sx; fogCenter.y *= sy;
    mouth.x *= sx; mouth.y *= sy;
  } else {
    fogCenter.x = mouth.x = W / 2; fogCenter.y = mouth.y = H * 0.5;
  }
}

function resetFog() {
  fctx.globalCompositeOperation = 'source-over';
  fctx.clearRect(0, 0, W, H);
  fctx.fillStyle = `rgba(255,255,255,${CFG.fogStart})`;
  fctx.fillRect(0, 0, W, H);
  ictx.clearRect(0, 0, W, H);
  drips.length = 0;
  trailBeads.length = 0;
  plumes.length = 0;
  evapAcc = 0;
  plumeAcc = 0;
  puffCount = 0;
  stageEl.dataset.puffs = '0';
}

/* Video is drawn "cover" style; landmarks must go through the same mapping. */
function cover() {
  const vw = video.videoWidth, vh = video.videoHeight;
  const s = Math.max(W / vw, H / vh);
  return { s, dw: vw * s, dh: vh * s, ox: (W - vw * s) / 2, oy: (H - vh * s) / 2 };
}
const mapPt = (m, l) => ({ x: W - (m.ox + l.x * m.dw), y: m.oy + l.y * m.dh });  // x is mirrored

function drawVideoMirrored(ctx, w, h, pad) {
  const s = Math.max(w / video.videoWidth, h / video.videoHeight) * pad;
  const dw = video.videoWidth * s, dh = video.videoHeight * s;
  ctx.save();
  ctx.translate(w, 0); ctx.scale(-1, 1);
  ctx.drawImage(video, (w - dw) / 2, (h - dh) / 2, dw, dh);
  ctx.restore();
}

/* ════════ MediaPipe results ════════ */
function onHands(res) {
  const lms = res.multiHandLandmarks || [];
  const m = cover();
  const d = (p, a, b) => Math.hypot(p[a].x - p[b].x, p[a].y - p[b].y);
  const now = performance.now();

  // Map each detected hand and match it to the closest active slot so one leaving doesn't swap slots
  const mapped = lms.slice(0, 2).map(lm => ({ lm, p: lm.map(l => mapPt(m, l)) }));
  const assigned = [null, null];
  const used = new Set();

  for (let slot = 0; slot < 2; slot++) {
    const prev = handsData[slot].pts;
    if (!prev || now - handsData[slot].t > 500) continue;
    let bestIdx = -1, bestDist = Infinity;
    for (let j = 0; j < mapped.length; j++) {
      if (used.has(j)) continue;
      const dist = Math.hypot(mapped[j].p[9].x - prev[9].x, mapped[j].p[9].y - prev[9].y);
      if (dist < bestDist) { bestDist = dist; bestIdx = j; }
    }
    if (bestIdx !== -1 && bestDist < CFG.jump * W) {
      assigned[slot] = mapped[bestIdx];
      used.add(bestIdx);
    }
  }
  for (let j = 0; j < mapped.length; j++) {
    if (used.has(j)) continue;
    const emptySlot = assigned[0] === null ? 0 : 1;
    if (assigned[emptySlot] === null) assigned[emptySlot] = mapped[j];
  }

  for (let i = 0; i < 2; i++) {
    const item = assigned[i];
    const h = handsData[i];
    if (!item) {
      if (now - h.t > CFG.handGraceMs) {
        h.pts = null;
        h.fistFrames = 0;
        h.palmFrames = 0;
      }
      if (now - h.t > CFG.releaseMs) h.pinch = false;
      continue;
    }
    const { p, lm } = item;
    const d3 = (a, b) => Math.hypot(p[a].x - p[b].x, p[a].y - p[b].y, ((lm[a].z || 0) - (lm[b].z || 0)) * m.dw);
    const size = Math.max(1, d(p, 0, 9));                     // wrist -> middle knuckle
    h.ratio = d(p, 4, 8) / size;                              // pinch measured relative to hand size
    if (h.ratio < CFG.pinchDown) h.pinch = true;
    else if (h.ratio > CFG.pinchUp) h.pinch = false;         // in between: hold state

    h.fist = [[8, 6], [12, 10], [16, 14], [20, 18]].every(([tip, mid]) => d3(tip, 0) < d3(mid, 0));
    h.fistFrames = h.fist ? h.fistFrames + 1 : 0;

    // Open palm: at least 3 fingers extended away from wrist and thumb/index clearly apart (not about to pinch)
    const fingersExt = [[8, 6], [12, 10], [16, 14], [20, 18]].filter(([tip, mid]) => d3(tip, 0) > d3(mid, 0)).length;
    h.palm = (fingersExt >= 3) && !h.pinch && h.ratio > 0.45;
    h.palmFrames = h.palm ? h.palmFrames + 1 : 0;

    h.indexExt = d3(8, 0) > d3(6, 0);
    h.width = Math.max(d(p, 5, 17), d(p, 0, 9));              // side-on fist flattens knuckle width
    h.pts = p;
    h.t = now;
  }
}

function onFace(res) {
  const detected = res.multiFaceLandmarks;
  if (!detected || !detected.length) return;
  const m = cover();
  const k = detected[0]; // one face: avoid fog switching between people
  const upper = mapPt(m, k[13]), lower = mapPt(m, k[14]);
  const leftCorner = mapPt(m, k[61]), rightCorner = mapPt(m, k[291]);
  const lipWidth = Math.max(1, Math.hypot(rightCorner.x - leftCorner.x, rightCorner.y - leftCorner.y));
  const lipGap = Math.hypot(lower.x - upper.x, lower.y - upper.y);
  const wasOpen = face.open;
  face.openRatio += (lipGap / lipWidth - face.openRatio) * 0.55;
  if (face.openRatio >= CFG.mouthOpenOn) face.open = true;
  else if (face.openRatio <= CFG.mouthOpenOff) face.open = false;
  face.lastSeen = performance.now();

  mouth.x = (upper.x + lower.x) / 2;
  mouth.y = (upper.y + lower.y) / 2;
  const eyeR = mapPt(m, k[33]), eyeL = mapPt(m, k[263]);
  headTilt = Math.atan2(eyeL.y - eyeR.y, eyeL.x - eyeR.x);
  const eyeDist = Math.hypot(eyeL.x - eyeR.x, eyeL.y - eyeR.y);
  faceScale += (clamp(eyeDist / (Math.min(W, H) || 1), 0.06, 0.35) - faceScale) * 0.3;
  const eyeMidX = (eyeL.x + eyeR.x) / 2;
  const aim = clamp((mouth.x - eyeMidX) / Math.max(1, eyeDist), -0.8, 0.8);
  faceYaw += (aim - faceYaw) * 0.3;
  if (face.open && !wasOpen && running) puffFog(0.9, true);
}

/* Keep inference separate from rendering; a failed model cannot block the mirror. */
function kick(now) {
  if (busy || now < nextTrackAt || video.readyState < 2 || (!hands && !faces)) return;
  busy = true;
  // Leave headroom for rendering when inference or canvas work slows the device.
  nextTrackAt = now + (fps < 28 ? 105 : 70);
  const aspect = video.videoWidth / video.videoHeight;
  const trackHeight = Math.max(1, Math.round(320 / aspect));
  if (trackC.width !== 320 || trackC.height !== trackHeight) {
    trackC.width = 320; trackC.height = trackHeight;
  }
  trackCtx.drawImage(video, 0, 0, trackC.width, trackC.height);
  const drawing = pens.some(p => p.down);
  const useFace = !!faces && (!hands || sent % (drawing ? 5 : 3) === 0);
  sent++;
  (async () => {
    if (useFace) await faces.send({ image: trackC });
    else await hands.send({ image: trackC });
  })().then(() => { busy = false; }, e => {
    busy = false;
    if (useFace) { faces = null; tracking.face = 'unavailable'; }
    else { hands = null; tracking.hands = 'unavailable'; }
    console.warn('Tracking disabled after model error:', e);
  });
}

/* ════════ Breath ════════ */
function readMic(now, dt) {
  if (!analyser) { mic.level = 0; mic.strength = 0; mic.air = 1; return; }
  analyser.getFloatTimeDomainData(micBuf);
  let sum = 0;
  for (let i = 0; i < micBuf.length; i++) sum += micBuf[i] * micBuf[i];
  const level = Math.sqrt(sum / micBuf.length);
  mic.level = level;

  if (mic.floor === null) mic.floor = level;
  if (mic.warm < CFG.warmFrames) {                       // settle on the room's noise first
    mic.warm += dt; mic.floor += (level - mic.floor) * eased(0.2, dt); mic.strength = 0; return;
  }
  // the floor falls fast and rises very slowly, so breath never gets absorbed into it
  if (level < mic.floor) mic.floor += (level - mic.floor) * eased(CFG.floorDown, dt);
  else                   mic.floor += (level - mic.floor) * eased(CFG.floorUp, dt);

  // Distinguish broadband breath airflow (800-4500 Hz) from tonal voice/thumps (100-400 Hz)
  let airWeight = 1;
  if (freqBuf && audioCtx) {
    analyser.getByteFrequencyData(freqBuf);
    const binHz = audioCtx.sampleRate / analyser.fftSize;
    const loStart = Math.max(1, Math.floor(100 / binHz)), loEnd = Math.min(freqBuf.length - 1, Math.ceil(400 / binHz));
    const hiStart = Math.max(loEnd + 1, Math.floor(800 / binHz)), hiEnd = Math.min(freqBuf.length - 1, Math.ceil(4500 / binHz));
    let loSum = 0, hiSum = 0;
    for (let i = loStart; i <= loEnd; i++) loSum += freqBuf[i];
    for (let i = hiStart; i <= hiEnd; i++) hiSum += freqBuf[i];
    const loAvg = loSum / Math.max(1, loEnd - loStart + 1);
    const hiAvg = hiSum / Math.max(1, hiEnd - hiStart + 1);
    const ratio = hiAvg / (loAvg * 0.65 + 8);
    airWeight = clamp(ratio * 0.85, 0.2, 1);
  }
  mic.air = airWeight;

  const thrOn = Math.max(CFG.thrOn, mic.floor * 0.65);
  const span = Math.max(CFG.thrSpan, mic.floor * 2.5);
  let target = clamp((level - mic.floor - thrOn) / span, 0, 1) * airWeight;
  if (now - lastKey < CFG.keyIgnoreMs) target = 0;       // typing must not fog the screen

  // Smooth attack/release so soft vs. hard breath blooms naturally
  const ease = target > mic.strength ? 0.28 : 0.14;
  mic.strength += (target - mic.strength) * eased(ease, dt);
  if (mic.strength < 0.01 && target === 0) mic.strength = 0;
}

function breathBlobs(strength, tracked) {
  const short = Math.min(W, H);
  const prox = tracked ? clamp(faceScale / 0.14, 0.7, 1.55) : 1;
  const R = CFG.reach * short * prox;
  const cx = fogCenter.x + (tracked ? faceYaw : 0) * R * 0.45;
  const cy = fogCenter.y + CFG.below * short;            // breath falls slightly below mouth
  if (plumes.length < 6) {
    plumes.push({
      cx, cy, R, tilt: tracked ? headTilt : 0, strength,
      t: 0, emission: 0, maxT: 16 + Math.floor(rnd() * 8)
    });
  }
}

function puffFog(strength = 1, tracked = false) {
  if (!running || !W || !H) return;
  const short = Math.min(W, H);
  const x = tracked ? mouth.x : W * 0.5;
  const y = (tracked ? mouth.y : H * 0.5) + short * CFG.below;
  const radius = short * (tracked ? 0.32 : 0.38);
  fctx.save();
  fctx.globalCompositeOperation = 'source-over';
  const gradient = fctx.createRadialGradient(x, y, radius * 0.08, x, y, radius);
  gradient.addColorStop(0, `rgba(255,255,255,${0.76 * strength})`);
  gradient.addColorStop(0.43, `rgba(255,255,255,${0.47 * strength})`);
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  fctx.fillStyle = gradient;
  fctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  fctx.restore();
  puffCount++;
  stageEl.dataset.puffs = String(puffCount);
  if (video.readyState >= 2) composite();
}

function updatePlumes(dt) {
  if (plumes.length === 0) return;
  fctx.globalCompositeOperation = 'source-over';
  for (let p = plumes.length - 1; p >= 0; p--) {
    const pl = plumes[p];
    pl.t += dt;
    const prog = Math.min(1, pl.t / pl.maxT);
    const expand = 0.35 + 0.72 * (1 - (1 - prog) * (1 - prog));
    const fade = (1 - prog * 0.75) * pl.strength;
    const cosT = Math.cos(pl.tilt), sinT = Math.sin(pl.tilt);
    pl.emission += Math.max(3, Math.round(CFG.blobs * 0.45)) * dt;
    const count = Math.floor(pl.emission);
    pl.emission -= count;

    for (let i = 0; i < count; i++) {
      const a = rnd() * TAU, d = Math.sqrt(rnd()) * pl.R * expand * 0.9;
      const dx = Math.cos(a) * d * CFG.spreadX;
      const dy = Math.sin(a) * d;
      const x = pl.cx + (dx * cosT - dy * sinT);
      const y = pl.cy + (dx * sinT + dy * cosT);
      const r = pl.R * (0.20 + 0.24 * rnd()) * (0.65 + 0.45 * expand);
      const g = fctx.createRadialGradient(x, y, 0, x, y, r);
      const al = CFG.blobAlpha * fade * (0.55 + 0.45 * rnd()) * 0.52;
      g.addColorStop(0, `rgba(255,255,255,${al})`);
      g.addColorStop(1 - CFG.blobBlur, `rgba(255,255,255,${al * 0.5})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      fctx.fillStyle = g;
      fctx.fillRect(x - r, y - r, r * 2, r * 2);

      // Nucleate a water droplet when condensation saturates a spot
      if (i === 0 && CFG.dripsEnabled && pl.strength > 0.35 && rnd() < 1 - Math.pow(1 - CFG.dripSpawnProb * 0.55, dt)) {
        if (fogAlphaAt(x, y) > 0.72) spawnDrip(x, y, pl.R * 0.4, pl.R * 0.3);
      }
    }
    if (pl.t >= pl.maxT) plumes.splice(p, 1);
  }
}

/* ════════ Mist fading and water drips ════════ */
function updateEvaporation(dtSeconds, breathing) {
  if (!CFG.evapEnabled) return;
  // Mist fades when no breath is being applied.
  if (breathing) return;
  evapAcc += CFG.evapRate * dtSeconds;
  if (evapAcc < 0.015) return;                        // batch above 8-bit alpha rounding floor
  const step = evapAcc;
  evapAcc = 0;
  fctx.save();
  fctx.globalCompositeOperation = 'destination-out';
  // Fade the middle faster than the perimeter for a soft glass effect.
  const g = fctx.createRadialGradient(W * 0.5, H * 0.48, Math.min(W, H) * 0.12, W * 0.5, H * 0.5, Math.hypot(W, H) * 0.58);
  g.addColorStop(0, `rgba(0,0,0,${Math.min(1, step * 1.25)})`);
  g.addColorStop(0.65, `rgba(0,0,0,${step * 0.85})`);
  g.addColorStop(1, `rgba(0,0,0,${step * 0.32})`);
  fctx.fillStyle = g;
  fctx.fillRect(0, 0, W, H);
  fctx.restore();
}

function fogAlphaAt(x, y) {
  const ix = clamp(Math.round(x), 0, W - 1);
  const iy = clamp(Math.round(y), 0, H - 1);
  return fctx.getImageData(ix, iy, 1, 1).data[3] / 255;
}

function spawnDrip(cx, cy, spreadX, spreadY) {
  if (!CFG.dripsEnabled || drips.length >= CFG.maxDrips || !W || !H) return;
  const sx = spreadX != null ? spreadX : W * 0.82;
  const sy = spreadY != null ? spreadY : H * 0.62;
  const bx = cx != null ? cx : W * 0.5;
  const by = cy != null ? cy : H * 0.36;

  // Pick a foggy spot across the region instead of clustering at one point
  let x = 0, y = 0, found = false;
  for (let tries = 0; tries < 8; tries++) {
    const px = clamp(bx + (rnd() - 0.5) * sx, 16 * dpr, W - 16 * dpr);
    const py = clamp(by + (rnd() - 0.5) * sy, 12 * dpr, H * 0.82);
    if (fogAlphaAt(px, py) > 0.25) { x = px; y = py; found = true; break; }
  }
  if (!found) {
    if (cx != null) return;
    x = clamp(bx, 16 * dpr, W - 16 * dpr);
    y = clamp(by, 12 * dpr, H * 0.82);
  }

  const r = (1.6 + rnd() * 2.1) * dpr;
  drips.push({
    x, y, prevX: x, prevY: y,
    r,
    vx: 0,
    vy: (0.45 + rnd() * 0.95) * dpr,
    baseVy: (0.45 + rnd() * 1.15) * dpr,
    driftBias: (rnd() - 0.5) * 0.08 * dpr,
    life: 0,
    maxLife: 240 + rnd() * 240
  });
}

function updateDrips(dt) {
  if (!CFG.dripsEnabled || drips.length === 0) return;
  fctx.save();
  fctx.globalCompositeOperation = 'destination-out';
  fctx.lineCap = 'round';

  for (let i = drips.length - 1; i >= 0; i--) {
    const d = drips[i];
    d.life += dt;
    d.prevX = d.x;
    d.prevY = d.y;

    if (d.fogHere == null || (frameN + i) % 4 === 0) d.fogHere = fogAlphaAt(d.x, d.y);
    const fogHere = d.fogHere;
    if (fogHere > 0.35) {
      d.r = Math.min(5.2 * dpr, d.r + 0.0035 * dpr * dt); // gather moisture on foggy glass
    } else if (fogHere < 0.15) {
      d.vy *= Math.pow(0.93, dt);                         // slow down on dry cleared glass
      d.life += dt;
    }

    // Nearly vertical gravity path with ultra-gentle, smooth curvature (no zig-zags)
    if (rnd() < 1 - Math.pow(1 - 0.015, dt)) d.driftBias = (rnd() - 0.5) * 0.045 * dpr;
    d.vx = d.vx * Math.pow(0.96, dt) + d.driftBias * 0.12 * dt;
    const slip = rnd() < 1 - Math.pow(1 - 0.05, dt) ? 0.35 : (rnd() < 1 - Math.pow(1 - 0.08, dt) ? 1.35 : 1.0);
    const wetScale = fogHere < 0.15 ? 0.5 : 1;
    d.vy = d.vy * Math.pow(0.92, dt) + d.baseVy * slip * wetScale * eased(0.08, dt);
    d.vy = clamp(d.vy, 0.1 * dpr, 2.6 * dpr);

    d.x = clamp(d.x + d.vx * dt, d.r, W - d.r);
    d.y += d.vy * dt;

    // Feathered 2-pass clear streak so edges blend softly into surrounding mist
    fctx.strokeStyle = 'rgba(0,0,0,0.16)';
    fctx.lineWidth = d.r * 2.1;
    fctx.beginPath(); fctx.moveTo(d.prevX, d.prevY); fctx.lineTo(d.x, d.y); fctx.stroke();
    fctx.strokeStyle = 'rgba(0,0,0,0.42)';
    fctx.lineWidth = d.r * 1.25;
    fctx.beginPath(); fctx.moveTo(d.prevX, d.prevY); fctx.lineTo(d.x, d.y); fctx.stroke();

    // Leave occasional tiny static micro-beads along the wet trail
    if (d.vy > 0.45 * dpr && rnd() < 1 - Math.pow(1 - 0.09, dt) && trailBeads.length < 60) {
      trailBeads.push({
        x: d.x + (rnd() - 0.5) * d.r * 0.9,
        y: d.y - d.r * 0.6,
        r: (0.65 + rnd() * 0.85) * dpr,
        life: 0,
        maxLife: 110 + rnd() * 90
      });
    }

    if (d.y > H || d.life > d.maxLife) {
      drips.splice(i, 1);
    }
  }

  for (let i = trailBeads.length - 1; i >= 0; i--) {
    trailBeads[i].life += dt;
    if (trailBeads[i].life >= trailBeads[i].maxLife) trailBeads.splice(i, 1);
  }

  // Merge colliding droplets into a larger, heavier bead
  for (let i = drips.length - 1; i >= 0; i--) {
    for (let j = i - 1; j >= 0; j--) {
      const a = drips[j], b = drips[i];
      if (Math.hypot(a.x - b.x, a.y - b.y) < (a.r + b.r) * 0.95) {
        a.r = Math.min(5.2 * dpr, Math.hypot(a.r, b.r * 0.75));
        a.baseVy = Math.min(2.6 * dpr, Math.max(a.baseVy, b.baseVy) * 1.12);
        a.maxLife = Math.max(a.maxLife, b.maxLife);
        drips.splice(i, 1);
        break;
      }
    }
  }
  fctx.restore();
}

function renderDrips(ctx) {
  if (!CFG.dripsEnabled || (drips.length === 0 && trailBeads.length === 0)) return;
  const hasVid = video.readyState >= 2 && video.videoWidth > 0;
  const m = hasVid ? cover() : null;
  ctx.save();
  for (const b of trailBeads) {
    const a = 1 - b.life / b.maxLife;
    ctx.fillStyle = `rgba(255,255,255,${0.22 * a})`;
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r, 0, TAU);
    ctx.fill();
  }
  for (const d of drips) {
    const fade = Math.min(1, d.life / 15) * Math.min(1, (d.maxLife - d.life) / 30);
    const stretch = 1 + clamp(d.vy / (3.2 * dpr), 0, 0.38);
    const r = Math.max(2.6 * dpr, d.r * 1.15);
    ctx.save();
    ctx.translate(d.x, d.y);
    ctx.globalAlpha = fade;

    // Smooth water bead silhouette (slightly heavier at bottom due to gravity)
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 0.92, r * 1.12 * stretch, 0, 0, TAU);
    ctx.closePath();

    if (m) {
      ctx.save();
      ctx.clip();
      // Convex lens refraction: sample inverted/magnified mirrored video patch behind the droplet
      const vx = (W - d.x - m.ox) / m.s;
      const vy = (d.y - m.oy) / m.s;
      const sw = clamp((r * 4.5) / m.s, 4, video.videoWidth * 0.25);
      const sh = clamp((r * 5.2) / m.s, 4, video.videoHeight * 0.25);
      const sx = clamp(vx - sw / 2, 0, video.videoWidth - sw);
      const sy = clamp(vy - sh / 2, 0, video.videoHeight - sh);
      ctx.scale(-1, -1);
      ctx.drawImage(video, sx, sy, sw, sh, -r, -r * 1.18 * stretch, r * 2, r * 2.36 * stretch);
      ctx.restore();
    }

    // Soft caustic glow at the bottom of the droplet + subtle glass edge
    const g = ctx.createRadialGradient(0, r * 0.45 * stretch, 0, 0, 0, r * 1.15 * stretch);
    g.addColorStop(0, 'rgba(255,255,255,0.34)');
    g.addColorStop(0.6, 'rgba(255,255,255,0.04)');
    g.addColorStop(0.92, 'rgba(255,255,255,0.28)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 0.92, r * 1.12 * stretch, 0, 0, TAU);
    ctx.fill();

    // Soft pinpoint highlight near top-left
    ctx.fillStyle = 'rgba(255,255,255,0.68)';
    ctx.beginPath();
    ctx.arc(-r * 0.28, -r * 0.35 * stretch, r * 0.18, 0, TAU);
    ctx.fill();

    ctx.restore();
  }
  ctx.restore();
}

/* ════════ Erasing: always subtract from the fog (destination-out) ════════ */
function stamp(x, y, r, dx = 0, dy = 0) {
  const g = fctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(0,0,0,${CFG.wipeAlpha})`);
  g.addColorStop(0.55, `rgba(0,0,0,${CFG.wipeAlpha * 0.6})`);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  fctx.globalCompositeOperation = 'destination-out';
  fctx.fillStyle = g;
  fctx.fillRect(x - r, y - r, r * 2, r * 2);

  // Subtle directional finger/fabric streaks along swipe direction
  const dist = Math.hypot(dx, dy);
  if (dist > 1) {
    const ang = Math.atan2(dy, dx);
    fctx.save();
    fctx.translate(x, y);
    fctx.rotate(ang);
    fctx.strokeStyle = 'rgba(0,0,0,0.16)';
    fctx.lineCap = 'round';
    fctx.lineWidth = Math.max(2 * dpr, r * 0.14);
    for (const off of [-0.48, -0.15, 0.22, 0.52]) {
      fctx.beginPath();
      fctx.moveTo(-r * 0.65, off * r);
      fctx.lineTo(r * 0.65, off * r);
      fctx.stroke();
    }
    fctx.restore();
  }
  fctx.globalCompositeOperation = 'source-over';

  ictx.globalCompositeOperation = 'destination-out';
  ictx.fillStyle = g;
  ictx.fillRect(x - r, y - r, r * 2, r * 2);
  ictx.globalCompositeOperation = 'source-over';
}
const brushR = () => +brushEl.value * dpr;

function activeInkColor(advance) {
  if (!penColor) return '';
  if (penColor === 'rainbow') {
    if (advance) rainbowHue = (rainbowHue + 3) % 360;
    return `hsl(${rainbowHue}, 95%, 60%)`;
  }
  return penColor;
}

function penDot(x, y) {
  const r = brushR();
  const col = activeInkColor(true);
  if (col) {
    fctx.globalCompositeOperation = 'destination-out';
    fctx.fillStyle = 'rgba(0,0,0,0.85)';
    fctx.beginPath(); fctx.arc(x, y, r * 0.92, 0, TAU); fctx.fill();
    fctx.globalCompositeOperation = 'source-over';
    ictx.save();
    ictx.fillStyle = col;
    ictx.shadowColor = col;
    ictx.shadowBlur = r * 0.65;
    ictx.beginPath(); ictx.arc(x, y, r * 0.95, 0, TAU); ictx.fill();
    ictx.restore();
    return;
  }
  fctx.globalCompositeOperation = 'destination-out';
  fctx.fillStyle = 'rgba(0,0,0,0.42)';
  fctx.beginPath(); fctx.arc(x, y, r * 1.18, 0, TAU); fctx.fill();
  fctx.fillStyle = 'rgba(0,0,0,0.92)';
  fctx.beginPath(); fctx.arc(x, y, r * 0.84, 0, TAU); fctx.fill();
  fctx.globalCompositeOperation = 'source-over';
}
function penCurve(x0, y0, cx, cy, x1, y1) {
  const r = brushR();
  const col = activeInkColor(true);
  if (col) {
    fctx.globalCompositeOperation = 'destination-out';
    fctx.strokeStyle = 'rgba(0,0,0,0.85)';
    fctx.lineWidth = r * 1.85; fctx.lineCap = 'round'; fctx.lineJoin = 'round';
    fctx.beginPath(); fctx.moveTo(x0, y0); fctx.quadraticCurveTo(cx, cy, x1, y1); fctx.stroke();
    fctx.globalCompositeOperation = 'source-over';
    ictx.save();
    ictx.strokeStyle = col;
    ictx.shadowColor = col;
    ictx.shadowBlur = r * 0.65;
    ictx.lineWidth = r * 1.9;
    ictx.lineCap = 'round'; ictx.lineJoin = 'round';
    ictx.beginPath(); ictx.moveTo(x0, y0); ictx.quadraticCurveTo(cx, cy, x1, y1); ictx.stroke();
    ictx.restore();
    return;
  }
  fctx.globalCompositeOperation = 'destination-out';
  fctx.lineCap = 'round'; fctx.lineJoin = 'round';
  fctx.strokeStyle = 'rgba(0,0,0,0.42)';
  fctx.lineWidth = r * 2.35;
  fctx.beginPath(); fctx.moveTo(x0, y0); fctx.quadraticCurveTo(cx, cy, x1, y1); fctx.stroke();
  fctx.strokeStyle = 'rgba(0,0,0,0.92)';
  fctx.lineWidth = r * 1.68;
  fctx.beginPath(); fctx.moveTo(x0, y0); fctx.quadraticCurveTo(cx, cy, x1, y1); fctx.stroke();
  fctx.globalCompositeOperation = 'source-over';
}

function updateHands(now) {
  for (let i = 0; i < 2; i++) {
    const h = handsData[i];
    const pen = pens[i];
    const wipe = wipes[i];
    const star = stars[i];

    const fresh = h.pts && now - h.t < 300;
    const pinching = !!(fresh && h.pinch);
    const fist = !!(fresh && h.fist && h.fistFrames >= 3);
    const palm = !!(fresh && h.palm && h.palmFrames >= 8);
    const isWiping = (fist || palm) && !pen.down;

    // target point for drawing = midpoint of thumb tip and index tip
    let tx = 0, ty = 0;
    if (fresh) { tx = (h.pts[4].x + h.pts[8].x) / 2; ty = (h.pts[4].y + h.pts[8].y) / 2; }

    /* ── pen ── */
    if (!pen.down) {
      if (pinching && !h.fist && !palm) {
        pen.down = true;
        pen.last = { x: tx, y: ty };
        pen.target = { x: tx, y: ty };
        pen.ink = { x: tx, y: ty };
        pen.sampleAt = h.t;
        pen.frameAt = now;
        penDot(tx, ty);
      }
    } else {
      if (pinching) {
        if (h.t !== pen.sampleAt) {
          pen.sampleAt = h.t;
          const moved = Math.hypot(tx - pen.target.x, ty - pen.target.y);
          if (moved > CFG.jump * W) {
            // A swapped or mistracked hand should start a new stroke, not draw a streak.
            penDot(tx, ty);
            pen.last = { x: tx, y: ty };
            pen.ink = { x: tx, y: ty };
          }
          pen.target = { x: tx, y: ty };
        }
        const elapsed = clamp(now - pen.frameAt, 0, 120);
        pen.frameAt = now;
        const follow = 1 - Math.exp(-elapsed / CFG.penFollowMs);
        const distance = Math.hypot(pen.target.x - pen.last.x, pen.target.y - pen.last.y);
        const next = distance < 1.5
          ? { x: pen.target.x, y: pen.target.y }
          : { x: pen.last.x + (pen.target.x - pen.last.x) * follow,
              y: pen.last.y + (pen.target.y - pen.last.y) * follow };
        if (Math.hypot(next.x - pen.ink.x, next.y - pen.ink.y) > 0.5) {
          penCurve(pen.ink.x, pen.ink.y, (pen.ink.x + next.x) / 2, (pen.ink.y + next.y) / 2, next.x, next.y);
          pen.ink = { x: next.x, y: next.y };
        }
        pen.last = next;
      } else {
        // Pinch release is already hysteretic; only briefly tolerate lost tracking.
        if (fresh) pen.down = false;
        else if (now - h.t >= CFG.releaseMs) pen.down = false;
      }
    }

    /* ── star on the pinch point + subtle hover aim dot ── */
    const showStar = fresh && pen.down;
    if (showStar) {
      star.x = pen.last.x;
      star.y = pen.last.y;
    }
    star.on = showStar;

    const hover = hovers[i];
    const showHover = fresh && !showStar && !isWiping && h.indexExt && !h.fist;
    if (showHover) {
      if (!hover.on) { hover.x = tx; hover.y = ty; }
      hover.x += (tx - hover.x) * CFG.starEase;
      hover.y += (ty - hover.y) * CFG.starEase;
    }
    hover.on = showHover;

    /* ── palm or fist wipe ── */
    wipe.active = false;
    if (isWiping) {
      const pts = h.pts, ids = [0, 5, 9, 13, 17];
      const px = ids.reduce((s, id) => s + pts[id].x, 0) / ids.length;
      const py = ids.reduce((s, id) => s + pts[id].y, 0) / ids.length;
      if (!wipe.raw) wipe.raw = { x: px, y: py };
      wipe.raw.x += (px - wipe.raw.x) * CFG.ease1;
      wipe.raw.y += (py - wipe.raw.y) * CFG.ease1;
      wipe.r = (palm ? CFG.palmWipeMul : CFG.wipeMul) * h.width;
      wipe.active = true;

      const p = wipe.raw;
      if (!wipe.last) { stamp(p.x, p.y, wipe.r); wipe.last = { x: p.x, y: p.y }; }
      else {
        const dx = p.x - wipe.last.x, dy = p.y - wipe.last.y, dist = Math.hypot(dx, dy);
        if (dist > CFG.jump * W) {                         // tracking glitch: stamp once
          stamp(p.x, p.y, wipe.r); wipe.last = { x: p.x, y: p.y };
        } else {
          const step = wipe.r / 2;                         // one stamp per half-radius travelled
          const n = Math.min(CFG.maxStamps, Math.floor(dist / step));
          for (let s = 1; s <= n; s++) {
            const f = (s * step) / dist;
            stamp(wipe.last.x + dx * f, wipe.last.y + dy * f, wipe.r, dx, dy);
          }
          if (n > 0) { const f = (n * step) / dist; wipe.last = { x: wipe.last.x + dx * f, y: wipe.last.y + dy * f }; }
        }
      }
    } else { wipe.raw = null; wipe.last = null; }
  }
}

/* ════════ Drawing a frame ════════ */
function composite() {
  // 1. camera, mirrored + marker ink on the glass surface
  vctx.globalCompositeOperation = 'source-over';
  drawVideoMirrored(vctx, W, H, 1);
  vctx.drawImage(inkC, 0, 0);

  // 2+3. frost = blurred, brightened, tinted camera + ink, masked by the fog canvas
  const sw = smallC.width, sh = smallC.height;
  sm.clearRect(0, 0, sw, sh);
  sm.save();
  if (hasFilter) sm.filter = `blur(${CFG.blur * dpr * bs}px) brightness(${CFG.bright})`;
  drawVideoMirrored(sm, sw, sh, 1.1);                    // drawn a little oversize so blurred edges stay opaque
  sm.drawImage(inkC, 0, 0, sw, sh);
  sm.restore();
  if (!hasFilter) { sm.fillStyle = 'rgba(255,255,255,.1)'; sm.fillRect(0, 0, sw, sh); }
  sm.fillStyle = `rgba(${CFG.tint},${CFG.white})`;       // blur alone doesn't read as fog; it needs a little white
  sm.fillRect(0, 0, sw, sh);

  fr.globalCompositeOperation = 'source-over';
  fr.clearRect(0, 0, W, H);
  fr.imageSmoothingEnabled = true; fr.imageSmoothingQuality = 'high';
  fr.drawImage(smallC, 0, 0, W, H);
  if (grainPat) { fr.fillStyle = grainPat; fr.fillRect(0, 0, W, H); }
  fr.globalCompositeOperation = 'destination-in';
  fr.drawImage(fogC, 0, 0);
  fr.globalCompositeOperation = 'source-over';
  vctx.drawImage(frostC, 0, 0);

  // Real-world water drip beads rendered on top of frost
  renderDrips(vctx);

  // snapshot now, before UI sparkles are drawn on top
  if (saveReq) {
    saveReq = false;
    view.toBlob(b => {
      if (!b) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b);
      a.download = 'fog-mirror-' + new Date().toISOString().replace(/[:.]/g, '-') + '.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }, 'image/png');
    const f = $('flash'); f.classList.add('on'); requestAnimationFrame(() => requestAnimationFrame(() => f.classList.remove('on')));
  }

  // UI overlays for all active hands
  for (let i = 0; i < 2; i++) {
    if (wipes[i].active) {
      vctx.strokeStyle = 'rgba(255,255,255,.22)'; vctx.lineWidth = 2 * dpr;
      vctx.beginPath(); vctx.arc(wipes[i].raw.x, wipes[i].raw.y, wipes[i].r, 0, TAU); vctx.stroke();
    }
    if (hovers[i].on) {
      vctx.strokeStyle = 'rgba(255,255,255,.45)'; vctx.lineWidth = 1.5 * dpr;
      vctx.beginPath(); vctx.arc(hovers[i].x, hovers[i].y, Math.max(4 * dpr, brushR() * 0.65), 0, TAU); vctx.stroke();
    }
    if (stars[i].on) {
      if (penColor) drawColorRing(stars[i].x, stars[i].y, activeInkColor(false));
      else drawStar(stars[i].x, stars[i].y);
    }
  }
}

function drawColorRing(x, y, col) {
  const r = Math.max(5 * dpr, brushR() * 0.6);
  vctx.save();
  vctx.strokeStyle = col;
  vctx.shadowColor = col;
  vctx.shadowBlur = 8 * dpr;
  vctx.lineWidth = 2.5 * dpr;
  vctx.beginPath(); vctx.arc(x, y, r, 0, TAU); vctx.stroke();
  vctx.restore();
}

function drawStar(x, y) {
  const r = 8 * dpr;
  vctx.save();
  vctx.translate(x, y);
  const g = vctx.createRadialGradient(0, 0, 0, 0, 0, r * 3);
  g.addColorStop(0, 'rgba(255,240,200,.85)'); g.addColorStop(1, 'rgba(255,240,200,0)');
  vctx.fillStyle = g; vctx.beginPath(); vctx.arc(0, 0, r * 3, 0, TAU); vctx.fill();
  vctx.shadowColor = 'rgba(255,225,160,1)'; vctx.shadowBlur = 12 * dpr;
  vctx.fillStyle = '#fff';
  vctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const rad = i % 2 ? r * 0.3 : r, a = i * Math.PI / 4 - Math.PI / 2;
    vctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
  }
  vctx.closePath(); vctx.fill();
  vctx.restore();
}

function frame(now) {
  if (!running) return;
  rafId = requestAnimationFrame(frame);
  frameN++;
  const gap = now - lastT;
  const elapsedMs = gap > 1000 ? 16.7 : clamp(gap, 0, 250);
  const dt = elapsedMs / (1000 / 60);
  fps += ((1000 / Math.max(1, now - lastT)) - fps) * 0.1;
  lastT = now;

  kick(now);
  readMic(now, dt);

  const faceFresh = face.lastSeen > 0 && now - face.lastSeen < CFG.faceTimeoutMs;
  if (!faceFresh) { face.open = false; face.openRatio = 0; }
  // Follow a tracked mouth; return manual fog to the middle if tracking is lost.
  fogCenter.x += ((faceFresh ? mouth.x : W / 2) - fogCenter.x) * eased(CFG.faceEase, dt);
  fogCenter.y += ((faceFresh ? mouth.y : H / 2) - fogCenter.y) * eased(CFG.faceEase, dt);

  updateHands(now);

  const manualFog = spaceDown || holdFog;
  const mouthFog = faceFresh && face.open;
  const micFog = mic.strength > 0.11;
  if (micFog && !micFogActive && !mouthFog && !manualFog) puffFog(0.8, faceFresh);
  micFogActive = micFog;
  const strength = manualFog ? 1 : mouthFog ? Math.max(0.85, mic.strength) : micFog ? Math.max(0.4, mic.strength) : 0;

  if (strength > 0) {
    plumeAcc = Math.min(2, plumeAcc + elapsedMs / (CFG.blobEvery * (1000 / 60)));
    while (plumeAcc >= 1) { breathBlobs(strength, faceFresh); plumeAcc--; }
  } else {
    plumeAcc = 0;
  }

  updatePlumes(dt);
  updateEvaporation(elapsedMs / 1000, strength > 0 || plumes.length > 0);
  updateDrips(dt);

  composite();
  if (now - lastStatusAt > 300) updateStatus(faceFresh, manualFog, mouthFog, micFog, strength, now);
  if (showHud) drawHud();
}

function updateStatus(faceFresh, manualFog, mouthFog, micFog, strength, now) {
  lastStatusAt = now;
  faceStatusEl.textContent = faceFresh ? 'Face tracked' : tracking.face === 'unavailable' ? 'Face unavailable' : 'Face searching';
  faceStatusEl.className = 'status-chip ' + (faceFresh ? 'good' : 'warn');
  audioStatusEl.textContent = analyser ? 'Mic ready' : 'Mic off';
  audioStatusEl.className = 'status-chip ' + (analyser ? 'good' : 'warn');
  modeStatusEl.textContent = manualFog ? 'Fogging · manual' : mouthFog ? 'Fogging · mouth' : micFog ? 'Fogging · breath' : 'Ready to fog';
  breathMeterEl.firstElementChild.style.width = `${Math.round(strength * 100)}%`;
}

function drawHud() {
  const activeHands = (handsData[0].pts ? 1 : 0) + (handsData[1].pts ? 1 : 0);
  const wipeStatus = h => h.palm ? 'PALM' : (h.fist ? 'FIST' : 'none');
  hudEl.textContent =
    `fps      ${fps.toFixed(0)}\n` +
    `mic      ${mic.level.toFixed(4)}${analyser ? '' : '  (no mic: hold space)'}\n` +
    `floor    ${(mic.floor || 0).toFixed(4)}\n` +
    `air      ${mic.air.toFixed(2)}  breath ${mic.strength.toFixed(2)}\n` +
    `mouth    ${face.openRatio.toFixed(2)} (${face.open ? 'OPEN' : 'closed'})\n` +
    `face     ${face.lastSeen && performance.now() - face.lastSeen < CFG.faceTimeoutMs ? 'tracked' : 'lost'}\n` +
    `puffs    ${puffCount}  tracking face:${tracking.face} hands:${tracking.hands}\n` +
    `fog      ${(spaceDown || holdFog) ? 'MANUAL' : (face.open ? 'MOUTH' : (mic.strength > 0.11 ? 'MIC' : 'off'))}\n` +
    `hands    ${activeHands} active\n` +
    `pinch    H1:${handsData[0].ratio.toFixed(2)} (${pens[0].down ? 'ON' : 'off'}) H2:${handsData[1].ratio.toFixed(2)} (${pens[1].down ? 'ON' : 'off'})\n` +
    `wipe     H1:${wipeStatus(handsData[0])} H2:${wipeStatus(handsData[1])}\n` +
    `evap     ${CFG.evapEnabled ? 'ON' : 'OFF'} (${CFG.evapRate.toFixed(3)}/s)\n` +
    `drips    ${drips.length} active\n` +
    `pen      ${penColor || 'erase'}\n` +
    `dpr      ${dpr}  ${W}x${H}${hasFilter ? '' : '  (no ctx.filter)'}`;
}

function updateEvapButton() {
  if (CFG.evapEnabled) {
    evapBtn.textContent = 'Fade: on';
    evapBtn.classList.remove('off');
  } else {
    evapBtn.textContent = 'Fade: off';
    evapBtn.classList.add('off');
  }
  evapBtn.setAttribute('aria-pressed', String(CFG.evapEnabled));
}

/* ════════ Start / stop ════════ */
const gum = c => navigator.mediaDevices.getUserMedia(c);

function loadScript(src, globalName) {
  if (window[globalName]) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = setTimeout(() => reject(new Error(`${globalName} download timed out`)), 15000);
    script.src = src;
    script.crossOrigin = 'anonymous';
    script.onload = () => { clearTimeout(timeout); window[globalName] ? resolve() : reject(new Error(`${globalName} did not load`)); };
    script.onerror = () => { clearTimeout(timeout); reject(new Error(`${globalName} download failed`)); };
    document.head.appendChild(script);
  });
}

async function initializeTracking(token) {
  try {
    await loadScript(FACE_URL + 'face_mesh.js', 'FaceMesh');
    if (token !== runToken) return;
    if (!faces) {
      const model = new FaceMesh({ locateFile: file => FACE_URL + file });
      model.setOptions({ maxNumFaces: 1, refineLandmarks: false, minDetectionConfidence: 0.35, minTrackingConfidence: 0.4 });
      model.onResults(onFace);
      await model.initialize();
      if (token !== runToken) { if (model.close) model.close(); return; }
      faces = model;
    }
    tracking.face = 'ready';
  } catch (error) {
    tracking.face = 'unavailable';
    console.warn('Face tracking unavailable; microphone and manual fog remain active:', error);
  }

  try {
    await loadScript(HANDS_URL + 'hands.js', 'Hands');
    if (token !== runToken) return;
    if (!hands) {
      const model = new Hands({ locateFile: file => HANDS_URL + file });
      model.setOptions({ maxNumHands: 2, modelComplexity: 0, minDetectionConfidence: 0.55, minTrackingConfidence: 0.45 });
      model.onResults(onHands);
      await model.initialize();
      if (token !== runToken) { if (model.close) model.close(); return; }
      hands = model;
    }
    tracking.hands = 'ready';
  } catch (error) {
    tracking.hands = 'unavailable';
    console.warn('Hand tracking unavailable; pointer controls remain active:', error);
  }
}

async function begin() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw Object.assign(new Error('insecure'), { name: 'InsecureContext' });
  }
  const token = ++runToken;
  const vid = { width: { ideal: 960 }, height: { ideal: 540 }, facingMode: 'user' };
  // The browser's noise suppression is built to delete the sound of breathing. Turn all three off.
  const aud = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
  let micOk = true;
  try { stream = await gum({ video: vid, audio: aud }); }
  catch (e) {
    stream = await gum({ video: vid });                  // if this throws too, the camera is the problem
    micOk = false;
  }

  video.srcObject = stream;
  await video.play();
  if (!video.videoWidth) await new Promise(r => video.addEventListener('loadedmetadata', r, { once: true }));

  analyser = null;
  if (micOk && (window.AudioContext || window.webkitAudioContext)) {
    try {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      await audioCtx.resume();
      const source = audioCtx.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.6;
      source.connect(analyser);
      micBuf = new Float32Array(analyser.fftSize);
      freqBuf = new Uint8Array(analyser.frequencyBinCount);
    } catch (error) {
      micOk = false;
      if (audioCtx) await audioCtx.close();
      audioCtx = null; analyser = null;
      console.warn('Microphone analysis unavailable; manual and mouth controls remain active:', error);
    }
  }

  startEl.style.display = 'none';
  stageEl.style.display = 'block';
  document.body.style.overflow = 'hidden';
  resize();
  resetFog();
  mic.floor = null; mic.warm = 0; mic.strength = 0;
  micFogActive = false; sent = 0; busy = false; nextTrackAt = 0; lastStatusAt = 0;
  face.lastSeen = 0; face.openRatio = 0; face.open = false;
  faceScale = 0.14; faceYaw = 0; headTilt = 0;
  fogCenter.x = mouth.x = W / 2; fogCenter.y = mouth.y = H / 2;
  pens.forEach(p => p.down = false);
  wipes.forEach(w => w.raw = w.last = null);
  stars.forEach(s => s.on = false); hovers.forEach(h => h.on = false);
  handsData.forEach(h => h.pts = null);
  drips.length = 0;
  updateEvapButton();
  tracking.face = faces ? 'ready' : 'loading';
  tracking.hands = hands ? 'ready' : 'loading';

  hintEl.classList.remove('gone');
  hintEl.textContent = micOk
    ? 'Tap Fog to try it. Open your mouth or breathe to add more.'
    : 'Mic off. Open your mouth, tap Fog, or press Space.';
  setTimeout(() => { if (token === runToken) hintEl.classList.add('gone'); }, 10000);

  running = true;
  lastT = performance.now();
  rafId = requestAnimationFrame(frame);
  initializeTracking(token);
}

function stop() {
  runToken++;
  running = false;
  cancelAnimationFrame(rafId);
  if (stream) stream.getTracks().forEach(t => t.stop());
  stream = null; video.srcObject = null;
  if (audioCtx) audioCtx.close();
  audioCtx = null; analyser = null; micBuf = null; freqBuf = null;
  spaceDown = false; holdFog = false; fogBtn.classList.remove('active'); pointerPen.id = null;
  helpPanel.hidden = true; helpBtn.setAttribute('aria-expanded', 'false');
  stageEl.style.display = 'none';
  startEl.style.display = '';
  document.body.style.overflow = '';
  goBtn.disabled = false;
  goBtn.innerHTML = 'Enter the mirror <span aria-hidden="true">↗</span>';
}

goBtn.addEventListener('click', async () => {
  errEl.textContent = ''; noteEl.textContent = '';
  goBtn.disabled = true; goBtn.textContent = 'Opening the mirror…';
  try { await begin(); }
  catch (e) {
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    video.srcObject = null;
    if (audioCtx) await audioCtx.close();
    audioCtx = null; analyser = null; micBuf = null; freqBuf = null;
    goBtn.disabled = false; goBtn.innerHTML = 'Enter the mirror <span aria-hidden="true">↗</span>';
    const n = e && e.name;
    if (n === 'InsecureContext') {
      errEl.textContent = location.protocol === 'file:'
        ? 'Browsers block the camera on files opened by double-click (file://). Serve this folder instead — see the README (python3 -m http.server) — and open http://localhost:8000/index.html.'
        : 'The camera only works on https or localhost. Open this page from one of those.';
    } else if (n === 'NotAllowedError' || n === 'SecurityError') {
      errEl.textContent = 'Camera access was refused. Allow the camera for this page in your browser’s address bar, then press the button again.';
    } else if (n === 'NotFoundError' || n === 'OverconstrainedError') {
      errEl.textContent = 'No camera was found. Plug one in or check that another app isn’t using it.';
    } else if (n === 'NotReadableError') {
      errEl.textContent = 'The camera is busy — another app or tab is using it. Close it and try again.';
    } else {
      errEl.textContent = 'Something went wrong: ' + (e && e.message ? e.message : e);
      throw e;
    }
    console.warn(e);
  }
});

/* ════════ Controls ════════ */
addEventListener('keydown', e => {
  lastKey = performance.now();                           // breath is ignored for 300ms after any key
  if (!running) return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (!spaceDown) puffFog(1, face.lastSeen > 0 && performance.now() - face.lastSeen < CFG.faceTimeoutMs);
    spaceDown = true;
    return;
  }
  if (e.repeat) return;
  const k = e.key.toLowerCase();
  if (k === 's') saveReq = true;
  else if (k === 'c') resetFog();
  else if (k === 'e') { CFG.evapEnabled = !CFG.evapEnabled; updateEvapButton(); }
  else if (k === 'r') spawnDrip();
  else if (k === 'p') {
    const btns = [...paletteEl.querySelectorAll('.swatch')];
    const idx = btns.findIndex(b => b.classList.contains('active'));
    btns[(idx + 1) % btns.length].click();
  }
  else if (k === 'd') { showHud = !showHud; hudEl.style.display = showHud ? 'block' : 'none'; }
  else if (e.key === 'Escape') stop();
});

addEventListener('keyup', e => { if (e.code === 'Space') { e.preventDefault(); spaceDown = false; } });
addEventListener('blur', () => { spaceDown = false; holdFog = false; fogBtn.classList.remove('active'); });
brushEl.addEventListener('input', () => { brushValEl.textContent = brushEl.value + 'px'; });
paletteEl.addEventListener('click', e => {
  const btn = e.target.closest('.swatch');
  if (!btn) return;
  penColor = btn.dataset.color || '';
  paletteEl.querySelectorAll('.swatch').forEach(b => b.classList.toggle('active', b === btn));
  btn.blur();
});
const setHoldFog = on => { holdFog = on; fogBtn.classList.toggle('active', on); fogBtn.setAttribute('aria-pressed', String(on)); };
fogBtn.addEventListener('pointerdown', e => {
  e.preventDefault();
  fogBtn.setPointerCapture(e.pointerId);
  puffFog(1, face.lastSeen > 0 && performance.now() - face.lastSeen < CFG.faceTimeoutMs);
  setHoldFog(true);
});
fogBtn.addEventListener('pointerup', () => setHoldFog(false));
fogBtn.addEventListener('pointercancel', () => setHoldFog(false));
fogBtn.addEventListener('click', e => { if (e.detail === 0 && !spaceDown) puffFog(1, face.lastSeen > 0 && performance.now() - face.lastSeen < CFG.faceTimeoutMs); });
clearBtn.addEventListener('click', e => { resetFog(); e.currentTarget.blur(); });
backBtn.addEventListener('click', e => { stop(); e.currentTarget.blur(); });
$('shutter').addEventListener('click', e => { saveReq = true; e.currentTarget.blur(); });
evapBtn.addEventListener('click', e => { CFG.evapEnabled = !CFG.evapEnabled; updateEvapButton(); e.currentTarget.blur(); });
dripBtn.addEventListener('click', e => { spawnDrip(); e.currentTarget.blur(); });
helpBtn.addEventListener('click', () => {
  helpPanel.hidden = !helpPanel.hidden;
  helpBtn.setAttribute('aria-expanded', String(!helpPanel.hidden));
});

/* Mouse & touch drawing/wiping fallback on the mirror canvas (Shift+drag or right-drag to wipe) */
const pointerPen = { id: null, wipe: false, last: null, mid0: null };
function viewPt(e) {
  const r = view.getBoundingClientRect();
  return { x: (e.clientX - r.left) * dpr, y: (e.clientY - r.top) * dpr };
}
view.addEventListener('contextmenu', e => { if (running) e.preventDefault(); });
view.addEventListener('pointerdown', e => {
  if (!running || (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2)) return;
  view.setPointerCapture(e.pointerId);
  const p = viewPt(e);
  pointerPen.id = e.pointerId;
  pointerPen.wipe = e.shiftKey || e.button === 2;
  pointerPen.last = p;
  pointerPen.mid0 = p;
  if (pointerPen.wipe) stamp(p.x, p.y, brushR() * 3.2);
  else penDot(p.x, p.y);
});
view.addEventListener('pointermove', e => {
  if (!running || pointerPen.id !== e.pointerId) return;
  const p = viewPt(e);
  if (pointerPen.wipe) {
    const dx = p.x - pointerPen.last.x, dy = p.y - pointerPen.last.y, dist = Math.hypot(dx, dy);
    const r = brushR() * 3.2, step = r / 2, n = Math.min(CFG.maxStamps, Math.floor(dist / step));
    for (let s = 1; s <= n; s++) { const f = (s * step) / dist; stamp(pointerPen.last.x + dx * f, pointerPen.last.y + dy * f, r, dx, dy); }
    if (n > 0) { const f = (n * step) / dist; pointerPen.last = { x: pointerPen.last.x + dx * f, y: pointerPen.last.y + dy * f }; }
    return;
  }
  const m1 = { x: (pointerPen.last.x + p.x) / 2, y: (pointerPen.last.y + p.y) / 2 };
  penCurve(pointerPen.mid0.x, pointerPen.mid0.y, pointerPen.last.x, pointerPen.last.y, m1.x, m1.y);
  pointerPen.mid0 = m1;
  pointerPen.last = p;
});
function endPointerPen(e) {
  if (pointerPen.id !== e.pointerId) return;
  if (!pointerPen.wipe) {
    penCurve(pointerPen.mid0.x, pointerPen.mid0.y, pointerPen.last.x, pointerPen.last.y, pointerPen.last.x, pointerPen.last.y);
  }
  pointerPen.id = null;
}
view.addEventListener('pointerup', endPointerPen);
view.addEventListener('pointercancel', endPointerPen);
addEventListener('resize', () => { if (running) resize(); });

/* Surface every error on screen (and in the console) instead of failing silently. */
function showFatal(msg) { fatalMsgEl.textContent = msg; fatalEl.style.display = 'block'; }
$('fatal-close').addEventListener('click', () => { fatalEl.style.display = 'none'; });
addEventListener('error', e => showFatal('Error: ' + e.message));
addEventListener('unhandledrejection', e => showFatal('Error: ' + (e.reason && e.reason.message || e.reason)));

if (location.protocol === 'file:') {
  noteEl.textContent = 'Heads up: this file was opened directly. The camera needs localhost or https — see the README.';
}
