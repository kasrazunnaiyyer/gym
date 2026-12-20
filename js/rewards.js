// XP, levels, tiers, weekly streaks and badges. Everything is computed from the log,
// so it can never drift from what was actually done.

import { dn, isoOf, weekStart, isDone, workingSets, lifts } from "./engine.js";
import { WEEK_TARGETS } from "./program.js";
import { EXERCISES } from "./exercises.js";

const supplemental = (r) => !!r.supplemental || r.session === "EXTRA";

// Weight moved in a set: weight × reps. Not for assisted moves (the number is the help, not the
// load) or timed and distance work (seconds and metres are not reps).
export function setVolume(s) {
  const e = EXERCISES[s.ex];
  if (!e || e.load === "assist" || (e.unit && e.unit !== "reps")) return 0;
  return (s.w || 0) * (s.r || 0);
}

export const XP = {
  set: 10,
  lift: 50,
  express: 40,
  travel: 60,
  easy: 60,
  intervals: 90,
  other: 40,
  mobility: 20,
  pr: 40,
  check: 50,
  week: 100,
  fullWeek: 100,
  comeback: 100,
};

// Level L needs this much XP in total. About weekly level-ups at first, every two to three weeks later on.
export const levelXP = (L) => Math.round(300 * Math.pow(Math.max(0, L - 1), 1.55));

export function levelFor(xp) {
  let L = 1;
  while (levelXP(L + 1) <= xp) L++;
  const from = levelXP(L);
  const to = levelXP(L + 1);
  return { level: L, from, to, into: xp - from, need: to - from, pct: Math.min(1, (xp - from) / (to - from)) };
}

// A new tier every five levels; each one unlocks a celebration style (see fx.js).
export const TIERS = [
  { from: 1, name: "Iron", color: "#9aa3b2", rgb: "154,163,178", style: "sparks" },
  { from: 5, name: "Bronze", color: "#e08a4a", rgb: "224,138,74", style: "embers" },
  { from: 10, name: "Silver", color: "#d5dde8", rgb: "213,221,232", style: "shards" },
  { from: 15, name: "Gold", color: "#ffc83d", rgb: "255,200,61", style: "gold" },
  { from: 20, name: "Platinum", color: "#29e3ff", rgb: "41,227,255", style: "rings" },
  { from: 25, name: "Emerald", color: "#3dff9a", rgb: "61,255,154", style: "aurora" },
  { from: 30, name: "Ruby", color: "#ff4d7a", rgb: "255,77,122", style: "nova" },
  { from: 35, name: "Obsidian", color: "#b28cff", rgb: "178,140,255", style: "void" },
  { from: 40, name: "Sun", color: "#fff1b8", rgb: "255,241,184", style: "sun" },
];
export const tierFor = (level) => [...TIERS].reverse().find((t) => level >= t.from);

// ---------- Weekly streak ----------
// A week counts with at least 3 training sessions, 2 of them lifting (or the room circuit).
// Every 6 counted weeks bank one freeze (at most 2); a week that misses uses a freeze
// instead of breaking the streak. The current week never breaks it: it is still open.

export const WEEK_RULE = { sessions: 3, lifts: 2, freezeEvery: 6, maxFreezes: 2 };

function weekBuckets(history) {
  const map = new Map();
  for (const r of history) {
    if (!isDone(r) || supplemental(r) || !["lift", "cardio", "other", "travel"].includes(r.kind)) continue;
    const w = weekStart(dn(r.date));
    if (!map.has(w)) map.set(w, { sessions: 0, lifts: 0, cardio: 0, days: new Set() });
    const b = map.get(w);
    if (b.days.has(r.date + r.kind)) continue;
    b.days.add(r.date + r.kind);
    b.sessions++;
    if (r.kind === "lift" || r.kind === "travel") b.lifts++;
    else b.cardio++;
  }
  return map;
}

export function streakState(history, todayISO) {
  const weeks = weekBuckets(history);
  const thisWeek = weekStart(dn(todayISO));
  const keys = [...weeks.keys()].sort((a, b) => a - b);
  const result = { current: 0, best: 0, freezes: 0, frozenWeeks: [], thisWeek: weeks.get(thisWeek) || { sessions: 0, lifts: 0 }, counted: new Set() };
  if (!keys.length) return result;
  let streak = 0;
  let best = 0;
  let freezes = 0;
  let sinceFreeze = 0;
  for (let w = keys[0]; w < thisWeek; w += 7) {
    const b = weeks.get(w);
    const counts = b && b.sessions >= WEEK_RULE.sessions && b.lifts >= WEEK_RULE.lifts;
    if (counts) {
      streak++;
      result.counted.add(w);
      sinceFreeze++;
      if (sinceFreeze >= WEEK_RULE.freezeEvery) {
        freezes = Math.min(WEEK_RULE.maxFreezes, freezes + 1);
        sinceFreeze = 0;
      }
    } else if (streak > 0 && freezes > 0) {
      freezes--;
      result.frozenWeeks.push(isoOf(w));
    } else {
      streak = 0;
      sinceFreeze = 0;
    }
    best = Math.max(best, streak);
  }
  const tw = weeks.get(thisWeek);
  if (tw && tw.sessions >= WEEK_RULE.sessions && tw.lifts >= WEEK_RULE.lifts) {
    streak++;
    result.counted.add(thisWeek);
    result.thisWeekCounted = true;
  }
  result.current = streak;
  result.best = Math.max(best, streak);
  result.freezes = freezes;
  return result;
}

// ---------- Stats used by XP, badges and the coach ----------

export function stats(history, todayISO) {
  const done = history.filter(isDone);
  // Badges count logged sessions; days added as "trained but didn't log" count for weeks and streaks only.
  const actualLifts = done.filter((r) => r.kind === "lift" && !r.unlogged);
  const L = actualLifts.filter((r) => !supplemental(r));
  const sets = actualLifts.flatMap(workingSets).concat(done.filter((r) => r.kind === "travel").flatMap(workingSets));
  const prs = done.reduce((n, r) => n + ((r.prs && r.prs.length) || 0), 0);
  const volume = actualLifts.flatMap(workingSets).reduce((v, s) => v + setVolume(s), 0);
  const intervals = done.filter((r) => r.kind === "cardio" && r.mode === "intervals").length;
  const mobility = done.filter((r) => r.kind === "mobility").length;
  const checks = done.filter((r) => r.kind === "check").length;
  const pull = actualLifts.flatMap(workingSets).filter((s) => s.ex === "pull_up" && (s.w || 0) === 0);
  const maxFreePull = Math.max(0, ...pull.map((s) => s.r || 0));
  const early = L.filter((r) => r.start && new Date(r.start).getHours() < 8).length;
  // Comebacks: a lift after at least 14 days without one.
  const liftDays = [...new Set(L.map((r) => r.date))].sort();
  let comebacks = 0;
  for (let i = 1; i < liftDays.length; i++) if (dn(liftDays[i]) - dn(liftDays[i - 1]) >= 14) comebacks++;
  // Full weeks: targets met (phase-independent floor: 4 lifts + 2 cardio, or 3 + 3).
  const weeks = weekBuckets(history);
  let fullWeeks = 0;
  for (const b of weeks.values()) if ((b.lifts >= 4 && b.cardio >= 2) || (b.lifts >= 3 && b.cardio >= 3)) fullWeeks++;
  // Months with at least 8 training sessions.
  const months = new Map();
  for (const r of done) if (!supplemental(r) && ["lift", "cardio", "other", "travel"].includes(r.kind)) months.set(r.date.slice(0, 7), (months.get(r.date.slice(0, 7)) || 0) + 1);
  const goodMonths = [...months.values()].filter((n) => n >= 8).length;
  const streak = streakState(history, todayISO);
  return {
    lifts: L.length,
    sets: sets.length,
    prs,
    volume: Math.round(volume),
    intervals,
    mobility,
    checks,
    maxFreePull,
    early,
    comebacks,
    fullWeeks,
    goodMonths,
    streak: streak.current,
    bestStreak: streak.best,
    streakState: streak,
    cardio: done.filter((r) => r.kind === "cardio" || r.kind === "other").length,
    travel: done.filter((r) => r.kind === "travel").length,
  };
}

// ---------- Muscle levels ----------
// Each muscle he is after has its own level, from the hard sets logged for it. About a week's work for
// the first level (10 sets a week is what the 2026 ACSM guidelines ask for size), a few weeks' later on.
export const MUSCLES = [
  { id: "shoulders", name: "Shoulders", groups: ["side_delts", "front_delts", "rear_delts"] },
  { id: "back", name: "Back", groups: ["back"] },
  { id: "arms", name: "Arms", groups: ["biceps", "triceps"] },
  { id: "chest", name: "Chest", groups: ["chest"] },
  { id: "neck", name: "Neck", groups: ["neck"] },
  { id: "legs", name: "Legs", groups: ["quads", "hams", "calves", "adductors"] },
];
export const muscleNeed = (L) => Math.round(10 * Math.pow(Math.max(0, L - 1), 1.5));
export function muscleLevels(history) {
  const n = {};
  for (const r of history || []) {
    if (!isDone(r) || !["lift", "travel"].includes(r.kind)) continue;
    for (const s of workingSets(r)) {
      const g = EXERCISES[s.ex] && EXERCISES[s.ex].group;
      if (g) n[g] = (n[g] || 0) + 1;
    }
  }
  return MUSCLES.map((m) => {
    const sets = m.groups.reduce((a, g) => a + (n[g] || 0), 0);
    let level = 1;
    while (muscleNeed(level + 1) <= sets) level++;
    const from = muscleNeed(level);
    const to = muscleNeed(level + 1);
    return { id: m.id, name: m.name, sets, level, toGo: to - sets, pct: (sets - from) / (to - from) };
  });
}

// What kind of day it was, from the first set of each exercise against what was asked (later sets
// carry the day's tiredness, first guesses say nothing about the day). Three or more exercises, and at
// least half of them, two reps or more over or under. Returns { kind, n, of } or null.
export function dayKind(firsts) {
  const v = firsts.filter((x) => Number.isFinite(x));
  const need = Math.max(3, Math.ceil(v.length / 2));
  const up = v.filter((x) => x >= 2).length;
  const down = v.filter((x) => x <= -2).length;
  if (up >= need) return { kind: "strong", n: up, of: v.length };
  if (down >= need) return { kind: "tough", n: down, of: v.length };
  return null;
}

// About one training session in eight is a lucky one: its XP doubles. The draw comes from the
// record's id, so it never changes and needs no extra state.
export function lucky(rec) {
  if (!rec || supplemental(rec) || !["lift", "travel", "cardio"].includes(rec.kind) || rec.unlogged) return false;
  let h = 2166136261;
  for (const c of String(rec.id)) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 8 === 0;
}

export function recordXP(r) {
  let xp = 0;
  if (supplemental(r)) return workingSets(r).length * XP.set;
  if (r.unlogged) return 20;
  if (r.kind === "lift") xp = (r.session === "EXPRESS" ? XP.express : XP.lift) + workingSets(r).length * XP.set;
  else if (r.kind === "travel") xp = XP.travel + workingSets(r).length * 2;
  else if (r.kind === "cardio") xp = r.mode === "intervals" ? XP.intervals : XP.easy;
  else if (r.kind === "other") xp = XP.other;
  else if (r.kind === "mobility") xp = XP.mobility;
  else if (r.kind === "check") xp = XP.check;
  if (lucky(r)) xp *= 2;
  return xp + ((r.prs && r.prs.length) || 0) * XP.pr;
}

// Remembered for the last log seen: every redraw asks, and the answer changes only when a record does.
let xpMemo = { key: "", xp: 0 };
export function xpFor(history, todayISO) {
  let last = "";
  for (const r of history) if ((r.updated || "") > last) last = r.updated;
  const key = `${history.length}|${todayISO}|${last}`;
  if (xpMemo.key === key) return xpMemo.xp;
  const done = history.filter(isDone);
  let xp = 0;
  for (const r of done) xp += recordXP(r);
  const s = stats(history, todayISO);
  xp += s.streakState.counted.size * XP.week + s.fullWeeks * XP.fullWeek + s.comebacks * XP.comeback;
  xpMemo = { key, xp };
  return xp;
}

// ---------- Badges: spread across a year so something new keeps arriving ----------

const B = (id, name, desc, test) => ({ id, name, desc, test });
export const BADGES = [
  B("first", "First session", "The first one is done.", (s) => s.lifts >= 1),
  B("l10", "10 sessions", "Ten lifting sessions.", (s) => s.lifts >= 10),
  B("l25", "25 sessions", "Twenty-five lifting sessions.", (s) => s.lifts >= 25),
  B("l50", "50 sessions", "Fifty lifting sessions.", (s) => s.lifts >= 50),
  B("l100", "100 sessions", "One hundred lifting sessions.", (s) => s.lifts >= 100),
  B("l150", "150 sessions", "One hundred and fifty.", (s) => s.lifts >= 150),
  B("l200", "200 sessions", "Two hundred lifting sessions.", (s) => s.lifts >= 200),
  B("pr1", "First PR", "A personal record.", (s) => s.prs >= 1),
  B("pr10", "10 PRs", "Ten personal records.", (s) => s.prs >= 10),
  B("pr50", "50 PRs", "Fifty personal records.", (s) => s.prs >= 50),
  B("pr100", "100 PRs", "One hundred personal records.", (s) => s.prs >= 100),
  B("full1", "Full week", "Every planned session in one week.", (s) => s.fullWeeks >= 1),
  B("full4", "4 full weeks", "Four complete weeks.", (s) => s.fullWeeks >= 4),
  B("full12", "12 full weeks", "Twelve complete weeks.", (s) => s.fullWeeks >= 12),
  B("st4", "4-week streak", "Four counted weeks in a row.", (s) => s.bestStreak >= 4),
  B("st8", "8-week streak", "Eight weeks in a row.", (s) => s.bestStreak >= 8),
  B("st12", "12-week streak", "A quarter of a year.", (s) => s.bestStreak >= 12),
  B("st26", "26-week streak", "Half a year without a broken week.", (s) => s.bestStreak >= 26),
  B("st52", "52-week streak", "A full year.", (s) => s.bestStreak >= 52),
  B("back", "Comeback", "Back after two weeks or more away.", (s) => s.comebacks >= 1),
  B("i1", "First 4x4", "The first interval session.", (s) => s.intervals >= 1),
  B("i10", "10 x 4x4", "Ten interval sessions.", (s) => s.intervals >= 10),
  B("i25", "25 x 4x4", "Twenty-five interval sessions.", (s) => s.intervals >= 25),
  B("m7", "7 mobility mornings", "Seven mobility flows.", (s) => s.mobility >= 7),
  B("m30", "30 mobility mornings", "Thirty mobility flows.", (s) => s.mobility >= 30),
  B("m100", "100 mobility mornings", "One hundred mobility flows.", (s) => s.mobility >= 100),
  B("m250", "250 mobility mornings", "Two hundred and fifty.", (s) => s.mobility >= 250),
  B("pu1", "First pull-up", "One pull-up with no assistance.", (s) => s.maxFreePull >= 1),
  B("pu5", "5 pull-ups", "Five strict, unassisted.", (s) => s.maxFreePull >= 5),
  B("pu8", "8 pull-ups", "Eight strict: assistance is over.", (s) => s.maxFreePull >= 8),
  B("pu12", "12 pull-ups", "Twelve strict pull-ups.", (s) => s.maxFreePull >= 12),
  B("s1000", "1,000 sets", "One thousand working sets.", (s) => s.sets >= 1000),
  B("s3000", "3,000 sets", "Three thousand working sets.", (s) => s.sets >= 3000),
  B("v100", "100 tonnes", "100,000 kg moved in working sets.", (s) => s.volume >= 100000),
  B("v500", "500 tonnes", "Half a million kilograms.", (s) => s.volume >= 500000),
  B("early20", "Morning lifter", "Twenty sessions started before 8:00.", (s) => s.early >= 20),
  B("check1", "First check-in", "The three check numbers, recorded.", (s) => s.checks >= 1),
  B("check4", "Four check-ins", "Four deload weeks of numbers.", (s) => s.checks >= 4),
  ...[1, 2, 3, 6, 9, 12].map((n) => B(`mo${n}`, `${n} strong month${n > 1 ? "s" : ""}`, "Months with 8 or more training sessions.", (s) => s.goodMonths >= n)),
];

export function earnedBadges(history, todayISO) {
  const s = stats(history, todayISO);
  return BADGES.filter((b) => b.test(s)).map((b) => b.id);
}

// What a finished session added: new badges, level change, XP gained.
export function diffRewards(before, after, todayISO) {
  const xpBefore = xpFor(before, todayISO);
  const xpAfter = xpFor(after, todayISO);
  const lvB = levelFor(xpBefore);
  const lvA = levelFor(xpAfter);
  const bB = new Set(earnedBadges(before, todayISO));
  const sA = stats(after, todayISO);
  const newBadges = BADGES.filter((b) => !bB.has(b.id) && b.test(sA));
  const mB = muscleLevels(before);
  const muscles = muscleLevels(after).filter((m, i) => m.level > mB[i].level);
  return {
    xp: xpAfter - xpBefore,
    total: xpAfter,
    level: lvA,
    levelUp: lvA.level > lvB.level ? lvA.level : null,
    tierUp: tierFor(lvA.level).name !== tierFor(lvB.level).name ? tierFor(lvA.level) : null,
    badges: newBadges,
    muscles,
  };
}

export { WEEK_TARGETS, lifts };
