// Cloud sync: a personal Supabase project (not a company one). The whole log
// is one JSON document per app (app_docs, app = "gym"), readable and writable only by the signed-in
// account (row-level security); every save also leaves a snapshot in app_doc_history at most every
// 15 minutes. Plain fetch calls, no library. The key below is the project's publishable key: it is
// meant to be public and only works together with a signed-in user.

const URL_BASE = "https://cbedyqzjjdceoqzexkzj.supabase.co";
const KEY = "sb_publishable_kHW0D9OCFZeQrrmiaNXCUg_F0l2ET7l";
const APP = "gym";
const AUTH_KEY = "golden-gym-auth";

let session = null;
try {
  session = JSON.parse(localStorage.getItem(AUTH_KEY) || "null");
} catch {}

const keep = (s) => {
  session = s;
  try {
    if (s) localStorage.setItem(AUTH_KEY, JSON.stringify(s));
    else localStorage.removeItem(AUTH_KEY);
  } catch {}
};

export const signedIn = () => !!(session && session.refresh_token);
export const email = () => (session && session.user && session.user.email) || "";

async function call(path, { method = "GET", body, token, headers = {}, ms = 10000 } = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(URL_BASE + path, {
      method,
      signal: ctl.signal,
      cache: "no-store",
      headers: { apikey: KEY, "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(t);
  }
}

const errText = (r) => {
  const d = r.data || {};
  const m = d.msg || d.error_description || d.message || d.error || `Error ${r.status}`;
  if (/invalid login/i.test(m)) return "Wrong email or password.";
  if (/not confirmed/i.test(m)) return "Confirm your email first: tap the link in the email from Supabase, then sign in.";
  if (/signups not allowed/i.test(m)) return "New accounts are closed. Sign in with the existing one.";
  return String(m);
};

function fromAuth(d) {
  return { access_token: d.access_token, refresh_token: d.refresh_token, expires_at: Date.now() + (d.expires_in || 3600) * 1000, user: { id: d.user && d.user.id, email: d.user && d.user.email } };
}

export async function signIn(mail, password) {
  const r = await call("/auth/v1/token?grant_type=password", { method: "POST", body: { email: mail, password } });
  if (!r.ok) throw new Error(errText(r));
  keep(fromAuth(r.data));
}

// First time only. Supabase sends a confirmation email; after tapping its link, sign in.
export async function signUp(mail, password) {
  const r = await call(`/auth/v1/signup?redirect_to=${encodeURIComponent(location.origin + location.pathname)}`, { method: "POST", body: { email: mail, password } });
  if (!r.ok) throw new Error(errText(r));
  if (r.data && r.data.access_token) keep(fromAuth(r.data));
  return !!(r.data && r.data.access_token);
}

export async function signOut() {
  const s = session;
  keep(null);
  if (s && s.access_token) await call("/auth/v1/logout", { method: "POST", token: s.access_token }).catch(() => {});
}

async function token() {
  if (!signedIn()) throw new Error("Not signed in");
  if (session.access_token && session.expires_at - Date.now() > 60000) return session.access_token;
  const r = await call("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: session.refresh_token } });
  if (!r.ok) {
    // A refresh token that is no longer valid: signed out, the log stays on the phone.
    if (r.status === 400 || r.status === 401) keep(null);
    throw new Error(errText(r));
  }
  keep(fromAuth(r.data));
  return session.access_token;
}

// The cloud copy: { doc, updated_at } or null when there is none yet.
export async function getDoc() {
  const r = await call(`/rest/v1/app_docs?app=eq.${APP}&select=doc,updated_at`, { token: await token() });
  if (!r.ok) throw new Error(errText(r));
  return Array.isArray(r.data) && r.data.length ? r.data[0] : null;
}

// The pictures an app shows (the dishes of the menu): [{ key, mime, data }], data in base64.
// Readable only by the signed-in owner; fetched once per change and kept on the phone.
export async function getMedia() {
  const r = await call(`/rest/v1/app_media?app=eq.${APP}&select=key,mime,data`, { token: await token(), ms: 30000 });
  if (!r.ok) throw new Error(errText(r));
  return Array.isArray(r.data) ? r.data : [];
}

// One private file of the 3D body (its details, or one model), or null when there is none.
export async function getBody(key) {
  const r = await call(`/rest/v1/app_media?app=eq.${APP}-body&key=eq.${encodeURIComponent(key)}&select=mime,data`, { token: await token(), ms: 90000 });
  if (!r.ok) throw new Error(errText(r));
  if (!Array.isArray(r.data) || !r.data.length) return null;
  const bin = atob(r.data[0].data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: r.data[0].mime });
}

// Writes the document only if nobody wrote since `seen` (the updated_at read before the merge).
// Returns the new updated_at, or null when another device wrote in between.
export async function putDoc(doc, seen, device) {
  const tk = await token();
  const prefer = { Prefer: "return=representation" };
  if (!seen) {
    const r = await call("/rest/v1/app_docs?select=updated_at", { method: "POST", token: tk, headers: prefer, body: { app: APP, doc, device } });
    if (r.status === 409) return null;
    if (!r.ok) throw new Error(errText(r));
    return r.data[0].updated_at;
  }
  const r = await call(`/rest/v1/app_docs?app=eq.${APP}&updated_at=eq.${encodeURIComponent(seen)}&select=updated_at`, { method: "PATCH", token: tk, headers: prefer, body: { doc, device } });
  if (!r.ok) throw new Error(errText(r));
  return Array.isArray(r.data) && r.data.length ? r.data[0].updated_at : null;
}
