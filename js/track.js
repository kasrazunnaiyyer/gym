// Food and body tracking (1.6.0). Pure functions: no DOM, no storage.
//
// Food: each thing eaten is a record of kind "food"; a set of body measurements is a record of
// kind "body". Both have status "logged", never "done", so no training rule, streak or XP counts
// them, and they merge and delete like every other record.
//
// The menu (dishes, calories, protein, the day's targets) is not in the app's public files. It is
// read from the synced log (settings.menu), where the coach's side puts it. Without a menu the app
// still logs anything by name and size.

export const SECTIONS = [
  ["breakfast", "Breakfast"],
  ["lunch", "Lunch"],
  ["dinner", "Dinner"],
  ["extra", "Other"],
];

// Something not on the menu: counted by size until someone puts real numbers on it.
export const SIZES = [
  { id: "snack", label: "A snack", short: "Snack", kcal: 250, p: 8 },
  { id: "meal", label: "A meal", short: "Meal", kcal: 700, p: 35 },
  { id: "big", label: "A big meal", short: "Big meal", kcal: 1100, p: 50 },
];
export const QTY = [0.5, 1, 1.5, 2];
export const qtyText = (q) => ({ 0.5: "½", 1: "1", 1.5: "1½", 2: "2" })[q] || String(q);

export function menuOf(S) {
  const m = S && S.menu;
  return m && typeof m === "object" && SECTIONS.some(([id]) => Array.isArray(m[id]) && m[id].length) ? m : null;
}
// The part of the menu to open on, by the clock.
export const sectionAt = (hour) => (hour < 11 ? "breakfast" : hour < 16 ? "lunch" : "dinner");

const isFood = (r) => r && r.kind === "food" && r.status === "logged";
export function entries(records, iso) {
  return (records || []).filter((r) => isFood(r) && r.date === iso).sort((a, b) => String(a.t || "").localeCompare(String(b.t || "")));
}
const times = (r) => (Number(r.qty) > 0 ? Number(r.qty) : 1);
export const kcalOf = (r) => Math.round((Number(r.kcal) || 0) * times(r));
export const proteinOf = (r) => Math.round((Number(r.p) || 0) * times(r));
export function totals(list) {
  return { kcal: list.reduce((a, r) => a + kcalOf(r), 0), p: list.reduce((a, r) => a + proteinOf(r), 0), rough: list.some((r) => r.rough) };
}
// The day's target from the menu: a little more on a lifting day.
export function target(menu, lifting) {
  const t = menu && menu.targets;
  if (!t || !(t.rest > 0)) return null;
  return { kcal: lifting && t.lift > 0 ? t.lift : t.rest, p: t.p > 0 ? t.p : null };
}

export function fromMenu(item, section, iso, now, id) {
  return { id, kind: "food", status: "logged", date: iso, t: now, meal: section, key: item.key, name: item.name, kcal: item.kcal, p: item.p, qty: 1 };
}
export function fromText(text, sizeId, iso, now, id) {
  const z = SIZES.find((x) => x.id === sizeId) || SIZES[1];
  return { id, kind: "food", status: "logged", date: iso, t: now, meal: "extra", name: String(text).trim().slice(0, 120), kcal: z.kcal, p: z.p, qty: 1, size: z.id, rough: true };
}
export function resize(rec, sizeId) {
  const z = SIZES.find((x) => x.id === sizeId);
  if (z) Object.assign(rec, { size: z.id, kcal: z.kcal, p: z.p });
  return rec;
}

// ---------- Body ----------
// Body fat from a tape (US Navy method, men): height, neck, and waist at the navel, in inches.
// Good to about 3 points either way; the change between two measurements is what to watch.
export function bodyFat(heightIn, neckIn, waistIn) {
  const h = Number(heightIn);
  const n = Number(neckIn);
  const w = Number(waistIn);
  if (!(h > 0) || !(n > 0) || !(w > n)) return null;
  const bf = 86.01 * Math.log10(w - n) - 70.041 * Math.log10(h) + 36.76;
  return bf > 2 && bf < 60 ? Math.round(bf * 10) / 10 : null;
}

export const BODY_FIELDS = [
  { id: "waist", label: "Waist, at the navel", need: true },
  { id: "neck", label: "Neck, under the Adam's apple", need: true },
  { id: "shoulders", label: "Shoulders, around the widest point" },
  { id: "biceps", label: "Biceps, flexed" },
];
const isBody = (r) => r && r.kind === "body" && r.status === "logged";
// Newest first.
export function bodyLog(records) {
  return (records || []).filter(isBody).sort((a, b) => (a.date === b.date ? String(b.t || "").localeCompare(String(a.t || "")) : a.date < b.date ? 1 : -1));
}
// The latest value of each field, whichever day it was taken.
export function lastBody(records) {
  const out = {};
  for (const r of bodyLog(records)) for (const f of BODY_FIELDS) if (out[f.id] === undefined && Number(r[f.id]) > 0) out[f.id] = Number(r[f.id]);
  return out;
}
export function makeBody(values, iso, now, id) {
  const rec = { id, kind: "body", status: "logged", date: iso, t: now };
  for (const f of BODY_FIELDS) if (Number(values[f.id]) > 0) rec[f.id] = Math.round(Number(values[f.id]) * 100) / 100;
  return rec;
}
