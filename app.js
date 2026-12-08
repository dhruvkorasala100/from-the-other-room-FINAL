import { Controller } from "./vendor/mindar/mindar-image.prod.js";

// Audio for each spread.
const SCENES = ["audio/ricefields.mp3", "audio/reservoir.mp3", "audio/ganeshtemple.mp3"];

// targets/spreads.mind holds 9 images, compiled in this order:
// the 3 full spreads, then the left and right page of each spread.
// Any of them starts that spread's sound, so it works close up, at an angle, or with one page in view.
const TARGET_SCENE = [0, 1, 2, 0, 0, 1, 1, 2, 2];

const LOOP_SECONDS = 60;   // each scene is a one-minute seamless loop
const RESUME_BACK = 1.5;   // when a page comes back, resume this many seconds before where it faded out
const VOLUME = 0.7;        // overall level (about 3 dB below full)
const FOUND_PASSES = 2;    // a page has to be recognised this many times in a row before its sound starts
const LOST_MS = 1500;      // how long a page can be out of view before its sound fades out
const FADE_IN = 1.5;       // seconds
const FADE_OUT = 1.5;      // seconds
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
const voices = SCENES.map(() => ({ source: null, gain: null, playing: false, offset: 0, startedAt: 0, startOffset: 0 }));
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

function startVoice(i) {
  if (!ctx || buffers.length < SCENES.length) return;
  const v = voices[i];
  if (v.playing) return;
  const buf = buffers[i];
  const ls = loopStart[i];
  const le = Math.min(buf.duration, ls + LOOP_SECONDS);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.loop = true;
  src.loopStart = ls;
  src.loopEnd = le;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, ctx.currentTime);
  gain.gain.linearRampToValueAtTime(1, ctx.currentTime + FADE_IN);
  src.connect(gain).connect(master);
  src.start(0, ls + v.offset);   // resume where this page left off
  Object.assign(v, { source: src, gain, playing: true, startedAt: ctx.currentTime, startOffset: v.offset });
}

function stopVoice(i) {
  const v = voices[i];
  if (!v.playing || !ctx) return;
  const g = v.gain.gain, t = ctx.currentTime;
  g.cancelScheduledValues(t);
  g.setValueAtTime(g.value, t);
  g.linearRampToValueAtTime(0, t + FADE_OUT);
  v.source.stop(t + FADE_OUT + 0.05);
  // Remember where this page's sound was, so coming back resumes it (a little before the fade began).
  const loopLen = Math.min(LOOP_SECONDS, buffers[i].duration - loopStart[i]);
  const pos = (v.startOffset + (t - v.startedAt)) % loopLen;
  v.offset = (pos - RESUME_BACK + loopLen) % loopLen;
  Object.assign(v, { source: null, gain: null, playing: false });
}

// ---------------------------------------------------------------- page recognition
let mindBuffer = null;
let controller = null;
let streak = { scene: -1, count: 0 };
let lastSeen = 0;          // time the current page was last recognised
let preferMirror = false;  // set once a mirrored picture has been recognised, so it is tried first

function pageSeen(s) {
  if (streak.scene === s) streak.count++; else streak = { scene: s, count: 1 };
  if (s === current) { lastSeen = performance.now(); return; }
  if (streak.count >= FOUND_PASSES) {
    if (current >= 0) stopVoice(current);
    current = s;
    lastSeen = performance.now();
    startVoice(s);
  }
}

function nothingSeen() {
  streak = { scene: -1, count: 0 };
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
  const order = TARGET_SCENE.map((_, t) => t)
    .sort((a, b) => (TARGET_SCENE[b] === current) - (TARGET_SCENE[a] === current));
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
        const views = preferMirror ? [true, false] : [false, true];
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
  get positions() {
    return voices.map((v, i) => {
      if (!ctx || !buffers[i]) return null;
      const loopLen = Math.min(LOOP_SECONDS, buffers[i].duration - loopStart[i]);
      return v.playing ? (v.startOffset + (ctx.currentTime - v.startedAt)) % loopLen : v.offset;
    });
  },
};
