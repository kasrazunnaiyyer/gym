// The decision engine: given the log and today's date, what is today, and how hard.
// Pure functions, no DOM, no storage: the app and the coach's report tool both use it.

import { SESSIONS, ROTATION, PHASES, TEMPLATE, CLOSED_DAY, WEEK_TARGETS, DATES, CARDIO, WARMUP, TRAVEL, warmupFor } from "./program.js";
import { EXERCISES, STEPS, GROUPS, ex as exInfo } from "./exercises.js";
import { GAP_TIERS, CARDIO_GAP, DELOAD, PROGRESSION, ROTATION_MIN_SHARE } from "./rules.js";
import * as L from "./load.js";
import * as REC from "./recovery.js";
export { readiness, aerobicWeek, clearance } from "./recovery.js";

export { exerciseHistory, e1rm, bestOf, adjustNext, unitOf, prRank } from "./load.js";

// ---------- Dates (whole days; ISO weekday 1 = Monday) ----------

export const dn = (iso) => {
  const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 864e5);
};
export const isoOf = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
export const wday = (n) => ((((n + 3) % 7) + 7) % 7) + 1;
// The training week runs Sunday to Saturday: Sunday is its first gym day.
export const weekStart = (n) => n - (wday(n) % 7);
export const addDays = (iso, k) => isoOf(dn(iso) + k);
export function localISO(date = new Date()) {
  const p = (v) => String(v).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}
const DAY_NAMES = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const dayName = (n) => DAY_NAMES[wday(n)];

// ---------- Records ----------

const byTime = (a, b) => (a.date === b.date ? String(a.start || "").localeCompare(String(b.start || "")) : a.date < b.date ? -1 : 1);
export const isDone = (r) => r && r.status === "done";
export const workingSets = (rec) => (rec.sets || []).filter((s) => s.done && !s.warm);
const CARDIO_KINDS = new Set(["cardio", "other"]);
const TRAINING_KINDS = new Set(["lift", "cardio", "other", "travel"]);

export function lifts(history, untilISO = "9999-12-31") {
  return history.filter((r) => isDone(r) && r.kind === "lift" && !r.supplemental && r.date <= untilISO).sort(byTime);
}
function cardios(history, untilISO = "9999-12-31") {
  return history.filter((r) => isDone(r) && CARDIO_KINDS.has(r.kind) && r.date <= untilISO).sort(byTime);
}
function uniqueDays(list) {
  return [...new Set(list.map((r) => r.date))].sort();
}
function plannedShare(rec) {
  if (rec.projected) return rec.plannedSets > 0 ? 1 : 0;
  const done = workingSets(rec).filter((s) => !s.opt).length;
  if (!rec.plannedSets) return 1;
  return done / rec.plannedSets;
}

// Loaded neck work requires dated clinician clearance; elapsed time does not clear symptoms.
export const NECK_ASK_AGAIN = 14; // retained for existing integrations
export const neckAsk = (s, todayISO) => !REC.clearance(s, "neck", todayISO);

export function settingsWithDefaults(s = {}) {
  return {
    ...s,
    steps: { ...STEPS, ...(s.steps || {}) },
    bodyweight: s.bodyweight || 95,
    age: s.age || 29,
    intervalsCleared: !!s.intervalsCleared,
    neckCleared: !!s.neckCleared, // also requires structured clinician clearance
    week1: s.week1 || DATES.week1,
    intro: s.intro || DATES.intro,
    thuClosed: s.thuClosed !== false,
    minPhase: s.minPhase || 0,
    swaps: s.swaps || {},
    unit: s.unit === "lb" ? "lb" : "kg",
    units: s.units || {},
  };
}

// ---------- Phase ----------
// Phase 0: the first (light) session. Phase 1: full body until 5 sessions and 11 days.
// Phase 2: upper/lower at reduced sets until 7 sessions and 12 days. Phase 3: the full program.
// A break longer than the restart tier sends the program back to phase 1.

const RESTART_TIER = GAP_TIERS.find((t) => t.restart);

export function phaseState(history, todayISO, settings = {}) {
  const S = settingsWithDefaults(settings);
  const days = uniqueDays(lifts(history, todayISO).filter(REC.qualifyingLift));
  let phase = 0;
  let phaseStart = null;
  let count = 0;
  let prev = null;
  let restartedAt = null;
  let pending = null; // a phase earned mid-week starts on the next Sunday, so each week stays one shape
  const promote = (d) => {
    if (pending && d >= pending.from) {
      phase = pending.phase;
      phaseStart = null;
      count = 0;
      pending = null;
    }
  };
  for (const iso of days) {
    const d = dn(iso);
    promote(d);
    if (prev !== null && d - prev >= RESTART_TIER.from) {
      phase = 1;
      phaseStart = null;
      count = 0;
      pending = null;
      restartedAt = iso;
    }
    if (phase === 0) {
      phase = 1; // the first session ever is the light intro; phase 1 starts after it
      prev = d;
      continue;
    }
    if (phaseStart === null) phaseStart = d;
    count++;
    const P = PHASES[phase];
    if (!pending && phase < 3 && count >= P.sessionsToAdvance && d - phaseStart >= P.minDays) {
      pending = { phase: phase + 1, from: weekStart(d) + 7 };
    }
    prev = d;
  }
  const t = dn(todayISO);
  promote(t);
  const liftedToday = days.includes(todayISO);
  let restartToday = false;
  if (!liftedToday && prev !== null && t - prev >= RESTART_TIER.from) {
    phase = 1;
    phaseStart = null;
    count = 0;
    pending = null;
    restartToday = true;
  }
  const floor = Math.min(3, S.minPhase || 0);
  if (floor > phase) phase = floor;
  return {
    phase,
    count,
    phaseStart: phaseStart === null ? null : isoOf(phaseStart),
    lastLift: prev === null ? null : isoOf(prev),
    restartedAt: restartToday ? todayISO : restartedAt,
    restartToday,
    totalLifts: days.length,
  };
}

// ---------- Gap tiers and ramps ----------

export function tierFor(gapDays) {
  return GAP_TIERS.find((t) => gapDays >= t.from && gapDays <= t.to) || GAP_TIERS[0];
}

// The ramp that applies to a lifting session done today: the latest gap event, and how far into it we are.
const severity = (tier) => GAP_TIERS.indexOf(tier);
const rampLen = (tier) => Math.max(tier.ramp || 0, tier.restart ? 1 : 0);
const MAX_RAMP = Math.max(...GAP_TIERS.map(rampLen));

// The hardest past gap event whose ramp is still unfinished (the latest one on a tie).
function runningRamp(days) {
  let best = null;
  for (let i = days.length - 1; i >= 1; i--) {
    const step = days.length - i; // lifting sessions done since that event
    if (step >= MAX_RAMP) break;
    const tier = tierFor(dn(days[i]) - dn(days[i - 1]));
    if (!rampLen(tier) || step >= rampLen(tier)) continue;
    if (!best || severity(tier) > severity(best.tier)) best = { tier, step, eventDate: days[i], lastBefore: days[i - 1] };
  }
  return best;
}

export function rampState(history, todayISO) {
  const days = uniqueDays(lifts(history)).filter((d) => d < todayISO);
  const t = dn(todayISO);
  if (!days.length) return { gap: null, tier: GAP_TIERS[0], step: 0, active: false, eventDate: null };
  const gapToday = t - dn(days[days.length - 1]);
  const todayTier = tierFor(gapToday);
  const running = runningRamp(days);
  // A new gap starts its own ramp, unless a harder ramp is still unfinished: then that one carries on.
  if (rampLen(todayTier) && !(running && severity(running.tier) > severity(todayTier))) {
    return { gap: gapToday, tier: todayTier, step: 0, active: true, eventDate: todayISO, lastBefore: days[days.length - 1] };
  }
  if (running) return { gap: gapToday, ...running, active: true };
  return { gap: gapToday, tier: todayTier, step: 0, active: false, eventDate: null };
}

export function cardioGapState(history, todayISO) {
  const days = uniqueDays(cardios(history)).filter((d) => d < todayISO);
  if (!days.length) return { blocksIntervals: true, reason: "first cardio sessions are easy" };
  const t = dn(todayISO);
  if (t - dn(days[days.length - 1]) >= CARDIO_GAP.days) return { blocksIntervals: true, reason: "cardio break" };
  for (let i = days.length - 1; i >= 1; i--) {
    if (dn(days[i]) - dn(days[i - 1]) >= CARDIO_GAP.days) {
      const since = days.length - i;
      return since < CARDIO_GAP.easySessions ? { blocksIntervals: true, reason: "cardio break" } : { blocksIntervals: false };
    }
  }
  return days.length < CARDIO_GAP.easySessions ? { blocksIntervals: true, reason: "first cardio sessions are easy" } : { blocksIntervals: false };
}

// ---------- Deload ----------

export function programWeek(todayISO, settings = {}) {
  const S = settingsWithDefaults(settings);
  return Math.floor((weekStart(dn(todayISO)) - weekStart(dn(S.week1))) / 7) + 1;
}

export function deloadState(history, todayISO, settings = {}, phase = 3) {
  const week = programWeek(todayISO, settings);
  const scheduled = week >= DELOAD.every && week % DELOAD.every === 0;
  const fatigue = REC.fatigueState(history, todayISO);
  if (fatigue.active) return { week, deload: true, scheduled, adaptive: true, reason: fatigue.reason };
  if (!scheduled) return { week, deload: false, scheduled: false };
  if (phase < 3) return { week, deload: false, scheduled: true, skipped: "ramp" };
  // Judge from the first day of the deload week so the answer holds all week.
  const from0 = weekStart(dn(todayISO));
  const days = uniqueDays(lifts(history)).map(dn).filter((d) => d < from0);
  const from = from0 - DELOAD.lookback;
  let longest = 0;
  for (let i = 1; i < days.length; i++) if (days[i] >= from) longest = Math.max(longest, days[i] - days[i - 1]);
  if (days.length) longest = Math.max(longest, from0 - days[days.length - 1]);
  if (longest >= DELOAD.skipIfBreak) return { week, deload: false, scheduled: true, skipped: "break" };
  return { week, deload: true, scheduled: true };
}

// ---------- Rotation ----------

// A test is due: the 6th session of the re-entry block (after five full-body sessions), and the
// first session of the week before each deload, if the last test was in a week 4 or more weeks before.
export function testDue(history, todayISO, settings = {}) {
  const S = settingsWithDefaults(settings);
  const ph = phaseState(history, todayISO, S);
  const done = lifts(history).filter((r) => r.session === "TEST" && (r.date < todayISO || (r.date === todayISO && isDone(r))));
  const lastTest = done.length ? done[done.length - 1].date : null;
  if (ph.phase === 1) {
    const since = ph.phaseStart || "0000";
    return ph.count >= PHASES[1].sessionsToAdvance && !(lastTest && lastTest >= since);
  }
  if (ph.phase < 3) return false;
  const week = programWeek(todayISO, S);
  if ((week + 1) % DELOAD.every !== 0) return false;
  return !lastTest || weekStart(dn(todayISO)) - weekStart(dn(lastTest)) >= 28;
}

// Upper and lower alternate, and every week starts with an upper session, so the hard intervals on
// Saturday never land the day before legs. Of each pair (Upper A/B, Lower A/B) the one not done last
// comes next. On track that is Upper A, Lower A, Upper B, Lower B; after a week with a missed session
// nothing is skipped for good, the next week just picks the other one of the pair.
const PAIRS = { upper: ROTATION.filter((id) => SESSIONS[id].kind === "upper"), lower: ROTATION.filter((id) => SESSIONS[id].kind === "lower") };

export function nextLiftSessions(history, todayISO, phase, count = 4, settings = {}) {
  if (phase === 0) return ["INTRO", ...Array(count - 1).fill("FB")];
  const test = phase !== 2 && testDue(history, todayISO, settings) && REC.clearance(settings, "intense", todayISO);
  if (phase === 1) return test ? ["TEST", ...Array(count - 1).fill("FB")] : Array(count).fill("FB");
  const past = lifts(history)
    .filter((r) => r.date < todayISO || (r.date === todayISO && isDone(r)))
    .filter((r) => ROTATION.includes(r.session) && plannedShare(r) >= ROTATION_MIN_SHARE);
  const last = past[past.length - 1];
  const lastOf = (kind) => (past.filter((r) => PAIRS[kind].includes(r.session)).pop() || {}).session;
  const prev = { upper: lastOf("upper"), lower: lastOf("lower") };
  const inWeek = last && dn(last.date) >= weekStart(dn(todayISO));
  let kind = inWeek && SESSIONS[last.session].kind === "upper" ? "lower" : "upper";
  const out = test ? ["TEST"] : [];
  while (out.length < count) {
    prev[kind] = PAIRS[kind].find((id) => id !== prev[kind]);
    out.push(prev[kind]);
    kind = kind === "upper" ? "lower" : "upper";
  }
  return out;
}

// ---------- Week planner ----------
// Brute force over the days left in the week (at most 4^7 plans): lifts first, then cardio,
// respecting the limits on consecutive lifting days, preferring the weekly template.

export function dayRecord(history, iso) {
  const list = history.filter((r) => isDone(r) && !r.supplemental && r.date === iso && TRAINING_KINDS.has(r.kind));
  if (!list.length) return null;
  const lift = list.find((r) => r.kind === "lift");
  if (lift) return { type: "LIFT", session: lift.session, rec: lift };
  const travel = list.find((r) => r.kind === "travel");
  if (travel) return { type: "TRAVEL", rec: travel };
  const c = list.find((r) => CARDIO_KINDS.has(r.kind));
  return { type: c.mode === "intervals" ? "INTERVALS" : c.kind === "other" ? "OTHER" : "EASY", rec: c };
}

export function planDays(opts) {
  const { days, liftsNeed, cardioNeed, maxRun, prevRun, intervalsOK, template, liftKinds } = opts;
  const endsWeek = days.length > 0 && days[days.length - 1].wd === 6;
  const n = days.length;
  let best = null;
  let bestScore = -Infinity;
  const cur = new Array(n);
  function score() {
    let s = 0;
    let L = 0;
    let C = 0;
    let I = 0;
    let liftIdx = 0;
    for (let k = 0; k < n; k++) {
      const t = cur[k];
      const d = days[k];
      if (t === "LIFT") {
        L++;
        if (L <= liftsNeed) s += 10 + (n - k) * 0.05;
        else s -= 20;
        liftIdx++;
      } else if (t === "EASY" || t === "INTERVALS") {
        C++;
        if (C <= cardioNeed) s += 4;
        else s -= 6;
        if (t === "INTERVALS") {
          I++;
          s += 0.6;
          // Hard intervals the day before a lower-body session cost that session.
          if (k + 1 < n && cur[k + 1] === "LIFT" && liftKinds[liftIdx] === "lower") s -= 3;
        }
      }
      const want = template[d.wd];
      if (t === want || (want === "INTERVALS" && t === "EASY" && !intervalsOK)) s += 1;
      if (t === "REST" && want === "REST") s += 0.5;
    }
    if (I > 1) s -= 50;
    // Lifting on both Friday and Saturday costs the coming Sunday (never three days in a row), and
    // then every week after it. One lift fewer this week keeps Sunday.
    if (maxRun >= 2 && endsWeek && cur[n - 1] === "LIFT" && (n > 1 ? cur[n - 2] === "LIFT" : prevRun > 0)) s -= 12;
    return s;
  }
  function rec(k, run) {
    if (k === n) {
      const s = score();
      if (s > bestScore) {
        bestScore = s;
        best = cur.slice();
      }
      return;
    }
    const d = days[k];
    let options;
    if (d.forced) options = [d.forced];
    else options = ["LIFT", "EASY", ...(intervalsOK ? ["INTERVALS"] : []), "REST"];
    for (const t of options) {
      if (t === "LIFT" && run >= maxRun) continue;
      cur[k] = t;
      rec(k + 1, t === "LIFT" ? run + 1 : 0);
    }
  }
  rec(0, prevRun);
  return best || days.map(() => "REST");
}

// ---------- Today ----------
// "hard" requests normal progressive lifting, subject to every recovery/phase limit.
// day: today's own choices { shortSleep, choice: 'rest'|'cardio'|'lift'|'hard'|'express'|'travel'|'fullbody' }

export function planToday(history, todayISO, settings = {}, day = {}) {
  const S = settingsWithDefaults(settings);
  const t = dn(todayISO);
  const reasons = [];
  const ph = phaseState(history, todayISO, S);
  const phase = ph.phase;
  const ramp = rampState(history, todayISO);
  const del = deloadState(history, todayISO, S, phase);
  const cg = cardioGapState(history, todayISO);
  const recovery = REC.readiness(history, todayISO, S, day);
  const aerobic = REC.aerobicWeek(history, todayISO, phase);
  const wk = weekStart(t);

  // Pre-start: before the intro date with nothing logged (unless he chose to start now).
  if (phase === 0 && todayISO < S.intro && !ph.totalLifts && !day.choice) {
    return {
      date: todayISO,
      phase,
      pre: true,
      recovery, aerobic,
      today: { type: "PRE", title: "Not yet", reasons: [`The program starts on ${pretty(S.intro)} with a light 30-minute session.`] },
      week: weekStrip(history, todayISO, dn(S.intro) <= wk + 6 ? [{ date: S.intro, type: "LIFT", session: "INTRO" }] : [], wk),
      ramp,
      deload: del,
      programWeek: programWeek(todayISO, S),
    };
  }

  // The first session's week (before program week 1) holds just that session.
  const introWeek = phase === 0 || programWeek(todayISO, S) <= 0;
  const targets = introWeek ? { lifts: 1, cardio: 0 } : WEEK_TARGETS[Math.max(1, phase)];
  const past = [];
  for (let d = wk; d < t; d++) past.push(dayRecord(history, isoOf(d)));
  const liftsDone = past.filter((p) => p && (REC.qualifyingLift(p.rec) || p.type === "TRAVEL" && workingSets(p.rec).length >= 4)).length;
  const cardioDone = past.filter((p) => p && REC.aerobicDose(p.rec).equivalent >= 20).length;
  const todayRec = dayRecord(history, todayISO);
  const intervalsDone = past.some((p) => p && p.type === "INTERVALS") || !!(todayRec && todayRec.type === "INTERVALS");

  let prevRun = 0;
  for (let d = t - 1; d >= t - 3; d--) {
    if (REC.substantialTrainingDay(history, isoOf(d))) prevRun++;
    else break;
  }
  const maxRun = phase <= 1 ? 1 : 2;
  const intervalsBlockedByRamp = ramp.active && !ramp.tier.intervals;
  const intervalsOK = phase >= 3 && S.intervalsCleared && REC.clearance(S, "intense", todayISO) && !intervalsDone && !cg.blocksIntervals && !intervalsBlockedByRamp && !recovery.easyOnly && !recovery.fatigue.active && !del.deload && !recovery.pain.length && !Object.values(recovery.levels).some(x => x >= 2);

  const upcoming = nextLiftSessions(history, todayISO, phase, 5, S);
  const liftKinds = upcoming.map((id) => SESSIONS[id].kind);

  // Days left to plan: today (unless already trained) to Saturday.
  const trainedToday = todayRec && (REC.qualifyingLift(todayRec.rec) || todayRec.type === "TRAVEL" && workingSets(todayRec.rec).length >= 4);
  const liftsNeed = Math.max(0, targets.lifts - liftsDone - (trainedToday ? 1 : 0));
  const cardioNeed = Math.max(0, targets.cardio - cardioDone - (todayRec && REC.aerobicDose(todayRec.rec).equivalent >= 20 ? 1 : 0));
  const tpl = TEMPLATE[Math.max(1, phase)];
  const startDay = todayRec ? t + 1 : t;
  let choiceForced = { rest: "REST", cardio: "EASY", lift: "LIFT", hard: "LIFT", express: "LIFT", travel: "LIFT", fullbody: "LIFT" }[day.choice] || null;
  let substitute = !todayRec ? { express: "EXPRESS", fullbody: "FB", travel: "TRAVEL" }[day.choice] : null;
  const wantsLift = choiceForced === "LIFT";
  const lightRequested = wantsLift && (prevRun >= maxRun || recovery.run > 0 && phase <= 1 || liftsDone >= targets.lifts);
  if (recovery.blocked) choiceForced = "REST";
  else if (recovery.easyOnly && choiceForced === "LIFT") choiceForced = "EASY";
  else if (lightRequested) {
    substitute = "GYM_LIGHT";
    reasons.push(prevRun >= maxRun || recovery.run > 0 && phase <= 1
      ? "Yesterday's muscles get a break. Today uses light work for other areas, with at least four clean reps left; your main lifting rotation stays in place."
      : "This week's planned lifting dose is complete. An extra visit stays light, with at least four clean reps left; your main lifting rotation stays in place.");
  }
  if (wantsLift && S.thuClosed && wday(t) === CLOSED_DAY && day.choice !== "travel") {
    choiceForced = "EASY";
    reasons.push("The gym is closed today. Use easy outdoor cardio instead.");
  }
  // A room circuit is also resistance training; it cannot bypass pain or muscle recovery.
  if (substitute === "TRAVEL" && (recovery.pain.length || Object.values(recovery.levels).some(x => x >= 2))) { choiceForced = "EASY"; substitute = null; }
  if (substitute === "GYM_LIGHT" && !SESSIONS.GYM_LIGHT.blocks.some(b => !REC.exerciseReadiness(b.ex, recovery, { light: true }).omit)) {
    choiceForced = "EASY"; substitute = null;
    reasons.push("No suitable lifting areas remain today. Choose comfortable easy cardio and pain-free mobility.");
  }
  reasons.push(...recovery.reasons);
  function runPlan(forcedToday) {
    const days = [];
    for (let d = startDay; d <= wk + 6; d++) {
      const wd = wday(d);
      // The gym is closed that day: easy cardio somewhere else, whatever the week still needs.
      let forced = wd === CLOSED_DAY && S.thuClosed ? "EASY" : null;
      if (d === t && forcedToday) forced = forcedToday;
      days.push({ dn: d, wd, forced });
    }
      const plan = days.length
      ? planDays({ days, liftsNeed, cardioNeed, maxRun, prevRun: substitute === "GYM_LIGHT" && forcedToday === "LIFT" ? 0 : todayRec ? (trainedToday ? prevRun + 1 : 0) : prevRun, intervalsOK, template: tpl, liftKinds })
      : [];
    return { days, plan };
  }
  let { days, plan } = runPlan(choiceForced);
  // Short sleep turns a lifting or interval day into easy cardio; the week is planned again around it.
  if (!todayRec && recovery.easyOnly && !recovery.blocked && choiceForced !== "REST" && (plan[0] === "LIFT" || plan[0] === "INTERVALS")) {
    reasons.push(plan[0] === "LIFT" ? "Under 6 hours of sleep: easy cardio today, the lift moves to another day." : "Under 6 hours of sleep: easy cardio instead of intervals.");
    ({ days, plan } = runPlan("EASY"));
  }

  // Name the lifts in order. A substitute session today (express, full body, room circuit)
  // does not use up the next session in the rotation.
  let li = 0;
  const planned = days.map((d, k) => {
    const type = plan[k];
    const entry = { date: isoOf(d.dn), type };
    if (type === "LIFT") entry.session = k === 0 && d.dn === t && substitute ? substitute : upcoming[li++];
    return entry;
  });

  // Today's card.
  let today;
  let todayPrescription;
  if (todayRec) today = { type: "DONE", done: todayRec, title: "Done for today" };
  else {
    const p0 = planned[0] && planned[0].date === todayISO ? planned[0] : { type: "REST" };
    today = { type: p0.type, session: p0.session };
    if (today.type === "LIFT" && today.session !== "TRAVEL") {
      const p = prescribe(today.session, history, { todayISO, phase, ramp, deload: del.deload, settings: S, recovery });
      todayPrescription = p;
      if (!p.plannedSets) { today = { type: recovery.blocked ? "REST" : "EASY" }; reasons.push("Lifting is paused for the areas you reported. Keep any movement comfortable and pain-free."); }
    }
  }

  // Why today looks like this.
  if (!todayRec) {
    const wd = wday(t);
    if (today.type === "LIFT") {
      if (ramp.active && ramp.tier.message) reasons.push(ramp.step === 0 ? ramp.tier.message : `Ramp after the break: session ${ramp.step + 1} of ${Math.max(1, ramp.tier.ramp)}.`);
      if (phase === 0) reasons.push(SESSIONS.INTRO.note);
      if (phase >= 1 && !ramp.active && tpl[wd] !== "LIFT" && !day.choice && liftsNeed > 0) reasons.push(`This week still needs ${liftsNeed === 1 ? "1 lift" : `${liftsNeed} lifts`}, so today is a lifting day.`);
    }
    if (today.type === "EASY" && tpl[wd] === "INTERVALS") {
      if (phase < 3) reasons.push("Intervals start in the full program (week 5 on).");
      else if (!S.intervalsCleared) reasons.push("Intervals stay off until you mark them cleared in Settings.");
      else if (cg.blocksIntervals) reasons.push("After a cardio break the first two sessions are easy.");
      else if (intervalsBlockedByRamp) reasons.push("No intervals during the ramp after a long break.");
    }
    const ran = day.choice || day.shortSleep ? 0 : prevRun;
    if (today.type !== "LIFT" && tpl[wd] === "LIFT" && liftsNeed > 0 && ran >= maxRun) {
      const nextLift = planned.find((x) => x.type === "LIFT");
      reasons.push(`${maxRun > 1 ? "You lifted the last two days" : "You lifted yesterday"}, so the muscles get a day.${nextLift ? ` The next lift is ${dn(nextLift.date) === t + 1 ? "tomorrow" : `on ${pretty(nextLift.date).split(" ")[0]}`}.` : ""}`);
    }
    if (today.type === "EASY" && wd === CLOSED_DAY && S.thuClosed && !day.choice) reasons.push("The gym is closed on Thursdays: walk, run-walk, cycle or swim.");
    if (today.type === "REST" && liftsNeed === 0 && cardioNeed === 0) reasons.push("The week's sessions are done. Walk, rest, or do the mobility flow.");
    if (del.deload && today.type === "LIFT") reasons.push("Deload week: half the sets at 3 reps in reserve. Record the three check numbers this week.");
  }

  // Keep the request separate from the result so the UI never labels an adjusted session
  // "hard" or suggests that a preference overrides the readiness check.
  let intensityRequest = null;
  if (day.choice === "hard") {
    let status = "accepted";
    let message = "Normal progressive lifting is available. Follow the prescribed sets, loads and reps in reserve.";
    if (todayRec) {
      status = "completed";
      message = "You already trained today. Record any extra work you completed; another hard session is not planned.";
    } else if (today.type !== "LIFT") {
      status = "blocked";
      message = "A hard gym day is not suitable today. Follow the adjusted plan below.";
    } else {
      const reducedItems = todayPrescription.blocks.flatMap(b => b.items).filter(i => i.hold);
      const sore = Object.values(recovery.levels).some(x => Number(x) >= 2);
      if (today.session === "GYM_LIGHT" || phase === 0 || ramp.active || del.deload || recovery.restricted || recovery.lowEnergy || recovery.pain.length || sore || reducedItems.length) {
        status = "adjusted";
        message = "Hard-day request adjusted: today's gym work stays within your current recovery limits.";
        if (recovery.restricted) reasons.push("An unresolved health restriction is active. Keep the reduced effort and excluded areas until clinician advice is recorded.");
        if (sore) reasons.push("Sore areas receive less work or are left out; a hard-day request does not restore their usual dose.");
        if (reducedItems.some(i => REC.exerciseReadiness(i.ex, recovery).recent)) reasons.push("Recently trained muscles keep reduced sets and effort today.");
      }
    }
    if (status === "accepted" && !recovery.checked) {
      status = "pending";
      message = "Complete today's readiness check to confirm whether normal progressive lifting is suitable.";
    }
    intensityRequest = { requested: "hard", status, message, reasons: [...new Set(reasons)] };
  }

  return {
    date: todayISO,
    phase,
    phaseInfo: ph,
    ramp,
    deload: del,
    cardioGap: cg,
    programWeek: programWeek(todayISO, S),
    targets,
    liftsDone: liftsDone + (trainedToday ? 1 : 0),
    cardioDone: cardioDone + (todayRec && REC.aerobicDose(todayRec.rec).equivalent >= 20 ? 1 : 0),
    today: { ...today, reasons },
    upcoming,
    week: weekStrip(history, todayISO, planned, wk, todayRec ? null : today),
    intervalsOK,
    recovery,
    aerobic,
    intensityRequest,
    warning: intensityRequest && ["adjusted", "blocked"].includes(intensityRequest.status)
      ? [intensityRequest.message, ...intensityRequest.reasons].join(" ")
      : recovery.blocked || (wantsLift && !todayRec && today.type !== "LIFT") ? reasons.join(" ") : null,
  };
}

// Keep forecast evidence aligned with what the runner would save, without inventing actual sets.
function projectedWorkout(p) {
  const planned = p.blocks.flatMap(b => b.items.map(i => ({ ex: i.ex, sets: i.sets, reps: i.reps, rir: i.rir ?? p.rir, hold: !!i.hold, optional: !!(b.optional || i.optional) })));
  return { recovery: !!p.recovery, deload: !!p.deload, ramp: p.ramp || null, rir: p.rirText,
    plannedSets: p.plannedSets, planned, sets: [] };
}

// The plan ahead, for peeking: each day as the planner would set it if every planned day before it
// were done as planned. A forecast, not a promise; tomorrow is re-planned from what really happened.
export function projectPlan(history, fromISO, settings, days = 28, firstDay = {}) {
  const hist = history.filter((r) => r.date <= fromISO);
  const out = [];
  for (let k = 0; k < days; k++) {
    const iso = addDays(fromISO, k);
    const plan = planToday(hist, iso, settings, k === 0 ? firstDay : {});
    const t = plan.today;
    const row = { date: iso, phase: plan.phase, deload: !!(plan.deload && plan.deload.deload), programWeek: plan.programWeek, ramp: k === 0 && plan.ramp && plan.ramp.active ? plan.ramp : null };
    if (t.type === "DONE") {
      const r = dayRecord(hist, iso);
      out.push({ ...row, type: r.type, session: r.session, done: true });
      continue;
    }
    out.push({ ...row, type: t.type, session: t.session });
    const base = { id: `proj-${iso}`, status: "done", date: iso, start: `${iso}T07:00:00`, projected: true };
    if (t.type === "LIFT") {
      const p = t.session === "TRAVEL"
        ? { plannedSets: TRAVEL.rounds * TRAVEL.items.length, blocks: [{ items: TRAVEL.items.map(i => ({ ex: i.ex, sets: TRAVEL.rounds })) }] }
        : prescribe(t.session, hist, { todayISO: iso, phase: plan.phase, ramp: plan.ramp, deload: plan.deload?.deload, settings, recovery: plan.recovery });
      hist.push({ ...base, kind: t.session === "TRAVEL" ? "travel" : "lift", session: t.session, ...projectedWorkout(p) });
    }
    else if (t.type === "EASY" || t.type === "INTERVALS") hist.push({ ...base, kind: "cardio", mode: t.type === "INTERVALS" ? "intervals" : "easy", minutes: 40 });
  }
  return out;
}

function weekStrip(history, todayISO, planned, wk, todayOverride) {
  const t = dn(todayISO);
  const out = [];
  for (let d = wk; d <= wk + 6; d++) {
    const iso = isoOf(d);
    const rec = dayRecord(history, iso);
    const p = planned.find((x) => x.date === iso);
    const e = { date: iso, day: dayName(d), isToday: d === t };
    if (rec) Object.assign(e, { status: "done", type: rec.type, session: rec.session });
    else if (d < t) Object.assign(e, { status: "past", type: "REST" });
    else if (p) Object.assign(e, { status: d === t ? "today" : "planned", type: d === t && todayOverride ? todayOverride.type : p.type, session: d === t && todayOverride ? todayOverride.session : p.session });
    else Object.assign(e, { status: "planned", type: "REST" });
    out.push(e);
  }
  return out;
}

export function pretty(iso) {
  const d = dn(iso);
  const date = new Date(d * 864e5);
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const long = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  return `${long[wday(d)]} ${date.getUTCDate()} ${months[date.getUTCMonth()]}`;
}

// ---------- Prescription ----------

// What to lift: the rules live in load.js (units, the weights his gym has, double progression).
export function suggestLoad(exId, history, range, ctx) {
  return L.recommend(exId, history, range, { ...ctx, settings: settingsWithDefaults(ctx.settings) });
}

// ---------- What today earns ----------
// Where each exercise comes back: its next session in the forecast, with the rep range and the reps
// left that session asks for. A deload only repeats the weights, so the search goes past it. A test day
// sets the weights anew, so nothing is promised across one (null). Returns { exId: { date, reps, rir } }.
export function nextSlots(history, rec, settings, days = 16) {
  const others = history.filter((r) => r.id !== rec.id);
  // A session still running counts as done: that is what the promise is for.
  const forecast = rec.plan ? projectedWorkout(rec.plan) : { planned: rec.planned || [], plannedSets: rec.plannedSets, sets: [] };
  const now = [...others, isDone(rec) ? rec : { ...rec, ...forecast, recovery: !!(rec.recovery || forecast.recovery), status: "done", projected: true }];
  const out = {};
  for (const d of projectPlan(now, rec.date, settings, days)) {
    if (d.date <= rec.date || d.type !== "LIFT" || d.deload || !SESSIONS[d.session]) continue;
    const p = prescribe(d.session, now, { todayISO: d.date, phase: d.phase, settings });
    for (const it of p.blocks.flatMap((x) => x.items)) if (!(it.ex in out)) out[it.ex] = p.test ? null : { date: d.date, reps: it.reps, rir: it.rir ?? p.rir };
  }
  return out;
}

// The weight the app will give at an exercise's next session, from the sets done by then.
const nextWeight = (history, rec, exId, slot, settings) => suggestLoad(exId, [...history.filter((r) => r.id !== rec.id), rec], slot.reps, { todayISO: slot.date, settings, rir: slot.rir });

// What the app would give next time for an exercise of a running session, if its sets still to do went
// for `reps` each (left out: only once they are all done). It asks the real rule for the real next
// session, so the screen never promises a weight that session would not give.
export function nextAfter(history, rec, bi, ii, { reps, settings, slots } = {}) {
  const it = rec.plan.blocks[bi].items[ii];
  const slot = (slots || nextSlots(history, rec, settings))[it.ex];
  const here = rec.sets.filter((x) => x.b === bi && x.i === ii && x.ex === it.ex);
  if (!slot || !here.length || (reps === undefined && here.some((x) => !x.done))) return null;
  const sets = here.map((x) => (x.done ? x : { ...x, r: reps, rir: it.rir ?? rec.plan.rir, done: true }));
  const now = { ...rec, status: "done", sets, planned: [{ ex: it.ex, sets: it.sets, reps: it.reps, w: it.targets && it.targets[0] ? it.targets[0].w : null }] };
  return nextWeight(history, now, it.ex, slot, settings);
}

// No next weight to earn: on a test day, in a deload, on the way back from a break, in the room circuit.
export const canUnlock = (rec, b) => !(b.type === "circuit" || rec.plan.test || rec.deload || rec.recovery || (rec.ramp && rec.ramp.tier !== "short"));

// "12 on both sets unlocks 75 kg": the reps on every set still to do that earn the next weight, for as
// long as today can still earn it. Returns { reps, w, left, all } or null.
export function unlockOf(history, rec, bi, ii, settings, slots = nextSlots(history, rec, settings)) {
  const b = rec.plan.blocks[bi];
  const it = b.items[ii];
  const slot = slots[it.ex];
  if (!slot || !canUnlock(rec, b) || it.hold || (it.unit || "reps") !== "reps") return null;
  const here = rec.sets.filter((x) => x.b === bi && x.i === ii && x.ex === it.ex);
  const left = here.filter((x) => !x.done).length;
  if (!left) return null;
  // The top of next time's range, and 2 more before a big jump. Never fewer than today asks for.
  const least = Math.max(...here.filter((x) => !x.done).map((x) => x.r || 0), it.reps[0]);
  for (const reps of [...new Set([slot.reps[1], slot.reps[1] + PROGRESSION.bigJumpExtra].map((r) => Math.max(r, least)))]) {
    const n = nextAfter(history, rec, bi, ii, { reps, settings, slots });
    if (n && n.basis === "up") return { reps, w: n.w, left, all: here.length };
  }
  return null;
}

// What a finished session earned: every exercise whose weight goes up at its next session, or, after a
// test day, the weights the test gave. Returns [{ ex, date, w, from, basis, ... }].
export function earnedBy(history, rec, settings) {
  if (rec.kind !== "lift" || rec.deload || rec.recovery || !rec.sets) return [];
  const slots = nextSlots(history, rec, settings);
  const test = rec.session === "TEST";
  const done = [...new Set((rec.planned || []).map((p) => p.ex))].filter((ex) => slots[ex] && EXERCISES[ex] && rec.sets.some((s) => s.ex === ex && s.done));
  return done.map((ex) => ({ ex, date: slots[ex].date, ...nextWeight(history, rec, ex, slots[ex], settings) })).filter((x) => x.basis === (test ? "fromTest" : "up"));
}

function setsFor(item, sessionId, phase, ramp, deload) {
  let n = item.sets;
  if (phase === 2 && ROTATION.includes(sessionId)) n = item.p2 ?? 2;
  if (ramp && ramp.active && ramp.tier.ramp > 0) {
    if (ramp.tier.sets === "minus1" && n >= 3) n -= 1;
    if (ramp.tier.sets === "half") n = Math.ceil(n / 2);
  }
  if (deload) n = Math.ceil(n / 2);
  return n;
}

export function rirFor(sessionId, phase, ramp, deload) {
  if (sessionId === "TEST") return { rir: 2, text: "2" };
  if (sessionId === "GYM_LIGHT") return { rir: 4, text: "4 or more" };
  if (sessionId === "INTRO" || phase === 0) return { rir: 4, text: "4-5" };
  let rir = PHASES[phase].rir;
  let text = PHASES[phase].rirText || String(rir);
  if (ramp && ramp.active) {
    if (ramp.tier.rir === "+1") (rir = rir + 1), (text = String(rir));
    else if (typeof ramp.tier.rir === "number") (rir = ramp.tier.rir), (text = String(rir));
  }
  if (deload) (rir = 3), (text = "3");
  return { rir, text };
}

export function prescribe(sessionId, history, ctx) {
  const S = settingsWithDefaults(ctx.settings);
  const session = SESSIONS[sessionId];
  if (!session) throw new Error(`Unknown session ${sessionId}`);
  const phase = sessionId === "INTRO" ? 0 : ctx.phase;
  const ramp = ctx.ramp && ctx.ramp.active ? ctx.ramp : null;
  const recovery = ctx.recovery || REC.readiness(history, ctx.todayISO, S, ctx.day);
  const effort = rirFor(sessionId, phase, ramp, ctx.deload);
  const rir = Math.max(effort.rir, recovery.restricted || recovery.fatigue.active ? 3 : 0);
  const text = rir > effort.rir ? String(rir) : effort.text;
  const blocks = [];
  let firstCompound = true;
  session.blocks.forEach((b, bi) => {
    if (b.minPhase && phase < b.minPhase) return;
    if (b.extra && phase <= 1) return;
    if (recovery.easyOnly) return;
    if (b.needs === "neck" && (!REC.clearance(S, "neck", ctx.todayISO) || !S.neckCleared)) return;
    const raw = b.pair ? b.pair : [b];
    if (raw.some(i => exInfo(i.ex).kind === "plyo") && (!REC.clearance(S, "intense", ctx.todayISO) || ctx.deload)) return;
    if (raw.every((i) => exInfo(i.ex).kind === "plyo") && ramp && !ramp.tier.jumps) return;
    const items = raw.map((item) => {
      let id = S.swaps[item.ex] && EXERCISES[S.swaps[item.ex]] ? S.swaps[item.ex] : item.ex;
      if (item.ex === "push_up" && id === "push_up") id = pushupStage(history, ctx.todayISO);
      const E = exInfo(id);
      const ready = REC.exerciseReadiness(id, recovery, { light: sessionId === "GYM_LIGHT" });
      if (ready.omit) return null;
      const baseSets = setsFor(item, sessionId, phase, ramp, ctx.deload);
      const sets = ready.reduce && !ctx.deload && sessionId !== "GYM_LIGHT" ? Math.max(1, Math.ceil(baseSets / 2)) : baseSets;
      const own = Math.max(item.rir || 0, ready.reduce ? 3 : 0, rir);
      const hold = sessionId === "GYM_LIGHT" || ready.reduce;
      const sug = suggestLoad(id, history, item.reps, { ...ctx, ramp, rir: own, hold, test: !!session.test, settings: S });
      const targets = Array.from({ length: sets }, (_, k) => ({
        w: sug.w,
        r: sug.perSet && sug.perSet[k] !== undefined ? sug.perSet[k] : sug.reps,
      }));
      let warm = [];
      // Lighter sets before the first sets of a compound lift, on his own grid. None for a first guess:
      // the guess is light already.
      if (E.kind === "compound" && ["db", "machine", "cable", "barbell"].includes(E.load) && sug.w && sug.basis !== "new") {
        const u = L.unitOf(id, S);
        const grid = L.gridFor(id, history, S, u);
        const v = L.toU(sug.w, u);
        if (grid.step && v >= grid.step * 3) {
          const low = E.load === "barbell" ? (u === "lb" ? 45 : 20) : grid.base || grid.step;
          const ramps = firstCompound ? [[0.5, 8], [0.75, 4]] : [[0.6, 5]];
          warm = ramps.map(([f, r]) => ({ w: L.fromU(Math.max(low, L.snap(v * f, grid, "down")), u), r })).filter((x) => x.w < sug.w);
        }
      }
      if (E.kind === "compound") firstCompound = false;
      return { ex: id, base: item.ex, note: item.note || E.note || undefined, swapped: id !== item.ex, name: E.name, short: E.short, kind: E.kind, load: E.load, unit: E.unit, perSide: E.perSide, sets, reps: item.reps, rir: own, hold, suggestion: sug, targets, warm };
    }).filter(Boolean);
    if (items.length) blocks.push({ index: bi, type: items.length > 1 ? "pair" : "single", rest: b.rest, optional: !!b.optional, items });
  });
  const plannedSets = blocks.filter((b) => !b.optional).reduce((n, b) => n + b.items.reduce((m, i) => m + i.sets, 0), 0);
  const warmup = warmupFor(session.kind, S.warm).filter(x => !REC.exerciseReadiness(x.ex, recovery).omit && (sessionId !== "GYM_LIGHT" || x.slot === "machine"));
  return {
    id: sessionId,
    name: session.name,
    focus: session.focus,
    kind: session.kind,
    minutes: estimateMinutes({ warmup, blocks }, history),
    rir,
    rirText: text,
    note: session.note || null,
    test: !!session.test,
    warmup,
    blocks,
    plannedSets,
    phase,
    deload: !!ctx.deload,
    ramp: ramp ? { tier: ramp.tier.id, step: ramp.step } : null,
    recovery: sessionId === "GYM_LIGHT" || recovery.restricted || recovery.fatigue.active,
    readiness: recovery,
  };
}

export function pushupStage(history, todayISO) {
  const prior = lifts(history).filter(r => r.date < todayISO && !r.recovery && !r.deload);
  const floor = prior.filter(r => workingSets(r).some(s => s.ex === "push_up")).slice(-2);
  if (floor.length && !(floor.length === 2 && floor.every(r => workingSets(r).filter(s => s.ex === "push_up").every(s => s.r < 6)))) return "push_up";
  const incline = prior.filter(r => workingSets(r).some(s => s.ex === "incline_push_up")).slice(-2);
  return incline.length === 2 && incline.every(r => {
    const sets = workingSets(r).filter(s => s.ex === "incline_push_up");
    return sets.length >= 2 && sets.every(s => s.r >= 12 && Number.isFinite(s.rir) && s.rir >= 3);
  }) && !floor.length ? "push_up" : "incline_push_up";
}

// ---------- How long a session takes ----------
// Reps at 3 seconds each (both sides where it is one at a time), the rests, a minute to walk to and
// set up each exercise, the lighter sets and the warm-up. Then his own pace: how long his last sessions
// really took against the same sum, once there are two to go by (held between 0.85 and 1.3).
const TIME = { rep: 3, setup: 60, warmSet: 75, machine: 300, move: 45, plyoRep: 4, metre: 1 };
function blockSeconds(b, sets = Math.max(...b.items.map((i) => i.sets))) {
  let s = TIME.setup + (b.rest || 0) * sets;
  for (const it of b.items) {
    const one = it.unit === "sec" ? it.reps[1] : it.unit === "m" ? it.reps[1] * TIME.metre : it.reps[1] * (it.kind === "plyo" ? TIME.plyoRep : TIME.rep);
    s += it.sets * one * (it.perSide ? 2 : 1) + (it.warm ? it.warm.length : 0) * TIME.warmSet;
  }
  return s;
}
export function plainMinutes(p) {
  const main = p.blocks.filter((b) => !b.optional);
  const warm = (p.warmup || []).reduce((s, x) => s + (x.sec || TIME.move), 0);
  const lastRest = main.length ? main[main.length - 1].rest || 0 : 0;
  return (warm + main.reduce((s, b) => s + blockSeconds(b), 0) - lastRest) / 60;
}
export function paceOf(history) {
  const r = lifts(history || [])
    .filter((x) => x.estMin > 0 && x.minutes > 0 && plannedShare(x) >= 0.9)
    .slice(-5)
    .map((x) => x.minutes / x.estMin)
    .sort((a, b) => a - b);
  return r.length < 2 ? 1 : Math.max(0.85, Math.min(1.3, r[Math.floor((r.length - 1) / 2)]));
}
export const estimateMinutes = (p, history) => Math.round((plainMinutes(p) * paceOf(history)) / 5) * 5;

export const gymClosed = (iso, settings = {}) => settings.thuClosed !== false && wday(dn(iso)) === CLOSED_DAY;

export function cardioFor(type, phase, todayISO, settings = {}, history = [], day = {}) {
  const S = settingsWithDefaults(settings);
  if (type === "INTERVALS") return { mode: "intervals", ...CARDIO.INTERVALS, minutes: Math.round(CARDIO.INTERVALS.steps.reduce((s, x) => s + x.sec, 0) / 60) };
  const recovery = REC.readiness(history, todayISO, S, day);
  const [lo, hi] = recovery.easyOnly ? [10,20] : CARDIO.EASY.minutes[phase] || CARDIO.EASY.minutes[2];
  const aerobic = REC.aerobicWeek(history, todayISO, phase);
  const minutes = Math.min(hi, Math.max(lo, Math.ceil(aerobic.remaining / 3 / 5) * 5));
  const outside = gymClosed(todayISO, S);
  const machines = (outside ? CARDIO.EASY.outside : CARDIO.EASY.machines).filter((m) => (m !== "run_walk" || todayISO >= DATES.runWalkFrom) && !REC.exerciseReadiness(m, recovery).omit);
  return { mode: "easy", outside, name: CARDIO.EASY.name, minutes, range: [lo, hi], machines, talk: CARDIO.EASY.talk, hr: hrZones(S), aerobic };
}

export function hrZones(settings = {}) {
  const age = settings.age || 29;
  const max = Math.round(208 - 0.7 * age); // Tanaka 2001
  return { max, easy: [Math.round(max * 0.64), Math.round(max * 0.74)], hard: [Math.round(max * 0.85), Math.round(max * 0.95)] };
}

// ---------- Personal records ----------

export function checkPR(exId, set, history, sessionSets, ctx) {
  return L.checkPR(exId, set, history, sessionSets, { ...ctx, settings: settingsWithDefaults(ctx.settings) });
}

// ---------- Weekly muscle meter ----------

export function weekTargets(phase, deload, settings = {}, todayISO = new Date().toISOString().slice(0, 10)) {
  const ids = phase <= 1 ? ["FB", "FB", "FB"] : ROTATION;
  const out = {};
  for (const id of ids) {
    const p = prescribe(id, [], { todayISO, phase: Math.max(1, phase), deload, settings });
    for (const b of p.blocks) if (!b.optional) for (const i of b.items) {
      const g = exInfo(i.ex).group;
      if (GROUPS[g]) out[g] = (out[g] || 0) + i.sets;
    }
  }
  return out;
}

export function weekDone(history, todayISO) {
  const first = isoOf(weekStart(dn(todayISO)));
  const end = addDays(first, 6);
  const out = {};
  for (const r of history) {
    if (!isDone(r) && r.status !== "active") continue;
    if (r.date < first || r.date > end || !(r.kind === "lift" || r.kind === "travel")) continue;
    for (const s of workingSets(r)) {
      const g = EXERCISES[s.ex] && EXERCISES[s.ex].group;
      if (GROUPS[g]) out[g] = (out[g] || 0) + 1;
    }
  }
  return out;
}
