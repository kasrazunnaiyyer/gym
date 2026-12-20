// The runners: a lifting session (set rows, rest timer), the room circuit, easy cardio,
// 4x4 intervals and the mobility flow. Each one keeps its state in its own record, saved on every
// change, so closing the app mid-session loses nothing.

import * as E from "./engine.js";
import * as R from "./rewards.js";
import * as FX from "./fx.js";
import * as S from "./store.js";
import * as L from "./load.js";
import * as REC from "./recovery.js";
import { renderMuscleFocus } from "./muscle-focus.js";
import { EXERCISES, ex as exInfo } from "./exercises.js";
import { SESSIONS, CARDIO, MOBILITY, TRAVEL, WARMUP, WARM_SLOTS, warmSwap, CHECKS } from "./program.js";
import { $, $$, esc, thumb, imgSrc, kg, mmss, restText, repRange, toast, openSheet, closeSheet, confirmSheet, SVG, plural, shortDate } from "./ui.js";

let C = null; // context from app.js: { db, today(), settings(), render(), guide(id), finishScreen(data) }
export function init(ctx) {
  C = ctx;
}

const WEIGHT_LOADS = L.WEIGHT_LOADS;
const hasWeight = L.hasWeight;
const SD = () => E.settingsWithDefaults(C.settings());
const uOf = (id) => L.unitOf(id, SD());
// Plate stacks (his machines with unmarked plates): the weight is shown and typed as the pin number.
const plOf = (id) => L.plateOf(id, SD());
const shownW = (id, kg) => (plOf(id) && kg !== null && kg !== undefined && kg !== "" ? String(L.plateN(kg, plOf(id))) : L.num(kg, uOf(id)));
const readW = (id, v) => (plOf(id) ? Math.round(Number(v)) * plOf(id) : L.fromU(Number(v), uOf(id)));
const unitLabel = (id) => ({ sec: "SEC", m: "M" })[exInfo(id).unit] || "REPS";
function weightLabel(id) {
  if (plOf(id)) return "PLATE";
  const u = uOf(id).toUpperCase();
  const load = exInfo(id).load;
  return load === "assist" ? `${u} ASSIST` : load === "db" ? `${u} EACH` : L.ADDED_WEIGHT.has(id) ? `+${u}` : u;
}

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
    // Each set keeps the unit its weight was planned in, so a set reopened after a switch of unit
    // is saved as it was lifted.
    const slot = (it, ii, k) => ({ b: bi, i: ii, k, ex: it.ex, w: it.targets[k].w, r: it.targets[k].r, done: false, ...(it.suggestion && it.suggestion.u === "lb" && hasWeight(it.ex) ? { u: "lb" } : {}) });
    if (b.type === "pair") {
      for (let k = 0; k < max; k++) b.items.forEach((it, ii) => k < it.sets && slots.push(slot(it, ii, k)));
    } else {
      const it = b.items[0];
      for (let k = 0; k < it.sets; k++) slots.push(slot(it, 0, k));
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
  const fresh = E.planToday(C.db.records, t, settings, C.db.days?.[t] || {});
  if (fresh.recovery?.easyOnly || fresh.today.type !== "LIFT") { toast(fresh.warning || "The plan has changed. Review today's recommendation."); C.render(); return; }
  sessionId = fresh.today.session;
  plan = fresh;
  const p =
    sessionId === "TRAVEL"
      ? travelPlan()
      : E.prescribe(sessionId, C.db.records, { todayISO: t, phase: plan.phase, ramp: plan.ramp, deload: plan.deload && plan.deload.deload, settings, recovery: plan.recovery });
  if (!p.plannedSets) { toast("No suitable lifting exercises today. Review your check-in."); C.render(); return; }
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
    recovery: !!p.recovery,
    ramp: p.ramp || null,
    rir: p.rirText,
    gap: plan.ramp ? plan.ramp.gap : null,
    plannedSets: p.plannedSets,
    estMin: sessionId === "TRAVEL" ? undefined : Math.round(E.plainMinutes(p)), // for his pace (engine.paceOf)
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

// ---------- The guided session: one step on screen at a time ----------
//
// The order: the warm-up moves (an intro, then one screen per move), then each exercise: its
// lighter warm-up sets, then one screen per working set, with the rest timer full screen in
// between and the next exercise shown during the rest. An "if time" exercise asks first.
// The step is worked out from the record every time, so a reopened app lands on the same step.

function blockComplete(rec, bi) {
  return rec.sets.filter((s) => s.b === bi).every((s) => s.done);
}
function blockClosed(rec, bi) {
  return blockComplete(rec, bi) || (rec.plan.blocks[bi].optional && (rec.ui.opt || {})[bi] === "skip");
}
function firstOpenBlock(rec, from = 0) {
  const n = rec.plan.blocks.length;
  for (let k = 0; k < n; k++) {
    const bi = (from + k) % n;
    if (!blockClosed(rec, bi)) return bi;
  }
  return n;
}
const activeSlot = (rec, bi) => rec.sets.findIndex((s) => s.b === bi && !s.done);
const restOn = (rec) => !!rec.ui.restUntil && rec.ui.restUntil > Date.now() - 1500;
const exName = (id) => exInfo(id).short || exInfo(id).name;
const warmKey = (bi, ii, k) => `${bi}-${ii}-${k}`;

function exerciseProgress(rec) {
  const exercises = rec.plan.blocks.flatMap((b, bi) => b.items.flatMap((_, ii) => {
    const sets = rec.sets.filter((s) => s.b === bi && s.i === ii);
    if (!sets.length || (b.optional && (rec.ui.opt || {})[bi] !== "do" && !sets.some((s) => s.done))) return [];
    return [{ done: sets.every((s) => s.done) }];
  }));
  const done = exercises.filter((x) => x.done).length;
  return { exercises, done, left: exercises.length - done };
}

function sideNames(id) {
  if (id === "bulgarian_split_squat") return ["Left leg forward", "Right leg forward"];
  if (["cable_lateral", "one_arm_db_row", "single_arm_cable_row"].includes(id)) return ["Left arm", "Right arm"];
  return ["Left side", "Right side"];
}

function sideGuide(id, side = 0, done = false) {
  if (!exInfo(id).perSide) return "";
  return `<ol class="side-guide" aria-label="Side order">${sideNames(id).map((name, i) => `<li class="${done || i < side ? "done" : i === side ? "current" : ""}" aria-label="${name}, ${done || i < side ? "done" : i === side ? "now" : "next"}"${!done && i === side ? ' aria-current="step"' : ""}><span aria-hidden="true">${done || i < side ? SVG.check : i + 1}</span><b>${name}</b></li>`).join("")}</ol>`;
}

const sideSeconds = (v) => Math.max(0, (Date.now() - (v.sideAt || v.t0)) / 1000);

function stepOf(rec, ignoreRest = false) {
  const p = rec.plan;
  const u = rec.ui;
  if (u.block === -1 && p.warmup && p.warmup.length) return u.wi === undefined || u.wi === null ? { t: "warm-intro" } : { t: "warm", i: Math.min(u.wi, p.warmup.length - 1) };
  if (!ignoreRest && restOn(rec)) return { t: "rest" };
  const n = p.blocks.length;
  const bi = u.block >= 0 && u.block < n && !blockClosed(rec, u.block) ? u.block : firstOpenBlock(rec, Math.max(0, Math.min(u.block, n - 1)));
  if (bi >= n) return { t: "end" };
  const b = p.blocks[bi];
  if (b.optional && !rec.sets.some((s) => s.b === bi && s.done) && !(u.opt || {})[bi]) return { t: "opt", b: bi };
  const idx = activeSlot(rec, bi);
  const s = rec.sets[idx];
  const it = b.items[s.i];
  if (b.type !== "circuit" && it.warm && it.warm.length && !rec.sets.some((x) => x.b === bi && x.i === s.i && x.done)) {
    const k = it.warm.findIndex((_, k) => !(u.warm || {})[warmKey(bi, s.i, k)]);
    if (k >= 0) return { t: "wset", b: bi, i: s.i, k, idx };
  }
  return { t: "set", b: bi, idx };
}

// Changes with every step, so the screen animates in once per step and not on every redraw.
export function stepKey(rec) {
  if (!rec || !rec.ui || !rec.plan) return "";
  const s = stepOf(rec);
  return [s.t, s.i, s.b, s.k, s.idx, sessionMotion(rec).exercise, s.t === "set" ? `${phaseOf(rec, s.idx)}:${rec.ui.lv?.[s.idx]?.side || 0}` : s.t === "wset" ? rec.ui.warmSides?.[warmKey(s.b, s.i, s.k)] || 0 : ""].join(":");
}

// Stable identity for motion; timers and same-screen edits never trigger a transition.
export function sessionMotion(rec) {
  const st = stepOf(rec);
  const here = st.t === "rest" ? stepOf(rec, true) : st;
  const exercise = here.t === "warm" ? rec.plan.warmup?.[here.i]?.ex : rec.sets?.[here.idx]?.ex;
  const side = st.t === "set" ? rec.ui.lv?.[st.idx]?.side || 0 : st.t === "wset" ? rec.ui.warmSides?.[warmKey(st.b, st.i, st.k)] || 0 : 0;
  return { exercise: exercise || "", stage: st.t === "set" ? phaseOf(rec, st.idx) : st.t, side: String(side) };
}

export function transitionKind(before, after) {
  if (before?.exercise && after?.exercise && before.exercise !== after.exercise) return "exercise";
  if (before?.exercise && before.exercise === after?.exercise && before.stage === after.stage && before.side !== after.side) return "side";
  return "step";
}

function exerciseStarted(rec, bi, ii) {
  return rec.sets.some((s) => s.b === bi && s.i === ii && s.done);
}

function completedExercise(rec, st) {
  if (rec.ui.restWarm) return "";
  const li = lastDoneSet(rec);
  if (li < 0) return "";
  const last = rec.sets[li];
  // Older saved sessions may still carry the former full-screen checkpoint.
  if (rec.ui.checkpointSeen === `${last.b}-${last.i}` || rec.ui.checkpoint?.idx === li) return "";
  const next = st.idx === undefined ? null : rec.sets[st.idx];
  if (next && last.b === next.b && last.i === next.i) return "";
  if (rec.sets.some((s) => s.b === last.b && s.i === last.i && !s.done)) return "";
  return exName(last.ex);
}

function completionNote(rec, st) {
  const name = completedExercise(rec, st);
  return name ? `<div class="exercise-complete">${SVG.check}<span><b>${esc(name)}</b> complete</span></div>` : "";
}

function workingPreview(rec, st) {
  const s = rec.sets[st.idx];
  const total = rec.sets.filter((x) => x.b === s.b && x.i === s.i && !x.done).length;
  return `<div class="working-preview"><span>Then · ${plural(total, "working set")}</span><b>${esc(fmtSet(s.ex, s.w, s.r, uOf(s.ex)))}</b></div>`;
}

export function renderSession(rec) {
  const p = rec.plan;
  const u = rec.ui;
  const st = stepOf(rec);
  const here = st.t === "rest" ? stepOf(rec, true) : st;
  const inWarm = here.t === "warm" || here.t === "warm-intro";
  const segs = [
    ...(p.warmup && p.warmup.length ? [{ cur: inWarm, pct: u.warmFinished ? 1 : here.t === "warm" ? here.i / p.warmup.length : 0 }] : []),
    ...p.blocks.map((b, bi) => {
      const all = rec.sets.filter((s) => s.b === bi);
      const skipped = b.optional && (u.opt || {})[bi] === "skip";
      return { cur: here.b === bi, pct: skipped ? 0 : all.length ? all.filter((s) => s.done).length / all.length : 0, opt: b.optional };
    }),
  ];
  let body;
  if (st.t === "warm-intro") body = warmIntro(rec);
  else if (st.t === "warm") body = warmStep(rec, st.i);
  else if (st.t === "rest") body = restStep(rec);
  else if (st.t === "opt") body = optStep(rec, st.b);
  else if (st.t === "wset") body = warmSetStep(rec, st);
  else if (st.t === "set") body = setStep(rec, st);
  else body = endStep(rec);
  const counted = rec.sets.filter((s) => s.done || !p.blocks[s.b].optional || (u.opt || {})[s.b] === "do");
  const done = counted.filter((s) => s.done).length;
  const motion = sessionMotion(rec);
  return `<section class="screen session" data-session-step="${st.t}" data-exercise="${esc(motion.exercise)}" data-stage="${motion.stage}" data-side="${motion.side}">
    <div class="sbar">
      <div class="row between">
        <button class="icon-btn" data-act="session-menu" aria-label="Stop or finish">${SVG.close}</button>
        <div class="session-heading"><div class="session-name">${esc(p.name)}</div><div class="session-summary"><span class="clock" id="clock">${mmss((Date.now() - Date.parse(rec.start)) / 1000)}</span>${inWarm ? "" : `<span>${done} of ${counted.length} sets saved</span>`}</div></div>
        <button class="icon-btn" data-act="overview" aria-label="The whole session">${SVG.list}</button>
      </div>
      <button class="segs" data-act="overview" aria-label="The whole session">${segs.map((s) => `<span class="${s.cur ? "current" : ""}${s.opt ? " opt" : ""}"><i style="width:${Math.round(s.pct * 100)}%"></i></span>`).join("")}</button>
    </div>
    <div class="step">${body}</div>
    <button class="btn quiet block" data-act="session-health">Pain or unusual symptoms? Stop & check in</button>
  </section>`;
}

function warmIntro(rec) {
  const w = rec.plan.warmup;
  const min = Math.max(3, Math.round(w.reduce((n, x) => n + (x.sec || 90), 0) / 60));
  return `<div class="card stepcard">
    <div class="eyebrow">First · warm-up</div>
    <h1 class="step-title gradient">Get warm</h1>
    <p class="muted" style="margin:0">${plural(w.length, "move")} · about ${min} minutes</p>
    <div class="wlist">${w.map((x) => `<button class="wrow" data-act="guide" data-ex="${x.ex}">${thumb(x.ex)}<div><b>${esc(exName(x.ex))}</b><span>${esc(x.text)}</span></div><i>${SVG.info}</i></button>`).join("")}</div>
    ${w.some((x) => x.slot === "machine") ? `<button class="btn block" data-act="warm-swap" data-slot="machine">Another machine: stairs, treadmill, rower</button>` : ""}
    <button class="start" data-act="warm-start">Start warm-up</button>
    <button class="btn quiet block" data-act="warm-skip">Skip the warm-up</button>
  </div>`;
}

function warmLeft(rec, x) {
  return x.sec - (Date.now() - (rec.ui.wAt || Date.now())) / 1000;
}

function warmStep(rec, i) {
  const w = rec.plan.warmup;
  const x = w[i];
  const E1 = exInfo(x.ex);
  const last = i === w.length - 1;
  const firstExercise = last && rec.plan.blocks[firstOpenBlock(rec, 0)]?.items[0]?.ex;
  const next = last ? (firstExercise ? exName(firstExercise) : "First exercise") : exName(w[i + 1].ex);
  const cue = (x.cues || E1.cues || [])[0];
  let media;
  if (x.sec) {
    const left = warmLeft(rec, x);
    media = `<div class="bigring gold warm-timer"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="track" cx="50" cy="50" r="45"/><circle class="prog" id="bigProg" cx="50" cy="50" r="45" stroke-dasharray="282.7" stroke-dashoffset="${282.7 * Math.max(0, Math.min(1, left / x.sec))}"/></svg>
      <div class="inner"><b id="bigT">${left > 0 ? mmss(Math.ceil(left)) : "Done"}</b><span>Time remaining</span></div></div>`;
  } else media = `<div class="warm-move-media"><div class="step-pic">${thumb(x.ex)}</div><div class="target">${esc(x.text)}</div></div>`;
  return `<div class="stepwrap warm-step">
    <div class="warm-heading">${x.sec ? thumb(x.ex) : ""}<div><div class="eyebrow">Warm-up · ${i + 1} of ${w.length}</div><h1>${esc(exName(x.ex))}</h1>${x.sec ? `<p>${esc(x.text)}</p>` : ""}</div></div>
    ${media}
    ${cue ? `<p class="warm-cue">${esc(cue)}</p>` : ""}
    <p class="warm-next">Next · <b>${esc(next)}</b></p>
    <button class="start${x.sec && warmLeft(rec, x) <= 0 ? " ready" : ""}" id="warmNext" data-act="warm-next">${last ? "Warm-up complete" : "Done · next move"}</button>
    <div class="warm-actions">${x.slot ? `<button class="btn quiet" data-act="warm-swap" data-slot="${x.slot}">Change</button>` : ""}<button class="btn quiet" data-act="guide" data-ex="${x.ex}">How to do it</button><button class="btn quiet" data-act="warm-next" data-skip="1">Skip</button></div>
  </div>`;
}

// Another machine for the five easy minutes, or another shoulder move. The pick is remembered.
function warmSwapSheet(rec, slotId) {
  const slot = WARM_SLOTS[slotId];
  if (!slot) return true;
  const cur = (rec.plan.warmup.find((x) => x.slot === slotId) || {}).ex;
  openSheet(`<div class="guide">
    <div class="eyebrow">Warm-up</div>
    <h2>${esc(slot.title)}</h2>
    <p>${esc(slot.note)} Your pick is kept for the next sessions.</p>
    <div class="sheet-list">${slot.options
      .filter((o) => EXERCISES[o.ex])
      .map((o) => `<button class="option${o.ex === cur ? " on" : ""}" data-wswap="${o.ex}"><b>${esc(exInfo(o.ex).name)}</b><span>${esc(exInfo(o.ex).muscles || "")}</span>${thumb(o.ex)}</button>`)
      .join("")}</div>
    <button class="btn block" data-close>Keep it</button>
  </div>`);
  $$("[data-wswap]", $("#sheetBody")).forEach((btn) =>
    btn.addEventListener("click", () => {
      const id = btn.dataset.wswap;
      FX.stopVoice();
      rec.plan.warmup = rec.plan.warmup.map((x) => (x.slot === slotId ? warmSwap(x, id) : x));
      S.upsert(C.db, rec);
      C.setSettings({ warm: { ...(C.settings().warm || {}), [slotId]: id } });
      closeSheet();
      FX.SFX.tap();
      toast(`Warm-up: ${exInfo(id).short || exInfo(id).name}`);
      C.render();
      if (rec.ui.block === -1 && rec.plan.warmup[rec.ui.wi]?.slot === slotId) sayWarm(rec);
    }),
  );
  return true;
}

function toolBtns(it, bi, ii, noSwap = false) {
  const swap = !noSwap && ((exInfo(it.ex).swaps || []).length || it.swapped) ? `<button class="icon-btn" data-act="swap" data-block="${bi}" data-item="${ii}" aria-label="Swap exercise">${SVG.swap}</button>` : "";
  return `<div class="ex-how row" style="gap:6px">${swap}<button class="icon-btn" data-act="guide" data-ex="${it.ex}" aria-label="How to do it">${SVG.info}</button></div>`;
}

// ---------- Last time, best, today ----------
// The three numbers he asked to see before every exercise (2026-12-09): what he did last time on
// this set, his best set ever, and what the app suggests today, with the reason in one line.

const trimNum = (x) => String(Math.round(x * 100) / 100);
export function fmtSet(exId, w, r, u) {
  const E1 = exInfo(exId);
  const unit = E1.unit || "reps";
  const rTxt = unit === "sec" ? `${r} s` : unit === "m" ? `${r} m` : null;
  const weighted = hasWeight(exId) && w !== null && w !== undefined && w !== "" && !(E1.load === "bodyweight" && !(Number(w) > 0));
  if (!weighted) return rTxt || `${r} reps`;
  const wTxt = plOf(exId) ? L.wText(exId, w, u, SD()) : E1.load === "assist" ? `${L.num(w, u)} ${u} assist` : E1.load === "bodyweight" ? `+${L.num(w, u)} ${u}` : `${L.num(w, u)} ${u}`;
  return `${wTxt} × ${rTxt || r}`;
}

// Only the current prescription gets large type; units stay attached and quieter.
function sessionDose(exId, w, r) {
  const E1 = exInfo(exId);
  const weighted = hasWeight(exId) && w !== null && w !== undefined && w !== "" && !(E1.load === "bodyweight" && !(Number(w) > 0));
  const weight = `${E1.load === "bodyweight" && !plOf(exId) ? "+" : ""}${shownW(exId, w)}`;
  const unit = E1.unit === "sec" ? "sec" : E1.unit === "m" ? "m" : E1.perSide ? "reps / side" : "reps";
  return `<div class="session-dose" aria-label="${esc(fmtSet(exId, w, r, uOf(exId)))}"><div>${weighted ? `<b>${esc(weight)}</b><span>${esc(weightLabel(exId).replace(/^\+/, "").toLowerCase())}</span></div><span class="dose-times" aria-hidden="true">×</span><div>` : ""}<b>${esc(r ?? "–")}</b><span>${unit}</span></div></div>`;
}
const nrow = (k, v, sub, today) => `<div class="nrow${today ? " today" : ""}"><span>${esc(k)}</span><b>${esc(v)}</b><i>${esc(sub || "")}</i></div>`;
const sameW = (a, b) => Math.abs((Number(a) || 0) - (Number(b) || 0)) < 0.01;
// A done set as a chip: in the unit it was lifted in, marked when that is not the one in use now.
function chipW(s) {
  if (plOf(s.ex)) return `P${shownW(s.ex, s.w)}×`;
  const su = s.u === "lb" ? "lb" : "kg";
  return `${L.num(s.w, su)}${su !== uOf(s.ex) ? su : ""}×`;
}

// The item a set belongs to. A set done before a swap and reopened after it shows its own exercise:
// its name, picture and numbers, not the swapped-in one's plan.
function itemFor(rec, s) {
  const it = rec.plan.blocks[s.b].items[s.i];
  if (s.ex === it.ex) return it;
  const E1 = exInfo(s.ex);
  return { ...it, ex: s.ex, name: E1.name, short: E1.short, unit: E1.unit, load: E1.load, perSide: E1.perSide, swapped: false, targets: null, suggestion: {}, warm: [], note: "", own: true };
}

function numbersBlock(rec, it, s, { why = true } = {}) {
  const exId = s.ex;
  const S1 = SD();
  const u = L.unitOf(exId, S1);
  const t = C.today();
  const E1 = exInfo(exId);
  const last = E.exerciseHistory(C.db.records, exId, rec.date)[0];
  // Past sets read in the unit they were lifted in: "18 kg", not "39.75 lb".
  const uSet = (x) => (x && x.u === "lb" ? "lb" : "kg");
  const rows = [];
  if (last) {
    const ls = last.sets[Math.min(s.k, last.sets.length - 1)];
    rows.push(nrow("Last time", fmtSet(exId, ls.w, ls.r, uSet(ls)), shortDate(last.date, t)));
    const best = L.bestOf(exId, C.db.records, S1, { extra: rec.sets.filter((x) => x.done && x.ex === exId) });
    if (best) rows.push(nrow("Best", fmtSet(exId, best.w, best.r, best.u), best.date ? shortDate(best.date, t) : "today"));
  }
  const tg = (it.targets && it.targets[s.k]) || { w: s.w, r: s.r };
  const sug = it.suggestion || {};
  let delta = "";
  const lastMain = last ? L.mainWeight(last.sets, { ref: last.plan.w, rng: last.plan.rng || it.reps }) : null;
  const lastU = last ? uSet(last.sets.find((x) => x.w === lastMain)) : u;
  if (last && WEIGHT_LOADS.has(E1.load) && tg.w !== null && tg.w !== undefined && lastU !== u) delta = `was ${L.withU(lastMain, lastU)}`;
  else if (last && WEIGHT_LOADS.has(E1.load) && tg.w !== null && tg.w !== undefined) {
    const d = plOf(exId) ? L.plateN(tg.w, plOf(exId)) - L.plateN(lastMain, plOf(exId)) : Number(L.num(tg.w, u)) - Number(L.num(lastMain, u));
    if (Math.abs(d) < 0.01) delta = "same weight";
    else if (plOf(exId)) delta = `${d > 0 ? "+" : "−"}${Math.abs(d)} plate${Math.abs(d) === 1 ? "" : "s"}`;
    else if (E1.load === "assist") delta = `${trimNum(Math.abs(d))} ${u} ${d < 0 ? "less" : "more"} help`;
    else delta = `${d > 0 ? "+" : "−"}${trimNum(Math.abs(d))} ${u}`;
  }
  const adj = it.own ? null : (rec.ui.adj || {})[`${s.b}-${s.i}`];
  if (!last && WEIGHT_LOADS.has(E1.load)) delta = adj && s.k > 0 ? "adjusted" : s.k === 0 && sug.guess ? "a guess" : "";
  rows.push(nrow("Today", fmtSet(exId, tg.w, tg.r, u), delta, true));
  let line = "";
  if (why && adj && s.k > 0) line = `<p class="why adj">${esc(adj.why)}</p>`;
  else if (why && s.k === 0 && sug.why) {
    line =
      sug.basis === "new" && sug.guess && !sug.like
        ? `<p class="why">First time: a light guess from your body weight, <button class="linkish" data-act="bodyweight">${esc(`${L.bwNum(S1.bodyweight, S1.unit)} ${S1.unit}`)}</button>. Lift what feels right and log it.</p>`
        : `<p class="why">${esc(sug.why)}</p>`;
  }
  return `<div class="nums">${rows.join("")}</div>${line ? `<details class="session-detail"><summary>Why this target?</summary>${line}</details>` : ""}`;
}

function dial(idx, f, v, label, step, exId) {
  const d = f === "w" && plOf(exId) ? "1" : trimNum(step);
  const shown = f === "w" ? shownW(exId, v) : (v ?? "");
  const lab = f === "w" ? `<button class="unit-btn" data-act="unit" data-ex="${exId}" aria-label="Kilograms, pounds or plates">${label}</button>` : `<span>${label}</span>`;
  return `<div class="dial">
    <button class="dial-btn" data-act="step" data-idx="${idx}" data-f="${f}" data-d="${-step}" aria-label="Minus ${d}">−<small>${d}</small></button>
    <div class="dial-val"><input inputmode="${f === "w" ? "decimal" : "numeric"}" enterkeyhint="done" autocomplete="off" data-in="${f}" data-idx="${idx}" value="${esc(shown)}" placeholder="–" aria-label="${f === "w" ? "Weight" : "Reps"}">${lab}</div>
    <button class="dial-btn" data-act="step" data-idx="${idx}" data-f="${f}" data-d="${step}" aria-label="Plus ${d}">+<small>${d}</small></button>
  </div>`;
}

function setTrail(rec, bi, ii, cur) {
  const list = rec.sets.map((s, i) => [s, i]).filter(([s]) => s.b === bi && s.i === ii);
  if (list.length < 2) return "";
  return `<div class="trail">${list
    .map(([s, i]) =>
      s.done
        ? `<button class="tchip done${rec.prs.some((p) => p.slot === i) ? " pr" : ""}" data-act="redo" data-idx="${i}" aria-label="Change set ${s.k + 1}">${hasWeight(s.ex) && rec.plan.blocks[bi].type !== "circuit" && s.w !== null && s.w !== undefined ? chipW(s) : ""}${s.r}</button>`
        : `<span class="tchip${i === cur ? " now" : ""}">${s.k + 1}</span>`,
    )
    .join("")}</div>`;
}

// ---------- One set at a time: ready, lifting, log it (1.3.0) ----------
// Each working set is three screens, as he asked on 2026-12-10: what to lift and a Start button; a
// clock while he lifts; then what he really did, reps and weight filled in with the target, saved
// with one tap. The rest runs from the end of the set, not from when it was logged. A set reopened to
// fix it goes straight to its log screen. rec.ui.lv keeps each set's times by slot, so a reopened app
// lands on the same screen with the clock still right.

const lvOf = (rec) => (rec.ui.lv = rec.ui.lv || {});
function phaseOf(rec, idx) {
  const s = rec.sets[idx];
  const v = (rec.ui.lv || {})[idx];
  if (v && v.t0 && !v.t1) return "live";
  if ((v && (v.t1 || v.redo)) || (s && s.reopened)) return "log";
  return "ready";
}

// The rest after a set: none between the halves of a superset or inside a circuit round, and none
// after the last set of the session.
function restAfter(rec, idx) {
  const s = rec.sets[idx];
  const b = rec.plan.blocks[s.b];
  const open = (x, i) => i !== idx && !x.done;
  let rest = b.rest || 0;
  if (b.type === "circuit") rest = s.i === b.items.length - 1 ? b.rest || 0 : 0;
  else if (b.type === "pair" && s.i < b.items.length - 1 && rec.sets.some((x, i) => open(x, i) && x.b === s.b && x.k === s.k && x.i > s.i)) rest = 0;
  if (!rest) return 0;
  const left = rec.sets.some((x, i) => open(x, i) && x.b === s.b) || rec.plan.blocks.some((_, bi) => bi !== s.b && !blockClosed(rec, bi));
  return left ? rest : 0;
}

function setInfo(rec, st) {
  const p = rec.plan;
  const b = p.blocks[st.b];
  const s = rec.sets[st.idx];
  const it = itemFor(rec, s);
  const E1 = exInfo(s.ex);
  const circuit = b.type === "circuit";
  const total = rec.sets.filter((x) => x.b === st.b && x.i === s.i).length;
  return {
    p,
    b,
    s,
    it,
    E1,
    circuit,
    // How hard: reps left in the tank. A hold or a carry has no reps to leave.
    rir: circuit || (E1.unit || "reps") !== "reps" ? "" : `<span>Stop ${esc(it.rir ? `${it.rir} or more` : p.rirText)} reps short</span>`,
    wt: hasWeight(s.ex) && !circuit,
    label: circuit ? `Round ${s.k + 1} of ${b.rounds} · Move ${s.i + 1} of ${b.items.length}` : b.type === "pair" ? `Working set ${s.k + 1} of ${total} · superset ${s.i ? "B" : "A"}` : `Working set ${s.k + 1} of ${total}`,
    target: circuit ? it.repsText : `${repRange(it.reps, E1.unit)}${E1.unit === "reps" ? " reps" : ""}${E1.perSide ? " each side" : ""}`,
  };
}

// ---------- The game inside the session (1.10.0) ----------
// It rewards what the plan is for: doing what was asked, and earning the next weight. Nothing to tap.

// When each exercise comes back (engine.js nextSlots), worked out once a session and again when a
// setting changes.
let slotMemo = { key: "", v: {} };
function slotsOf(rec) {
  const key = [rec.id, C.settings().updated, C.db.records.length].join("|");
  if (slotMemo.key !== key) slotMemo = { key, v: E.nextSlots(C.db.records, rec, C.settings()) };
  return slotMemo.v;
}

// "12 on both sets unlocks 75 kg", while today can still earn it (engine.js unlockOf).
function unlockLine(rec, bi, ii, s) {
  const it = rec.plan.blocks[bi].items[ii];
  // Not on a first guess: there the job is to find the weight that feels right.
  if (it.ex !== s.ex || (s.k === 0 && (it.suggestion || {}).guess)) return "";
  const n = E.unlockOf(C.db.records, rec, bi, ii, C.settings(), slotsOf(rec));
  if (!n) return "";
  const where = n.left === 1 ? "here" : n.left < n.all ? `on the last ${n.left} sets` : n.all === 2 ? "on both sets" : `on all ${n.all} sets`;
  return `<p class="unlock">${SVG.lock}<span><b>${n.reps}</b> ${where}, with ${it.rir ?? rec.plan.rir} clean reps left, can earn <b>${esc(gainText(s.ex, n.w))}</b> next time if recovery allows.</span></p>`;
}
const gainText = (id, w) => (exInfo(id).load === "assist" ? (w > 0 ? `${L.wText(id, w, uOf(id), SD())} of help` : "no help at all") : exInfo(id).load === "bodyweight" ? `a ${L.wText(id, w, uOf(id), SD())} plate` : L.wText(id, w, uOf(id), SD()));

// Every set as a dot, gold when it was worth what was asked; and the XP so far. On the rest screen.
function runCard(rec) {
  if (rec.plan.test || rec.kind === "travel") return "";
  const mine = rec.sets.filter((s) => s.done || !(rec.plan.blocks[s.b] || {}).optional);
  const done = mine.filter((s) => s.done);
  if (!done.length) return "";
  const hit = done.filter((s) => s.hit).length;
  const xp = done.length * R.XP.set + rec.prs.length * R.XP.pr;
  return `<div class="runcard"><div class="setdots" role="img" aria-label="${hit} of ${done.length} sets on target">${mine.map((s) => `<i class="${s.done ? (s.hit ? "hit" : "done") : ""}"></i>`).join("")}</div>
    <div class="row between"><span><b>${hit} of ${done.length}</b> on target</span><span class="xp">+${xp} XP</span></div></div>`;
}

function setStep(rec, st) {
  const ph = phaseOf(rec, st.idx);
  if (ph === "live") return liveStep(rec, st);
  if (ph === "log") return logStep(rec, st);
  return readyStep(rec, st);
}

// 1. Ready: today's dose first, with history and guidance available on demand.
function readyStep(rec, st) {
  const { b, s, it, circuit, label, target, rir } = setInfo(rec, st);
  let then = "";
  if (b.type === "pair") {
    const o = b.items[1 - s.i];
    then = `<div class="then">${s.i === 0 ? `Then straight to ${esc(o.short || o.name)}, no rest between.` : `Rest comes after this one.`}</div>`;
  } else if (circuit) {
    const nx = b.items[s.i + 1];
    then = `<div class="then">${nx ? `Then ${esc(nx.short || nx.name)}, no rest.` : `Last move of the round: ${b.rest} s rest after it.`}</div>`;
  }
  return `${completionNote(rec, st)}<article class="card ex-card setcard ready">
    <div class="ex-body">
      <div class="session-card-top"><div class="session-set-label">${esc(label)}</div>${toolBtns(it, st.b, s.i, !!it.own)}</div>
      <div class="session-exercise">${thumb(it.ex, it.base)}<h1 class="ex-name">${esc(it.name)}</h1></div>
      ${sideGuide(s.ex)}
      ${circuit ? `<div class="session-dose-text">${esc(target)}</div>` : sessionDose(s.ex, s.w, s.r)}
      ${rir ? `<p class="session-effort">${rir}</p>` : ""}
      <button class="start" data-act="set-start" data-idx="${st.idx}">${exInfo(s.ex).perSide ? `Start ${sideNames(s.ex)[0].toLowerCase()}` : circuit ? "Start move" : `Start working set ${s.k + 1}`}</button>
      <button class="btn quiet block small" data-act="set-log" data-idx="${st.idx}">${exInfo(s.ex).perSide ? "Both sides done? Log it" : "Already done? Log it"}</button>
      ${then}
      <details class="session-detail"><summary>History & guidance</summary><div class="session-details-body">
        <p>${esc(target)}</p>
        ${circuit ? "" : numbersBlock(rec, it, s)}
        ${circuit ? "" : unlockLine(rec, st.b, s.i, s)}
        ${it.note ? `<p>${esc(it.note)}</p>` : ""}
        ${setTrail(rec, st.b, s.i, st.idx)}
      </div></details>
    </div>
  </article>`;
}

// The set clock's ring: a hold fills it up to the top of its range; anything else goes round once a minute.
function setRingPct(s, it, sec) {
  if (exInfo(s.ex).unit === "sec" && it.reps && it.reps[1] > 0) return Math.min(1, sec / it.reps[1]);
  return (sec % 60) / 60;
}

// 2. Lifting: a clock counting up, the target and one cue, and Done.
function liveStep(rec, st) {
  const { s, it, E1, circuit, label } = setInfo(rec, st);
  const v = rec.ui.lv[st.idx];
  const sec = sideSeconds(v);
  const side = v.side || 0;
  const sideName = sideNames(s.ex)[side];
  const goal = circuit ? it.repsText : fmtSet(s.ex, s.w, s.r, uOf(s.ex));
  const cue = (E1.cues || [])[0];
  const focus = renderMuscleFocus(s.ex, side);
  return `<div class="stepwrap live-step${E1.perSide ? " has-sides" : ""}${E1.unit === "sec" ? " timed-set" : " rep-set"}">
    <div class="session-set-label center">${esc(label)}</div>
    <h1 class="ex-name center">${esc(it.name)}</h1>
    ${E1.perSide ? `<h2 class="side-title">${sideName}</h2><p class="side-note">Side ${side + 1} of 2 · ${side ? `${sideNames(s.ex)[0]} complete` : `${sideNames(s.ex)[1]} next`}</p>` : ""}
    ${E1.unit === "sec" ? `<div class="bigring gold" id="setRing"><svg viewBox="0 0 100 100"><circle class="track" cx="50" cy="50" r="45"/><circle class="prog" id="setProg" cx="50" cy="50" r="45" stroke-dasharray="282.7" stroke-dashoffset="${282.7 * (1 - setRingPct(s, it, sec))}"/></svg>
      <div class="inner"><b id="setT" data-idx="${st.idx}">${mmss(sec)}</b><span>${esc(goal)}</span></div></div>` : `${circuit ? `<div class="session-dose-text">${esc(goal)}</div>` : sessionDose(s.ex, s.w, s.r)}<div class="elapsed-set"><span>Time${E1.perSide ? " this side" : ""}</span><b id="setT" data-idx="${st.idx}">${mmss(sec)}</b></div>`}
    ${focus || (cue ? `<p class="cue">${esc(cue)}</p>` : "")}
    <button class="start cyan" data-act="${E1.perSide && !side ? "set-side" : "set-stop"}" data-idx="${st.idx}">${E1.perSide ? `${sideName} done · ${side ? "log" : "switch"}` : "Set done · log it"}</button>
    <button class="btn quiet block small" data-act="${E1.perSide && side ? "set-side-back" : "set-cancel"}" data-idx="${st.idx}">${E1.perSide && side ? "Back to left side" : "Not started yet"}</button>
  </div>`;
}

const restLine = (left) => (left > 0 ? `Rest <b>${mmss(Math.ceil(left))}</b>` : "Rest over");

// 3. Log it: how many reps, at what weight, filled in with the target; Save.
function logStep(rec, st) {
  const { s, it, E1, wt, label } = setInfo(rec, st);
  const v = (rec.ui.lv || {})[st.idx] || {};
  const fix = !!(v.redo || s.reopened);
  const rest = fix || !v.t1 ? 0 : restAfter(rec, st.idx);
  const until = rest ? v.t1 + rest * 1000 : 0;
  const q = fix ? "Edit set" : E1.perSide ? "Log both sides" : "Log set";
  const wstep = wt ? L.gridFor(s.ex, C.db.records, SD(), uOf(s.ex)).step || L.defaultStep(s.ex, uOf(s.ex), SD()) || 1 : 1;
  const rstep = E1.unit === "sec" || E1.unit === "m" ? 5 : 1;
  return `<article class="card stepcard logcard" data-row="${st.idx}">
    <div class="session-card-top"><div class="session-set-label">${esc(label)}</div>${toolBtns(it, st.b, s.i, !!it.own)}</div>
    <div class="logname">${esc(it.name)}</div>
    <h1 class="logq">${q}</h1>
    ${E1.perSide ? `<p class="side-note">Per side · use the lower ${E1.unit === "sec" ? "time" : E1.unit === "m" ? "distance" : "count"} if different.</p>` : ""}
    ${dial(st.idx, "r", s.r, `${unitLabel(s.ex)}${E1.perSide ? " / SIDE" : ""}`, rstep)}
    ${wt ? dial(st.idx, "w", s.w, weightLabel(s.ex), wstep || 1, s.ex) : ""}
    ${(E1.unit || "reps") === "reps" && E1.kind !== "plyo" ? rirRow(st.idx, s.rir, !!rec.plan.test) : ""}
    <button class="start" data-act="done" data-idx="${st.idx}">${fix ? "Save changes" : E1.perSide ? "Save both sides" : "Save set"}</button>
    ${until ? `<div class="log-rest" id="logRest" data-until="${until}">${restLine((until - Date.now()) / 1000)}</div>` : ""}
    ${fix ? "" : v.t0 && v.t1 ? `<button class="btn quiet block small" data-act="set-resume" data-idx="${st.idx}">Not done yet? Back to the clock</button>` : v.t1 ? `<button class="btn quiet block small" data-act="set-cancel" data-idx="${st.idx}">Not done yet? Back</button>` : ""}
  </article>`;
}

// How many more clean reps he had: his count makes the next weights fit him (RIR, Helms 2016;
// counts get better with practice, Halperin 2022). Optional: without it the session's target is used.
function rirRow(idx, cur, test) {
  const opts = [0, 1, 2, 3, 4].map((n) => `<button class="${cur === n ? "on" : ""}" data-act="rir" data-idx="${idx}" data-n="${n}">${n === 4 ? "4+" : n}</button>`).join("");
  return `<div class="rirq"><span>${test ? "Reps left? Stop with 2 clean reps left" : "Clean reps left · needed for weight increases"}</span><div class="seg">${opts}</div></div>`;
}

function warmSetStep(rec, st) {
  const b = rec.plan.blocks[st.b];
  const it = b.items[st.i];
  const w = it.warm[st.k];
  const key = warmKey(st.b, st.i, st.k);
  const side = rec.ui.warmSides?.[key] || 0;
  const perSide = exInfo(it.ex).perSide;
  return `${completionNote(rec, st)}<article class="card ex-card setcard warm-set">
    <div class="warm-set-heading"><div><div class="session-set-label">${st.k + 1} of ${it.warm.length} · light practice</div><h1>Warm-up set</h1></div>${toolBtns(it, st.b, st.i)}</div>
    <div class="ex-body">
      <div class="session-exercise">${thumb(it.ex, it.base)}<h2 class="ex-name">${esc(it.name)}</h2></div>
      ${perSide ? `<h2 class="side-title">${sideNames(it.ex)[side]}</h2><p class="side-note">Side ${side + 1} of 2 · ${side ? `${sideNames(it.ex)[0]} complete` : `${sideNames(it.ex)[1]} next`}</p>` : ""}
      ${sessionDose(it.ex, w.w, w.r)}
      <button class="start" data-act="wset-done" data-k="${key}">${perSide ? side ? "Both sides warm · done" : "Left side warm · switch right" : "Warm-up set done"}</button>
      <button class="btn quiet block" data-act="wset-skip" data-block="${st.b}" data-item="${st.i}">Skip the warm-up sets</button>
      ${workingPreview(rec, st)}
    </div>
  </article>`;
}

function optStep(rec, bi) {
  const b = rec.plan.blocks[bi];
  const it = b.items[0];
  const src = imgSrc(it.ex, it.base);
  const sets = b.items.reduce((n, x) => n + x.sets, 0);
  const min = Math.max(3, Math.round((sets * ((b.rest || 60) + 40)) / 60));
  return `<article class="card ex-card">
    <div class="ex-media">${src ? `<img src="${src}" alt="">` : ""}<span class="ex-tag">IF TIME</span>${toolBtns(it, bi, 0)}</div>
    <div class="ex-body">
      <div class="eyebrow">One more, if you have time</div>
      <h1 class="ex-name">${esc(b.items.map((x) => x.name).join(" + "))}</h1>
      <div class="ex-meta"><span>${it.sets} × ${repRange(it.reps, it.unit)}</span><span>About ${min} minutes</span></div>
      <p class="muted small" style="margin:0">Extra work. Skipping it costs little.</p>
      <button class="start" data-act="opt-do" data-block="${bi}">Do it</button>
      <button class="btn quiet block" data-act="opt-skip" data-block="${bi}">Skip it</button>
    </div>
  </article>`;
}

function endStep(rec) {
  const done = rec.sets.filter((s) => s.done).length;
  const min = Math.max(1, Math.round((Date.now() - Date.parse(rec.start)) / 60000));
  return `<div class="card stepcard center">
    <div class="eyebrow">Session complete</div>
    <h1 class="display gradient" style="font-size:4.2rem;margin:0">${done} sets</h1>
    <p class="muted" style="margin:0">${min} minutes. Save it and see how it went.</p>
    <button class="start" data-act="finish">Finish session</button>
  </div>`;
}

function restStep(rec) {
  const u = rec.ui;
  const left = (u.restUntil - Date.now()) / 1000;
  const total = Math.max(1, u.restTotal);
  const next = stepOf(rec, true);
  const afterWarm = u.restWarm && u.warm && u.warm[u.restWarm];
  const progress = runCard(rec);
  return `<div class="stepwrap rest-step">
    ${afterWarm ? `<div class="exercise-complete">${SVG.check}<span>Warm-up complete · <b>working sets next</b></span></div>` : completionNote(rec, next)}
    <div class="eyebrow center">${afterWarm ? "Short rest" : "Rest & reset"}</div>
    <div class="bigring${left <= 10 ? " warn" : ""}" id="restRing"><svg viewBox="0 0 100 100"><circle class="track" cx="50" cy="50" r="45"/><circle class="prog" id="restProg" cx="50" cy="50" r="45" stroke-dasharray="282.7" stroke-dashoffset="${282.7 * (1 - Math.max(0, left) / total)}"/></svg>
      <div class="inner"><b id="restT">${left > 0 ? mmss(Math.ceil(left)) : "GO"}</b><span>of ${esc(restText(total))}</span></div></div>
    <div class="row center"><button class="btn" data-act="rest-add">+30 s</button><button class="btn gold" data-act="rest-skip">Ready now</button></div>
    ${nextCard(rec)}
    ${progress ? `<details class="session-detail"><summary>Session progress</summary>${progress}</details>` : ""}
    <button class="btn quiet block" data-act="undo-last">Undo the last set</button>
  </div>`;
}

function lastDoneSet(rec) {
  let best = -1;
  rec.sets.forEach((s, i) => {
    if (s.done && (best < 0 || (s.t || "") >= (rec.sets[best].t || ""))) best = i;
  });
  return best;
}

function nextCard(rec) {
  const st = stepOf(rec, true);
  if (st.t === "end") return `<div class="card nextcard solo"><div><div class="eyebrow">Next</div><b>That was the last set.</b><div class="muted small">Finish when ready.</div></div></div>`;
  const b = rec.plan.blocks[st.b];
  if (st.t === "opt") return `<div class="card nextcard">${thumb(b.items[0].ex, b.items[0].base)}<div><div class="eyebrow">Next, if time</div><b>${esc(b.items.map((x) => x.short || x.name).join(" + "))}</b></div></div>`;
  const s = rec.sets[st.idx];
  const it = itemFor(rec, s);
  const li = lastDoneSet(rec);
  const same = li >= 0 && rec.sets[li].b === st.b && rec.sets[li].i === s.i;
  const total = rec.sets.filter((x) => x.b === st.b && x.i === s.i).length;
  const u = uOf(s.ex);
  const warm = st.t === "wset";
  const afterWarm = !!rec.ui.restWarm;
  const fresh = !same && !afterWarm && !exerciseStarted(rec, st.b, s.i);
  const what = warm ? fmtSet(it.ex, it.warm[st.k].w, it.warm[st.k].r, u) : b.type === "circuit" ? it.repsText : fmtSet(s.ex, s.w, s.r ?? "", u);
  const label = warm ? `Warm-up set ${st.k + 1} of ${it.warm.length}` : b.type === "circuit" ? `Round ${s.k + 1} of ${b.rounds}` : `Working set ${s.k + 1} of ${total}`;
  const adj = it.own ? null : (rec.ui.adj || {})[`${s.b}-${s.i}`];
  return `<article class="card next-exercise${warm ? " next-warm" : ""}">
    <div class="next-exercise-head">${thumb(it.ex, it.base)}<div><div class="eyebrow">${fresh ? "Next · new exercise" : "Up next"}</div><h2>${esc(it.name)}</h2></div>${toolBtns(it, st.b, s.i, true)}</div>
    <div class="next-dose"><span class="set-kind ${warm ? "warm" : "work"}">${esc(label)}</span><b>${esc(what)}</b></div>
    ${warm ? workingPreview(rec, st) : ""}
    ${exInfo(it.ex).perSide ? `<p class="side-note">${sideNames(it.ex).join(" → ")} · then log both</p>` : ""}
    ${adj && st.t === "set" ? `<p class="why adj">${esc(adj.why)}</p>` : ""}
  </article>`;
}

function overviewSheet(rec) {
  const p = rec.plan;
  const u = rec.ui;
  const here = stepOf(rec, true);
  const done = rec.sets.filter((s) => s.done).length;
  const rows = [];
  if (p.warmup && p.warmup.length) {
    const now = here.t === "warm" || here.t === "warm-intro";
    rows.push(`<button class="option ovrow${now ? " now" : ""}" data-ov="-1">${thumb(p.warmup[0].ex)}<div><b>Warm-up</b><span>${now ? "Now" : u.warmFinished ? (u.warmDone ? "Done" : "Skipped") : "Not done yet"}</span></div></button>`);
  }
  p.blocks.forEach((b, bi) => {
    const all = rec.sets.map((s, i) => [s, i]).filter(([s]) => s.b === bi);
    const d = all.filter(([s]) => s.done).length;
    const skipped = b.optional && (u.opt || {})[bi] === "skip";
    const name = esc(b.items.map((x) => x.short || x.name).join(" + "));
    const pic = thumb(b.items[0].ex, b.items[0].base);
    if (d === all.length) {
      const chips = all.map(([s, i]) => `<button class="tchip done" data-redo="${i}" aria-label="Change this set">${hasWeight(s.ex) && b.type !== "circuit" && s.w !== null && s.w !== undefined ? chipW(s) : ""}${s.r}</button>`).join("");
      rows.push(`<div class="option ovrow done">${pic}<div><b>${name}</b><span>Done · tap a set to change it</span><div class="trail" style="justify-content:flex-start;margin-top:6px">${chips}</div></div></div>`);
      return;
    }
    const now = here.b === bi;
    const state = skipped ? "Skipped · tap to do it" : now ? `Now · ${d} of ${all.length} sets` : d ? `${d} of ${all.length} sets` : `${plural(all.length, "set")}${b.optional ? " · if time" : ""}`;
    rows.push(`<button class="option ovrow${now ? " now" : ""}" data-ov="${bi}">${pic}<div><b>${name}</b><span>${state}</span></div></button>`);
  });
  openSheet(`<div class="guide">
    <div class="eyebrow">${esc(p.name)} · ${plural(done, "set")} done</div>
    <h2>The whole session</h2>
    <p class="muted small" style="margin:0">Machine taken? Tap another exercise to do it first. The order is not fixed.</p>
    <div class="sheet-list">${rows.join("")}</div>
    <button class="btn quiet block" data-act="extra-work" data-date="${esc(rec.date)}">Record extra exercises already done</button>
    <button class="btn block" data-close>Back</button>
  </div>`);
  const body = $("#sheetBody");
  $$("[data-ov]", body).forEach((btn) =>
    btn.addEventListener("click", () => {
      const bi = +btn.dataset.ov;
      if (bi === -1) {
        u.block = -1;
        u.wi = null;
        u.warmFinished = false;
      } else {
        u.block = bi;
        if (p.blocks[bi].optional) u.opt = { ...(u.opt || {}), [bi]: "do" };
      }
      u.restUntil = 0;
      delete u.restWarm;
      if (u.checkpoint) u.checkpointSeen = `${u.checkpoint.b}-${u.checkpoint.i}`;
      delete u.checkpoint;
      S.upsert(C.db, rec);
      closeSheet();
      FX.SFX.tap();
      C.render();
      window.scrollTo({ top: 0 });
    }),
  );
  $$("[data-redo]", body).forEach((btn) =>
    btn.addEventListener("click", () => {
      closeSheet();
      redoSet(rec, +btn.dataset.redo);
    }),
  );
  return true;
}

async function redoSet(rec, idx) {
  const s = rec.sets[idx];
  if (!s || !s.done) return;
  const yes = await confirmSheet(`Change ${exName(s.ex)}, set ${s.k + 1}?`, "It comes back on screen with its numbers, to fix and save again.", "Change it", "Cancel");
  if (!yes || active() !== rec) return;
  undoSet(rec, idx);
}

function undoSet(rec, idx) {
  const s = rec.sets[idx];
  delete rec.ui.checkpoint;
  // Its log screen comes back with its numbers, and after it the rest that was running, if any.
  lvOf(rec)[idx] = { redo: true, t: s.t, restUntil: rec.ui.restUntil > Date.now() ? rec.ui.restUntil : 0, restTotal: rec.ui.restTotal || 0 };
  s.done = false;
  delete s.t;
  s.reopened = true;
  // A change this set made to the sets after it (a set far off the range) is taken back with it.
  const key = `${s.b}-${s.i}`;
  const adj = (rec.ui.adj || {})[key];
  // A later set of this exercise already done at the moved weight decided the sets after it: keep them.
  const laterDone = rec.sets.some((o) => o !== s && o.done && o.b === s.b && o.i === s.i && o.ex === s.ex && o.k > s.k);
  if (adj && adj.src === idx && laterDone) delete rec.ui.adj[key];
  else if (adj && adj.src === idx) {
    const it = rec.plan.blocks[s.b].items[s.i];
    for (const p of adj.prev || []) {
      const o = rec.sets[p.i];
      // A set he reopened himself keeps the numbers it was lifted at.
      if (!o || o.done || o.reopened) continue;
      o.w = p.w;
      o.r = p.r;
      o.editedW = p.editedW;
      delete o.w0;
      if (p.u) o.u = p.u;
      else delete o.u;
      if (it.targets && p.tg) it.targets[o.k] = { ...p.tg, w: p.w, r: p.r };
    }
    delete rec.ui.adj[key];
  }
  rebuildPR(rec, s.ex);
  rec.ui.block = s.b;
  rec.ui.restUntil = 0;
  delete rec.ui.restWarm;
  lastToggle = Date.now();
  FX.SFX.undo();
  S.upsert(C.db, rec);
  C.render();
  window.scrollTo({ top: 0 });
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
  if (el.dataset.in === "w") {
    const u = uOf(s.ex);
    s.w = v === null ? null : readW(s.ex, v);
    if (u === "lb") s.u = "lb";
    else delete s.u;
    s.editedW = true;
    delete s.w0;
  } else s.r = v === null ? null : Math.round(v);
  saveSoon(rec);
}

export function onFocus(e) {
  if (e.target.dataset && e.target.dataset.in) setTimeout(() => e.target.select && e.target.select(), 30);
}

// A second tap right after a set is checked lands on whatever moved under the finger: ignore it.
let lastToggle = 0;
// From one screen of a set to the next.
function setMove(rec, fx) {
  lastToggle = Date.now();
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  fx();
  S.upsert(C.db, rec);
  C.render();
  window.scrollTo({ top: 0 });
  return true;
}
export async function onAct(act, el) {
  const rec = active();
  if (!rec) return false;
  if (act === "session-health") {
    FX.stopVoice();
    // Preserve saved work only. An unfinished set must not be marked complete by this stop.
    rec.sets = rec.sets.filter(s => s.done);
    rec.ui.lv = {};
    finishLift(rec, { quiet: true });
    C.readiness?.();
    return true;
  }
  if (Date.now() - lastToggle < 600 && rec.sets) return true;
  const idx = el.dataset.idx !== undefined ? +el.dataset.idx : null;
  switch (act) {
    case "step": {
      const s = rec.sets[idx];
      const d = Number(el.dataset.d);
      const u = uOf(s.ex);
      if (el.dataset.f === "w") {
        const cur = Math.round((L.toU(Number(s.w) || 0, u) || 0) * 4) / 4;
        // A set lifted in the other unit shows its weight converted (20 kg as 44 lb), which is not on
        // the rack: the first tap goes to the next real weight that way (45 on +, 40 on -).
        const su = s.u === "lb" ? "lb" : "kg";
        const sn = su !== u && s.w !== null ? L.snap(cur, L.gridFor(s.ex, C.db.records, SD(), u), d > 0 ? "up" : "down") : cur;
        const next = Math.abs(sn - cur) > 0.01 ? sn : cur + d;
        s.w = L.fromU(Math.max(0, Math.round(next * 100) / 100), u);
        if (u === "lb") s.u = "lb";
        else delete s.u;
        s.editedW = true;
        delete s.w0;
      } else s.r = Math.max(0, (Number(s.r) || 0) + d);
      FX.SFX.tap();
      saveSoon(rec);
      const row = document.querySelector(`[data-row="${idx}"]`);
      if (row) {
        const wi = row.querySelector('[data-in="w"]');
        const ri = row.querySelector('[data-in="r"]');
        if (wi) wi.value = shownW(s.ex, s.w);
        if (ri) ri.value = s.r ?? "";
      }
      return true;
    }
    case "set-start": {
      const lv = lvOf(rec);
      // One clock at a time: one left running on a set he moved away from is dropped.
      for (const k of Object.keys(lv)) if (lv[k].t0 && !lv[k].t1) delete lv[k];
      const now = Date.now();
      lv[idx] = { t0: now, ...(exInfo(rec.sets[idx].ex).perSide ? { side: 0, sideAt: now } : {}) };
      return setMove(rec, () => {
        FX.SFX.go();
        FX.buzz(40);
      });
    }
    case "set-side": {
      const v = lvOf(rec)[idx];
      if (!v?.t0 || v.t1 || v.side === 1 || !exInfo(rec.sets[idx].ex).perSide) return true;
      v.firstSideSec = sideSeconds(v);
      v.side = 1;
      v.sideAt = Date.now();
      delete v.beep;
      return setMove(rec, () => { FX.SFX.go(); FX.buzz([40, 40, 40]); });
    }
    case "set-side-back": {
      const v = lvOf(rec)[idx];
      if (!v || v.t1 || v.side !== 1) return true;
      v.side = 0;
      v.sideAt = v.t0;
      delete v.firstSideSec;
      delete v.beep;
      return setMove(rec, () => FX.SFX.undo());
    }
    case "set-stop": {
      const v = lvOf(rec)[idx];
      if (!v || !v.t0 || v.t1) return true;
      const s = rec.sets[idx];
      if (exInfo(s.ex).perSide && v.side !== 1) return true;
      v.t1 = Date.now();
      // A hold is logged as the time it lasted.
      if (s && exInfo(s.ex).unit === "sec") s.r = Math.max(1, Math.round(exInfo(s.ex).perSide ? Math.min(v.firstSideSec, (v.t1 - v.sideAt) / 1000) : (v.t1 - v.t0) / 1000));
      return setMove(rec, () => {
        FX.SFX.restDone();
        FX.buzz([60, 40, 60]);
      });
    }
    case "set-log":
      lvOf(rec)[idx] = { t1: Date.now(), ...(exInfo(rec.sets[idx].ex).perSide ? { side: 1 } : {}) };
      return setMove(rec, () => FX.SFX.tap());
    case "set-cancel":
      delete lvOf(rec)[idx];
      return setMove(rec, () => FX.SFX.undo());
    case "set-resume": {
      const v = lvOf(rec)[idx];
      if (v && v.t0) delete v.t1;
      return setMove(rec, () => FX.SFX.tap());
    }
    case "rir": {
      const s = rec.sets[idx];
      const n = Number(el.dataset.n);
      if (s.rir === n) delete s.rir;
      else s.rir = n;
      FX.SFX.tap();
      saveSoon(rec);
      el.parentElement.querySelectorAll("button").forEach((b) => b.classList.toggle("on", Number(b.dataset.n) === s.rir));
      return true;
    }
    case "done":
      return toggleSet(rec, idx, el);
    case "overview":
      FX.SFX.tap();
      return overviewSheet(rec);
    case "warm-swap":
      FX.SFX.tap();
      return warmSwapSheet(rec, el.dataset.slot);
    case "warm-start":
      rec.ui.wi = 0;
      rec.ui.wAt = Date.now();
      S.upsert(C.db, rec);
      FX.SFX.go();
      sayWarm(rec);
      C.render();
      return true;
    case "warm-next": {
      const w = rec.plan.warmup;
      const i = rec.ui.wi || 0;
      rec.ui.warm = rec.ui.warm || {};
      rec.ui.warm["w" + i] = el.dataset.skip ? "skip" : true;
      if (i + 1 < w.length) {
        rec.ui.wi = i + 1;
        rec.ui.wAt = Date.now();
        if (el.dataset.skip) FX.SFX.tap();
        else FX.setDone(el, { n: i });
        sayWarm(rec);
      } else {
        FX.stopVoice();
        rec.ui.warmFinished = true;
        rec.ui.warmDone = w.some((_, k) => rec.ui.warm["w" + k] === true);
        rec.ui.block = firstOpenBlock(rec, 0);
        FX.SFX.go();
        FX.banner(rec.ui.warmDone ? "Warm. Now the work." : "Straight to the work");
      }
      S.upsert(C.db, rec);
      C.render();
      window.scrollTo({ top: 0 });
      return true;
    }
    case "warm-skip":
      FX.stopVoice();
      rec.ui.warmFinished = true;
      rec.ui.warmDone = false;
      rec.ui.block = firstOpenBlock(rec, 0);
      S.upsert(C.db, rec);
      FX.SFX.go();
      C.render();
      return true;
    case "wset-done": {
      const key = el.dataset.k;
      const current = stepOf(rec);
      if (current.t !== "wset" || key !== warmKey(current.b, current.i, current.k)) return true;
      const [bi, ii] = key.split("-").map(Number);
      const it = rec.plan.blocks[bi].items[ii];
      if (exInfo(it.ex).perSide && !rec.ui.warmSides?.[key]) {
        rec.ui.warmSides = { ...rec.ui.warmSides, [key]: 1 };
        return setMove(rec, () => FX.SFX.go());
      }
      rec.ui.warm = rec.ui.warm || {};
      rec.ui.warm[key] = true;
      const lastWarm = it.warm.every((_, k) => rec.ui.warm[warmKey(bi, ii, k)]);
      // A short rest after the last lighter set, then the first real set.
      if (lastWarm) {
        rec.ui.restUntil = Date.now() + 45000;
        rec.ui.restTotal = 45;
        rec.ui.beeped = {};
        rec.ui.restWarm = key;
      }
      lastToggle = Date.now();
      FX.setDone(el, { n: 0 });
      S.upsert(C.db, rec);
      C.render();
      window.scrollTo({ top: 0 });
      return true;
    }
    case "wset-skip": {
      const bi = +el.dataset.block;
      const ii = +el.dataset.item;
      rec.ui.warm = rec.ui.warm || {};
      rec.plan.blocks[bi].items[ii].warm.forEach((_, k) => {
        if (!rec.ui.warm[warmKey(bi, ii, k)]) rec.ui.warm[warmKey(bi, ii, k)] = "skip";
      });
      S.upsert(C.db, rec);
      FX.SFX.tap();
      C.render();
      return true;
    }
    case "opt-do":
    case "opt-skip": {
      const bi = +el.dataset.block;
      rec.ui.opt = { ...(rec.ui.opt || {}), [bi]: act === "opt-do" ? "do" : "skip" };
      rec.ui.block = act === "opt-do" ? bi : firstOpenBlock(rec, bi + 1);
      S.upsert(C.db, rec);
      FX.SFX.tap();
      C.render();
      window.scrollTo({ top: 0 });
      return true;
    }
    case "redo":
      redoSet(rec, idx);
      return true;
    case "undo-last": {
      // After the last warm-up set, the last set was that warm-up set.
      const wk = rec.ui.restWarm;
      if (wk && rec.ui.warm && rec.ui.warm[wk]) {
        delete rec.ui.warm[wk];
        if (rec.ui.warmSides) delete rec.ui.warmSides[wk];
        delete rec.ui.restWarm;
        rec.ui.restUntil = 0;
        lastToggle = Date.now();
        FX.SFX.undo();
        S.upsert(C.db, rec);
        C.render();
        window.scrollTo({ top: 0 });
        return true;
      }
      const li = lastDoneSet(rec);
      if (li >= 0) undoSet(rec, li);
      return true;
    }
    case "rest-add": {
      // After GO the extra 30 seconds are a fresh rest, with its own countdown and alert.
      const ended = rec.ui.restUntil <= Date.now();
      rec.ui.restUntil = Math.max(Date.now(), rec.ui.restUntil) + 30000;
      rec.ui.restTotal = ended ? 30 : rec.ui.restTotal + 30;
      rec.ui.beeped = {};
      S.upsert(C.db, rec);
      FX.SFX.tap();
      C.render();
      return true;
    }
    case "rest-skip":
      rec.ui.restUntil = 0;
      S.upsert(C.db, rec);
      FX.SFX.go();
      C.render();
      window.scrollTo({ top: 0 });
      return true;
    case "swap":
      return swapSheet(rec, +el.dataset.block, +el.dataset.item);
    case "unit":
      return unitSheet(rec, el.dataset.ex);
    case "bodyweight":
      C.bodyweightSheet(() => {
        refreshGuesses(rec);
        C.render();
      });
      return true;
    case "session-menu":
      return sessionMenu(rec);
    case "finish":
      return finishLift(rec);
  }
  return false;
}

// The records of one exercise this session, worked out again from its sets in the order they were
// done: each set is judged only against the ones before it. One entry per exercise, the highest kind.
function rebuildPR(rec, exId) {
  const had = rec.prs.find((p) => p.ex === exId) || null;
  rec.prs = rec.prs.filter((p) => p.ex !== exId);
  const before = C.db.records.filter((r) => r.id !== rec.id);
  const list = rec.sets
    .map((s, i) => [s, i])
    .filter(([s]) => s.done && !s.warm && s.ex === exId && rec.plan.blocks[s.b].type !== "circuit")
    .sort((a, b) => String(a[0].t || "").localeCompare(String(b[0].t || "")) || a[1] - b[1]);
  let best = null;
  const S0 = C.settings();
  list.forEach(([s, i], k) => {
    const it = rec.plan.blocks[s.b].items[s.i];
    // Written in the unit the set was lifted in: a set done at 20 kg stays "20 kg", whatever the unit now.
    const S1 = { ...S0, units: { ...(S0.units || {}), [exId]: s.u === "lb" ? "lb" : "kg" } };
    const hit = E.checkPR(exId, s, before, list.slice(0, k).map(([x]) => x), { todayISO: rec.date, settings: S1, range: it.reps });
    if (hit && (!best || E.prRank(hit.type) >= E.prRank(best.type))) best = { ex: exId, slot: i, type: hit.type, text: hit.text };
  });
  if (best) rec.prs.push(best);
  return { had, best };
}

function toggleSet(rec, idx, el) {
  const s = rec.sets[idx];
  if (!s) return true;
  if (s.done) {
    undoSet(rec, idx);
    return true;
  }
  const v = (rec.ui.lv || {})[idx] || null;
  const isCorrection = !!(v?.redo || s.reopened);
  const u0 = uOf(s.ex);
  const row = document.querySelector(`[data-row="${idx}"]`);
  let typed = false;
  if (row) {
    const wi = row.querySelector('[data-in="w"]');
    const ri = row.querySelector('[data-in="r"]');
    // The weight box is read only if it differs from what it showed: a set reopened after a switch of
    // unit shows its weight converted (20 kg as 44 lb) and must be saved as lifted, not as 44 lb.
    if (wi && wi.value.trim() !== shownW(s.ex, s.w)) {
      s.w = wi.value.trim() === "" ? null : readW(s.ex, wi.value.replace(",", "."));
      typed = true;
    }
    if (ri) s.r = ri.value === "" ? null : Math.round(Number(ri.value));
  }
  if (typed || !s.reopened) {
    if (hasWeight(s.ex) && u0 === "lb" && s.w !== null) s.u = "lb";
    else delete s.u;
  }
  const E1 = exInfo(s.ex);
  const circuit = rec.plan.blocks[s.b].type === "circuit";
  if (!s.r || s.r <= 0) {
    nudge(row, E1.unit === "sec" ? "Enter the time first" : E1.unit === "m" ? "Enter the distance first" : "Enter the reps first");
    return true;
  }
  if (!circuit && WEIGHT_LOADS.has(E1.load) && (s.w === null || isNaN(s.w))) {
    nudge(row, E1.load === "assist" ? "Enter the assist first (0 if none)" : "Enter the weight first");
    return true;
  }
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  lastToggle = Date.now();
  s.done = true;
  s.t = S.nowISO();
  if (v && v.t0 && v.t1) s.dur = Math.max(1, Math.round((v.t1 - v.t0) / 1000));
  delete s.reopened;
  delete rec.ui.restWarm;
  const b = rec.plan.blocks[s.b];
  const it = b.items[s.i];
  // A fix to an earlier set (a later set of this exercise is already done) changes only that set:
  // the later set already decided the weight for the sets after it.
  const fixEarlier = rec.sets.some((o) => o !== s && o.done && o.b === s.b && o.i === s.i && o.ex === s.ex && o.k > s.k);
  // The weight carries to the next sets of the same exercise in this slot unless he changed them
  // himself or reopened them. A set lifted in the other unit (reopened after a switch) carries the
  // nearest weight in the unit now.
  if (!circuit && hasWeight(s.ex) && !fixEarlier) {
    const su = s.u === "lb" ? "lb" : "kg";
    const carry = su === u0 || s.w === null ? s.w : L.fromU(L.snap(L.toU(s.w, u0), L.gridFor(s.ex, C.db.records, SD(), u0), "near"), u0);
    for (const o of rec.sets)
      if (o !== s && !o.done && !o.reopened && o.b === s.b && o.i === s.i && o.ex === s.ex && !o.editedW) {
        o.w = carry;
        delete o.w0;
        if (u0 === "lb" && carry !== null) o.u = "lb";
        else delete o.u;
      }
  }
  // A set far outside the range moves the rest of this exercise's sets now, not next session. What
  // was expected at this weight: the recommendation's own estimate, or this set's target.
  const toDo = fixEarlier ? [] : rec.sets.filter((o) => !o.done && !o.reopened && o.b === s.b && o.i === s.i && o.ex === s.ex);
  const sug = it.ex === s.ex ? it.suggestion || {} : {};
  const tg0 = it.ex === s.ex && it.targets ? it.targets[s.k] : null;
  const expect = Number.isFinite(sug.est) && sameW(sug.w, s.w) ? sug.est : tg0 && sameW(tg0.w, s.w) ? (Number.isFinite(tg0.est) ? tg0.est : tg0.r) : undefined;
  markSet(rec, s);
  const prev = toDo.map((o) => ({ i: rec.sets.indexOf(o), w: o.w, r: o.r, u: o.u, editedW: o.editedW, tg: it.targets && it.targets[o.k] ? { ...it.targets[o.k] } : null }));
  const adj = circuit || !toDo.length ? null : E.adjustNext(s.ex, s, { range: it.reps, rir: it.rir ?? rec.plan.rir, settings: SD(), history: C.db.records, deload: rec.deload, ramp: !!rec.ramp, hold: it.hold || rec.recovery, expect });
  if (adj) {
    for (const o of toDo) {
      o.w = adj.w;
      o.r = adj.reps;
      o.editedW = false;
      delete o.w0;
      if (u0 === "lb") o.u = "lb";
      else delete o.u;
    }
    // Kept with what it changed, so undoing this set takes it back.
    rec.ui.adj = { ...(rec.ui.adj || {}), [`${s.b}-${s.i}`]: { why: adj.why, dir: adj.dir, src: idx, prev } };
  }
  // Today's numbers for the sets still to do follow what he is really lifting.
  // After a move, the estimate behind it goes with the target: the next set is judged against it.
  if (!circuit && it.targets && it.ex === s.ex)
    for (const o of toDo) if (it.targets[o.k]) it.targets[o.k] = { w: o.w, r: o.r, ...(adj && Number.isFinite(adj.est) ? { est: adj.est } : {}) };

  // Records: worked out again for this exercise in the order the sets were done. One celebration
  // per exercise per session, for its first record: no chasing.
  const pr = circuit ? null : rebuildPR(rec, s.ex);
  const celebrate = !!(pr && pr.best && pr.best.slot === idx && !pr.had);
  const prHit = celebrate ? pr.best : null;
  const complete = blockComplete(rec, s.b);
  const exerciseDone = !rec.sets.some((x) => x.b === s.b && x.i === s.i && !x.done);
  const doneCount = rec.sets.filter((x) => x.done).length;

  // The rest runs from the end of the set (Done on the clock), not from when it was logged. A set
  // reopened to fix it gets back the rest that was running then, or none.
  const rest = restAfter(rec, idx);
  if (complete) rec.ui.block = firstOpenBlock(rec, s.b + 1);
  const allDone = rec.ui.block >= rec.plan.blocks.length;
  let until = 0;
  let total = rest;
  if (v && v.redo) {
    until = v.restUntil || 0;
    total = v.restTotal || rest;
  } else if (rest && !allDone) until = (v && v.t1 ? v.t1 : Date.now()) + rest * 1000;
  if (until && until < Date.now() + 3000) until = 0;
  rec.ui.restUntil = until;
  rec.ui.restTotal = until ? Math.max(total, Math.ceil((until - Date.now()) / 1000)) : 0;
  rec.ui.beeped = {};
  const exerciseMoment = exerciseDone && !isCorrection && !allDone;
  delete rec.ui.checkpoint;
  if (exerciseDone) rec.ui.checkpointSeen = `${s.b}-${s.i}`;
  if (rec.ui.lv) delete rec.ui.lv[idx];
  S.upsert(C.db, rec);

  let word = "";
  if (celebrate) FX.pr(el, prHit.text);
  else word = FX.setDone(el, { last: exerciseDone, n: doneCount });
  C.render();
  window.scrollTo({ top: 0 });
  if (exerciseMoment) {
    const progress = exerciseProgress(rec);
    FX.exerciseComplete(it.name, progress.done, progress.left);
  }
  if (!exerciseMoment && !until && !complete && !allDone) {
    const nx = stepOf(rec);
    const ns = nx.idx !== undefined ? rec.sets[nx.idx] : null;
    if (ns) toast(`Now ${exName(ns.ex)}`, null, null, 1600);
  } else if (word && !complete && !exerciseMoment) toast(word, null, null, 1200);
  const won = !complete || !E.canUnlock(rec, b) ? [] : b.items.map((x, i) => [x, E.nextAfter(C.db.records, rec, s.b, i, { settings: C.settings(), slots: slotsOf(rec) })]).filter(([, n]) => n && n.basis === "up");
  if (won.length) FX.unlocked(`Unlocked: ${won.map(([x, n]) => `${(x.short || x.name).toLowerCase().replace(/^db /, "DB ")} ${L.wText(x.ex, n.w, uOf(x.ex), SD())}`).join(", ")}`, celebrate ? 1300 : 250);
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
      if (applySwap(rec, bi, ii, id) === false) return;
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
  const was = it.ex;
  const state = REC.readiness(C.db.records, rec.date, C.settings(), C.db.days?.[rec.date]);
  if (REC.exerciseReadiness(id, state, { light: rec.session === "GYM_LIGHT" }).omit || state.easyOnly) { toast("That replacement conflicts with today's recovery check. Leave it out."); return false; }
  if (rec.ui.restWarm?.startsWith(`${bi}-${ii}-`)) delete rec.ui.restWarm;
  const sug = E.suggestLoad(id, C.db.records, it.reps, { todayISO: rec.date, settings: SD(), ramp: rec.plan.rampCtx || null, deload: rec.deload, hold: it.hold || rec.recovery, rir: it.rir ?? rec.plan.rir });
  Object.assign(it, { ex: id, name: E1.name, short: E1.short, unit: E1.unit, load: E1.load, perSide: E1.perSide, swapped: id !== it.base, suggestion: sug, warm: [] });
  it.targets = Array.from({ length: it.sets }, (_, k) => ({ w: sug.w, r: sug.perSet && sug.perSet[k] !== undefined ? sug.perSet[k] : sug.reps }));
  rec.sets.forEach((s, idx) => {
    if (s.b === bi && s.i === ii && !s.done && (!s.reopened || s.ex === was)) {
      if (rec.ui.lv && !s.reopened) delete rec.ui.lv[idx];
      Object.assign(s, { ex: id, w: sug.w, r: it.targets[s.k] ? it.targets[s.k].r : sug.reps, editedW: false });
      if (sug.u === "lb" && hasWeight(id)) s.u = "lb";
      else delete s.u;
    }
  });
  // The line about the old exercise's last set does not apply to the new one.
  if (rec.ui.adj) delete rec.ui.adj[`${bi}-${ii}`];
  for (const key of Object.keys(rec.ui.warmSides || {})) if (key.startsWith(`${bi}-${ii}-`)) delete rec.ui.warmSides[key];
  S.upsert(C.db, rec);
}

// kg or lb for one exercise: what is written on that rack or stack.
function unitSheet(rec, exId) {
  const cur = uOf(exId);
  const db = exInfo(exId).load === "db";
  const kit = { machine: "machine", cable: "stack", barbell: "bar", assist: "machine" }[exInfo(exId).load] || "kit";
  const what = db ? "every dumbbell exercise" : esc(exName(exId));
  const pl = plOf(exId);
  const now = pl ? "plate" : cur;
  const opt = (u, title) => `<button class="option ${now === u ? "on" : ""}" data-unit="${u}"><b>${title}</b><span>${u === now ? "In use" : `Switch ${what} to ${u}`}</span></button>`;
  const plateOpt = L.plateKit(exId)
    ? `<button class="option ${pl ? "on" : ""}" data-unit="plate"><b>Plates (pin number)</b><span>${pl ? `In use: one plate counts as ${trimNum(pl)} kg. Change it in Settings.` : `Nothing written on the plates? Log the pin number. One plate counts as ${L.PLATE_DEFAULT} kg until you know better.`}</span></button>`
    : "";
  openSheet(`<div class="guide"><div class="eyebrow">${esc(exName(exId))}</div><h2>${plateOpt ? "Kilograms, pounds or plates?" : "Kilograms or pounds?"}</h2>
    <p class="muted small" style="margin:0">${db ? "Pick what is written on the dumbbells. All dumbbell exercises change together" : `Pick what is written on this ${kit}. Only this exercise changes`}; the default for everything is in Settings.</p>
    <div class="sheet-list">${opt("kg", "Kilograms (kg)")}${opt("lb", "Pounds (lb)")}${plateOpt}</div>
    <button class="btn block" data-close>Close</button></div>`);
  $$("[data-unit]", $("#sheetBody")).forEach((b) =>
    b.addEventListener("click", () => {
      if (b.dataset.unit === "plate") setPlate(exId, pl || L.PLATE_DEFAULT, rec);
      else {
        if (pl) setPlate(exId, 0, rec);
        setUnit(exId, b.dataset.unit, rec);
      }
      closeSheet();
      FX.SFX.tap();
      C.render();
    }),
  );
  return true;
}

// Plate mode on (kg = the weight of one plate) or off (0). Changing the plate weight while it is on
// rescales every logged set of the exercise: the plate numbers he lifted are what he really knows.
export function setPlate(exId, kg, rec = active()) {
  const s0 = C.settings();
  const plates = { ...(s0.plates || {}) };
  const old = Number(plates[exId]) || 0;
  if (kg > 0) plates[exId] = kg;
  else delete plates[exId];
  if (old > 0 && kg > 0 && Math.abs(old - kg) > 1e-9) {
    const f = kg / old;
    const sc = (x) => (x.w = Math.round(x.w * f * 1000) / 1000);
    for (const r of C.db.records) {
      let hit = false;
      for (const x of [...(r.sets || []), ...(r.planned || [])])
        if (x && x.ex === exId && x.w !== null && x.w !== undefined && Number.isFinite(Number(x.w))) sc(x), (hit = true);
      if (hit) S.upsert(C.db, r);
    }
  }
  const units = { ...(s0.units || {}) };
  if (kg > 0) delete units[exId];
  C.setSettings({ plates, units });
  if (rec) snapSession(rec, exId);
}

// Switches one exercise between kg and lb. The sets still to do move to the nearest weight that
// exists in the new unit, so the numbers stay ones he can load.
export function setUnit(exId, u, rec = active()) {
  const s0 = C.settings();
  const units = { ...(s0.units || {}) };
  // Dumbbells are one rack: they change together.
  const ids = exInfo(exId).load === "db" ? Object.keys(EXERCISES).filter((id) => EXERCISES[id].load === "db") : [exId];
  for (const id of ids) {
    if (u === (s0.unit === "lb" ? "lb" : "kg")) delete units[id];
    else units[id] = u;
  }
  C.setSettings({ units });
  for (const id of ids) snapSession(rec, id);
}

// The sets still to do in a session, moved to the nearest weight on each exercise's grid in its
// current unit (after a change of unit). One exercise, or all of them. Each weight keeps the value it
// had before the first switch (w0) and every move starts from it, so kg to lb and back lands where it
// began. A weight he types or changes drops its w0 and starts again from there.
export function snapSession(rec = active(), only = null) {
  if (!rec || !rec.plan) return;
  const S1 = SD();
  const ids = new Set(rec.sets.map((s) => s.ex).filter((id) => hasWeight(id) && (!only || id === only)));
  const empty = (w) => w === null || w === undefined || w === "";
  for (const exId of ids) {
    const u = L.unitOf(exId, S1);
    const grid = L.gridFor(exId, C.db.records, S1, u);
    const move = (o) => {
      if (!o || empty(o.w)) return;
      if (o.w0 === undefined) o.w0 = o.w;
      o.w = L.fromU(L.snap(L.toU(o.w0, u), grid, "near"), u);
    };
    // A set reopened to change it keeps the weight it was lifted at.
    const todo = rec.sets.filter((s) => !s.done && !s.reopened && s.ex === exId);
    // A set he has not touched, still on its target's weight, follows the target.
    const tgOf = (s) => {
      const it = rec.plan.blocks[s.b].items[s.i];
      return it.ex === exId && it.targets ? it.targets[s.k] || null : null;
    };
    const follow = new Map(todo.map((s) => [s, !s.editedW && tgOf(s) && sameW(s.w, tgOf(s).w) ? tgOf(s) : null]));
    for (const b of rec.plan.blocks)
      for (const it of b.items)
        if (it.ex === exId) {
          (it.targets || []).forEach(move);
          (it.warm || []).forEach(move);
          if (it.suggestion) {
            it.suggestion = { ...it.suggestion, u };
            move(it.suggestion);
          }
        }
    for (const s of todo) {
      const tg = follow.get(s);
      if (tg) {
        s.w = tg.w;
        delete s.w0;
      } else move(s);
      if (u === "lb" && !empty(s.w)) s.u = "lb";
      else delete s.u;
    }
  }
  S.upsert(C.db, rec);
}

// After a new body weight: first guesses not yet lifted are worked out again.
function refreshGuesses(rec) {
  if (!rec || !rec.plan) return;
  for (const [bi, b] of rec.plan.blocks.entries())
    b.items.forEach((it, ii) => {
      if (!it.suggestion || it.suggestion.basis !== "new" || rec.sets.some((s) => s.b === bi && s.i === ii && s.done)) return;
      const sug = E.suggestLoad(it.ex, C.db.records, it.reps, { todayISO: rec.date, settings: C.settings(), rir: it.rir ?? rec.plan.rir });
      it.suggestion = sug;
      it.targets = (it.targets || []).map((tg) => ({ w: sug.w, r: tg.r }));
      for (const s of rec.sets)
        if (s.b === bi && s.i === ii && !s.done && !s.editedW) {
          s.w = sug.w;
          delete s.w0;
          if (sug.u === "lb" && hasWeight(it.ex)) s.u = "lb";
          else delete s.u;
        }
    });
  S.upsert(C.db, rec);
}

async function sessionMenu(rec) {
  const done = rec.sets.filter((s) => s.done).length + pendingSets(rec).length;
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
          FX.stopVoice();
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

// How a set went against what was asked of it: `hit` for the dots, `vs` (reps over or under) for what
// kind of day it was (rewards.js dayKind). A first guess gets no `vs`: it says nothing about the day.
function markSet(rec, s) {
  const b = rec.plan.blocks[s.b];
  const it = b.items[s.i];
  const same = it.ex === s.ex;
  const vs = b.type === "circuit" || rec.plan.test ? null : L.vsTarget(s.ex, s, same && it.targets ? it.targets[s.k] : null, SD());
  delete s.hit;
  delete s.vs;
  if (vs === null) return;
  s.hit = vs >= -0.2;
  const sug = (same && it.suggestion) || {};
  if (!sug.guess && sug.basis !== "new") s.vs = vs;
}

// Sets lifted but not saved: finished on the clock and not logged yet, or reopened and not saved
// again. Finishing the session saves them with the numbers on their log screen.
function pendingSets(rec) {
  const lv = (rec.ui && rec.ui.lv) || {};
  return rec.sets
    .map((s, i) => i)
    .filter((i) => {
      const s = rec.sets[i];
      if (s.done || !(s.reopened || (lv[i] && lv[i].t1)) || !(Number(s.r) > 0)) return false;
      const circuit = rec.plan.blocks[s.b].type === "circuit";
      return circuit || !WEIGHT_LOADS.has(exInfo(s.ex).load) || (s.w !== null && s.w !== undefined && !isNaN(s.w));
    });
}

export function finishLift(rec, { quiet = false } = {}) {
  FX.stopVoice();
  const pend = pendingSets(rec);
  for (const i of pend) {
    const s = rec.sets[i];
    const v = (rec.ui.lv || {})[i] || {};
    s.done = true;
    s.t = v.t || (v.t1 ? new Date(v.t1).toISOString() : S.nowISO());
    if (v.t0 && v.t1) s.dur = Math.max(1, Math.round((v.t1 - v.t0) / 1000));
    delete s.reopened;
    markSet(rec, s);
  }
  for (const ex of new Set(pend.map((i) => rec.sets[i]).filter((s) => rec.plan.blocks[s.b].type !== "circuit").map((s) => s.ex))) rebuildPR(rec, ex);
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
    b.items.map((it) => ({ ex: it.ex, sets: it.sets, reps: it.reps, rir: it.rir ?? rec.plan.rir, hold: it.hold || undefined, w: it.targets && it.targets[0] ? it.targets[0].w : null, optional: !!b.optional || undefined })),
  );
  rec.sets = doneSets.map((s) => ({ ex: s.ex, w: hasWeight(s.ex) && s.w !== undefined ? s.w : null, r: s.r, done: true, t: s.t, opt: rec.plan.blocks[s.b] && rec.plan.blocks[s.b].optional ? true : undefined, u: s.u === "lb" && hasWeight(s.ex) ? "lb" : undefined, dur: s.dur || undefined, rir: Number.isFinite(s.rir) ? s.rir : undefined }));
  if (doneSets.some((s) => s.hit !== undefined)) rec.onTarget = [doneSets.filter((s) => s.hit).length, doneSets.filter((s) => s.hit !== undefined).length];
  const day = rec.deload || rec.ramp ? null : R.dayKind([...new Set(doneSets.map((s) => s.ex))].map((id) => (doneSets.find((s) => s.ex === id) || {}).vs));
  if (day) rec.day = day;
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
  const u = rec.ui;
  if (!u || !rec.plan) return;
  if (u.block === -1) return tickWarm(rec);
  tickSet(rec);
  if (!u.restUntil) return;
  const left = (u.restUntil - Date.now()) / 1000;
  if (left <= -1.5) {
    // Rest is over: the next set comes up by itself.
    u.restUntil = 0;
    S.upsert(C.db, rec);
    const typing = document.activeElement && document.activeElement.tagName === "INPUT";
    if (!typing) {
      C.render();
      window.scrollTo({ top: 0 });
    }
    return;
  }
  const total = Math.max(1, u.restTotal);
  const t = $("#restT");
  const prog = $("#restProg");
  if (t) t.textContent = left > 0 ? mmss(Math.ceil(left)) : "GO";
  if (prog) prog.setAttribute("stroke-dashoffset", String(282.7 * (1 - Math.max(0, left) / total)));
  const ring = $("#restRing");
  if (ring) ring.classList.toggle("warn", left <= 10);
  const sec = Math.ceil(left);
  u.beeped = u.beeped || {};
  if (sec <= 3 && sec >= 1 && !u.beeped[sec]) {
    u.beeped[sec] = 1;
    FX.SFX.count();
    FX.buzz(30);
  }
  if (left <= 0 && !u.beeped[0]) {
    u.beeped[0] = 1;
    FX.SFX.restDone();
    FX.buzz([200, 80, 200]);
  }
}

// The set clock counts up while he lifts; a hold beeps at the low end of its range and chimes at the
// top. On the log screen, the rest that started at Done counts down.
function tickSet(rec) {
  const t = $("#setT");
  if (t) {
    const idx = +t.dataset.idx;
    const v = (rec.ui.lv || {})[idx];
    const s = rec.sets[idx];
    if (v && v.t0 && !v.t1 && s) {
      const sec = sideSeconds(v);
      t.textContent = mmss(sec);
      const it = itemFor(rec, s);
      const prog = $("#setProg");
      if (prog) prog.setAttribute("stroke-dashoffset", String(282.7 * (1 - setRingPct(s, it, sec))));
      if (exInfo(s.ex).unit === "sec" && it.reps) {
        v.beep = v.beep || {};
        if (sec >= it.reps[1]) {
          // A throttled tick can cross both bounds: only the completion cue is useful now.
          v.beep.lo = 1;
          if (!v.beep.hi) {
            v.beep.hi = 1;
            FX.SFX.restDone();
            FX.buzz([200, 80, 200]);
          }
        } else if (sec >= it.reps[0] && !v.beep.lo) {
          v.beep.lo = 1;
          FX.SFX.count();
          FX.buzz(40);
        }
      }
    }
  }
  const lr = $("#logRest");
  if (lr) lr.innerHTML = restLine((Number(lr.dataset.until) - Date.now()) / 1000);
}

// A timed warm-up move (the bike): the ring fills, three beeps, then a call to move on.
function tickWarm(rec) {
  const u = rec.ui;
  const x = u.wi !== undefined && u.wi !== null ? rec.plan.warmup[u.wi] : null;
  if (!x || !x.sec) return;
  const left = warmLeft(rec, x);
  const t = $("#bigT");
  if (t) t.textContent = left > 0 ? mmss(Math.ceil(left)) : "Done";
  const prog = $("#bigProg");
  if (prog) prog.setAttribute("stroke-dashoffset", String(282.7 * Math.max(0, Math.min(1, left / x.sec))));
  u.said = u.said || {};
  const key = "wt" + u.wi;
  const sec = Math.ceil(left);
  if (sec <= 3 && sec >= 1 && !u.said[key + sec]) {
    u.said[key + sec] = 1;
    FX.SFX.count();
  }
  if (left <= 0 && !u.said[key]) {
    u.said[key] = 1;
    FX.SFX.restDone();
    FX.buzz([200, 80, 200]);
    const nx = rec.plan.warmup[u.wi + 1];
    FX.say(nx ? `Time. Next, ${exName(nx.ex)}.` : "Time. Warm-up done.");
    const b = $("#warmNext");
    if (b) b.classList.add("ready");
    saveSoon(rec);
  }
}

function sayWarm(rec) {
  const x = rec.plan.warmup[rec.ui.wi];
  if (x) FX.say(`${exName(x.ex)}. ${x.text.replace(/\bmin\b/g, "minutes")}.`);
}

// Elapsed seconds of a timed record, minus pauses.
function elapsed(rec) {
  const u = rec.ui || {};
  const now = u.pausedAt || Date.now();
  return Math.max(0, (now - Date.parse(rec.start)) / 1000 - (u.paused || 0) + (u.skipped || 0));
}

// ---------- Easy cardio ----------

export function startCardio(mode, plan, { minutes } = {}) {
  const t = C.today();
  const fresh = E.planToday(C.db.records, t, C.settings(), C.db.days?.[t] || {});
  if (fresh.recovery?.blocked) { toast(fresh.warning || "Exercise is paused. Review your check-in."); C.render(); return; }
  if (mode === "intervals" && !fresh.intervalsOK) mode = "easy";
  const c = E.cardioFor(mode === "intervals" ? "INTERVALS" : "EASY", Math.max(1, fresh.phase), t, C.settings(), C.db.records, C.db.days?.[t]);
  if (mode === "easy" && !c.machines.length) { toast("No cardio option fits today's pain or restrictions. Rest and review your check-in.", null, null, 7000); return; }
  const rec = { id: S.newId(), kind: "cardio", status: "active", mode, date: t, start: S.nowISO(), machine: null, target: mode === "easy" && minutes ? Math.min(minutes, c.minutes) : c.minutes, ui: { picking: true, paused: 0, skipped: 0, said: {} } };
  S.upsert(C.db, rec);
  FX.unlockAudio();
  FX.keepAwake(true);
  C.render();
}

export function renderCardio(rec) {
  const intervals = rec.mode === "intervals";
  const info = E.cardioFor(intervals ? "INTERVALS" : "EASY", 3, rec.date, C.settings(), C.db.records, C.db.days?.[rec.date]);
  const hr = E.hrZones(E.settingsWithDefaults(C.settings()));
  const top = `<div class="sbar"><div class="row between">
      <button class="icon-btn" data-act="cardio-menu" aria-label="Menu">${SVG.close}</button>
      <div class="eyebrow">${intervals ? "Intervals 4×4" : "Easy cardio"}</div>
      <div class="clock" id="clock">${mmss(rec.ui.picking ? 0 : elapsed(rec))}</div></div></div>`;
  if (rec.ui.picking) {
    return `<section class="screen">${top}
      <div class="card" style="display:grid;gap:14px">
        <div class="eyebrow">${info.outside ? "No gym today" : "Pick a machine"}</div>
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
      finishCardio(rec);
      FX.say("Four by four done. Well done.");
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
      FX.stopVoice();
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
        FX.stopVoice();
        const at = stepAt(CARDIO.INTERVALS.steps, elapsed(rec));
        rec.ui.skipped += at.left;
        S.upsert(C.db, rec);
        C.render();
      });
      return true;
    case "cardio-finish":
      if (rec.ui.picking) {
        FX.stopVoice();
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
            FX.stopVoice();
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
  FX.stopVoice();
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
  rec.intensity = "moderate";
  // Skipped intervals cannot be assumed completed. Only explicitly observed hard time is credited.
  rec.vigorousMinutes = rec.mode === "intervals" && !(rec.ui?.skipped > 0) ? Math.round(CARDIO.INTERVALS.steps.reduce((sum, step, i, arr) => {
    const begin = arr.slice(0, i).reduce((n,x) => n + x.sec, 0);
    return sum + (step.zone === "hard" ? Math.max(0, Math.min(step.sec, pos - begin)) : 0);
  }, 0) / 60) : 0;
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
  const state = REC.readiness(C.db.records, C.today(), C.settings(), C.db.days?.[C.today()]);
  if (state.blocked) { toast(state.reasons[0]); return; }
  // Mobility should be comfortable too. The fixed flow cannot accommodate active pain safely.
  if (state.pain.length || state.restrictedAreas.length) { toast("Skip the fixed mobility flow while an area is painful or restricted. Use only comfortable movements allowed by your clinician.", null, null, 7000); return; }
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
    FX.stopVoice();
    if (rec.ui.pausedAt) {
      rec.ui.paused += (Date.now() - rec.ui.pausedAt) / 1000;
      rec.ui.pausedAt = null;
    } else rec.ui.pausedAt = Date.now();
    S.upsert(C.db, rec);
    C.render();
    return true;
  }
  if (act === "mob-skip") {
    FX.stopVoice();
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
        FX.stopVoice();
        S.removeRecord(C.db, rec.id);
        FX.keepAwake(false);
        C.render();
      });
    return true;
  }
  return false;
}

function finishMobility(rec) {
  FX.stopVoice();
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
