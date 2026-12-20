// Sound, particles, slams, haptics, voice and screen wake: the Cindy effects, tuned for the gym.
// Rewards vary so they stay worth noticing: each set gets one of several small sounds, a PR gets a
// burst in the current tier's style, and the big moments (session done, level, badge) get the full show.

const $ = (s) => document.querySelector(s);
export const prefs = { sound: true, haptics: true, voice: true };
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- Audio (Web Audio, synthesized: no files to load) ----------
const A = {};
function audio() {
  if (!A.ctx) {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    A.ctx = new C();
    const comp = A.ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 4;
    comp.connect(A.ctx.destination);
    A.out = A.ctx.createGain();
    A.out.gain.value = 0.9;
    A.out.connect(comp);
    A.noise = A.ctx.createBuffer(1, A.ctx.sampleRate, A.ctx.sampleRate);
    const ch = A.noise.getChannelData(0);
    for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
  }
  // Safari also stops the clock as "interrupted" (a call, Siri): resume from anything but running.
  if (A.ctx.state !== "running") {
    try {
      const p = A.ctx.resume();
      if (p && p.catch) p.catch(() => {});
    } catch {}
  }
  return A.ctx;
}
// Sounds go out only on a running clock, or inside a touch (which starts it). Otherwise they would
// queue up and all play at once on the next touch.
function live() {
  const c = audio();
  if (!c) return null;
  const ua = navigator.userActivation;
  return c.state === "running" || !ua || ua.isActive ? c : null;
}
export function unlockAudio() {
  const c = audio();
  if (c && (!A.unlocked || c.state !== "running")) {
    A.unlocked = true;
    // A silent blip so iOS lets later sounds play without a touch.
    const o = c.createOscillator();
    const g = c.createGain();
    g.gain.value = 0.0001;
    o.connect(g).connect(c.destination);
    o.start();
    o.stop(c.currentTime + 0.02);
  }
  // iOS speaks only after one utterance was started inside a touch.
  if (!A.spoke && "speechSynthesis" in window) {
    A.spoke = true;
    try {
      const u = new SpeechSynthesisUtterance(" ");
      u.volume = 0;
      speechSynthesis.speak(u);
    } catch {}
  }
}
function env(g, t, a, d, peak) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
}
function tone({ freq = 440, type = "sine", t = 0, a = 0.004, d = 0.15, vol = 0.3, slideTo, lowpass }) {
  if (!prefs.sound) return;
  const c = live();
  if (!c) return;
  const now = c.currentTime + t;
  const o = c.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, now);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, now + a + d);
  const g = c.createGain();
  env(g, now, a, d, vol);
  let node = o;
  if (lowpass) {
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = lowpass;
    o.connect(f);
    node = f;
  }
  node.connect(g);
  g.connect(A.out);
  o.start(now);
  o.stop(now + a + d + 0.05);
}
function noise({ t = 0, d = 0.2, vol = 0.4, freq = 1200, type = "lowpass", q = 0.7 }) {
  if (!prefs.sound) return;
  const c = live();
  if (!c) return;
  const now = c.currentTime + t;
  const src = c.createBufferSource();
  src.buffer = A.noise;
  const f = c.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = c.createGain();
  env(g, now, 0.002, d, vol);
  src.connect(f);
  f.connect(g);
  g.connect(A.out);
  src.start(now);
  src.stop(now + d + 0.05);
}

// The set-done sounds rotate so the hundredth set does not sound like the first.
const SET_SOUNDS = [
  () => { tone({ freq: 170, slideTo: 40, d: 0.3, vol: 0.8 }); noise({ d: 0.12, vol: 0.35, freq: 1600 }); tone({ freq: 880, type: "triangle", t: 0.04, d: 0.16, vol: 0.12 }); },
  () => { tone({ freq: 140, slideTo: 36, d: 0.34, vol: 0.85 }); noise({ d: 0.05, vol: 0.25, freq: 7000, type: "highpass" }); tone({ freq: 660, type: "triangle", t: 0.03, d: 0.1, vol: 0.1 }); tone({ freq: 990, type: "triangle", t: 0.09, d: 0.14, vol: 0.09 }); },
  () => { tone({ freq: 190, slideTo: 48, d: 0.28, vol: 0.75 }); noise({ d: 0.18, vol: 0.28, freq: 900 }); tone({ freq: 1046.5, type: "sine", t: 0.05, d: 0.3, vol: 0.08 }); },
  () => { tone({ freq: 120, slideTo: 32, d: 0.36, vol: 0.9 }); noise({ d: 0.1, vol: 0.3, freq: 2600, type: "bandpass", q: 2 }); [784, 1175].forEach((f, i) => tone({ freq: f, type: "triangle", t: 0.04 + i * 0.06, d: 0.12, vol: 0.08 })); },
];
let setSoundIdx = 0;

export const SFX = {
  tap() {
    tone({ freq: 220, slideTo: 130, d: 0.14, vol: 0.3 });
    noise({ d: 0.03, vol: 0.05, freq: 450 });
  },
  set(n = 0) {
    SET_SOUNDS[(setSoundIdx++ + n) % SET_SOUNDS.length]();
  },
  lastSet() {
    tone({ freq: 160, slideTo: 36, d: 0.4, vol: 0.95 });
    noise({ d: 0.22, vol: 0.45, freq: 1600 });
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone({ freq: f, type: "square", t: 0.06 + i * 0.05, d: 0.12, vol: 0.06, lowpass: 5000 }));
  },
  pr(shift = 1) {
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => tone({ freq: f * shift, type: "square", t: 0.05 + i * 0.05, d: 0.12, vol: 0.075, lowpass: 5000 }));
    tone({ freq: 2093 * shift, type: "triangle", t: 0.32, d: 0.55, vol: 0.07 });
    noise({ t: 0.3, d: 0.5, vol: 0.08, freq: 9000, type: "highpass" });
  },
  fanfare() {
    [[523.25, 659.25, 783.99], [587.33, 739.99, 880], [659.25, 830.61, 987.77, 1318.5]].forEach((chord, i) =>
      chord.forEach((f) => tone({ freq: f, type: "sawtooth", t: 0.05 + i * 0.15, d: i === 2 ? 1 : 0.13, vol: 0.065, lowpass: 3600 })),
    );
    noise({ t: 0.35, d: 0.8, vol: 0.12, freq: 9000, type: "highpass" });
    tone({ freq: 55, t: 0.35, a: 0.02, d: 1, vol: 0.5 });
  },
  levelUp() {
    [392, 523.25, 659.25, 783.99, 1046.5, 1318.5, 1568].forEach((f, i) => tone({ freq: f, type: "triangle", t: i * 0.07, d: 0.25, vol: 0.09 }));
    tone({ freq: 2093, type: "sine", t: 0.5, d: 1.2, vol: 0.08 });
    tone({ freq: 65, t: 0.45, d: 1.1, vol: 0.6 });
  },
  badge() {
    tone({ freq: 880, d: 1, vol: 0.18 });
    tone({ freq: 1318.5, t: 0.12, d: 1.1, vol: 0.13 });
    tone({ freq: 1760, t: 0.24, d: 1.2, vol: 0.09 });
  },
  go() {
    [660, 990, 1320].forEach((f, i) => tone({ freq: f, type: i < 2 ? "sawtooth" : "triangle", d: 0.6, vol: 0.12, lowpass: 3200 }));
    tone({ freq: 140, slideTo: 40, d: 0.4, vol: 0.7 });
    noise({ d: 0.35, vol: 0.2, freq: 3000 });
  },
  count() {
    tone({ freq: 880, type: "triangle", d: 0.12, vol: 0.22 });
  },
  restDone() {
    tone({ freq: 660, type: "triangle", d: 0.14, vol: 0.25 });
    tone({ freq: 990, type: "triangle", t: 0.16, d: 0.22, vol: 0.25 });
  },
  hard() {
    [220, 277.18, 329.63, 440].forEach((f) => tone({ freq: f, type: "sawtooth", a: 0.03, d: 1, vol: 0.1, lowpass: 2400 }));
    tone({ freq: 55, a: 0.02, d: 0.9, vol: 0.6 });
    noise({ d: 0.5, vol: 0.2, freq: 900 });
  },
  easy() {
    tone({ freq: 523.25, d: 0.6, vol: 0.16 });
    tone({ freq: 783.99, t: 0.1, d: 0.7, vol: 0.12 });
  },
  undo() {
    tone({ freq: 620, slideTo: 210, type: "triangle", d: 0.22, vol: 0.16 });
  },
};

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
  if (!prefs.voice || !("speechSynthesis" in window)) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1.02;
    u.pitch = 1;
    u.volume = 1;
    speechSynthesis.speak(u);
  } catch {}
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
  const n = reduced ? Math.round(count / 5) : count;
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
  if (reduced) return burst(innerWidth / 2, innerHeight * 0.6, 60, true);
  const end = performance.now() + seconds * 1000;
  const tick = () => {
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
  const el = $("#slam");
  if (!el) return;
  el.style.setProperty("--sc", palette.rgb);
  el.querySelector("b").textContent = title;
  el.querySelector("span").textContent = sub;
  retrigger(el);
}
export function banner(text) {
  const el = $("#banner");
  if (!el) return;
  el.textContent = text;
  retrigger(el);
}
export function pulseGlow() {
  const el = $("#glow");
  if (!el) return;
  el.classList.add("pulse");
  setTimeout(() => el.classList.remove("pulse"), 120);
}

// ---------- Composite moments ----------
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
  SFX.pr(1 + Math.random() * 0.12);
  buzz([30, 40, 30, 40, 60]);
  flash(0.35);
  burstFrom(el, 90, true);
  slam("PR", text);
}
// The next weight earned: a chime and the line at the top, after a record's own burst if there was one.
export function unlocked(text, delay = 0) {
  setTimeout(() => {
    SFX.badge();
    buzz([30, 50, 30]);
    banner(text);
    burst(innerWidth / 2, innerHeight * 0.16, 40, false);
  }, delay);
}
export function sessionDone(title, sub) {
  SFX.fanfare();
  buzz([40, 60, 40, 60, 120]);
  flash(0.7);
  slam(title, sub);
  setTimeout(() => fountain(1.8), 250);
}
export function levelUp(level, tierName) {
  setTimeout(() => {
    SFX.levelUp();
    buzz([20, 30, 20, 30, 20, 30, 120]);
    flash(0.5);
    burst(innerWidth / 2, innerHeight * 0.42, 120, true);
    slam(`Level ${level}`, tierName || "");
  }, 1500);
}
export function badge(name, delay = 0) {
  setTimeout(() => {
    SFX.badge();
    buzz([30, 50, 30]);
    banner(name);
    burst(innerWidth / 2, innerHeight * 0.22, 50, false);
  }, delay);
}
