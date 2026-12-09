// Weights: kg or lb, the weights his gym really has, his best sets, what to lift next session and
// what to change on the next set today. Pure functions: no DOM, no storage. The app and the coach's
// report both use them.
//
// Every weight is stored in kg. A set entered in pounds also keeps u: "lb", so a gym with pound
// plates keeps showing round pound numbers, and the steps the app suggests exist on that rack.
// The rules and the studies behind them are in README.md, "How the weight is chosen".

import { STEPS, ex as exInfo } from "./exercises.js";
import { PROGRESSION as P } from "./rules.js";

export const LB = 0.45359237;
// The smallest usual jump for each kind of kit, in pounds (the kg steps are STEPS in exercises.js).
const LB_STEPS = { db: 5, machine: 10, cable: 5, barbell: 5, assist: 10, bodyweight: 0, none: 0 };
const BAR = { kg: 20, lb: 45 };
const EPS = 1e-6;

// Moves done with the body's own weight that can take a plate.
export const ADDED_WEIGHT = new Set(["back_extension"]);
export const WEIGHT_LOADS = new Set(["db", "machine", "cable", "barbell", "assist"]);
export const hasWeight = (id) => WEIGHT_LOADS.has(exInfo(id).load) || ADDED_WEIGHT.has(id);

const isNum = (x) => x !== null && x !== undefined && x !== "" && !isNaN(Number(x));
const sameW = (a, b) => Math.abs((Number(a) || 0) - (Number(b) || 0)) < 0.01;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const range = ([lo, hi]) => (lo === hi ? `${lo}` : `${lo}–${hi}`);
// How far a rep count is from the range: 0 inside it.
const gap = (r, lo, hi) => (r < lo ? lo - r : r > hi ? r - hi : 0);

// ---------- Units ----------

// Each exercise can have its own unit (a pound stack in a kilo gym); otherwise the default.
export function unitOf(exId, S = {}) {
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

// ---------- The weights his gym has ----------
// Each exercise moves on a grid: a step and a starting point, in its own unit. Until he logs
// something, the usual step for the kit. Once a logged weight does not fit it (12.5 kg dumbbells on
// a 2 kg grid, a stack of 7 kg plates), the grid that fits everything he logged. Dumbbells share
// one rack across exercises; every machine and cable stack has its own.

const Q = 4; // weights are compared in quarter units
function gcd(a, b) {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
}

export function defaultStep(exId, u, S = {}) {
  const load = exInfo(exId).load;
  if (ADDED_WEIGHT.has(exId)) return u === "lb" ? 5 : 2.5;
  if (u === "lb") return LB_STEPS[load] || 0;
  const own = (S.steps || {})[load];
  return (own !== undefined ? own : STEPS[load]) || 0;
}

export function gridFor(exId, history, S = {}, u = unitOf(exId, S)) {
  const step0 = defaultStep(exId, u, S);
  if (!step0) return { step: 0, base: 0 };
  const E = exInfo(exId);
  const rack = (id) => id === exId || (E.load === "db" && exInfo(id).load === "db");
  const seen = new Set();
  for (const r of history || []) {
    if (!r || r.status !== "done" || r.kind !== "lift") continue;
    for (const s of r.sets || []) {
      if (!s || !s.done || s.warm || !rack(s.ex) || !isNum(s.w) || (s.u === "lb" ? "lb" : "kg") !== u) continue;
      const v = toU(s.w, u) * Q;
      const q = Math.round(v);
      if (q > 0 && Math.abs(v - q) < 0.05) seen.add(q);
    }
  }
  const vals = [...seen].sort((a, b) => a - b);
  const d = Math.round(step0 * Q);
  if (!vals.length || vals.every((q) => q % d === 0)) return { step: step0, base: 0 };
  const min = (u === "lb" ? 1 : 0.5) * Q;
  let g = 0;
  for (let k = 1; k < vals.length; k++) g = gcd(g, vals[k] - vals[k - 1]);
  // One odd weight only: the largest usual step it fits.
  if (!g) g = (u === "lb" ? [5, 2.5, 1] : [2.5, 2, 1.25, 1, 0.5]).map((x) => x * Q).find((c) => vals[0] % c === 0) || min;
  g = Math.max(g, min);
  return { step: g / Q, base: (vals[0] % g) / Q, learned: true };
}

export function snap(v, grid, mode = "near") {
  if (!grid || !grid.step || !isNum(v)) return v;
  const k = (v - grid.base) / grid.step;
  const n = mode === "down" ? Math.floor(k + EPS) : mode === "up" ? Math.ceil(k - EPS) : Math.round(k);
  return Math.round((grid.base + n * grid.step) * 10000) / 10000;
}

// The lightest weight there is: the empty bar, or the first step. No assistance at all for pull-ups.
function lightest(E, grid, u) {
  if (E.load === "assist") return 0;
  const first = grid.base > EPS ? grid.base : grid.step;
  return E.load === "barbell" ? Math.max(first, BAR[u]) : first;
}

// ---------- Effective load ----------
// Assisted pull-ups: the load is body weight minus the assistance, so less assistance is harder.

export function effective(E, wKg, S) {
  const w = Number(wKg) || 0;
  if (E.load === "assist") return S.bodyweight - w;
  if (E.load === "bodyweight") return S.bodyweight + w;
  return w;
}
function fromEffective(E, eff, S) {
  if (E.load === "assist") return S.bodyweight - eff;
  if (E.load === "bodyweight") return eff - S.bodyweight;
  return eff;
}

export const e1rm = (w, r) => (r <= 1 ? w : w * (1 + r / 30)); // Epley
// What a set says he can do: Epley on the reps done plus the reps he had left (past about 30 the
// formula means little, so it stops there).
const capacityOf = (eff, reps, rir) => eff * (1 + Math.min(Math.max(0, reps + rir), 30) / 30);
const repsAt = (cap, eff, rir) => (eff > 0 ? 30 * (cap / eff - 1) - rir : 99);
const loadFor = (cap, reps, rir) => cap / (1 + (reps + rir) / 30);

// ---------- His history on one exercise ----------

const byTime = (a, b) => (a.date === b.date ? String(a.start || "").localeCompare(String(b.start || "")) : a.date < b.date ? -1 : 1);

// Newest first. Gym sessions only: the room circuit's bodyweight moves are not "last time".
export function exerciseHistory(history, exId, beforeISO = "9999-12-31") {
  return (history || [])
    .filter((r) => r && r.status === "done" && r.kind === "lift" && r.date < beforeISO)
    .sort(byTime)
    .reverse()
    .map((r) => ({ date: r.date, id: r.id, deload: !!r.deload, ramp: !!r.ramp, sets: (r.sets || []).filter((s) => s && s.done && !s.warm && s.ex === exId) }))
    .filter((x) => x.sets.length);
}

// The weight most sets were done at (ties: the heavier).
export function mainWeight(sets) {
  const counts = new Map();
  for (const s of sets) counts.set(s.w ?? 0, (counts.get(s.w ?? 0) || 0) + 1);
  let best = sets[0].w ?? 0;
  let n = 0;
  for (const [w, c] of counts) if (c > n || (c === n && w > best)) (best = w), (n = c);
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

export function startGuess(exId, S, grid, u) {
  const E = exInfo(exId);
  const f = START[exId];
  if (f === undefined || !grid || !grid.step || !(S.bodyweight > 0)) return null;
  const v = toU(S.bodyweight * f, u);
  const w = E.load === "assist" ? snap(v, grid, "up") : Math.max(lightest(E, grid, u), snap(v, grid, "down"));
  return fromU(w, u);
}

// ---------- What to lift next session ----------
//
// Double progression, with smarter steps:
//   - Same weight until every set reaches the top of the range, then one step up. Adding reps and
//     adding weight build muscle about equally (Plotkin 2022).
//   - Well past the top (3+ reps), a bigger step sized from what the set showed (Epley with the reps
//     he had left), at most +10%, or +25% in his first two sessions on it while the weight is found.
//   - A next step that is a big jump for a light weight (over 15%: 6 to 8 kg dumbbells): first 2
//     reps past the top, so the new weight still lands near the range.
//   - The first set at the top two sessions running, the others within 2 reps of it: one step up.
//     With three sets the last ones fall a rep or two from fatigue, so waiting for every set to
//     reach the top can hold a lifter in place for weeks (his request of 2026-12-09: when it has
//     been consistently the same, it should go up).
//   - Below the range: same weight, one more rep. A step up that lands below the range is normal at
//     first. Two sessions below it without improving: about 10% lighter, but only if the lighter
//     weight lands closer to the range. On light dumbbells one step can be 25-33%: 9 reps at 8 kg
//     beats 24 at 6 kg, and dropping back only starts a loop. In the range, the weight never drops:
//     the planned deload weeks take care of fatigue.
//   - Deload weeks, ramps after a break and his first days back keep their own rules (rules.js).
//   - Assisted pull-ups run the other way: progress is less assistance.

const WHY = {
  guess: "First time. A light guess from your body weight: change it if it feels off, and the next set adjusts.",
  first: "First time: find a number of reps that feels right.",
  deload: "Deload week: same weight, fewer reps, easy sets.",
  hold: "A few days off: same as last time.",
  ramp: (f) => `Back after a break: about ${Math.round(f * 100)}% of your weights from before it, building back up.`,
  top: "Top of the range: keep every rep clean.",
  unassisted: "No assistance and every set at the top: keep every rep clean.",
  repeat: "Same weight as last time: one more rep on each set.",
  afterJump: (lo) => `New weight since last time. Under ${lo} reps is normal at first: one more rep each time.`,
  more: (need) => `Same weight. The next step up is a big jump, so first get ${need} reps on every set.`,
  up: (hi) => `Every set reached ${hi} reps last time: one step up.`,
  upFirst: (hi, assist) => `First set at ${hi} reps two sessions running: ${assist ? "less assistance" : "one step up"}.`,
  upBig: (need) => `Every set reached ${need} reps last time: up to the next weight.`,
  lessAssist: (hi) => `Every set reached ${hi} reps last time: less assistance.`,
  light: (r, d) => `${r} reps last time was light: up ${d}.`,
  down: (lo) => `Two sessions under ${lo} reps: about 10% lighter, then build back up.`,
};

export function recommend(exId, history, rng, ctx) {
  const E = exInfo(exId);
  const S = ctx.settings;
  const u = unitOf(exId, S);
  const [lo, hi] = rng;
  const rir = Number.isFinite(ctx.rir) ? ctx.rir : 2;
  const mid = Math.round((lo + hi) / 2);
  const weighted = WEIGHT_LOADS.has(E.load);
  const grid = gridFor(exId, history, S, u);
  const step = grid.step;
  const assist = E.load === "assist";
  const out = (o) => ({ u, ...o });
  const past = exerciseHistory(history, exId, ctx.todayISO);
  if (!past.length) {
    const g = weighted ? startGuess(exId, S, grid, u) : null;
    return out({ w: g, reps: g !== null ? hi : lo, basis: "new", guess: g !== null, why: g !== null ? WHY.guess : WHY.first });
  }
  // A deload session repeats the weights with reps left in reserve on purpose: progression reads past it.
  const normal = past.filter((p) => !p.deload);
  const last = normal[0] || past[0];
  const W = mainWeight(last.sets);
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

  // Ramp after a break: a share of the weights from before it, on the effective load.
  // An exercise first done during the ramp has no reference and progresses normally.
  const ref = ctx.ramp && ctx.ramp.active ? past.find((p) => p.date <= ctx.ramp.lastBefore) : null;
  if (ctx.ramp && ctx.ramp.active && ref) {
    const tier = ctx.ramp.tier;
    const refW = mainWeight(ref.sets);
    const factor = tier.load[Math.min(ctx.ramp.step, tier.load.length - 1)];
    if (factor < 1 && weighted && step) {
      const v = onGrid(fromEffective(E, effective(E, refW, S) * factor, S));
      return out({ w: fromU(v, u), reps: lo, basis: "ramp", factor, why: WHY.ramp(factor) });
    }
    if (tier.id === "short") return out({ w: Wn, reps: clamp(lastReps[0] || lo, lo, hi), basis: "hold", why: WHY.hold });
  }
  if (ctx.deload) return out({ w: Wn, reps: lo, basis: "deload", why: WHY.deload });
  if (!weighted || !step) {
    const allTop = lastReps.every((r) => r >= hi);
    return out({ w: Wn, reps: allTop ? hi : Math.min(hi, (lastReps[0] || lo) + 1), perSet: lastReps.map((r) => Math.min(hi, r + 1)), basis: allTop ? "top" : "repeat", why: allTop ? WHY.top : WHY.repeat });
  }

  const at = (p) => p.sets.filter((s) => sameW(s.w, W));
  const atW = at(last);
  const repsW = atW.map((s) => s.r || 0);
  const minR = Math.min(...repsW);
  const effW = effective(E, W, S);
  const harder = (k) => (assist ? Math.max(0, v0 - k * step) : v0 + k * step);
  const easier = (k) => (assist ? v0 + k * step : Math.max(lightV, v0 - k * step));
  const effV = (v) => effective(E, fromU(v, u), S);
  const cap = Math.max(...atW.map((s) => capacityOf(effW, s.r || 0, rir)));
  const steady = past.filter((p) => !p.deload && !p.ramp);
  const canHarder = !assist || v0 > EPS;
  const jump = canHarder && effW > 0 ? Math.abs(effV(harder(1)) - effW) / effW : 0;
  const big = jump > P.bigJump;
  const need = hi + (big ? P.bigJumpExtra : 0);
  const predicted = (v) => clamp(Math.round(repsAt(cap, effV(v), rir)), lo, hi);

  // Every set at the top (2 past it before a big jump): up.
  if (minR >= hi && !canHarder) return out({ w: Wn, reps: hi, basis: "top", why: WHY.unassisted });
  if (minR >= need) {
    let k = 1;
    const way = minR - hi >= P.wayOver && !big;
    if (way) {
      const capF = steady.length <= 2 ? P.calibrationCap : P.bigStepCap;
      const target = Math.min(loadFor(cap, mid, rir), effW * capF);
      while (k < 40 && (!assist || v0 - (k + 1) * step >= -EPS) && effV(harder(k + 1)) <= target + EPS) k++;
    }
    const v = harder(k);
    const w2 = fromU(v, u);
    const why = way && k > 1 ? WHY.light(minR, withU(Math.abs(w2 - W), u)) : assist ? WHY.lessAssist(hi) : big ? WHY.upBig(need) : WHY.up(hi);
    return out({ w: w2, reps: predicted(v), basis: "up", from: W, why });
  }

  const [n0, n1] = steady;
  const onW = (p) => p && sameW(mainWeight(p.sets), W);
  const common = (...ps) => Math.min(...ps.map((p) => at(p).length));
  const total = (p, n) => at(p).slice(0, n).reduce((a, s) => a + (s.r || 0), 0);
  const firstR = (p) => (at(p)[0] ? at(p)[0].r || 0 : 0);

  // The first set at the top two sessions running, the rest within 2 reps and not slipping: one step.
  if (!big && canHarder && hi - lo >= 2 && n0 === last && onW(n1) && firstR(n0) >= hi && firstR(n1) >= hi && minR >= Math.max(lo, hi - 2)) {
    const n = common(n0, n1);
    if (total(n0, n) >= total(n1, n)) {
      const v = harder(1);
      return out({ w: fromU(v, u), reps: predicted(v), basis: "up", from: W, why: WHY.upFirst(hi, assist) });
    }
  }

  // Lighter: about 10%, on the effective load, at least one step.
  const lighter = () => {
    let v = onGrid(fromEffective(E, effW * P.dropFactor, S));
    v = assist ? Math.max(v, easier(1)) : Math.min(v, easier(1));
    return v;
  };
  const missed = (p) => Math.max(...at(p).map((s) => s.r || 0)) < lo;
  if (n0 === last && onW(n1) && missed(n0) && missed(n1)) {
    const n = common(n0, n1);
    if (total(n0, n) <= total(n1, n)) {
      const v = lighter();
      const closer = gap(repsAt(cap, effV(v), rir), lo, hi) < gap(Math.max(...repsW), lo, hi);
      if (Math.abs(v - v0) > EPS && closer) return out({ w: fromU(v, u), reps: predicted(v), basis: "down", from: W, why: WHY.down(lo) });
    }
  }

  // Same weight, one more rep on each set.
  const prev = normal[1];
  const afterJump = prev && effective(E, mainWeight(prev.sets), S) < effW - EPS;
  const per = repsW.map((r) => Math.max(1, Math.min(need, r + 1)));
  const more = minR >= hi;
  return out({ w: Wn, reps: per[0], perSet: per, basis: more ? "more" : "repeat", why: more ? WHY.more(need) : afterJump && minR < lo ? WHY.afterJump(lo) : WHY.repeat });
}

// ---------- The next set, today ----------
// A working set far outside the range moves the rest of that exercise's sets now, not next session
// (rep-based autoregulation, which ranked first for strength in Huang 2025). Up: 3+ reps past the
// top (a fifth of the top on long ranges), not in a deload or a ramp. Down: 2+ reps under the
// bottom. The new weight is sized for the middle of the range from what the set showed, rounded
// toward easier, at least one step, at most +25% at once, and only if it lands closer to the range
// than the set did (one step on light dumbbells can overshoot the other way).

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
  let dir = null;
  if (set.r >= hi + Math.max(P.wayOver, Math.round(hi * 0.2)) && !ctx.deload && !ctx.ramp) dir = "up";
  else if (set.r <= lo - Math.max(2, Math.round(lo * 0.2))) dir = "down";
  if (!dir) return null;
  const effW = effective(E, set.w, S);
  if (!(effW > 0)) return null;
  const cap = capacityOf(effW, set.r, rir);
  const mid = Math.round((lo + hi) / 2);
  const v0 = snap(toU(set.w, u), grid, "near");
  const lightV = lightest(E, grid, u);
  let target = loadFor(cap, mid, rir);
  if (dir === "up") target = Math.min(target, effW * P.calibrationCap);
  let v = snap(toU(fromEffective(E, target, S), u), grid, assist ? "up" : "down");
  if (dir === "up") v = assist ? Math.min(v, v0 - grid.step) : Math.max(v, v0 + grid.step);
  else v = assist ? Math.max(v, v0 + grid.step) : Math.min(v, v0 - grid.step);
  v = assist ? Math.max(0, v) : Math.max(lightV, v);
  if (Math.abs(v - v0) < EPS) return null; // nowhere to go: already the lightest, or no assistance left
  const w = fromU(v, u);
  const est = repsAt(cap, effective(E, w, S), rir);
  if (gap(est, lo, hi) >= gap(set.r, lo, hi)) return null;
  const reps = clamp(Math.round(est), 1, hi);
  const what = assist ? `${withU(w, u)} assist` : withU(w, u);
  const why = `${set.r} reps was too ${dir === "up" ? "light" : "heavy"} for ${range(ctx.range)} reps. Next set: ${what}.`;
  return { w, reps, dir, why };
}
