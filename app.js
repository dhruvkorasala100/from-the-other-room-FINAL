import { MindARThree } from "mindar-image-three";

// Order must match the order the targets were compiled in (targets/spreads.mind).
const SCENES = [
  { title: "Rice Fields at Dawn", audio: "audio/ricefields.mp3" },
  { title: "The Reservoir, Mississippi", audio: "audio/reservoir.mp3" },
  { title: "Ganesh Temple and Home, Flushing", audio: "audio/ganeshtemple.mp3" },
];

const FADE_IN = 1.2;      // seconds
const FADE_OUT = 1.5;     // seconds
const LOST_GRACE = 1200;  // ms to wait before fading out, so a brief tracking flicker doesn't cut the sound

const $ = (id) => document.getElementById(id);
const statusEl = $("status");
const nowEl = $("now");
const nowText = $("now-text");
const manualButtons = [...document.querySelectorAll("#manual button")];

let ctx;
const buffers = [];
const voices = SCENES.map(() => ({ source: null, gain: null, lostTimer: null, playing: false }));
let current = -1;

function setStatus(msg) { statusEl.textContent = msg; }

function updateHud() {
  if (current >= 0) {
    nowText.textContent = SCENES[current].title;
    nowEl.classList.add("playing");
  } else {
    nowText.textContent = "Point at a spread";
    nowEl.classList.remove("playing");
  }
  manualButtons.forEach((b, i) => b.classList.toggle("on", i === current));
}

async function loadAudio() {
  // Let Web Audio play with the iPhone ringer switch on silent (Safari 17+).
  try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (_) {}
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  await ctx.resume();
  const data = await Promise.all(SCENES.map((s) => fetch(s.audio).then((r) => {
    if (!r.ok) throw new Error(`Could not load ${s.audio}`);
    return r.arrayBuffer();
  })));
  for (const d of data) {
    buffers.push(await new Promise((res, rej) => ctx.decodeAudioData(d, res, rej)));
  }
}

function play(i) {
  const v = voices[i];
  clearTimeout(v.lostTimer);
  v.lostTimer = null;

  // Fade out any other scene that is still sounding.
  voices.forEach((_, j) => { if (j !== i) stop(j); });

  if (v.playing) {
    // Same page came back during its fade-out: bring it back up without restarting.
    const g = v.gain.gain, t = ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(1, t + 0.4);
  } else {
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
  current = i;
  updateHud();
}

function stop(i) {
  const v = voices[i];
  clearTimeout(v.lostTimer);
  v.lostTimer = null;
  if (!v.playing) return;
  const g = v.gain.gain, t = ctx.currentTime;
  g.cancelScheduledValues(t);
  g.setValueAtTime(g.value, t);
  g.linearRampToValueAtTime(0, t + FADE_OUT);
  const src = v.source;
  src.stop(t + FADE_OUT + 0.05);
  src.onended = () => { if (v.source === src) Object.assign(v, { source: null, gain: null, playing: false }); };
  // Mark as not playing now so the next "found" restarts the scene from the beginning.
  v.playing = false;
  v.source = src; // keep reference until it ends
  if (current === i) { current = -1; updateHud(); }
}

function onLost(i) {
  const v = voices[i];
  clearTimeout(v.lostTimer);
  v.lostTimer = setTimeout(() => stop(i), LOST_GRACE);
}

async function startAR() {
  const mindar = new MindARThree({
    container: $("ar"),
    imageTargetSrc: "targets/spreads.mind",
    maxTrack: 1,
    uiLoading: "no",
    uiScanning: "no",
    uiError: "no",
    filterMinCF: 0.0001,
    filterBeta: 0.001,
    warmupTolerance: 3,
    missTolerance: 8,
  });
  const { renderer, scene, camera } = mindar;
  SCENES.forEach((_, i) => {
    const anchor = mindar.addAnchor(i);
    anchor.onTargetFound = () => play(i);
    anchor.onTargetLost = () => onLost(i);
  });
  await mindar.start();
  renderer.setAnimationLoop(() => renderer.render(scene, camera));
}

$("begin").addEventListener("click", async () => {
  const btn = $("begin");
  btn.disabled = true;
  try {
    setStatus("Loading sounds…");
    await loadAudio();
    setStatus("Starting camera…");
    await startAR();
    $("intro").classList.add("hide");
    $("hud").hidden = false;
  } catch (err) {
    console.error(err);
    btn.disabled = false;
    setStatus(
      err && err.name === "NotAllowedError"
        ? "Camera access was blocked. Allow camera access for this site, then tap Begin again."
        : "Something went wrong starting the camera. Reload the page and try again."
    );
  }
});

// Backup for the critique: tap a scene name to play it by hand (tap again to stop).
manualButtons.forEach((b) => b.addEventListener("click", () => {
  const i = Number(b.dataset.scene);
  if (current === i) stop(i); else play(i);
}));
