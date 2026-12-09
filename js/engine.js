// The decision engine: given the log and today's date, what is today, and how hard.
// Pure functions, no DOM, no storage: the app and the coach's report tool both use it.

import { SESSIONS, ROTATION, PHASES, TEMPLATE, WEEK_TARGETS, DATES, CARDIO, WARMUP } from "./program.js";
import { EXERCISES, STEPS, GROUPS, ex as exInfo } from "./exercises.js";
import { GAP_TIERS, CARDIO_GAP, DELOAD, PROGRESSION, ROTATION_MIN_SHARE } from "./rules.js";

// ---------- Dates (whole days; ISO weekday 1 = Monday) ----------

export const dn = (iso) => {
  const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 864e5);
};
export const isoOf = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
export const wday = (n) => ((((n + 3) % 7) + 7) % 7) + 1;
export const mondayOf = (n) => n - (wday(n) - 1);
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
  return history.filter((r) => isDone(r) && r.kind === "lift" && r.date <= untilISO).sort(byTime);
}
function cardios(history, untilISO = "9999-12-31") {
  return history.filter((r) => isDone(r) && CARDIO_KINDS.has(r.kind) && r.date <= untilISO).sort(byTime);
}
function uniqueDays(list) {
  return [...new Set(list.map((r) => r.date))].sort();
}
function plannedShare(rec) {
  const done = workingSets(rec).filter((s) => !s.opt).length;
  if (!rec.plannedSets) return 1;
  return done / rec.plannedSets;
}

export function settingsWithDefaults(s = {}) {
  return {
    ...s,
    steps: { ...STEPS, ...(s.steps || {}) },
    bodyweight: s.bodyweight || 95,
    age: s.age || 29,
    intervalsCleared: !!s.intervalsCleared,
    week1: s.week1 || DATES.week1,
    intro: s.intro || DATES.intro,
    sundayRest: s.sundayRest !== false,
    minPhase: s.minPhase || 0,
    swaps: s.swaps || {},
  };
}

// ---------- Phase ----------
// Phase 0: the first (light) session. Phase 1: full body until 5 sessions and 11 days.
// Phase 2: upper/lower at reduced sets until 7 sessions and 12 days. Phase 3: the full program.
// A break longer than the restart tier sends the program back to phase 1.

const RESTART_TIER = GAP_TIERS.find((t) => t.restart);

export function phaseState(history, todayISO, settings = {}) {
  const S = settingsWithDefaults(settings);
  const days = uniqueDays(lifts(history, todayISO));
  let phase = 0;
  let phaseStart = null;
  let count = 0;
  let prev = null;
  let restartedAt = null;
  let pending = null; // a phase earned mid-week starts on the next Monday, so each week stays one shape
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
      pending = { phase: phase + 1, from: mondayOf(d) + 7 };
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
  return Math.floor((mondayOf(dn(todayISO)) - mondayOf(dn(S.week1))) / 7) + 1;
}

export function deloadState(history, todayISO, settings = {}, phase = 3) {
  const week = programWeek(todayISO, settings);
  const scheduled = week >= DELOAD.every && week % DELOAD.every === 0;
  if (!scheduled) return { week, deload: false, scheduled: false };
  if (phase < 3) return { week, deload: false, scheduled: true, skipped: "ramp" };
  // Judge from the Monday of the deload week so the answer holds all week.
  const mon = mondayOf(dn(todayISO));
  const days = uniqueDays(lifts(history)).map(dn).filter((d) => d < mon);
  const from = mon - DELOAD.lookback;
  let longest = 0;
  for (let i = 1; i < days.length; i++) if (days[i] >= from) longest = Math.max(longest, days[i] - days[i - 1]);
  if (days.length) longest = Math.max(longest, mon - days[days.length - 1]);
  if (longest >= DELOAD.skipIfBreak) return { week, deload: false, scheduled: true, skipped: "break" };
  return { week, deload: true, scheduled: true };
}

// ---------- Rotation ----------

export function nextLiftSessions(history, todayISO, phase, count = 4) {
  if (phase === 0) return ["INTRO", ...Array(count - 1).fill("FB")];
  if (phase === 1) return Array(count).fill("FB");
  const past = lifts(history)
    .filter((r) => r.date < todayISO || (r.date === todayISO && isDone(r)))
    .filter((r) => ROTATION.includes(r.session) && plannedShare(r) >= ROTATION_MIN_SHARE);
  const last = past.length ? past[past.length - 1].session : null;
  let i = last ? (ROTATION.indexOf(last) + 1) % ROTATION.length : 0;
  const out = [];
  for (let k = 0; k < count; k++) out.push(ROTATION[(i + k) % ROTATION.length]);
  return out;
}

// ---------- Week planner ----------
// Brute force over the days left in the week (at most 4^7 plans): lifts first, then cardio,
// respecting the limits on consecutive lifting days, preferring the weekly template.

export function dayRecord(history, iso) {
  const list = history.filter((r) => isDone(r) && r.date === iso && TRAINING_KINDS.has(r.kind));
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
    else if (!d.available) options = ["REST"];
    else options = ["LIFT", "EASY", ...(intervalsOK ? ["INTERVALS"] : []), "REST"];
    for (const t of options) {
      if (t === "LIFT" && run >= maxRun && !d.forced) continue;
      cur[k] = t;
      rec(k + 1, t === "LIFT" ? run + 1 : 0);
    }
  }
  rec(0, prevRun);
  return best || days.map(() => "REST");
}

// ---------- Today ----------
// day: today's own choices { shortSleep, trainSunday, choice: 'rest'|'cardio'|'lift'|'express'|'travel'|'fullbody' }

export function planToday(history, todayISO, settings = {}, day = {}) {
  const S = settingsWithDefaults(settings);
  const t = dn(todayISO);
  const reasons = [];
  const ph = phaseState(history, todayISO, S);
  const phase = ph.phase;
  const ramp = rampState(history, todayISO);
  const del = deloadState(history, todayISO, S, phase);
  const cg = cardioGapState(history, todayISO);
  const mon = mondayOf(t);

  // Pre-start: before the intro date with nothing logged (unless he chose to start now).
  if (phase === 0 && todayISO < S.intro && !ph.totalLifts && !day.choice) {
    return {
      date: todayISO,
      phase,
      pre: true,
      today: { type: "PRE", title: "Not yet", reasons: [`The program starts on ${pretty(S.intro)} with a light 30-minute session.`] },
      week: weekStrip(history, todayISO, dn(S.intro) <= mon + 6 ? [{ date: S.intro, type: "LIFT", session: "INTRO" }] : [], mon),
      ramp,
      deload: del,
      programWeek: programWeek(todayISO, S),
    };
  }

  // The first session's week (before program week 1) holds just that session.
  const introWeek = phase === 0 || programWeek(todayISO, S) <= 0;
  const targets = introWeek ? { lifts: 1, cardio: 0 } : WEEK_TARGETS[Math.max(1, phase)];
  const past = [];
  for (let d = mon; d < t; d++) past.push(dayRecord(history, isoOf(d)));
  const liftsDone = past.filter((p) => p && (p.type === "LIFT" || p.type === "TRAVEL")).length;
  const cardioDone = past.filter((p) => p && ["EASY", "INTERVALS", "OTHER"].includes(p.type)).length;
  const todayRec = dayRecord(history, todayISO);
  const intervalsDone = past.some((p) => p && p.type === "INTERVALS") || !!(todayRec && todayRec.type === "INTERVALS");

  let prevRun = 0;
  for (let d = t - 1; d >= t - 3; d--) {
    const r = dayRecord(history, isoOf(d));
    if (r && (r.type === "LIFT" || r.type === "TRAVEL")) prevRun++;
    else break;
  }
  const maxRun = phase <= 1 ? 1 : 2;
  const intervalsBlockedByRamp = ramp.active && !ramp.tier.intervals;
  const intervalsOK = phase >= 3 && S.intervalsCleared && !intervalsDone && !cg.blocksIntervals && !intervalsBlockedByRamp;

  const upcoming = nextLiftSessions(history, todayISO, phase, 5);
  const liftKinds = upcoming.map((id) => SESSIONS[id].kind);

  // Days left to plan: today (unless already trained) to Sunday.
  const trainedToday = todayRec && (todayRec.type === "LIFT" || todayRec.type === "TRAVEL");
  const liftsNeed = Math.max(0, targets.lifts - liftsDone - (trainedToday ? 1 : 0));
  const cardioNeed = Math.max(0, targets.cardio - cardioDone - (todayRec && ["EASY", "INTERVALS", "OTHER"].includes(todayRec.type) ? 1 : 0));
  const tpl = TEMPLATE[Math.max(1, phase)];
  const startDay = todayRec ? t + 1 : t;
  const choiceForced = { rest: "REST", cardio: "EASY", lift: "LIFT", express: "LIFT", travel: "LIFT", fullbody: "LIFT" }[day.choice] || null;
  function runPlan(forcedToday) {
    const days = [];
    for (let d = startDay; d <= mon + 6; d++) {
      const wd = wday(d);
      let available = !(wd === 7 && S.sundayRest);
      let forced = null;
      if (d === t) {
        if (wd === 7 && day.trainSunday) available = true;
        forced = forcedToday;
      }
      days.push({ dn: d, wd, available, forced });
    }
    const plan = days.length
      ? planDays({ days, liftsNeed, cardioNeed, maxRun, prevRun: todayRec ? (trainedToday ? prevRun + 1 : 0) : prevRun, intervalsOK, template: tpl, liftKinds })
      : [];
    return { days, plan };
  }
  let { days, plan } = runPlan(choiceForced);
  // Short sleep turns a lifting or interval day into easy cardio; the week is planned again around it.
  if (!todayRec && day.shortSleep && !choiceForced && (plan[0] === "LIFT" || plan[0] === "INTERVALS")) {
    reasons.push(plan[0] === "LIFT" ? "Under 6 hours of sleep: easy cardio today, the lift moves to another day." : "Under 6 hours of sleep: easy cardio instead of intervals.");
    ({ days, plan } = runPlan("EASY"));
  }

  // Name the lifts in order. A substitute session today (express, full body, room circuit)
  // does not use up the next session in the rotation.
  const substitute = !todayRec ? { express: "EXPRESS", fullbody: "FB", travel: "TRAVEL" }[day.choice] : null;
  let li = 0;
  const planned = days.map((d, k) => {
    const type = plan[k];
    const entry = { date: isoOf(d.dn), type };
    if (type === "LIFT") entry.session = k === 0 && d.dn === t && substitute ? substitute : upcoming[li++];
    return entry;
  });

  // Today's card.
  let today;
  if (todayRec) today = { type: "DONE", done: todayRec, title: "Done for today" };
  else {
    const p0 = planned[0] && planned[0].date === todayISO ? planned[0] : { type: "REST" };
    today = { type: p0.type, session: p0.session };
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
    if (today.type === "REST" && wd !== 7 && liftsNeed === 0 && cardioNeed === 0) reasons.push("The week's sessions are done. Walk, rest, or do the mobility flow.");
    if (del.deload && today.type === "LIFT") reasons.push("Deload week: half the sets at 3 reps in reserve. Record the three check numbers this week.");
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
    liftsDone: liftsDone + (todayRec && (todayRec.type === "LIFT" || todayRec.type === "TRAVEL") ? 1 : 0),
    cardioDone: cardioDone + (todayRec && ["EASY", "INTERVALS", "OTHER"].includes(todayRec.type) ? 1 : 0),
    today: { ...today, reasons },
    upcoming,
    week: weekStrip(history, todayISO, planned, mon, todayRec ? null : today),
    intervalsOK,
  };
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
    if (t.type === "LIFT") hist.push({ ...base, kind: t.session === "TRAVEL" ? "travel" : "lift", session: t.session, sets: [] });
    else if (t.type === "EASY" || t.type === "INTERVALS") hist.push({ ...base, kind: "cardio", mode: t.type === "INTERVALS" ? "intervals" : "easy", minutes: 40 });
  }
  return out;
}

function weekStrip(history, todayISO, planned, mon, todayOverride) {
  const t = dn(todayISO);
  const out = [];
  for (let d = mon; d <= mon + 6; d++) {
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

export function exerciseHistory(history, exId, beforeISO) {
  return history
    .filter((r) => isDone(r) && r.kind === "lift" && r.date < beforeISO)
    .sort(byTime)
    .reverse()
    .map((r) => ({ date: r.date, id: r.id, deload: !!r.deload, sets: workingSets(r).filter((s) => s.ex === exId) }))
    .filter((x) => x.sets.length);
}

const roundTo = (x, step) => (step ? Math.round(x / step) * step : x);
const floorTo = (x, step) => (step ? Math.floor(x / step + 1e-9) * step : x);
const ceilTo = (x, step) => (step ? Math.ceil(x / step - 1e-9) * step : x);
const clean = (x) => (x === null || x === undefined ? x : Math.round(x * 100) / 100);

function mainWeight(sets) {
  const counts = new Map();
  for (const s of sets) counts.set(s.w ?? 0, (counts.get(s.w ?? 0) || 0) + 1);
  let best = sets[0].w ?? 0;
  let n = 0;
  for (const [w, c] of counts) if (c > n || (c === n && w > best)) (best = w), (n = c);
  return best;
}

export function suggestLoad(exId, history, range, ctx) {
  const E = exInfo(exId);
  const S = settingsWithDefaults(ctx.settings);
  const step = S.steps[E.load] ?? 0;
  const [lo, hi] = range;
  const past = exerciseHistory(history, exId, ctx.todayISO);
  const weighted = !["none"].includes(E.load);
  if (!past.length) return { w: null, reps: lo, basis: "new" };
  // A deload session repeats the weights with reps left in reserve on purpose: progression reads past it.
  const normal = past.filter((p) => !p.deload);
  const last = normal[0] || past[0];
  const W = mainWeight(last.sets);
  const lastReps = last.sets.map((s) => s.r);

  // Ramp after a break: a share of the last weights from before the break.
  // An exercise first done during the ramp has no reference and progresses normally.
  const ref = ctx.ramp && ctx.ramp.active ? past.find((p) => p.date <= ctx.ramp.lastBefore) : null;
  if (ctx.ramp && ctx.ramp.active && ref) {
    const tier = ctx.ramp.tier;
    const refW = mainWeight(ref.sets);
    const factor = tier.load[Math.min(ctx.ramp.step, tier.load.length - 1)];
    if (factor < 1 && weighted && step) {
      let w;
      if (E.load === "assist") {
        const eff = S.bodyweight - refW;
        w = Math.max(0, ceilTo(S.bodyweight - eff * factor, step));
      } else w = Math.max(step || 0, floorTo(refW * factor, step));
      return { w: clean(w), reps: lo, basis: "ramp", factor };
    }
    if (tier.id === "short") return { w: clean(W), reps: Math.min(hi, Math.max(lo, lastReps[0] || lo)), basis: "hold" };
  }
  if (ctx.deload) return { w: clean(W), reps: lo, basis: "deload" };
  if (!weighted || step === 0) {
    const allTop = lastReps.every((r) => r >= hi);
    return { w: clean(W), reps: allTop ? hi : Math.min(hi, (lastReps[0] || lo) + 1), perSet: lastReps.map((r) => Math.min(hi, r + 1)), basis: allTop ? "top" : "repeat" };
  }
  const sameW = last.sets.every((s) => (s.w ?? 0) === W);
  const allTop = last.sets.every((s) => s.r >= hi);
  if (sameW && allTop && E.load === "assist" && W <= 0) return { w: 0, reps: hi, basis: "top" };
  if (sameW && allTop) {
    const jump = last.sets.every((s) => s.r >= hi + 4) ? 2 : 1;
    const w = E.load === "assist" ? Math.max(0, W - step * jump) : W + step * jump;
    return { w: clean(w), reps: lo, basis: "up", from: W };
  }
  const below = (p) => p.sets.every((s) => s.r < lo) && mainWeight(p.sets) === W;
  if (normal.length >= PROGRESSION.dropAfterMisses && normal.slice(0, PROGRESSION.dropAfterMisses).every(below)) {
    const w = E.load === "assist" ? W + step : Math.max(step, floorTo(W * PROGRESSION.dropFactor, step));
    return { w: clean(w), reps: lo, basis: "down", from: W };
  }
  return { w: clean(W), reps: Math.min(hi, Math.max(lo, (lastReps[0] || lo) + 1)), perSet: lastReps.map((r) => Math.min(hi, Math.max(lo, r + 1))), basis: "repeat" };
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
  const { rir, text } = rirFor(sessionId, phase, ramp, ctx.deload);
  const blocks = [];
  let firstCompound = true;
  session.blocks.forEach((b, bi) => {
    if (b.minPhase && phase < b.minPhase) return;
    if (b.extra && phase <= 1) return;
    const raw = b.pair ? b.pair : [b];
    if (raw.every((i) => exInfo(i.ex).kind === "plyo") && ramp && !ramp.tier.jumps) return;
    const items = raw.map((item) => {
      const id = S.swaps[item.ex] && EXERCISES[S.swaps[item.ex]] ? S.swaps[item.ex] : item.ex;
      const E = exInfo(id);
      const sets = setsFor(item, sessionId, phase, ramp, ctx.deload);
      const sug = suggestLoad(id, history, item.reps, { ...ctx, ramp, settings: S });
      const targets = Array.from({ length: sets }, (_, k) => ({
        w: sug.w,
        r: sug.perSet && sug.perSet[k] !== undefined ? sug.perSet[k] : sug.reps,
      }));
      let warm = [];
      const step = S.steps[E.load] || 0;
      if (E.kind === "compound" && ["db", "machine", "cable", "barbell"].includes(E.load) && sug.w && step && sug.w >= step * 3) {
        const ramps = firstCompound ? [[0.5, 8], [0.75, 4]] : [[0.6, 5]];
        warm = ramps.map(([f, r]) => ({ w: clean(Math.max(step, floorTo(sug.w * f, step))), r }));
      }
      if (E.kind === "compound") firstCompound = false;
      return { ex: id, base: item.ex, swapped: id !== item.ex, name: E.name, short: E.short, kind: E.kind, load: E.load, unit: E.unit, perSide: E.perSide, sets, reps: item.reps, suggestion: sug, targets, warm };
    });
    blocks.push({ index: bi, type: b.pair ? "pair" : "single", rest: b.rest, optional: !!b.optional, items });
  });
  const plannedSets = blocks.filter((b) => !b.optional).reduce((n, b) => n + b.items.reduce((m, i) => m + i.sets, 0), 0);
  return {
    id: sessionId,
    name: session.name,
    focus: session.focus,
    kind: session.kind,
    minutes: session.minutes,
    rir,
    rirText: text,
    note: session.note || null,
    warmup: WARMUP[session.kind] || WARMUP.full,
    blocks,
    plannedSets,
    phase,
    deload: !!ctx.deload,
    ramp: ramp ? { tier: ramp.tier.id, step: ramp.step } : null,
  };
}

export function cardioFor(type, phase, todayISO, settings = {}) {
  const S = settingsWithDefaults(settings);
  if (type === "INTERVALS") return { mode: "intervals", ...CARDIO.INTERVALS, minutes: Math.round(CARDIO.INTERVALS.steps.reduce((s, x) => s + x.sec, 0) / 60) };
  const [lo, hi] = CARDIO.EASY.minutes[phase] || CARDIO.EASY.minutes[2];
  const machines = CARDIO.EASY.machines.filter((m) => m !== "run_walk" || todayISO >= DATES.runWalkFrom);
  return { mode: "easy", name: CARDIO.EASY.name, minutes: hi, range: [lo, hi], machines, talk: CARDIO.EASY.talk, hr: hrZones(S) };
}

export function hrZones(settings = {}) {
  const age = settings.age || 29;
  const max = Math.round(208 - 0.7 * age); // Tanaka 2001
  return { max, easy: [Math.round(max * 0.64), Math.round(max * 0.74)], hard: [Math.round(max * 0.85), Math.round(max * 0.95)] };
}

// ---------- Personal records ----------

export const e1rm = (w, r) => (r <= 1 ? w : w * (1 + r / 30)); // Epley

function effective(E, w, S) {
  if (E.load === "assist") return S.bodyweight - (w || 0);
  if (E.load === "bodyweight") return S.bodyweight + (w || 0);
  return w || 0;
}

// Compare one set against everything before it. Returns null or { type, text }.
export function checkPR(exId, set, history, sessionSets, ctx) {
  const E = exInfo(exId);
  if (E.load === "none" || set.warm) return null;
  const S = settingsWithDefaults(ctx.settings);
  const prior = exerciseHistory(history, exId, ctx.todayISO);
  if (!prior.length) return null; // the first time is the baseline
  const before = prior.flatMap((p) => p.sets).concat(sessionSets.filter((s) => s.ex === exId && s.done && !s.warm && s !== set));
  if (!before.length) return null;
  const lo = (ctx.range && ctx.range[0]) || 1;
  const unit = E.unit || "reps";
  if (unit !== "reps" || E.load === "bodyweight") {
    const w = set.w || 0;
    const best = Math.max(...before.filter((s) => (s.w || 0) >= w).map((s) => s.r), 0);
    if (set.r > best) return { type: "reps", text: `${set.r} ${unit === "sec" ? "s" : unit === "m" ? "m" : "reps"}${w ? ` at ${w} kg` : ""}`, value: set.r, prev: best };
    return null;
  }
  const effW = effective(E, set.w, S);
  const qualifying = before.filter((s) => s.r >= lo);
  const bestW = Math.max(...qualifying.map((s) => effective(E, s.w, S)), -Infinity);
  if (set.r >= lo && effW > bestW && qualifying.length) {
    return { type: "weight", text: E.load === "assist" ? `${set.w} kg assist x ${set.r}` : `${set.w} kg x ${set.r}`, value: effW, prev: bestW };
  }
  if (set.r <= PROGRESSION.e1rmMaxReps) {
    const e = e1rm(effW, set.r);
    const bestE = Math.max(...before.filter((s) => s.r <= PROGRESSION.e1rmMaxReps).map((s) => e1rm(effective(E, s.w, S), s.r)), 0);
    if (bestE > 0 && e > bestE * 1.005) return { type: "e1rm", text: `est. max ${clean(Math.round(e * 2) / 2)} kg`, value: e, prev: bestE };
  }
  const repsBest = Math.max(...before.filter((s) => effective(E, s.w, S) >= effW).map((s) => s.r), 0);
  if (repsBest > 0 && set.r > repsBest) return { type: "reps", text: `${set.r} reps at ${set.w} kg`, value: set.r, prev: repsBest };
  return null;
}

// ---------- Weekly muscle meter ----------

export function weekTargets(phase, deload, settings = {}) {
  const ids = phase <= 1 ? ["FB", "FB", "FB"] : ROTATION;
  const out = {};
  for (const id of ids) {
    const p = prescribe(id, [], { todayISO: "2000-01-03", phase: Math.max(1, phase), deload, settings });
    for (const b of p.blocks) if (!b.optional) for (const i of b.items) {
      const g = exInfo(i.ex).group;
      if (GROUPS[g]) out[g] = (out[g] || 0) + i.sets;
    }
  }
  return out;
}

export function weekDone(history, todayISO) {
  const mon = isoOf(mondayOf(dn(todayISO)));
  const sun = addDays(mon, 6);
  const out = {};
  for (const r of history) {
    if (!isDone(r) && r.status !== "active") continue;
    if (r.date < mon || r.date > sun || !(r.kind === "lift" || r.kind === "travel")) continue;
    for (const s of workingSets(r)) {
      const g = EXERCISES[s.ex] && EXERCISES[s.ex].group;
      if (GROUPS[g]) out[g] = (out[g] || 0) + 1;
    }
  }
  return out;
}
