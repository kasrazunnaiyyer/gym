// Merging two copies of the gym log (phone, PC, an exported file). Used by the app and by the
// local server, so both sides agree. Records merge by id, the newer `updated` wins; deletions
// are kept as tombstones so a deleted record does not come back from an older copy.

export const SCHEMA = 1;

export function isLog(x) {
  return !!x && typeof x === "object" && x.app === "golden-gym" && Array.isArray(x.records);
}

const later = (a, b) => ((a || "") >= (b || "") ? a : b);

// Settings merge key by key, by each key's own stamp (`_t`). A key without one was set before
// stamps existed, so a stamped value is always the newer; with no stamp on either side, the
// copies' whole-settings stamps decide.
function mergeSettings(sa, sb) {
  const ta = sa._t || {};
  const tb = sb._t || {};
  const keys = new Set([...Object.keys(sa), ...Object.keys(sb)]);
  keys.delete("_t");
  keys.delete("updated");
  const out = {};
  const stamps = {};
  for (const k of keys) {
    let useB;
    if (!(k in sa)) useB = true;
    else if (!(k in sb)) useB = false;
    else if (ta[k] || tb[k]) useB = (tb[k] || "") > (ta[k] || "");
    else useB = (sb.updated || "") > (sa.updated || "");
    // The body-weight log is a list of days, not one value: both copies' days are kept. On a day
    // both have, the entry written last wins (each carries its time, t); entries from before 1.2.2
    // have none, and then the newer copy's entry wins.
    if (k === "bwLog" && Array.isArray(sa[k]) && Array.isArray(sb[k])) {
      const byDay = new Map();
      const pick = (old, x) => (old.t && x.t ? (x.t >= old.t ? x : old) : old.t ? old : x);
      for (const x of [...(useB ? sa[k] : sb[k]), ...(useB ? sb[k] : sa[k])]) if (x && x.d) byDay.set(x.d, byDay.has(x.d) ? pick(byDay.get(x.d), x) : x);
      out[k] = [...byDay.values()].sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : 0)).slice(-200);
      const st = later(ta[k], tb[k]);
      if (st) stamps[k] = st;
      continue;
    }
    out[k] = useB ? sb[k] : sa[k];
    const st = useB ? tb[k] : ta[k];
    if (st) stamps[k] = st;
  }
  const up = later(sa.updated, sb.updated);
  if (up) out.updated = up;
  if (Object.keys(stamps).length) out._t = stamps;
  return out;
}

export function merge(a, b) {
  if (!isLog(a)) return b;
  if (!isLog(b)) return a;
  const deleted = { ...(a.deleted || {}) };
  for (const [id, t] of Object.entries(b.deleted || {})) deleted[id] = later(deleted[id], t);
  const recs = new Map();
  for (const r of [...a.records, ...b.records]) {
    if (!r || !r.id) continue;
    const cur = recs.get(r.id);
    if (!cur || (r.updated || "") > (cur.updated || "")) recs.set(r.id, r);
  }
  for (const [id, t] of Object.entries(deleted)) {
    const r = recs.get(id);
    if (r && (r.updated || "") <= t) recs.delete(id);
  }
  const days = { ...(a.days || {}) };
  for (const [k, v] of Object.entries(b.days || {})) {
    if (!days[k] || (v && (v.updated || "") > (days[k].updated || ""))) days[k] = v;
  }
  const settings = mergeSettings(a.settings || {}, b.settings || {});
  const lastSent = later(a.seen && a.seen.lastSent, b.seen && b.seen.lastSent);
  const facts = [...new Set([...((a.seen && a.seen.facts) || []), ...((b.seen && b.seen.facts) || [])])];
  return {
    ...a,
    schema: Math.max(a.schema || SCHEMA, b.schema || SCHEMA),
    updated: later(a.updated, b.updated),
    settings,
    days,
    deleted,
    seen: { ...(a.seen || {}), facts, ...(lastSent ? { lastSent } : {}) },
    records: [...recs.values()].sort((x, y) => (x.date === y.date ? String(x.start || "").localeCompare(String(y.start || "")) : x.date < y.date ? -1 : 1)),
  };
}

// The same content, ignoring `updated` stamps on the whole log: used to skip needless writes.
export function sameContent(a, b) {
  if (!isLog(a) || !isLog(b)) return false;
  const strip = (x) => JSON.stringify({ r: x.records, d: x.days, s: x.settings, x: x.deleted });
  return strip(a) === strip(b);
}
