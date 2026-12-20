// Sound, haptics, voice and small celebrations for the training flow.
import { createSoundPlayer, DEFAULT_SOUND_VOLUME, soundVolume } from "./sound.js";
import { createCoachVoice } from "./coach-voice.js";
import { createAudioSession } from "./audio-session.js";
export { soundVolume } from "./sound.js";
const $ = (s) => document.querySelector(s);
export const prefs = { sound: true, soundVolume: DEFAULT_SOUND_VOLUME, haptics: true, voice: true, voiceVolume: 85 };
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const player = createSoundPlayer(() => prefs);
const coach = createCoachVoice(() => prefs);
const audioSession = createAudioSession(() => prefs);
export const initVoice = () => coach.init();
export const voiceStatus = () => coach.status();
export const stopVoice = () => coach.stop();
export const SFX = player.sfx;
export function setPreferences(next) {
  Object.assign(prefs, next);
  prefs.soundVolume = soundVolume(prefs.soundVolume);
  player.sync();
  coach.sync();
  audioSession.sync();
}
export const previewSound = (name) => player.play(name, true);
export function unlockAudio() {
  audioSession.unlock();
  player.unlock();
  coach.unlock();
}

let celebrationGeneration = 0;
export function cancelCelebrations() {
  celebrationGeneration++;
  player.stop();
  clearCelebrationPresentation();
}
function celebrateLater(callback, delay) {
  const generation = celebrationGeneration;
  setTimeout(() => {
    if (generation === celebrationGeneration && document.visibilityState !== "hidden") callback();
  }, delay);
}

// ---------- Haptics ----------
export function buzz(pattern) {
  if (!prefs.haptics || !navigator.vibrate) return;
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  try {
    navigator.vibrate(pattern);
  } catch {}
}

// ---------- Voice cues (intervals, mobility) ----------
export function say(text) {
  return coach.say(text);
}

// ---------- Screen wake (keeps the phone on during a session) ----------
let lock = null;
let wantLock = false;
export async function keepAwake(on) {
  wantLock = on;
  try {
    if (on && "wakeLock" in navigator && !lock) {
      lock = await navigator.wakeLock.request("screen");
      lock.addEventListener("release", () => (lock = null));
    } else if (!on && lock) {
      await lock.release();
      lock = null;
    }
  } catch {}
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && wantLock) keepAwake(true);
  if (document.visibilityState === "hidden") {
    cancelCelebrations();
    coach.stop();
    audioSession.release();
  }
});

// ---------- Particles ----------
const canvas = () => $("#fx");
let ctx = null;
const particles = [];
const waves = [];
let running = false;
let palette = { colors: ["#ffffff", "#ffc83d", "#ff8a1f", "#ff4d1f"], rgb: "255,200,61", style: "sparks" };

export function setTier(tier) {
  const rgb = tier.rgb;
  const base = tier.color;
  const extra = {
    sparks: ["#ffffff", "#ffc83d", "#ff8a1f", "#ff4d1f"],
    embers: ["#fff0d6", "#ffb36b", "#e08a4a", "#ff5a1f"],
    shards: ["#ffffff", "#d5dde8", "#9ab0c8", "#29e3ff"],
    gold: ["#ffffff", "#fff1b8", "#ffc83d", "#ff9a1f"],
    rings: ["#ffffff", "#9cf3ff", "#29e3ff", "#1a8cff"],
    aurora: ["#e6fff3", "#3dff9a", "#29e3ff", "#b28cff"],
    nova: ["#ffffff", "#ff9ab4", "#ff4d7a", "#ffc83d"],
    void: ["#f1e8ff", "#b28cff", "#6a3dff", "#29e3ff"],
    sun: ["#ffffff", "#fff1b8", "#ffc83d", "#ff4d1f", "#29e3ff"],
  }[tier.style] || [base];
  palette = { colors: extra, rgb, style: tier.style };
  document.documentElement.style.setProperty("--tier", rgb);
}

function resize() {
  const c = canvas();
  if (!c) return;
  const dpr = Math.min(2, devicePixelRatio || 1);
  c.width = innerWidth * dpr;
  c.height = innerHeight * dpr;
  ctx = c.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
addEventListener("resize", resize);

function kick() {
  if (!ctx) resize();
  if (!running) {
    running = true;
    last = performance.now();
    requestAnimationFrame(frame);
  }
}

export function burst(x, y, count = 40, big = false, style = palette.style) {
  if (reduced || document.visibilityState === "hidden") return;
  const n = count;
  for (let i = 0; i < n; i++) {
    const ang = Math.random() * Math.PI * 2;
    const sp = (big ? 480 : 300) + Math.random() * (big ? 1200 : 760);
    const p = {
      x,
      y,
      vx: Math.cos(ang) * sp,
      vy: Math.sin(ang) * sp - 200,
      life: 1,
      decay: 0.6 + Math.random() * 0.8,
      size: 2 + Math.random() * (big ? 6 : 4),
      color: palette.colors[(Math.random() * palette.colors.length) | 0],
      kind: Math.random() < 0.35 ? "streak" : big && Math.random() < 0.45 ? "confetti" : "dot",
      rot: Math.random() * 6,
      vr: (Math.random() - 0.5) * 14,
      g: 900,
    };
    if (style === "embers") (p.g = -120), (p.vy *= 0.5), (p.decay *= 0.6), (p.kind = "dot");
    if (style === "shards") p.kind = Math.random() < 0.7 ? "shard" : "streak";
    if (style === "aurora") (p.g = -60), (p.vx *= 0.6), (p.vy *= 0.6), (p.decay *= 0.55);
    if (style === "void") (p.vx *= -0.2), (p.vy *= -0.2), (p.g = 0), (p.kind = "streak");
    if (style === "sun" && Math.random() < 0.3) p.kind = "shard";
    particles.push(p);
  }
  const rings = style === "rings" || style === "sun" ? 3 : big ? 2 : 1;
  for (let k = 0; k < rings; k++) waves.push({ x, y, r: 10 + k * 26, life: 1 + k * 0.18, big, rgb: palette.rgb });
  kick();
}

export function burstFrom(el, count = 40, big = false) {
  const r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
  const x = r && r.width ? r.left + r.width / 2 : innerWidth / 2;
  const y = r && r.height ? r.top + r.height / 2 : innerHeight / 2;
  burst(x, y, count, big);
}

// A rising shower from the bottom edge: the session-done finale.
export function fountain(seconds = 1.6) {
  if (reduced) return;
  const generation = celebrationGeneration;
  const end = performance.now() + seconds * 1000;
  const tick = () => {
    if (generation !== celebrationGeneration || document.visibilityState === "hidden") return;
    // Capped, so a 120 Hz screen does not double the load.
    for (let i = 0; i < Math.min(6, 380 - particles.length); i++) {
      particles.push({
        x: Math.random() * innerWidth,
        y: innerHeight + 10,
        vx: (Math.random() - 0.5) * 300,
        vy: -900 - Math.random() * 700,
        life: 1,
        decay: 0.45 + Math.random() * 0.4,
        size: 2 + Math.random() * 5,
        color: palette.colors[(Math.random() * palette.colors.length) | 0],
        kind: Math.random() < 0.5 ? "confetti" : "streak",
        rot: Math.random() * 6,
        vr: (Math.random() - 0.5) * 14,
        g: 900,
      });
    }
    kick();
    if (performance.now() < end) requestAnimationFrame(tick);
  };
  tick();
}

let last = 0;
function frame(now) {
  // A tap handler that runs long stamps `last` after this frame's own time: never step backwards.
  const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
  last = now;
  let more = false;
  try {
    draw(dt);
    more = particles.length > 0 || waves.length > 0;
  } catch {
    // A drawing error must not leave the loop marked as running with no frame to come.
    particles.length = 0;
    waves.length = 0;
    resize();
  }
  if (more) requestAnimationFrame(frame);
  else {
    if (ctx) ctx.clearRect(0, 0, innerWidth, innerHeight);
    running = false;
  }
}

function draw(dt) {
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  ctx.globalCompositeOperation = "lighter";
  for (let i = waves.length - 1; i >= 0; i--) {
    const w = waves[i];
    w.r += (w.big ? 1400 : 900) * dt;
    w.life -= dt * 1.7;
    if (w.life <= 0) {
      waves.splice(i, 1);
      continue;
    }
    ctx.strokeStyle = `rgba(${w.rgb},${Math.min(1, w.life) * 0.65})`;
    ctx.lineWidth = 2 + w.life * 9;
    ctx.beginPath();
    ctx.arc(w.x, w.y, Math.max(0, w.r), 0, Math.PI * 2);
    ctx.stroke();
  }
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.vy += p.g * dt;
    p.vx *= 0.985;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.rot += p.vr * dt;
    p.life -= p.decay * dt;
    if (p.life <= 0 || p.y > innerHeight + 60 || p.y < -200) {
      particles.splice(i, 1);
      continue;
    }
    ctx.globalAlpha = Math.min(1, p.life * 1.4);
    ctx.fillStyle = ctx.strokeStyle = p.color;
    if (p.kind === "streak") {
      ctx.lineWidth = p.size * 0.7;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.vx * 0.035, p.y - p.vy * 0.035);
      ctx.stroke();
    } else if (p.kind === "confetti" || p.kind === "shard") {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      if (p.kind === "shard") {
        ctx.beginPath();
        ctx.moveTo(0, -p.size * 1.6);
        ctx.lineTo(p.size * 0.6, 0);
        ctx.lineTo(0, p.size * 1.6);
        ctx.lineTo(-p.size * 0.6, 0);
        ctx.closePath();
        ctx.fill();
      } else ctx.fillRect(-p.size, -p.size * 0.4, p.size * 2, p.size * 0.8);
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

// ---------- Overlays ----------
function retrigger(el, cls = "go") {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}
export function flash(strength = 0.6) {
  if (reduced) return;
  const el = $("#flash");
  if (el && el.animate) el.animate([{ opacity: strength }, { opacity: 0 }], { duration: reduced ? 200 : 520, easing: "ease-out" });
}
export function slam(title, sub = "") {
  enqueueCelebration({ kind: "session", title, sub });
}
export function banner(text, delay = 0) {
  celebrateLater(() => enqueueCelebration({ kind: "badge", title: text, compact: true }), delay);
}
export function pulseGlow() {
  const el = $("#glow");
  if (!el) return;
  el.classList.add("pulse");
  setTimeout(() => el.classList.remove("pulse"), 120);
}

// ---------- Composite moments ----------
// One presentation at a time. The finish screen keeps the permanent achievements;
// this queue is intentionally short so an earned moment never becomes a roadblock.
const celebrationQueue = [];
const presentationTimers = new Set();
let activeCelebration = null;
let celebrationReturnFocus = null;
const MEDALS = {
  pr: '<path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9Z"/>',
  level: '<path d="m6 13 6-6 6 6M6 19l6-6 6 6"/>',
  session: '<path d="M8 3h8v7a4 4 0 0 1-8 0V3ZM8 5H4v3a4 4 0 0 0 4 4m8-7h4v3a4 4 0 0 1-4 4M12 14v5m-4 2h8"/>',
  exercise: '<path d="m5 12 4 4L19 6"/>',
};
const KICKERS = { pr: "NEW RECORD", level: "LEVEL UP", session: "SESSION COMPLETE", exercise: "EXERCISE COMPLETE" };
function presentationLater(callback, delay) {
  const id = setTimeout(() => {
    presentationTimers.delete(id);
    callback();
  }, delay);
  presentationTimers.add(id);
}
function hidePresentation() {
  for (const selector of ["#slam", "#banner"]) {
    const el = $(selector);
    if (!el) continue;
    const close = el.querySelector(".celebration-dismiss");
    if (close) {
      close.tabIndex = -1;
      if (document.activeElement === close && celebrationReturnFocus?.isConnected) celebrationReturnFocus.focus();
    }
    el.classList.remove("go");
    el.setAttribute("aria-hidden", "true");
  }
}
function clearCelebrationPresentation() {
  for (const timer of presentationTimers) clearTimeout(timer);
  presentationTimers.clear();
  celebrationQueue.length = 0;
  activeCelebration = null;
  hidePresentation();
  celebrationReturnFocus = null;
  particles.length = waves.length = 0;
  if (ctx) ctx.clearRect(0, 0, innerWidth, innerHeight);
}
function enqueueCelebration(moment) {
  if (document.visibilityState === "hidden") return;
  if (activeCelebration?.compact && !moment.compact) {
    // A personal record or level never waits behind a minor progress ribbon.
    for (const timer of presentationTimers) clearTimeout(timer);
    presentationTimers.clear();
    hidePresentation();
    activeCelebration = null;
  }
  if (activeCelebration) {
    // Keep major achievements and at most two waiting ribbons. Any further badge
    // is still visible in the permanent session summary.
    if (moment.compact && celebrationQueue.filter((entry) => entry.compact).length >= 2) return;
    if (celebrationQueue.length < 4) celebrationQueue.push(moment);
    return;
  }
  presentCelebration(moment);
}
function presentCelebration(moment) {
  const el = $(moment.compact ? "#banner" : "#slam");
  if (!el || document.visibilityState === "hidden") return;
  activeCelebration = moment;
  const duration = moment.compact ? 1350 : moment.kind === "session" ? 1100 : moment.kind === "exercise" ? 1500 : 2100;
  if (moment.compact) {
    el.textContent = moment.title;
  } else {
    celebrationReturnFocus = document.activeElement;
    const close = el.querySelector(".celebration-dismiss");
    if (close) close.tabIndex = 0;
    el.dataset.kind = moment.kind;
    el.querySelector(".celebration-kicker").textContent = KICKERS[moment.kind] || KICKERS.session;
    el.querySelector(".celebration-title").textContent = moment.title;
    el.querySelector(".celebration-copy").textContent = moment.sub || "A little stronger. Keep going.";
    const hint = el.querySelector(".celebration-hint");
    if (hint) hint.textContent = moment.kind === "exercise" ? "Tap to dismiss" : "Tap anywhere to continue";
    el.querySelector(".celebration-medal").innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${MEDALS[moment.kind] || MEDALS.session}</svg>`;
  }
  el.style.setProperty("--celebration-duration", `${duration}ms`);
  el.setAttribute("aria-hidden", "false");
  retrigger(el);
  if (moment.sound) SFX[moment.sound]();
  if (moment.haptic) buzz(moment.haptic);
  if (!moment.compact) {
    const major = moment.kind === "pr" || moment.kind === "level";
    burst(innerWidth / 2, innerHeight * .42, major ? 54 : 26, major);
  }
  presentationLater(() => {
    hidePresentation();
    // Keep the slot reserved during the small gap so new moments cannot overlap.
    presentationLater(() => {
      activeCelebration = null;
      const next = celebrationQueue.shift();
      if (next) presentCelebration(next);
    }, 100);
  }, duration);
}
// Tapping the backdrop or the close button consumes the tap and ends this sequence.
// Focus stays where it was; this brief status is deliberately not a modal dialog.
document.addEventListener("click", (event) => {
  if (event.target.closest?.("[data-celebration-dismiss]")) cancelCelebrations();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && activeCelebration) {
    event.preventDefault();
    cancelCelebrations();
  }
});

const SET_WORDS = ["Clean", "Solid", "Strong", "Smooth", "Locked in", "Good set"];
export function setDone(el, { last = false, n = 0 } = {}) {
  if (last) {
    SFX.lastSet();
    buzz([20, 40, 30]);
    burstFrom(el, 46, false);
    pulseGlow();
  } else {
    SFX.set(n);
    buzz(18);
    burstFrom(el, 18 + ((n * 7) % 14), false);
  }
  return SET_WORDS[(n + Math.floor(Math.random() * 3)) % SET_WORDS.length];
}
export function pr(el, text) {
  enqueueCelebration({ kind: "pr", title: "Personal best", sub: text, sound: "pr", haptic: [24, 45, 42] });
}
// A transient acknowledgement over the normal rest screen; never changes its clock.
export function exerciseComplete(name, done, left) {
  enqueueCelebration({ kind: "exercise", title: name, sub: `${done} done · ${left} to go` });
}
// The next weight earned: a chime and the line at the top, after a record's own burst if there was one.
export function unlocked(text, delay = 0) {
  celebrateLater(() => {
    enqueueCelebration({ kind: "badge", title: text, compact: true, sound: "badge", haptic: [20, 45, 25] });
  }, delay);
}
export function sessionDone(title, sub) {
  enqueueCelebration({ kind: "session", title, sub, sound: "fanfare", haptic: [30, 50, 50] });
}
export function levelUp(level, tierName) {
  celebrateLater(() => {
    enqueueCelebration({ kind: "level", title: `Level ${level}`, sub: tierName || "Your consistency is adding up.", sound: "levelUp", haptic: [20, 35, 20, 35, 50] });
  }, 1500);
}
export function badge(name, delay = 0) {
  celebrateLater(() => {
    enqueueCelebration({ kind: "badge", title: `Badge earned · ${name}`, compact: true, sound: "badge", haptic: [20, 45, 25] });
  }, delay);
}

// Preview only: no XP, records, settings, or rewards are changed.
export function previewCelebration(kind) {
  const previews = {
    pr: { kind: "pr", title: "Personal best", sub: "DB shoulder press · 10 reps at 17.5 kg", sound: "pr", haptic: [24, 45, 42] },
    level: { kind: "level", title: "Level 8", sub: "Iron · built one session at a time", sound: "levelUp", haptic: [20, 35, 20, 35, 50] },
    session: { kind: "session", title: "In the books", sub: "Upper A · another session banked", sound: "fanfare", haptic: [30, 50, 50] },
  };
  if (!previews[kind]) return;
  cancelCelebrations();
  enqueueCelebration(previews[kind]);
}
