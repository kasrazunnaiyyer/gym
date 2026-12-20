// Record work that actually happened outside the guided plan. These are supplemental facts,
// not completed prescribed sessions or a request to bypass today's recommendation.
import { EXERCISES } from "./exercises.js";
import * as L from "./load.js";
import * as S from "./store.js";
import { $, $$, esc, openSheet, closeSheet, confirmSheet, toast } from "./ui.js";

const EXCLUDED_KINDS = new Set(["warmup", "mobility", "cardio"]);
export const EXTRA_EXERCISES = Object.entries(EXERCISES)
  .filter(([, ex]) => !EXCLUDED_KINDS.has(ex.kind))
  .sort((a, b) => a[1].name.localeCompare(b[1].name));
const validExercise = (id) => Object.hasOwn(EXERCISES, id) && !EXCLUDED_KINDS.has(EXERCISES[id].kind);
export const isExtraRecord = (r) => r?.kind === "lift" && r?.supplemental === true && r?.session === "EXTRA";
const validDate = (date) => /^\d{4}-\d{2}-\d{2}$/.test(String(date)) && Number.isFinite(Date.parse(`${date}T12:00:00Z`)) && new Date(`${date}T12:00:00Z`).toISOString().slice(0, 10) === date;
const numeric = (x) => (typeof x === "number" || typeof x === "string") && String(x).trim() !== "" && Number.isFinite(Number(x));
let C;

export function init(ctx) { C = ctx; }

// The input uses the unit shown on the form. Stored weights are always kg, as in the runner.
// Unknown effort stays absent: it must never become an assumed successful RIR target.
export function buildExtraRecord(input, { id, today, now = S.nowISO(), previous = null, settings = {} } = {}) {
  if (!validDate(input.date) || !validDate(today) || input.date > today) throw new Error("Choose today or an earlier workout date.");
  if (!validExercise(input.exercise)) throw new Error("Choose an exercise from the list.");
  if (!id || (previous && (!isExtraRecord(previous) || previous.id !== id))) throw new Error("This is not an editable extra-work entry.");
  if (!Array.isArray(input.sets) || input.sets.length < 1 || input.sets.length > 30) throw new Error("Record between 1 and 30 completed sets.");
  const ex = EXERCISES[input.exercise];
  const unit = input.unit || "kg";
  const weighted = L.hasWeight(input.exercise);
  if (!["kg", "lb", "plate"].includes(unit) || (unit === "plate" && !L.plateOf(input.exercise, settings))) throw new Error("Choose kilograms or pounds, or use this machine's configured plates.");
  const countUnit = ex.unit || "reps";
  const sets = input.sets.map((set, k) => {
    if (!numeric(set.r) || Number(set.r) <= 0 || Number(set.r) > (countUnit === "sec" ? 3600 : 1000) || (countUnit !== "m" && !Number.isInteger(Number(set.r)))) throw new Error(`Set ${k + 1}: enter the completed ${countUnit === "sec" ? "seconds" : countUnit === "m" ? "metres" : "reps"}.`);
    if (weighted && (!numeric(set.w) || Number(set.w) < 0 || Number(set.w) > 2000 || (unit === "plate" && !Number.isInteger(Number(set.w))))) throw new Error(`Set ${k + 1}: enter a valid ${unit === "plate" ? "whole plate count" : "weight"}.`);
    const w = !weighted ? 0 : unit === "plate" ? Number(set.w) * L.plateOf(input.exercise, settings) : L.fromU(Number(set.w), unit);
    const result = { ex: input.exercise, k, w, r: Number(set.r), done: true, opt: true, u: unit === "lb" ? "lb" : "kg" };
    if (set.rir !== undefined && set.rir !== null && String(set.rir).trim() !== "") {
      if (!numeric(set.rir) || !Number.isInteger(Number(set.rir)) || Number(set.rir) < 0 || Number(set.rir) > 4) throw new Error(`Set ${k + 1}: choose reps left from 0 to 4+, or leave it unknown.`);
      result.rir = Number(set.rir);
    }
    return result;
  });
  return {
    ...(previous || {}), id, kind: "lift", session: "EXTRA", supplemental: true, status: "done",
    date: input.date, loggedAt: previous?.loggedAt || now, updated: now,
    title: "Extra work", entryUnit: unit, planned: [], plannedSets: 0, sets,
  };
}

const signature = (r) => JSON.stringify([r.date, (r.sets || []).map(s => [s.ex, Math.round(s.w * 1000) / 1000, s.r])]);
export function duplicateExtra(records, candidate) {
  const key = signature(candidate);
  return records.find(r => r.id !== candidate.id && isExtraRecord(r) && r.status === "done" && signature(r) === key) || null;
}

// Store handles updated stamps, local persistence and deferred cloud sync. A stale editor cannot
// resurrect a deletion or replace a newer phone/coach edit. Repeated submits reuse the same id.
export function saveExtraRecord(db, input, { id = S.newId("extra"), today, expectedUpdated, settings = db.settings || {} } = {}) {
  if (db.deleted?.[id]) throw new Error("This entry was deleted. Reopen extra work to record it again.");
  const previous = db.records.find(r => r.id === id) || null;
  if (previous && (!isExtraRecord(previous) || (expectedUpdated !== undefined && previous.updated !== expectedUpdated))) throw new Error("This entry changed. Reopen it before saving your correction.");
  if (!previous && expectedUpdated !== undefined) throw new Error("This entry is no longer available. Reopen extra work.");
  const record = buildExtraRecord(input, { id, today, previous, settings });
  const duplicate = duplicateExtra(db.records, record);
  if (duplicate) return { record: duplicate, duplicate: true };
  S.upsert(db, record);
  return { record, duplicate: false };
}

export function extrasFor(records, date) {
  return records.filter(r => isExtraRecord(r) && r.status === "done" && r.date === date)
    .sort((a, b) => String(a.loggedAt || a.updated || "").localeCompare(String(b.loggedAt || b.updated || "")));
}

export function extraSummary(record) {
  const first = record.sets?.[0];
  const ex = EXERCISES[first?.ex];
  if (!ex) return "Extra work";
  const u = first.u || "kg";
  const unit = ex.unit === "sec" ? " s" : ex.unit === "m" ? " m" : " reps";
  const weights = L.hasWeight(first.ex);
  const sets = record.sets.map(s => `${weights ? `${L.num(s.w, u)} ${u} × ` : ""}${s.r}${unit}`).join(" · ");
  return `${ex.short || ex.name}: ${sets}${ex.load === "db" ? " · each dumbbell" : ex.perSide ? " · each side" : ""}`;
}

// Optional compact summary for Today and a calendar day; edit controls open the same secondary UI.
export function renderExtras(date) {
  const records = extrasFor(C.db.records, date);
  if (!records.length) return "";
  return `<section class="card journey"><div class="eyebrow">Extra work recorded</div><div class="j-history">${records.map(r => `<button type="button" class="j-button" data-act="extra-work" data-date="${esc(date)}" data-id="${esc(r.id)}"><span><b>${esc(extraSummary(r))}</b><small>Edit completed sets</small></span><span aria-hidden="true">›</span></button>`).join("")}</div></section>`;
}

function weightLabel(id, unit) {
  const ex = EXERCISES[id];
  if (unit === "plate") return "Plates on the stack";
  if (ex?.load === "db") return `${unit} per dumbbell`;
  if (ex?.load === "assist") return `${unit} assistance`;
  if (ex?.load === "barbell") return `${unit} total, including bar`;
  return `${unit}${ex?.perSide ? " each side" : ""}`;
}

export function openExtras(date = C.today(), recordId = null) {
  if (!validDate(date) || date > C.today()) date = C.today();
  const original = recordId ? C.db.records.find(r => r.id === recordId && isExtraRecord(r)) : null;
  if (recordId && !original) return toast("That extra-work entry is no longer available.");
  if (original) date = original.date;
  const id = original?.id || S.newId("extra");
  const chosen = original?.sets?.[0]?.ex || "";
  const settings = C.settings();
  const initialUnit = original?.sets?.[0]?.u || (chosen ? L.unitOf(chosen, settings) : settings.unit) || "kg";
  let unit = original?.entryUnit === "plate" && L.plateOf(chosen, settings) ? "plate" : original?.entryUnit === "lb" ? "lb" : original ? initialUnit : chosen && L.plateOf(chosen, settings) ? "plate" : initialUnit;
  let exercise = chosen;
  let draft = original ? original.sets.map(s => ({ w: unit === "plate" ? s.w / L.plateOf(chosen, settings) : Math.round(L.toU(s.w, unit) * 1000) / 1000, r: s.r, rir: s.rir ?? "" })) : [{ w: "", r: "", rir: "" }];
  const recorded = extrasFor(C.db.records, date);
  openSheet(`<form id="extra-work-form" class="journey j-form"><p class="j-eyebrow">WORK YOU ALREADY DID</p><h2>${original ? "Edit extra work" : "Record extra work"}</h2><p class="j-help">Add completed sets outside the guided plan. They count toward recovery and muscle work; today's recommendation still applies. Leave effort unknown if you don't remember.</p><label class="j-field">Workout date<input id="extra-date" type="date" value="${esc(date)}" max="${C.today()}" required></label><label class="j-field">Exercise<select id="extra-exercise" required><option value="">Choose exercise…</option>${EXTRA_EXERCISES.map(([key, ex]) => `<option value="${key}" ${key === chosen ? "selected" : ""}>${esc(ex.name)}</option>`).join("")}</select></label><div id="extra-work-fields"></div><p class="j-help" id="extra-error" role="alert"></p><div class="j-form-actions"><button class="j-button j-button-primary j-button-wide" type="submit">${original ? "Save corrections" : "Save completed work"}</button>${original ? '<button class="j-button j-button-wide" type="button" id="extra-delete">Delete this extra work</button>' : ""}</div>${!original && recorded.length ? `<details><summary>Already recorded on this date</summary><div class="j-history">${recorded.map(r => `<button type="button" class="j-button" data-extra-edit="${esc(r.id)}"><span><b>${esc(extraSummary(r))}</b><small>Open to edit or delete</small></span></button>`).join("")}</div></details>` : ""}</form>`);
  const capture = () => {
    draft = $$("[data-extra-set]", $("#extra-work-fields")).map(row => ({ w: $('[name="w"]', row)?.value || "", r: $('[name="r"]', row).value, rir: $('[name="rir"]', row).value }));
  };
  const draw = () => {
    const ex = EXERCISES[exercise];
    if (!ex) { $("#extra-work-fields").innerHTML = ""; return; }
    const weighted = L.hasWeight(exercise);
    const repLabel = ex.unit === "sec" ? "Seconds" : ex.unit === "m" ? "Metres" : `Reps${ex.perSide ? " each side" : ""}`;
    const unitOptions = ["kg", "lb", ...(L.plateOf(exercise, settings) ? ["plate"] : [])];
    $("#extra-work-fields").innerHTML = `${weighted ? `<label class="j-field">Weight unit<select id="extra-unit">${unitOptions.map(u => `<option value="${u}" ${unit === u ? "selected" : ""}>${u === "plate" ? "Configured plate count" : u === "lb" ? "Pounds (lb)" : "Kilograms (kg)"}</option>`).join("")}</select></label>` : ""}${ex.perSide ? '<p class="j-help">Enter the reps completed on each side; one saved set represents both sides.</p>' : ""}<div class="extra-sets">${draft.map((s, i) => `<fieldset class="extra-set" data-extra-set="${i}"><legend>Set ${i + 1}</legend><div class="extra-set-values">${weighted ? `<label class="j-field">${esc(weightLabel(exercise, unit))}<input name="w" type="number" inputmode="decimal" min="0" max="2000" step="${unit === "plate" ? "1" : "any"}" value="${esc(s.w)}" required></label>` : ""}<label class="j-field">${repLabel}<input name="r" type="number" inputmode="${ex.unit === "m" ? "decimal" : "numeric"}" min="${ex.unit === "m" ? "0.1" : "1"}" max="${ex.unit === "sec" ? "3600" : "1000"}" step="${ex.unit === "m" ? "any" : "1"}" value="${esc(s.r)}" required></label></div><label class="j-field">Clean reps left (optional)<select name="rir"><option value="">Unknown / don't remember</option>${[0, 1, 2, 3, 4].map(n => `<option value="${n}" ${String(s.rir) === String(n) ? "selected" : ""}>${n === 4 ? "4+" : n}</option>`).join("")}</select></label>${draft.length > 1 ? `<button type="button" class="j-button" data-extra-remove="${i}">Remove set ${i + 1}</button>` : ""}</fieldset>`).join("")}</div><button type="button" class="j-button j-button-wide" id="extra-add" ${draft.length >= 30 ? "disabled" : ""}>Add another completed set</button>`;
    $("#extra-add").onclick = () => { capture(); draft.push({ w: "", r: "", rir: "" }); draw(); };
    $$("[data-extra-remove]").forEach(button => button.onclick = () => { capture(); draft.splice(Number(button.dataset.extraRemove), 1); draw(); });
    if (weighted) $("#extra-unit").onchange = (event) => {
      capture();
      const next = event.target.value;
      draft = draft.map(s => {
        if (!numeric(s.w)) return { ...s, w: "" };
        const kg = unit === "plate" ? Number(s.w) * L.plateOf(exercise, settings) : L.fromU(s.w, unit);
        const value = next === "plate" ? kg / L.plateOf(exercise, settings) : L.toU(kg, next);
        return { ...s, w: Math.round(value * 1000) / 1000 };
      });
      unit = next; draw();
    };
  };
  draw();
  $("#extra-exercise").onchange = (event) => {
    exercise = event.target.value;
    unit = exercise && L.plateOf(exercise, settings) ? "plate" : exercise ? L.unitOf(exercise, settings) : "kg";
    draft = [{ w: "", r: "", rir: "" }]; draw();
  };
  $$("[data-extra-edit]").forEach(button => button.onclick = () => openExtras(date, button.dataset.extraEdit));
  let saving = false;
  $("#extra-work-form").onsubmit = (event) => {
    event.preventDefault();
    if (saving) return;
    capture();
    try {
      saving = true;
      const result = saveExtraRecord(C.db, { date: $("#extra-date").value, exercise, unit, sets: draft }, { id, today: C.today(), expectedUpdated: original?.updated, settings });
      closeSheet(); C.render(); toast(result.duplicate ? "Those sets are already recorded. Open the entry to edit them." : original ? "Extra work corrected. Recovery totals updated." : "Extra work saved. Recovery totals updated.");
    } catch (error) {
      saving = false;
      $("#extra-error").textContent = error.message;
      $("#extra-error").scrollIntoView({ block: "nearest" });
    }
  };
  if (original) $("#extra-delete").onclick = async () => {
    const yes = await confirmSheet("Delete this extra work?", "Only this extra-work entry is removed. Your guided workout stays saved.", "Delete extra work", "Keep it", true);
    if (!yes) return openExtras(date, id);
    const fresh = C.db.records.find(r => r.id === id);
    if (fresh && fresh.updated !== original.updated) { toast("This entry changed. Review it before deleting."); return openExtras(date, id); }
    if (fresh) S.removeRecord(C.db, id);
    C.render(); toast("Extra work removed. Recovery totals updated.");
  };
}

export function handleClick(button) {
  if (button?.dataset?.act !== "extra-work") return false;
  openExtras(button.dataset.date || C.today(), button.dataset.id || null);
  return true;
}
