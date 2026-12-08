import { Controller } from "./vendor/mindar/mindar-image.prod.js";

// Audio for each spread.
const SCENES = ["audio/ricefields.mp3", "audio/reservoir.mp3", "audio/ganeshtemple.mp3"];

// targets/spreads.mind holds 18 images, compiled in this order:
//  0-8   the digital artwork: 3 full spreads, then the left and right page of each spread
//  9-17  the same, made from photos of the printed book (true print colours, layout and fold shadow)
// Any of them starts that spread's sound, so it works close up, at an angle, or with one page in view.
const TARGET_SCENE = [0, 1, 2, 0, 0, 1, 1, 2, 2, 0, 1, 2, 0, 0, 1, 1, 2, 2];
const PRINT_FIRST = [9, 10, 11, 12, 13, 14, 15, 16, 17, 0, 1, 2, 3, 4, 5, 6, 7, 8];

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
let emptyChecks = 0;
let lastSeen = 0;          // time the current page was last recognised
let preferMirror = false;  // set once a mirrored picture has been recognised, so it is tried first

function remember(s) {
  recent.push(s);
  if (recent.length > WINDOW) recent.shift();
}

function pageSeen(s) {
  remember(s);
  emptyChecks = 0;
  if (s === current) { lastSeen = performance.now(); return; }
  // A page that is only recognised now and then (soft skies, glare) still counts once it shows up twice in the last few checks.
  if (recent.filter((x) => x === s).length >= FOUND_HITS) {
    let delay = 0;
    // Turning to a new page: the old place drifts down, and once it is quiet the new one rises underneath.
    if (current >= 0 && voices[current].playing) { stopVoice(current, TURN_OUT); delay = TURN_OVERLAP; }
    current = s;
    lastSeen = performance.now();
    startVoice(s, delay);
  }
}

function nothingSeen() {
  remember(-1);
  emptyChecks++;
}

function checkLost() {
  if (current >= 0 && performance.now() - lastSeen > LOST_MS) {
    stopVoice(current);
    current = -1;
  }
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
      scanCtx.drawImage(video, 0, 0, scanCanvas.width, scanCanvas.height);
      try {
        // Try the picture as it comes, then a mirrored copy (some laptop webcams flip the image).
        // The mirrored copy is tried every third empty check, to keep things quick.
        const views = preferMirror ? [true, false] : emptyChecks % 3 === 2 ? [false, true] : [false];
        let hit = -1;
        for (const mirrored of views) {
          const frame = mirrored ? mirrorFrame() : scanCanvas;
          hit = await recognise(c, frame, gen);
          if (gen !== generation) return;
          if (hit >= 0) { preferMirror = mirrored; break; }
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
  mirrorCanvas.width = scanCanvas.width;
  mirrorCanvas.height = scanCanvas.height;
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
