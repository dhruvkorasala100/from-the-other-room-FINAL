import { Controller } from "./vendor/mindar/mindar-image.prod.js";

// Audio for each spread.
const SCENES = ["audio/ricefields.mp3", "audio/reservoir.mp3", "audio/ganeshtemple.mp3"];

// targets/spreads.mind holds 9 images, compiled in this order:
// the 3 full spreads, then the left and right page of each spread.
// Any of them starts that spread's sound, so it works close up, at an angle, or with one page in view.
const TARGET_SCENE = [0, 1, 2, 0, 0, 1, 1, 2, 2];

const FOUND_PASSES = 2;    // a page has to be recognised this many times in a row before its sound starts
const LOST_MS = 1500;      // how long a page can be out of view before its sound fades out
const FADE_IN = 1.2;       // seconds
const FADE_OUT = 1.5;      // seconds
const SCAN_SIZE = 640;     // the camera frame is scaled so its longer side is this many pixels

const video = document.getElementById("cam");
const hint = document.getElementById("hint");
const toast = document.getElementById("toast");
const flipBtn = document.getElementById("flip");
const scanCanvas = document.createElement("canvas");
const scanCtx = scanCanvas.getContext("2d", { willReadFrequently: true });

// ---------------------------------------------------------------- sound
let ctx = null;
const buffers = [];
const voices = SCENES.map(() => ({ source: null, gain: null, playing: false }));
let current = -1;          // scene whose page is in view
const rawAudio = Promise.all(SCENES.map((u) => fetch(u).then((r) => r.arrayBuffer())));

async function unlockAudio() {
  if (ctx) return;
  try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (_) {}
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  await ctx.resume();
  hint.hidden = true;
  const data = await rawAudio;
  for (const d of data) buffers.push(await new Promise((res, rej) => ctx.decodeAudioData(d.slice(0), res, rej)));
  if (current >= 0) startVoice(current);   // a page was already in view before the tap
}
["pointerdown", "touchend", "click"].forEach((ev) =>
  window.addEventListener(ev, (e) => { if (!flipBtn.contains(e.target)) unlockAudio(); }, { passive: true })
);

function startVoice(i) {
  if (!ctx || buffers.length < SCENES.length) return;
  const v = voices[i];
  if (v.playing) return;
  const src = ctx.createBufferSource();
  src.buffer = buffers[i];
  src.loop = true;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, ctx.currentTime);
  gain.gain.linearRampToValueAtTime(1, ctx.currentTime + FADE_IN);
  src.connect(gain).connect(ctx.destination);
  src.start();
  Object.assign(v, { source: src, gain, playing: true });
}

function stopVoice(i) {
  const v = voices[i];
  if (!v.playing || !ctx) return;
  const g = v.gain.gain, t = ctx.currentTime;
  g.cancelScheduledValues(t);
  g.setValueAtTime(g.value, t);
  g.linearRampToValueAtTime(0, t + FADE_OUT);
  v.source.stop(t + FADE_OUT + 0.05);
  Object.assign(v, { source: null, gain: null, playing: false });  // next time, the scene starts from the beginning
}

// ---------------------------------------------------------------- page recognition
let mindBuffer = null;
let controller = null;
let streak = { scene: -1, count: 0 };
let lastSeen = 0;          // time the current page was last recognised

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
        const { featurePoints } = await c.detect(scanCanvas);
        let hit = -1;
        if (featurePoints.length > 0) {
          // Check the page that is already playing first, then the rest.
          const order = TARGET_SCENE.map((_, t) => t)
            .sort((a, b) => (TARGET_SCENE[b] === current) - (TARGET_SCENE[a] === current));
          for (const t of order) {
            if (gen !== generation) return;
            const { modelViewTransform } = await c.match(featurePoints, t);
            if (modelViewTransform) { hit = TARGET_SCENE[t]; break; }
          }
        }
        if (gen !== generation) return;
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
window.__fotr = { get current() { return current; }, get playing() { return voices.map((v) => v.playing); }, get unlocked() { return !!ctx; } };
