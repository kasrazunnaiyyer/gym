// GOLDEN Gym: open it and it knows what today is. Screens: Today, Plan, the runners, Progress, Library.

import * as E from "./engine.js";
import * as R from "./rewards.js";
import * as FX from "./fx.js";
import * as S from "./store.js";
import * as CLOUD from "./cloud.js";
import * as F from "./track.js";
import * as PICS from "./pics.js";
import * as CH from "./charts.js";
import * as JOURNEY from "./journey.js";
import * as ADJUST from "./adjustments.js";
import * as RUN from "./runner.js";
import * as L from "./load.js";
import { renderSessionTargets } from "./muscle-focus.js";
import { bindAudioGestures } from "./audio-session.js";
import { EXERCISES, GROUPS, METER, ex as exInfo } from "./exercises.js";
import { SESSIONS, CARDIO, MOBILITY, TRAVEL, CHECKS, PHASES, PROGRAM_VERSION } from "./program.js";
import { GAP_TIERS, DELOAD } from "./rules.js";
import { FACTS } from "./facts.js";
import { $, $$, esc, thumb, imgSrc, kg, mmss, restText, repRange, toast, openSheet, closeSheet, confirmSheet, sheetOpen, SVG, plural, guardBack, unguardBack, shortDate } from "./ui.js";
import { merge as mergeLogs, sameContent } from "./merge.js";

const APP_VERSION = "1.16.0";
let db = S.load();
const ui = { tab: "today", finish: null, installPrompt: null, lib: "all", lastPull: 0 };
const params = new URLSearchParams(location.search);
// Test hooks (?date=, ?sw) work only on the PC's local preview, never on the live app.
const LOCAL = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
const today = () => {
  const o = LOCAL ? params.get("date") : null;
  return /^\d{4}-\d{2}-\d{2}$/.test(o || "") ? o : E.localISO();
};
const settings = () => db.settings || {};
function setSettings(patch) {
  S.setSettings(db, patch);
  applyPrefs();
}
function applyPrefs() {
  const s = settings();
  const theme = s.theme === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = theme === "dark" ? "#141416" : "#f7f5f2";
  document.querySelector('meta[name="color-scheme"]').content = theme;
  document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]').content = theme === "dark" ? "black-translucent" : "default";
  FX.setPreferences({ sound: s.sound !== false, soundVolume: s.soundVolume, haptics: s.haptics !== false, voice: s.voice !== false, voiceVolume: s.voiceVolume });
}

RUN.init({
  get db() {
    return db;
  },
  today,
  settings,
  setSettings,
  render,
  guide: openGuide,
  finishScreen,
  bodyweightSheet,
  readiness: () => JOURNEY.openSoreness(today()),
});
JOURNEY.init({ get db() { return db; }, today, settings, setSettings, render });
ADJUST.init({ get db() { return db; }, today, settings, render });
const SD = () => E.settingsWithDefaults(settings());
const UNIT = () => SD().unit;
// Body weight reads like a scale: tenths of a kg, half pounds.
// Body weight to a tenth of a kg or lb, both ways: 209.4 lb stays 209.4 lb.
const bwNum = L.bwNum;

// ---------- Render ----------

function render() {
  const rec = RUN.active();
  document.body.classList.toggle("focus", !!rec || !!ui.finish);
  if (rec) {
    // Reopened mid-session: ask again for the screen to stay on, and catch Android's back gesture.
    FX.keepAwake(true);
    guardBack();
  }
  let html;
  try {
    if (ui.finish) html = renderFinish();
    else if (rec) html = rec.kind === "cardio" ? RUN.renderCardio(rec) : rec.kind === "mobility" ? RUN.renderMobility(rec) : RUN.renderSession(rec);
    else if (ui.tab === "plan") html = renderPlan();
    else if (ui.tab === "food") html = renderFood();
    else if (ui.tab === "progress") html = renderProgress();
    else if (ui.tab === "library") html = renderLibrary();
    else html = renderToday();
  } catch (err) {
    console.error(err);
    html = `<section class="screen"><div class="card" style="display:grid;gap:12px"><h2 class="card-title">This screen could not be shown</h2>
      <p class="muted small" style="margin:0">${esc(String((err && err.message) || err))}</p>
      <div class="session-actions"><button class="btn" data-act="reload">Reload</button>${rec ? `<button class="btn danger" data-act="drop-active">Discard the open session</button>` : ""}</div></div></section>`;
  }
  const previousStage = $("#app .session")?.dataset;
  $("#app").innerHTML = html;
  JOURNEY.afterRender();
  // Animate in only when the screen changes, not on every redraw of the same one.
  const key = ui.finish ? "finish" : rec ? `run:${rec.id}:${RUN.stepKey(rec)}` : ui.tab;
  if (key !== ui.screenKey) {
    if (ui.screenKey === "finish") FX.cancelCelebrations();
    const sameRun = rec && String(ui.screenKey || "").startsWith(`run:${rec.id}:`);
    ui.screenKey = key;
    // Inside a session only the step slides in; the top bar stays put.
    const first = (sameRun && $("#app .step")) || $("#app").firstElementChild;
    if (first) {
      first.dataset.motion = RUN.transitionKind(previousStage, $("#app .session")?.dataset);
      first.classList.add("enter");
    }
  }
  $$("#tabs button").forEach((b) => b.setAttribute("aria-current", b.dataset.tab === ui.tab ? "page" : "false"));
  const lv = R.levelFor(R.xpFor(db.records, today()));
  FX.setTier(R.tierFor(lv.level));
  if (ui.after) {
    const f = ui.after;
    ui.after = null;
    requestAnimationFrame(() => requestAnimationFrame(f));
  }
}

const LABEL = { UA: "UA", LA: "LA", UB: "UB", LB: "LB", FB: "FB", INTRO: "1st", EXPRESS: "EX", TRAVEL: "RC" };
function glyph(d) {
  if (d.type === "LIFT") return LABEL[d.session] || "L";
  if (d.type === "TRAVEL") return "RC";
  if (d.type === "EASY") return "C";
  if (d.type === "INTERVALS") return "4×4";
  if (d.type === "OTHER") return "+";
  return "·";
}
function dayClass(d) {
  const lift = d.type === "LIFT" || d.type === "TRAVEL";
  const cardio = ["EASY", "INTERVALS", "OTHER"].includes(d.type);
  return ["wd", lift ? "lift" : cardio ? "cardio" : "", d.status === "done" ? "done" : "", d.isToday ? "today" : "", d.status === "past" ? "past" : ""].join(" ");
}
function dayText(d) {
  const when = d.isToday ? "Today" : E.pretty(d.date).split(" ")[0];
  const what =
    d.type === "LIFT"
      ? SESSIONS[d.session]
        ? `${SESSIONS[d.session].name} (${SESSIONS[d.session].focus.toLowerCase()})`
        : d.session === "TRAVEL"
          ? "Room circuit"
          : "Lifting"
      : d.type === "TRAVEL"
        ? "Room circuit"
        : d.type === "EASY"
          ? "Easy cardio"
          : d.type === "INTERVALS"
            ? "Intervals 4×4"
            : d.type === "OTHER"
              ? "Sport"
              : "Rest";
  const status = d.status === "done" ? ", done" : d.status === "past" ? ADJUST.extrasFor(db.records, d.date).length ? ", extra work logged" : ", nothing logged" : "";
  return `${when}: ${what}${status}`;
}

function levelChip() {
  const lv = R.levelFor(R.xpFor(db.records, today()));
  const tier = R.tierFor(lv.level);
  return `<button class="level-chip" data-tab="progress" aria-label="Level ${lv.level}, ${tier.name}"><span class="lv">${lv.level}</span>${esc(tier.name)}</button>`;
}

// ---------- Today ----------

function renderToday() {
  const t = today();
  const day = db.days[t] || {};
  const plan = E.planToday(db.records, t, settings(), day);
  ui.plan = plan;
  const mobilityDone = db.records.some((r) => r.kind === "mobility" && r.status === "done" && r.date === t);
  return `<section class="screen today-screen">
    <div class="topbar"><div><div class="brand-name">GOLDEN<span> / personal training</span></div><div class="muted small">${esc(E.pretty(t))}${plan.programWeek > 0 ? ` · Week ${plan.programWeek}` : ""}</div></div>
      <div class="row" style="gap:8px">${levelChip()}<button class="icon-btn" data-act="settings" aria-label="Settings">${SVG.gear}</button></div></div>
    <div class="page-heading"><h1>${plan.today.type === "DONE" ? "You showed up." : plan.today.type === "REST" ? "Room to recover." : "Ready when you are."}</h1><p>${plan.today.type === "DONE" ? "Another session in your story." : "Your plan is here. One step at a time."}</p></div>
    <div class="today-grid"><div class="today-main">
    ${hero(plan, day)}
    ${changeRow(plan, day)}
    ${ADJUST.renderExtras(t)}
    ${neckCard(plan)}
    ${aerobicCard(plan)}
    ${plan.deload && plan.deload.deload ? checksCard(plan) : ""}
    <div class="card week-card"><div class="row between" style="margin-bottom:16px"><h2 class="section-title">Your week</h2><button class="btn quiet small" data-tab="plan">View plan ${SVG.next}</button></div>
      <div class="weekstrip">${plan.week.map((d) => `<button class="${dayClass(d)}" data-act="peek" data-date="${d.date}" aria-label="${esc(dayText(d))}"><span>${esc(d.day)}</span><span class="dot">${d.status === "done" ? SVG.check : +d.date.slice(8)}</span><span class="week-type">${d.type === "LIFT" || d.type === "TRAVEL" ? "Lift" : ["EASY", "INTERVALS"].includes(d.type) ? "Cardio" : d.type === "OTHER" ? "Sport" : "Rest"}</span></button>`).join("")}</div>
      ${plan.targets ? `<div class="week-counts"><span><b>${plan.liftsDone}/${plan.targets.lifts}</b> lifts</span><span><b>${plan.cardioDone}/${plan.targets.cardio}</b> cardio</span></div>` : ""}</div>
    </div><aside class="today-side">
    <button class="card checkin-card" data-act="journey-soreness"><span class="checkin-icon">${SVG.check}</span><span><b>How's your body?</b><small>Sleep, energy, soreness & pain · adjusts today</small></span>${SVG.next}</button>
    ${JOURNEY.todaySummary()}
    ${mobilityCard(mobilityDone)}
    <button class="card studio-link" data-act="open-studio"><span class="eyebrow">Dream studio</span><b>Picture your progress.</b><span class="muted small">Your measurements. Your goals.</span><span class="text-link">Explore your shape ${SVG.next}</span></button>
    ${coachNudge()}
    ${installCard()}
    </aside></div>
  </section>`;
}

function hero(plan, day) {
  const T = plan.today;
  const reasons = (T.reasons || []).map((r) => `<li>${esc(r)}</li>`).join("");
  const rl = reasons ? `<details class="plan-reasons"><summary>Why this session?</summary><ul class="reasons">${reasons}</ul></details>` : "";
  if (T.type === "PRE") {
    const p = E.prescribe("INTRO", db.records, { todayISO: E.settingsWithDefaults(settings()).intro, phase: 0, settings: settings() });
    return `<section class="hero rest"><div class="eyebrow">Not yet</div><h1 class="hero-title gradient">Soon</h1>${rl}
      <div class="preview">${previewRows(p)}</div>
      <p class="muted small" style="margin:0">The first session is light: about 30 minutes, 4 machines, 2 sets each.</p></section>`;
  }
  if (T.type === "DONE") {
    const r = T.done.rec;
    const tomorrow = plan.week.find((d) => d.date === E.addDays(plan.date, 1));
    const what = r.kind === "lift" ? (SESSIONS[r.session] ? SESSIONS[r.session].name : "Lifting") : r.kind === "travel" ? "Room circuit" : r.kind === "other" ? r.activity || "Sport" : r.mode === "intervals" ? "Intervals 4×4" : "Easy cardio";
    const bits = [r.minutes ? `${r.minutes} min` : "", r.sets && r.sets.length ? plural(r.sets.length, "set") : "", r.prs && r.prs.length ? plural(r.prs.length, "PR") : ""].filter(Boolean);
    return `<section class="hero rest"><div class="eyebrow">Today · done</div><h1 class="hero-title gradient">Done</h1>
      <div class="hero-sub"><span>${esc(what)}</span>${bits.map((b) => `<span>${esc(b)}</span>`).join("")}</div>
      ${tomorrow ? `<ul class="reasons"><li>${esc(dayText({ ...tomorrow, isToday: false }).replace(/^\w+:/, "Tomorrow:"))}</li></ul>` : ""}</section>`;
  }
  if (T.type === "LIFT") {
    const id = T.session;
    if (id === "TRAVEL") {
      return `<section class="hero"><div class="eyebrow">Today · no gym</div><h1 class="hero-title gradient">Room circuit</h1>
        ${renderSessionTargets([{ items: TRAVEL.items }])}<div class="hero-sub"><span>${TRAVEL.rounds} rounds</span></div>${rl}
        <button class="start" data-act="start">Start circuit ${SVG.next}</button>
        <details class="session-preview"><summary>${TRAVEL.items.length} exercises <span>View session</span></summary><div class="preview">${TRAVEL.items.map((it) => `<button class="pv" data-act="guide" data-ex="${it.ex}">${thumb(it.ex)}<b>${esc(exInfo(it.ex).short || exInfo(it.ex).name)}</b><span class="pv-sets">${esc(it.reps)}</span></button>`).join("")}</div></details></section>`;
    }
    const p = E.prescribe(id, db.records, { todayISO: plan.date, phase: plan.phase, ramp: plan.ramp, deload: plan.deload && plan.deload.deload, settings: settings(), recovery: plan.recovery });
    const S1 = SESSIONS[id];
    const items = p.blocks.flatMap(b => b.items);
    const setCount = items.reduce((n, it) => n + it.sets, 0);
    return `<section class="hero"><div class="row between"><span class="session-label">Today's session</span><span class="muted small">${p.deload ? "Deload" : esc(PHASES[p.phase] ? PHASES[p.phase].name : "")}</span></div>
      <h2 class="hero-title">${esc(S1.name)}</h2>
      ${plan.intensityRequest ? `<p class="${plan.warning ? "plan-warning" : "plan-adjustment"}">${esc(plan.warning || plan.intensityRequest.message)}</p>` : p.recovery || plan.recovery?.pain.length ? `<p class="plan-adjustment">${esc(T.reasons[0] || "Today's work is reduced to match your recovery. Leave the requested reps in reserve.")}</p>` : ""}
      ${renderSessionTargets(p.blocks)}
      <div class="session-metrics"><div><b>~${p.minutes}<small> min</small></b><span>at your pace</span></div><div><b>${items.length}</b><span>exercises</span></div><div><b>${setCount}</b><span>working sets</span></div></div>
      <button class="start" data-act="start">Start session ${SVG.next}</button>
      <div class="session-route"><span>Warm up</span>${SVG.next}<span>Train</span>${SVG.next}<span>Finish</span></div>
      <details class="session-preview"><summary>${items.length} exercises <span>View session</span></summary><div class="preview">${previewRows(p)}</div><p class="muted small">Stop ${esc(p.rirText)} reps short. ${p.test ? "Controlled check-in sets; no failed reps." : ""}</p></details>
      ${rl}</section>`;
  }
  if (T.type === "EASY" || T.type === "INTERVALS") {
    const iv = T.type === "INTERVALS";
    const c = E.cardioFor(T.type, Math.max(1, plan.phase), plan.date, settings(), db.records, db.days[plan.date]);
    const hr = E.hrZones(E.settingsWithDefaults(settings()));
    return `<section class="hero cardio"><div class="eyebrow">Today · cardio</div>
      <h2 class="hero-title">${iv ? "4 × 4 intervals" : "Easy cardio"}</h2>
      <div class="hero-sub">${iv ? `<span>40 min</span><span>4 hard bouts of 4 min</span><span>HR ${hr.hard[0]}+ when hard</span>` : `<span>${c.range[0]}–${c.range[1]} min</span><span>HR ${hr.easy[0]}–${hr.easy[1]}</span><span>Talk pace</span>`}</div>
      ${plan.warning ? `<p class="plan-warning" role="alert">${esc(plan.warning)}</p>` : ""}${rl}
      <button class="start cyan" data-act="start">Start cardio ${SVG.next}</button></section>`;
  }
  // Rest
  return `<section class="hero rest"><div class="eyebrow">Today</div><h1 class="hero-title gradient">Rest</h1>
    <div class="hero-sub"><span>${plan.recovery?.blocked ? "Exercise paused" : "Recovery day"}</span></div>
    ${plan.warning ? `<p class="plan-warning" role="alert">${esc(plan.warning)}</p>` : ""}
    ${rl || `<ul class="reasons"><li>Muscle is built while you recover. Sleep and protein do the work today.</li></ul>`}</section>`;
}

function aerobicCard(plan) {
  const a = plan.aerobic;
  if (!a) return "";
  return `<section class="card"><h2 class="section-title">Heart & fitness</h2><p><b>${a.minutes} / ${a.target}</b> moderate-equivalent minutes this week</p><p class="muted small">${a.ramping ? "Building toward 150 minutes as you return. " : ""}${a.remaining ? `${a.remaining} minutes remain. Add a comfortable 15–20 minute brisk walk on days that suit you.` : "Weekly target reached. Keep movement enjoyable."} Vigorous minutes count double; light activity and unclassified sport are shown conservatively.</p><button class="btn quiet" data-act="extra-cardio">Start an easy cardio session</button><p class="muted small">Skill progression: assisted pull-ups build toward unassisted reps; Upper B includes incline-to-floor push-ups. Mobility stays available every day.</p></section>`;
}

function previewRows(p) {
  return p.blocks
    .flatMap((b) =>
      b.items.map((it, ii) => {
        const w = it.suggestion && it.suggestion.w !== null && it.suggestion.w !== undefined && it.load !== "none" && it.load !== "bodyweight" ? ` · ${L.wText(it.ex, it.suggestion.w, L.unitOf(it.ex, SD()), SD())}${it.load === "assist" ? " assist" : ""}` : "";
        const mark = b.type === "pair" ? `<span class="pair-mark">${ii ? "B" : "A"}</span>` : "";
        return `<button class="pv" data-act="guide" data-ex="${it.ex}">${thumb(it.ex, it.base)}<b>${mark}${esc(it.short || it.name)}${b.optional ? ' <span class="muted small">if time</span>' : ""}</b><span class="pv-sets">${it.sets} × ${repRange(it.reps, it.unit)}${w}</span></button>`;
      }),
    )
    .join("");
}

// Everything that can change today, behind one button: each option says what it does.
function changeOptions(plan, day) {
  const T = plan.today;
  const o = [];
  if (T.type !== "DONE") o.push(["hard", "Hard gym day", "Request progressive lifting. Preview the workout and any recovery limits first."]);
  o.push(["extra-work", "Record extra exercises", "Add sets you already did, including work outside the plan."]);
  if (day.choice || day.shortSleep) o.push(["plan", "Back to the plan", "Undo today's change."]);
  if (T.type === "PRE") o.push(["lift", "Start today instead", "Do the first light session now."]);
  else if (T.type === "LIFT") {
    if (!day.shortSleep) o.push(["sleep", "Slept under 6 hours", "Easy cardio today; the lift moves to another day."]);
    if (day.choice !== "express") o.push(["express", "Only 30 minutes", "A short version with the main lifts."]);
    if (day.choice !== "travel") o.push(["travel", "No gym today", "A 20-minute room circuit, no kit needed."]);
    if (day.choice !== "fullbody" && plan.phase >= 2) o.push(["fullbody", "Full body instead", "One session for everything, when the week got broken up."]);
    o.push(["rest", "Rest today", "The rest of the week re-plans around it."]);
  } else if (T.type === "EASY" || T.type === "INTERVALS") {
    if (T.type === "INTERVALS" && !day.shortSleep) o.push(["sleep", "Slept under 6 hours", "Easy cardio instead of the intervals."]);
    if (!E.gymClosed(plan.date, settings())) o.push(["lift", "Lift instead", "Do the next lifting session today."]);
    o.push(["other", "Did a sport", "Football, a swim, a hike: it counts as cardio."], ["rest", "Rest today", "The rest of the week re-plans around it."]);
  } else if (T.type === "REST") {
    if (!E.gymClosed(plan.date, settings())) o.push(["lift", "Lift anyway", "Do the next lifting session today."]);
    o.push(["cardio", "Easy cardio", "30 to 45 minutes at talk pace."]);
    o.push(["other", "Did a sport", "Football, a swim, a hike: it counts as cardio."]);
  } else if (T.type === "DONE") o.push(["other", "Add a sport", "Log something else you did today."]);
  if (plan.ramp && plan.ramp.gap >= 5 && T.type !== "DONE") o.push(["unlogged", "Trained but didn't log", "Add the days you trained, so the plan knows."]);
  return o;
}

function changeRow(plan, day) {
  if (!changeOptions(plan, day).length) return "";
  const changed = day.choice || day.shortSleep;
  return `<button class="btn quiet block change-btn" data-act="change-today">${changed ? "Today was changed · change it again" : "Something different today?"}</button>`;
}

// A symptom check is not medical clearance. Store an explicit, dated clinician decision.
function neckCard(plan) {
  const s = settings();
  if (plan.phase < 1 || !E.neckAsk(s, today())) return "";
  return `<button class="card next-up" data-act="neck-check" style="text-align:left;width:100%">${thumb("neck_extension")}<div><div class="eyebrow">Neck work stays off</div><div style="font-weight:700;margin-top:2px">Record clinician advice when available</div></div><span class="chip">Review</span></button>`;
}

function neckSheet() { clearanceSheet("neck"); }
function clearanceSheet(kind) {
  const neck = kind === "neck";
  openSheet(`<form id="clearance-form" class="guide"><div class="eyebrow">Medical guidance</div><h2>${neck ? "Neck exercise" : "Return to unrestricted training"}</h2>
    <p>A symptom-free day does not establish clearance. Record this only after a clinician has assessed the relevant symptoms and confirmed that ${neck ? "loaded neck exercise" : "unrestricted resistance exercise, jumping and vigorous cardio"} is appropriate. If advice includes limits, keep the restriction and ask your coach to enter those limits.</p>
    <label>Date of advice <input name="date" type="date" required max="${today()}" value="${today()}"></label>
    <label><input name="confirmed" type="checkbox" required> A clinician explicitly cleared this activity without restrictions.</label>
    <button class="btn primary" type="submit">Save clinician clearance</button><button type="button" class="btn" data-close>Keep it restricted</button></form>`);
  $("#clearance-form").addEventListener("submit", e => {
    e.preventDefault();
    const form = e.currentTarget;
    const date = form.elements.date.value;
    const s = settings();
    if (!form.elements.confirmed.checked || !date || date > today() || (s.healthHolds?.[kind]?.since && date < s.healthHolds[kind].since)) return toast("Use advice dated after the latest symptoms or restriction.");
    setSettings({ clearances: { ...s.clearances, [kind]: { status: "cleared", source: "clinician", date, recorded: S.nowISO() } }, ...(neck ? { neckCleared: true, neckHold: null } : { intervalsCleared: true }) });
    closeSheet(); render(); toast("Clinician advice saved. Today's check-in still applies.");
  });
}

function changeSheet() {
  const t = today();
  const day = db.days[t] || {};
  const plan = ui.plan || E.planToday(db.records, t, settings(), day);
  const opts = changeOptions(plan, day);
  openSheet(`<div class="guide"><div class="eyebrow">Today</div><h2>What is different?</h2>
    <p class="muted small" style="margin:0">Pick one. The plan adjusts the rest of the week by itself.</p>
    <div class="sheet-list">${opts.map(([k, l, d]) => `<button class="option" data-alt="${k}"><b>${esc(l)}</b><span>${esc(d)}</span></button>`).join("")}</div>
    <button class="btn block" data-close>Keep the plan</button></div>`);
  $$("[data-alt]", $("#sheetBody")).forEach((b) =>
    b.addEventListener("click", () => {
      closeSheet();
      altAction(b.dataset.alt);
    }),
  );
}

function hardDaySheet() {
  const t = today();
  const proposed = E.planToday(db.records, t, settings(), { ...(db.days[t] || {}), choice: "hard" });
  const request = proposed.intensityRequest;
  const T = proposed.today;
  const name = T.type === "LIFT" ? SESSIONS[T.session]?.name || "Gym session" : T.type === "EASY" ? "Easy movement" : T.type === "DONE" ? "Today's session is already recorded" : "Recovery day";
  const p = T.type === "LIFT" && T.session !== "TRAVEL" ? E.prescribe(T.session, db.records, { todayISO: t, phase: proposed.phase, ramp: proposed.ramp, deload: proposed.deload?.deload, settings: settings(), recovery: proposed.recovery }) : null;
  const reasons = [...new Set(request?.reasons || T.reasons || [])];
  openSheet(`<div class="guide"><div class="eyebrow">Adjust today</div><h2>Hard gym day</h2>
    <p>${esc(request?.message || "Your request still follows today's recovery limits.")}</p>
    <div class="plan-adjustment"><b>${esc(name)}</b>${p ? `<p>${p.plannedSets} sets · about ${p.minutes} min · leave ${esc(p.rirText)} reps in reserve</p>` : ""}</div>
    ${!proposed.recovery.checked ? '<p class="muted small">Complete your readiness check before starting. The workout may change with your answers.</p>' : ""}
    ${reasons.length ? `<ul class="reasons">${reasons.map(r => `<li>${esc(r)}</li>`).join("")}</ul>` : ""}
    ${p ? `<div class="preview">${previewRows(p)}</div>` : ""}
    ${T.type !== "DONE" ? `<button class="btn primary block" id="apply-hard-day">${request?.status === "accepted" ? "Use this gym plan" : request?.status === "pending" ? "Save request" : "Use the recommended alternative"}</button>` : ""}
    <button class="btn block" data-close>Keep current plan</button></div>`);
  $("#apply-hard-day")?.addEventListener("click", () => {
    S.setDay(db, t, { choice: "hard" });
    closeSheet(); render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
}

const METER_LABEL = { hams: "Hams, glutes", back: "Lats, back" };
function meterCard(plan) {
  const tg = E.weekTargets(Math.max(1, plan.phase), plan.deload && plan.deload.deload, settings());
  const done = E.weekDone(db.records, plan.date);
  const rows = METER.filter((g) => tg[g])
    .map((g) => {
      const v = done[g] || 0;
      const pct = Math.min(1, v / tg[g]);
      return `<div class="mrow"><span class="mname">${esc(METER_LABEL[g] || GROUPS[g])}</span><div class="mbar"><i class="${v >= tg[g] ? "full" : ""}" style="width:${Math.round(pct * 100)}%"></i></div><span class="mnum">${v}/${tg[g]}</span></div>`;
    })
    .join("");
  return `<div class="card"><div class="row between" style="margin-bottom:12px"><span class="eyebrow">Hard sets this week</span><button class="btn quiet small" style="min-height:30px;padding:0" data-act="explain-sets">Why sets?</button></div><div class="meter">${rows}</div></div>`;
}

function mobilityCard(done) {
  return `<button class="card next-up" data-act="${done ? "mobility-info" : "mobility"}" style="text-align:left;width:100%">${thumb("worlds_greatest")}<div><div class="eyebrow">Morning mobility</div><div style="font-weight:700;margin-top:2px">${done ? "Done today" : "10 minutes, guided"}</div></div><span class="chip" ${done ? 'aria-pressed="true"' : ""}>${done ? "Done" : "Start"}</span></button>`;
}

function streakCard() {
  const t = today();
  const st = R.streakState(db.records, t);
  const thisWk = E.weekStart(E.dn(t));
  const frozen = new Set(st.frozenWeeks.map((iso) => E.dn(iso)));
  const pips = [];
  for (let k = 9; k >= 0; k--) {
    const w = thisWk - k * 7;
    pips.push(`<i class="${st.counted.has(w) ? "on" : frozen.has(w) ? "frozen" : ""}"></i>`);
  }
  const tw = st.thisWeek;
  const need = Math.max(0, R.WEEK_RULE.sessions - tw.sessions);
  const needLift = Math.max(0, R.WEEK_RULE.lifts - tw.lifts);
  const status = st.thisWeekCounted ? "This week counts." : `This week: ${tw.sessions} of ${R.WEEK_RULE.sessions} sessions${needLift ? `, ${needLift} more lifting` : ""}.`;
  return `<button class="card" data-tab="progress" style="text-align:left;width:100%;display:grid;gap:10px">
    <div class="row between"><span class="eyebrow">Week streak</span><span class="muted small">${st.freezes ? `${plural(st.freezes, "freeze")} banked` : ""}</span></div>
    <div class="row between"><b class="display gradient" style="font-size:2.6rem">${st.current}</b><div class="pips">${pips.join("")}</div></div>
    <div class="muted small">${esc(status)}${need === 0 || st.thisWeekCounted ? "" : ""}</div></button>`;
}

function checksCard() {
  const t = today();
  const from = E.isoOf(E.weekStart(E.dn(t)));
  const done = db.records.some((r) => r.kind === "check" && r.status === "done" && r.date >= from);
  return `<button class="card next-up" data-act="checks" style="text-align:left;width:100%;border-color:rgba(41,227,255,.35)">${thumb("dead_hang")}<div><div class="eyebrow" style="color:var(--cyan)">Check week</div><div style="font-weight:700;margin-top:2px">${done ? "Numbers recorded" : "Record 3 numbers"}</div></div><span class="chip ${done ? "" : "cyan"}" ${done ? 'aria-pressed="true"' : ""}>${done ? "Done" : "Open"}</span></button>`;
}

const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
function installCard() {
  if (standalone() || settings().installDismissed) return "";
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const how = ui.installPrompt ? `<button class="btn gold" data-act="install">Add to home screen</button>` : ios ? `<span class="muted small">In Safari: tap Share, then Add to Home Screen.</span>` : `<span class="muted small">In the browser menu: Add to Home screen or Install app.</span>`;
  return `<div class="card" style="display:grid;gap:10px"><div class="row between"><span class="eyebrow">Home screen</span><button class="btn quiet small" style="min-height:30px;padding:0" data-act="install-dismiss">Hide</button></div>
    <div>Add it before your first session, then always open it from the home screen: the log is kept in the installed app.</div>${how}
    ${ios ? `<div class="muted small">On iPhone, Safari and the home-screen app keep separate logs.</div>` : ""}</div>`;
}

// Off the PC the log lives only on the phone: a monthly reminder to send the coach a copy.
function coachNudge() {
  if (S.sync.remote || CLOUD.signedIn()) return "";
  const sent = db.seen && db.seen.lastSent;
  const fresh = db.records.filter((r) => r.status === "done" && !r.unlogged && (!sent || (r.updated || "") > sent)).length;
  const days = sent ? (Date.now() - Date.parse(sent)) / 86400000 : Infinity;
  if (fresh < 6 || days < 28) return "";
  return `<div class="card" style="display:grid;gap:10px"><span class="eyebrow">Coach</span><div>${plural(fresh, "session")} not sent to the coach yet. Until you send it, the log is only on this phone.</div><button class="btn gold" data-act="send">Send to coach</button></div>`;
}

// ---------- Plan: where you are, this week, the weeks ahead ----------

function projection() {
  const t = today();
  const key = `${t}|${db.records.length}|${JSON.stringify(db.days[t] || {})}|${JSON.stringify(settings())}`;
  if (ui.projKey !== key) {
    ui.projKey = key;
    ui.proj = E.projectPlan(db.records, t, settings(), 35, db.days[t] || {});
  }
  return ui.proj;
}

function dayName(d) {
  if (d.type === "LIFT") return SESSIONS[d.session] ? SESSIONS[d.session].name : d.session === "TRAVEL" ? "Room circuit" : "Lifting";
  return { TRAVEL: "Room circuit", EASY: "Easy cardio", INTERVALS: "Intervals 4×4", OTHER: "Sport", PRE: "Not started yet" }[d.type] || "Rest";
}
function daySub(d) {
  if (d.type === "LIFT" && SESSIONS[d.session]) {
    const p = E.prescribe(d.session, db.records, { todayISO: d.date, phase: d.phase ?? (ui.plan || {}).phase ?? 1, deload: !!d.deload, settings: settings() });
    return `${SESSIONS[d.session].focus} · about ${p.minutes} min`;
  }
  if (d.type === "LIFT" || d.type === "TRAVEL") return "20 minutes, no gym";
  if (d.type === "EASY") return E.gymClosed(d.date, settings()) ? "30–45 min outside, gym closed" : "30–45 min at talk pace";
  if (d.type === "INTERVALS") return "40 min, 4 hard bouts";
  if (d.type === "OTHER") return "Counts as cardio";
  if (d.type === "PRE") return "The program starts soon";
  return "Recover. Walking is fine.";
}

function renderPlan() {
  const t = today();
  const day = db.days[t] || {};
  const plan = E.planToday(db.records, t, settings(), day);
  ui.plan = plan;
  const proj = projection();
  const ph = Math.max(0, plan.phase);
  // The next milestone the forecast reaches: a new phase, or a deload week.
  const nextPhase = proj.find((d) => d.phase > ph && (d.type === "LIFT" || d.type === "TRAVEL"));
  const nextDeload = !(plan.deload && plan.deload.deload) && proj.find((d) => d.deload);
  const steps = [0, 1, 2, 3].map((k) => `<div class="pstep ${k < ph ? "done" : k === ph ? "on" : ""}"><i></i><span>${esc(PHASES[k].name)}</span></div>`).join("");
  const notes = [
    nextPhase ? `${PHASES[nextPhase.phase].name} starts ${E.pretty(nextPhase.date).replace(/^(\w+) /, "$1 ")} if you keep to the plan.` : "",
    plan.deload && plan.deload.deload ? "This is a deload week: lighter sets, and the three check numbers." : nextDeload ? `Next deload week: from ${E.pretty(E.isoOf(E.weekStart(E.dn(nextDeload.date))))}.` : "",
  ].filter(Boolean);

  // This week, one row a day.
  const rows = plan.week
    .map((d) => {
      const tag = d.status === "done" ? `<span class="dtag done">Done</span>` : d.isToday ? `<span class="dtag now">Today</span>` : "";
      const past = d.status === "past";
      return `<button class="dayrow ${dayClass(d).replace(/\bwd\b/, "")}" data-act="peek" data-date="${d.date}"><span class="dot">${past ? "" : glyph(d)}</span><div><b>${esc(E.pretty(d.date).split(" ")[0])}${past ? "" : ` · ${esc(dayName(d))}`}</b><span>${past ? "Nothing logged" : esc(daySub(d))}</span></div>${tag}</button>`;
    })
    .join("");

  // The next four weeks as a calendar.
  const wk0 = E.weekStart(E.dn(t));
  const weeks = [];
  for (let w = 1; w <= 4; w++) {
    const cells = [];
    let deload = false;
    let wk = 0;
    for (let k = 0; k < 7; k++) {
      const iso = E.isoOf(wk0 + w * 7 + k);
      const d = proj.find((x) => x.date === iso) || { date: iso, type: "REST" };
      deload = deload || d.deload;
      wk = d.programWeek || wk;
      const cls = d.type === "LIFT" || d.type === "TRAVEL" ? "lift" : ["EASY", "INTERVALS", "OTHER"].includes(d.type) ? "cardio" : "";
      cells.push(`<button class="cal ${cls}" data-act="peek" data-date="${iso}" aria-label="${esc(E.pretty(iso))}: ${esc(dayName(d))}"><span>${+iso.slice(8)}</span><i>${cls ? glyph({ ...d, status: "planned" }) : ""}</i></button>`);
    }
    weeks.push(`<div class="calweek"><div class="calwk">${wk > 0 ? `Week ${wk}` : ""}${deload ? `<em>Deload</em>` : ""}</div><div class="calrow">${cells.join("")}</div></div>`);
  }

  return `<section class="screen">
    <div class="topbar"><div class="page-heading"><h1>Your plan</h1><p>${plan.programWeek > 0 ? `Program week ${plan.programWeek}` : "Before week 1"}</p></div><button class="icon-btn" data-act="settings" aria-label="Settings">${SVG.gear}</button></div>
    <div class="card" style="display:grid;gap:14px">
      <span class="eyebrow">Where you are</span>
      <div class="psteps">${steps}</div>
      <div><b>${esc(PHASES[ph].name)}</b><div class="muted small">${esc(PHASES[ph].label)}</div></div>
      ${notes.length ? `<ul class="reasons" style="margin:0">${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
    </div>
    <div class="card" style="display:grid;gap:4px"><div class="row between" style="margin-bottom:6px"><span class="eyebrow">This week</span>${plan.targets ? `<span class="muted small">${plan.liftsDone}/${plan.targets.lifts} lifts · ${plan.cardioDone}/${plan.targets.cardio} cardio</span>` : ""}</div>${rows}</div>
    <div class="card" style="display:grid;gap:10px"><div class="row between"><span class="eyebrow">The next 4 weeks</span><span class="muted small">Tap a day</span></div>
      <div class="calhead">${["S", "M", "T", "W", "T", "F", "S"].map((x) => `<span>${x}</span>`).join("")}</div>${weeks.join("")}
      <div class="muted small">A forecast: if a day goes differently, the days after it move. The app always re-plans from what you actually did.</div></div>
    ${plan.phase >= 1 ? meterCard(plan) : ""}
    <div class="card" style="display:grid;gap:10px"><span class="eyebrow">How the plan works</span>
      <ul class="reasons" style="margin:0"><li>Three full-body lifting days during re-entry, then four upper/lower days with two cardio days.${E.settingsWithDefaults(settings()).thuClosed ? " Thursday is always cardio without the gym." : ""}</li><li>Miss a day and the week re-plans itself. Nothing is lost; just open the app.</li><li>Back after a break: the weights drop for you, then climb back over a few sessions.</li><li>Every eighth week is lighter (a deload), so the body catches up, and you record three check numbers.</li></ul>
      <button class="btn quiet small" style="justify-self:start;padding:0;min-height:30px" data-act="explain" data-k="how">How each day is chosen ›</button>
      <button class="btn quiet small" style="justify-self:start;padding:0;min-height:30px" data-act="explain" data-k="basis">What this programme is based on ›</button></div>
  </section>`;
}

// One day, opened from the week strip or the calendar: what was done, or what is planned.
function peekDay(iso) {
  const t = today();
  const done = E.dayRecord(db.records, iso);
  const head = (eyebrow, title, sub) => `<div class="eyebrow">${esc(eyebrow)}</div><h2>${esc(title)}</h2>${sub ? `<p class="muted" style="margin:0">${esc(sub)}</p>` : ""}`;
  const when = iso === t ? "Today" : iso === E.addDays(t, 1) ? "Tomorrow" : E.pretty(iso);
  let body;
  if (done) {
    const r = done.rec;
    const lines = [];
    if (r.kind === "lift" || r.kind === "travel") {
      const by = new Map();
      for (const s of (r.sets || []).filter((x) => x.done && !x.warm)) {
        if (!by.has(s.ex)) by.set(s.ex, []);
        // Each set in the unit it was lifted in, marked when that is not the one in use now.
        const su = s.u === "lb" ? "lb" : "kg";
        by.get(s.ex).push(s.w !== null && s.w !== undefined && r.kind === "lift" && L.hasWeight(s.ex) ? (L.plateOf(s.ex, SD()) ? `P${L.plateN(s.w, L.plateOf(s.ex, SD()))}×${s.r}` : `${L.num(s.w, su)}${su !== L.unitOf(s.ex, SD()) ? su : ""}×${s.r}`) : `${s.r}`);
      }
      for (const [ex, sets] of by) lines.push(`<div class="pv" data-guide="${ex}">${thumb(ex)}<b>${esc(exInfo(ex).short || exInfo(ex).name)}</b><span class="pv-sets">${esc(sets.join("  "))}</span></div>`);
    }
    const what = r.kind === "lift" ? (SESSIONS[r.session] ? SESSIONS[r.session].name : "Lifting") : r.kind === "travel" ? "Room circuit" : r.kind === "other" ? r.activity || "Sport" : r.mode === "intervals" ? "Intervals 4×4" : "Easy cardio";
    const bits = [r.minutes ? `${r.minutes} min` : "", r.sets && r.sets.length ? plural(r.sets.filter((x) => !x.warm).length, "set") : "", r.prs && r.prs.length ? plural(r.prs.length, "PR") : "", r.unlogged ? "added afterwards" : ""].filter(Boolean);
    body = `${head(`${when} · done`, what, bits.join(" · "))}${lines.length ? `<div class="preview">${lines.join("")}</div>` : ""}`;
  } else if (iso < t) {
    body = ADJUST.extrasFor(db.records, iso).length ? head(when, "Extra work recorded", "No guided session was recorded that day. Your extra sets are below.") : head(when, "Nothing logged", "No session was recorded that day.");
  } else {
    const p = iso === t ? { ...(ui.plan || E.planToday(db.records, t, settings(), db.days[t] || {})).today, phase: (ui.plan || {}).phase, deload: ui.plan && ui.plan.deload && ui.plan.deload.deload, ramp: ui.plan && ui.plan.ramp } : projection().find((d) => d.date === iso);
    if (!p) body = head(when, "Too far ahead", "The plan looks five weeks ahead.");
    else if (p.type === "LIFT" && p.session === "TRAVEL") body = `${head(when, "Room circuit", "20 minutes, no gym.")}<div class="preview">${TRAVEL.items.map((it) => `<div class="pv" data-guide="${it.ex}">${thumb(it.ex)}<b>${esc(exInfo(it.ex).short || exInfo(it.ex).name)}</b><span class="pv-sets">${esc(it.reps)}</span></div>`).join("")}</div>`;
    else if (p.type === "LIFT" && SESSIONS[p.session]) {
      const pr = E.prescribe(p.session, db.records, { todayISO: iso, phase: p.phase, ramp: iso === t ? p.ramp : null, deload: !!p.deload, settings: settings() });
      const S1 = SESSIONS[p.session];
      body = `${head(`${when}${p.deload ? " · deload" : ""}`, S1.name, `${S1.focus} · about ${pr.minutes} min · stop ${pr.rirText} reps short`)}
        <div class="preview">${previewRows(pr)}</div>
        ${iso === t ? "" : `<p class="muted small" style="margin:0">A forecast. The weights are set on the day, from your last sessions.</p>`}`;
    } else if (p.type === "EASY") {
      const c = E.cardioFor("EASY", Math.max(1, p.phase || 1), iso, settings());
      body = head(when, "Easy cardio", `${c.range[0]}–${c.range[1]} minutes ${c.outside ? "without the gym (closed on Thursdays): a brisk walk, run-walk, bicycle or swim" : "on any machine"}, at a pace where you can still talk.`);
    } else if (p.type === "INTERVALS") body = head(when, "Intervals 4×4", "10 minutes easy, then 4 hard bouts of 4 minutes with 3 easy minutes between, then 5 minutes easy.");
    else if (p.type === "PRE") body = head(when, "Not started yet", "The program starts with a light first session.");
    else body = head(when, "Rest", "A recovery day. Sleep and protein do the work.");
  }
  openSheet(`<div class="guide">${body}${iso <= t ? `${ADJUST.renderExtras(iso)}<button class="btn block" data-act="extra-work" data-date="${esc(iso)}">Record extra exercises</button>` : ""}<button class="btn block" data-close>Close</button></div>`);
  $$("[data-guide]", $("#sheetBody")).forEach((b) => b.addEventListener("click", () => openGuide(b.dataset.guide)));
}

// ---------- Actions ----------

async function appAct(act, el) {
  const t = today();
  switch (act) {
    case "start": {
      const plan = E.planToday(db.records, t, settings(), db.days[t] || {});
      if (!plan.recovery.checked) return JOURNEY.openSoreness(t, () => {
        const revised = E.planToday(db.records, t, settings(), db.days[t] || {});
        if (revised.today.type !== plan.today.type) { render(); return toast(revised.warning || revised.today.reasons[0] || "Today's session changed after your check-in. Review it before starting.", null, null, 7000); }
        return appAct("start");
      });
      const T = plan.today;
      if (T.type === "LIFT") RUN.startLift(T.session, plan);
      else if (T.type === "EASY") RUN.startCardio("easy", plan);
      else if (T.type === "INTERVALS") RUN.startCardio("intervals", plan);
      window.scrollTo({ top: 0 });
      return;
    }
    case "extra-cardio": {
      const plan = E.planToday(db.records, t, settings(), db.days[t] || {});
      if (!plan.recovery.checked) return JOURNEY.openSoreness(t, () => appAct("extra-cardio"));
      ui.finish = null;
      return RUN.startCardio("easy", plan, { minutes: 20 });
    }
    case "alt":
      return altAction(el.dataset.k);
    case "change-today":
      FX.SFX.tap();
      return changeSheet();
    case "peek":
      FX.SFX.tap();
      return peekDay(el.dataset.date);
    case "guide":
      return openGuide(el.dataset.ex);
    case "mobility": {
      const plan = E.planToday(db.records, t, settings(), db.days[t] || {});
      if (!plan.recovery.checked) return JOURNEY.openSoreness(t, () => appAct("mobility"));
      return RUN.startMobility();
    }
    case "mobility-info":
      return mobilitySheet();
    case "checks":
      return checksSheet();
    case "settings":
      return settingsSheet();
    case "bodyweight":
      FX.SFX.tap();
      return bodyweightSheet();
    case "records-all":
      ui.recordsAll = true;
      render();
      return;
    case "neck-check":
      FX.SFX.tap();
      return neckSheet();
    case "explain-sets":
      return explainSheet("sets");
    case "explain":
      return explainSheet(el.dataset.k);
    case "install":
      if (ui.installPrompt) {
        ui.installPrompt.prompt();
        ui.installPrompt = null;
        render();
      }
      return;
    case "install-dismiss":
      setSettings({ installDismissed: true });
      render();
      return;
    case "finish-close":
      if (ui.updateReady) return location.reload();
      ui.finish = null;
      ui.tab = "today";
      render();
      window.scrollTo({ top: 0 });
      return;
    case "prog-view":
      ui.progView = el.dataset.view;
      render();
      window.scrollTo({ top: 0 });
      return;
    case "open-studio":
      ui.tab = "progress";
      ui.progView = "studio";
      render();
      window.scrollTo({ top: 0 });
      return;
    case "open-progress":
      ui.tab = "progress";
      ui.progView = "overview";
      render();
      window.scrollTo({ top: 0 });
      return;
    case "body-range":
      ui.bodyRange = el.dataset.r;
      return render();
    case "tape-pick":
      ui.tapePick = el.dataset.f;
      return render();
    case "body-log":
      return bodyLogSheet();
    case "food-day":
      ui.foodDay = ui.foodDay === "y" ? "t" : "y";
      return render();
    case "food-sec":
      ui.foodSec = el.dataset.sec;
      ui.foodGroup = null;
      return render();
    case "food-grp":
      ui.foodGroup = el.dataset.grp;
      return render();
    case "food-log":
      return logFood(el.dataset.key, el.dataset.sec);
    case "food-size":
      return logOther(el.dataset.size, el.dataset.sec);
    case "food-edit":
      return foodEditSheet(el.dataset.id);
    case "measure":
      return measureSheet();
    case "send":
      return sendToCoach();
    case "import":
      return pickImport();
    case "reload":
      return location.reload();
    case "drop-active": {
      const r = RUN.active();
      if (r) S.removeRecord(db, r.id);
      FX.keepAwake(false);
      render();
      return;
    }
    case "lib":
      ui.lib = el.dataset.k;
      render();
      return;
  }
}

function altAction(k) {
  const t = today();
  FX.SFX.tap();
  if (k === "hard") return hardDaySheet();
  if (k === "extra-work") return ADJUST.openExtras(t);
  if (k === "plan") S.setDay(db, t, { choice: null, shortSleep: false });
  else if (k === "sleep") S.setDay(db, t, { shortSleep: true });
  else if (["express", "travel", "fullbody", "rest", "lift", "cardio"].includes(k)) S.setDay(db, t, { choice: k });
  else if (k === "other") return otherSheet();
  else if (k === "unlogged") return unloggedSheet();
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// ---------- Finish screen ----------

const TITLES = ["Done", "Banked", "In the books", "Locked in", "That's a wrap", "Session done", "Stronger", "Another one", "Delivered", "Logged"];

function finishScreen({ rec, before, title, small }) {
  const t = rec.date;
  const rw = R.diffRewards(before, db.records, t);
  const nDone = db.records.filter((r) => r.status === "done" && ["lift", "travel", "cardio", "other"].includes(r.kind)).length;
  const word = TITLES[nDone % TITLES.length];
  const fact = small ? null : nextFact();
  const points = Math.max(0, JOURNEY.rewardWallet(db.records, t).earned - JOURNEY.rewardWallet(before, t).earned);
  ui.finish = { rec, rw, title, small, word, fact, points, insight: small ? null : dayLine(rec.day) || insightFor(rec, before), beforeXP: rw.total - rw.xp, lucky: R.lucky(rec) };
  ui.after = () => {
    const bar = $("#finXP");
    if (bar) bar.style.width = `${Math.round(rw.level.pct * 100)}%`;
  };
  render();
  window.scrollTo({ top: 0 });
  if (small) {
    FX.SFX.badge();
    FX.buzz([30, 50, 30]);
    FX.burst(innerWidth / 2, innerHeight * 0.28, 50, false);
  } else FX.sessionDone(word, title);
  if (rw.levelUp) FX.levelUp(rw.levelUp, R.tierFor(rw.levelUp).name);
  rw.badges.forEach((b, i) => FX.badge(b.name, (rw.levelUp ? 3200 : 1800) + i * 1500));
  if (rw.muscles.length && !small) FX.badge(rw.muscles.map((m) => `${m.name} level ${m.level}`).join(", "), (rw.levelUp ? 3200 : 1800) + rw.badges.length * 1500);
  if (ui.finish.lucky && !small) FX.banner("Lucky session: double XP", 2400);
}

function renderFinish() {
  const f = ui.finish;
  const r = f.rec;
  const rw = f.rw;
  const lvBefore = R.levelFor(f.beforeXP);
  const startPct = rw.levelUp ? 0 : lvBefore.pct;
  const tier = R.tierFor(rw.level.level);
  const st = R.streakState(db.records, r.date);
  const tiles = [];
  if (r.kind === "lift" || r.kind === "travel") {
    const U = UNIT();
    // The same count as Progress: weight × reps, without assistance, seconds or metres.
    const vol = L.toU(r.sets.reduce((v, s) => v + R.setVolume(s), 0), U);
    tiles.push([`${r.sets.length}${r.plannedSets ? `/${r.plannedSets}` : ""}`, "sets"], [`${r.minutes}`, "minutes"]);
    // On target says more about the session than the kilos (fewer reps at a heavier weight move less).
    if (r.onTarget) tiles.push([`${r.onTarget[0]}/${r.onTarget[1]}`, "on target"]);
    else if (vol) tiles.push([vol >= 10000 ? `${(vol / 1000).toFixed(1)}k` : `${Math.round(vol)}`, `${U} moved`]);
    if (r.prs.length && !r.onTarget) tiles.push([`${r.prs.length}`, r.prs.length === 1 ? "PR" : "PRs"]);
  } else if (r.kind === "check") {
    for (const c of CHECKS) if (r.values && r.values[c.id] !== undefined) tiles.push([`${r.values[c.id]}`, c.label.toLowerCase()]);
    if (r.values && r.values.bodyweight !== undefined) tiles.push([bwNum(r.values.bodyweight, UNIT()), `${UNIT()} body weight`]);
  } else tiles.push([`${r.minutes || 0}`, "minutes"]);
  tiles.push([`+${rw.xp}`, f.lucky ? "XP, doubled" : "XP"]);
  const prs = (r.prs || []).map((p, i) => `<div class="pr-item" style="animation-delay:${0.3 + i * 0.12}s"><b>PR</b><div><div style="font-weight:700">${esc(exInfo(p.ex).short || exInfo(p.ex).name)}</div><div class="muted small">${esc(p.text)}</div></div></div>`).join("");
  const badges = rw.badges.map((b, i) => `<div class="badge-card" style="animation-delay:${0.5 + i * 0.15}s"><div class="medal">${esc(badgeGlyph(b))}</div><div><div class="eyebrow">New badge</div><div style="font-weight:700">${esc(b.name)}</div><div class="muted small">${esc(b.desc)}</div></div></div>`).join("");
  const extra =
    r.kind === "cardio"
      ? `<div class="card" style="width:100%;display:grid;gap:12px;text-align:left"><div class="eyebrow">Optional</div>
        ${r.mode === "intervals" ? `<label class="big-input"><input inputmode="decimal" data-fin="score" value="${esc(r.score ?? "")}" placeholder="–"><span>Average of the 4 hard bouts, in watts or km/h</span></label>` : ""}
        <label class="big-input"><input inputmode="numeric" data-fin="avgHr" value="${esc(r.avgHr ?? "")}" placeholder="–"><span>Average heart rate</span></label></div>`
      : "";
  const streakLine = st.thisWeekCounted && !R.streakState(db.records.filter((x) => x.id !== r.id), r.date).thisWeekCounted ? `<div class="chip" aria-pressed="true">This week counts: streak ${st.current}</div>` : "";
  return `<section class="screen finish">
    <div class="eyebrow">${esc(f.title)}${r.minutes ? ` · ${r.minutes} min` : ""}</div>
    <h1 class="gradient">${esc(f.small ? "Done" : f.word)}</h1>
    ${streakLine}
    <div class="stats">${tiles.map(([b, s]) => `<div class="stat"><b>${esc(b)}</b><span>${esc(s)}</span></div>`).join("")}</div>
    ${f.points ? `<div class="finish-points"><b>+${f.points} reward points</b><span>${f.points > JOURNEY.POINTS.day ? "Your weekly consistency bonus is in, too." : "One more day of showing up."}</span></div>` : ""}
    ${nextUpsCard(r)}
    ${r.session === "GYM_LIGHT" ? `<div class="card"><p>Light gym work complete. If you feel comfortable, finish with 20 minutes of easy cardio at a talking pace.</p><button class="btn" data-act="extra-cardio">Start 20-minute easy cardio</button></div>` : ""}
    ${prs ? `<div class="pr-list">${prs}</div>` : ""}
    ${badges}
    <div class="card" style="width:100%;display:grid;gap:10px;text-align:left">
      <div class="row between"><span class="eyebrow">Level ${rw.level.level} · ${esc(tier.name)}</span><span class="muted small">${rw.level.need - rw.level.into} XP to level ${rw.level.level + 1}</span></div>
      <div class="xpbar"><i id="finXP" style="width:${Math.round(startPct * 100)}%"></i></div>
      ${rw.muscles.length ? `<div class="row wrap" style="gap:8px">${rw.muscles.map((m) => `<span class="chip" aria-pressed="true">${esc(m.name)} level ${m.level}</span>`).join("")}</div>` : ""}</div>
    ${f.insight ? `<div class="fact" style="border-left-color:var(--gold);background:rgba(255,200,61,.05)">${esc(f.insight)}</div>` : ""}
    ${f.fact ? `<div class="fact">${esc(f.fact.text)}<small>${esc(f.fact.source)}</small></div>` : ""}
    ${extra}
    <button class="btn quiet block" data-act="extra-work" data-date="${esc(r.date)}">Record extra exercises</button>
    <button class="start" data-act="finish-close">Back to today</button>
  </section>`;
}

// What this session earned, from the rule that sets the next session (engine.js earnedBy).
function nextUpsCard(rec) {
  const ups = E.earnedBy(db.records, rec, settings());
  if (!ups.length) return "";
  const U = (x, w) => L.wText(x.ex, w, L.unitOf(x.ex, SD()), SD());
  const load = (x) => EXERCISES[x.ex].load;
  const to = (x) => (load(x) === "assist" ? (x.w > 0 ? `${U(x, x.w)} of help` : "no help") : load(x) === "bodyweight" ? `+${U(x, x.w)}` : U(x, x.w));
  const from = (x) => (rec.session === "TEST" || !x.from ? "" : `<s>${esc(U(x, x.from))}</s>`);
  return `<div class="card ups"><div class="eyebrow">${rec.session === "TEST" ? "Your weights from this test" : "Unlocked for next time"}</div>
    ${ups.map((x, i) => `<div class="uprow" style="animation-delay:${0.35 + i * 0.1}s"><span>${esc(exInfo(x.ex).short || exInfo(x.ex).name)}</span><span>${from(x)}<b>${esc(to(x))}</b></span></div>`).join("")}</div>`;
}

const dayLine = (d) =>
  !d
    ? null
    : d.kind === "strong"
      ? `Strong day: above plan on ${d.n} of ${d.of} lifts. Steps up are capped, so one great day cannot set your weights too high.`
      : `Below plan on ${d.n} of ${d.of} lifts. A short night or a hard day does that. No weight drops after a single session.`;

// Each muscle's own level (rewards.js muscleLevels). The neck shows once he trains it.
function musclesCard() {
  const rows = R.muscleLevels(db.records).filter((m) => m.id !== "neck" || m.sets || settings().neckCleared);
  return `<div class="card"><div class="row between" style="margin-bottom:12px"><span class="eyebrow">Muscle levels</span><span class="muted small">from hard sets</span></div>
    <div class="meter">${rows.map((m) => `<div class="mrow" role="img" aria-label="${m.name}, level ${m.level}, ${plural(m.toGo, "set")} to level ${m.level + 1}"><span class="mname">${esc(m.name)}</span><div class="mbar"><i style="width:${Math.round(m.pct * 100)}%"></i></div><span class="mnum">Lv ${m.level}</span></div>`).join("")}</div></div>`;
}

function badgeGlyph(b) {
  const m = b.id.match(/\d+/);
  return m ? (Number(m[0]) >= 1000 ? `${Number(m[0]) / 1000}k` : m[0]) : b.name.slice(0, 1);
}

function nextFact() {
  if (!FACTS.length) return null;
  const seen = new Set(db.seen.facts || []);
  let pick = FACTS.find((f) => !seen.has(f.id));
  if (!pick) {
    db.seen.facts = [];
    pick = FACTS[0];
  }
  db.seen.facts = [...(db.seen.facts || []), pick.id];
  S.save(db);
  return pick;
}

// A line about his own numbers: the biggest estimated-max gain on a lift done today.
function insightFor(rec, before) {
  if (rec.kind !== "lift" || !rec.sets || !rec.sets.length) return null;
  const S1 = E.settingsWithDefaults(settings());
  const eff = (id, w) => (EXERCISES[id].load === "assist" ? S1.bodyweight - (w || 0) : w || 0);
  let best = null;
  const seenEx = new Set();
  for (const s of rec.sets) {
    if (seenEx.has(s.ex) || !["db", "machine", "cable", "barbell", "assist"].includes(EXERCISES[s.ex].load)) continue;
    seenEx.add(s.ex);
    const todayBest = Math.max(...rec.sets.filter((x) => x.ex === s.ex && x.r <= 12).map((x) => E.e1rm(eff(s.ex, x.w), x.r)), 0);
    const hist = E.exerciseHistory(before, s.ex, rec.date);
    if (!hist.length) continue;
    const first = hist[hist.length - 1];
    const firstBest = Math.max(...first.sets.filter((x) => x.r <= 12).map((x) => E.e1rm(eff(s.ex, x.w), x.r)), 0);
    if (!firstBest || !todayBest) continue;
    const gain = todayBest / firstBest - 1;
    const days = E.dn(rec.date) - E.dn(first.date);
    if (days >= 14 && gain > 0.03 && (!best || gain > best.gain)) best = { ex: s.ex, gain, since: first.date };
  }
  if (!best) return null;
  return `${exInfo(best.ex).short || exInfo(best.ex).name}: your estimated max is up ${Math.round(best.gain * 100)}% since ${E.pretty(best.since).replace(/^\w+ /, "")}.`;
}

// ---------- Progress ----------

const KEY_LIFTS = ["db_shoulder_press", "cable_lateral", "db_lateral", "lat_pulldown", "pull_up", "single_arm_cable_row", "incline_db_press", "chest_press", "chest_supported_row", "hack_squat", "rdl", "bulgarian_split_squat", "leg_press", "incline_db_curl", "preacher_curl", "overhead_rope_ext"];

// Overview keeps motivation together; details and personal goals each have their own view.
function renderProgress() {
  const t = today();
  const view = ["body", "training", "studio"].includes(ui.progView) ? ui.progView : "overview";
  const top = `<div class="topbar"><div class="page-heading"><h1>Your progress</h1><p>Small steps, adding up.</p></div><button class="icon-btn" data-act="settings" aria-label="Settings">${SVG.gear}</button></div>
    <div class="seg progress-tabs" role="group" aria-label="Progress views">${[["overview", "Overview"], ["body", "Body"], ["training", "Training"], ["studio", "Studio"]].map(([id, name]) => `<button class="${view === id ? "on" : ""}" aria-pressed="${view === id}" data-act="prog-view" data-view="${id}">${name}</button>`).join("")}</div>`;
  if (view === "overview") return `<section class="screen progress-screen">${top}${JOURNEY.renderOverview()}</section>`;
  if (view === "studio") return `<section class="screen progress-screen">${top}${JOURNEY.renderStudio()}</section>`;
  if (view === "body") return `<section class="screen">${top}${bodyView(t)}</section>`;
  const xp = R.xpFor(db.records, t);
  const lv = R.levelFor(xp);
  const tier = R.tierFor(lv.level);
  const nextTier = R.TIERS.find((x) => x.from > lv.level);
  const s = R.stats(db.records, t);
  const st = s.streakState;
  const got = new Set(R.earnedBadges(db.records, t));
  return `<section class="screen">
    ${top}
    <div class="card" style="display:grid;gap:12px">
      <div class="row" style="gap:14px"><div class="medal" style="width:64px;height:64px;font-size:1.5rem">${lv.level}</div>
        <div class="grow"><div class="eyebrow">${esc(tier.name)} tier</div><div style="font-family:var(--display);font-size:1.8rem;line-height:1">Level ${lv.level}</div>
        <div class="muted small">${xp.toLocaleString("en")} XP · ${(lv.need - lv.into).toLocaleString("en")} to level ${lv.level + 1}${nextTier ? ` · ${esc(nextTier.name)} at level ${nextTier.from}` : ""}</div></div></div>
      <div class="xpbar"><i style="width:${Math.round(lv.pct * 100)}%"></i></div></div>
    ${streakCard()}
    <div class="stat-trio">
      <div class="stat"><b>${s.lifts}</b><span>lifting sessions</span></div>
      <div class="stat"><b>${s.prs}</b><span>personal records</span></div>
      ${(() => {
        const U = UNIT();
        const v = Math.round(L.toU(s.volume, U));
        return `<div class="stat"><b>${v >= 10000 ? Math.round(v / 1000) + "k" : v}</b><span>${U} moved</span></div>`;
      })()}
    </div>
    ${musclesCard()}
    ${recordsCard(t)}
    ${heatmap(t)}
    ${checksTable()}
    <div class="card"><div class="row between" style="margin-bottom:12px"><span class="eyebrow">Badges</span><span class="muted small">${got.size} of ${R.BADGES.length}</span></div>
      <div class="badges">${[...R.BADGES].sort((a, b) => (got.has(b.id) ? 1 : 0) - (got.has(a.id) ? 1 : 0)).map((b) => `<div class="badge ${got.has(b.id) ? "got" : ""}" title="${esc(b.desc)}"><div class="medal ${got.has(b.id) ? "" : "locked"}">${esc(badgeGlyph(b))}</div>${esc(b.name)}</div>`).join("")}</div></div>
    ${coachCard()}
  </section>`;
}

function heatmap(t) {
  const end = E.weekStart(E.dn(t)) + 6;
  const start = end - 7 * 12 + 1;
  const byDay = new Map();
  for (const r of db.records) {
    if (r.status !== "done") continue;
    const d = E.dn(r.date);
    if (d < start || d > end) continue;
    const k = r.kind === "lift" || r.kind === "travel" ? "l" : r.kind === "cardio" || r.kind === "other" ? "c" : r.kind === "mobility" ? "m" : "";
    const cur = byDay.get(d);
    if (k === "l" || (k === "c" && cur !== "l") || (k === "m" && !cur)) byDay.set(d, k);
  }
  const td = E.dn(t);
  const cells = [];
  for (let d = start; d <= end; d++) cells.push(`<i class="${byDay.get(d) || ""} ${d === td ? "t" : ""}"></i>`);
  return `<div class="card"><div class="row between" style="margin-bottom:12px"><span class="eyebrow">Last 12 weeks</span><span class="muted small"><span style="color:var(--gold)">lift</span> · <span style="color:var(--cyan)">cardio</span> · mobility</span></div>
    <div class="heat">${cells.join("")}</div></div>`;
}

// His best set on every exercise he has done, with the trend of his estimated max (weights) or reps.
function recordsCard(t) {
  const S1 = SD();
  const lifts = db.records.filter((r) => r.status === "done" && r.kind === "lift");
  const lastOn = new Map();
  for (const r of lifts)
    for (const s of r.sets || [])
      if (s.done && !s.warm && EXERCISES[s.ex] && EXERCISES[s.ex].load !== "none" && r.date > (lastOn.get(s.ex) || "")) lastOn.set(s.ex, r.date);
  if (!lastOn.size) return `<div class="card"><span class="eyebrow">Your records</span><div class="empty">Your best set on every exercise shows here after the first session.</div></div>`;
  const recent = new Set(lifts.filter((r) => E.dn(t) - E.dn(r.date) <= 7).flatMap((r) => (r.prs || []).map((p) => p.ex)));
  const ids = [...lastOn.keys()].sort((a, b) => lastOn.get(b).localeCompare(lastOn.get(a)) || (KEY_LIFTS.indexOf(a) + 99) % 99 - (KEY_LIFTS.indexOf(b) + 99) % 99);
  const rows = ids.map((id) => {
    const best = L.bestOf(id, db.records, S1);
    if (!best) return "";
    const u = L.unitOf(id, S1);
    const weighted = L.hasWeight(id) && (EXERCISES[id].unit || "reps") === "reps";
    const pts = E.exerciseHistory(db.records, id, E.addDays(t, 1))
      .slice(0, 14)
      .reverse()
      .map((h) => Math.max(...h.sets.map((s) => (weighted ? E.e1rm(L.effective(EXERCISES[id], s.w, S1), Math.min(s.r || 0, 30)) : s.r || 0))));
    return `<button class="lift-row" data-act="guide" data-ex="${id}">${thumb(id)}<div><div style="font-weight:700;font-size:.92rem">${esc(exInfo(id).short || exInfo(id).name)}${recent.has(id) ? ' <span class="prtag">PR</span>' : ""}</div><div class="best">Best ${esc(RUN.fmtSet(id, best.w, best.r, best.u))} · ${esc(shortDate(best.date, t))}</div></div>${spark(pts)}</button>`;
  });
  const all = rows.filter(Boolean);
  const shown = ui.recordsAll ? all : all.slice(0, 8);
  const more = all.length > shown.length ? `<button class="btn quiet block" data-act="records-all">Show all ${all.length}</button>` : "";
  return `<div class="card"><div class="row between" style="margin-bottom:6px"><span class="eyebrow">Your records</span><span class="muted small">best set · trend</span></div>${shown.join("")}${more}</div>`;
}

// Body weight: what he tells the app. It sets the first guesses and the assisted pull-ups.
function setBodyweight(kgVal) {
  const t = today();
  const log = (settings().bwLog || []).filter((x) => x && x.d !== t);
  log.push({ d: t, kg: kgVal, t: S.nowISO() });
  setSettings({ bodyweight: kgVal, bwLog: log.slice(-200) });
}

function bodyweightSheet(after) {
  const S1 = SD();
  const U = S1.unit;
  const step = U === "lb" ? 1 : 0.5;
  openSheet(`<div class="guide"><div class="eyebrow">Body weight</div><h2>What do you weigh?</h2>
    <p class="muted small" style="margin:0">In the morning, before eating, gives the steadiest number. It sets the first guesses for new exercises and the assisted pull-ups.</p>
    <div class="dial">
      <button class="dial-btn" data-bwd="${-step}" aria-label="Minus ${step}">−<small>${step}</small></button>
      <div class="dial-val"><input id="bwIn" inputmode="decimal" enterkeyhint="done" autocomplete="off" value="${esc(bwNum(S1.bodyweight, U))}" aria-label="Body weight"><span>${U.toUpperCase()}</span></div>
      <button class="dial-btn" data-bwd="${step}" aria-label="Plus ${step}">+<small>${step}</small></button>
    </div>
    <button class="start" id="bwSave">Save</button>
    <button class="btn quiet block" data-close>Cancel</button></div>`);
  const body = $("#sheetBody");
  const inp = $("#bwIn", body);
  $$("[data-bwd]", body).forEach((b) =>
    b.addEventListener("click", () => {
      const v = Number(inp.value.replace(",", ".")) || 0;
      inp.value = String(Math.max(0, Math.round((v + Number(b.dataset.bwd)) * 10) / 10));
      FX.SFX.tap();
    }),
  );
  $("#bwSave", body).addEventListener("click", () => {
    const v = Number(inp.value.replace(",", "."));
    const kgVal = L.fromU(v, U);
    if (!(kgVal >= 30 && kgVal <= 300)) return toast(`Enter a body weight in ${U}.`);
    setBodyweight(kgVal);
    closeSheet();
    FX.SFX.tap();
    toast(`Body weight: ${bwNum(kgVal, U)} ${U}`);
    if (after) after();
    else render();
  });
}

function spark(pts) {
  if (pts.length < 2) return `<svg viewBox="0 0 92 34"></svg>`;
  const lo = Math.min(...pts);
  const hi = Math.max(...pts);
  const span = hi - lo || 1;
  const xy = pts.map((p, i) => [(i / (pts.length - 1)) * 90 + 1, 32 - ((p - lo) / span) * 28]);
  const last = xy[xy.length - 1];
  return `<svg viewBox="0 0 92 34" aria-hidden="true"><polyline points="${xy.map((p) => p.map((v) => v.toFixed(1)).join(",")).join(" ")}" fill="none" stroke="var(--gold)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3" fill="var(--gold)"/></svg>`;
}

function checksTable() {
  const checks = db.records.filter((r) => r.kind === "check" && r.status === "done").sort((a, b) => (a.date < b.date ? 1 : -1));
  if (!checks.length) return "";
  const U = UNIT();
  const cols = [...CHECKS.map((c) => ({ id: c.id, head: c.short || c.label })), { id: "bodyweight", head: U }];
  const cell = (r, id) => (r.values && r.values[id] !== undefined && r.values[id] !== null ? (id === "bodyweight" ? bwNum(r.values[id], U) : r.values[id]) : "–");
  const year = (r) => (r.date.slice(0, 4) === today().slice(0, 4) ? r.date.slice(5) : r.date.slice(2));
  return `<div class="card"><div class="eyebrow" style="margin-bottom:8px">Check numbers</div><table class="mini"><thead><tr><th>Date</th>${cols.map((c) => `<th>${esc(c.head)}</th>`).join("")}</tr></thead>
    <tbody>${checks.map((r) => `<tr><td>${esc(year(r))}</td>${cols.map((c) => `<td>${esc(cell(r, c.id))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

function syncLine() {
  const s = S.sync;
  if (CLOUD.signedIn() && s.status !== "error") {
    if (s.cloud) return `<span class="sync-dot ok"></span>Saved online${s.last ? ` at ${new Date(s.last).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}. The coach sees it.`;
    return `<span class="sync-dot"></span>Saved on this phone. It goes online when you have a connection.`;
  }
  if (s.remote && s.status === "ok") return `<span class="sync-dot ok"></span>Synced with the coach's copy${s.last ? ` at ${new Date(s.last).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}`;
  if (s.status === "error") return `<span class="sync-dot err"></span>${esc(s.error || "Sync failed")}`;
  const sent = db.seen && db.seen.lastSent;
  const days = sent ? Math.floor((Date.now() - Date.parse(sent)) / 86400000) : null;
  const when = days === null ? "Not sent to the coach yet." : days === 0 ? "Last sent to the coach today." : `Last sent to the coach ${plural(days, "day")} ago.`;
  return `<span class="sync-dot"></span>Saved on this phone. ${when}`;
}

function coachCard() {
  return `<div class="card" style="display:grid;gap:12px"><span class="eyebrow">Coach</span>
    <div class="small" id="syncStatus">${syncLine()}</div>
    <div class="session-actions"><button class="btn gold" data-act="send">Send to coach</button><button class="btn" data-act="import">Import a file</button></div></div>`;
}

async function sendToCoach() {
  const how = await S.sendToCoach(db, today());
  if (how === "downloaded") toast("Saved as a file. Put it in the coach's folder or send it to yourself.");
  else if (how === "shared") toast("Sent.");
  if (how === "downloaded" || how === "shared") {
    db.seen = { ...(db.seen || {}), lastSent: S.nowISO() };
    S.save(db);
    const el = $("#syncStatus");
    if (el) el.innerHTML = syncLine();
  }
}

// The file picker sends the app to the background and a redraw on return would lose an input
// inside the screen, so the picker lives outside it.
function pickImport() {
  let input = document.getElementById("importPick");
  if (!input) {
    input = document.createElement("input");
    input.type = "file";
    input.id = "importPick";
    input.accept = "application/json,.json";
    input.hidden = true;
    document.body.appendChild(input);
    input.addEventListener("change", async () => {
      const file = input.files && input.files[0];
      if (!file) return;
      try {
        db = await S.importFile(() => db, file);
        applyPrefs();
        toast("Imported and merged.");
        render();
      } catch (err) {
        toast(err.message || "Could not read that file.");
      } finally {
        input.value = "";
      }
    });
  }
  input.click();
}

// Another open copy of the app (a browser tab beside the installed app) saved: take its changes
// in and save the union, so neither copy overwrites the other.
function takeIn(other) {
  if (!other) return;
  const merged = mergeLogs(db, other);
  if (sameContent(merged, db)) return;
  db = merged;
  S.save(db);
  applyPrefs();
  const editing = document.activeElement && document.activeElement.tagName === "INPUT";
  if (!editing && !sheetOpen()) render();
}

// ---------- Library ----------

const LIB = [
  ["all", "All"],
  ["upper", "Upper"],
  ["lower", "Lower"],
  ["core", "Core"],
  ["mobility", "Mobility"],
  ["cardio", "Cardio"],
];
const UPPER = new Set(["side_delts", "back", "biceps", "chest", "triceps", "rear_delts", "front_delts"]);
const LOWER = new Set(["quads", "hams", "calves", "adductors", "power", "glutes"]);
function libGroup(e) {
  if (e.kind === "cardio") return "cardio";
  if (e.kind === "mobility" || e.kind === "warmup") return "mobility";
  if (e.kind === "core" || e.kind === "hold" || e.kind === "carry") return "core";
  if (LOWER.has(e.group) || e.kind === "plyo") return "lower";
  if (UPPER.has(e.group)) return "upper";
  return "core";
}

function renderLibrary() {
  const list = Object.entries(EXERCISES).filter(([id, e]) => ui.lib === "all" || libGroup(e) === ui.lib);
  const explain = [
    ["how", "How today is chosen", "Gaps, short nights, deloads"],
    ["effort", "Reps in reserve", "How hard each set should be"],
    ["progress", "When the weight goes up", "Double progression"],
    ["intervals", "The 4×4", "Saturday's intervals"],
    ["mobility", "Morning mobility", "The 10-minute flow"],
    ["travel", "Room circuit", "When there's no gym"],
  ];
  return `<section class="screen">
    <div class="topbar"><div class="page-heading"><h1>Exercise library</h1><p>${Object.keys(EXERCISES).length} movements, with cues and alternatives.</p></div></div>
    <div class="alts">${explain.map(([k, t, s]) => `<button class="chip" data-act="explain" data-k="${k}" style="display:grid;gap:0;min-height:52px;padding:6px 16px;text-align:left"><b style="color:var(--ink)">${esc(t)}</b><span class="small">${esc(s)}</span></button>`).join("")}</div>
    <input class="search" type="search" placeholder="Search exercises" data-search aria-label="Search exercises">
    <div class="alts" role="group">${LIB.map(([k, l]) => `<button class="chip" data-act="lib" data-k="${k}" aria-pressed="${ui.lib === k}">${l}</button>`).join("")}</div>
    <div class="lib-grid">${list
      .map(([id, e]) => `<button class="lib-card" data-act="guide" data-ex="${id}" data-name="${esc((e.name + " " + (e.short || "") + " " + (e.muscles || "")).toLowerCase())}">${imgSrc(id, (e.swaps || [])[0]) ? `<img src="${imgSrc(id, (e.swaps || [])[0])}" alt="" loading="lazy" decoding="async">` : `<div class="thumb-ph" style="width:100%;height:auto;aspect-ratio:1;border-radius:0"></div>`}<div><b>${esc(e.name)}</b><span>${esc(e.muscles || "")}</span></div></button>`)
      .join("")}</div>
  </section>`;
}

function filterLibrary(q) {
  const s = q.trim().toLowerCase();
  $$(".lib-card").forEach((c) => (c.hidden = s && !c.dataset.name.includes(s)));
}

// ---------- Sheets ----------

function openGuide(id) {
  const e = EXERCISES[id];
  if (!e) return;
  const src = imgSrc(id, (e.swaps || [])[0]);
  const S1 = E.settingsWithDefaults(settings());
  const u = L.unitOf(id, S1);
  const hist = E.exerciseHistory(db.records, id, E.addDays(today(), 1)).slice(0, 6);
  const wt = L.hasWeight(id);
  const best = L.bestOf(id, db.records, S1);
  const mine = best
    ? `<div><h4>Your best</h4><div class="nums"><div class="nrow today"><span>Best</span><b>${esc(RUN.fmtSet(id, best.w, best.r, best.u))}</b><i>${esc(shortDate(best.date, today()))}</i></div></div></div>`
    : "";
  const table = hist.length
    ? `<div><h4>Your last sessions</h4><table class="mini"><tbody>${hist
        .map((h) => `<tr><td>${esc(E.pretty(h.date).replace(/^\w+ /, ""))}</td><td>${esc(h.sets.map((s) => (wt && s.w !== null && s.w !== undefined ? (L.plateOf(id, S1) ? `P${L.plateN(s.w, L.plateOf(id, S1))}×${s.r}` : `${L.num(s.w, s.u === "lb" ? "lb" : "kg")}${(s.u === "lb" ? "lb" : "kg") !== u ? (s.u === "lb" ? "lb" : "kg") : ""}×${s.r}`) : `${s.r}`)).join("  "))}</td></tr>`)
        .join("")}</tbody></table></div>`
    : "";
  const units = wt
    ? `<div><h4>Weights on this one</h4><div class="seg">${["kg", "lb"].map((x) => `<button class="${x === u ? "on" : ""}" data-gunit="${x}">${x}</button>`).join("")}</div></div>`
    : "";
  const swaps = (e.swaps || []).filter((x) => EXERCISES[x]);
  openSheet(`<div class="guide">
    ${src ? `<img src="${src}" alt="${esc(e.name)}">` : ""}
    <div><div class="eyebrow">${esc(e.muscles || "")}</div><h2>${esc(e.name)}</h2></div>
    ${e.setup ? `<div><h4>Set up</h4><p>${esc(e.setup)}</p></div>` : ""}
    ${e.cues && e.cues.length ? `<div><h4>How</h4><ol>${e.cues.map((c) => `<li>${esc(c)}</li>`).join("")}</ol></div>` : ""}
    ${e.mistakes && e.mistakes.length ? `<div><h4>Avoid</h4><ul class="bad">${e.mistakes.map((c) => `<li>${esc(c)}</li>`).join("")}</ul></div>` : ""}
    ${e.load === "assist" ? `<p class="muted small">The weight box is the assistance: less assistance is harder. Your body weight is set to ${esc(`${L.bwNum(S1.bodyweight, S1.unit)} ${S1.unit}`)} (Progress, Body weight).</p>` : ""}
    ${mine}
    ${table}
    ${units}
    ${swaps.length ? `<div><h4>Same job, other kit</h4><div class="sheet-list">${swaps.map((x) => `<button class="option" data-guide="${x}"><b>${esc(EXERCISES[x].name)}</b><span>${esc(EXERCISES[x].muscles || "")}</span></button>`).join("")}</div></div>` : ""}
    <button class="btn block" data-close>Close</button>
  </div>`);
  $$("[data-guide]", $("#sheetBody")).forEach((b) => b.addEventListener("click", () => openGuide(b.dataset.guide)));
  $$("[data-gunit]", $("#sheetBody")).forEach((b) =>
    b.addEventListener("click", () => {
      RUN.setUnit(id, b.dataset.gunit);
      FX.SFX.tap();
      openGuide(id);
      render();
    }),
  );
}

function mobilitySheet() {
  openSheet(`<div class="guide"><div class="eyebrow">Every morning · 10 minutes</div><h2>Mobility flow</h2>
    <p>Nine positions, guided by voice and a timer. Hips, ankles, upper back and shoulders: the joints that lifting and sitting make stiff.</p>
    <div class="preview">${MOBILITY.map((m) => `<button class="pv" data-guide="${m.ex}">${thumb(m.ex)}<b>${esc(exInfo(m.ex).short || exInfo(m.ex).name)}</b><span class="pv-sets">${m.sec} s · ${esc(m.label)}</span></button>`).join("")}</div>
    <button class="start" data-act="mobility">Start</button></div>`);
  $$("[data-guide]", $("#sheetBody")).forEach((b) => b.addEventListener("click", () => openGuide(b.dataset.guide)));
  $("#sheetBody [data-act=mobility]").addEventListener("click", () => closeSheet());
}

function explainSheet(k) {
  const tiers = GAP_TIERS.map((g) => `<li><b>${g.from}${g.to > 9000 ? "+" : `–${g.to}`} days:</b> ${esc(g.message || "Carry on as planned.")}</li>`).join("");
  const body = {
    basis: `<h2>What this programme is based on</h2>
      <p>A custom strength and physique programme: full-body sessions build consistency and tolerance, then an upper/lower split spreads more work across the week. Cardio and mobility support broader fitness goals.</p>
      <p>The research foundation is the <a href="https://pubmed.ncbi.nlm.nih.gov/41843416/" target="_blank" rel="noopener noreferrer">2026 ACSM position stand</a>, an overview of 137 systematic reviews. It supports progressive resistance training, challenging effort and sufficient weekly volume. Higher weekly volume, around 10 sets per muscle, can enhance growth; a lower starting dose can still be useful. Maximum weights and failure on every set are not required.</p>
      <p>The exact exercise selection, phase milestones and recovery cutoffs are coaching choices. This complete app algorithm has not been tested as a programme in a clinical trial. Your logged performance and check-ins determine how the plan adjusts.</p>`,
    how: `<h2>How today is chosen</h2>
      <p>Every time you open the app it looks at what you logged and plans the rest of the week: the lifts still owed, the cardio, and the days left until Saturday. A week runs from Sunday and starts with an upper-body session. You never lift three days in a row. A missed lift moves to the next free day; if none is left that keeps Sunday free for lifting, the week takes one lift fewer.</p>
      <div><h4>After a gap</h4><ul>${tiers}</ul></div>
      <div><h4>Short night</h4><p>Under 6 hours of sleep: a lifting day becomes easy cardio and the lift moves. Hard intervals become easy.</p></div>
      <div><h4>Deload</h4><p>Every ${DELOAD.every}th week: half the sets, ${DELOAD.rir} reps in reserve, and the three check numbers. Skipped if you just had a week or more off.</p></div>
      <p class="muted small">The reasons and the studies behind each rule are in the coach's notes (RULES.md).</p>`,
    effort: `<h2>Reps in reserve</h2><p>"Stop 1-2 reps short" means you end the set when one or two more clean reps were left. Growth comes from sets that end close to failure; going all the way to failure on every set adds fatigue more than muscle.</p>
      <ul><li>4-5 left: warm-up feel. The first session.</li><li>3 left: the re-entry weeks.</li><li>2-3 left: the build weeks.</li><li>1-2 left: the full program. The last reps are slow but clean.</li></ul>`,
    progress: `<h2>How the weight is chosen</h2><p>Each exercise has a rep range, like 8–12. Stay at one weight and add a rep each time. When every set reaches the top of the range, the weight goes up one step: the next dumbbell, plate or pin.</p>
      <ul><li><b>First set at the top</b> two sessions running, the other sets within 2 reps: one step up.</li>
      <li><b>Far past the top</b> (3 reps or more): a bigger step, worked out from what your sets showed: at most 25% more in the first two sessions of an exercise, 10% after that.</li>
      <li><b>Light dumbbells and cables</b>, where one step is a big jump: first 2 reps past the top, so the new weight still lands near the range.</li>
      <li><b>During a session</b>, a set far outside the range changes the next set's weight right away. A planned step up may land a rep or two under the range at first; that is expected.</li>
      <li><b>Below the range</b> twice running without improving: about 10% lighter, then build back past it.</li>
      <li><b>After a break</b> of 5 to 10 days: the same weights, with a rep more left in each set. Up to 8 weeks off: lighter for a few sessions, then back to your weights from before it. Longer: the program starts again at about two thirds of your weights and builds back up.</li>
      <li><b>First time</b> on an exercise: a light guess from your body weight. The first set corrects it.</li></ul>
      <p>The app learns the weights your gym really has from what you log, in kg or lb. Assisted pull-ups run the other way: progress means less assistance.</p>`,
    sets: `<h2>Why count working sets</h2><p>Weekly volume is one part of muscle growth, alongside effort, progression and recovery. Re-entry starts with fewer sets; the later programme gives priority areas more work. Around 10 weekly sets per muscle is a useful research benchmark, not a requirement to hit immediately.</p><p>The bars count logged working sets. They do not prove that every set was hard enough or that a muscle has recovered.</p>`,
    intervals: `<h2>The 4×4</h2><p>Ten minutes easy, then four bouts of four minutes hard with three minutes easy between, then five minutes cool-down: 40 minutes in all. Hard means you can only say a few words. It is one of the best-studied ways to raise aerobic fitness.</p><p class="muted small">It stays off until you mark it cleared in Settings.</p>`,
    mobility: null,
    travel: `<h2>Room circuit</h2><p>When there is no gym: ${TRAVEL.rounds} rounds of ${TRAVEL.items.length} movements with no rest inside a round and ${TRAVEL.restBetween} seconds after it. It keeps the habit and the muscle while you travel. It does not use up the next gym session.</p>
      <div class="preview">${TRAVEL.items.map((it) => `<button class="pv" data-guide="${it.ex}">${thumb(it.ex)}<b>${esc(exInfo(it.ex).short || exInfo(it.ex).name)}</b><span class="pv-sets">${esc(it.reps)}</span></button>`).join("")}</div>`,
  }[k];
  if (body === null) return mobilitySheet();
  if (!body) return;
  openSheet(`<div class="guide">${body}<button class="btn block" data-close>Close</button></div>`);
  $$("[data-guide]", $("#sheetBody")).forEach((b) => b.addEventListener("click", () => openGuide(b.dataset.guide)));
}

function otherSheet() {
  const acts = ["Football", "Padel", "Swimming", "Hiking", "Cycling", "Other"];
  let pick = acts[0];
  let hard = false;
  openSheet(`<div class="guide"><div class="eyebrow">Counts as cardio</div><h2>What did you do?</h2>
    <div class="chipwrap" id="oAct">${acts.map((a, i) => `<button class="chip" data-a="${a}" aria-pressed="${i === 0}">${a}</button>`).join("")}</div>
    <label class="big-input"><input id="oMin" inputmode="numeric" value="60"><span>Minutes</span></label>
    <div class="chipwrap" id="oInt"><button class="chip" data-h="0" aria-pressed="true">Easy</button><button class="chip" data-h="1" aria-pressed="false">Hard</button></div>
    <button class="start" id="oSave">Save</button></div>`);
  const body = $("#sheetBody");
  $$("#oAct [data-a]", body).forEach((b) =>
    b.addEventListener("click", () => {
      pick = b.dataset.a;
      $$("#oAct [data-a]", body).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    }),
  );
  $$("#oInt [data-h]", body).forEach((b) =>
    b.addEventListener("click", () => {
      hard = b.dataset.h === "1";
      $$("#oInt [data-h]", body).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    }),
  );
  $("#oSave", body).addEventListener("click", () => {
    const min = Math.max(5, Math.min(600, parseInt($("#oMin", body).value, 10) || 60));
    const before = db.records.slice();
    const end = new Date();
    const rec = { id: S.newId(), kind: "other", status: "done", date: today(), start: new Date(end - min * 60000).toISOString(), end: end.toISOString(), activity: pick, minutes: min, intensity: hard ? "hard" : "easy" };
    S.upsert(db, rec);
    closeSheet();
    finishScreen({ rec, before, title: pick, small: true });
  });
}

function unloggedSheet() {
  const t = today();
  const lifts = E.lifts(db.records).filter((r) => r.date < t);
  const lastLift = lifts.length ? lifts[lifts.length - 1].date : null;
  const from = lastLift ? Math.max(E.dn(lastLift) + 1, E.dn(t) - 28) : E.dn(t) - 14;
  const days = [];
  for (let d = E.dn(t) - 1; d >= from; d--) days.push(E.isoOf(d));
  const picks = {};
  // Days already on record show as done, so the same day cannot be added twice.
  const kindOf = (r) => (r.kind === "lift" || r.kind === "travel" ? "lift" : r.kind === "cardio" ? "cardio" : r.kind);
  const have = new Set(db.records.filter((r) => E.isDone(r)).map((r) => `${r.date}|${kindOf(r)}`));
  const chip = (d, k, label, cls) =>
    have.has(`${d}|${k}`) ? `<button class="chip ${cls}" disabled aria-pressed="true">${label}</button>` : `<button class="chip ${cls}" data-d="${d}" data-k="${k}" aria-pressed="false">${label}</button>`;
  openSheet(`<div class="guide"><div class="eyebrow">Since ${lastLift ? esc(E.pretty(lastLift)) : "the start"}</div><h2>Trained but didn't log?</h2>
    <p>Tap the days you trained. The app uses them to judge the gap; weights still come from your logged sessions.</p>
    <div class="sheet-list">${days
      .map((d) => `<div class="option" style="grid-template-columns:1fr auto auto"><b>${esc(E.pretty(d))}</b>${chip(d, "lift", "Lift", "")}${chip(d, "cardio", "Cardio", "cyan")}</div>`)
      .join("")}</div>
    <button class="start" id="uSave">Save</button></div>`);
  const body = $("#sheetBody");
  $$("[data-d]", body).forEach((b) =>
    b.addEventListener("click", () => {
      const key = b.dataset.d + "|" + b.dataset.k;
      picks[key] = !picks[key];
      b.setAttribute("aria-pressed", String(!!picks[key]));
    }),
  );
  $("#uSave", body).addEventListener("click", () => {
    let n = 0;
    for (const [key, on] of Object.entries(picks)) {
      if (!on) continue;
      const [d, k] = key.split("|");
      const rec = { id: S.newId(), kind: k === "lift" ? "lift" : "cardio", mode: k === "cardio" ? "easy" : undefined, status: "done", date: d, start: new Date(`${d}T08:00:00`).toISOString(), unlogged: true, sets: [], session: null };
      db.records.push({ ...rec, updated: S.nowISO() });
      n++;
    }
    S.save(db);
    closeSheet();
    if (n) toast(`${plural(n, "day")} added. Today is planned again.`);
    render();
  });
}

function checksSheet() {
  const last = db.records.filter((r) => r.kind === "check" && r.status === "done").sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  const S1 = E.settingsWithDefaults(settings());
  openSheet(`<div class="guide"><div class="eyebrow">Check week</div><h2>Three numbers</h2>
    <p>Fresh, at the start of a session, once per deload week. They show strength, grip and fitness over the months.</p>
    ${CHECKS.map((c) => `<label class="big-input"><input inputmode="decimal" data-check="${c.id}" placeholder="–"><span>${esc(c.label)} (${esc(c.unit)})${last && last.values && last.values[c.id] !== undefined ? ` · last ${esc(last.values[c.id])}` : ""}</span><span class="muted small">${esc(c.hint)}</span></label>`).join("")}
    <label class="big-input"><input inputmode="decimal" data-check="bodyweight" placeholder="${esc(bwNum(S1.bodyweight, S1.unit))}"><span>Body weight (${S1.unit}), optional</span></label>
    <button class="start" id="cSave">Save</button></div>`);
  const body = $("#sheetBody");
  $("#cSave", body).addEventListener("click", () => {
    // A body weight out of any human range is a typo: say so and save nothing.
    const bwIn = $('[data-check="bodyweight"]', body);
    const bwV = bwIn ? bwIn.value.trim().replace(",", ".") : "";
    if (bwV !== "") {
      const k = L.fromU(Number(bwV), S1.unit);
      if (!(k >= 30 && k <= 300)) return toast(`Enter a body weight in ${S1.unit}.`);
    }
    const values = {};
    let any = false;
    $$("[data-check]", body).forEach((i) => {
      const v = i.value.trim().replace(",", ".");
      if (v === "") return;
      let n = Number(v);
      if (isNaN(n)) return;
      if (i.dataset.check === "bodyweight") {
        n = L.fromU(n, S1.unit);
        if (!(n >= 30 && n <= 300)) return;
        setBodyweight(n);
      }
      values[i.dataset.check] = n;
      any = true;
    });
    if (!any) return toast("Enter at least one number.");
    const before = db.records.slice();
    const rec = { id: S.newId(), kind: "check", status: "done", date: today(), start: S.nowISO(), values };
    S.upsert(db, rec);
    closeSheet();
    finishScreen({ rec, before, title: "Check numbers", small: true });
  });
}

// ---------- Food and body (1.6.0; their own tab, with pictures, in 1.7.0) ----------
// One tap on a dish logs it; anything else by name and size. Weight and tape: one tap, then Save.
const fmtN = (x) => Number(x).toLocaleString("en-US");
function liftDay(plan) {
  const T = (plan && plan.today) || {};
  return T.type === "LIFT" || !!(T.type === "DONE" && T.done && T.done.rec && T.done.rec.kind === "lift");
}

// A lifting day: today by the plan, an earlier day by what was done.
function liftOn(iso) {
  const t = today();
  if (iso === t) return liftDay(E.planToday(db.records, t, settings(), db.days[t] || {}));
  return db.records.some((r) => r.kind === "lift" && r.status === "done" && r.date === iso);
}
const foodDayISO = () => (ui.foodDay === "y" ? E.addDays(today(), -1) : today());

// The Food tab: what was eaten, then the menu as pictures. One tap logs one plate as printed, and
// the plate says what it already counts. Fruit, dry fruit and sides can be added to any meal.
const lowerFirst = (s) => s.slice(0, 1).toLowerCase() + s.slice(1);
const plateExtras = (it) => (it.inc || []).filter((x) => !x.main).map((x) => lowerFirst(x.name));
function foodTile(it, sec, n, small) {
  const url = PICS.urlOf(it.pic);
  const extras = plateExtras(it);
  return `<button class="foodtile${small ? " small" : ""}" data-act="food-log" data-sec="${sec}" data-key="${esc(it.key)}" aria-label="${esc(`Log ${it.name}`)}">
    <span class="ft-pic">${url ? `<img src="${url}" alt="">` : `<span class="ft-none">${esc(it.name.replace(/^[\d\s]+/, "").slice(0, 1).toUpperCase())}</span>`}${n ? `<span class="ft-n">${small ? "" : "Logged"}${n > 1 ? `${small ? "" : " "}× ${n}` : small ? "✓" : ""}</span>` : ""}</span>
    <b>${esc(it.name)}</b><span class="ft-k">${fmtN(it.kcal)} kcal${small ? "" : ` · ${it.p} g protein`}</span>${extras.length ? `<span class="ft-inc">Includes ${esc(extras.join(", "))}</span>` : ""}</button>`;
}

function renderFood() {
  const t = today();
  const iso = foodDayISO();
  const top = `<div class="topbar"><div class="page-heading"><h1>Your food</h1><p>${esc(E.pretty(iso))}</p></div><button class="icon-btn" data-act="settings" aria-label="Settings">${SVG.gear}</button></div>`;
  const menu = F.menuOf(settings());
  const sec = menu ? ui.foodSec || F.sectionAt(new Date().getHours()) : "extra";
  const list = F.entries(db.records, iso);
  const tot = F.totals(list);
  const tg = F.adaptiveTarget(menu, liftOn(iso), db.records, settings(), iso, E.readiness(db.records, iso, settings(), db.days[iso] || {}));
  const byKey = F.itemsByKey(menu);
  const nums = `<div class="foodnums"><div><b>${fmtN(tot.kcal)}</b><span>${tg ? `of ${fmtN(tg.kcal)} ` : ""}kcal</span></div><div><b>${tot.p}</b><span>${tg && tg.p ? `of ${tg.p} ` : ""}g protein</span></div></div>`;
  const bar = tg ? `<div class="xpbar"><i style="width:${Math.min(100, Math.round((tot.kcal / tg.kcal) * 100))}%"></i></div>` : "";
  // What was eaten, meal by meal.
  const row = (r) => {
    const hit = byKey.get(r.key);
    const url = PICS.urlOf(hit && hit.item.pic);
    const sub = F.plateText(r, menu);
    return `<button class="foodrow" data-act="food-edit" data-id="${esc(r.id)}"><span class="fr-pic">${url ? `<img src="${url}" alt="">` : ""}</span><span class="fr-name">${esc(r.name)}${(r.qty || 1) !== 1 ? ` × ${F.qtyText(r.qty)}` : ""}${sub ? `<small>${esc(sub)}</small>` : ""}</span><b>${r.rough ? "about " : ""}${fmtN(F.kcalOf(r))}</b></button>`;
  };
  const rows = F.SECTIONS.map(([id, label]) => {
    const mine = list.filter((r) => (F.SECTIONS.some(([s]) => s === r.meal) ? r.meal : "extra") === id);
    return mine.length ? `<div class="fr-head"><span>${label}</span><span>${fmtN(F.totals(mine).kcal)}</span></div>${mine.map(row).join("")}` : "";
  }).join("");
  const counts = new Map();
  for (const r of list) if (r.key) counts.set(r.key, (counts.get(r.key) || 0) + 1);
  // Inside a meal: its dishes, then what can be added to it.
  const dishes = F.dishesOf(menu, sec);
  const groups = F.groupsOf(menu);
  const chips = [...(dishes.length ? [["dishes", "Dishes"]] : []), ...groups.map((g) => [g.id, g.label]), ["other", "Other"]];
  const grp = chips.some(([id]) => id === ui.foodGroup) ? ui.foodGroup : chips[0][0];
  const group = groups.find((g) => g.id === grp);
  const hint = !menu ? "" : grp === "dishes" ? (menu.hints || {})[sec] : ((menu.addHints || {})[sec] || {})[grp];
  const body =
    grp === "other"
      ? `<div class="card" style="display:grid;gap:10px"><span class="eyebrow">Not on the menu, or eaten out</span>
      <input id="fText" class="foodtext" autocomplete="off" enterkeyhint="done" placeholder="What was it? Half plate biryani" aria-label="What was it" value="${esc(ui.foodText || "")}">
      <div class="muted small">Type or dictate it, then tap its size.</div>
      <div class="sizes">${F.SIZES.map((z) => `<button class="btn" data-act="food-size" data-sec="${sec}" data-size="${z.id}"><span>${z.short}</span><small>about ${fmtN(z.kcal)}</small></button>`).join("")}</div></div>`
      : grp === "dishes"
        ? `<div class="foodgrid">${dishes.map((it) => foodTile(it, sec, counts.get(it.key) || 0, false)).join("")}</div>`
        : `<div class="foodgrid three">${group.items.map((it) => foodTile(it, sec, counts.get(it.key) || 0, true)).join("")}</div>`;
  return `<section class="screen food-screen">${top}
    <div class="card foodcard"><div class="row between"><span class="eyebrow">${iso === t ? "Eaten today" : "Eaten yesterday"}</span><button class="btn quiet small" style="min-height:30px;padding:0" data-act="food-day">${iso === t ? "Yesterday ›" : "‹ Back to today"}</button></div>
      ${nums}${bar}${tg?.note ? `<p class="muted small">${esc(tg.note)}</p>` : ""}${list.length ? `<div class="foodlist">${rows}</div>` : `<div class="muted small">Nothing logged yet. Tap a dish below.</div>`}</div>
    ${menu ? `<div class="seg foodseg">${F.SECTIONS.map(([id, label]) => `<button class="${id === sec ? "on" : ""}" data-act="food-sec" data-sec="${id}">${label}</button>`).join("")}</div>` : ""}
    ${chips.length > 1 ? `<div class="chips">${chips.map(([id, label]) => `<button class="${id === grp ? "on" : ""}" data-act="food-grp" data-grp="${id}">${esc(label)}</button>`).join("")}</div>` : ""}
    ${hint ? `<p class="muted small" style="margin:0 4px">${esc(hint)}</p>` : ""}
    ${body}
    ${!menu ? `<p class="muted small" style="margin:0 4px">Your menu shows here once you are signed in (Settings, "Sign in to sync").</p>` : ""}
  </section>`;
}

function saveFood(rec, note) {
  S.upsert(db, rec);
  FX.SFX.tap();
  render();
  toast(`Logged: ${rec.name}${note || ""}`, "Undo", () => {
    S.removeRecord(db, rec.id);
    render();
  });
}
function logFood(key, sec) {
  const hit = F.itemsByKey(F.menuOf(settings())).get(key);
  if (!hit) return;
  const extras = plateExtras(hit.item);
  saveFood(F.fromMenu(hit.item, sec || hit.sec, foodDayISO(), S.nowISO(), S.newId("f")), extras.length ? (extras.length < 3 ? `, ${extras.join(" and ")} included` : ", the whole plate") : "");
}
function logOther(size, sec) {
  const inp = $("#fText");
  const text = ((inp && inp.value) || ui.foodText || "").trim();
  if (!text) {
    if (inp) inp.focus();
    return toast("Type what it was first.");
  }
  ui.foodText = "";
  saveFood(F.fromText(text, size, foodDayISO(), S.nowISO(), S.newId("f"), sec || "extra"));
}

// The dishes' pictures come from the signed-in account's private store, once, and stay on the phone.
function syncPics() {
  const stamp = settings().menuPics;
  if (!stamp || !CLOUD.signedIn()) return;
  PICS.refresh(stamp, CLOUD.getMedia)
    .then((changed) => {
      const editing = document.activeElement && document.activeElement.tagName === "INPUT";
      if (changed && ui.tab === "food" && !RUN.active() && !sheetOpen() && !editing) render();
    })
    .catch(() => {});
}

function foodEditSheet(id) {
  const r = db.records.find((x) => x.id === id && x.kind === "food");
  if (!r) return;
  const menu = F.menuOf(settings());
  const parts = F.partsOf(r, menu);
  const line = () => `${r.rough ? "About " : ""}${fmtN(F.kcalOf(r))} kcal · ${F.proteinOf(r)} g protein`;
  const pick =
    r.rough && r.size
      ? `<div><h4>Size</h4><div class="seg foodseg">${F.SIZES.map((z) => `<button class="${r.size === z.id ? "on" : ""}" data-fz="${z.id}">${z.short}</button>`).join("")}</div></div>`
      : `<div><h4>How much</h4><div class="seg">${F.QTY.map((q) => `<button class="${(r.qty || 1) === q ? "on" : ""}" data-fq="${q}">${F.qtyText(q)}</button>`).join("")}</div></div>`;
  const plate =
    parts.length > 1
      ? `<div><h4>On this plate</h4><p class="muted small" style="margin:0 0 8px">All of it is counted. Tap off anything you did not eat.</p><div class="parts">${parts
          .map((x) => `<button class="partrow${(r.off || []).includes(x.id) ? "" : " on"}" data-fp="${esc(x.id)}"><i></i><span>${esc(x.name)}</span><small>${fmtN(x.kcal)} kcal</small></button>`)
          .join("")}</div></div>`
      : "";
  openSheet(
    `<div class="guide"><div class="eyebrow">${esc(E.pretty(r.date))}</div><h2>${esc(r.name)}</h2><p class="muted" style="margin:0" id="fLine">${line()}</p>${plate}${pick}
    <div class="session-actions"><button class="btn danger" data-fdel>Delete</button><button class="btn gold" data-close>Done</button></div></div>`,
    () => render(),
  );
  const body = $("#sheetBody");
  const pickBtns = $$("[data-fq], [data-fz]", body);
  pickBtns.forEach((b) =>
    b.addEventListener("click", () => {
      if (b.dataset.fz) F.resize(r, b.dataset.fz);
      else r.qty = Number(b.dataset.fq);
      S.upsert(db, r);
      pickBtns.forEach((x) => x.classList.toggle("on", x === b));
      $("#fLine", body).textContent = line();
      FX.SFX.tap();
    }),
  );
  $$("[data-fp]", body).forEach((b) =>
    b.addEventListener("click", () => {
      F.togglePart(r, b.dataset.fp, menu);
      S.upsert(db, r);
      b.classList.toggle("on", !(r.off || []).includes(b.dataset.fp));
      $("#fLine", body).textContent = line();
      FX.SFX.tap();
    }),
  );
  $("[data-fdel]", body).addEventListener("click", () => {
    S.removeRecord(db, r.id);
    closeSheet();
    toast("Deleted.");
  });
}

// ---------- Progress: Body ----------
// Weight, body fat, the tape and food over time. The plan's numbers (the date the count starts, the
// weight path, the body-fat and waist goals) come from the synced log, settings.bodyPlan.
const isoDay = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
const signed = (x, dec = 1) => {
  const r = Number(x.toFixed(dec));
  return `${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r)}`;
};
const chartKey = (cls, text) => `<span class="ckey"><i class="${cls}"></i>${esc(text)}</span>`;

function bodyView(t) {
  const U = UNIT();
  const S1 = settings();
  const plan = S1.bodyPlan || {};
  const start = plan.from || null;
  const recs = db.records;
  const toU = (p) => p.map((x) => ({ d: x.d, v: L.toU(x.v, U) }));
  const w = toU(F.weights(S1));
  const fat = F.fatSeries(recs, S1.heightIn);
  const cur = F.lastBody(recs);
  const tape = F.BODY_FIELDS.map((f) => ({ ...f, pts: F.fieldSeries(recs, f.id) }));
  const when = (d) => (d === t ? "today" : shortDate(d, t));
  const since = (pts, dec, unit) => {
    const c = F.change(pts, start);
    return c ? `${signed(c.diff, dec)}${unit} since ${shortDate(c.first.d, t)}` : pts.length ? `${when(pts[pts.length - 1].d)}` : "not yet";
  };
  const lastOf = (p) => (p.length ? p[p.length - 1] : null);

  // One range for every chart here, so the dates line up.
  const firsts = [w[0], fat[0], ...tape.map((x) => x.pts[0])].filter(Boolean).map((x) => x.d).sort();
  const td = E.dn(t);
  const all = firsts.length ? td - E.dn(firsts[0]) : 0;
  const range = all > 92 ? ui.bodyRange || "q" : "a";
  const back = { q: 90, y: 365, a: Math.max(all, 14) }[range];
  const from = isoDay(td - Math.min(back, Math.max(all, 14)));
  const to = isoDay(td + Math.max(14, Math.round(Math.min(back, Math.max(all, 14)) * 0.15)));
  const seg =
    all > 92
      ? `<div class="seg foodseg">${[["q", "3 months"], ["y", "Year"], ["a", "All"]].map(([id, label]) => `<button class="${range === id ? "on" : ""}" data-act="body-range" data-r="${id}">${label}</button>`).join("")}</div>`
      : "";

  const tile = (v, unit, label, sub) => `<div class="stat"><b>${v}${v !== "–" && unit ? `<small>${unit}</small>` : ""}</b><span>${label}</span><span class="stat-d">${esc(sub)}</span></div>`;
  const lw = lastOf(w);
  const lf = lastOf(fat);
  const waist = tape.find((x) => x.id === "waist").pts;
  const tiles = `<div class="stat-trio">${tile(lw ? (Math.round(lw.v * 10) / 10).toString() : "–", U, "weight", since(w, 1, ""))}${tile(lf ? Math.round(lf.v) : "–", "%", "body fat", since(fat, 1, ""))}${tile(cur.waist ?? "–", "in", "waist", since(waist, 2, ""))}</div>`;

  // Weight: each reading, the 7-day average, and the plan's path from his first counted reading.
  const planW = F.planPath(plan, F.weights(S1)).map((x) => ({ d: x.d, v: L.toU(x.v, U) }));
  const next = (plan.weights || []).find((x) => x.d > t);
  const pace = F.pace(F.weights(S1), start, t);
  let paceLine = "";
  if (pace !== null) {
    const per = L.toU(pace, U);
    const [lo, hi] = plan.pace || [];
    const down = -pace;
    const read = !hi ? "" : down > hi + 0.2 ? ", faster than the plan" : down >= lo - 0.05 ? ", on the plan" : down > 0.05 ? ", slower than the plan" : pace > 0.05 ? ", going up" : ", holding";
    paceLine = `<b>${signed(per, 1)} ${U} a week</b>${read}.`;
  } else if (w.length) paceLine = "Your weekly pace shows after two weeks of readings.";
  const nextLine = next ? ` Plan: ${bwNum(next.kg, U)} ${U} by ${esc(CH.dayLabel(next.d))}.` : "";
  const oldOnly = start && w.length && lastOf(w).d < start;
  const card = (title, keys, chart, foot) => `<div class="card chartcard"><div class="row between"><span class="eyebrow">${title}</span></div>${keys ? `<div class="ckeys">${keys}</div>` : ""}${chart}${foot ? `<div class="muted small">${foot}</div>` : ""}</div>`;
  const wCard = w.length
    ? card(
        `Weight, ${U}`,
        `${chartKey("k-raw", "each reading")}${w.length > 1 && !oldOnly ? chartKey("k-line", "7-day average") : ""}${planW.length ? chartKey("k-ref", "the plan") : ""}`,
        CH.timeChart({ id: "weight", label: "Body weight over time", pts: w, trend: F.average7(w), plan: planW, from, to, counted: start, fmt: (v) => (Math.round(v * 10) / 10).toString(), unit: ` ${U}` }),
        `${paceLine}${nextLine}${oldOnly && plan.fromNote ? ` ${esc(plan.fromNote)}` : ""}`,
      )
    : "";

  // Body fat, and what the weight is made of.
  const comp = F.composition(S1, recs, start);
  const cNow = lastOf(comp.list);
  const kgU = (v) => (Math.round(L.toU(v, U) * 10) / 10).toString();
  const split = cNow ? `About ${kgU(cNow.fat)} ${U} of fat and ${kgU(cNow.lean)} ${U} of everything else.` : "";
  const moved = comp.change ? ` Since ${esc(shortDate(comp.change.d, t))}: <b>fat ${signed(L.toU(comp.change.fat, U))}, lean ${signed(L.toU(comp.change.lean, U))} ${U}</b>.` : "";
  const fCard = fat.length
    ? card(
        "Body fat, %",
        `${chartKey("k-line", "by the tape")}${plan.bf ? chartKey("k-ref", `goal ${plan.bf}%`) : ""}`,
        CH.timeChart({ id: "fat", label: "Body fat over time", pts: fat, goal: plan.bf ?? null, from, to, counted: start, fmt: (v) => v.toFixed(1), tickFmt: String, unit: "%" }),
        `${split}${moved} The tape is good to about 3 points either way: read the direction, not one number.`,
      )
    : "";

  // The tape: every measure as a row; a tap draws it.
  const have = tape.filter((x) => x.pts.length);
  const pick = have.find((x) => x.id === ui.tapePick) || have[0];
  const shoulders = lastOf(tape.find((x) => x.id === "shoulders").pts);
  const ratio = shoulders && cur.waist ? (shoulders.v / cur.waist).toFixed(2) : null;
  const missing = tape.filter((x) => !x.pts.length).map((x) => x.name.toLowerCase());
  const tCard = have.length
    ? card(
        `${esc(pick.name)}, inches`,
        pick.id === "waist" && plan.waist ? chartKey("k-line", "waist") + chartKey("k-ref", `goal ${plan.waist}`) : "",
        `${CH.timeChart({ id: "tape", label: `${esc(pick.name)} over time`, pts: pick.pts, goal: pick.id === "waist" ? plan.waist ?? null : null, from, to, counted: start, unit: " in" })}
        <div class="mrows">${have.map((x) => `<button class="mrow${x.id === pick.id ? " on" : ""}" data-act="tape-pick" data-f="${x.id}"><span>${esc(x.name)}</span><small>${esc(since(x.pts, 2, ""))}</small><b>${Math.round(lastOf(x.pts).v * 100) / 100} in</b></button>`).join("")}${ratio ? `<div class="mrow"><span>V shape</span><small>shoulders ÷ waist, higher is wider</small><b>${ratio}</b></div>` : ""}</div>`,
        missing.length ? `Not measured yet: ${esc(missing.join(", "))}.` : "",
      )
    : "";

  // Food, two weeks: what went in, next to what the scale does.
  const menu = F.menuOf(S1);
  const days = F.foodDays(recs, t, 14).map((d) => ({ ...d, tg: F.target(menu, liftOn(d.d)) }));
  const done = days.filter((d) => d.kcal > 0 && d.d !== t);
  const avg = (k) => Math.round(done.reduce((a, d) => a + d[k], 0) / done.length);
  const anyFood = days.some((d) => d.kcal > 0);
  const eCard = anyFood
    ? card(
        "Calories, last 14 days",
        `${chartKey("k-bar", "eaten")}${menu ? chartKey("k-ref", "the day's target") : ""}`,
        `${CH.dayBars({ id: "kcal", label: "Calories a day", days: days.map((d) => ({ d: d.d, v: d.kcal, rough: d.rough, target: d.tg ? d.tg.kcal : 0 })), fmt: fmtN, unit: " kcal" })}
        <div class="eyebrow" style="margin-top:6px">Protein, grams</div>
        ${CH.dayBars({ id: "protein", label: "Protein a day", days: days.map((d) => ({ d: d.d, v: d.p, rough: d.rough, target: d.tg && d.tg.p ? d.tg.p : 0 })), fmt: fmtN, unit: " g", h: 112 })}`,
        done.length ? `Average over ${plural(done.length, "logged day")}: ${fmtN(avg("kcal"))} kcal and ${avg("p")} g protein. Today is not counted until it is over.` : "Averages start tomorrow, when today is complete.",
      )
    : "";

  return `<div class="bodyadd"><button class="btn gold" data-act="bodyweight">+ Weight</button><button class="btn gold" data-act="measure">+ Measurements</button></div>
    ${plan.rhythm ? `<p class="muted small" style="margin:0 4px">${esc(plan.rhythm)}</p>` : ""}
    ${tiles}${seg}${wCard}${fCard}${tCard}${eCard}
    ${!w.length && !have.length ? `<div class="card"><div class="muted small">Add your weight, and your waist and neck with a tape. The charts start with the first number.</div></div>` : `<button class="btn quiet block" data-act="body-log">All numbers ›</button>`}`;
}

// Every number he has entered, newest first; any of them can be taken out.
function bodyLogSheet() {
  const t = today();
  const U = UNIT();
  const draw = () => {
    const rows = [
      ...F.weights(settings()).map((x) => ({ d: x.d, id: `w:${x.d}`, text: `${bwNum(x.v, U)} ${U}` })),
      ...F.bodyLog(db.records).map((r) => ({ d: r.date, id: `b:${r.id}`, text: F.BODY_FIELDS.filter((f) => r[f.id]).map((f) => `${f.name.toLowerCase()} ${r[f.id]}`).join(", ") })),
    ].sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0));
    return rows.length
      ? rows.map((x) => `<div class="foodrow"><span class="fr-name">${esc(x.text)}<small>${esc(x.d === t ? "Today" : shortDate(x.d, t))}</small></span><button class="btn quiet small" data-bdel="${esc(x.id)}" aria-label="Delete ${esc(x.text)}">Delete</button></div>`).join("")
      : `<div class="muted small">Nothing here yet.</div>`;
  };
  openSheet(`<div class="guide"><div class="eyebrow">Body</div><h2>All numbers</h2><div class="foodlist" id="bodyRows">${draw()}</div><button class="btn gold block" data-close>Done</button></div>`, () => render());
  const list = $("#bodyRows", $("#sheetBody"));
  list.addEventListener("click", (e) => {
    const b = e.target.closest("[data-bdel]");
    if (!b) return;
    const [kind, id] = [b.dataset.bdel.slice(0, 1), b.dataset.bdel.slice(2)];
    if (kind === "b") S.removeRecord(db, id);
    else {
      // The weights of both copies are joined day by day, so a deleted day stays as an empty one.
      const log = (settings().bwLog || []).map((x) => (x && x.d === id ? { d: id, kg: 0, t: S.nowISO() } : x));
      const left = log.filter((x) => x && x.kg > 0).sort((a, c) => (a.d < c.d ? -1 : 1));
      setSettings({ bwLog: log, ...(left.length ? { bodyweight: left[left.length - 1].kg } : {}) });
    }
    FX.SFX.tap();
    list.innerHTML = draw();
  });
}

// The tape. Only selected rows are saved, so a number not taken today is never recorded as if it were.
function measureSheet() {
  const t = today();
  const cur = F.lastBody(db.records);
  const askHeight = !(settings().heightIn > 0);
  const FIELDS = [...(askHeight ? [{ id: "height", name: "Height", how: "asked once", min: 48, max: 90 }] : []), ...F.BODY_FIELDS];
  const on = new Set(["waist", ...(askHeight ? ["height"] : []), ...(cur.neck ? [] : ["neck"])]);
  const row = (f) => `<div class="mset${on.has(f.id) ? " on" : ""}" data-row="${f.id}">
      <button class="mname" data-mt="${f.id}"><b>${esc(f.name)}</b><small>${esc(f.how)}</small></button>
      <button class="mstep" data-md="-0.25" data-mf="${f.id}" aria-label="${esc(f.name)}, minus a quarter inch">−</button>
      <input inputmode="decimal" enterkeyhint="done" autocomplete="off" data-mi="${f.id}" value="${cur[f.id] ?? ""}" placeholder="in" aria-label="${esc(f.name)}, inches">
      <button class="mstep" data-md="0.25" data-mf="${f.id}" aria-label="${esc(f.name)}, plus a quarter inch">+</button></div>`;
  openSheet(`<div class="guide"><div class="eyebrow">Measurements, in inches</div><h2>Measure</h2>
    <p class="muted small" style="margin:0">Morning, relaxed, tape level and snug. Each starts at your last number. Only selected rows are saved: tap a name to switch it on or off.</p>
    <div class="msets">${FIELDS.map(row).join("")}</div>
    <button class="start" id="mSave">Save</button>
    <button class="btn quiet block" data-close>Cancel</button></div>`);
  const body = $("#sheetBody");
  const box = (id) => $(`[data-mi="${id}"]`, body);
  const num = (id) => Math.round((Number(box(id).value.replace(",", ".")) || 0) * 100) / 100;
  const turn = (id, yes) => {
    if (yes) on.add(id);
    else on.delete(id);
    $(`[data-row="${id}"]`, body).classList.toggle("on", yes);
  };
  $$("[data-md]", body).forEach((b) =>
    b.addEventListener("click", () => {
      box(b.dataset.mf).value = String(Math.max(0, Math.round((num(b.dataset.mf) + Number(b.dataset.md)) * 4) / 4));
      turn(b.dataset.mf, true);
      FX.SFX.tap();
    }),
  );
  $$("[data-mi]", body).forEach((i) => i.addEventListener("input", () => turn(i.dataset.mi, i.value.trim() !== "")));
  $$("[data-mt]", body).forEach((b) =>
    b.addEventListener("click", () => {
      turn(b.dataset.mt, !on.has(b.dataset.mt));
      if (on.has(b.dataset.mt) && !num(b.dataset.mt)) box(b.dataset.mt).focus();
      FX.SFX.tap();
    }),
  );
  $("#mSave", body).addEventListener("click", () => {
    const take = FIELDS.filter((f) => on.has(f.id));
    if (!take.length) return toast("Tap what you measured first.");
    for (const f of take) {
      const v = num(f.id);
      if (!v) {
        box(f.id).focus();
        return toast(`Enter the ${f.name.toLowerCase()}, or tap its name to leave it out.`);
      }
      if (v < f.min || v > f.max) return toast(`Check the ${f.name.toLowerCase()}: ${v} inches looks wrong.`);
    }
    const v = Object.fromEntries(take.filter((f) => f.id !== "height").map((f) => [f.id, num(f.id)]));
    const neck = v.neck || cur.neck;
    if (v.waist && neck && !(v.waist > neck)) return toast("Check the numbers: the waist is larger than the neck.");
    if (askHeight && on.has("height")) setSettings({ heightIn: num("height") });
    if (Object.keys(v).length) {
      // One record a day: what is measured later the same day is added to it.
      const had = F.bodyLog(db.records).find((r) => r.date === t);
      if (had) S.upsert(db, Object.assign(had, v));
      else S.upsert(db, F.makeBody(v, t, S.nowISO(), S.newId("b")));
    }
    const bf = v.waist ? F.bodyFat(settings().heightIn, neck, v.waist) : null;
    closeSheet();
    FX.SFX.tap();
    render();
    toast(bf !== null ? `Saved. Body fat about ${Math.round(bf)}%.` : "Saved.");
  });
}

// The weight of one plate on a machine with unmarked plates.
function plateSheet(id) {
  const cur = (settings().plates || {})[id];
  openSheet(`<div class="guide"><div class="eyebrow">${esc(EXERCISES[id].name)}</div><h2>One plate weighs</h2>
    <p class="muted small" style="margin:0">Ask the gym, or read it off a plate. Your past sets keep their plate numbers; their kg update.</p>
    <div class="sheet-list"><label class="big-input"><input inputmode="decimal" id="plKg" value="${esc(String(cur))}"><span>kg per plate</span></label></div>
    <div class="session-actions"><button class="btn" data-pl="off">Back to kg</button><button class="btn gold" data-pl="save">Save</button></div>
    <button class="btn block" data-close>Cancel</button></div>`);
  $$("[data-pl]", $("#sheetBody")).forEach((b) =>
    b.addEventListener("click", () => {
      if (b.dataset.pl === "off") RUN.setPlate(id, 0, RUN.active());
      else {
        const kg = Number($("#plKg").value.replace(",", "."));
        if (!(kg > 0 && kg < 50)) return toast("Enter the kg of one plate, for example 7.5.");
        RUN.setPlate(id, kg, RUN.active());
      }
      closeSheet();
      render();
      toast("Saved.");
    }),
  );
}

// One-time sign-in. Email and password; the first time, "Create account" sends a confirmation email.
function signInSheet(note = "") {
  openSheet(`<div class="guide"><h2>Sign in to sync</h2>
    <p class="muted small">${esc(note || "Once on each phone. After that every change is saved online and the coach sees it.")}</p>
    <div class="sheet-list">
      <label class="big-input"><input type="email" autocomplete="email" id="ciMail" value="${esc(CLOUD.email())}"><span>Email</span></label>
      <label class="big-input"><input type="password" autocomplete="current-password" id="ciPass"><span>Password</span></label>
    </div>
    <div class="session-actions"><button class="btn" data-ci="up">Create account</button><button class="btn gold" data-ci="in">Sign in</button></div>
    <button class="btn block" data-close>Not now</button></div>`);
  $$("[data-ci]", $("#sheetBody")).forEach((b) =>
    b.addEventListener("click", async () => {
      const mail = $("#ciMail").value.trim();
      const pass = $("#ciPass").value;
      if (!mail || pass.length < 8) return toast("Email, and a password of at least 8 characters.");
      $$("[data-ci]", $("#sheetBody")).forEach((x) => (x.disabled = true));
      try {
        if (b.dataset.ci === "up") {
          const inNow = await CLOUD.signUp(mail, pass);
          if (!inNow) return signInSheet("Account made. Open the email from Supabase, tap its link, then come back and sign in.");
        } else await CLOUD.signIn(mail, pass);
        closeSheet();
        toast("Signed in. Saving your log online.");
        const merged = await S.pull(() => db);
        if (merged !== db) db = merged;
        render();
      } catch (e) {
        toast(e.message || "Could not sign in.", null, null, 6000);
        $$("[data-ci]", $("#sheetBody")).forEach((x) => (x.disabled = false));
      }
    }),
  );
}

function settingsSheet() {
  const s = E.settingsWithDefaults(settings());
  const raw = settings();
  const coachLevel = typeof raw.voiceVolume === "number" && Number.isFinite(raw.voiceVolume) ? Math.max(0, Math.min(100, raw.voiceVolume)) : 85;
  const coachInfo = () => FX.voiceStatus().ready ? "AI-generated coach voice · expressive cues saved with the app." : "Device voice fallback · coach audio is unavailable.";
  const SUB = {
    intervalsCleared: ["Restricted: record clinician advice to enable vigorous exercise.", "Cleared: intervals still depend on phase and today's readiness."],
    neckCleared: ["Off: record clinician advice before loaded neck exercise.", "Cleared: light neck work when today's check-in allows it."],
    thuClosed: ["Off: Thursday can take a lift the week still needs.", "On: Thursday is always easy cardio without the gym."],
  };
  const subFor = (k, on, sub) => (SUB[k] ? SUB[k][on ? 1 : 0] : sub);
  const tog = (k, title, sub, on) => `<button class="option ${on ? "on" : ""}" aria-pressed="${on}" data-tog="${k}" data-sub="${esc(sub)}"><b>${esc(title)}</b><span>${esc(subFor(k, on, sub))}</span><i class="toggle"></i></button>`;
  const swaps = Object.entries(s.swaps || {}).filter(([a, b]) => EXERCISES[a] && EXERCISES[b]);
  // Dumbbells change together, so they show as one line.
  const ownAll = Object.entries(s.units || {}).filter(([id, u]) => EXERCISES[id] && u !== s.unit);
  const dbOwn = ownAll.find(([id]) => EXERCISES[id].load === "db");
  const own = ownAll.filter(([id]) => EXERCISES[id].load !== "db").map(([id, u]) => [id, u, EXERCISES[id].short || EXERCISES[id].name]);
  if (dbOwn) own.unshift([dbOwn[0], dbOwn[1], "Dumbbells"]);
  openSheet(`<div class="guide"><h2>Settings</h2>
    <div><h4>Appearance</h4><div class="seg" role="group" aria-label="Color theme">${[["dark", "Dark"], ["light", "Light"]].map(([id, name]) => `<button class="${(raw.theme === "light" ? "light" : "dark") === id ? "on" : ""}" aria-pressed="${(raw.theme === "light" ? "light" : "dark") === id}" data-theme-pick="${id}">${name}</button>`).join("")}</div></div>
    <div class="sound-settings"><h4>Sound & feedback</h4>
      ${tog("sound", "Sound effects", "Soft chimes for saved sets and timer alerts.", raw.sound !== false)}
      <label class="sound-volume" for="soundVolume"><span>Effects volume</span><output id="soundVolumeValue" for="soundVolume">${FX.soundVolume(raw.soundVolume)}%</output></label>
      <input class="sound-slider" id="soundVolume" type="range" min="0" max="100" step="5" value="${FX.soundVolume(raw.soundVolume)}" ${raw.sound === false ? "disabled" : ""}>
      <div class="sound-previews" role="group" aria-label="Preview sound effects">${[["set", "Set saved"], ["restDone", "Rest over"], ["fanfare", "Session done"]].map(([id, name]) => `<button class="btn" data-sound-preview="${id}" ${raw.sound === false || FX.soundVolume(raw.soundVolume) === 0 ? "disabled" : ""}>${SVG.play}<span>${name}</span></button>`).join("")}</div>
      <p class="muted small sound-hint">Tap a cue to listen. Use your phone’s media volume. On iPhone, audio may pause music from other apps.</p>
      <div class="reward-previews"><span class="muted small">Try a celebration · preview only</span><div class="sound-previews" role="group" aria-label="Preview celebrations">${[["pr", "New PR"], ["level", "Level up"], ["session", "Workout done"]].map(([id, name]) => `<button class="btn" data-reward-preview="${id}">${name}</button>`).join("")}</div></div>
      ${tog("haptics", "Vibration", "Taps and timer alerts. Not on iPhone.", raw.haptics !== false)}
      ${tog("voice", "Coach voice", "Warm-up, interval and mobility guidance. Separate from sound effects.", raw.voice !== false)}
      <label class="sound-volume" for="voiceVolume"><span>Coach volume</span><output id="voiceVolumeValue" for="voiceVolume">${coachLevel}%</output></label>
      <input class="sound-slider" id="voiceVolume" type="range" min="0" max="100" step="5" value="${coachLevel}" ${raw.voice === false ? "disabled" : ""}>
      <button class="btn block" data-coach-preview ${raw.voice === false || coachLevel === 0 ? "disabled" : ""}>${SVG.play} Hear your coach</button>
      <p class="muted small sound-hint" id="coachVoiceStatus">${coachInfo()}</p>
    </div>
    <div><h4>Weights in</h4><div class="seg">${["kg", "lb"].map((x) => `<button class="${x === s.unit ? "on" : ""}" data-sunit="${x}">${x === "kg" ? "Kilograms" : "Pounds"}</button>`).join("")}</div>
      ${own.length ? `<div class="sheet-list" style="margin-top:8px">${own.map(([id, u, name]) => `<button class="option" data-ununit="${id}"><b>${esc(name)} in ${u}</b><span>Its own unit. Tap to use the default.</span></button>`).join("")}</div>` : `<p class="muted small" style="margin:6px 0 0">One machine in the other unit? Tap the unit under its weight during the session.</p>`}</div>
    <div class="sheet-list">
      <label class="big-input"><input inputmode="decimal" data-set="bodyweight" value="${esc(bwNum(s.bodyweight, s.unit))}"><span>Body weight, ${s.unit} (first guesses, assisted pull-ups)</span></label>
      <label class="big-input"><input inputmode="numeric" data-set="age" value="${esc(s.age)}"><span>Age (for heart-rate zones)</span></label>
      ${tog("intervalsCleared", "Vigorous exercise / clinician advice", "", s.intervalsCleared && E.clearance(s, "intense", today()))}
      ${tog("neckCleared", "Neck work", "", s.neckCleared && E.clearance(s, "neck", today()))}
      ${tog("thuClosed", "Gym closed on Thursdays", "", s.thuClosed)}
    </div>
    ${Object.keys(raw.plates || {}).filter((id) => EXERCISES[id]).length ? `<div><h4>Plate stacks</h4><div class="sheet-list">${Object.entries(raw.plates).filter(([id]) => EXERCISES[id]).map(([id, kg]) => `<button class="option" data-plate="${id}"><b>${esc(EXERCISES[id].short || EXERCISES[id].name)}: one plate = ${esc(String(kg))} kg</b><span>Your estimate. Tap to enter the real weight when the gym tells you; past sets update.</span></button>`).join("")}</div></div>` : ""}
    ${swaps.length ? `<div><h4>Saved swaps</h4><div class="sheet-list">${swaps.map(([a, b]) => `<button class="option" data-unswap="${a}"><b>${esc(EXERCISES[b].short || EXERCISES[b].name)}</b><span>Instead of ${esc(EXERCISES[a].short || EXERCISES[a].name)}. Tap to undo.</span></button>`).join("")}</div></div>` : ""}
    <div><h4>Data</h4><div class="sheet-list">
      ${CLOUD.signedIn()
        ? `<button class="option" data-sact="signout"><b>Signed in, syncing</b><span>${esc(CLOUD.email())}. Every change is saved there. Tap to sign out.</span></button>`
        : `<button class="option" data-sact="signin"><b>Sign in to sync</b><span>Saves every change online so the coach always has it.</span></button>`}
      <button class="option" data-sact="send"><b>Send to coach</b><span>Shares the whole log as one file.</span></button>
      <button class="option" data-sact="erase"><b style="color:var(--bad)">Erase this phone's data</b><span>Deletes the log here. Send it to the coach first.</span></button>
    </div></div>
    <p class="muted small">Program ${esc(PROGRAM_VERSION)} · app ${APP_VERSION}</p>
    <button class="btn block" data-close>Close</button></div>`);
  const body = $("#sheetBody");
  const soundControls = () => {
    const muted = settings().sound === false;
    $("#soundVolume", body).disabled = muted;
    $$("[data-sound-preview]", body).forEach(b => { b.disabled = muted || FX.soundVolume(settings().soundVolume) === 0; });
  };
  const voiceControls = () => {
    const muted = settings().voice === false;
    $("#voiceVolume", body).disabled = muted;
    $("[data-coach-preview]", body).disabled = muted || settings().voiceVolume === 0;
  };
  $("#voiceVolume", body).addEventListener("input", e => {
    const volume = Number(e.target.value);
    setSettings({ voiceVolume: volume });
    if (volume > 0) FX.unlockAudio();
    $("#voiceVolumeValue", body).textContent = `${volume}%`;
    voiceControls();
  });
  $("[data-coach-preview]", body).addEventListener("click", () => {
    FX.unlockAudio();
    FX.say("Wall slides. 2 sets of 10.");
  });
  FX.initVoice().then(() => { const status = $("#coachVoiceStatus"); if (status) status.textContent = coachInfo(); });
  $("#soundVolume", body).addEventListener("input", e => {
    const volume = Number(e.target.value);
    setSettings({ soundVolume: volume });
    if (volume > 0) FX.unlockAudio();
    $("#soundVolumeValue", body).textContent = `${volume}%`;
    soundControls();
  });
  $$("[data-sound-preview]", body).forEach(b => b.addEventListener("click", () => {
    FX.unlockAudio();
    FX.previewSound(b.dataset.soundPreview);
  }));
  $$("[data-reward-preview]", body).forEach(b => b.addEventListener("click", () => {
    FX.unlockAudio();
    FX.previewCelebration(b.dataset.rewardPreview);
  }));
  $$("[data-theme-pick]", body).forEach(b => b.addEventListener("click", () => {
    setSettings({ theme: b.dataset.themePick });
    settingsSheet();
    render();
    $("#sheetBody [data-theme-pick].on")?.focus();
  }));
  $$("[data-tog]", body).forEach((b) =>
    b.addEventListener("click", () => {
      const k = b.dataset.tog;
      const now = settings();
      const cur = k === "intervalsCleared" || k === "neckCleared" ? !!now[k] && E.clearance(now, k === "neckCleared" ? "neck" : "intense", today()) : now[k] !== false;
      if (k === "neckCleared" && !cur) return neckSheet();
      if (k === "intervalsCleared" && !cur) return clearanceSheet("intense");
      setSettings({ [k]: !cur });
      // The capture handler ran while muted. Unlock again after enabling, while
      // this click still has the mobile browser's user-gesture permission.
      if (!cur && (k === "sound" || k === "voice")) FX.unlockAudio();
      b.classList.toggle("on", !cur);
      b.setAttribute("aria-pressed", String(!cur));
      b.querySelector("span").textContent = subFor(k, !cur, b.dataset.sub);
      if (k === "sound") soundControls();
      if (k === "voice") voiceControls();
      FX.SFX.tap();
    }),
  );
  $$("[data-set]", body).forEach((i) =>
    i.addEventListener("change", () => {
      const n = Number(i.value.replace(",", "."));
      if (isNaN(n) || n <= 0) return;
      if (i.dataset.set === "bodyweight") {
        const k = L.fromU(n, SD().unit);
        if (k >= 30 && k <= 300) setBodyweight(k);
      } else setSettings({ [i.dataset.set]: n });
    }),
  );
  $$("[data-sunit]", body).forEach((b) =>
    b.addEventListener("click", () => {
      setSettings({ unit: b.dataset.sunit });
      RUN.snapSession();
      FX.SFX.tap();
      settingsSheet();
      render();
    }),
  );
  $$("[data-ununit]", body).forEach((b) =>
    b.addEventListener("click", () => {
      RUN.setUnit(b.dataset.ununit, SD().unit);
      b.remove();
      render();
    }),
  );
  $$("[data-unswap]", body).forEach((b) =>
    b.addEventListener("click", () => {
      const sw = { ...(settings().swaps || {}) };
      delete sw[b.dataset.unswap];
      setSettings({ swaps: sw });
      b.remove();
    }),
  );
  $$("[data-plate]", body).forEach((b) => b.addEventListener("click", () => plateSheet(b.dataset.plate)));
  $$("[data-sact]", body).forEach((b) =>
    b.addEventListener("click", async () => {
      if (b.dataset.sact === "send") return sendToCoach();
      if (b.dataset.sact === "signin") return signInSheet();
      if (b.dataset.sact === "signout") {
        const out = await confirmSheet("Sign out?", "The log stays on this phone. New changes stop going online until you sign in again.", "Sign out", "Stay signed in");
        if (out) {
          await CLOUD.signOut();
          render();
          toast("Signed out.");
        }
        return;
      }
      const yes = await confirmSheet("Erase all data on this phone?", "Every session logged here is deleted. This cannot be undone.", "Erase", "Keep it", true);
      if (yes) {
        S.eraseAll();
        db = S.load();
        render();
        toast("Erased.");
      }
    }),
  );
  return true;
}

function finishInput(e) {
  const f = ui.finish;
  if (!f) return;
  const v = e.target.value.replace(",", ".").trim();
  const n = v === "" ? null : Number(v);
  if (n !== null && isNaN(n)) return;
  f.rec[e.target.dataset.fin] = n;
  clearTimeout(finishInput.t);
  finishInput.t = setTimeout(() => S.upsert(db, f.rec), 500);
}

// ---------- Events ----------

document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-act], [data-tab], [data-close]");
  if (!el) return;
  if (el.dataset.close !== undefined) return closeSheet();
  FX.unlockAudio();
  if (el.dataset.tab) {
    if (RUN.active()) return;
    ui.tab = el.dataset.tab;
    if (ui.tab === "food") Object.assign(ui, { foodDay: "t", foodSec: null, foodGroup: null });
    ui.finish = null;
    closeSheet();
    FX.SFX.tap();
    render();
    window.scrollTo({ top: 0 });
    return;
  }
  const act = el.dataset.act;
  if (ADJUST.handleClick(el)) return;
  if (await JOURNEY.handleAction(act, el)) return;
  if (await RUN.onAct(act, el)) return;
  if (RUN.onCardioAct(act, el)) return;
  if (RUN.onMobilityAct(act, el)) return;
  appAct(act, el);
});
document.addEventListener("input", (e) => {
  const t = e.target;
  if (t.id === "fText") ui.foodText = t.value;
  else if (t.dataset.in) RUN.onInput(e);
  else if (t.matches("[data-search]")) filterLibrary(t.value);
  else if (t.dataset.fin) finishInput(e);
});
CH.bind(document);
document.addEventListener("focusin", RUN.onFocus);
// The rest timer steps aside while a number box has the keyboard, so it never covers the box.
document.addEventListener("focusin", (e) => e.target.dataset && e.target.dataset.in && document.body.classList.add("typing"));
document.addEventListener("focusout", () => document.body.classList.remove("typing"));
// Unlock from a completed tap or key press, before any async action dispatch.
bindAudioGestures(window, () => {
  FX.unlockAudio();
  if (RUN.active()) FX.keepAwake(true);
});
addEventListener("storage", (e) => {
  if (e.key === S.KEY && e.newValue) takeIn(S.parseLog(e.newValue));
});
document.addEventListener("gym-storage-full", () => {
  toast("This phone could not save the log: its storage is full. Send it to the coach now.", "Send", () => sendToCoach(), 9000);
  const el = $("#syncStatus");
  if (el) el.innerHTML = syncLine();
});
// Android's back gesture closes an open sheet, or opens the session menu, instead of leaving the app.
addEventListener("popstate", () => {
  unguardBack();
  if (sheetOpen()) {
    closeSheet();
    if (RUN.active()) guardBack();
    return;
  }
  if (RUN.backPressed()) guardBack();
});
document.addEventListener("keydown", (e) => {
  if (!e.defaultPrevented && e.key === "Escape" && sheetOpen()) closeSheet();
});
document.addEventListener("gym-sync", () => {
  const el = $("#syncStatus");
  if (el) el.innerHTML = syncLine();
});
addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  ui.installPrompt = e;
  if (!RUN.active() && ui.tab === "today") render();
});

// Back from the background: a new day, or the coach's copy changed.
document.addEventListener("visibilitychange", async () => {
  const visible = document.visibilityState === "visible";
  RUN.onVisibility(visible);
  if (!visible) return;
  takeIn(S.readStored());
  RUN.recoverStale();
  const editing = document.activeElement && document.activeElement.tagName === "INPUT";
  if (!editing && !sheetOpen()) render();
  if (Date.now() - ui.lastPull > 60000) {
    ui.lastPull = Date.now();
    const merged = await S.pull(() => db);
    if (merged !== db) {
      db = merged;
      applyPrefs();
      if (!editing && !sheetOpen()) render();
    }
    syncPics();
  }
});

// ---------- Boot ----------

async function boot() {
  applyPrefs();
  void FX.initVoice();
  RUN.onVisibility(true);
  RUN.recoverStale();
  render();
  if (S.sync.unreadable) toast("The saved log could not be read. A copy was kept for the coach.", null, null, 8000);
  RUN.startTicker();
  PICS.load().then((n) => n && ui.tab === "food" && !RUN.active() && render());
  ui.lastPull = Date.now();
  const merged = await S.pull(() => db);
  if (merged !== db) {
    db = merged;
    applyPrefs();
    RUN.recoverStale();
    render();
  }
  syncPics();
  // Offline cache. On the PC's local preview it stays off (so edits show at once) unless ?sw=1.
  if ("serviceWorker" in navigator && location.protocol !== "file:" && (!LOCAL || params.has("sw"))) {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker
      .register("sw.js")
      .then((reg) => document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && reg.update().catch(() => {})))
      .catch(() => {});
    // A new release took over: reload into it, but never in the middle of a session or a sheet.
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!hadController || ui.reloading) return;
      if (RUN.active() || ui.finish || sheetOpen()) {
        ui.updateReady = true;
        return;
      }
      ui.reloading = true;
      location.reload();
    });
    setTimeout(warmImages, 5000);
    // Ask the browser to keep the log even when the phone runs low on space.
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  }
}

// Fetch every exercise picture once, quietly, so the library and the how-to sheets work in a gym
// with no signal. Uses the cache the service worker reads from; stops at the first network error
// and tries again on the next launch.
async function warmImages() {
  if (!("caches" in window) || navigator.onLine === false) return;
  try {
    const cache = await caches.open("gym-img");
    const want = [...new Set(Object.keys(EXERCISES).map((id) => imgSrc(id)).filter(Boolean))];
    for (const src of want) {
      const url = new URL(src, location.href).href;
      if (await cache.match(url)) continue;
      const res = await fetch(url, { cache: "no-cache" });
      if (!res.ok) continue;
      await cache.put(url, res);
    }
  } catch {
    // Offline or storage refused: the pictures load as they are viewed instead.
  }
}
boot();
