// Spoken coaching is a bundled, offline audio pack. Missing phrases use the device voice.
// No API key, synthesis service or external URL is used by this player.
const MANIFEST = "audio/coach/manifest.json";
const LOCAL_CLIP = /^audio\/coach\/[A-Za-z0-9_-]+\.wav$/;
const normalize = text => typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
const level = prefs => typeof prefs.voiceVolume === "number" && Number.isFinite(prefs.voiceVolume)
  ? Math.max(0, Math.min(100, prefs.voiceVolume)) / 100 : .85;

export function createCoachVoice(getPrefs, environment = {}) {
  const fetchFile = environment.fetch || ((...args) => globalThis.fetch(...args));
  const makeContext = environment.createContext || (() => {
    const C = globalThis.AudioContext || globalThis.webkitAudioContext;
    return C ? new C() : null;
  });
  const speech = environment.speechSynthesis ?? globalThis.speechSynthesis;
  const makeUtterance = environment.createUtterance || (text => new globalThis.SpeechSynthesisUtterance(text));
  const now = environment.now || (() => Date.now());
  const activation = environment.activation || (() => globalThis.navigator?.userActivation);
  const clips = new Map(), buffers = new Map();
  let loading, voice = "browser", ctx, resuming, playing, utterance;
  let request = 0, speechUnlocked = false, gestureUntil = -Infinity;
  const enabled = () => getPrefs().voice !== false && level(getPrefs()) > 0;
  const status = () => ({ ready: clips.size > 0, count: clips.size, voice });
  const get = file => fetchFile(file, { method: "GET", mode: "same-origin", credentials: "same-origin", redirect: "error" });

  function init() {
    if (!loading) loading = (async () => {
      try {
        const response = await get(MANIFEST);
        if (!response.ok) return status();
        const manifest = await response.json();
        if (manifest?.clips && typeof manifest.clips === "object" && !Array.isArray(manifest.clips)) {
          for (const [source, clip] of Object.entries(manifest.clips)) {
            const text = normalize(source);
            if (text && text.length <= 1000 && typeof clip?.file === "string" && clip.file.trim() === clip.file && LOCAL_CLIP.test(clip.file)) clips.set(text, clip.file);
          }
        }
        if (clips.size && typeof manifest.voice === "string") voice = manifest.voice;
      } catch { /* A missing pack is a supported browser-voice fallback, not an app error. */ }
      return status();
    })();
    return loading;
  }

  function clearAudio() {
    if (!playing) return;
    const old = playing;
    playing = null;
    try { old.source.stop(); } catch {}
    try { old.source.disconnect(); old.gain.disconnect(); } catch {}
  }
  function stop() {
    request++;
    clearAudio();
    utterance = null;
    try { speech?.cancel(); } catch {}
  }
  function context() {
    if (ctx?.state === "closed") { ctx = null; resuming = null; clearAudio(); }
    if (!ctx) {
      try {
        ctx = makeContext();
        if (ctx) ctx.onstatechange = () => { if (ctx.state !== "running") stop(); };
      } catch { ctx = null; }
    }
    return ctx;
  }
  function resume() {
    if (!resuming && ctx) {
      try { resuming = Promise.resolve(ctx.resume()).catch(() => {}).finally(() => { resuming = null; }); }
      catch { return Promise.resolve(); }
    }
    return resuming || Promise.resolve();
  }
  function unlock() {
    gestureUntil = now() + 350;
    if (!enabled()) return;
    const c = context();
    if (c && c.state !== "running") void resume();
    // iOS requires the first speech request to occur directly inside a user gesture.
    if (!speechUnlocked && speech) {
      try {
        const blank = makeUtterance(" ");
        blank.volume = 0;
        speech.speak(blank);
        speechUnlocked = true;
      } catch {}
    }
    void init();
  }
  function sync() {
    if (!enabled()) { stop(); return; }
    if (playing && ctx) playing.gain.gain.setTargetAtTime(level(getPrefs()), ctx.currentTime, .015);
    if (utterance) utterance.volume = level(getPrefs());
  }
  function fallback(text) {
    if (!speech) return false;
    try {
      utterance = makeUtterance(text);
      utterance.rate = 1;
      utterance.pitch = 1;
      utterance.volume = level(getPrefs());
      const voices = speech.getVoices?.() || [];
      const localEnglish = voices.find(v => v.localService && /^en\b/i.test(v.lang));
      if (localEnglish) utterance.voice = localEnglish;
      speech.speak(utterance);
      return true;
    } catch { utterance = null; return false; }
  }
  function buffer(file, c) {
    if (!buffers.has(file)) buffers.set(file, (async () => {
      try {
        const response = await get(file);
        if (!response.ok) return null;
        const bytes = await response.arrayBuffer();
        return await new Promise((resolve, reject) => {
          const result = c.decodeAudioData(bytes, resolve, reject);
          result?.then(resolve, reject);
        });
      } catch { return null; }
    })());
    return buffers.get(file);
  }
  async function say(source) {
    stop();
    const text = normalize(source);
    if (!text || !enabled()) return false;
    const ticket = request, started = now();
    const active = activation();
    const mayResume = active ? active.isActive : now() <= gestureUntil;
    // Start the context while the tap is still active, before awaiting the voice pack.
    const c = context();
    const resumed = c && c.state !== "running" && mayResume ? resume() : Promise.resolve();
    // A delayed fetch/resume must not announce a phase that is already in the past.
    const fresh = () => ticket === request && enabled() && now() - started < 2500;
    await init();
    if (!fresh()) return false;
    const file = clips.get(text);
    if (!file || !c) return fallback(text);
    if (c.state !== "running") {
      if (!mayResume) return false;
      await resumed;
      if (!fresh() || c.state !== "running") return false;
    }
    const decoded = await buffer(file, c);
    if (!fresh() || c.state !== "running") return false;
    if (!decoded) return fallback(text);
    let sourceNode, gain;
    try {
      sourceNode = c.createBufferSource();
      gain = c.createGain();
      sourceNode.buffer = decoded;
      gain.gain.value = level(getPrefs());
      sourceNode.connect(gain).connect(c.destination);
      const current = { source: sourceNode, gain };
      playing = current;
      sourceNode.onended = () => {
        sourceNode.disconnect(); gain.disconnect();
        if (playing === current) playing = null;
      };
      sourceNode.start();
      return true;
    } catch {
      try { sourceNode?.disconnect(); gain?.disconnect(); } catch {}
      playing = null;
      return fresh() ? fallback(text) : false;
    }
  }
  return { init, unlock, say, stop, sync, status };
}
