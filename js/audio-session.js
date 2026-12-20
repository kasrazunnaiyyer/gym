// iPhone Web Audio defaults to ambient audio, which Silent Mode can mute.
// Select media playback only after a user gesture; leave explicit mute choices intact.
const level = (value, fallback) => typeof value === "number" && Number.isFinite(value) ? value : fallback;
export const audioEnabled = prefs =>
  (prefs.sound !== false && level(prefs.soundVolume, 55) > 0) ||
  (prefs.voice !== false && level(prefs.voiceVolume, 85) > 0);

export function createAudioSession(getPrefs, navigator = globalThis.navigator) {
  let originalType;
  function release() {
    if (originalType === undefined) return;
    try {
      const session = navigator?.audioSession;
      if (session?.type === "playback") session.type = originalType;
      originalType = undefined;
    } catch { /* Unsupported or unavailable device audio remains harmless. */ }
  }
  function unlock() {
    if (!audioEnabled(getPrefs())) { release(); return; }
    try {
      const session = navigator?.audioSession;
      if (!session || session.type === "playback") return;
      const previous = session.type;
      session.type = "playback";
      if (originalType === undefined) originalType = previous;
    } catch { /* Older browsers still use the normal gesture-based unlock. */ }
  }
  function sync() { if (!audioEnabled(getPrefs())) release(); }
  return { unlock, sync, release };
}

// Touch-down may begin a scroll and is not an audio-unlock gesture on iOS.
// Capture runs before a button starts asynchronous work or timer-based guidance.
export function bindAudioGestures(target, unlock) {
  const onGesture = event => { if (event.isTrusted) unlock(); };
  for (const type of ["touchend", "click", "keydown"]) {
    target.addEventListener(type, onGesture, { capture: true, passive: true });
  }
}
