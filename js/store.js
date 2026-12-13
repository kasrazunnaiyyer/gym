// Storage: the phone keeps the whole log in localStorage. When the app is served by GOLDEN's
// local server (app/serve.cjs), it also syncs to health/gym-log.json, which the coach reads.
// Anywhere else, "Send to coach" exports the log as a file. A future shared database plugs in
// as another remote with the same pull/push shape.

import { PROGRAM_VERSION } from "./program.js";
import { merge, isLog, sameContent, SCHEMA } from "./merge.js";
import * as CLOUD from "./cloud.js";

export const KEY = "golden-gym";
export const nowISO = () => new Date().toISOString();

export function newId(prefix = "r") {
  let rnd = "";
  try {
    rnd = [...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    rnd = Math.random().toString(16).slice(2, 10);
  }
  return `${prefix}_${Date.now().toString(36)}_${rnd}`;
}

function blank() {
  const t = nowISO();
  return { app: "golden-gym", schema: SCHEMA, program: PROGRAM_VERSION, device: newId("d"), created: t, updated: t, settings: {}, days: {}, records: [], deleted: {}, seen: { facts: [] } };
}

export function parseLog(raw) {
  try {
    const db = JSON.parse(raw);
    return isLog(db) ? db : null;
  } catch {
    return null;
  }
}
export function readStored() {
  try {
    return parseLog(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

export function load() {
  let raw = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {}
  if (raw) {
    const db = parseLog(raw);
    if (db) return { ...blank(), ...db };
    // Unreadable (a hand edit, a log from a newer version): put the text aside before anything
    // can overwrite it, so the coach can recover it.
    try {
      localStorage.setItem(`${KEY}-unreadable-${Date.now()}`, raw);
    } catch {}
    sync.unreadable = true;
  }
  return blank();
}

let pushTimer = null;
export function save(db, { push = true } = {}) {
  db.updated = nowISO();
  db.program = PROGRAM_VERSION;
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
    if (sync.storageFull) {
      sync.storageFull = false;
      sync.status = sync.remote ? "ok" : "local";
      sync.error = null;
    }
  } catch (e) {
    // The log is still open in the app, but this change would be gone after the next launch.
    if (!sync.storageFull) {
      sync.storageFull = true;
      sync.status = "error";
      sync.error = "This phone could not save the log (storage full). Send it to the coach now.";
      setTimeout(() => document.dispatchEvent(new CustomEvent("gym-storage-full")), 0);
    }
  }
  if (push && (sync.remote || CLOUD.signedIn())) {
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => pushNow(db), 1200);
  }
}

export function upsert(db, rec) {
  // Discarded: a save that was still pending must not bring it back.
  if (db.deleted && db.deleted[rec.id]) return rec;
  rec.updated = nowISO();
  const i = db.records.findIndex((r) => r.id === rec.id);
  if (i >= 0) db.records[i] = rec;
  else db.records.push(rec);
  save(db);
  return rec;
}

export function removeRecord(db, id) {
  db.records = db.records.filter((r) => r.id !== id);
  db.deleted[id] = nowISO();
  save(db);
}

export function setDay(db, iso, patch) {
  db.days[iso] = { ...(db.days[iso] || {}), ...patch, updated: nowISO() };
  save(db);
}

// Each setting keeps its own time stamp, so a change on the phone and another on the PC both survive a merge.
export function setSettings(db, patch) {
  const t = nowISO();
  const stamps = { ...((db.settings && db.settings._t) || {}) };
  for (const k of Object.keys(patch)) stamps[k] = t;
  db.settings = { ...db.settings, ...patch, updated: t, _t: stamps };
  save(db);
}

// ---------- Remotes: GOLDEN's local server, and the cloud once signed in ----------
export const sync = { remote: false, cloud: false, status: "local", last: null, error: null };
const API = "api/gym";

async function fetchJSON(url, opts = {}, ms = 3000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { ...opts, signal: ctl.signal, cache: "no-store" });
    return res;
  } finally {
    clearTimeout(t);
  }
}

// Pull the coach's copy and merge it in. Returns the merged log (or the local one). Takes a getter:
// the merge uses the log as it is when the answer arrives, so an import or a set logged during the
// wait is kept.
export async function pull(getDb) {
  const db = await pullLocal(getDb);
  if (!CLOUD.signedIn()) return db;
  return cloudSync(() => (getDb() === db ? db : merge(getDb(), db)), { keepLocal: true });
}

// The cloud copy: read it, merge it with this phone's log, write the result back only if nobody
// wrote in between (else read again). The phone's log keeps whatever came from the cloud.
let cloudSeen = null;
async function cloudSync(getDb, { keepLocal = false, tries = 3 } = {}) {
  try {
    const row = await CLOUD.getDoc();
    cloudSeen = row ? row.updated_at : null;
    const db = getDb();
    const remote = row && isLog(row.doc) ? row.doc : null;
    const merged = remote ? merge(db, remote) : db;
    if (keepLocal && remote && !sameContent(merged, db)) save(merged, { push: false });
    if (!remote || !sameContent(merged, remote)) {
      const at = await CLOUD.putDoc(merged, cloudSeen, merged.device);
      if (at === null) {
        if (tries > 1) return cloudSync(getDb, { keepLocal, tries: tries - 1 });
        throw new Error("busy");
      }
      cloudSeen = at;
    }
    sync.cloud = true;
    if (!sync.storageFull) sync.status = "ok";
    sync.last = nowISO();
    sync.error = null;
    document.dispatchEvent(new CustomEvent("gym-sync"));
    return keepLocal ? merged : getDb();
  } catch (e) {
    sync.cloud = false;
    if (!sync.storageFull) {
      sync.status = CLOUD.signedIn() ? "offline" : "local";
      sync.error = null;
    }
    document.dispatchEvent(new CustomEvent("gym-sync"));
    return getDb();
  }
}

async function pullLocal(getDb) {
  // The coach's copy is served only by the PC's local server; a hosted copy of the app keeps the log on the phone.
  if (!["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) return getDb();
  try {
    const res = await fetchJSON(API);
    if (!res.ok || !String(res.headers.get("content-type") || "").includes("json")) throw new Error("no api");
    const remote = await res.json();
    sync.remote = true;
    if (!sync.storageFull) sync.status = "ok";
    sync.last = nowISO();
    const db = getDb();
    if (!isLog(remote)) {
      save(db);
      return db;
    }
    const merged = merge(db, remote);
    const changedLocal = !sameContent(merged, db);
    const changedRemote = !sameContent(merged, remote);
    if (changedLocal) save(merged, { push: changedRemote });
    else if (changedRemote) pushNow(merged);
    return merged;
  } catch {
    sync.remote = false;
    if (!sync.storageFull) sync.status = "local";
    return getDb();
  }
}

export async function pushNow(db) {
  if (CLOUD.signedIn()) await cloudSync(() => db);
  if (!sync.remote) return;
  try {
    const res = await fetchJSON(API, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(db) }, 8000);
    if (!res.ok) throw new Error(String(res.status));
    sync.status = "ok";
    sync.last = nowISO();
    sync.error = null;
  } catch (e) {
    sync.status = "error";
    sync.error = "Could not reach the coach's copy";
  }
  document.dispatchEvent(new CustomEvent("gym-sync"));
}

// ---------- Files: send to coach, import ----------
export function exportBlob(db) {
  return new Blob([JSON.stringify(db, null, 1)], { type: "application/json" });
}

export async function sendToCoach(db, dateISO) {
  const name = `gym-log-${dateISO}.json`;
  const blob = exportBlob(db);
  const file = typeof File === "function" ? new File([blob], name, { type: "application/json" }) : null;
  if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: "Gym log", text: "Gym log for the coach" });
      return "shared";
    } catch (e) {
      if (e && e.name === "AbortError") return "cancelled";
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return "downloaded";
}

export async function importFile(getDb, file) {
  const other = parseLog(await file.text());
  if (!other) throw new Error("This file is not a gym log.");
  const merged = merge(getDb(), other);
  save(merged);
  return merged;
}

export function eraseAll() {
  localStorage.removeItem(KEY);
}
