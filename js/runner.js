// The runners: a lifting session (set rows, rest timer), the room circuit, easy cardio,
// 4x4 intervals and the mobility flow. Each one keeps its state in its own record, saved on every
// change, so closing the app mid-session loses nothing.

import * as E from "./engine.js";
import * as R from "./rewards.js";
import * as FX from "./fx.js";
import * as S from "./store.js";
import { EXERCISES, ex as exInfo } from "./exercises.js";
import { SESSIONS, CARDIO, MOBILITY, TRAVEL, WARMUP, CHECKS } from "./program.js";
import { $, $$, esc, thumb, imgSrc, kg, mmss, restText, repRange, toast, openSheet, closeSheet, confirmSheet, SVG, plural } from "./ui.js";

let C = null; // context from app.js: { db, today(), settings(), render(), guide(id), finishScreen(data) }
export function init(ctx) {
  C = ctx;
}

const WEIGHT_LOADS = new Set(["db", "machine", "cable", "barbell", "assist"]);
const ADDED_WEIGHT = new Set(["back_extension"]);
const hasWeight = (id) => WEIGHT_LOADS.has(exInfo(id).load) || ADDED_WEIGHT.has(id);
const unitLabel = (id) => ({ sec: "SEC", m: "M" })[exInfo(id).unit] || "REPS";
const weightLabel = (id) => (exInfo(id).load === "assist" ? "ASSIST" : exInfo(id).load === "db" ? "KG EACH" : ADDED_WEIGHT.has(id) ? "+KG" : "KG");

export const active = () => C.db.records.find((r) => r.status === "active");

// ---------- Building a lifting session ----------

function slotsFor(plan) {
  const slots = [];
  plan.blocks.forEach((b, bi) => {
    if (b.type === "circuit") {
      for (let k = 0; k < b.rounds; k++) b.items.forEach((it, ii) => slots.push({ b: bi, i: ii, k, ex: it.ex, w: null, r: it.target, done: false }));
      return;
    }
    const max = Math.max(...b.items.map((it) => it.sets));
    if (b.type === "pair") {
      for (let k = 0; k < max; k++) b.items.forEach((it, ii) => k < it.sets && slots.push({ b: bi, i: ii, k, ex: it.ex, w: it.targets[k].w, r: it.targets[k].r, done: false }));
    } else {
      const it = b.items[0];
      for (let k = 0; k < it.sets; k++) slots.push({ b: bi, i: 0, k, ex: it.ex, w: it.targets[k].w, r: it.targets[k].r, done: false });
    }
  });
  return slots;
}

function travelPlan() {
  const parse = (s) => parseInt(String(s), 10) || 10;
  return {
    id: "TRAVEL",
    name: TRAVEL.name,
    focus: TRAVEL.focus,
    kind: "full",
    minutes: 20,
    rirText: "2",
    warmup: [],
    plannedSets: TRAVEL.rounds * TRAVEL.items.length,
    blocks: [
      {
        index: 0,
        type: "circuit",
        rounds: TRAVEL.rounds,
        rest: TRAVEL.restBetween,
        items: TRAVEL.items.map((it) => ({ ex: it.ex, base: it.ex, name: exInfo(it.ex).name, short: exInfo(it.ex).short, unit: exInfo(it.ex).unit, load: exInfo(it.ex).load, perSide: exInfo(it.ex).perSide, repsText: it.reps, note: it.note || "", target: parse(it.reps), sets: TRAVEL.rounds, reps: [parse(it.reps), parse(it.reps)], targets: [], warm: [], suggestion: { basis: "circuit" } })),
      },
    ],
  };
}

export function startLift(sessionId, plan) {
  const t = C.today();
  const settings = C.settings();
  const p =
    sessionId === "TRAVEL"
      ? travelPlan()
      : E.prescribe(sessionId, C.db.records, { todayISO: t, phase: plan.phase, ramp: plan.ramp, deload: plan.deload && plan.deload.deload, settings });
  // Kept for swaps mid-session: a swapped-in exercise gets the same comeback loads.
  p.rampCtx = sessionId !== "TRAVEL" && plan.ramp && plan.ramp.active ? plan.ramp : null;
  const rec = {
    id: S.newId(),
    kind: sessionId === "TRAVEL" ? "travel" : "lift",
    status: "active",
    date: t,
    start: S.nowISO(),
    session: sessionId,
    phase: p.phase ?? plan.phase,
    week: plan.programWeek,
    deload: !!p.deload,
    ramp: p.ramp || null,
    rir: p.rirText,
    gap: plan.ramp ? plan.ramp.gap : null,
    plannedSets: p.plannedSets,
    plan: p,
    sets: slotsFor(p),
    prs: [],
    ui: { block: p.warmup && p.warmup.length ? -1 : 0, restUntil: 0, restTotal: 0, warm: {} },
  };
  S.upsert(C.db, rec);
  FX.unlockAudio();
  FX.SFX.go();
  FX.keepAwake(true);
  C.render();
}

// ---------- Rendering the session ----------

function blockDone(rec, bi) {
  return rec.sets.every((s) => s.b !== bi || s.done || rec.plan.blocks[bi].optional);
}
function blockComplete(rec, bi) {
  return rec.sets.filter((s) => s.b === bi).every((s) => s.done);
}
function firstOpenBlock(rec, from = 0) {
  const n = rec.plan.blocks.length;
  for (let k = 0; k < n; k++) {
    const bi = (from + k) % n;
    if (!blockComplete(rec, bi)) return bi;
  }
  return n;
}
const activeSlot = (rec, bi) => rec.sets.findIndex((s) => s.b === bi && !s.done);

export function renderSession(rec) {
  const p = rec.plan;
  const cur = rec.ui.block;
  const segs = [
    ...(p.warmup && p.warmup.length ? [{ k: -1, pct: rec.ui.warmDone ? 1 : 0 }] : []),
    ...p.blocks.map((b, bi) => {
      const all = rec.sets.filter((s) => s.b === bi);
      return { k: bi, pct: all.length ? all.filter((s) => s.done).length / all.length : 0, optional: b.optional };
    }),
  ];
  let body = "";
  if (cur === -1) body = warmupCard(rec);
  else if (cur >= p.blocks.length) body = endCard(rec);
  else body = blockCard(rec, cur);
  return `<section class="screen session">
    <div class="sbar">
      <div class="row between">
        <button class="icon-btn" data-act="session-menu" aria-label="Session menu">${SVG.close}</button>
        <div class="grow" style="text-align:center"><div class="eyebrow">${esc(p.name)}${p.focus ? ` · ${esc(p.focus)}` : ""}</div></div>
        <div class="clock" id="clock">${mmss((Date.now() - Date.parse(rec.start)) / 1000)}</div>
      </div>
      <div class="segs">${segs.map((s) => `<button data-act="goto-block" data-block="${s.k}" class="${s.k === cur ? "current" : ""}" aria-label="Go to part ${s.k + 2}"><i style="width:${Math.round(s.pct * 100)}%"></i></button>`).join("")}</div>
    </div>
    ${body}
    ${restDock(rec)}
  </section>`;
}

function warmupCard(rec) {
  const p = rec.plan;
  const items = p.warmup.map((w, i) => {
    const done = rec.ui.warm["w" + i];
    return `<button class="pv" data-act="warm-item" data-k="w${i}">${thumb(w.ex)}<b>${esc(exInfo(w.ex).short || exInfo(w.ex).name)}</b><span class="pv-sets">${done ? "Done" : esc(w.text)}</span></button>`;
  });
  return `<div class="card">
    <div class="eyebrow">Warm-up · 8 minutes</div>
    <h2 class="card-title" style="margin:6px 0 10px">Get warm first</h2>
    <div class="preview">${items.join("")}</div>
    <p class="muted small" style="margin:6px 0 14px">Tap an item to see how it is done.${p.blocks[0] && p.blocks[0].items[0].warm && p.blocks[0].items[0].warm.length ? " The first exercise also gets two lighter sets." : ""}</p>
    <button class="start" data-act="warm-done">Warm-up done</button>
    <div style="text-align:center;margin-top:10px"><button class="btn quiet" data-act="warm-skip">Skip</button></div>
  </div>`;
}

function suggestionChip(it) {
  const s = it.suggestion || {};
  const u = exInfo(it.ex).load === "assist" ? " assist" : "";
  switch (s.basis) {
    case "up":
      return exInfo(it.ex).load === "assist" ? `<span class="hl">Less assist: ${kg(s.w)} kg</span>` : `<span class="hl">Up to ${kg(s.w)} kg</span>`;
    case "down":
      return `<span>Reset to ${kg(s.w)} kg${u}</span>`;
    case "ramp":
      return `<span class="hl">${Math.round((s.factor || 1) * 100)}% after the break</span>`;
    case "hold":
      return `<span>Same weight as last time</span>`;
    case "deload":
      return `<span>Deload: same weight</span>`;
    case "new":
      return `<span class="hl">New: find your weight</span>`;
    case "top":
      return `<span class="hl">Top of the range</span>`;
    case "circuit":
      return "";
    default:
      return `<span>Beat last time</span>`;
  }
}

function lastTime(id) {
  const h = E.exerciseHistory(C.db.records, id, C.today());
  if (!h.length) return "";
  const last = h[0];
  const sets = last.sets.map((s) => (hasWeight(id) ? `${kg(s.w)}×${s.r}` : `${s.r}`)).join("  ");
  return `<div class="muted small">Last time, ${esc(E.pretty(last.date).replace(/^\w+ /, ""))}: <b style="color:var(--ink);font-weight:500">${esc(sets)}</b></div>`;
}

function setRow(rec, idx, opts = {}) {
  const s = rec.sets[idx];
  const id = s.ex;
  const wt = hasWeight(id) && !opts.noWeight;
  const isActive = opts.active;
  const pr = rec.prs.find((x) => x.slot === idx);
  const cls = ["setrow", wt ? "" : "nowt", s.done ? "done" : "", isActive ? "active" : "", pr ? "pr" : "", !s.done && !isActive ? "later" : ""].join(" ");
  const label = opts.label ?? s.k + 1;
  const W = `<div class="field"><input inputmode="decimal" enterkeyhint="next" autocomplete="off" data-in="w" data-idx="${idx}" value="${esc(kg(s.w))}" placeholder="–" aria-label="Weight"><label>${weightLabel(id)}</label></div>`;
  const Rp = `<div class="field"><input inputmode="numeric" enterkeyhint="done" autocomplete="off" data-in="r" data-idx="${idx}" value="${esc(s.r ?? "")}" placeholder="–" aria-label="Reps"><label>${unitLabel(id)}</label></div>`;
  const step = C.settings().steps?.[exInfo(id).load] ?? E.settingsWithDefaults(C.settings()).steps[exInfo(id).load] ?? 0;
  const repStep = exInfo(id).unit === "sec" ? 5 : exInfo(id).unit === "m" ? 5 : 1;
  const steppers =
    isActive && !s.done
      ? `<div class="steppers">${wt ? `<button data-act="step" data-idx="${idx}" data-f="w" data-d="${-(step || 1)}">−${kg(step || 1)}</button><button data-act="step" data-idx="${idx}" data-f="w" data-d="${step || 1}">+${kg(step || 1)}</button><span></span>` : ""}<button data-act="step" data-idx="${idx}" data-f="r" data-d="${-repStep}">−${repStep}</button><button data-act="step" data-idx="${idx}" data-f="r" data-d="${repStep}">+${repStep}</button></div>`
      : "";
  return `<div class="${cls}" data-row="${idx}">
    <div class="sn">${pr ? "PR" : esc(label)}</div>
    ${wt ? `${W}<div class="x">×</div>${Rp}` : Rp}
    <button class="check" data-act="done" data-idx="${idx}" aria-label="${s.done ? "Undo set" : "Set done"}">${SVG.check}</button>
    ${steppers}
  </div>`;
}

function itemHead(it, b, compact) {
  const E1 = exInfo(it.ex);
  const meta = [
    it.repsText ? `<span>${esc(it.repsText)}</span>` : `<span>${it.sets} × ${repRange(it.reps, E1.unit)}${E1.perSide ? " each side" : ""}</span>`,
    b.type !== "circuit" && b.type !== "pair" ? `<span>Rest ${restText(b.rest)}</span>` : "",
    suggestionChip(it),
  ].join("");
  if (compact)
    return `<div class="next-up" style="grid-template-columns:56px 1fr auto">${thumb(it.ex, it.base)}<div><div style="font-weight:700">${esc(it.name)}</div><div class="ex-meta" style="margin-top:4px">${meta}</div></div>
      <div class="row" style="gap:6px"><button class="icon-btn" data-act="guide" data-ex="${it.ex}" aria-label="How to do it">${SVG.info}</button>${(E1.swaps || []).length || it.swapped ? `<button class="icon-btn" data-act="swap" data-block="${b.index}" data-item="${b.items.indexOf(it)}" aria-label="Swap exercise">${SVG.swap}</button>` : ""}</div></div>`;
  return meta;
}

function blockCard(rec, bi) {
  const p = rec.plan;
  const b = p.blocks[bi];
  const n = p.blocks.length;
  const act = activeSlot(rec, bi);
  const tag = b.type === "pair" ? "SUPERSET" : b.type === "circuit" ? "CIRCUIT" : `${bi + 1} OF ${n}`;
  let html = "";
  if (b.type === "single") {
    const it = b.items[0];
    const src = imgSrc(it.ex, it.base);
    const rows = rec.sets.map((s, i) => (s.b === bi ? setRow(rec, i, { active: i === act }) : "")).join("");
    const warm = it.warm && it.warm.length && !rec.sets.some((s) => s.b === bi && s.done) ? warmChips(rec, bi, it) : "";
    html = `<article class="card ex-card">
      <div class="ex-media">${src ? `<img src="${src}" alt="">` : ""}<span class="ex-tag">${tag}${b.optional ? " · IF TIME" : ""}</span>
        <div class="ex-how row" style="gap:6px">${(exInfo(it.ex).swaps || []).length || it.swapped ? `<button class="icon-btn" data-act="swap" data-block="${bi}" data-item="0" aria-label="Swap exercise">${SVG.swap}</button>` : ""}<button class="icon-btn" data-act="guide" data-ex="${it.ex}" aria-label="How to do it">${SVG.info}</button></div></div>
      <div class="ex-body">
        <h1 class="ex-name">${esc(it.name)}</h1>
        <div class="ex-meta">${itemHead(it, b, false)}<span>Stop ${esc(p.rirText)} reps short</span></div>
        ${lastTime(it.ex)}
        ${warm}
        <div class="sets">${rows}</div>
        ${blockFooter(rec, bi)}
      </div>
    </article>`;
  } else if (b.type === "pair") {
    const parts = b.items
      .map((it, ii) => {
        const rows = rec.sets.map((s, i) => (s.b === bi && s.i === ii ? setRow(rec, i, { active: i === act, label: `${String.fromCharCode(65 + ii)}${s.k + 1}` }) : "")).join("");
        return `<div style="display:grid;gap:10px">${itemHead(it, b, true)}${lastTime(it.ex)}<div class="sets">${rows}</div></div>`;
      })
      .join(`<div style="height:1px;background:var(--line);margin:4px 0"></div>`);
    html = `<article class="card" style="display:grid;gap:14px">
      <div class="row between"><span class="pair-label">${tag} · ${n > 1 ? `${bi + 1} OF ${n}` : ""}</span><span class="muted small">A then B, rest ${restText(b.rest)}</span></div>
      <div class="ex-meta"><span>Stop ${esc(p.rirText)} reps short</span></div>
      ${parts}
      ${blockFooter(rec, bi)}
    </article>`;
  } else {
    const round = Math.min(b.rounds - 1, rec.sets.filter((s) => s.b === bi && s.done).length / b.items.length) | 0;
    const rows = rec.sets
      .map((s, i) => {
        if (s.b !== bi || s.k !== round) return "";
        const it = b.items[s.i];
        return `<div style="display:grid;gap:6px"><div class="row" style="gap:10px">${thumb(it.ex, null, "")}<div class="grow"><b>${esc(it.short || it.name)}</b><div class="muted small">${esc(it.repsText)}${it.note ? ` · ${esc(it.note)}` : ""}</div></div><button class="icon-btn" data-act="guide" data-ex="${it.ex}" aria-label="How to do it">${SVG.info}</button></div>${setRow(rec, i, { active: i === act, label: s.i + 1, noWeight: true })}</div>`;
      })
      .join("");
    html = `<article class="card" style="display:grid;gap:12px">
      <div class="row between"><span class="pair-label">ROUND ${round + 1} OF ${b.rounds}</span><span class="muted small">No rest inside a round, ${b.rest} s after it</span></div>
      ${rows}
      ${blockFooter(rec, bi)}
    </article>`;
  }
  return html;
}

function warmChips(rec, bi, it) {
  const chips = it.warm
    .map((w, k) => {
      const key = `${bi}-${k}`;
      const done = rec.ui.warm[key];
      return `<button class="chip ${done ? "done" : ""}" data-act="warm-set" data-k="${key}">${k === 0 ? "Light" : "Lighter"} ${kg(w.w)} × ${w.r}</button>`;
    })
    .join("");
  return `<div class="warm"><span class="muted small">Warm-up sets</span>${chips}</div>`;
}

function blockFooter(rec, bi) {
  const p = rec.plan;
  const complete = blockComplete(rec, bi);
  const next = firstOpenBlock(rec, bi + 1);
  if (!complete) {
    if (p.blocks[bi].optional) return `<button class="btn quiet block" data-act="skip-block" data-block="${bi}">Skip, no time</button>`;
    return "";
  }
  if (next >= p.blocks.length || next === bi) return `<button class="start" data-act="finish">Finish session</button>`;
  const nb = p.blocks[next];
  return `<button class="btn gold block" data-act="goto-block" data-block="${next}">Next: ${esc(nb.items.map((i) => i.short || i.name).join(" + "))}</button>`;
}

function endCard(rec) {
  const done = rec.sets.filter((s) => s.done).length;
  return `<div class="card" style="text-align:center;display:grid;gap:12px">
    <div class="eyebrow">All parts done</div>
    <h2 class="display gradient" style="font-size:3rem;margin:0">${done} sets</h2>
    <button class="start" data-act="finish">Finish session</button>
  </div>`;
}

function restDock(rec) {
  const on = rec.ui.restUntil && rec.ui.restUntil > Date.now() - 2500;
  const nxt = nextTargetText(rec);
  return `<div class="restdock ${on ? "on" : ""}" id="rest">
    <div class="rest-inner">
      <div class="ring"><svg viewBox="0 0 100 100"><circle class="track" cx="50" cy="50" r="44"/><circle class="prog" id="restProg" cx="50" cy="50" r="44" stroke-dasharray="276.5" stroke-dashoffset="0"/></svg><div class="t" id="restT">0:00</div></div>
      <div style="display:grid;gap:10px">
        <div><div class="eyebrow" style="color:var(--cyan)">Rest</div><div class="rest-next" id="restNext">${nxt}</div></div>
        <div class="row"><button class="btn" data-act="rest-add" data-d="30">+30 s</button><button class="btn gold" data-act="rest-skip">Go</button></div>
      </div>
    </div>
  </div>`;
}

function nextTargetText(rec) {
  const bi = rec.ui.block;
  let idx = bi >= 0 && bi < rec.plan.blocks.length ? activeSlot(rec, bi) : -1;
  if (idx < 0) {
    const nb = firstOpenBlock(rec, Math.max(0, bi));
    if (nb >= rec.plan.blocks.length) return "Last set done. Finish when ready.";
    idx = activeSlot(rec, nb);
  }
  const s = rec.sets[idx];
  if (!s) return "";
  const name = exInfo(s.ex).short || exInfo(s.ex).name;
  const w = hasWeight(s.ex) && s.w !== null && s.w !== "" ? `${kg(s.w)} kg × ` : "";
  return `Next: <b>${esc(name)}</b> · set ${s.k + 1} · ${w}${s.r ?? ""}`;
}

// ---------- Session interactions ----------

let saveTimer = null;
function saveSoon(rec) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => S.upsert(C.db, rec), 400);
}

export function onInput(e) {
  const el = e.target;
  const rec = active();
  if (!rec || !el.dataset.in || !rec.sets) return;
  const s = rec.sets[+el.dataset.idx];
  if (!s) return;
  const raw = el.value.replace(",", ".").replace(/[^\d.]/g, "");
  const v = raw === "" ? null : Number(raw);
  if (el.dataset.in === "w") (s.w = v), (s.editedW = true);
  else s.r = v === null ? null : Math.round(v);
  saveSoon(rec);
}

export function onFocus(e) {
  if (e.target.dataset && e.target.dataset.in) setTimeout(() => e.target.select && e.target.select(), 30);
}

function rerender(scrollToRow) {
  C.render();
  if (scrollToRow !== undefined) {
    const el = document.querySelector(`[data-row="${scrollToRow}"]`);
    if (el) el.scrollIntoView({ block: "center", behavior: "smooth" });
  }
}

// A second tap right after a set is checked lands on whatever moved under the finger: ignore it.
let lastToggle = 0;
export async function onAct(act, el) {
  const rec = active();
  if (!rec) return false;
  if (Date.now() - lastToggle < 600 && rec.sets) return true;
  const idx = el.dataset.idx !== undefined ? +el.dataset.idx : null;
  switch (act) {
    case "step": {
      const s = rec.sets[idx];
      const d = Number(el.dataset.d);
      if (el.dataset.f === "w") {
        s.w = Math.max(0, Math.round(((Number(s.w) || 0) + d) * 100) / 100);
        s.editedW = true;
      } else s.r = Math.max(0, (Number(s.r) || 0) + d);
      FX.SFX.tap();
      saveSoon(rec);
      const row = document.querySelector(`[data-row="${idx}"]`);
      if (row) {
        const wi = row.querySelector('[data-in="w"]');
        const ri = row.querySelector('[data-in="r"]');
        if (wi) wi.value = kg(s.w);
        if (ri) ri.value = s.r ?? "";
      }
      return true;
    }
    case "done":
      return toggleSet(rec, idx, el);
    case "goto-block": {
      rec.ui.block = +el.dataset.block;
      S.upsert(C.db, rec);
      FX.SFX.tap();
      C.render();
      window.scrollTo({ top: 0 });
      return true;
    }
    case "warm-item":
      C.guide(rec.plan.warmup[+el.dataset.k.slice(1)].ex);
      return true;
    case "warm-done":
    case "warm-skip":
      rec.ui.warmDone = act === "warm-done";
      rec.ui.block = 0;
      S.upsert(C.db, rec);
      FX.SFX.go();
      C.render();
      return true;
    case "warm-set":
      rec.ui.warm[el.dataset.k] = !rec.ui.warm[el.dataset.k];
      if (rec.ui.warm[el.dataset.k]) FX.setDone(el, { n: 1 });
      S.upsert(C.db, rec);
      el.classList.toggle("done", !!rec.ui.warm[el.dataset.k]);
      return true;
    case "skip-block": {
      const bi = +el.dataset.block;
      const next = firstOpenBlock(rec, bi + 1);
      rec.ui.block = next === bi ? rec.plan.blocks.length : next;
      S.upsert(C.db, rec);
      C.render();
      return true;
    }
    case "rest-add": {
      // After GO the extra 30 seconds are a fresh rest, with its own countdown and alert.
      const ended = rec.ui.restUntil <= Date.now();
      rec.ui.restUntil = Math.max(Date.now(), rec.ui.restUntil) + 30000;
      rec.ui.restTotal = ended ? 30 : rec.ui.restTotal + 30;
      rec.ui.beeped = {};
      S.upsert(C.db, rec);
      tick(true);
      return true;
    }
    case "rest-skip":
      rec.ui.restUntil = 0;
      S.upsert(C.db, rec);
      $("#rest") && $("#rest").classList.remove("on");
      return true;
    case "swap":
      return swapSheet(rec, +el.dataset.block, +el.dataset.item);
    case "session-menu":
      return sessionMenu(rec);
    case "finish":
      return finishLift(rec);
  }
  return false;
}

function toggleSet(rec, idx, el) {
  const s = rec.sets[idx];
  if (s.done) {
    lastToggle = Date.now();
    s.done = false;
    delete s.t;
    rec.prs = rec.prs.filter((p) => p.slot !== idx);
    FX.SFX.undo();
    S.upsert(C.db, rec);
    C.render();
    return true;
  }
  const row = el.closest(".setrow");
  if (row) {
    const wi = row.querySelector('[data-in="w"]');
    const ri = row.querySelector('[data-in="r"]');
    if (wi) s.w = wi.value === "" ? null : Number(wi.value.replace(",", "."));
    if (ri) s.r = ri.value === "" ? null : Math.round(Number(ri.value));
  }
  const E1 = exInfo(s.ex);
  const circuit = rec.plan.blocks[s.b].type === "circuit";
  if (!s.r || s.r <= 0) {
    nudge(row, "Enter the reps first");
    return true;
  }
  if (!circuit && WEIGHT_LOADS.has(E1.load) && (s.w === null || isNaN(s.w))) {
    nudge(row, E1.load === "assist" ? "Enter the assist first (0 if none)" : "Enter the weight first");
    return true;
  }
  lastToggle = Date.now();
  s.done = true;
  s.t = S.nowISO();
  // The weight carries to the next sets of the same exercise unless he changed them himself.
  if (!circuit) for (const o of rec.sets) if (o !== s && !o.done && o.ex === s.ex && !o.editedW && hasWeight(s.ex)) o.w = s.w;

  const b = rec.plan.blocks[s.b];
  const it = b.items[s.i];
  const before = C.db.records.filter((r) => r.id !== rec.id);
  const sessionSets = rec.sets.filter((x) => x.done && x !== s);
  const prHit = b.type === "circuit" ? null : E.checkPR(s.ex, s, before, sessionSets, { todayISO: rec.date, settings: C.settings(), range: it.reps });
  if (prHit) {
    rec.prs = rec.prs.filter((p) => p.ex !== s.ex);
    rec.prs.push({ ex: s.ex, slot: idx, type: prHit.type, text: prHit.text });
  }
  const complete = blockComplete(rec, s.b);
  const doneCount = rec.sets.filter((x) => x.done).length;

  // Rest: none between the two halves of a superset or inside a circuit round.
  let rest = b.rest || 0;
  if (b.type === "pair" && s.i < b.items.length - 1 && rec.sets.some((x) => x.b === s.b && x.k === s.k && x.i > s.i && !x.done)) rest = 0;
  if (b.type === "circuit") rest = s.i === b.items.length - 1 ? b.rest : 0;
  const allDone = rec.sets.every((x) => x.done || rec.plan.blocks[x.b].optional);
  if (allDone) rest = 0;
  rec.ui.restUntil = rest ? Date.now() + rest * 1000 : 0;
  rec.ui.restTotal = rest;
  rec.ui.beeped = {};
  if (complete) {
    const next = firstOpenBlock(rec, s.b + 1);
    if (next !== s.b) rec.ui.block = next;
  }
  S.upsert(C.db, rec);

  const fxEl = row || el;
  let word = "";
  if (prHit) FX.pr(fxEl, prHit.text);
  else word = FX.setDone(fxEl, { last: complete, n: doneCount });
  C.render();
  // Keep the next set in view above the rest timer.
  const next = document.querySelector(".setrow.active");
  if (next && !complete) {
    const r = next.getBoundingClientRect();
    if (r.bottom > innerHeight - 200 || r.top < 90) next.scrollIntoView({ block: "center", behavior: "smooth" });
  } else if (complete) window.scrollTo({ top: 0, behavior: "smooth" });
  if (b.type === "pair" && !rest && !complete) toast(`Now ${b.items[(s.i + 1) % b.items.length].short || b.items[(s.i + 1) % b.items.length].name}`);
  else if (word && !complete) toast(word, null, null, 1200);
  if (complete && !allDone) {
    const nb = rec.plan.blocks[rec.ui.block];
    if (nb) FX.banner(`${b.type === "single" ? (it.short || it.name) : "Superset"} done`);
  }
  if (allDone) setTimeout(() => toast("Every set done. Finish when ready."), 900);
  tick(true);
  return true;
}

function nudge(row, text) {
  FX.SFX.undo();
  FX.buzz([30, 40, 30]);
  toast(text);
  if (row && row.animate && !matchMedia("(prefers-reduced-motion: reduce)").matches) row.animate([{ transform: "translateX(0)" }, { transform: "translateX(-8px)" }, { transform: "translateX(8px)" }, { transform: "translateX(0)" }], { duration: 260 });
}

function swapSheet(rec, bi, ii) {
  const b = rec.plan.blocks[bi];
  const it = b.items[ii];
  const base = it.base || it.ex;
  const options = [...new Set([base, ...(exInfo(base).swaps || []), ...(exInfo(it.ex).swaps || [])])].filter((id) => id !== it.ex && EXERCISES[id]);
  const always = C.settings().swaps || {};
  openSheet(`<div class="guide">
    <div class="eyebrow">Swap ${esc(it.name)}</div>
    <h2>Machine taken?</h2>
    <p>Pick the replacement. It counts for the same muscles.</p>
    <div class="sheet-list">${options
      .map((id) => `<button class="option" data-swap="${id}"><b>${esc(exInfo(id).name)}</b><span>${esc(exInfo(id).muscles || "")}</span>${thumb(id, base)}</button>`)
      .join("")}</div>
    <button class="option ${always[base] ? "on" : ""}" data-swap-always><b>Use it from now on</b><span>Otherwise the swap is for today only.</span><i class="toggle"></i></button>
  </div>`);
  let keep = !!always[base];
  const body = $("#sheetBody");
  body.querySelector("[data-swap-always]").addEventListener("click", (e) => {
    keep = !keep;
    e.currentTarget.classList.toggle("on", keep);
  });
  $$("[data-swap]", body).forEach((btn) =>
    btn.addEventListener("click", () => {
      const id = btn.dataset.swap;
      applySwap(rec, bi, ii, id);
      const swaps = { ...(C.settings().swaps || {}) };
      if (keep && id !== base) swaps[base] = id;
      else delete swaps[base];
      C.setSettings({ swaps });
      closeSheet();
      FX.SFX.tap();
      toast(`Swapped to ${exInfo(id).short || exInfo(id).name}`);
      C.render();
    }),
  );
  return true;
}

function applySwap(rec, bi, ii, id) {
  const b = rec.plan.blocks[bi];
  const it = b.items[ii];
  const E1 = exInfo(id);
  const sug = E.suggestLoad(id, C.db.records, it.reps, { todayISO: rec.date, settings: C.settings(), ramp: rec.plan.rampCtx || null, deload: rec.deload });
  Object.assign(it, { ex: id, name: E1.name, short: E1.short, unit: E1.unit, load: E1.load, perSide: E1.perSide, swapped: id !== it.base, suggestion: sug, warm: [] });
  it.targets = Array.from({ length: it.sets }, (_, k) => ({ w: sug.w, r: sug.perSet && sug.perSet[k] !== undefined ? sug.perSet[k] : sug.reps }));
  rec.sets.forEach((s) => {
    if (s.b === bi && s.i === ii && !s.done) Object.assign(s, { ex: id, w: sug.w, r: it.targets[s.k] ? it.targets[s.k].r : sug.reps, editedW: false });
  });
  S.upsert(C.db, rec);
}

async function sessionMenu(rec) {
  const done = rec.sets.filter((s) => s.done).length;
  openSheet(`<div class="guide">
    <div class="eyebrow">${esc(rec.plan.name)} · ${plural(done, "set")} done</div>
    <h2>Stop here?</h2>
    <div class="sheet-list">
      <button class="option" data-m="keep"><b>Keep going</b><span>Back to the session.</span></button>
      <button class="option" data-m="finish"><b>Finish now</b><span>Saves the ${plural(done, "set")} done.${rec.session === "TRAVEL" ? "" : done / rec.plannedSets >= 0.5 ? " The next session moves on." : " Under half done: the next session repeats this one."}</span></button>
      <button class="option" data-m="discard"><b style="color:var(--bad)">Discard this session</b><span>Nothing is saved.</span></button>
    </div></div>`);
  $$("[data-m]", $("#sheetBody")).forEach((b) =>
    b.addEventListener("click", async () => {
      const m = b.dataset.m;
      closeSheet();
      if (m === "finish") {
        const yes = await confirmSheet("Finish the session now?", `The ${plural(done, "set")} done are saved.`, "Finish", "Keep going");
        if (yes) finishLift(rec);
      }
      if (m === "discard") {
        const yes = await confirmSheet("Discard the session?", done ? `The ${plural(done, "set")} done today are deleted.` : "", "Discard", "Keep it", true);
        if (yes) {
          S.removeRecord(C.db, rec.id);
          FX.keepAwake(false);
          FX.SFX.undo();
          C.render();
        }
      }
    }),
  );
  return true;
}

export function finishLift(rec, { quiet = false } = {}) {
  const doneSets = rec.sets.filter((s) => s.done);
  if (!doneSets.length) {
    S.removeRecord(C.db, rec.id);
    FX.keepAwake(false);
    if (!quiet) toast("No sets were done, so nothing was saved.");
    C.render();
    return true;
  }
  const before = C.db.records.filter((r) => r.id !== rec.id);
  const end = quiet ? doneSets[doneSets.length - 1].t || S.nowISO() : S.nowISO();
  rec.planned = rec.plan.blocks.flatMap((b) =>
    b.items.map((it) => ({ ex: it.ex, sets: it.sets, reps: it.reps, w: it.targets && it.targets[0] ? it.targets[0].w : null, optional: !!b.optional || undefined })),
  );
  rec.sets = doneSets.map((s) => ({ ex: s.ex, w: hasWeight(s.ex) && s.w !== undefined ? s.w : null, r: s.r, done: true, t: s.t, opt: rec.plan.blocks[s.b] && rec.plan.blocks[s.b].optional ? true : undefined }));
  rec.prs = rec.prs.map((p) => ({ ex: p.ex, type: p.type, text: p.text }));
  rec.status = "done";
  rec.end = end;
  rec.minutes = Math.max(1, Math.round((Date.parse(end) - Date.parse(rec.start)) / 60000));
  const name = rec.plan.name;
  delete rec.plan;
  delete rec.ui;
  S.upsert(C.db, rec);
  FX.keepAwake(false);
  if (!quiet) C.finishScreen({ rec, before, title: name });
  else C.render();
  return true;
}

// ---------- Timers (session clock, rest, cardio, intervals, mobility) ----------

let timer = null;
export function startTicker() {
  if (!timer) timer = setInterval(() => tick(false), 250);
}

export function tick(force) {
  const rec = active();
  if (!rec) return;
  if (rec.kind === "lift" || rec.kind === "travel") return tickLift(rec, force);
  if (rec.kind === "cardio") return rec.mode === "intervals" ? tickIntervals(rec) : tickEasy(rec);
  if (rec.kind === "mobility") return tickMobility(rec);
}

function tickLift(rec) {
  const clock = $("#clock");
  if (clock) clock.textContent = mmss((Date.now() - Date.parse(rec.start)) / 1000);
  const dock = $("#rest");
  if (!dock || !rec.ui) return;
  const left = (rec.ui.restUntil - Date.now()) / 1000;
  if (rec.ui.restUntil && left > -2.5) {
    dock.classList.add("on");
    const total = Math.max(1, rec.ui.restTotal);
    const t = $("#restT");
    const prog = $("#restProg");
    if (t) t.textContent = left > 0 ? mmss(Math.ceil(left)) : "GO";
    if (prog) prog.setAttribute("stroke-dashoffset", String(276.5 * (1 - Math.max(0, left) / total)));
    dock.classList.toggle("warn", left <= 10);
    const sec = Math.ceil(left);
    rec.ui.beeped = rec.ui.beeped || {};
    if (sec <= 3 && sec >= 1 && !rec.ui.beeped[sec]) {
      rec.ui.beeped[sec] = 1;
      FX.SFX.count();
      FX.buzz(30);
    }
    if (left <= 0 && !rec.ui.beeped[0]) {
      rec.ui.beeped[0] = 1;
      FX.SFX.restDone();
      FX.buzz([200, 80, 200]);
    }
  } else if (dock.classList.contains("on")) {
    dock.classList.remove("on");
    if (rec.ui.restUntil) {
      rec.ui.restUntil = 0;
      saveSoon(rec);
    }
  }
}

// Elapsed seconds of a timed record, minus pauses.
function elapsed(rec) {
  const u = rec.ui || {};
  const now = u.pausedAt || Date.now();
  return Math.max(0, (now - Date.parse(rec.start)) / 1000 - (u.paused || 0) + (u.skipped || 0));
}

// ---------- Easy cardio ----------

export function startCardio(mode, plan) {
  const t = C.today();
  const c = E.cardioFor(mode === "intervals" ? "INTERVALS" : "EASY", Math.max(1, plan.phase), t, C.settings());
  const rec = { id: S.newId(), kind: "cardio", status: "active", mode, date: t, start: S.nowISO(), machine: null, target: c.minutes, ui: { picking: true, paused: 0, skipped: 0, said: {} } };
  S.upsert(C.db, rec);
  FX.unlockAudio();
  FX.keepAwake(true);
  C.render();
}

export function renderCardio(rec) {
  const intervals = rec.mode === "intervals";
  const info = E.cardioFor(intervals ? "INTERVALS" : "EASY", 3, rec.date, C.settings());
  const hr = E.hrZones(E.settingsWithDefaults(C.settings()));
  const top = `<div class="sbar"><div class="row between">
      <button class="icon-btn" data-act="cardio-menu" aria-label="Menu">${SVG.close}</button>
      <div class="eyebrow">${intervals ? "Intervals 4×4" : "Easy cardio"}</div>
      <div class="clock" id="clock">${mmss(rec.ui.picking ? 0 : elapsed(rec))}</div></div></div>`;
  if (rec.ui.picking) {
    return `<section class="screen">${top}
      <div class="card" style="display:grid;gap:14px">
        <div class="eyebrow">Pick a machine</div>
        <h2 class="card-title">${intervals ? "Bike, rower or incline walk" : `Any of these, ${rec.target} minutes`}</h2>
        <div class="machines">${info.machines.map((m) => `<button class="machine" data-act="pick-machine" data-m="${m}">${thumb(m)}${esc(exInfo(m).short || exInfo(m).name)}</button>`).join("")}</div>
        <p class="muted small" style="margin:0">${esc(info.talk)}</p>
      </div></section>`;
  }
  if (intervals) return renderIntervals(rec, top, hr);
  const el = elapsed(rec);
  const pct = Math.min(1, el / (rec.target * 60));
  return `<section class="screen">${top}
    <div class="bigring ${el >= rec.target * 60 ? "gold" : ""}" id="bigring"><svg viewBox="0 0 100 100"><circle class="track" cx="50" cy="50" r="45"/><circle class="prog" id="bigProg" cx="50" cy="50" r="45" stroke-dasharray="282.7" stroke-dashoffset="${282.7 * (1 - pct)}"/></svg>
      <div class="inner"><span>${esc(exInfo(rec.machine).short || exInfo(rec.machine).name)}</span><b id="bigT">${mmss(el)}</b><span>of ${rec.target} min</span></div></div>
    <div class="card" style="text-align:center;display:grid;gap:6px">
      <div class="eyebrow" style="color:var(--cyan)">Easy pace</div>
      <div style="font-size:1.1rem;font-weight:700">Heart rate ${hr.easy[0]}–${hr.easy[1]}</div>
      <div class="muted small">${esc(CARDIO.EASY.talk)}</div>
    </div>
    <div class="session-actions">
      <button class="btn" data-act="pause">${rec.ui.pausedAt ? "Resume" : "Pause"}</button>
      <button class="btn gold" data-act="cardio-finish">Finish</button>
    </div></section>`;
}

function tickEasy(rec) {
  if (rec.ui.picking) return;
  const el = elapsed(rec);
  const t = $("#bigT");
  if (t) t.textContent = mmss(el);
  const c = $("#clock");
  if (c) c.textContent = mmss(el);
  const prog = $("#bigProg");
  if (prog) prog.setAttribute("stroke-dashoffset", String(282.7 * (1 - Math.min(1, el / (rec.target * 60)))));
  if (el >= rec.target * 60 && !rec.ui.said.target) {
    rec.ui.said.target = 1;
    $("#bigring") && $("#bigring").classList.add("gold");
    FX.SFX.badge();
    FX.buzz([200, 80, 200]);
    FX.banner(`${rec.target} minutes`);
    FX.say(`${rec.target} minutes. Done whenever you like.`);
    saveSoon(rec);
  }
}

// ---------- Intervals ----------

function stepAt(steps, sec) {
  let acc = 0;
  for (let i = 0; i < steps.length; i++) {
    if (sec < acc + steps[i].sec) return { i, step: steps[i], left: acc + steps[i].sec - sec, into: sec - acc };
    acc += steps[i].sec;
  }
  return { i: steps.length, step: null, left: 0, into: 0 };
}

function renderIntervals(rec, top, hr) {
  const steps = CARDIO.INTERVALS.steps;
  const el = elapsed(rec);
  const at = stepAt(steps, el);
  const total = steps.reduce((s, x) => s + x.sec, 0);
  const hard = at.step && at.step.zone === "hard";
  const timeline = steps
    .map((s, i) => {
      const fill = i < at.i ? 1 : i === at.i ? at.into / s.sec : 0;
      return `<i class="${s.zone === "hard" ? "hard" : ""}" style="flex:${s.sec}"><b style="width:${Math.round(fill * 100)}%"></b></i>`;
    })
    .join("");
  const next = steps[at.i + 1];
  return `<section class="screen">${top}
    <div class="timeline" id="timeline">${timeline}</div>
    <div class="phase-label ${hard ? "hard" : "easy"}" id="phaseLabel">${at.step ? esc(at.step.label) : "Done"}</div>
    <div class="bigring ${hard ? "hard" : ""}" id="bigring"><svg viewBox="0 0 100 100"><circle class="track" cx="50" cy="50" r="45"/><circle class="prog" id="bigProg" cx="50" cy="50" r="45" stroke-dasharray="282.7" stroke-dashoffset="${at.step ? 282.7 * (1 - at.into / at.step.sec) : 0}"/></svg>
      <div class="inner"><span id="ivZone">${hard ? `HR ${hr.hard[0]}+` : `HR under ${hr.easy[1]}`}</span><b id="bigT">${mmss(at.left)}</b><span id="ivNext">${next ? `Then ${esc(next.label.toLowerCase())}` : "Last part"}</span></div></div>
    <div class="card" style="text-align:center"><div class="muted small">${esc(CARDIO.INTERVALS.talk)}</div><div class="muted small" style="margin-top:6px">${mmss(Math.max(0, total - el))} left in total</div></div>
    <div class="session-actions">
      <button class="btn" data-act="pause">${rec.ui.pausedAt ? "Resume" : "Pause"}</button>
      <button class="btn" data-act="iv-skip">Skip part</button>
    </div>
    <button class="btn gold block" data-act="cardio-finish">Finish</button>
  </section>`;
}

function tickIntervals(rec) {
  if (rec.ui.picking || rec.ui.pausedAt) return;
  const steps = CARDIO.INTERVALS.steps;
  const el = elapsed(rec);
  const at = stepAt(steps, el);
  const said = rec.ui.said;
  if (!at.step) {
    if (!said.end) {
      said.end = 1;
      FX.SFX.fanfare();
      FX.say("Four by four done. Well done.");
      finishCardio(rec);
    }
    return;
  }
  const key = `s${at.i}`;
  if (!said[key]) {
    said[key] = 1;
    if (at.step.zone === "hard") {
      FX.SFX.hard();
      FX.buzz([300, 100, 300]);
      FX.say(`${at.step.label}. Four minutes. Go.`);
    } else if (at.i > 0) {
      FX.SFX.easy();
      FX.buzz(200);
      FX.say(at.step.label === "Cool-down" ? "Cool down. Five minutes, easy." : "Easy. Three minutes. Breathe.");
    }
    saveSoon(rec);
    C.render();
    return;
  }
  const sec = Math.ceil(at.left);
  if (at.step.zone === "hard" && sec === 60 && !said[key + "m"]) {
    said[key + "m"] = 1;
    FX.say("One minute.");
  }
  if (sec <= 3 && sec >= 1 && !said[key + sec]) {
    said[key + sec] = 1;
    FX.SFX.count();
  }
  const t = $("#bigT");
  if (t) t.textContent = mmss(at.left);
  const c = $("#clock");
  if (c) c.textContent = mmss(el);
  const prog = $("#bigProg");
  if (prog) prog.setAttribute("stroke-dashoffset", String(282.7 * (1 - at.into / at.step.sec)));
  const tl = $$("#timeline i b");
  if (tl[at.i]) tl[at.i].style.width = `${Math.round((at.into / at.step.sec) * 100)}%`;
}

export function onCardioAct(act, el) {
  const rec = active();
  if (!rec || rec.kind !== "cardio") return false;
  switch (act) {
    case "pick-machine":
      rec.machine = el.dataset.m;
      rec.start = S.nowISO();
      rec.ui.picking = false;
      S.upsert(C.db, rec);
      FX.SFX.go();
      if (rec.mode === "intervals") FX.say("Warm up. Ten minutes, easy.");
      else FX.say(`Easy pace. ${rec.target} minutes.`);
      C.render();
      return true;
    case "pause":
      if (rec.ui.pausedAt) {
        rec.ui.paused += (Date.now() - rec.ui.pausedAt) / 1000;
        rec.ui.pausedAt = null;
      } else rec.ui.pausedAt = Date.now();
      S.upsert(C.db, rec);
      FX.SFX.tap();
      C.render();
      return true;
    case "iv-skip":
      confirmSheet("Skip the rest of this part?", "", "Skip", "Keep going").then((yes) => {
        if (!yes || active() !== rec) return;
        const at = stepAt(CARDIO.INTERVALS.steps, elapsed(rec));
        rec.ui.skipped += at.left;
        S.upsert(C.db, rec);
        C.render();
      });
      return true;
    case "cardio-finish":
      if (rec.ui.picking) {
        S.removeRecord(C.db, rec.id);
        FX.keepAwake(false);
        C.render();
        return true;
      }
      if (elapsed(rec) < 120) {
        confirmSheet("Stop now?", "Under two minutes, so nothing is saved.", "Stop", "Keep going", true).then((yes) => yes && active() === rec && finishCardio(rec));
        return true;
      }
      finishCardio(rec);
      return true;
    case "cardio-menu":
      openSheet(`<div class="guide"><h2>Stop here?</h2><div class="sheet-list">
        <button class="option" data-m="keep"><b>Keep going</b></button>
        ${rec.ui.picking ? "" : `<button class="option" data-m="finish"><b>Finish and save</b><span>${Math.round(elapsed(rec) / 60)} minutes so far.</span></button>`}
        <button class="option" data-m="discard"><b style="color:var(--bad)">Discard</b><span>Nothing is saved.</span></button></div></div>`);
      $$("[data-m]", $("#sheetBody")).forEach((b) =>
        b.addEventListener("click", () => {
          closeSheet();
          if (b.dataset.m === "finish") finishCardio(rec);
          if (b.dataset.m === "discard") {
            S.removeRecord(C.db, rec.id);
            FX.keepAwake(false);
            C.render();
          }
        }),
      );
      return true;
  }
  return false;
}

// Minutes are real time on the machine: skipped parts are left out, and time the app was not
// watching is capped (the 4x4 at its full length, easy cardio at twice the target).
const IV_TOTAL = CARDIO.INTERVALS.steps.reduce((s, x) => s + x.sec, 0);
export function finishCardio(rec, { quiet = false } = {}) {
  const before = C.db.records.filter((r) => r.id !== rec.id);
  const pos = rec.mode === "intervals" ? Math.min(elapsed(rec), IV_TOTAL) : elapsed(rec);
  const cap = rec.mode === "intervals" ? IV_TOTAL : (rec.target || 40) * 120;
  const sec = Math.min(cap, Math.max(0, pos - ((rec.ui && rec.ui.skipped) || 0)));
  if (sec < 120 && !quiet) {
    S.removeRecord(C.db, rec.id);
    FX.keepAwake(false);
    toast("Under two minutes, so nothing was saved.");
    C.render();
    return;
  }
  rec.minutes = Math.max(1, Math.round(sec / 60));
  rec.status = "done";
  rec.end = S.nowISO();
  if (rec.mode === "intervals") {
    const at = stepAt(CARDIO.INTERVALS.steps, pos);
    rec.hardBouts = CARDIO.INTERVALS.steps.slice(0, at.i + (at.step ? 0 : 1)).filter((s) => s.zone === "hard").length;
    if (at.step && at.step.zone === "hard" && at.into > 120) rec.hardBouts += 1;
    rec.hardBouts = Math.min(4, rec.hardBouts);
  }
  delete rec.ui;
  S.upsert(C.db, rec);
  FX.keepAwake(false);
  if (!quiet) C.finishScreen({ rec, before, title: rec.mode === "intervals" ? "Intervals 4×4" : "Easy cardio" });
  else C.render();
}

// ---------- Mobility ----------

export function startMobility() {
  const rec = { id: S.newId(), kind: "mobility", status: "active", date: C.today(), start: S.nowISO(), ui: { paused: 0, skipped: 0, said: {} } };
  S.upsert(C.db, rec);
  FX.unlockAudio();
  FX.keepAwake(true);
  FX.SFX.go();
  C.render();
}

export function renderMobility(rec) {
  const at = stepAt(MOBILITY, elapsed(rec));
  const st = at.step || MOBILITY[MOBILITY.length - 1];
  const E1 = exInfo(st.ex);
  const total = MOBILITY.reduce((s, x) => s + x.sec, 0);
  return `<section class="screen">
    <div class="sbar"><div class="row between"><button class="icon-btn" data-act="mob-stop" aria-label="Stop">${SVG.close}</button><div class="eyebrow">Mobility · ${at.i + 1} of ${MOBILITY.length}</div><div class="clock" id="clock">${mmss(total - elapsed(rec))}</div></div>
    <div class="segs">${MOBILITY.map((m, i) => `<button tabindex="-1"><i style="width:${i < at.i ? 100 : i === at.i ? Math.round((at.into / m.sec) * 100) : 0}%"></i></button>`).join("")}</div></div>
    <div class="phase-label easy" style="font-size:clamp(1.8rem,9vw,2.6rem)">${esc(E1.short || E1.name)}</div>
    <div class="bigring gold"><svg viewBox="0 0 100 100"><circle class="track" cx="50" cy="50" r="45"/><circle class="prog" id="bigProg" cx="50" cy="50" r="45" stroke-dasharray="282.7" stroke-dashoffset="${282.7 * (1 - at.into / st.sec)}"/></svg>
      <div class="inner">${thumb(st.ex)}<b id="bigT" style="font-size:clamp(2.4rem,12vw,3.4rem)">${mmss(at.left)}</b><span>${esc(st.label)}</span></div></div>
    <div class="card"><ol class="reasons" style="list-style:none">${(E1.cues || []).slice(0, 2).map((c) => `<li>${esc(c)}</li>`).join("")}</ol></div>
    <div class="session-actions"><button class="btn" data-act="pause">${rec.ui.pausedAt ? "Resume" : "Pause"}</button><button class="btn" data-act="mob-skip">Next</button></div>
  </section>`;
}

function tickMobility(rec) {
  if (rec.ui.pausedAt) return;
  const el = elapsed(rec);
  const at = stepAt(MOBILITY, el);
  const said = rec.ui.said;
  if (!at.step) {
    if (!said.end) {
      said.end = 1;
      finishMobility(rec);
    }
    return;
  }
  const key = `m${at.i}`;
  if (!said[key]) {
    said[key] = 1;
    const E1 = exInfo(at.step.ex);
    if (at.i > 0) FX.SFX.easy();
    FX.buzz(120);
    FX.say(`${E1.short || E1.name}. ${at.step.label}.`);
    saveSoon(rec);
    C.render();
    return;
  }
  const sec = Math.ceil(at.left);
  if (sec <= 3 && sec >= 1 && !said[key + sec]) {
    said[key + sec] = 1;
    FX.SFX.count();
  }
  const t = $("#bigT");
  if (t) t.textContent = mmss(at.left);
  const prog = $("#bigProg");
  if (prog) prog.setAttribute("stroke-dashoffset", String(282.7 * (1 - at.into / at.step.sec)));
  const c = $("#clock");
  if (c) c.textContent = mmss(MOBILITY.reduce((s, x) => s + x.sec, 0) - el);
}

export function onMobilityAct(act) {
  const rec = active();
  if (!rec || rec.kind !== "mobility") return false;
  if (act === "pause") {
    if (rec.ui.pausedAt) {
      rec.ui.paused += (Date.now() - rec.ui.pausedAt) / 1000;
      rec.ui.pausedAt = null;
    } else rec.ui.pausedAt = Date.now();
    S.upsert(C.db, rec);
    C.render();
    return true;
  }
  if (act === "mob-skip") {
    const at = stepAt(MOBILITY, elapsed(rec));
    rec.ui.skipped += at.left;
    S.upsert(C.db, rec);
    C.render();
    return true;
  }
  if (act === "mob-stop") {
    const at = stepAt(MOBILITY, elapsed(rec));
    if (at.i >= 5) finishMobility(rec);
    else
      confirmSheet("Stop the flow?", "Under five positions, so nothing is saved.", "Stop", "Keep going", true).then((yes) => {
        if (!yes || active() !== rec) return;
        S.removeRecord(C.db, rec.id);
        FX.keepAwake(false);
        C.render();
      });
    return true;
  }
  return false;
}

function finishMobility(rec) {
  const before = C.db.records.filter((r) => r.id !== rec.id);
  const at = stepAt(MOBILITY, elapsed(rec));
  rec.completed = Math.min(MOBILITY.length, at.i);
  rec.status = "done";
  rec.end = S.nowISO();
  const total = MOBILITY.reduce((n, x) => n + x.sec, 0);
  rec.minutes = Math.max(1, Math.round(Math.min(total, elapsed(rec) - (rec.ui.skipped || 0)) / 60));
  delete rec.ui;
  S.upsert(C.db, rec);
  FX.keepAwake(false);
  C.finishScreen({ rec, before, title: "Mobility", small: true });
}

// The mobility flow is followed on screen: more than 3 minutes away from the app pauses it at the
// moment he left, instead of running the positions on without him.
export function onVisibility(visible) {
  const rec = active();
  if (!rec || rec.kind !== "mobility" || !rec.ui) return;
  if (!visible) {
    rec.ui.hiddenAt = Date.now();
    S.upsert(C.db, rec);
    return;
  }
  const away = rec.ui.hiddenAt ? Date.now() - rec.ui.hiddenAt : 0;
  if (away > 180000 && !rec.ui.pausedAt) rec.ui.pausedAt = rec.ui.hiddenAt;
  if (rec.ui.hiddenAt) {
    rec.ui.hiddenAt = null;
    S.upsert(C.db, rec);
  }
}

// Android's back gesture: the menu of the open session instead of leaving the app.
export function backPressed() {
  const rec = active();
  if (!rec) return false;
  if (rec.kind === "lift" || rec.kind === "travel") sessionMenu(rec);
  else if (rec.kind === "cardio") onCardioAct("cardio-menu");
  else toast("Tap the X to stop the flow.");
  return true;
}

// ---------- Recovery: a session left open (closed app, dead phone) ----------
// Over 3 hours old: save what was done, at the time of the last set.
export function recoverStale() {
  const rec = active();
  if (!rec) return;
  const age = (Date.now() - Date.parse(rec.start)) / 3600000;
  if (age < 3) return;
  if (rec.kind === "lift" || rec.kind === "travel") finishLift(rec, { quiet: true });
  else if (rec.kind === "cardio") {
    if (rec.ui && !rec.ui.picking) {
      rec.ui.pausedAt = Math.min(Date.now(), Date.parse(rec.start) + (rec.target || 40) * 60000);
      finishCardio(rec, { quiet: true });
    } else S.removeRecord(C.db, rec.id);
  } else if (rec.kind === "mobility") S.removeRecord(C.db, rec.id);
}

export { CHECKS, WARMUP, SESSIONS };
