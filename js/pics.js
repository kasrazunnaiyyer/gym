// Pictures of the dishes in the food log. They are not among the app's public files: they come
// from the signed-in account's private store, once per change, and are kept on the phone (Cache
// API), so the menu shows at once and without signal.
const CACHE = "food-pics";
const STAMP = "golden-gym-pics";
const urls = new Map();

export const urlOf = (key) => (key && urls.get(key)) || null;
export const count = () => urls.size;

function setBlob(key, blob) {
  const old = urls.get(key);
  urls.set(key, URL.createObjectURL(blob));
  if (old) URL.revokeObjectURL(old);
}
const store = async () => {
  try {
    return "caches" in globalThis ? await caches.open(CACHE) : null;
  } catch {
    return null;
  }
};

// The pictures already on the phone. Returns how many.
export async function load() {
  const c = await store();
  if (!c) return 0;
  try {
    for (const req of await c.keys()) {
      const res = await c.match(req);
      if (res) setBlob(new URL(req.url).pathname.split("/").pop(), await res.blob());
    }
  } catch {}
  return urls.size;
}

// Fetches the pictures when the stamp in the log is not the one last fetched. True when they changed.
export async function refresh(stamp, fetchRows) {
  if (!stamp) return false;
  let seen = null;
  try {
    seen = localStorage.getItem(STAMP);
  } catch {}
  if (seen === stamp && urls.size) return false;
  const rows = await fetchRows();
  if (!rows.length) return false;
  const c = await store();
  for (const r of rows) {
    const bin = atob(r.data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: r.mime });
    setBlob(r.key, blob);
    if (c) {
      try {
        await c.put(`pics/${r.key}`, new Response(blob, { headers: { "Content-Type": r.mime } }));
      } catch {}
    }
  }
  try {
    localStorage.setItem(STAMP, stamp);
  } catch {}
  return true;
}
