// Personal progress: completed work, self-reported soreness, rewards and a visual goal studio.
// Analytics are pure; soreness and reward receipts deliberately use status "logged".
import { EXERCISES } from "./exercises.js";
import { dn, isoOf, weekStart } from "./engine.js";
import { BODY_FIELDS, lastBody } from "./track.js";
import * as S from "./store.js";
import * as BODY from "./body3d.js";
import { $, $$, esc, openSheet, closeSheet, confirmSheet, toast, shortDate } from "./ui.js";

export const MUSCLES = [
  ["chest", "Chest"], ["shoulders", "Shoulders"], ["back", "Back"], ["biceps", "Biceps"],
  ["triceps", "Triceps"], ["core", "Core"], ["quads", "Quads"], ["hamstrings", "Hamstrings"],
  ["glutes", "Glutes"], ["calves", "Calves"], ["adductors", "Inner thighs"], ["neck", "Neck"],
];
const LABELS = Object.fromEntries(MUSCLES);
const PRIMARY_GROUP = { chest: "chest", front_delts: "shoulders", side_delts: "shoulders", rear_delts: "shoulders", back: "back", biceps: "biceps", triceps: "triceps", core: "core", quads: "quads", calves: "calves", adductors: "adductors", neck: "neck" };
// Direct targets are the catalog's primary group. The combined hams group is split explicitly.
const DIRECT = { rdl: ["hamstrings", "glutes"], hip_thrust: ["glutes"], back_extension: ["glutes", "hamstrings"], seated_leg_curl: ["hamstrings"], lying_leg_curl: ["hamstrings"], dead_hang: [], box_jump: ["quads", "glutes"], broad_jump: ["quads", "glutes"] };
const SECONDARY = {
  db_shoulder_press: ["triceps"], machine_shoulder_press: ["triceps"], pike_push_up: ["triceps"],
  incline_db_press: ["shoulders", "triceps"], flat_db_press: ["shoulders", "triceps"], chest_press: ["shoulders", "triceps"], push_up: ["shoulders", "triceps", "core"],
  one_arm_db_row: ["biceps", "shoulders"], single_arm_cable_row: ["biceps", "shoulders"], seated_cable_row: ["biceps", "shoulders"], chest_supported_row: ["biceps", "shoulders"],
  pull_up: ["biceps"], lat_pulldown: ["biceps"], neutral_pulldown: ["biceps"], face_pull: ["back"], prone_y_raise: ["back"],
  hack_squat: ["glutes"], leg_press: ["glutes"], goblet_squat: ["glutes", "core"], sumo_goblet_squat: ["glutes", "adductors"], bulgarian_split_squat: ["glutes"], rdl: ["back"],
};
export const POINTS = { day: 30, week: 60, weekDays: 3 };
export const SORENESS = ["None", "Mild", "Moderate", "High"];
let C;
let period = 7;
let selectedMuscle = "chest";
let studioBlend = 0;
let listening = false;

export function init(ctx) {
  C = ctx;
  BODY.init(ctx);
  if (!listening && typeof document !== "undefined") {
    document.addEventListener("change", (e) => BODY.onInput(e));
    document.addEventListener("input", (e) => {
      if (BODY.onInput(e)) return;
      if (e.target.id !== "journey-blend") return;
      studioBlend = Math.min(100, Math.max(0, Number(e.target.value) || 0));
      const host = $("#journey-silhouette");
      if (host) host.innerHTML = studioFigure(currentMeasurements(), studioSettings().targets, studioBlend);
      const output = $("#journey-blend-label");
      if (output) output.textContent = studioBlend === 0 ? "Current reference" : studioBlend === 100 ? "Your goal outline" : `${studioBlend}% toward your goal outline`;
    });
    listening = true;
  }
}

export function validDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) return false;
  const n = dn(date);
  return Number.isFinite(n) && isoOf(n) === date;
}
// Merge normally ensures one record per id. Dedup here also protects imported analytics.
export function uniqueRecords(records) {
  const byId = new Map();
  for (const [i, rec] of (records || []).entries()) {
    if (!rec || typeof rec !== "object") continue;
    const key = rec.id || `anonymous-${i}`;
    const old = byId.get(key);
    if (!old || String(rec.updated || rec.t || "") >= String(old.updated || old.t || "")) byId.set(key, rec);
  }
  return [...byId.values()];
}
const inPast = (r, today) => validDate(r.date) && r.date <= today && !r.projected;
export function loggedSets(rec) {
  return (Array.isArray(rec.sets) ? rec.sets : []).filter((s) => s && s.done === true && !s.warm && Number.isFinite(Number(s.r)) && Number(s.r) > 0 && Object.hasOwn(EXERCISES, s.ex) && !["warmup", "mobility", "cardio"].includes(EXERCISES[s.ex].kind));
}
export function muscleWork(records, today, days = 7) {
  const groups = Object.fromEntries(MUSCLES.map(([id]) => [id, { direct: 0, secondary: 0, exercises: {} }]));
  let sets = 0;
  let unmapped = 0;
  for (const rec of uniqueRecords(records)) {
    if (rec.status !== "done" || !["lift", "travel"].includes(rec.kind) || !inPast(rec, today) || (days && dn(rec.date) < dn(today) - days + 1)) continue;
    for (const set of loggedSets(rec)) {
      sets++;
      const direct = DIRECT[set.ex] || [PRIMARY_GROUP[EXERCISES[set.ex].group]].filter(Boolean);
      if (!direct.length) unmapped++;
      for (const group of direct) {
        groups[group].direct++;
        groups[group].exercises[set.ex] = (groups[group].exercises[set.ex] || 0) + 1;
      }
      for (const group of SECONDARY[set.ex] || []) if (!direct.includes(group)) groups[group].secondary++;
    }
  }
  return { groups, sets, unmapped, max: Math.max(0, ...Object.values(groups).map((g) => g.direct)) };
}
// Display bands are relative within the selected period. They never change the logged counts.
export function muscleHeatLevel(direct, maximum) {
  if (!Number.isFinite(direct) || direct <= 0 || !Number.isFinite(maximum) || maximum <= 0) return 0;
  return Math.min(4, Math.max(1, Math.ceil(direct / maximum * 4)));
}
const heatColor = (direct, maximum) => `var(--j-heat-${muscleHeatLevel(direct, maximum)})`;
export function validTraining(rec, today) {
  if (!rec || rec.status !== "done" || !inPast(rec, today)) return false;
  if (["lift", "travel"].includes(rec.kind)) return loggedSets(rec).length > 0;
  if (["cardio", "other"].includes(rec.kind)) return Number.isFinite(Number(rec.minutes)) && Number(rec.minutes) >= 2;
  return rec.kind === "mobility" && Number.isFinite(Number(rec.minutes)) && Number(rec.minutes) >= 1;
}
export function rewardWallet(records, today) {
  const all = uniqueRecords(records);
  const dates = [...new Set(all.filter((r) => validTraining(r, today)).map((r) => r.date))].sort();
  const weeks = new Map();
  for (const date of dates) {
    const week = isoOf(weekStart(dn(date)));
    weeks.set(week, (weeks.get(week) || 0) + 1);
  }
  const bonusWeeks = [...weeks].filter(([, days]) => days >= POINTS.weekDays).map(([week]) => week);
  const receipts = all.filter((r) => r.kind === "reward" && r.status === "logged" && inPast(r, today) && Number.isSafeInteger(r.cost) && r.cost > 0).sort((a, b) => String(b.t || b.date).localeCompare(String(a.t || a.date)));
  const earned = dates.length * POINTS.day + bonusWeeks.length * POINTS.week;
  const spent = receipts.reduce((sum, r) => sum + r.cost, 0);
  return { earned, spent, balance: Math.max(0, earned - spent), days: dates.length, dates, receipts, bonusWeeks, todayEarned: dates.includes(today), weekDays: weeks.get(isoOf(weekStart(dn(today)))) || 0 };
}
export function sorenessHistory(records, today) {
  const perDate = new Map();
  for (const rec of uniqueRecords(records).filter((r) => r.kind === "soreness" && r.status === "logged" && inPast(r, today)).sort((a, b) => String(a.updated || a.t || "").localeCompare(String(b.updated || b.t || "")))) perDate.set(rec.date, rec);
  return [...perDate.values()].sort((a, b) => b.date.localeCompare(a.date));
}
const liveRecords = () => (C.db.records || []).filter((r) => !(C.db.deleted || {})[r.id]);
const wallet = () => rewardWallet(liveRecords(), C.today());
const currentMeasurements = () => lastBody(liveRecords().filter((r) => inPast(r, C.today())));
const rewardSettings = () => {
  const config = C.settings().journeyReward || {};
  return { title: String(config.title || "Meal out").slice(0, 70), cost: Number.isSafeInteger(config.cost) && config.cost > 0 ? config.cost : 300 };
};
const studioSettings = () => {
  const config = C.settings().journeyStudio || {};
  return { targets: config.targets && typeof config.targets === "object" ? config.targets : {}, note: String(config.note || "").slice(0, 180) };
};
const btn = (action, label, extra = "", cls = "") => `<button type="button" class="j-button ${cls}" data-act="journey-${action}" ${extra}>${label}</button>`;
const sectionTitle = (eyebrow, title, action = "") => `<div class="j-section-head"><div><p class="j-eyebrow">${eyebrow}</p><h2>${title}</h2></div>${action}</div>`;

// Anatomical regions are mirrored within each view; each receives its own direct-set color.
// The selectable HTML legend is the keyboard-accessible equivalent of this decorative SVG.
function muscleFigure(work) {
  const fill = (id) => heatColor(work.groups[id].direct, work.max);
  const path = (id, d, mirror = true) => `<path d="${d}" fill="${fill(id)}"${id === selectedMuscle ? ' class="j-muscle-selected"' : ""}/>${mirror ? `<path d="${d}" transform="translate(160 0) scale(-1 1)" fill="${fill(id)}"${id === selectedMuscle ? ' class="j-muscle-selected"' : ""}/>` : ""}`;
  const outline = `<path class="j-body-outline" d="M70 49L69 58Q63 61 53 64Q40 66 37 80L31 110L26 132L20 153L16 172Q16 180 22 180L29 170L37 148L44 128L49 110L51 137L48 155L47 183L50 213L51 246L50 277L46 293Q44 299 49 300L63 300Q67 298 65 291L64 278L66 249L71 218L76 184L80 171L84 184L89 218L94 249L96 278L95 291Q93 298 97 300L111 300Q116 299 114 293L110 277L109 246L110 213L113 183L112 155L109 137L111 110L116 128L123 148L131 170L138 180Q144 180 144 172L140 153L134 132L129 110L123 80Q120 66 107 64L91 58L90 49Z"/><ellipse class="j-body-outline" cx="80" cy="31" rx="16" ry="21"/>`;
  const front = `${path("neck", "M72 51L72 60L78 65L78 51Z")}${path("shoulders", "M51 66Q38 68 39 88L49 88L58 74Z")}${path("chest", "M60 67L78 69L78 91Q66 99 52 87L54 76Z")}${path("biceps", "M39 91L48 91L45 111L36 126L32 121Z")}${path("core", "M57 96L77 98L77 139L66 147L54 136Z")}${path("quads", "M51 157Q62 150 71 158L70 183L62 218L54 215L50 188Z")}${path("adductors", "M72 151L78 159L72 185L68 199L70 174Z")}${path("calves", "M54 227L63 224L61 252L57 273L53 269L52 247Z")}`;
  const back = `${path("neck", "M72 51L72 60L78 71L78 51Z")}${path("shoulders", "M51 66Q38 68 39 88L50 87L60 74Z")}${path("back", "M61 66L78 75L78 139L67 144L55 119L52 92L62 84Z")}${path("triceps", "M39 92L49 91L45 113L36 129L31 123Z")}${path("glutes", "M53 144L77 146L77 173Q61 184 49 171Z")}${path("hamstrings", "M50 180L75 178L69 202L63 221L54 219L50 203Z")}${path("calves", "M54 229L64 225L64 245L59 270L54 274L51 251Z")}`;
  return `<svg class="j-muscle-svg" viewBox="0 0 360 346" role="img" aria-label="Front and back muscle map. Gray means zero direct sets. Blue, amber, orange, then coral show increasing direct sets relative to this period’s highest count. Exact counts are listed below; an outlined region is selected."><g transform="translate(10 4)">${outline}${front}</g><g transform="translate(190 4)">${outline}${back}</g><text x="90" y="333">FRONT</text><text x="270" y="333">BACK</text></svg>`;
}

function muscleLegend(work) {
  return `<div class="j-map-key"><span class="j-key-zero"><i class="j-heat-dot" style="--j-heat:var(--j-heat-0)" aria-hidden="true"></i>0 sets</span>${work.max ? `<div class="j-key-scale"><span class="j-key-ramp" aria-hidden="true">${[1, 2, 3, 4].map((level) => `<i style="background:var(--j-heat-${level})"></i>`).join("")}</span><span class="j-key-labels"><span>Lower</span><span>Most · ${work.max} ${work.max === 1 ? "set" : "sets"}</span></span></div>` : `<span>No direct sets in this period</span>`}</div>${work.max ? `<p class="j-map-scale-note">Colors compare direct sets within this period.</p>` : ""}`;
}

export function todaySummary() {
  const w = wallet();
  return `<div class="journey j-today-strip"><span><b>${w.balance}</b> reward points${w.todayEarned ? '<small>Today’s 30 points collected</small>' : '<small>30 points for a training day</small>'}</span><button type="button" class="j-button j-button-small" data-act="open-progress">View rewards</button></div>`;
}

export function renderOverview() {
  const work = muscleWork(liveRecords(), C.today(), period);
  const detail = work.groups[selectedMuscle];
  const w = wallet();
  const reward = rewardSettings();
  const history = sorenessHistory(liveRecords(), C.today());
  const latest = history[0];
  const sore = latest ? MUSCLES.filter(([id]) => Number(latest.levels?.[id]) > 0) : [];
  const left = Math.max(0, reward.cost - w.balance);
  return `<div class="journey">
    <section class="j-card j-work-card">
      ${sectionTitle("YOUR TRAINING, MAPPED", "See where you’ve worked")}
      <div class="j-segment" role="group" aria-label="Muscle map time range">${[[7, "7 days"], [28, "28 days"], [0, "All time"]].map(([n, label]) => btn("period", label, `data-period="${n}" aria-pressed="${period === n}"`)).join("")}</div>
      <div class="j-map-layout"><div class="j-map-figure">${muscleFigure(work)}${muscleLegend(work)}</div>
      <div class="j-map-data"><p class="j-map-total"><b>${work.sets}</b> working sets <span>${period ? `in the last ${period} days` : "across your log"}</span></p>
      <div class="j-muscle-picker" role="group" aria-label="Choose a muscle">${MUSCLES.map(([id, label]) => btn("muscle", `<span class="j-muscle-label"><i class="j-heat-dot" style="--j-heat:${heatColor(work.groups[id].direct, work.max)}" aria-hidden="true"></i><span>${label}</span></span><b>${work.groups[id].direct}</b>`, `data-muscle="${id}" aria-pressed="${selectedMuscle === id}" aria-label="${label}: ${work.groups[id].direct} direct sets, ${work.groups[id].secondary} secondary sets"`)).join("")}</div>
      <div class="j-muscle-detail" aria-live="polite"><strong>${LABELS[selectedMuscle]}</strong><span>${detail.direct} direct · ${detail.secondary} secondary sets</span><p>${Object.entries(detail.exercises).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([ex, n]) => `${esc(EXERCISES[ex].short || EXERCISES[ex].name)} (${n})`).join(" · ") || "No direct working sets logged in this period."}</p></div></div></div>
      <details class="j-explainer"><summary>How the map counts</summary><p>Only saved, completed lifting sessions and room circuits count. Warm-ups and unfinished sets are excluded. A set counts once for each main target; assisting muscles are listed separately. Gray means no direct sets. Blue, amber, orange and coral mark increasing shares of the highest direct-set count in the selected period. The scale resets when you change the period. It shows relative training volume, not muscle size, exertion, soreness or recovery. An outlined region is the muscle you selected.${work.unmapped ? ` ${work.unmapped} grip-only or unmapped sets are included in the total but have no highlighted region.` : ""}</p></details>
    </section>
    <div class="j-overview-grid"><section class="j-card j-soreness-card">
      ${sectionTitle("LISTEN TO YOUR BODY", "How are you feeling?", btn("soreness", latest?.date === C.today() ? "Edit today" : "Check in", "", "j-button-small"))}
      ${latest ? `<div class="j-checkin-state"><span class="j-checkin-dot"></span><div><b>${latest.date === C.today() ? "Today’s check-in saved" : `Last check-in: ${shortDate(latest.date, C.today())}`}</b><p>${sore.length ? sore.map(([id, label]) => `${label}: ${SORENESS[latest.levels[id]]}`).join(" · ") : "No soreness in the areas you logged."}</p></div></div>` : `<p class="j-empty">Check in before training. Sleep, energy, pain and muscle soreness adjust today’s work.</p>`}
      ${history.length ? `<details class="j-explainer"><summary>Previous check-ins (${history.length})</summary><div class="j-history">${history.slice(0, 10).map((r) => btn("soreness", `<span>${esc(r.date)}</span><span>Edit →</span>`, `data-date="${r.date}"`)).join("")}</div></details>` : ""}
    </section>
    <section class="j-card j-reward-card">
      ${sectionTitle("CONSISTENCY PAYS OFF", "Your reward jar", btn("reward-edit", "Edit reward", "", "j-button-small"))}
      <div class="j-wallet"><strong>${w.balance}<small>POINTS AVAILABLE</small></strong><span class="j-reward-symbol" aria-hidden="true">✦</span></div>
      <div class="j-reward-target"><b>${esc(reward.title)}</b><span>${reward.cost} points</span></div><progress class="j-reward-progress" max="${reward.cost}" value="${Math.min(w.balance, reward.cost)}" aria-label="Points toward ${esc(reward.title)}"></progress>
      <p class="j-reward-next">${left ? `${left} points to your next reward` : "Your reward is ready whenever you are."}</p>
      ${btn("redeem", left ? "Keep building your jar" : "Redeem reward", left ? "disabled" : "", "j-button-primary j-button-wide")}
      <div class="j-week-goal"><span>${Array.from({ length: POINTS.weekDays }, (_, i) => `<i class="${w.weekDays > i ? "filled" : ""}">${w.weekDays > i ? "✓" : i + 1}</i>`).join("")}</span><p>${w.weekDays >= POINTS.weekDays ? "+60 weekly bonus collected" : `${POINTS.weekDays - w.weekDays} more training ${POINTS.weekDays - w.weekDays === 1 ? "day" : "days"} for +60`}<small>Sunday–Saturday · up to 30 points a day</small></p></div>
      <details class="j-explainer"><summary>Points & reward history</summary><p>${w.earned} earned · ${w.spent} used. Points are separate from XP: 30 per day with completed exercise, plus 60 for three training days in a week. Lifting needs a logged working set; cardio needs two minutes; mobility needs one. More sessions on the same day earn no extra points. Editing training history recalculates your jar. Rewards are a personal celebration; meals never need to be earned.</p>${w.spent > w.earned ? `<p>${w.spent - w.earned} previously used points exceed the current training history. New points first cover that difference.</p>` : ""}${w.receipts.length ? `<div class="j-history">${w.receipts.slice(0, 6).map((r) => `<div><span><b>${esc(r.title || "Reward")}</b><small>${esc(r.date)} · ${r.cost} points</small></span>${btn("refund", "Undo", `data-id="${esc(r.id)}"`, "j-button-small")}</div>`).join("")}</div>` : `<p>No rewards redeemed yet.</p>`}</details>
    </section></div>
  </div>`;
}

export function openSoreness(date = C.today(), afterSave = null) {
  if (!validDate(date) || date > C.today()) date = C.today();
  const existing = sorenessHistory(liveRecords(), C.today()).find((r) => r.date === date);
  const health = existing?.readiness || {};
  const select = (id, label, options) => `<label class="j-field">${label}<select id="j-${id}" required><option value="">Choose…</option>${options.map(([value,text]) => `<option value="${value}" ${health[id] === value ? "selected" : ""}>${text}</option>`).join("")}</select></label>`;
  openSheet(`<div class="journey j-form"><p class="j-eyebrow">TODAY'S READINESS</p><h2>How does your body feel?</h2><p class="j-help">Your answers adjust today's exercises and effort. Muscle soreness and joint pain are different.</p><label class="j-field">Check-in date<input id="j-sore-date" type="date" max="${C.today()}" value="${date}" required></label><button class="j-button j-button-wide" type="button" id="j-feel-good">Well rested · normal energy · no symptoms or soreness</button><form id="j-sore-form">
    ${select("sleep", "Last night's sleep", [["normal", "6 hours or more"], ["short", "Under 6 hours"]])}
    ${select("energy", "Energy today", [["normal", "Normal"], ["low", "A little tired"], ["exhausted", "Exhausted / unusually weak"]])}
    ${select("symptoms", "Any symptoms?", [["none", "None of these"], ["unwell", "Fever or acutely unwell"], ["nerve", "Electric shocks, new numbness or weakness"], ["urgent", "Chest pain, fainting or severe unusual breathlessness"]])}
    <details><summary>Joint, sharp or movement-related pain</summary><p class="j-help">Check the areas to leave out. New neurological or urgent symptoms go in the selector above.</p><div class="j-pain-options">${MUSCLES.map(([id,label]) => `<label><input type="checkbox" name="pain" value="${id}" ${health.pain?.includes(id) ? "checked" : ""}> ${label}</label>`).join("")}</div></details>
    <details ${existing && Object.values(existing.levels || {}).some(x => x > 0) ? "open" : ""}><summary>Muscle soreness by area</summary><button class="j-button j-button-wide" type="button" id="j-sore-clear">Set all to no soreness</button><div class="j-soreness-fields">${MUSCLES.map(([id, label]) => `<fieldset><legend>${label}</legend><div>${SORENESS.map((level, i) => `<label><input type="radio" name="${id}" value="${i}" ${existing?.levels?.[id] === i ? "checked" : ""}><span>${level}</span></label>`).join("")}</div></fieldset>`).join("")}</div></details><div class="j-form-actions"><button class="j-button j-button-primary j-button-wide" type="submit">Save and adjust today</button></div></form></div>`);
  $("#j-sore-date").addEventListener("change", (e) => {
    if (validDate(e.target.value) && e.target.value <= C.today()) openSoreness(e.target.value, afterSave);
  });
  $("#j-sore-clear").onclick = () => $$('#j-sore-form input[value="0"]').forEach((input) => { input.checked = true; });
  $("#j-feel-good").onclick = () => {
    $("#j-sleep").value = "normal"; $("#j-energy").value = "normal"; $("#j-symptoms").value = "none";
    $$('#j-sore-form input[name="pain"]').forEach(input => { input.checked = false; });
    $$('#j-sore-form input[value="0"]').forEach(input => { input.checked = true; });
  };
  $("#j-sore-form").onsubmit = (e) => {
    e.preventDefault();
    const chosenDate = $("#j-sore-date").value;
    if (!validDate(chosenDate) || chosenDate > C.today()) return toast("Choose today or an earlier date.");
    const levels = {};
    for (const [id] of MUSCLES) {
      const value = $(`#j-sore-form input[name="${id}"]:checked`);
      if (value) levels[id] = Number(value.value);
    }
    const readiness = { sleep: $("#j-sleep").value, energy: $("#j-energy").value, symptoms: $("#j-symptoms").value, pain: $$('#j-sore-form input[name="pain"]:checked').map(el => el.value) };
    if (!readiness.sleep || !readiness.energy || !readiness.symptoms) return toast("Answer the three readiness questions first.");
    const fresh = sorenessHistory(liveRecords(), C.today()).find((r) => r.date === chosenDate);
    S.upsert(C.db, { id: fresh?.id || S.newId("sore"), kind: "soreness", status: "logged", date: chosenDate, t: fresh?.t || S.nowISO(), levels, readiness });
    if (chosenDate === C.today()) S.setDay(C.db, chosenDate, { shortSleep: readiness.sleep === "short" });
    if (["nerve", "urgent"].includes(readiness.symptoms)) {
      const holds = { ...(C.settings().healthHolds || {}), intense: { ...C.settings().healthHolds?.intense, since: chosenDate, status: "paused" } };
      if (readiness.symptoms === "nerve") holds.neck = { since: chosenDate, status: "paused" };
      const clearances = { ...(C.settings().clearances || {}), intense: { status: "hold", date: chosenDate } };
      if (readiness.symptoms === "nerve") clearances.neck = { status: "hold", date: chosenDate };
      C.setSettings({ healthHolds: holds, clearances, ...(readiness.symptoms === "nerve" ? { neckCleared: false } : {}) });
    }
    closeSheet(); C.render(); toast("Check-in saved. Today's plan is adjusted.");
    if (afterSave && chosenDate === C.today()) afterSave();
  };
}

function editReward() {
  const config = rewardSettings();
  openSheet(`<form id="j-reward-form" class="journey j-form"><p class="j-eyebrow">YOUR OWN REWARD</p><h2>Something to look forward to</h2><label class="j-field">Reward name<input id="j-reward-name" required maxlength="70" value="${esc(config.title)}" placeholder="A meal out, new gear, a day trip…"></label><label class="j-field">Points needed<input id="j-reward-cost" type="number" inputmode="numeric" min="1" max="100000" step="1" required value="${config.cost}"></label><p class="j-help">You earn 30 points per training day and 60 for three days in a week. Make this reward something personal.</p><button class="j-button j-button-primary j-button-wide" type="submit">Save reward</button></form>`);
  $("#j-reward-form").onsubmit = (e) => {
    e.preventDefault();
    const title = $("#j-reward-name").value.trim();
    const cost = Number($("#j-reward-cost").value);
    if (!title || !Number.isSafeInteger(cost) || cost < 1 || cost > 100000) return toast("Add a name and a whole-number point cost.");
    C.setSettings({ journeyReward: { title, cost } }); closeSheet(); C.render(); toast("Reward updated.");
  };
}
async function redeem() {
  const config = rewardSettings();
  if (wallet().balance < config.cost) return;
  if (!(await confirmSheet(`Redeem ${config.title}?`, `${config.cost} points will come out of your jar. You can undo this in reward history.`, "Redeem"))) return;
  const fresh = rewardSettings();
  if (fresh.cost !== config.cost || fresh.title !== config.title) return toast("Your reward changed. Review it and try again.");
  if (wallet().balance < config.cost) return toast("Your points changed. Check your jar before redeeming.");
  S.upsert(C.db, { id: S.newId("reward"), kind: "reward", status: "logged", date: C.today(), t: S.nowISO(), title: config.title, cost: config.cost });
  C.render(); toast("Reward redeemed. Enjoy it!");
}
async function refund(id) {
  const rec = wallet().receipts.find((r) => r.id === id);
  if (!rec || !(await confirmSheet("Undo this reward?", `${rec.cost} points will return to your jar.`, "Return points"))) return;
  if (!wallet().receipts.some((r) => r.id === id)) return;
  S.removeRecord(C.db, id); C.render(); toast("Points returned to your jar.");
}

const STUDIO_FIELDS = BODY_FIELDS.filter((f) => ["shoulders", "chest", "waist", "biceps", "thigh"].includes(f.id));
function studioFigure(current, targets, blend) {
  const ratio = (id, limit = 0.25) => {
    const a = Number(current[id]); const b = Number(targets[id]);
    return a > 0 && b > 0 ? 1 + Math.max(-limit, Math.min(limit, b / a - 1)) * blend / 100 : 1;
  };
  const shoulder = 36 * ratio("shoulders");
  const chest = 29 * ratio("chest");
  const waist = 22 * ratio("waist");
  const arm = 9 * ratio("biceps");
  const thigh = 17 * ratio("thigh");
  const half = `M96 59L96 67Q${100 - shoulder} 70 ${100 - shoulder - 5} 83L${100 - shoulder - arm - 3} 111L${100 - shoulder - arm - 10} 143L${100 - shoulder - arm - 16} 166Q${100 - shoulder - arm - 17} 176 ${100 - shoulder - arm - 11} 176L${100 - shoulder - 2} 146L${100 - chest - 3} 118Q${100 - chest + 3} 131 ${100 - waist} 144L${100 - waist - 5} 163Q${84 - thigh} 187 ${85 - thigh / 2} 217L${85 - thigh / 3} 255L${80 - thigh / 4} 282Q${76 - thigh / 4} 291 ${82 - thigh / 4} 293L91 293L91 281L95 246L98 212L100 183`;
  return `<svg class="j-studio-figure" viewBox="0 0 200 320" role="img" aria-label="Illustrative body outline, ${blend} percent from reference to personal goal"><defs><linearGradient id="j-body-gradient" x1="0" x2="1"><stop stop-color="var(--j-body-idle)"/><stop offset="1" stop-color="var(--j-surface)"/></linearGradient></defs><path d="M30 82H170M30 115H170M30 148H170M30 211H170" class="j-studio-grid"/><ellipse cx="100" cy="35" rx="17" ry="23"/><path d="${half}"/><path d="${half}" transform="translate(200 0) scale(-1 1)"/><path d="M100 72V145M78 98Q89 104 98 100M122 98Q111 104 102 100M95 157L100 180L105 157" class="j-studio-detail"/></svg>`;
}
export const afterRender = () => BODY.mount();
export function renderStudio() {
  const body = BODY.ready();
  const current = currentMeasurements();
  const config = studioSettings();
  const hasTargets = STUDIO_FIELDS.some((f) => Number(config.targets[f.id]) > 0);
  const hasPair = STUDIO_FIELDS.some((f) => Number(current[f.id]) > 0 && Number(config.targets[f.id]) > 0);
  if (!hasPair) studioBlend = 0;
  return `<div class="journey"><section class="j-card j-studio-card">${sectionTitle("YOUR PERSONAL VISION", "Dream studio", btn("studio-edit", body ? "Measurements" : hasTargets ? "Edit vision" : "Set your vision", "", "j-button-small"))}<p class="j-studio-intro">A place to shape your own goals, one small change at a time.</p><div class="j-studio-layout">${body ? BODY.renderPanel() : `<div class="j-studio-canvas"><span class="j-studio-tag">ILLUSTRATIVE 2D OUTLINE</span><div id="journey-silhouette">${studioFigure(current, config.targets, studioBlend)}</div><p id="journey-blend-label">${studioBlend === 0 ? "Current reference" : studioBlend === 100 ? "Your goal outline" : `${studioBlend}% toward your goal outline`}</p><label class="j-slider-label" for="journey-blend"><span>Reference</span><span>Your goal</span></label><input type="range" id="journey-blend" min="0" max="100" step="1" value="${studioBlend}" aria-label="Preview your goal outline" ${hasPair ? "" : "disabled"}></div>`}<div class="j-studio-data">${config.note ? `<blockquote class="j-vision-note">“${esc(config.note)}”</blockquote>` : `<h3>Your vision, your pace.</h3>`}<div class="j-measurements"><div class="j-measure-head"><span>MEASUREMENT</span><span>LATEST</span><span>GOAL</span></div>${STUDIO_FIELDS.map((f) => `<div><span>${f.name}</span><b>${current[f.id] ? `${current[f.id]}″` : "—"}</b><b>${Number(config.targets[f.id]) > 0 ? `${esc(config.targets[f.id])}″` : "—"}</b></div>`).join("")}</div><p class="j-help">Measurements are in inches. Latest values come from your saved body measurements.</p>${!hasPair && !(body && hasTargets) ? `<p class="j-studio-empty">${body ? "Add your own target measurements to put numbers next to the picture." : hasTargets ? "Add a matching body measurement in the Body tab to preview your goal outline." : "Add your own target measurements to start your vision. Nothing is filled in for you."}</p>` : ""}${btn("studio-edit", hasTargets ? "Edit my targets" : "Add my targets", "", "j-button-primary j-button-wide")}${!hasPair ? `<button type="button" class="j-button j-button-wide j-measure-cta" data-act="measure">Add body measurements</button>` : ""}</div></div><p class="j-footnote">${body ? "You set these shapes by eye. They are not body fat or measurements, and they do not change your training or predict a result." : "The outline illustrates relative changes in your saved targets. It is a generic 2D drawing, not a scan, a 3D model or a prediction of your physique. Your targets are personal choices."}</p></section></div>`;
}
function editStudio() {
  const config = studioSettings();
  const current = currentMeasurements();
  openSheet(`<form id="j-studio-form" class="journey j-form"><p class="j-eyebrow">DREAM STUDIO</p><h2>Your next chapter</h2><p class="j-help">Choose the measurements you want to work toward. Leave any field blank to clear its target.</p><div class="j-target-fields">${STUDIO_FIELDS.map((f) => `<label class="j-field">${f.name}<small>${current[f.id] ? `Latest: ${current[f.id]} inches` : "No measurement yet"}</small><input name="${f.id}" type="number" inputmode="decimal" min="${f.min}" max="${f.max}" step="0.1" placeholder="Target in inches" value="${Number(config.targets[f.id]) > 0 ? esc(config.targets[f.id]) : ""}"></label>`).join("")}</div><label class="j-field">A note to yourself <small>Optional</small><textarea name="note" maxlength="180" rows="3" placeholder="How do you want to feel?">${esc(config.note)}</textarea></label><button class="j-button j-button-primary j-button-wide" type="submit">Save my vision</button></form>`);
  $("#j-studio-form").onsubmit = (e) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const targets = {};
    for (const f of STUDIO_FIELDS) {
      const value = String(data.get(f.id) || "").trim();
      if (!value) continue;
      const number = Number(value);
      if (!Number.isFinite(number) || number < f.min || number > f.max) return toast(`Check the ${f.name.toLowerCase()} target in inches.`);
      targets[f.id] = Math.round(number * 10) / 10;
    }
    C.setSettings({ journeyStudio: { targets, note: String(data.get("note") || "").trim().slice(0, 180) } });
    closeSheet(); C.render(); toast("Your vision is saved.");
  };
}

export function handleAction(action, el) {
  if (!String(action).startsWith("journey-")) return false;
  if (action.startsWith("journey-body-")) BODY.handleAction(action, el);
  else if (action === "journey-period") { period = [0, 7, 28].includes(Number(el.dataset.period)) ? Number(el.dataset.period) : 7; C.render(); }
  else if (action === "journey-muscle") { if (LABELS[el.dataset.muscle]) selectedMuscle = el.dataset.muscle; C.render(); }
  else if (action === "journey-soreness") openSoreness(el?.dataset?.date);
  else if (action === "journey-reward-edit") editReward();
  else if (action === "journey-redeem") void redeem();
  else if (action === "journey-refund") void refund(el.dataset.id);
  else if (action === "journey-studio-edit") editStudio();
  return true;
}

