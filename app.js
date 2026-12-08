import { Controller } from "./vendor/mindar/mindar-image.prod.js";
import { enhance, localNormalize } from "./lighting.js";

// Audio for each spread.
const SCENES = ["audio/ricefields.mp3", "audio/reservoir.mp3", "audio/ganeshtemple.mp3"];

// targets/spreads.mind holds 30 images, compiled in this order:
//  0-8    the digital artwork: 3 full spreads, then the left and right page of each spread
//  9-17   the same, made from photos of the printed book (true print colours, layout and fold shadow)
//  18-26  each printed spread seen steeply from the left, from the right, and tilted back
//  27-29  each printed spread tipped forward (bottom edge away)
// Any of them starts that spread's sound, so it works close up, at steep angles, or with one page in view.
const TARGET_SCENE = [0, 1, 2, 0, 0, 1, 1, 2, 2, 0, 1, 2, 0, 0, 1, 1, 2, 2, 0, 0, 0, 1, 1, 1, 2, 2, 2, 0, 1, 2];
const PRINT_FIRST = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 0, 1, 2, 3, 4, 5, 6, 7, 8];

const LOOP_SECONDS = 60;   // each scene is a one-minute seamless loop
const RESUME_BACK = 1.5;   // when a page comes back, resume this many seconds before where it faded out
const VOLUME = 0.7;        // overall level (about 3 dB below full)
const FOUND_HITS = 2;      // a page has to be recognised in 2 of the last 4 camera checks before its sound starts
const WINDOW = 4;
const LOST_MS = 1500;      // how long a page can be out of view before its sound fades out
const FADE_IN = 2.5;       // seconds: a page's sound rises from silence
const FADE_OUT = 3.0;      // seconds: a page's sound drifts away when the book leaves the camera
const TURN_OUT = 3.0;      // seconds: on a page turn, the old place drifts down...
const TURN_OVERLAP = 1.2;  // ...and the new place starts rising this far into it, once the old one is already quiet
const SCAN_SIZE = 640;     // the camera frame is scaled so its longer side is this many pixels

const video = document.getElementById("cam");
const hint = document.getElementById("hint");
const toast = document.getElementById("toast");
const flipBtn = document.getElementById("flip");
const scanCanvas = document.createElement("canvas");
const scanCtx = scanCanvas.getContext("2d", { willReadFrequently: true });
const mirrorCanvas = document.createElement("canvas");   // flipped copy, for webcams that send a mirrored picture
const mirrorCtx = mirrorCanvas.getContext("2d", { willReadFrequently: true });
const lightCanvas = document.createElement("canvas");    // brightness/contrast-corrected copy for difficult lighting
const zoomCanvas = document.createElement("canvas");     // magnified window of the frame
const zoomCtx = zoomCanvas.getContext("2d", { willReadFrequently: true });
// Ways of looking at each camera frame. "normal" first; the others help with dark, washed-out,
// tinted, glary or shadowed pages, with webcams that mirror the picture, and (zoomed windows)
// when the sofa and glare leave only the outer corners of a spread visible.
const VIEWS = ["normal", "corrected", "local", "mirrored", "zoom-left", "zoom-right", "zoom-left-local", "zoom-right-local"];
const HOLD_MAX_MS = 20000;  // leaning in on the sofa keeps the current place playing, up to this long

// ---------------------------------------------------------------- sound
let ctx = null;
const buffers = [];
const loopStart = [];      // where the sound begins in each decoded file (skips MP3 padding)
const voices = SCENES.map(() => ({ source: null, gain: null, playing: false, offset: 0, startedAt: 0, startOffset: 0, stopTimer: null }));
let master = null;
let current = -1;          // scene whose page is in view
const rawAudio = Promise.all(SCENES.map((u) => fetch(u).then((r) => r.arrayBuffer())));

async function unlockAudio() {
  if (ctx) return;
  try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (_) {}
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  await ctx.resume();
  master = ctx.createGain();
  master.gain.value = VOLUME;
  master.connect(ctx.destination);
  hint.hidden = true;
  const data = await rawAudio;
  for (const d of data) {
    const buf = await new Promise((res, rej) => ctx.decodeAudioData(d.slice(0), res, rej));
    buffers.push(buf);
    loopStart.push(firstSound(buf));
  }
  if (current >= 0) startVoice(current);   // a page was already in view before the tap
}
["pointerdown", "touchend", "click"].forEach((ev) =>
  window.addEventListener(ev, (e) => { if (!flipBtn.contains(e.target)) unlockAudio(); }, { passive: true })
);

// MP3 files start with a few milliseconds of encoder padding; find where the sound really begins
// so the one-minute loop joins without a gap.
function firstSound(buf) {
  const limit = Math.min(buf.length, Math.round(buf.sampleRate * 0.2));
  for (let n = 0; n < limit; n++) {
    for (let c = 0; c < buf.numberOfChannels; c++) {
      if (Math.abs(buf.getChannelData(c)[n]) > 1e-4) return n / buf.sampleRate;
    }
  }
  return 0;
}

// Smooth fades shaped the way we hear loudness (in decibels, easing in and out at both ends),
// so a place drifts away and another arrives without anything feeling sudden.
const FLOOR_DB = -32;   // fades move evenly through the audible range, then settle to silence
function fadeTo(param, target, seconds, delay = 0) {
  const t = ctx.currentTime;
  const from = param.value;
  if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(t);
  else { param.cancelScheduledValues(t); param.setValueAtTime(from, t); }
  const toDb = (g) => (g <= 0.025 ? FLOOR_DB : 20 * Math.log10(g));
  const d0 = toDb(from), d1 = toDb(target);
  const steps = 128, curve = new Float32Array(steps);
  for (let k = 0; k < steps; k++) {
    const x = k / (steps - 1);
    const ease = 0.5 - 0.5 * Math.cos(Math.PI * x);
    curve[k] = Math.pow(10, (d0 + (d1 - d0) * ease) / 20);
  }
  curve[0] = from;
  curve[steps - 1] = target;
  param.setValueCurveAtTime(curve, t + 0.01 + delay, seconds);
}

function startVoice(i, delay = 0) {
  if (!ctx || buffers.length < SCENES.length) return;
  const v = voices[i];
  if (v.playing) return;
  if (v.source && v.stopTimer) {
    // The page came back while its sound was still fading out: bring the same sound back up.
    clearTimeout(v.stopTimer); v.stopTimer = null;
    fadeTo(v.gain.gain, 1, FADE_IN * 0.6);
    v.playing = true;
    return;
  }
  const buf = buffers[i];
  const ls = loopStart[i];
  const le = Math.min(buf.duration, ls + LOOP_SECONDS);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.loop = true;
  src.loopStart = ls;
  src.loopEnd = le;
  const gain = ctx.createGain();
  gain.gain.value = 0;
  src.connect(gain).connect(master);
  src.start(ctx.currentTime + delay, ls + v.offset);   // resume where this page left off
  fadeTo(gain.gain, 1, FADE_IN, delay);
  Object.assign(v, { source: src, gain, playing: true, startedAt: ctx.currentTime + delay, startOffset: v.offset });
}

function stopVoice(i, fade = FADE_OUT) {
  const v = voices[i];
  if (!v.playing || !ctx) return;
  const t = ctx.currentTime;
  fadeTo(v.gain.gain, 0, fade);
  // Remember where this page's sound was, so coming back resumes it (a little before the fade began).
  const loopLen = Math.min(LOOP_SECONDS, buffers[i].duration - loopStart[i]);
  const pos = (v.startOffset + Math.max(0, t - v.startedAt)) % loopLen;
  // (If it never got past its quiet breath, keep its place exactly.)
  v.offset = t < v.startedAt ? v.startOffset : (pos - RESUME_BACK + loopLen) % loopLen;
  v.playing = false;
  const src = v.source;
  v.stopTimer = setTimeout(() => {
    try { src.stop(); } catch (_) {}
    if (v.source === src) Object.assign(v, { source: null, gain: null });
    v.stopTimer = null;
  }, fade * 1000 + 150);
}

// ---------------------------------------------------------------- page recognition
let mindBuffer = null;
let controller = null;
let recent = [];           // results of the last few camera checks (scene index or -1)
let lastSeen = 0;          // time the current page was last recognised
let lastRecognised = 0;    // time any page was truly recognised (the sofa hold can't extend past HOLD_MAX_MS)
let preferred = "normal";  // the way of looking that last recognised a page is tried first
let fallbackTurn = 0;      // rotates through the other ways of looking, one per check
let emptyRun = 0;          // checks in a row that found nothing
let mirrorCam = false;     // true once this camera is known to send a mirrored picture; frames are then un-flipped
let mirrorHits = 0;

function remember(s) {
  recent.push(s);
  if (recent.length > WINDOW) recent.shift();
}

function pageSeen(s) {
  remember(s);
  lastRecognised = performance.now();
  if (s === current) { lastSeen = lastRecognised; return; }
  // A page that is only recognised now and then (soft skies, glare) still counts once it shows up twice in the last few checks.
  if (recent.filter((x) => x === s).length >= FOUND_HITS) {
    let delay = 0;
    // Turning to a new page: the old place drifts down, and once it is quiet the new one rises underneath.
    if (current >= 0 && voices[current].playing) { stopVoice(current, TURN_OUT); delay = TURN_OVERLAP; }
    current = s;
    lastSeen = lastRecognised;
    startVoice(s, delay);
  }
}

function nothingSeen() {
  remember(-1);
}

function checkLost() {
  if (current >= 0 && performance.now() - lastSeen > LOST_MS) {
    stopVoice(current);
    current = -1;
  }
}

function frameFor(view) {
  if (view === "mirrored") return mirrorFrame();
  if (view === "corrected") return enhance(scanCanvas, lightCanvas);
  if (view === "local") return localNormalize(scanCanvas, lightCanvas);
  if (view.startsWith("zoom")) {
    const src = view.endsWith("local") ? localNormalize(scanCanvas, lightCanvas) : scanCanvas;
    return zoomWindow(src, view.includes("left") ? 0 : 0.4);
  }
  return scanCanvas;
}

// A magnified window (60% of the frame), so the corners of a spread fill more of what the recogniser sees.
function zoomWindow(src, fx) {
  const w = src.width, h = src.height;
  zoomCtx.drawImage(src, w * fx, h * 0.2, w * 0.6, h * 0.6, 0, 0, w, h);
  return zoomCanvas;
}

// How much of the frame is the cobalt sofa. Used only to keep the current place playing while
// someone leans in close to the sofa (the sofa is the same on every page, so it never starts a page).
function sofaFraction() {
  const { width: w, height: h } = scanCanvas;
  const d = scanCtx.getImageData(0, 0, w, h).data;
  let blue = 0, total = 0;
  for (let i = 0; i < d.length; i += 16) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    total++;
    if (b > 120 && b - r > 70 && b - g > 35) blue++;
  }
  return blue / total;
}

function mirrorFrame() {
  mirrorCtx.setTransform(-1, 0, 0, 1, mirrorCanvas.width, 0);
  mirrorCtx.drawImage(scanCanvas, 0, 0);
  return mirrorCanvas;
}

// Returns the scene whose page is in the frame, or -1.
async function recognise(c, frame, gen) {
  const { featurePoints } = await c.detect(frame);
  if (!featurePoints.length) return -1;
  // Check the page that is already playing first, then the rest.
  const order = PRINT_FIRST.slice().sort((a, b) => (TARGET_SCENE[b] === current) - (TARGET_SCENE[a] === current));
  for (const t of order) {
    if (gen !== generation) return -1;
    const { modelViewTransform } = await c.match(featurePoints, t);
    if (modelViewTransform) return TARGET_SCENE[t];
  }
  return -1;
}

async function makeController(w, h) {
  if (controller && controller.worker) controller.worker.terminate();
  controller = null;
  if (!mindBuffer) mindBuffer = await fetch("targets/spreads.mind").then((r) => r.arrayBuffer());
  const c = new Controller({ inputWidth: w, inputHeight: h, maxTrack: 1 });
  c.addImageTargetsFromBuffer(mindBuffer.slice(0));
  controller = c;
}

let generation = 0;  // bumps whenever the camera changes, so an old scan loop stops itself

async function scanLoop(gen) {
  while (gen === generation) {
    const c = controller;
    if (c && video.readyState >= 2) {
      scanCtx.setTransform(mirrorCam ? -1 : 1, 0, 0, 1, mirrorCam ? scanCanvas.width : 0, 0);
      scanCtx.drawImage(video, 0, 0, scanCanvas.width, scanCanvas.height);
      scanCtx.setTransform(1, 0, 0, 1, 0, 0);
      try {
        // Look at the frame the way that worked last; if that finds nothing, also try one other way
        // (corrected lighting, local lighting, or mirrored), rotating each check. At most two looks per check.
        // When a special way of looking is preferred, every other check falls back to the plain view,
        // so an ordinary page is picked up again straight away.
        const others = VIEWS.filter((v) => v !== preferred && v !== "normal");
        const turn = fallbackTurn++;
        const second = preferred === "normal" ? others[turn % others.length]
          : turn % 2 === 0 ? "normal" : others[(turn >> 1) % others.length];
        const tries = [preferred, second];
        let hit = -1;
        for (const view of tries) {
          hit = await recognise(c, frameFor(view), gen);
          if (gen !== generation) return;
          if (hit >= 0) { preferred = view; break; }
        }
        if (hit >= 0) {
          emptyRun = 0;
          // Pages keep turning up only in the mirrored view: this camera flips its picture, so un-flip every frame from now on.
          if (preferred === "mirrored") { if (++mirrorHits >= 2) { mirrorCam = !mirrorCam; preferred = "normal"; mirrorHits = 0; } }
          else mirrorHits = 0;
        } else {
          if (++emptyRun >= 3) preferred = "normal";   // nothing in view for a while: go back to looking the plain way first
          // Leaning in close to the sofa: no page detail is visible, so keep the current place playing.
          const now = performance.now();
          if (current >= 0 && now - lastRecognised < HOLD_MAX_MS && sofaFraction() > 0.06) lastSeen = now;
        }
        if (hit >= 0) pageSeen(hit); else nothingSeen();
      } catch (err) {
        console.error(err);
      }
    }
    checkLost();
    await new Promise((r) => setTimeout(r, 60));
  }
}

// ---------------------------------------------------------------- camera
let stream = null;
let cams = [];
let camIndex = -1;

async function openCamera(deviceId) {
  if (stream) stream.getTracks().forEach((t) => t.stop());
  const constraints = {
    audio: false,
    video: deviceId
      ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
      : { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
  };
  stream = await navigator.mediaDevices.getUserMedia(constraints);
  video.srcObject = stream;
  await video.play();
  if (!video.videoWidth) await new Promise((r) => video.addEventListener("loadedmetadata", r, { once: true }));

  const settings = stream.getVideoTracks()[0].getSettings();
  video.classList.toggle("mirror", settings.facingMode === "user");

  const scale = SCAN_SIZE / Math.max(video.videoWidth, video.videoHeight);
  scanCanvas.width = Math.round(video.videoWidth * scale);
  scanCanvas.height = Math.round(video.videoHeight * scale);
  mirrorCanvas.width = lightCanvas.width = zoomCanvas.width = scanCanvas.width;
  mirrorCanvas.height = lightCanvas.height = zoomCanvas.height = scanCanvas.height;
  await makeController(scanCanvas.width, scanCanvas.height);

  generation++;
  scanLoop(generation);
  return settings.deviceId;
}

function showToast(msg, ms = 1800) {
  toast.textContent = msg;
  toast.hidden = false;
  clearTimeout(showToast.t);
  showToast.t = setTimeout(() => { toast.hidden = true; }, ms);
}

// Step through every camera on the device: front/back (and other lenses) on a phone, built-in/external on a laptop.
let switching = false;
flipBtn.addEventListener("click", async () => {
  if (switching) return;
  switching = true;
  try {
    cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
    if (cams.length < 2) return;
    const liveId = stream && stream.getVideoTracks()[0].getSettings().deviceId;
    if (camIndex < 0) camIndex = Math.max(0, cams.findIndex((c) => c.deviceId === liveId));
    camIndex = (camIndex + 1) % cams.length;
    await openCamera(cams[camIndex].deviceId);
    showToast(cams[camIndex].label || `Camera ${camIndex + 1}`);
  } catch (err) {
    console.error(err);
    showToast("Couldn't switch camera");
  } finally {
    switching = false;
  }
});

document.addEventListener("visibilitychange", () => {
  if (!ctx) return;
  if (document.hidden) ctx.suspend(); else ctx.resume();
});

(async () => {
  try {
    await openCamera();
    if (!ctx) hint.hidden = false;
    cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
    flipBtn.hidden = cams.length < 2;
  } catch (err) {
    console.error(err);
    showToast("Allow camera access, then reload", 60000);
  }
})();

// Small read-only hook used by the automated test.
window.__fotr = {
  get current() { return current; },
  get playing() { return voices.map((v) => v.playing); },
  get unlocked() { return !!ctx; },
  get gains() { return voices.map((v) => (v.gain ? Math.round(v.gain.gain.value * 100) / 100 : 0)); },
  get positions() {
    return voices.map((v, i) => {
      if (!ctx || !buffers[i]) return null;
      const loopLen = Math.min(LOOP_SECONDS, buffers[i].duration - loopStart[i]);
      return v.playing ? (v.startOffset + Math.max(0, ctx.currentTime - v.startedAt)) % loopLen : v.offset;
    });
  },
};
