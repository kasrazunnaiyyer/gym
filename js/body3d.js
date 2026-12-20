// The 3D body in the Dream studio: one person, two models to choose from, and one shape per
// body part from soft to defined. The bodies are private: they are not among the app's public files.
// They come from the PC's own preview server or the signed-in account's private store, once per
// version, and stay on the phone. Without them the studio shows its drawn outline instead.
import * as CLOUD from "./cloud.js";
import { esc, toast } from "./ui.js";

export const PARTS = [
  ["face", "Face", "Fuller", "Leaner"],
  ["shoulders", "Shoulders", "Narrow", "Broad"],
  ["chest", "Chest", "Soft", "Defined"],
  ["arms", "Arms", "Slim", "Muscular"],
  ["waist", "Waist", "Wide", "Trim"],
  ["legs", "Legs", "Fuller", "Slimmer"],
];
const IDS = PARTS.map(([id]) => id);
const VIEWS = { front: ["90deg 88deg 105%"], side: ["180deg 88deg 105%"], back: ["270deg 88deg 105%"], face: ["90deg 85deg 0.5m", "0m 0.38m 0m"] };
// How far each part moves at the two ends (50 = the body as it was generated).
const SOFT = { face: 2.8, shoulders: 1.1, chest: 2.2, arms: 0.9, waist: 3, legs: 2.6 };
const LEAN = { face: 1, shoulders: 0.9, chest: 1, arms: 0.6, waist: 0.9, legs: 0.6 };

// ---------- Pure ----------

export function cleanShape(raw, fallback = {}) {
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : null);
  return Object.fromEntries(IDS.map((id) => [id, num(raw && raw[id]) ?? num(fallback && fallback[id]) ?? 50]));
}
export const mixShape = (a, b, percent) => Object.fromEntries(IDS.map((id) => [id, a[id] + ((b[id] - a[id]) * percent) / 100]));
export function influence(id, value) {
  const w = (50 - value) / 50;
  return w * (w > 0 ? SOFT : LEAN)[id];
}

// ---------- The private files ----------

const CACHE = "body-3d";
const LOCAL = typeof location !== "undefined" && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
let C;
let info = null; // { version, models: [{ id, name }], model, current, ideal }
let asked = false;
let tried = 0;
const urls = new Map();

async function remote(key) {
  if (LOCAL) {
    const res = await fetch(`api/body/${key}`, { cache: "no-store" }).catch(() => null);
    if (res && res.ok) return res.blob();
  }
  return CLOUD.signedIn() ? CLOUD.getBody(key) : null;
}
const store = async () => {
  try {
    return "caches" in globalThis ? await caches.open(CACHE) : null;
  } catch {
    return null;
  }
};
const usable = (d) => !!(d && d.version && Array.isArray(d.models) && d.models.length && d.models.every((m) => m && /^[a-z0-9_-]{1,40}$/.test(m.id)));

// The details first, from the phone, then from the source: a newer version replaces the old files.
async function loadInfo() {
  const c = await store();
  const seen = c && (await c.match("body/info"));
  if (seen && !info) {
    const d = await seen.json().catch(() => null);
    if (usable(d)) {
      info = d;
      C.render();
    }
  }
  const blob = await remote("info").catch(() => null);
  if (!blob) return;
  const next = JSON.parse(await blob.text());
  if (!usable(next) || (info && info.version === next.version)) return;
  if (c) {
    for (const k of await c.keys()) await c.delete(k);
    await c.put("body/info", new Response(JSON.stringify(next), { headers: { "Content-Type": "application/json" } })).catch(() => {});
  }
  for (const u of urls.values()) URL.revokeObjectURL(u);
  urls.clear();
  info = next;
  shown = null;
  loadedId = null;
  C.render();
}
async function modelUrl(id) {
  if (urls.has(id)) return urls.get(id);
  const version = info.version;
  const c = await store();
  const hit = c && (await c.match(`body/${id}`));
  let blob = hit ? await hit.blob() : null;
  if (!blob) {
    blob = await remote(id);
    if (!blob) throw new Error("not available");
    if (c && info.version === version) await c.put(`body/${id}`, new Response(blob, { headers: { "Content-Type": "model/gltf-binary" } })).catch(() => {});
  }
  if (!urls.has(id)) urls.set(id, URL.createObjectURL(blob));
  return urls.get(id);
}

// ---------- The studio ----------

let blend = 0; // 0 = now, 100 = the goal
let editing = null; // "current" or "ideal" while its sliders are open
let view = "front";
let mv = null;
let meshes = [];
let shown = null;
let loadedId = null;
let wantId = null;
let raf = 0;

const $id = (id) => document.getElementById(id);
export function state() {
  const s = C.settings().journeyBody || {};
  const model = info.models.some((m) => m.id === s.model) ? s.model : info.models.some((m) => m.id === info.model) ? info.model : info.models[0].id;
  return { model, current: cleanShape(s.current, info.current), ideal: cleanShape(s.ideal, info.ideal) };
}
const save = (patch) => C.setSettings({ journeyBody: { ...state(), ...patch } });
const target = () => {
  const s = state();
  return editing ? s[editing] : mixShape(s.current, s.ideal, blend);
};
const blendText = () => (blend === 0 ? "Where you are now" : blend === 100 ? "Where you want to be" : `${blend}% of the way there`);

export function init(ctx) {
  C = ctx;
}
export const ready = () => !!info;

const seg = (action, items, on, label) => `<div class="j-segment" role="group" aria-label="${label}">${items.map(([id, name]) => `<button type="button" class="j-button" data-act="journey-body-${action}" data-id="${esc(id)}" aria-pressed="${id === on}">${esc(name)}</button>`).join("")}</div>`;

export function renderPanel() {
  const s = state();
  const shape = editing && s[editing];
  return `<div class="j-studio-canvas j-body${editing ? " j-body-editing" : ""}"><div class="j-body-top">${info.models.length > 1 ? seg("model", info.models.map((m) => [m.id, m.name || m.id]), s.model, "3D model") : ""}</div>
    <div id="j-body-host"></div><p id="j-body-status" role="status"></p>
    ${seg("view", [["front", "Front"], ["side", "Side"], ["back", "Back"], ["face", "Face"]], view, "View")}
    ${
      editing
        ? `<div class="j-body-edit">${seg("edit", [["current", "Now"], ["ideal", "Goal"]], editing, "Which body to shape")}${PARTS.map(([id, name, low, high]) => `<label class="j-body-part"><span><b>${name}</b><output id="j-body-out-${id}">${shape[id]}</output></span><input type="range" min="0" max="100" data-body-part="${id}" value="${shape[id]}" aria-label="${name}, ${low.toLowerCase()} to ${high.toLowerCase()}"><small><i>${low}</i><i>${high}</i></small></label>`).join("")}<button type="button" class="j-button j-button-primary j-button-wide" data-act="journey-body-done">Done</button></div>`
        : `<div class="j-body-blend"><p id="j-body-label">${blendText()}</p><input type="range" id="j-body-blend" min="0" max="100" value="${blend}" aria-label="From your body now to your goal"><div class="j-slider-label"><span>Now</span><span>Goal</span></div><button type="button" class="j-button j-button-wide" data-act="journey-body-adjust">Adjust my body shapes</button></div>`
    }</div>`;
}

const status = (text) => {
  const el = $id("j-body-status");
  if (el) el.textContent = text;
};
const scene = () => {
  const key = mv && Object.getOwnPropertySymbols(mv).find((x) => x.description === "scene");
  return key ? mv[key] : null;
};
function paint() {
  if (!shown) return;
  for (const m of meshes)
    for (const id of IDS) {
      const i = m.morphTargetDictionary[id];
      if (i !== undefined) m.morphTargetInfluences[i] = influence(id, shown[id]);
    }
  const sc = scene();
  if (sc) sc.queueRender();
}
function moveTo(next, smooth) {
  cancelAnimationFrame(raf);
  if (!smooth || !shown || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    shown = { ...next };
    return paint();
  }
  const from = shown;
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.max(0, Math.min(1, (t - t0) / 500));
    shown = mixShape(from, next, 100 * k * k * (3 - 2 * k));
    paint();
    if (k < 1) raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}
function look(jump) {
  if (!mv) return;
  const [orbit, at] = VIEWS[view];
  mv.resetTurntableRotation?.();
  mv.cameraTarget = at || "auto auto auto";
  mv.cameraOrbit = orbit;
  if (jump) mv.jumpCameraToGoal?.();
}
function onLoad() {
  meshes = [];
  scene()?.traverse((o) => o.morphTargetInfluences && o.morphTargetDictionary && meshes.push(o));
  loadedId = wantId;
  status(meshes.length ? "" : "This body cannot be reshaped here.");
  moveTo(target());
  look(true);
}
async function showModel() {
  const { model } = state();
  if (model === wantId && (loadedId === model || mv?.src)) return;
  wantId = model;
  status("Loading your body…");
  try {
    await import("./model-viewer.js");
    const url = await modelUrl(model);
    if (wantId === model) mv.src = url;
  } catch {
    if (wantId !== model) return;
    wantId = null;
    status("This body is not on this device yet. Connect once to load it.");
  }
}

// After every redraw: the same viewer goes back into the new screen, so nothing loads twice.
export function mount() {
  const host = $id("j-body-host");
  // The details are looked for when the studio is opened, again after a minute if there were none.
  if (document.querySelector(".j-studio-card") && (!asked || (!info && Date.now() - tried > 60000))) {
    asked = true;
    tried = Date.now();
    loadInfo().catch(() => {});
  }
  if (!host || !info) return;
  if (!mv) {
    mv = document.createElement("model-viewer");
    for (const [k, v] of Object.entries({ "camera-controls": "", "disable-zoom": "", "disable-pan": "", "interaction-prompt": "none", "touch-action": "pan-y", "shadow-intensity": "0.8", "tone-mapping": "neutral", "environment-image": "neutral", "camera-orbit": VIEWS.front[0], "min-camera-orbit": "auto auto 10%", alt: "3D model of your body" })) mv.setAttribute(k, v);
    mv.addEventListener("load", onLoad);
    mv.addEventListener("error", () => {
      wantId = null;
      status("This body could not be shown.");
    });
  }
  host.append(mv);
  void showModel();
  if (loadedId === state().model) moveTo(target(), true);
}

export function onInput(e) {
  if (!info) return false;
  if (e.target.id === "j-body-blend") {
    blend = Math.max(0, Math.min(100, Number(e.target.value) || 0));
    moveTo(target());
    const label = $id("j-body-label");
    if (label) label.textContent = blendText();
    return true;
  }
  const part = e.target.dataset && e.target.dataset.bodyPart;
  if (!part || !editing || !IDS.includes(part)) return false;
  const value = Math.round(Number(e.target.value));
  const out = $id(`j-body-out-${part}`);
  if (out) out.textContent = value;
  moveTo({ ...state()[editing], [part]: value });
  // Saved when the slider is let go, so one drag is one change to sync.
  if (e.type === "change") save({ [editing]: { ...state()[editing], [part]: value } });
  return true;
}

export function handleAction(action, el) {
  if (!info || !action.startsWith("journey-body-")) return false;
  const what = action.slice(13);
  const id = el?.dataset?.id;
  if (what === "model" && info.models.some((m) => m.id === id)) {
    save({ model: id });
    C.render();
  } else if (what === "view" && VIEWS[id]) {
    view = id;
    look();
    document.querySelectorAll('[data-act="journey-body-view"]').forEach((b) => b.setAttribute("aria-pressed", b.dataset.id === view));
  } else if (what === "adjust") {
    editing = blend >= 50 ? "ideal" : "current";
    C.render();
  } else if (what === "edit" && ["current", "ideal"].includes(id)) {
    editing = id;
    C.render();
  } else if (what === "done") {
    blend = editing === "ideal" ? 100 : 0;
    editing = null;
    C.render();
    toast("Your body shapes are saved.");
  }
  return true;
}
