// The charts on the Progress tab (1.8.0). Plain SVG as text, no library.
//
// One measure per chart, drawn on real dates, so a missed week shows as a longer gap. Readings
// taken before the count starts are drawn dim and are not joined to the line. A dashed grey line is
// the plan or the goal. Touch or hover a chart to read any point; arrow keys do the same.

const W = 320;
const M = { l: 34, r: 14, t: 18, b: 22 };
const DAY = 864e5;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const dn = (iso) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY);
const isoOf = (n) => new Date(n * DAY).toISOString().slice(0, 10);
export const dayLabel = (iso) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]}`;
const f1 = (x) => Number(x).toFixed(1);

const REG = new Map();

// Clean tick values covering lo..hi, at most `max` steps.
export function ticks(lo, hi, max = 4) {
  if (!(hi > lo)) [lo, hi] = [lo - 1, hi + 1];
  const raw = (hi - lo) / max;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw - 1e-9);
  const a = Math.floor(lo / step + 1e-9) * step;
  const out = [];
  for (let v = a; ; v += step) {
    out.push(Math.round(v * 1000) / 1000);
    if (v >= hi - 1e-9) break;
  }
  return out;
}

// Date ticks: month starts on a long range, every week or two on a short one.
export function dateTicks(from, to) {
  const span = to - from;
  if (span > 75) {
    const all = [];
    const d = new Date(from * DAY);
    let y = d.getUTCFullYear();
    let m = d.getUTCMonth() + (d.getUTCDate() > 1 ? 1 : 0);
    for (;;) {
      const n = Math.round(Date.UTC(y, m, 1) / DAY);
      if (n > to) break;
      all.push({ n, label: MON[((m % 12) + 12) % 12] });
      m++;
    }
    const every = Math.ceil(all.length / 6);
    return all.filter((_, i) => i % every === 0);
  }
  const step = span > 40 ? 14 : 7;
  const out = [];
  for (let n = from; n <= to; n += step) out.push({ n, label: dayLabel(isoOf(n)) });
  return out;
}

// A dashed path given as dated points, cut to the range shown.
function clip(path, from, to) {
  const p = (path || []).map((x) => ({ n: dn(x.d), v: x.v })).sort((a, b) => a.n - b.n);
  const at = (n) => {
    for (let i = 1; i < p.length; i++) if (n >= p[i - 1].n && n <= p[i].n) return p[i - 1].v + ((p[i].v - p[i - 1].v) * (n - p[i - 1].n)) / (p[i].n - p[i - 1].n || 1);
    return null;
  };
  if (p.length < 2 || p[p.length - 1].n < from || p[0].n > to) return { pts: [], at };
  const a = Math.max(from, p[0].n);
  const b = Math.min(to, p[p.length - 1].n);
  return { pts: [{ n: a, v: at(a) }, ...p.filter((x) => x.n > a && x.n < b), { n: b, v: at(b) }], at };
}

const frame = (id, h, label, inner) =>
  `<div class="chart" data-chart="${id}" tabindex="0" role="img" aria-label="${label}"><svg viewBox="0 0 ${W} ${h}" aria-hidden="true">${inner}<line class="ch-x" y1="${M.t - 6}" y2="${h - M.b}" x1="0" x2="0" style="display:none"/></svg><div class="tip" hidden></div></div>`;

const grid = (ys, y, fmt) =>
  ys.map((v) => `<line class="ch-g" x1="${M.l}" x2="${W - M.r}" y1="${f1(y(v))}" y2="${f1(y(v))}"/><text class="ch-t" x="${M.l - 6}" y="${f1(y(v) + 3.5)}" text-anchor="end">${fmt(v)}</text>`).join("");

// pts: the readings, oldest first [{d, v}]. counted: the date the count starts (earlier ones are dim).
// trend: a smoothed line through the counted readings. plan: a dated dashed path. goal: one dashed level.
export function timeChart({ id, label, pts, trend, plan, goal, from, to, counted, fmt = (v) => String(Math.round(v * 100) / 100), tickFmt = fmt, unit = "", h = 176 }) {
  const a = dn(from);
  const b = Math.max(dn(to), a + 7);
  const c0 = counted ? dn(counted) : -Infinity;
  const inR = (x) => x.n >= a && x.n <= b;
  const P = pts.map((x) => ({ n: dn(x.d), v: x.v })).filter(inR);
  const T = (trend || pts).map((x) => ({ n: dn(x.d), v: x.v })).filter((x) => inR(x) && x.n >= c0);
  const path = clip(plan, a, b);
  const vs = [...P, ...T, ...path.pts].map((x) => x.v);
  if (goal != null) vs.push(goal);
  if (!vs.length) return "";
  const lo = Math.min(...vs);
  const hi = Math.max(...vs);
  const pad = (hi - lo) * 0.08 || 1;
  const ys = ticks(lo - pad, hi + pad);
  const y0 = ys[0];
  const y1 = ys[ys.length - 1];
  const x = (n) => M.l + ((n - a) / (b - a)) * (W - M.l - M.r);
  const y = (v) => h - M.b - ((v - y0) / (y1 - y0)) * (h - M.b - M.t);
  const line = (arr) => arr.map((q, i) => `${i ? "L" : "M"}${f1(x(q.n))} ${f1(y(q.v))}`).join("");
  const xt = dateTicks(a, b)
    .filter((q) => x(q.n) <= W - M.r - 8)
    .map((q) => `<text class="ch-t" x="${f1(x(q.n))}" y="${h - 6}" text-anchor="${x(q.n) < M.l + 12 ? "start" : "middle"}">${q.label}</text>`)
    .join("");
  const many = P.length > 14;
  const last = (T.length ? T : P)[(T.length ? T : P).length - 1];
  const dots = P.map((q) => {
    const dim = q.n < c0;
    if (many && !trend && !dim) return "";
    return `<circle class="${dim ? "ch-dim" : trend ? "ch-raw" : "ch-dot"}" cx="${f1(x(q.n))}" cy="${f1(y(q.v))}" r="${dim || trend ? 3 : 4}"/>`;
  }).join("");
  let end = "";
  if (last) {
    const ly = y(last.v) < M.t + 12 ? y(last.v) + 18 : y(last.v) - 10;
    const lx = x(last.n);
    end = `<circle class="${last.n < c0 ? "ch-dim" : "ch-dot"}" cx="${f1(lx)}" cy="${f1(y(last.v))}" r="4.5"/><text class="ch-v" x="${f1(lx)}" y="${f1(ly)}" text-anchor="${lx > W - M.r - 22 ? "end" : lx < M.l + 18 ? "start" : "middle"}">${fmt(last.v)}</text>`;
  }
  REG.set(id, {
    h,
    stops: P.map((q) => {
      const t = T.find((z) => z.n === q.n);
      const pv = path.at(q.n);
      return {
        x: x(q.n),
        head: `${fmt(q.v)}${unit}`,
        sub: [dayLabel(isoOf(q.n)), trend && t && Math.abs(t.v - q.v) >= 0.05 ? `average ${fmt(t.v)}` : "", pv !== null && q.n >= c0 ? `plan ${fmt(pv)}` : "", q.n < c0 ? "before the count" : ""].filter(Boolean).join(" · "),
      };
    }),
  });
  return frame(
    id,
    h,
    label,
    `${grid(ys, y, tickFmt)}${goal != null ? `<line class="ch-ref" x1="${M.l}" x2="${W - M.r}" y1="${f1(y(goal))}" y2="${f1(y(goal))}"/>` : ""}${path.pts.length ? `<path class="ch-ref" d="${line(path.pts)}"/>` : ""}${xt}${T.length > 1 ? `<path class="ch-l" d="${line(T)}"/>` : ""}${dots}${end}`,
  );
}

// One bar a day. A day with nothing logged stays empty; the last day (today, not over) is lighter.
// Each day has its own target, so the dashed line steps.
export function dayBars({ id, label, days, fmt = String, unit = "", h = 128, openLast = true }) {
  const tops = days.flatMap((d) => [d.v || 0, d.target || 0]);
  const ys = ticks(0, Math.max(...tops, 1), 3);
  const y1 = ys[ys.length - 1];
  const band = (W - M.l - M.r) / days.length;
  const bw = Math.min(16, band - 4);
  const y = (v) => h - M.b - (v / y1) * (h - M.b - M.t);
  const base = h - M.b;
  const bars = days
    .map((d, i) => {
      if (!(d.v > 0)) return "";
      const bx = M.l + i * band + (band - bw) / 2;
      const top = y(d.v);
      const r = Math.min(4, base - top);
      return `<path class="ch-b${openLast && i === days.length - 1 ? " open" : ""}" d="M${f1(bx)} ${f1(base)}V${f1(top + r)}q0 ${f1(-r)} ${f1(r)} ${f1(-r)}h${f1(bw - 2 * r)}q${f1(r)} 0 ${f1(r)} ${f1(r)}V${f1(base)}z"/>`;
    })
    .join("");
  const step = days.every((d) => d.target > 0) ? `<path class="ch-ref" d="${days.map((d, i) => `${i ? "L" : "M"}${f1(M.l + i * band)} ${f1(y(d.target))}L${f1(M.l + (i + 1) * band)} ${f1(y(d.target))}`).join("")}"/>` : "";
  const every = days.length > 10 ? 3 : 1;
  const xt = days
    .map((d, i) => ((days.length - 1 - i) % every ? "" : `<text class="ch-t" x="${f1(M.l + (i + 0.5) * band)}" y="${h - 6}" text-anchor="middle">${Number(d.d.slice(8, 10))}</text>`))
    .join("");
  REG.set(id, {
    h,
    stops: days.map((d, i) => ({
      x: M.l + (i + 0.5) * band,
      head: d.v > 0 ? `${d.rough ? "about " : ""}${fmt(d.v)}${unit}` : "Nothing logged",
      sub: [dayLabel(d.d), d.target > 0 ? `target ${fmt(d.target)}` : ""].filter(Boolean).join(" · "),
    })),
  });
  return frame(id, h, label, `${grid(ys, y, fmt)}${bars}${step}${xt}`);
}

// ---------- Reading a chart by touch, mouse or keys ----------
function show(el, i) {
  const c = REG.get(el.dataset.chart);
  if (!c || !c.stops.length) return;
  const k = Math.max(0, Math.min(c.stops.length - 1, i));
  const s = c.stops[k];
  el.dataset.at = String(k);
  const x = el.querySelector(".ch-x");
  x.setAttribute("x1", s.x);
  x.setAttribute("x2", s.x);
  x.style.display = "";
  const tip = el.querySelector(".tip");
  tip.textContent = "";
  const b = document.createElement("b");
  b.textContent = s.head;
  const span = document.createElement("span");
  span.textContent = s.sub;
  tip.append(b, span);
  tip.hidden = false;
  const w = el.clientWidth;
  const half = tip.offsetWidth / 2;
  tip.style.left = `${Math.max(half, Math.min(w - half, (s.x / W) * w))}px`;
}
function hide(el) {
  el.querySelector(".ch-x").style.display = "none";
  el.querySelector(".tip").hidden = true;
  delete el.dataset.at;
}
function nearest(el, clientX) {
  const c = REG.get(el.dataset.chart);
  if (!c) return 0;
  const box = el.getBoundingClientRect();
  const px = ((clientX - box.left) / box.width) * W;
  let best = 0;
  c.stops.forEach((s, i) => {
    if (Math.abs(s.x - px) < Math.abs(c.stops[best].x - px)) best = i;
  });
  return best;
}
export function bind(root) {
  let on = null;
  const at = (e) => {
    const el = e.target.closest ? e.target.closest(".chart") : null;
    if (on && on !== el) {
      if (on.isConnected) hide(on);
      on = null;
    }
    if (el) {
      on = el;
      show(el, nearest(el, e.clientX));
    }
  };
  root.addEventListener("pointerdown", at);
  root.addEventListener("pointermove", at);
  root.addEventListener("keydown", (e) => {
    const el = e.target.closest ? e.target.closest(".chart") : null;
    if (!el || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    on = el;
    const c = REG.get(el.dataset.chart);
    const cur = el.dataset.at === undefined ? (c ? c.stops.length : 0) : Number(el.dataset.at);
    show(el, cur + (e.key === "ArrowLeft" ? -1 : 1));
  });
}
