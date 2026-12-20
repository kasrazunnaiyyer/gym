// Small DOM helpers shared by the screens.

import { EXERCISES } from "./exercises.js";

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function imgSrc(id, fallback) {
  const e = EXERCISES[id];
  if (e && !e.noImage) return `img/ex/${id}.webp`;
  if (e && e.pic) return `img/ex/${e.pic}.webp`; // a close relative's picture
  if (fallback && EXERCISES[fallback] && !EXERCISES[fallback].noImage) return `img/ex/${fallback}.webp`;
  return null;
}
export function thumb(id, fallback, cls = "") {
  const src = imgSrc(id, fallback);
  return src ? `<img class="${cls}" src="${src}" alt="" loading="lazy" decoding="async">` : `<div class="thumb-ph ${cls}"></div>`;
}

export const kg = (w) => (w === null || w === undefined || w === "" ? "" : String(Math.round(Number(w) * 100) / 100));
export function mmss(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
export function restText(sec) {
  if (!sec) return "No rest";
  if (sec < 60) return `${sec} s`;
  return sec % 60 ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}` : `${sec / 60} min`;
}
export function repRange([lo, hi], unit = "reps") {
  const u = unit === "sec" ? " s" : unit === "m" ? " m" : "";
  return lo === hi ? `${lo}${u}` : `${lo}–${hi}${u}`;
}
export const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

// "today", "yesterday", a weekday in the last week, then "4 Jan".
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function shortDate(iso, todayISO) {
  if (!iso) return "today";
  const [y, m, d] = String(iso).split("-").map(Number);
  const at = Date.UTC(y, m - 1, d);
  if (todayISO) {
    const [ty, tm, td] = String(todayISO).split("-").map(Number);
    const days = Math.round((Date.UTC(ty, tm - 1, td) - at) / 864e5);
    if (days === 0) return "today";
    if (days === 1) return "yesterday";
    if (days > 1 && days < 7) return WD[new Date(at).getUTCDay()];
  }
  return `${d} ${MON[m - 1]}`;
}

// ---------- Toast ----------
let toastTimer = null;
export function toast(text, action, onAction, ms = 3200) {
  const el = $("#toast");
  el.innerHTML = `<span>${esc(text)}</span>${action ? `<button type="button">${esc(action)}</button>` : ""}`;
  if (action) el.querySelector("button").onclick = () => {
    el.classList.remove("on");
    onAction && onAction();
  };
  el.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("on"), ms);
}

// ---------- Android back gesture ----------
// One history entry is held while a sheet or a session is open, so the gesture lands in the app
// (popstate) instead of closing it.
let guarded = false;
export function guardBack() {
  if (guarded) return;
  try {
    history.pushState({ gym: 1 }, "");
    guarded = true;
  } catch {}
}
export function unguardBack() {
  guarded = false;
}

// ---------- Bottom sheet ----------
let onSheetClose = null;
let sheetReturnFocus = null;
let sheetBackground = [];
let sheetKeyTrapInstalled = false;
const SHEET_FOCUSABLE = 'a[href], button, input:not([type="hidden"]), select, textarea, [contenteditable="true"], [tabindex]';
function sheetFocusables(sheet) {
  return $$(SHEET_FOCUSABLE, sheet).filter((el) => el.tabIndex >= 0 && !el.matches(":disabled") && !el.closest("[inert]") && el.getClientRects().length && getComputedStyle(el).visibility !== "hidden");
}
function focusSheetStart(sheet) {
  // Start at the title so a long sheet is announced from its beginning and does not open the
  // phone's keyboard automatically. A deliberately autofocus-marked control can opt in.
  const heading = $("h1, h2, h3, [role=heading]", sheet);
  const controls = sheetFocusables(sheet);
  const target = controls.find((el) => el.hasAttribute("autofocus")) || heading || controls[0] || sheet;
  if (target === heading || target === sheet) target.setAttribute("tabindex", "-1");
  target.focus({ preventScroll: true });
}
function trapSheetFocus(e) {
  if (e.key !== "Tab") return;
  const sheet = $("#sheet");
  if (!sheet || !sheet.classList.contains("open")) return;
  const items = sheetFocusables(sheet);
  const first = items[0];
  const last = items[items.length - 1];
  const at = document.activeElement;
  if (!items.length) {
    e.preventDefault();
    focusSheetStart(sheet);
  } else if (e.shiftKey && (at === first || !items.includes(at))) {
    e.preventDefault();
    last.focus({ preventScroll: true });
  } else if (!e.shiftKey && (at === last || !items.includes(at))) {
    e.preventDefault();
    first.focus({ preventScroll: true });
  }
}
export function openSheet(html, onClose) {
  guardBack();
  const sheet = $("#sheet");
  if (!sheet.classList.contains("open")) {
    sheetReturnFocus = document.activeElement;
    sheetBackground = [$("#app"), $("#tabs")].filter(Boolean).map((el) => ({ el, inert: el.inert }));
    for (const { el } of sheetBackground) el.inert = true;
  }
  if (!sheetKeyTrapInstalled) {
    document.addEventListener("keydown", trapSheetFocus);
    sheetKeyTrapInstalled = true;
  }
  $("#sheetBody").innerHTML = html;
  sheet.classList.add("open");
  sheet.setAttribute("aria-hidden", "false");
  const heading = $("h1, h2, h3, [role=heading]", sheet);
  if (heading) {
    if (!heading.id) heading.id = "sheetHeading";
    sheet.setAttribute("aria-labelledby", heading.id);
    sheet.removeAttribute("aria-label");
  } else {
    sheet.removeAttribute("aria-labelledby");
    sheet.setAttribute("aria-label", "Gym options");
  }
  onSheetClose = onClose || null;
  const panel = sheet.querySelector(".sheet-panel");
  panel.scrollTop = 0;
  focusSheetStart(sheet);
}
export function closeSheet() {
  const sheet = $("#sheet");
  if (!sheet.classList.contains("open")) return;
  sheet.classList.remove("open");
  sheet.setAttribute("aria-hidden", "true");
  const cb = onSheetClose;
  onSheetClose = null;
  const returnTo = sheetReturnFocus;
  sheetReturnFocus = null;
  for (const { el, inert } of sheetBackground) el.inert = inert;
  sheetBackground = [];
  if (cb) cb();
  // A close callback can render a new screen or open another sheet. Never move focus into a
  // removed opener or away from a replacement dialog.
  if (sheet.classList.contains("open")) {
    if ((!sheetReturnFocus || !sheetReturnFocus.isConnected) && returnTo && returnTo.isConnected) sheetReturnFocus = returnTo;
  } else if (returnTo && returnTo.isConnected && !returnTo.closest("[inert]")) returnTo.focus({ preventScroll: true });
}
export const sheetOpen = () => $("#sheet").classList.contains("open");

// A two-choice sheet that resolves to true or false.
export function confirmSheet(title, body, yes = "Yes", no = "Cancel", danger = false) {
  return new Promise((resolve) => {
    let answered = false;
    openSheet(
      `<div class="guide"><h2>${esc(title)}</h2>${body ? `<p>${esc(body)}</p>` : ""}
       <div class="session-actions"><button class="btn" data-confirm="no">${esc(no)}</button><button class="btn ${danger ? "danger" : "gold"}" data-confirm="yes">${esc(yes)}</button></div></div>`,
      () => !answered && resolve(false),
    );
    $$("[data-confirm]", $("#sheetBody")).forEach((b) =>
      b.addEventListener("click", () => {
        answered = true;
        closeSheet();
        resolve(b.dataset.confirm === "yes");
      }),
    );
  });
}

export const SVG = {
  close: `<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>`,
  lock: `<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 7.6-1.7"/></svg>`,
  info: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg>`,
  swap: `<svg viewBox="0 0 24 24"><path d="M4 8h13l-3-3M20 16H7l3 3"/></svg>`,
  gear: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>`,
  check: `<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`,
  pause: `<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>`,
  play: `<svg viewBox="0 0 24 24"><path d="M7 5l12 7-12 7z"/></svg>`,
  skip: `<svg viewBox="0 0 24 24"><path d="M5 5l10 7-10 7zM19 5v14"/></svg>`,
  back: `<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>`,
  list: `<svg viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/></svg>`,
  next: `<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>`,
  cal: `<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>`,
};
