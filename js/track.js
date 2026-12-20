// Food and body tracking (1.6.0; add-ons and droppable parts in 1.8.0). Pure functions: no DOM, no storage.
//
// Food: each thing eaten is a record of kind "food"; a set of body measurements is a record of
// kind "body". Both have status "logged", never "done", so no training rule, streak or XP counts
// them, and they merge and delete like every other record.
//
// The menu (dishes, calories, protein, the day's targets) is not in the app's public files. It is
// read from the synced log (settings.menu), where the coach's side puts it. Without a menu the app
// still logs anything by name and size.
//
// A dish is one plate as printed, and says what that plate includes (inc: the fruit, the salad,
// the raita...). A part he did not eat is switched off on the logged entry (off) and no longer
// counted. Things eaten on top of a meal come from the add-on groups (fruit, dry fruit, sides).

export const SECTIONS = [
  ["breakfast", "Breakfast"],
  ["lunch", "Lunch"],
  ["dinner", "Dinner"],
  ["extra", "Snack"],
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
// The dishes of a meal. A snack has none: it is made of add-ons.
export const dishesOf = (menu, sec) => (menu && sec !== "extra" && Array.isArray(menu[sec]) ? menu[sec] : []);
// The add-on groups (fruit, dry fruit, sides). A menu from before 1.8.0 has one flat list.
export function groupsOf(menu) {
  if (!menu) return [];
  if (Array.isArray(menu.groups) && menu.groups.length) return menu.groups.filter((g) => g && Array.isArray(g.items) && g.items.length);
  return Array.isArray(menu.extra) && menu.extra.length ? [{ id: "more", label: "Quick adds", items: menu.extra }] : [];
}
// Every item of the menu by its key (for the picture of a logged entry, and the coach's tool).
export function itemsByKey(menu) {
  const out = new Map();
  if (!menu) return out;
  for (const [sec] of SECTIONS) for (const it of menu[sec] || []) out.set(it.key, { item: it, sec });
  for (const g of groupsOf(menu)) for (const it of g.items) if (!out.has(it.key)) out.set(it.key, { item: it, sec: "extra", group: g.id });
  return out;
}

const isFood = (r) => r && r.kind === "food" && r.status === "logged";
export function entries(records, iso) {
  return (records || []).filter((r) => isFood(r) && r.date === iso).sort((a, b) => String(a.t || "").localeCompare(String(b.t || "")));
}
const times = (r) => (Number(r.qty) > 0 ? Number(r.qty) : 1);
// The parts of a logged plate: its own copy, or the menu's for an entry logged before 1.8.0
// (only while that entry still has the menu's own numbers).
export function partsOf(rec, menu) {
  if (Array.isArray(rec.inc) && rec.inc.length) return rec.inc;
  const hit = rec.key && menu ? itemsByKey(menu).get(rec.key) : null;
  const inc = hit && Array.isArray(hit.item.inc) ? hit.item.inc : [];
  return inc.length && hit.item.kcal === rec.kcal ? inc : [];
}
// The parts of the plate he switched off.
export const offParts = (r) => (Array.isArray(r.inc) && Array.isArray(r.off) ? r.inc.filter((x) => r.off.includes(x.id)) : []);
const less = (r, f) => offParts(r).reduce((a, x) => a + (Number(x[f]) || 0), 0);
export const kcalOf = (r) => Math.round(Math.max(0, (Number(r.kcal) || 0) - less(r, "kcal")) * times(r));
export const proteinOf = (r) => Math.round(Math.max(0, (Number(r.p) || 0) - less(r, "p")) * times(r));
const low = (s) => String(s).slice(0, 1).toLowerCase() + String(s).slice(1);
// One line under a logged plate: what it counts besides the dish itself, and what was taken off.
export function plateText(rec, menu) {
  const parts = partsOf(rec, menu);
  if (parts.length < 2) return "";
  const off = new Set(Array.isArray(rec.off) ? rec.off : []);
  const on = parts.filter((x) => !x.main && !off.has(x.id)).map((x) => low(x.name));
  const out = parts.filter((x) => off.has(x.id)).map((x) => low(x.name));
  return [on.length ? `with ${on.join(", ")}` : "", out.length ? `without ${out.join(", ")}` : ""].filter(Boolean).join(" · ");
}
export function togglePart(rec, id, menu) {
  const parts = partsOf(rec, menu);
  if (!parts.some((x) => x.id === id)) return rec;
  if (!Array.isArray(rec.inc) || !rec.inc.length) rec.inc = parts.map((x) => ({ ...x }));
  const off = new Set(rec.off || []);
  if (off.has(id)) off.delete(id);
  else off.add(id);
  rec.off = [...off];
  return rec;
}
export function totals(list) {
  return { kcal: list.reduce((a, r) => a + kcalOf(r), 0), p: list.reduce((a, r) => a + proteinOf(r), 0), rough: list.some((r) => r.rough) };
}
// The day's target from the menu: a little more on a lifting day.
export function target(menu, lifting) {
  const t = menu && menu.targets;
  if (!t || !(t.rest > 0)) return null;
  return { kcal: lifting && t.lift > 0 ? t.lift : t.rest, p: t.p > 0 ? t.p : null };
}

// A small weekly correction around the coach's base plan, never an accumulating deficit.
// Sparse or incomplete logs cannot establish intake or a plateau. Medical restrictions disable cuts.
export function adaptiveTarget(menu, lifting, records, settings, today, recovery = {}) {
  const base = target(menu, lifting);
  if (!base) return null;
  const end = dnOf(today) - new Date(`${today}T12:00:00Z`).getUTCDay();
  const start = end - 28;
  const pts = [...new Map(weights(settings).filter(p => dnOf(p.d) >= start && dnOf(p.d) < end && (!settings.bodyPlan?.from || p.d >= settings.bodyPlan.from)).map(p => [p.d,p])).values()];
  const noChange = note => ({ ...base, adjustment: 0, note });
  if (pts.length < 4 || dnOf(pts.at(-1).d) - dnOf(pts[0].d) < 20 || end - dnOf(pts.at(-1).d) > 8)
    return noChange("Keep your current food target. Log weight consistently for at least three weeks; one change on the scale does not justify a calorie adjustment.");
  const food = records.filter(r => isFood(r) && dnOf(r.date) >= end - 14 && dnOf(r.date) < end);
  const fullDays = [...new Set(food.map(r => r.date))].filter(d => {
    const list = food.filter(r => r.date === d);
    return ["breakfast", "lunch", "dinner"].every(m => list.some(r => r.meal === m)) && !list.some(r => r.rough) && totals(list).kcal >= menu.targets.rest * 0.85 && totals(list).kcal <= Math.max(menu.targets.rest, menu.targets.lift || 0) * 1.15;
  }).length;
  if (fullDays < 10) return noChange("Keep the food target. Log complete days including snacks and drinks before the app adjusts calories; missing meals cannot establish a plateau.");
  const rate = pace(pts, null, isoOf(end));
  const kg = pts.at(-1).v;
  const goal = settings.bodyPlan?.weights?.at(-1)?.kg;
  if (!Number.isFinite(rate) || !(goal > 0 && goal < kg)) return noChange("Keep the current target. A new weight goal needs a nutrition review.");
  let adjustment = rate < -kg * 0.0075 ? 100 : rate > -kg * 0.001 && kg > goal + 1 ? -100 : 0;
  if (adjustment < 0 && (recovery.restricted || recovery.fatigue?.active || recovery.easyOnly || base.kcal < 1900))
    return noChange("Keep calories steady while recovery or medical guidance needs attention. Do not deepen the deficit to force the scale down.");
  return { ...base, kcal: base.kcal + adjustment, adjustment, note: adjustment ? `${adjustment > 0 ? "Added" : "Reduced"} 100 kcal from the base target for this week, using several weeks of weight and food logs. Protein stays unchanged. Repeated rapid loss, weakness or declining performance needs a nutrition review.` : "Your recent trend supports keeping the current food target. Protein stays steady to support training." };
}

export function fromMenu(item, section, iso, now, id) {
  const rec = { id, kind: "food", status: "logged", date: iso, t: now, meal: section, key: item.key, name: item.name, kcal: item.kcal, p: item.p, qty: 1 };
  if (Array.isArray(item.inc) && item.inc.length) rec.inc = item.inc.map((x) => ({ ...x }));
  return rec;
}
export function fromText(text, sizeId, iso, now, id, meal = "extra") {
  const z = SIZES.find((x) => x.id === sizeId) || SIZES[1];
  return { id, kind: "food", status: "logged", date: iso, t: now, meal, name: String(text).trim().slice(0, 120), kcal: z.kcal, p: z.p, qty: 1, size: z.id, rough: true };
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

// What the tape can measure, in inches; min and max catch a typing slip.
export const BODY_FIELDS = [
  { id: "waist", name: "Waist", how: "at the navel", min: 20, max: 70 },
  { id: "neck", name: "Neck", how: "under the Adam's apple", min: 10, max: 25 },
  { id: "shoulders", name: "Shoulders", how: "around the widest point", min: 30, max: 75 },
  { id: "chest", name: "Chest", how: "at the nipples, breathing out", min: 25, max: 70 },
  { id: "biceps", name: "Biceps", how: "right arm, flexed", min: 7, max: 26 },
  { id: "thigh", name: "Thigh", how: "right leg, widest point", min: 12, max: 42 },
  { id: "wrist", name: "Wrist", how: "barely changes, once is enough", min: 4, max: 11 },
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

// ---------- Body over time (1.8.0): what the charts on the Progress tab draw ----------
const dnOf = (iso) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 864e5);
const isoOf = (n) => new Date(n * 864e5).toISOString().slice(0, 10);

// Every list below is oldest first, as [{d, v}]. Weights are in kg; a day with 0 was deleted.
export function weights(S) {
  return ((S && S.bwLog) || [])
    .filter((x) => x && x.d && x.kg > 0)
    .map((x) => ({ d: x.d, v: Number(x.kg) }))
    .sort((a, b) => (a.d < b.d ? -1 : 1));
}
export function fieldSeries(records, field) {
  return bodyLog(records)
    .reverse()
    .filter((r) => Number(r[field]) > 0)
    .map((r) => ({ d: r.date, v: Number(r[field]) }));
}
// Body fat at each waist measurement. The neck hardly moves, so a day without it uses the last one known.
export function fatSeries(records, heightIn) {
  const list = bodyLog(records).reverse();
  const first = list.find((r) => Number(r.neck) > 0);
  let neck = first ? Number(first.neck) : 0;
  const out = [];
  for (const r of list) {
    if (Number(r.neck) > 0) neck = Number(r.neck);
    const v = Number(r.waist) > 0 ? bodyFat(heightIn, neck, r.waist) : null;
    if (v !== null) out.push({ d: r.date, v });
  }
  return out;
}
// The mean of the readings in the seven days up to each reading.
export function average7(pts) {
  return pts.map((p) => {
    const win = pts.filter((q) => dnOf(q.d) <= dnOf(p.d) && dnOf(q.d) > dnOf(p.d) - 7);
    return { d: p.d, v: win.reduce((a, q) => a + q.v, 0) / win.length };
  });
}
const countedFrom = (pts, from) => (from ? pts.filter((p) => p.d >= from) : pts);
// First counted reading to the last: null until there are two.
export function change(pts, from) {
  const c = countedFrom(pts, from);
  return c.length > 1 ? { first: c[0], last: c[c.length - 1], diff: c[c.length - 1].v - c[0].v } : null;
}
// Change a week over the last four weeks (a straight line through the readings): null until the
// counted readings cover two weeks.
export function pace(pts, from, today) {
  const c = countedFrom(pts, from).filter((p) => dnOf(p.d) >= dnOf(today) - 28);
  if (c.length < 2 || dnOf(c[c.length - 1].d) - dnOf(c[0].d) < 13) return null;
  const xs = c.map((p) => dnOf(p.d));
  const mx = xs.reduce((a, x) => a + x, 0) / c.length;
  const my = c.reduce((a, p) => a + p.v, 0) / c.length;
  const top = c.reduce((a, p, i) => a + (xs[i] - mx) * (p.v - my), 0);
  const bottom = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  return (top / bottom) * 7;
}
// The plan's weight path: from the first counted reading (or the plan's own start) through its milestones.
export function planPath(plan, w) {
  const marks = ((plan && plan.weights) || []).filter((x) => x && x.d && x.kg > 0).sort((a, b) => (a.d < b.d ? -1 : 1));
  if (marks.length < 2) return [];
  const own = countedFrom(w || [], plan.from)[0];
  const rest = own ? marks.slice(1).filter((x) => x.d > own.d) : marks.slice(1);
  return [own || { d: marks[0].d, v: marks[0].kg }, ...rest.map((x) => ({ d: x.d, v: x.kg }))];
}
// Fat and lean weight at each body-fat reading that has a weighing within four days.
export function composition(S, records, from) {
  const w = weights(S);
  const list = [];
  for (const f of fatSeries(records, S && S.heightIn)) {
    const near = w.map((x) => ({ x, gap: Math.abs(dnOf(x.d) - dnOf(f.d)) })).sort((a, b) => a.gap - b.gap)[0];
    if (!near || near.gap > 4) continue;
    const fat = (near.x.v * f.v) / 100;
    list.push({ d: f.d, kg: near.x.v, fat, lean: near.x.v - fat });
  }
  const c = countedFrom(list, from);
  const last = c[c.length - 1];
  return { list, change: c.length > 1 ? { d: c[0].d, fat: last.fat - c[0].fat, lean: last.lean - c[0].lean } : null };
}
// Calories and protein of each of the last n days, 0 when nothing was logged.
export function foodDays(records, today, n) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = isoOf(dnOf(today) - i);
    out.push({ d, ...totals(entries(records, d)) });
  }
  return out;
}
