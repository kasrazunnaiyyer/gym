// Weights: kg or lb, the weights his gym really has, his best sets, what to lift next session and
// what to change on the next set today. Pure functions: no DOM, no storage. The app and the coach's
// report both use them.
//
// Every weight is stored in kg. A set entered in pounds also keeps u: "lb", so a gym with pound
// plates keeps showing round pound numbers, and the steps the app suggests exist on that rack.
// The rules and the studies behind them are in README.md, "How the weight is chosen".

import { STEPS, ex as exInfo } from "./exercises.js";
import { PROGRESSION as P, GAP_TIERS } from "./rules.js";

export const LB = 0.45359237;
// The smallest usual jump for each kind of kit, in pounds (the kg steps are STEPS in exercises.js).
const LB_STEPS = { db: 5, machine: 10, cable: 5, barbell: 5, assist: 10, bodyweight: 0, none: 0 };
const BAR = { kg: 20, lb: 45 };
const EPS = 1e-6;

// Moves done with the body's own weight that can take a plate.
export const ADDED_WEIGHT = new Set(["back_extension", "neck_curl", "neck_extension"]);
export const WEIGHT_LOADS = new Set(["db", "machine", "cable", "barbell", "assist"]);
export const hasWeight = (id) => WEIGHT_LOADS.has(exInfo(id).load) || ADDED_WEIGHT.has(id);

const isNum = (x) => x !== null && x !== undefined && x !== "" && !isNaN(Number(x));
const sameW = (a, b) => Math.abs((Number(a) || 0) - (Number(b) || 0)) < 0.01;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const range = ([lo, hi]) => (lo === hi ? `${lo}` : `${lo}–${hi}`);
// How far a rep count is from the range: 0 inside it.
const gap = (r, lo, hi) => (r < lo ? lo - r : r > hi ? r - hi : 0);

// ---------- Units ----------

// ---------- Plates ----------
// A machine or cable stack with unmarked plates: he logs the pin number ("plate 8"). Stored in kg as
// plates x the plate's weight (his estimate until the gym confirms it: 7.5 kg, his own count on
// 2026-12-12). Changing the plate weight later rescales that exercise's history (runner.setPlateKg),
// so the plate numbers he did stay the truth.
export const PLATE_DEFAULT = 7.5;
export const plateKit = (exId) => ["machine", "cable"].includes(exInfo(exId).load);
export function plateOf(exId, S = {}) {
  const p = Number((S.plates || {})[exId]);
  return plateKit(exId) && p > 0 ? p : 0;
}
export const plateN = (kg, p) => Math.round((Number(kg) || 0) / p);
// A weight as he reads it on this exercise: "plate 8" on a plate stack, else "60 kg".
export function wText(exId, kg, u, S = {}) {
  const p = plateOf(exId, S);
  if (p && isNum(kg)) return `plate ${plateN(kg, p)}`;
  return withU(kg, u);
}

// Each exercise can have its own unit (a pound stack in a kilo gym); otherwise the default.
export function unitOf(exId, S = {}) {
  if (plateOf(exId, S)) return "kg";
  const own = (S.units || {})[exId];
  if (own === "kg" || own === "lb") return own;
  return S.unit === "lb" ? "lb" : "kg";
}
export const toU = (kg, u) => (isNum(kg) ? (u === "lb" ? Number(kg) / LB : Number(kg)) : null);
export const fromU = (v, u) => (isNum(v) ? Math.round((u === "lb" ? Number(v) * LB : Number(v)) * 1000) / 1000 : null);

// A weight as he reads it: pounds to the quarter, kilos to 0.05, no trailing zeros.
export function num(kg, u) {
  const v = toU(kg, u);
  if (v === null) return "";
  const q = u === "lb" ? 4 : 20;
  const r = Math.round(v * q) / q;
  return String(r === 0 ? 0 : r);
}
export const withU = (kg, u) => (isNum(kg) ? `${num(kg, u)} ${u}` : "");
// Body weight as a scale shows it: tenths, in kg or lb.
export const bwNum = (kg, u) => (isNum(kg) ? String(Math.round(toU(kg, u) * 10) / 10) : "");

// ---------- The weights his gym has ----------
// Each exercise moves on a grid: a step and a starting point, in its own unit. Until he logs
// something, the usual step for the kit. Once a logged weight does not fit it (12.5 kg dumbbells on
// a 2 kg grid, a stack of 7 kg plates), the step that fits what he logged. Every machine and cable
// stack has its own grid; dumbbells share one rack across exercises.
//
// A typo must not teach the app a step that does not exist. A weight logged in only one set, and
// not the weight an exercise was last done at, counts only if it does not make the step finer. A
// rack with no common step (1 kg steps up to 10, then 12.5, 15...) uses the spacing of the weights
// he used most recently on that exercise.

const Q = 4; // weights are compared in quarter units
function gcd(a, b) {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
}
// The usual steps, largest first: dumbbells, and the add-on plates of any other kit.
const USUAL = { kg: { db: [2.5, 2, 1.25, 1], other: [2.5, 2, 1.25, 1, 0.5] }, lb: { db: [5, 2.5, 1], other: [5, 2.5, 1] } };
// A learned step outside these is not a real step: two weights far apart, or a typo.
const STEP_RANGE = { kg: { db: [1, 2.5], barbell: [0.5, 5], other: [0.5, 10] }, lb: { db: [1, 5], barbell: [1, 10], other: [1, 20] } };

// The step that fits a list of weights (quarter units, sorted, distinct), or 0 if none does.
function stepFrom(qs, kit, u) {
  const usual = USUAL[u][kit === "db" ? "db" : "other"].map((x) => x * Q);
  const [lo, hi] = (STEP_RANGE[u][kit] || STEP_RANGE[u].other).map((x) => x * Q);
  // One weight: the largest usual step it sits on.
  if (qs.length === 1) return usual.find((c) => qs[0] % c === 0) || 0;
  let g = 0;
  for (let k = 1; k < qs.length; k++) g = gcd(g, qs[k] - qs[k - 1]);
  // Dumbbells: two exercises sit far apart on the rack (5 kg raises, 10 kg presses), so the gap
  // between them is not a step. The largest usual step that fits both.
  if (kit === "db") g = usual.find((c) => g % c === 0) || 0;
  return g >= lo && g <= hi ? g : 0;
}

// What he logged on this kit in unit u: sessions per weight (quarter units; a typo carried to every
// set of one session is still one session), the weights of this exercise with when he last used each,
// and each session's main weight per exercise with the main weight before it that was accepted.
function logged(history, exId, shared, u) {
  const vals = new Map();
  const own = new Map();
  const mains = [];
  const recs = (history || []).filter((r) => r && r.status === "done" && r.kind === "lift").sort(byTime);
  recs.forEach((r, ri) => {
    const by = new Map();
    const seen = new Set();
    for (const s of r.sets || []) {
      if (!s || !s.done || s.warm || !isNum(s.w) || (s.u === "lb" ? "lb" : "kg") !== u) continue;
      if (s.ex !== exId && !(shared && exInfo(s.ex).load === "db")) continue;
      const v = toU(s.w, u) * Q;
      const q = Math.round(v);
      if (q <= 0 || Math.abs(v - q) >= 0.05) continue;
      if (!seen.has(q)) vals.set(q, (vals.get(q) || 0) + 1);
      seen.add(q);
      if (s.ex === exId) own.set(q, ri);
      if (!by.has(s.ex)) by.set(s.ex, []);
      by.get(s.ex).push({ w: q, r: s.r });
    }
    for (const [id, list] of by) {
      const pl = planOf(r, id);
      mains.push({ id, q: mainWeight(list, { ref: pl.w === null ? null : Math.round(toU(pl.w, u) * Q), rng: pl.rng }) });
    }
  });
  return { vals, own, mains };
}

export function defaultStep(exId, u, S = {}) {
  const load = exInfo(exId).load;
  if (ADDED_WEIGHT.has(exId)) return (exInfo(exId).plateStep || 2.5) * (u === "lb" ? 2 : 1);
  if (u === "lb") return LB_STEPS[load] || 0;
  const own = (S.steps || {})[load];
  return (own !== undefined ? own : STEPS[load]) || 0;
}

export function gridFor(exId, history, S = {}, u = unitOf(exId, S)) {
  const pl = plateOf(exId, S);
  if (pl) return { step: pl, base: 0, plate: pl };
  const step0 = defaultStep(exId, u, S);
  if (!step0) return { step: 0, base: 0 };
  const E = exInfo(exId);
  const kit = E.load === "db" ? "db" : E.load === "barbell" ? "barbell" : "other";
  const d = Math.round(step0 * Q);
  const { vals, own, mains } = logged(history, exId, kit === "db", u);
  const all = [...vals.keys()].sort((a, b) => a - b);
  // Weights he surely has: any weight seen in two sessions, and each exercise's latest main weight (a
  // new rack is learned from its first session). A main weight off the usual steps and more than 40%
  // away from the one before it (4 typed for 45 and carried to every set) is skipped: the main weight
  // before it stays the latest, and the odd one needs a second session like any other weight.
  const close = (a, b) => Math.min(a, b) >= 0.6 * Math.max(a, b);
  const lastOk = new Map();
  for (const { id, q } of mains) if (q % d === 0 || !lastOk.has(id) || close(q, lastOk.get(id))) lastOk.set(id, q);
  const okMain = new Set(lastOk.values());
  if (!all.length) return { step: step0, base: 0 };
  const sure = all.filter((q) => vals.get(q) >= 2 || okMain.has(q));
  const learn = (qs) => {
    if (!qs.length) return { g: 0 };
    if (qs.every((q) => q % d === 0)) return { g: d, base: 0, plain: true };
    // One weight off the usual steps on a machine or stack (a 31.5 kg pin): the usual step through it.
    if (qs.length === 1 && kit !== "db") return { g: d, base: qs[0] % d };
    const g = stepFrom(qs, kit, u);
    return { g, base: g ? qs[0] % g : 0 };
  };
  // From the weights he surely has, and from all of them: the coarser step wins, so one odd set
  // never makes the grid finer.
  const a = learn(sure);
  const b = learn(all);
  // ... except that one odd machine weight from a single session (48 typed for 45) does not turn a
  // plain step coarser: that needs two different off-step weights. Dumbbells keep the rule.
  const best = b.g > a.g && (kit === "db" || !a.plain || all.filter((q) => q % d !== 0).length >= 2) ? b : a;
  if (best.g) return best.plain ? { step: step0, base: 0 } : { step: best.g / Q, base: best.base / Q, learned: true };
  // No common step on the rack: the spacing of this exercise's latest weights.
  const mine = [...own.entries()].sort((x, y) => y[1] - x[1]).map(([q]) => q);
  for (const list of [mine.filter((q) => sure.includes(q)), mine])
    for (let k = list.length; k >= 1; k--) {
      const pick = list.slice(0, k).sort((x, y) => x - y);
      const s = stepFrom(pick, kit, u);
      if (s) return { step: s / Q, base: (pick[0] % s) / Q, learned: true };
    }
  return { step: step0, base: 0 };
}

export function snap(v, grid, mode = "near") {
  if (!grid || !grid.step || !isNum(v)) return v;
  const k = (v - grid.base) / grid.step;
  // A hundredth of a step of slack: a pound weight is stored in kg to 3 decimals, so 100 lb reads
  // back as 99.9995 lb and must not round down to 90.
  const n = mode === "down" ? Math.floor(k + 0.01) : mode === "up" ? Math.ceil(k - 0.01) : Math.round(k);
  return Math.round((grid.base + n * grid.step) * 10000) / 10000;
}

// The lightest weight there is: the empty bar, or the first step. No assistance at all for pull-ups,
// no plate at all for a bodyweight move.
function lightest(E, grid, u) {
  if (E.load === "assist" || E.load === "bodyweight") return 0;
  const first = grid.base > EPS ? grid.base : grid.step;
  return E.load === "barbell" ? Math.max(first, BAR[u]) : first;
}

// ---------- Effective load ----------
// Assisted pull-ups: the load is body weight minus the assistance, so less assistance is harder.

// Bodyweight moves count the share of body weight that moves (bodyShare, exercises.js): on a back
// extension only the upper body turns about the hip, and a plate held at the chest sits farther out,
// so a plate weighs more there than its kilos say.
const bodyPart = (E, S) => (E.bodyShare ?? 1) * S.bodyweight;
export function effective(E, wKg, S) {
  const w = Number(wKg) || 0;
  if (E.load === "assist") return S.bodyweight - w;
  if (E.load === "bodyweight") return bodyPart(E, S) + w;
  return w;
}
function fromEffective(E, eff, S) {
  if (E.load === "assist") return S.bodyweight - eff;
  if (E.load === "bodyweight") return eff - bodyPart(E, S);
  return eff;
}

export const e1rm = (w, r) => (r <= 1 ? w : w * (1 + r / 30)); // Epley
// What a set says he can do: Epley on the reps done plus the reps he had left (past about 30 the
// formula means little, so it stops there).
const capacityOf = (eff, reps, rir) => eff * (1 + Math.min(Math.max(0, reps + rir), 30) / 30);
// "4+" is a lower bound, not eight. Missing effort is unknown, not proof of spare capacity.
const leftOf = (s, asked) => (isNum(s.rir) ? clamp(Number(s.rir), 0, 4) : asked);
const repsAt = (cap, eff, rir) => (eff > 0 ? 30 * (cap / eff - 1) - rir : 99);
const loadFor = (cap, reps, rir) => cap / (1 + (reps + rir) / 30);

// ---------- His history on one exercise ----------

// What the app planned for an exercise in a session (saved with the record): weight and rep range.
function planOf(r, exId) {
  const p = (r.planned || []).find((x) => x && x.ex === exId);
  return { w: p && isNum(p.w) ? Number(p.w) : null, rng: p && Array.isArray(p.reps) ? p.reps : null, sets: p?.sets || null };
}

const supplemental = (r) => !!r.supplemental || r.session === "EXTRA";
// Extra work is reported after the day's session. Its entry time is not a workout start,
// and later edits must not move it ahead of work that was logged afterward.
const byTime = (a, b) => {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  const extraA = supplemental(a), extraB = supplemental(b);
  if (extraA !== extraB) return Number(extraA) - Number(extraB);
  const timeA = extraA ? a.loggedAt : a.start;
  const timeB = extraB ? b.loggedAt : b.start;
  return String(timeA || "").localeCompare(String(timeB || "")) || String(a.id || "").localeCompare(String(b.id || ""));
};

// Newest first. Gym sessions only: the room circuit's bodyweight moves are not "last time".
export function exerciseHistory(history, exId, beforeISO = "9999-12-31") {
  return (history || [])
    .filter((r) => r && r.status === "done" && r.kind === "lift" && r.date < beforeISO)
    .sort(byTime)
    .reverse()
    .map((r) => ({ date: r.date, id: r.id, supplemental: supplemental(r), test: r.session === "TEST", rirPlan: parseInt(r.rir, 10), deload: !!r.deload, recovery: !!r.recovery || !!(r.planned || []).find(p => p.ex === exId)?.hold, ramp: !!r.ramp, rampTier: (r.ramp && r.ramp.tier) || null, plan: supplemental(r) ? { w: null, rng: null, sets: null } : planOf(r, exId), sets: (r.sets || []).filter((s) => s && s.done && !s.warm && s.ex === exId) }))
    .filter((x) => x.sets.length);
}

// The weight most sets were done at. On a tie between two close weights (within 40%), the one the
// exercise ended on: after a set far off the range the app moves the rest by a step or two, and that
// weight is the one to carry on from. Far apart: after a set far off the range, the weight he went on
// with (the app's move, or his own); otherwise the one nearer the weight the app planned (a typo, 6
// for 60 or 175 for 17.5, is far from it); with no plan saved, the heavier.
export function mainWeight(sets, { ref = null, rng = null } = {}) {
  const counts = new Map();
  const lastAt = new Map();
  const offAt = new Set();
  const underAt = new Set(); // a set far under the range at this weight
  // A set far off the range: what makes the app move the next sets today (adjustNext's thresholds).
  const farOff = (r) => !!rng && (r >= rng[1] + Math.max(P.wayOver, Math.round(rng[1] * 0.2)) || r <= rng[0] - Math.max(2, Math.round(rng[0] * 0.2)));
  sets.forEach((s, i) => {
    const w = s.w ?? 0;
    counts.set(w, (counts.get(w) || 0) + 1);
    lastAt.set(w, i);
    if (farOff(s.r || 0)) offAt.add(w);
    if (rng && (s.r || 0) <= rng[0] - Math.max(2, Math.round(rng[0] * 0.2))) underAt.add(w);
  });
  const close = (a, b) => Math.min(a, b) >= 0.6 * Math.max(a, b);
  const ratio = (a, b) => (Math.max(a, b) > 0 ? Math.min(a, b) / Math.max(a, b) : 1);
  const farWins = (w, b) => {
    const [early, late] = lastAt.get(w) < lastAt.get(b) ? [w, b] : [b, w];
    if (offAt.has(early) && !offAt.has(late)) return w === late;
    // He went up himself (a first guess is light on purpose): the weight he went on with, unless the
    // jump is typo-sized (5x or more) or that set fell far under the range.
    if (late > early && late < 5 * early && !underAt.has(late)) return w === late;
    if (isNum(ref) && Math.abs(ratio(w, ref) - ratio(b, ref)) > 1e-9) return ratio(w, ref) > ratio(b, ref);
    return w > b;
  };
  let best = null;
  let n = 0;
  for (const [w, c] of counts) {
    if (c > n) (best = w), (n = c);
    else if (c === n && (close(w, best) ? lastAt.get(w) > lastAt.get(best) : farWins(w, best))) best = w;
  }
  return best;
}

// ---------- His best set ----------
// The heaviest weight (least assistance) for at least 5 reps, and the most reps at that weight. For
// moves without weight: the most reps, seconds or metres. extra: today's finished sets, not yet saved.

export function bestOf(exId, history, S, { extra = [], before = "9999-12-31" } = {}) {
  const E = exInfo(exId);
  const weighted = WEIGHT_LOADS.has(E.load) && (E.unit || "reps") === "reps";
  const sets = [];
  for (const h of exerciseHistory(history, exId, before).reverse()) for (const s of h.sets) sets.push({ ...s, date: h.date });
  for (const s of extra) if (s && s.done && !s.warm && s.ex === exId) sets.push({ ...s, date: null });
  const pool = sets.filter((s) => s.r > 0);
  const real = pool.filter((s) => !weighted || s.r >= P.bestMinReps);
  let best = null;
  for (const s of real.length ? real : pool) {
    const load = hasWeight(exId) ? effective(E, s.w, S) : 0;
    if (!best || load > best.load + EPS || (Math.abs(load - best.load) <= EPS && s.r > best.r)) best = { w: s.w ?? null, r: s.r, date: s.date, load, u: s.u === "lb" ? "lb" : "kg" };
  }
  return best;
}

// ---------- Records, set by set ----------
// The first time on an exercise is its baseline, not a record. Types, highest first: a heavier
// weight for at least the bottom of the range; an estimated max at least 2% above the best (a true
// max varies about 2% day to day); more reps at the same weight or more.

const PR_RANK = { reps: 1, e1rm: 2, weight: 3 };
export const prRank = (t) => PR_RANK[t] || 0;

function weightText(E, exId, w, u) {
  if (!hasWeight(exId) || !isNum(w)) return "";
  if (E.load === "assist") return `${withU(w, u)} assist`;
  if (E.load === "bodyweight") return Number(w) > 0 ? `+${withU(w, u)}` : "";
  return withU(w, u);
}

export function checkPR(exId, set, history, sessionSets, ctx) {
  const E = exInfo(exId);
  if (E.load === "none" || !set || set.warm || !(set.r > 0)) return null;
  const S = ctx.settings;
  const u = unitOf(exId, S);
  const prior = exerciseHistory(history, exId, ctx.todayISO);
  if (!prior.length) return null;
  const before = prior.flatMap((p) => p.sets).concat((sessionSets || []).filter((s) => s.ex === exId && s.done && !s.warm && s !== set));
  if (!before.length) return null;
  const lo = (ctx.range && ctx.range[0]) || 1;
  const unit = E.unit || "reps";
  const wt = weightText(E, exId, set.w, u);
  const effW = effective(E, set.w, S);
  const moreReps = () => Math.max(0, ...before.filter((s) => effective(E, s.w, S) >= effW - EPS).map((s) => s.r || 0));
  if (unit !== "reps" || !WEIGHT_LOADS.has(E.load)) {
    const best = moreReps();
    if (set.r > best) return { type: "reps", text: `${set.r}${unit === "sec" ? " s" : unit === "m" ? " m" : " reps"}${wt ? ` at ${wt}` : ""}`, value: set.r, prev: best };
    return null;
  }
  const qualifying = before.filter((s) => s.r >= lo);
  const bestW = Math.max(-Infinity, ...qualifying.map((s) => effective(E, s.w, S)));
  if (set.r >= lo && qualifying.length && effW > bestW + EPS) return { type: "weight", text: `${wt} × ${set.r}`, value: effW, prev: bestW };
  if (set.r <= P.e1rmMaxReps) {
    const e = e1rm(effW, set.r);
    const bestE = Math.max(0, ...before.filter((s) => s.r <= P.e1rmMaxReps).map((s) => e1rm(effective(E, s.w, S), s.r)));
    if (bestE > 0 && e > bestE * (1 + P.prMargin)) {
      const text = E.load === "assist" ? `${wt} × ${set.r}` : `est. max ${Math.round(toU(e, u) * 2) / 2} ${u}`;
      return { type: "e1rm", text, value: e, prev: bestE };
    }
  }
  const repsBest = moreReps();
  if (repsBest > 0 && set.r > repsBest) return { type: "reps", text: `${set.r} reps at ${wt}`, value: set.r, prev: repsBest };
  return null;
}

// ---------- A first guess ----------
// For an exercise never done: a light weight from body weight, about what a beginner lifts for 15
// reps or more. Machines differ, so the screen calls it a guess, and the first set corrects it
// (adjustNext). Dumbbells: the weight of one. Pull-ups: the assistance.

const START = {
  db_shoulder_press: 0.1, machine_shoulder_press: 0.25, cable_lateral: 0.03, db_lateral: 0.05, incline_db_press: 0.12, flat_db_press: 0.14,
  incline_db_curl: 0.07, db_curl: 0.08, hammer_curl: 0.09, overhead_rope_ext: 0.15, rope_pushdown: 0.2, face_pull: 0.15, rear_delt_raise: 0.04,
  one_arm_db_row: 0.16, single_arm_cable_row: 0.18, cable_fly: 0.08, pull_up: 0.45, lat_pulldown: 0.4, neutral_pulldown: 0.4, seated_cable_row: 0.4,
  chest_supported_row: 0.12, chest_press: 0.35, pec_deck: 0.25, reverse_pec_deck: 0.2, preacher_curl: 0.15, cable_crunch: 0.25, farmers_carry: 0.2,
  hack_squat: 0.3, leg_press: 0.6, goblet_squat: 0.16, sumo_goblet_squat: 0.18, bulgarian_split_squat: 0.06, rdl: 0.45, hip_thrust: 0.6,
  leg_extension: 0.3, seated_leg_curl: 0.25, lying_leg_curl: 0.22, adductor_machine: 0.35, standing_calf: 0.5, seated_calf: 0.3,
};

export function startGuess(exId, S, grid, u, like = 1) {
  const E = exInfo(exId);
  const f = START[exId];
  if (f === undefined || !grid || !grid.step || !(S.bodyweight > 0)) return null;
  // Assisted moves scale the weight lifted, not the help: body weight minus the assistance.
  const kg = E.load === "assist" ? Math.max(0, S.bodyweight - S.bodyweight * (1 - f) * Math.min(like, P.likeAssist)) : S.bodyweight * f * like;
  const v = toU(kg, u);
  const w = E.load === "assist" ? snap(v, grid, "up") : Math.max(lightest(E, grid, u), snap(v, grid, "down"));
  return fromU(w, u);
}

// How much stronger (or not) he is than the body-weight guess, from what he has already lifted in the
// same kind of move: chest press and shoulder press speak for the incline press, pulldown and row for
// the curls. Each lift gives the weight he could do for 15 reps with 2 left, over its own body-weight
// guess; the lifts are averaged (geometric mean) and held between 0.8 and 1.5, so one odd number or a
// plate that weighs less than he thinks cannot carry far. Returns { f, from: [ids] } or null.
const PATTERN = { front_delts: "push", side_delts: "push", chest: "push", triceps: "push", back: "pull", rear_delts: "pull", biceps: "pull", quads: "legs", hams: "legs", calves: "legs" };
export function likeFactor(exId, history, S, beforeISO) {
  const want = PATTERN[exInfo(exId).group];
  if (!want || !(S.bodyweight > 0)) return null;
  const rows = [];
  for (const id of Object.keys(START)) {
    const E = exInfo(id);
    if (id === exId || PATTERN[E.group] !== want || !WEIGHT_LOADS.has(E.load) || (E.unit || "reps") !== "reps") continue;
    const last = exerciseHistory(history, id, beforeISO).find((p) => !p.deload);
    if (!last) continue;
    // An unplanned set with unknown effort records work done, not spare capacity on a new move.
    const evidence = last.sets.filter((s) => s.r > 0 && (!last.supplemental || isNum(s.rir)));
    const cap = Math.max(...evidence.map((s) => capacityOf(effective(E, s.w, S), s.r, isNum(s.rir) ? leftOf(s, 0) : last.test ? 0 : Number.isFinite(last.rirPlan) ? last.rirPlan : 2)));
    const base = E.load === "assist" ? S.bodyweight * (1 - START[id]) : S.bodyweight * START[id];
    if (cap > 0 && base > 0) rows.push({ id, r: loadFor(cap, 15, 2) / base, same: E.group === exInfo(exId).group, at: last.date });
  }
  if (!rows.length) return null;
  const f = Math.exp(rows.reduce((a, x) => a + Math.log(x.r), 0) / rows.length);
  // Named on screen: the closest ones first (same muscle), then the most recent.
  const from = rows.sort((a, b) => b.same - a.same || (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, 2).map((x) => x.id);
  return { f: clamp(f, P.likeMin, P.likeMax), from };
}

// ---------- What to lift next session ----------
//
// Double progression, with smarter steps:
//   - Same weight until every set reaches the top of the range, then one step up. Adding reps and
//     adding weight build muscle about equally (Plotkin 2022).
//   - Well past the top (3+ reps), a bigger step sized from what the set showed (Epley with the reps
//     he had left), at most +10% during initial calibration too.
//   - A next step that is a big jump for a light weight (over 15%: 6 to 8 kg dumbbells): first 2
//     reps past the top. The new weight often lands a little under the range at first.
//   - The first set at the top two sessions running, the others within 2 reps of it: one step up.
//     With three sets the last ones fall a rep or two from fatigue, so waiting for every set to
//     reach the top can hold a lifter in place for weeks (his request of 2026-12-09: when it has
//     been consistently the same, it should go up).
//   - Below the range: same weight, one more rep. A step up that lands below the range is normal at
//     first. Two sessions below it without improving: about 10% lighter, but only if the lighter
//     weight lands closer to the range. On light dumbbells one step can be 25-33%: 9 reps at 8 kg
//     beats 24 at 6 kg, and dropping back only starts a loop. In the range, the weight never drops:
//     the planned deload weeks take care of fatigue.
//   - After a break (rules.js): during the ramp, a share of the weights from before it; an exercise
//     not done since a break (the later weeks of a restart) gets that break's first share once; the
//     first session after a finished ramp of two to eight weeks goes back to the weights from before.
//   - Deload weeks and his first days back keep their own rules (rules.js).
//   - Assisted pull-ups run the other way: progress is less assistance.

const canHarderW = (assist, v0) => !assist || v0 > EPS;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayTxt = (iso) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]}`;
const amt = (n, uw) => (uw === "m" ? `${n} m` : uw === "sec" ? `${n} s` : `${n} ${n === 1 ? "rep" : "reps"}`);
const oneMore = (uw) => (uw === "reps" ? "one more rep" : "a little more");

const WHY = {
  test: (n) => `Check-in set: aim for about ${n} clean reps, stopping with 2 left. Stop sooner if form changes or anything hurts.`,
  fromTest: (iso, set, mid, rir) => `From your check-in on ${dayTxt(iso)} (${set}): an estimate for about ${mid} reps with ${rir} left.`,
  guess: "First time. A light guess from your body weight: lift what feels right and log it.",
  like: (ids) => `First time. Worked out from your ${ids.map((id) => (exInfo(id).short || exInfo(id).name).toLowerCase().replace(/^db /, "dumbbell ")).join(" and ")}, on the light side: lift what feels right and log it.`,
  first: "First time: find a number of reps that feels right.",
  bare: (n, uw) => `Still without a plate. Even the smallest one is a big jump here, so first get ${n} ${uw} on every set.`,
  holdFirst: "Once more without a plate. If it felt easy and nothing is sore, a small plate can follow.",
  deload: (uw) => `Deload week: same weight, ${uw === "m" ? "a shorter distance" : uw === "sec" ? "shorter holds" : "fewer reps"}, easy sets.`,
  hold: "A few days off: same as last time.",
  ramp: () => "Back after a break: lighter for a few sessions, building back up.",
  back: "The ramp after the break is done: back to your weights from before it.",
  top: "Top of the range: keep every rep clean.",
  unassisted: "No assistance and every set at the top: keep every rep clean.",
  repeat: (uw) => `Same weight as last time: ${oneMore(uw)} on each set.`,
  afterJump: (lo, uw) => `New weight since last time. Under ${amt(lo, uw)} is normal at first: ${oneMore(uw)} each time.`,
  more: (need, uw) => `Same weight. The next step up is a big jump, so first get ${amt(need, uw)} on every set.`,
  up: (hi, uw) => `Every set reached ${amt(hi, uw)} last time: one step up.`,
  upFirst: (hi, uw, assist) => `First set at ${amt(hi, uw)} two sessions running: ${assist ? "less assistance" : "one step up"}.`,
  upBig: (need, uw) => `Every set reached ${amt(need, uw)}: up to the next weight.`,
  lessAssist: (hi) => `Every set reached ${hi} reps last time: less assistance.`,
  light: (r, uw) => `${amt(r, uw)} last time was light: a bigger step up.`,
  down: (lo, uw) => `Two sessions under ${amt(lo, uw)}: about 10% lighter, then build back up.`,
};

const dayNum = (iso) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5);
const loadTiers = GAP_TIERS.filter((t) => t.load[0] < 1);

// The hardest break in lifting with lighter loads after it (two weeks or more, rules.js) that
// began on or after `sinceISO` and ended before today: its tier, or null.
function breakSince(history, sinceISO, todayISO) {
  const days = [...new Set((history || []).filter((r) => r && r.status === "done" && r.kind === "lift" && !supplemental(r) && r.date < todayISO).map((r) => r.date))].sort();
  let best = null;
  for (let i = 1; i < days.length; i++) {
    if (days[i] <= sinceISO) continue;
    const g = dayNum(days[i]) - dayNum(days[i - 1]);
    const tier = loadTiers.find((t) => g >= t.from && g <= t.to);
    if (tier && (!best || GAP_TIERS.indexOf(tier) > GAP_TIERS.indexOf(best))) best = tier;
  }
  return best;
}

export function recommend(exId, history, rng, ctx) {
  const E = exInfo(exId);
  const S = ctx.settings;
  const u = unitOf(exId, S);
  const uw = E.unit || "reps";
  const [lo, hi] = rng;
  const rir = Number.isFinite(ctx.rir) ? ctx.rir : 2;
  const mid = Math.round((lo + hi) / 2);
  // Weighted: a load to choose. Back extensions too: holding a plate is how they progress.
  const weighted = WEIGHT_LOADS.has(E.load) || ADDED_WEIGHT.has(exId);
  const grid = gridFor(exId, history, S, u);
  const step = grid.step;
  const assist = E.load === "assist";
  const out = (o) => ({ u, ...o });
  const past = exerciseHistory(history, exId, ctx.todayISO);
  if (!past.length) {
    const like = weighted ? likeFactor(exId, history, S, ctx.todayISO) : null;
    const guess = weighted ? startGuess(exId, S, grid, u, like ? like.f : 1) : null;
    const reduced = guess !== null ? fromEffective(E, effective(E, guess, S) * 0.7, S) : null;
    const g = ctx.hold && reduced !== null ? fromU(Math.max(assist ? 0 : lightest(E, grid, u), snap(toU(reduced, u), grid, assist ? "up" : "down")), u) : guess;
    return out({ w: g, reps: g !== null ? hi : lo, basis: "new", guess: g !== null, like: g !== null && like ? like.from : undefined, why: g === null ? E.firstWhy || WHY.first : like ? WHY.like(like.from) : WHY.guess });
  }
  // A deload session repeats the weights with reps left in reserve on purpose: progression reads past it.
  const normal = past.filter((p) => !p.deload && !p.recovery);
  const last = normal[0] || past[0];
  const mw = (p) => mainWeight(p.sets, { ref: p.plan.w, rng: p.plan.rng || rng });
  const W = mw(last);
  const lastReps = last.sets.map((s) => s.r || 0);
  const lightV = weighted && step ? lightest(E, grid, u) : 0;
  // Last time's weight on the weights he has now: the same number, unless he changed kg and lb since.
  const v0 = step && isNum(W) ? snap(toU(W, u), grid, "near") : null;
  const Wn = v0 === null || Math.abs(toU(W, u) - v0) < 0.01 ? W : fromU(v0, u);
  const onGrid = (wKg, toward) => {
    // A kg target on his grid, rounded toward the easier side, never under the lightest weight.
    let v = snap(toU(wKg, u), grid, assist ? (toward === "near" ? "near" : "up") : toward === "near" ? "near" : "down");
    return assist ? Math.max(0, v) : Math.max(lightV, v);
  };
  const at = (p) => p.sets.filter((s) => sameW(s.w, W));
  const atW = at(last);
  const repsW = atW.map((s) => s.r || 0);

  if (ctx.hold && weighted && step) {
    const v = onGrid(fromEffective(E, effective(E, W, S) * 0.9, S));
    return out({ w: fromU(v, u), reps: lo, basis: "recovery", why: "Lighter work today. Keep the requested reps in reserve; no weight increase to earn." });
  }

  // ---- After a break: a share of the weights from before it, on the effective load ----
  // During the ramp, the share for this session of it. An exercise not done since an earlier break
  // (the later weeks of a restart, one skipped during the ramp): that break's first share, once.
  // An exercise first done during the ramp has no reference and progresses normally.
  const ramp = ctx.ramp && ctx.ramp.active ? ctx.ramp : null;
  const ref = ramp ? past.find((p) => p.date <= ramp.lastBefore) : null;
  const ev = breakSince(history, past[0].date, ctx.todayISO);
  let factor = ref ? ramp.tier.load[Math.min(ramp.step, ramp.tier.load.length - 1)] : 1;
  if (ev) factor = Math.min(factor, ev.load[0]);
  if (factor < 1 && weighted && step) {
    const refW = ref ? mw(ref) : W;
    // The restart share (about two thirds) goes to the nearest weight: rounding it down on light
    // dumbbells or coarse stacks lands near half. The milder shares round toward easier.
    const restart = (ref && ramp.tier.restart) || (ev && ev.restart && factor === ev.load[0]);
    const v = onGrid(fromEffective(E, effective(E, refW, S) * factor, S), restart ? "near" : undefined);
    return out({ w: fromU(v, u), reps: lo, basis: "ramp", factor, why: WHY.ramp(factor) });
  }
  if (ctx.deload) return out({ w: Wn, reps: lo, basis: "deload", why: WHY.deload(uw) });
  if (ref && ramp.tier.id === "short") {
    // Same as last time, set by set.
    const per = repsW.map((r) => clamp(r, lo, hi));
    return out({ w: Wn, reps: per[0] ?? lo, perSet: per, basis: "hold", why: WHY.hold });
  }
  // The first session after a finished ramp of two to eight weeks off: back to the weights and reps
  // from before the break. Strength comes back quickly; the ramp's easy sets are not the measure.
  // A short-break hold after the ramp repeats the ramp's weights: look through it.
  const lastR = normal.find((p) => p.rampTier !== "short") || last;
  if (!ramp && (lastR.rampTier === "break" || lastR.rampTier === "layoff") && weighted && step) {
    const pre = normal.find((p) => !p.ramp && p.date < lastR.date);
    const Wp = pre ? mw(pre) : null;
    if (pre && effective(E, Wp, S) > effective(E, W, S) + EPS) {
      const per = pre.sets.filter((s) => sameW(s.w, Wp)).map((s) => clamp(s.r || lo, lo, hi));
      return out({ w: fromU(snap(toU(Wp, u), grid, "near"), u), reps: per[0], perSet: per, basis: "back", from: W, why: WHY.back });
    }
  }
  if (!weighted || !step) {
    const known = last.sets.every(s => isNum(s.rir));
    const hard = last.sets.some(s => isNum(s.rir) && Number(s.rir) < rir);
    if (ctx.hold || last.supplemental || !known || hard) return out({ w: Wn, reps: Math.max(lo, Math.min(hi, (lastReps[0] || lo) - (hard ? 2 : 0))), basis: "repeat", why: "Keep the movement controlled and leave the requested reps in reserve. Complete the prescribed sets and record effort before progressing." });
    const allTop = lastReps.every((r) => r >= hi);
    return out({ w: Wn, reps: allTop ? hi : Math.min(hi, (lastReps[0] || lo) + 1), perSet: lastReps.map((r) => Math.min(hi, r + 1)), basis: allTop ? "top" : "repeat", why: allTop ? WHY.top : WHY.repeat(uw) });
  }

  // Neck moves: the first sessions stay without a plate, however easy they felt.
  if (E.holdFirst && past.length < E.holdFirst) return out({ w: Wn, reps: hi, basis: "hold", why: WHY.holdFirst });

  const minR = Math.min(...repsW);
  const effW = effective(E, W, S);
  const harder = (k) => (assist ? Math.max(0, v0 - k * step) : v0 + k * step);
  const easier = (k) => (assist ? v0 + k * step : Math.max(lightV, v0 - k * step));
  const effV = (v) => effective(E, fromU(v, u), S);
  // His own count of reps left after each set when he gave one; else what that session asked for.
  const left = (s, p) => leftOf(s, p.supplemental ? 0 : Number.isFinite(p.rirPlan) ? p.rirPlan : rir);
  const cap = Math.max(...atW.map((s) => capacityOf(effW, s.r || 0, left(s, last))));

  // ---- Test day (Option A, his pick of 2026-12-13) ----
  // The controlled check-in: an estimated weight for about 10 reps with two left
  // (Epley on the reps done plus the reps he had left). Not above +10% of the last effective load.
  if (ctx.test && canHarderW(assist, v0)) {
    // Round toward easier; this estimate is not permission to attempt failure.
    const target = Math.min(loadFor(cap, P.testReps, 2), effW * (!last.supplemental && atW.every(s => isNum(s.rir) && Number(s.rir) >= 2) ? 1.1 : 1));
    const v = onGrid(fromEffective(E, target, S));
    const est = Math.round(repsAt(cap, effective(E, fromU(v, u), S), 2) * 10) / 10;
    return out({ w: fromU(v, u), reps: clamp(Math.round(est), lo, hi), est, basis: "test", why: WHY.test(P.testReps) });
  }
  // The first session after a test: the weight for the middle of the range with today's reps left,
  // from its recorded reps and effort, with a conservative increase cap.
  if (last.test && !ctx.test && last.sets.every(s => isNum(s.rir))) {
    const capT = Math.max(...last.sets.map((s) => capacityOf(effective(E, s.w, S), s.r || 0, isNum(s.rir) ? Number(s.rir) : 0)));
    const safeCap = last.sets.every(s => Number(s.rir) >= rir) ? effW * 1.1 : effW;
    const v = onGrid(fromEffective(E, Math.min(loadFor(capT, mid, rir), safeCap), S));
    const est = repsAt(capT, effective(E, fromU(v, u), S), rir);
    const best = last.sets.reduce((a, s) => (!a || capacityOf(effective(E, s.w, S), s.r || 0, 0) > capacityOf(effective(E, a.w, S), a.r || 0, 0) ? s : a), null);
    const setTxt = `${wText(exId, best.w, best.u === "lb" ? "lb" : "kg", S)} × ${best.r}`;
    return out({ w: fromU(v, u), reps: clamp(Math.round(est), lo, hi), est: Math.round(est * 10) / 10, basis: "fromTest", from: W, why: WHY.fromTest(last.date, setTxt, mid, rir) });
  }
  const steady = past.filter((p) => !p.deload && !p.ramp && !p.recovery && !p.supplemental);
  const canHarder = !assist || v0 > EPS;
  const jump = canHarder && effW > 0 ? Math.abs(effV(harder(1)) - effW) / effW : 0;
  const big = jump > P.bigJump;
  const bridge = Math.ceil((lo + rir + 30) * effV(harder(1)) / effW - 30 - rir);
  const need = uw === "reps" ? Math.min(30, Math.max(hi + (big ? P.bigJumpExtra : 0), bridge)) : hi;
  // The reps expected at a weight, from what the last sets showed. The target shown is at least the
  // bottom of the range (a lower number anchors him low); the estimate itself goes with it (est), so
  // the next-set check does not call a planned step too heavy when it lands where it was expected.
  const estAt = (v) => Math.round(repsAt(cap, effV(v), rir) * 10) / 10;
  const predicted = (v) => clamp(Math.round(estAt(v)), lo, hi);
  const expectedSets = Math.max(2, last.plan.sets || 0);
  const complete = !last.supplemental && atW.length >= expectedSets;
  const effortKnown = atW.every(s => isNum(s.rir));
  const effortOK = effortKnown && atW.every(s => Number(s.rir) >= rir);
  const tooHard = atW.some(s => isNum(s.rir) && Number(s.rir) < rir);
  if (tooHard) {
    // Actual effort wins over a rep target. Never raise a load after grinding to reach the top.
    const conservative = Math.min(...atW.filter(s => isNum(s.rir)).map(s => capacityOf(effW, s.r, Number(s.rir))));
    const v = onGrid(fromEffective(E, loadFor(conservative, lo, rir), S));
    const next = effV(v) < effW ? v : v0;
    return out({ w: fromU(next, u), reps: lo, basis: "effort", from: W, why: `Last time was closer to failure than planned. Leave ${rir} clean reps this time; add weight only after comfortable, complete sets.` });
  }
  const canProgress = complete && effortOK && !ctx.hold && !last.recovery;

  // Every set at the top (2 past it before a big jump): up.
  if (minR >= hi && !canHarder) return out({ w: Wn, reps: hi, basis: "top", why: WHY.unassisted });
  if (minR >= need && canProgress) {
    let k = 1;
    // Far past the top, or at the top with many more reps left than the session asked for (his own
    // count after each set): a bigger step, sized from what the sets showed.
    const plan = Number.isFinite(last.rirPlan) ? last.rirPlan : rir;
    const spare = atW.every((s) => isNum(s.rir)) ? Math.min(...atW.map((s) => leftOf(s, plan) - plan)) : 0;
    const way = minR - hi + Math.max(0, spare) >= P.wayOver && !big;
    if (way) {
      const capF = steady.length <= 2 ? P.calibrationCap : P.bigStepCap;
      const target = Math.min(loadFor(cap, mid, rir), effW * capF);
      while (k < 40 && (!assist || v0 - (k + 1) * step >= -EPS) && effV(harder(k + 1)) <= target + 0.01) k++;
    }
    const v = harder(k);
    if (uw === "reps" && estAt(v) < lo) return out({ w: Wn, reps: need, basis: "more", why: "The next equipment step is too large at the intended effort. Use a smaller increment or swap to equipment with finer steps; keep this load until then." });
    const w2 = fromU(v, u);
    const why = way && k > 1 ? WHY.light(minR, uw) : assist ? WHY.lessAssist(hi) : big ? WHY.upBig(need, uw) : WHY.up(hi, uw);
    return out({ w: w2, reps: predicted(v), est: estAt(v), basis: "up", from: W, why });
  }

  const [n0, n1] = steady;
  const onW = (p) => p && sameW(mw(p), W);
  const common = (...ps) => Math.min(...ps.map((p) => at(p).length));
  const total = (p, n) => at(p).slice(0, n).reduce((a, s) => a + (s.r || 0), 0);
  const firstR = (p) => (at(p)[0] ? at(p)[0].r || 0 : 0);

  // The first set at the top two sessions running, the rest within 2 reps and not slipping: one step.
  if (canProgress && !big && canHarder && hi - lo >= 2 && n0 === last && onW(n1) && at(n1).length >= expectedSets && at(n1).every(s => isNum(s.rir) && Number(s.rir) >= rir) && firstR(n0) >= hi && firstR(n1) >= hi && minR >= Math.max(lo, hi - 2) && estAt(harder(1)) >= lo) {
    const n = common(n0, n1);
    if (total(n0, n) >= total(n1, n)) {
      const v = harder(1);
      return out({ w: fromU(v, u), reps: predicted(v), est: estAt(v), basis: "up", from: W, why: WHY.upFirst(hi, uw, assist) });
    }
  }

  // Lighter: about 10%, on the effective load, at least one step.
  const lighter = () => {
    let v = onGrid(fromEffective(E, effW * P.dropFactor, S));
    v = assist ? Math.max(v, easier(1)) : Math.min(v, easier(1));
    return v;
  };
  const missed = (p) => at(p).filter(s => s.r < lo).length >= Math.ceil(at(p).length / 2);
  if (n0 === last && onW(n1) && missed(n0) && missed(n1)) {
    const n = common(n0, n1);
    if (total(n0, n) <= total(n1, n)) {
      const v = lighter();
      const closer = gap(repsAt(cap, effV(v), rir), lo, hi) < gap(Math.max(...repsW), lo, hi);
      if (Math.abs(v - v0) > EPS && closer) return out({ w: fromU(v, u), reps: predicted(v), est: estAt(v), basis: "down", from: W, why: WHY.down(lo, uw) });
    }
  }

  // Same weight, one more rep on each set.
  const prev = normal[1];
  const afterJump = prev && effective(E, mw(prev), S) < effW - EPS;
  // A later set never asks for less than a normal drop from the first (2 reps a set), up to the
  // bottom of the range: 12 then 7 after a 30-second rest is a short rest, not a 7-rep weight.
  const floorAt = (i) => Math.min(lo, (repsW[0] || 0) - 2 * i);
  const per = repsW.map((r, i) => Math.max(1, Math.min(need, Math.max(r + (effortOK && !last.supplemental ? 1 : 0), i ? floorAt(i) : 0))));
  const more = minR >= hi;
  return out({ w: Wn, reps: per[0], perSet: per, basis: more ? "more" : "repeat", why: !complete ? "Repeat this weight across the prescribed sets before progressing." : !effortKnown ? "Repeat this weight and log reps left. Effort is needed before a weight increase." : ADDED_WEIGHT.has(exId) && !W ? WHY.bare(need, uw) : more ? WHY.more(need, uw) : afterJump && minR < lo ? WHY.afterJump(lo, uw) : WHY.repeat(uw) });
}

// How far a set came out over (+) or under (-) what was asked, in reps at the weight he used: 80 kg
// for 8 when 75 kg for 10 was asked is about even (Epley). Without a weight, or in seconds and metres,
// the plain difference. Null when nothing was asked.
export function vsTarget(exId, s, tg, S) {
  if (!s || !tg || !(s.r > 0) || !(tg.r > 0)) return null;
  const E = exInfo(exId);
  if ((E.unit || "reps") !== "reps" || !WEIGHT_LOADS.has(E.load) || !isNum(s.w) || !isNum(tg.w)) return s.r - tg.r;
  const eff = effective(E, s.w, S);
  if (!(eff > 0)) return s.r - tg.r;
  return Math.round((s.r - repsAt(capacityOf(effective(E, tg.w, S), tg.r, 0), eff, 0)) * 10) / 10;
}

// ---------- The next set, today ----------
// A working set far outside the range moves the rest of that exercise's sets now, not next session
// (rep-based autoregulation, which ranked first for strength in Huang 2025). Up: 3+ reps past the
// top (a fifth of the top on long ranges), counting the reps he said he had left beyond the ones
// asked for, not in a deload or a ramp, and only to a weight that still lands in the range. Down: 2+ reps under the bottom, and 3+ under what was expected for that set at
// that weight (ctx.expect: the recommendation's own estimate, or the target): a step up can land
// under the range on purpose, and it gets its sessions before it is judged. The new weight is sized for the middle of the range from what the set showed,
// rounded toward easier, at least one step, at most +10% at once, and only if it lands closer to the
// range than the set did (one step on light dumbbells can overshoot the other way).

export function adjustNext(exId, set, ctx) {
  const E = exInfo(exId);
  if (!WEIGHT_LOADS.has(E.load) || (E.unit || "reps") !== "reps" || !set || !isNum(set.w) || !(set.r > 0)) return null;
  const S = ctx.settings;
  const u = unitOf(exId, S);
  const grid = gridFor(exId, ctx.history || [], S, u);
  if (!grid.step) return null;
  const [lo, hi] = ctx.range;
  const rir = Number.isFinite(ctx.rir) ? ctx.rir : 2;
  const assist = E.load === "assist";
  const planned = Number.isFinite(ctx.expect) ? ctx.expect : Infinity;
  // What the set was worth at the effort asked for: 12 reps with 4 or more left, when 3 were asked,
  // is conservatively a 13-rep set. Only his own answer moves it; without one the reps stand as they are.
  const left = leftOf(set, rir);
  if (isNum(set.rir) && Number(set.rir) < rir) {
    const eff = effective(E, set.w, S);
    const cap = capacityOf(eff, set.r, Number(set.rir));
    const target = loadFor(cap, lo, rir);
    const v0 = toU(set.w, u);
    const lightV = lightest(E, grid, u);
    const v = assist ? Math.max(v0, snap(toU(fromEffective(E, target, S), u), grid, "up")) : Math.max(lightV, Math.min(v0, snap(toU(fromEffective(E, target, S), u), grid, "down")));
    return { w: fromU(v,u), reps: Math.max(1, Math.min(lo, Math.floor(repsAt(cap,effective(E,fromU(v,u),S),rir)))), dir: "down", why: `That set was harder than intended. Rest fully, leave ${rir} reps, and stop if form changes or anything hurts.` };
  }
  const worth = set.r + Math.max(0, left - rir);
  let dir = null;
  if (set.r >= lo && isNum(set.rir) && left >= rir && worth >= hi + Math.max(P.wayOver, Math.round(hi * 0.2)) && !ctx.deload && !ctx.ramp && !ctx.hold) dir = "up";
  else if (set.r <= lo - Math.max(2, Math.round(lo * 0.2)) && set.r <= planned - 3) dir = "down";
  if (!dir) return null;
  const effW = effective(E, set.w, S);
  if (!(effW > 0)) return null;
  const cap = capacityOf(effW, set.r, left);
  const mid = Math.round((lo + hi) / 2);
  const v0 = snap(toU(set.w, u), grid, "near");
  const lightV = lightest(E, grid, u);
  let target = loadFor(cap, mid, rir);
  if (dir === "up") target = Math.min(target, effW * 1.1);
  const tU = toU(fromEffective(E, target, S), u);
  const fix = (v) => {
    if (dir === "up") v = assist ? Math.min(v, v0 - grid.step) : Math.max(v, v0 + grid.step);
    else v = assist ? Math.max(v, v0 + grid.step) : Math.min(v, v0 - grid.step);
    return assist ? Math.max(0, v) : Math.max(lightV, v);
  };
  const estOf = (v) => repsAt(cap, effective(E, fromU(v, u), S), rir);
  // Up: the weight under the target, toward easier. Down: whichever weight either side of the target
  // lands nearer the range (on light dumbbells the one under it can overshoot), the easier on a tie.
  const easierFirst = (a, b) => (assist ? b - a : a - b);
  const opts = (dir === "up" ? [snap(tU, grid, assist ? "up" : "down")] : [snap(tU, grid, "down"), snap(tU, grid, "up")])
    .map(fix)
    .filter((v) => Math.abs(v - v0) >= EPS) // nowhere to go: already the lightest, or no assistance left
    .sort((a, b) => gap(estOf(a), lo, hi) - gap(estOf(b), lo, hi) || easierFirst(a, b));
  if (!opts.length) return null;
  const v = opts[0];
  const w = fromU(v, u);
  const est = estOf(v);
  if (dir === "up" && effective(E, w, S) > effW * 1.1 + EPS) return null;
  // Up only to a weight that still lands in the range: one step too far bounces straight back. Past
  // about 30 reps the estimate is only a floor (the formula stops there), so a light first guess
  // done 30+ times may still move up, if the floor is at least half the range's bottom.
  const floorOnly = set.r + rir >= 30;
  // After his own "more left" the estimate is on the low side too: one step may land 2 reps under.
  if (dir === "up" && est < (floorOnly ? lo / 2 : worth > set.r ? lo - 2 : lo)) return null;
  if (gap(est, lo, hi) >= gap(dir === "up" ? worth : set.r, lo, hi)) return null;
  // The target shown for a step up is at least the bottom of the range; est goes with it, so the next
  // set is judged against what was really expected.
  const reps = clamp(Math.round(est), dir === "up" ? lo : 1, hi);
  return { w, reps, est: Math.round(est * 10) / 10, dir, why: adjustWhy(dir, set.r, ctx.range, assist, dir === "up" && set.r < hi + P.wayOver) };
}

// The line under the next set after an adjustment. No weight in it: the screen shows the new
// weight right above, in whatever unit is on at the time.
// Short enough for one line on a phone.
export function adjustWhy(dir, r, rng, assist, easy = false) {
  const then = assist ? `next set, ${dir === "up" ? "less" : "more"} assistance` : `the next set is ${dir === "up" ? "heavier" : "lighter"}`;
  if (easy) return `${amt(r, "reps")} with plenty left: ${then}.`;
  return `${amt(r, "reps")} is ${dir === "up" ? "over" : "under"} ${range(rng)}: ${then}.`;
}
