// Conservative coaching rules, not a measurement of tissue recovery or a medical diagnosis.
// Shared by the planner, prescriptions and session runner; no DOM or storage dependencies.
import { ex as exInfo } from "./exercises.js";

const dayNumber = (s) => Math.round(Date.parse(`${String(s).slice(0, 10)}T12:00:00Z`) / 864e5);
const age = (a, b) => dayNumber(a) - dayNumber(b);
const group = { front_delts: "shoulders", side_delts: "shoulders", rear_delts: "shoulders", hams: "hamstrings", power: "quads" };
const secondary = {
  chest_press: ["shoulders", "triceps"], incline_db_press: ["shoulders", "triceps"], flat_db_press: ["shoulders", "triceps"],
  push_up: ["shoulders", "triceps", "core"], incline_push_up: ["shoulders", "triceps", "core"],
  db_shoulder_press: ["triceps"], machine_shoulder_press: ["triceps"], pike_push_up: ["triceps"],
  lat_pulldown: ["biceps"], neutral_pulldown: ["biceps"], pull_up: ["biceps"],
  seated_cable_row: ["biceps", "shoulders"], chest_supported_row: ["biceps", "shoulders"],
  single_arm_cable_row: ["biceps", "shoulders"], one_arm_db_row: ["biceps", "shoulders"],
  leg_press: ["glutes"], hack_squat: ["glutes"], bulgarian_split_squat: ["glutes"],
  rdl: ["glutes", "back"], back_extension: ["glutes", "back"], farmers_carry: ["core", "back"],
  dead_hang: ["shoulders", "back"], hanging_knee_raise: ["shoulders", "back"],
  bike: ["quads"], bicycle: ["quads"], treadmill: ["quads", "calves"], incline_walk: ["quads", "calves"],
  brisk_walk: ["quads", "calves"], run_walk: ["quads", "hamstrings", "calves"], stair_climber: ["quads", "glutes", "calves"],
  rower: ["back", "shoulders", "core", "quads"], swim: ["shoulders", "core"], elliptical: ["quads", "calves"],
  wall_slide: ["shoulders"], bw_squat: ["quads", "glutes"], leg_swing: ["hamstrings", "quads"],
};
export function musclesFor(id) {
  const e = exInfo(id);
  return [...new Set([group[e.group] || e.group, ...(secondary[id] || [])].filter(Boolean))];
}
export const completedSets = (r) => (r.sets || []).filter(s => s.done && !s.warm && s.r > 0);

function trainingDose(r, includeOptional = false) {
  if (r.projected) {
    const planned = r.planned || r.plan?.blocks?.flatMap(b => b.items.map(i => ({ ...i, optional: b.optional || i.optional }))) || [];
    const items = planned.filter(p => (includeOptional || !p.optional) && Number(p.sets) > 0 && p.ex);
    return { sets: items.reduce((n, p) => n + Math.floor(Number(p.sets)), 0), exercises: new Set(items.map(p => p.ex)) };
  }
  const sets = completedSets(r).filter(s => includeOptional || !s.opt);
  return { sets: sets.length, exercises: new Set(sets.map(s => s.ex)) };
}
const substantialDose = dose => dose.sets >= 4 && dose.exercises.size >= 3;

// A few accessory sets affect those muscles, not the whole-body consecutive-day limit.
// Aggregate the day's actual work so splitting an extra workout into records changes nothing.
export function substantialTrainingDay(history, date) {
  const dose = { sets: 0, exercises: new Set() };
  for (const r of history) {
    if (r.date !== date || r.status !== "done" || !["lift", "travel"].includes(r.kind) || r.recovery || r.plan?.recovery || r.session === "GYM_LIGHT") continue;
    const work = trainingDose(r, true);
    dose.sets += work.sets;
    for (const ex of work.exercises) dose.exercises.add(ex);
  }
  return substantialDose(dose);
}

// A meaningful dose is required to advance a phase, not just tapping Finish. Forecast records
// explicitly model the full planned dose; they are never stored as actual training.
export function qualifyingLift(r) {
  if (!r || r.kind !== "lift" || r.status !== "done" || r.supplemental || r.recovery || r.plan?.recovery || r.session === "GYM_LIGHT") return false;
  const dose = trainingDose(r);
  const planned = Number(r.plannedSets) || (r.planned || []).filter(p => !p.optional).reduce((n, p) => n + (p.sets || 0), 0);
  return substantialDose(dose) && (!planned || dose.sets >= Math.ceil(planned * 0.75));
}

export function clearance(settings, kind, today) {
  const c = settings.clearances?.[kind];
  const hold = settings.healthHolds?.[kind];
  if (c?.status !== "cleared") return false;
  // A reported clinician decision is separate from a symptom-free self-check. If the
  // assessment date is unknown, retain that uncertainty and tie the report to the
  // specific hold reviewed; a later hold cannot inherit this decision.
  if (c.source === "user_reported_clinician") {
    return /^\d{4}-\d{2}-\d{2}$/.test(c.reportedDate || "") && c.reportedDate <= today
      && c.noExerciseRestrictions === true && c.reviewedHoldSince === (hold?.since || null)
      && (!hold?.since || c.reportedDate >= hold.since);
  }
  return c.source === "clinician" && /^\d{4}-\d{2}-\d{2}$/.test(c.date || "")
    && c.date <= today && (!hold?.since || c.date >= hold.since);
}

export function fatigueState(history, today) {
  const sessions = history.filter(r => r.kind === "lift" && r.status === "done" && !r.supplemental && !r.projected && !r.deload && !r.recovery && age(today, r.date) >= 0 && age(today, r.date) <= 14).sort((a,b) => a.date.localeCompare(b.date));
  let bad = 0;
  let failedExercises = 0;
  for (const r of sessions.slice(-3)) {
    const planned = Number.parseInt(r.rir, 10);
    const es = [...new Set(completedSets(r).map(s => s.ex))];
    const failed = es.filter(id => {
      const sets = completedSets(r).filter(s => s.ex === id);
      const p = (r.planned || []).find(p => p.ex === id);
      const effort = Number.isFinite(p?.rir) ? p.rir : planned;
      return sets.length >= 2 && sets.filter(s => (Number.isFinite(s.rir) && effort >= 2 && s.rir < effort - 1) || (p?.reps && s.r < p.reps[0])).length >= 2;
    }).length;
    if (failed >= 2) bad++;
    failedExercises += failed;
  }
  const last = sessions.at(-1);
  const active = bad >= 2 && !!last && age(today, last.date) <= 3;
  return { active, badSessions: bad, failedExercises, reason: active ? "Several recent lifts were harder than intended or fell below range. Reduce the work today and rebuild from comfortable sets." : null };
}

export function readiness(history, today, settings = {}, day = {}) {
  const checks = history.filter(r => r.kind === "soreness" && r.status === "logged" && age(today, r.date) >= 0 && age(today, r.date) <= 1)
    .sort((a,b) => a.date.localeCompare(b.date) || String(a.updated || a.t || "").localeCompare(String(b.updated || b.t || "")));
  const levels = {};
  for (const r of checks) Object.assign(levels, r.levels || {});
  const check = checks.filter(r => r.date === today).at(-1);
  const health = check?.readiness || {};
  const pain = Array.isArray(health.pain) ? health.pain : [];
  const systemic = health.symptoms === "urgent" || health.symptoms === "unwell";
  // Recent pain/neurological symptoms remain unresolved until explicitly rechecked or reviewed.
  const unresolved = checks.filter(r => r.readiness?.symptoms === "nerve" || r.readiness?.pain?.length).at(-1);
  const nerve = health.symptoms === "nerve" || (!check?.readiness && unresolved?.readiness?.symptoms === "nerve");
  const activePain = check?.readiness ? pain : (unresolved?.readiness?.pain || []);
  const recent = {};
  const rolling = {};
  let run = 0;
  for (let k = 1; k <= 3; k++) {
    const found = substantialTrainingDay(history, new Date(Date.parse(`${today}T00:00:00Z`) - k * 864e5).toISOString().slice(0, 10));
    if (!found) break;
    run++;
  }
  for (const r of history) {
    if (!["lift", "travel"].includes(r.kind) || r.status !== "done" || r.projected) continue;
    const days = age(today, r.date);
    if (days < 0 || days > 6) continue;
    for (const s of completedSets(r)) {
      for (const m of musclesFor(s.ex)) {
        rolling[m] = (rolling[m] || 0) + 1;
        if (days <= 1) recent[m] = (recent[m] || 0) + 1;
      }
    }
  }
  const fatigue = fatigueState(history, today);
  const shortSleep = !!day.shortSleep || health.sleep === "short";
  const tired = health.energy === "exhausted";
  const lowEnergy = health.energy === "low";
  const medicalPause = settings.healthHolds?.intense?.status === "paused" && !clearance(settings, "intense", today);
  const blocked = systemic || nerve || medicalPause;
  const easyOnly = blocked || shortSleep || tired || run >= 2;
  const reasons = [];
  if (health.symptoms === "urgent") reasons.push("Stop exercise. Chest pain, fainting or unusual severe breathlessness needs urgent medical help.");
  else if (health.symptoms === "unwell") reasons.push("Feeling acutely unwell: rest today and seek medical advice if symptoms persist or worsen.");
  if (nerve) reasons.push("New electric-shock sensations, numbness or weakness: pause training and get medical advice before resuming.");
  if (medicalPause && !nerve && !systemic) reasons.push("Training remains paused after the symptoms you reported. Record clinician advice before restarting.");
  if (shortSleep) reasons.push("Short sleep: keep today easy; no lifting or hard intervals.");
  if (tired) reasons.push("Very low energy: use a recovery day instead of adding lifting fatigue.");
  if (lowEnergy) reasons.push("Low energy: fewer sets today, with more reps left in reserve.");
  if (run >= 2) reasons.push("Two lifting days in a row: today is for easy movement and recovery.");
  if (activePain.length) reasons.push("Painful areas are excluded. Stop any movement that causes pain; persistent or worsening pain needs assessment.");
  if (fatigue.active) reasons.push(fatigue.reason);
  return { checked: !!check?.readiness, levels, pain: activePain, nerve, blocked, easyOnly, shortSleep, tired, lowEnergy, recent, rolling, run, fatigue, reasons,
    restrictedAreas: clearance(settings, "intense", today) ? [] : (settings.healthHolds?.intense?.areas || []),
    restricted: !!settings.healthHolds?.intense && !clearance(settings, "intense", today) };
}

export function exerciseReadiness(id, state, { light = false } = {}) {
  const ms = musclesFor(id);
  if (!state) return { omit: false, reduce: false };
  const painful = ms.some(m => state.pain.includes(m));
  const sore = Math.max(0, ...ms.map(m => Number(state.levels[m]) || 0));
  const recent = ms.some(m => (state.recent[m] || 0) >= 2);
  // A conservative cap for unplanned sessions includes assisting work; it is not an optimal-volume claim.
  const fullWeek = ms.some(m => (state.rolling[m] || 0) >= 18);
  return { omit: state.blocked || painful || ms.some(m => state.restrictedAreas?.includes(m)) || sore >= 3 || (light && (recent || fullWeek)), reduce: sore === 2 || recent || state.fatigue.active || state.restricted || state.lowEnergy, recent, sore };
}

export function aerobicDose(r) {
  if (!r || r.status !== "done" || !["cardio", "other"].includes(r.kind)) return { moderate: 0, vigorous: 0, equivalent: 0 };
  const minutes = Math.max(0, Number(r.minutes) || 0);
  // Older interval logs do not contain exact hard minutes: count only known work, conservatively.
  const vigorous = Math.min(minutes, Math.max(0, Number(r.vigorousMinutes) || (r.intensity === "vigorous" ? minutes : 0)));
  const moderate = r.intensity === "light" ? 0 : r.kind === "other" && !r.intensity ? 0 : Math.max(0, minutes - vigorous);
  return { moderate, vigorous, equivalent: moderate + vigorous * 2 };
}
export function aerobicWeek(history, today, phase = 3) {
  const end = dayNumber(today);
  const start = end - new Date(`${today}T12:00:00Z`).getUTCDay();
  const sum = history.filter(r => dayNumber(r.date) >= start && dayNumber(r.date) <= end).reduce((n,r) => n + aerobicDose(r).equivalent, 0);
  const target = phase <= 1 ? 120 : 150;
  return { minutes: Math.round(sum), target, longTermTarget: 150, remaining: Math.max(0, Math.round(target - sum)), ramping: phase <= 1 };
}
