// A small, consistent sound vocabulary. Soft mallet tones, no samples or network requests.
export const DEFAULT_SOUND_VOLUME = 55;
export function soundVolume(value) {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : DEFAULT_SOUND_VOLUME;
}

const D = 587.33, E = 659.25, F = 739.99, A = 880, B = 987.77;
const note = (freq, at = 0, duration = .22, gain = .16) => ({ freq, at, duration, gain });
// Higher priority cues replace softer feedback; nothing queues behind another sound.
export const CUES = {
  tap:      { priority: 0, notes: [note(D, 0, .075, .085)] },
  set:      { priority: 1, notes: [note(D, 0, .17), note(A, .075, .23, .12)] },
  lastSet:  { priority: 2, notes: [note(D, 0, .2), note(F, .09, .23, .13), note(A, .18, .3, .12)] },
  pr:       { priority: 3, notes: [note(D, 0, .22), note(F, .1, .25, .14), note(B, .21, .38, .12)] },
  fanfare:  { priority: 4, notes: [note(D / 2, 0, .36, .12), note(D, .02, .26), note(F, .15, .3, .14), note(A, .3, .48, .13)] },
  levelUp:  { priority: 4, notes: [note(D, 0, .24), note(E, .11, .24, .13), note(F, .22, .3, .13), note(A, .36, .46, .12)] },
  badge:    { priority: 3, notes: [note(F, 0, .24, .13), note(A, .13, .35, .12)] },
  go:       { priority: 5, notes: [note(D / 2, 0, .14, .13), note(D, .09, .22, .17)] },
  count:    { priority: 5, notes: [note(F, 0, .085, .14)] },
  restDone: { priority: 6, notes: [note(D, 0, .24, .21), note(A, .19, .34, .18)] },
  hard:     { priority: 5, notes: [note(D, 0, .15, .17), note(A, .12, .24, .17)] },
  easy:     { priority: 5, notes: [note(A, 0, .18, .14), note(D, .14, .28, .16)] },
  undo:     { priority: 1, notes: [note(F, 0, .12, .1), note(D, .08, .17, .1)] },
};

export function createSoundPlayer(getPrefs, environment = {}) {
  const makeContext = environment.createContext || (() => {
    const C = globalThis.AudioContext || globalThis.webkitAudioContext;
    return C ? new C() : null;
  });
  const activation = environment.activation || (() => globalThis.navigator?.userActivation);
  const wallTime = environment.now || (() => Date.now());
  let ctx, master, current, resuming;
  let request = 0;
  let gestureUntil = -Infinity;
  const audible = () => getPrefs().sound !== false && soundVolume(getPrefs().soundVolume) > 0;

  function context() {
    if (ctx?.state === "closed") ctx = master = current = null;
    if (!ctx) {
      try {
        ctx = makeContext();
        if (!ctx) return null;
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -9;
        compressor.knee.value = 12;
        compressor.ratio.value = 6;
        compressor.attack.value = .003;
        compressor.release.value = .12;
        compressor.connect(ctx.destination);
        master = ctx.createGain();
        master.gain.value = audible() ? soundVolume(getPrefs().soundVolume) / 100 * .8 : 0;
        master.connect(compressor);
        // An interrupted/suspended clock must not retain tones to replay on the next touch.
        ctx.onstatechange = () => { if (ctx.state !== "running") stop(); };
      } catch { ctx = master = null; }
    }
    return ctx;
  }

  function release(cue) {
    if (!cue || !ctx) return;
    const now = ctx.currentTime;
    cue.bus.gain.cancelScheduledValues(now);
    cue.bus.gain.setValueAtTime(cue.bus.gain.value, now);
    cue.bus.gain.linearRampToValueAtTime(0, now + .02);
    for (const oscillator of cue.oscillators) {
      try { oscillator.stop(now + .025); } catch {}
    }
  }

  function stop() {
    request++;
    release(current);
    current = null;
  }

  function sync() {
    if (!audible()) stop();
    if (master && ctx) {
      const level = audible() ? soundVolume(getPrefs().soundVolume) / 100 * .8 : 0;
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setTargetAtTime(level, ctx.currentTime, .008);
    }
  }

  function resume() {
    if (!resuming) {
      try { resuming = Promise.resolve(ctx.resume()).catch(() => {}).finally(() => { resuming = null; }); }
      catch { return Promise.resolve(); }
    }
    return resuming;
  }

  function unlock() {
    gestureUntil = wallTime() + 350;
    if (!audible()) return;
    const c = context();
    if (c && c.state !== "running") void resume();
  }

  function schedule(name, preview) {
    if (!audible() || ctx?.state !== "running") return false;
    const spec = CUES[name];
    const now = ctx.currentTime;
    if (current && now < current.end && !preview) {
      if (spec.priority < current.priority || (name === current.name && now - current.start < .09)) return false;
    }
    release(current);
    const bus = ctx.createGain();
    bus.connect(master);
    const cue = { name, bus, priority: spec.priority, start: now, end: now, oscillators: [] };
    current = cue;
    let remaining = spec.notes.length * 3;
    for (const n of spec.notes) {
      const at = now + .004 + n.at;
      const end = at + n.duration;
      cue.end = Math.max(cue.end, end + .015);
      // A rounded fundamental, a little warmth, and a very faint upper partial.
      for (const [harmonic, mix] of [[1, 1], [2, .13], [3, .025]]) {
        const oscillator = ctx.createOscillator();
        oscillator.type = "sine";
        oscillator.frequency.setValueAtTime(n.freq * harmonic, at);
        const gain = ctx.createGain();
        const peak = n.gain * mix;
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(peak, at + .009);
        gain.gain.exponentialRampToValueAtTime(Math.max(.00001, peak * .32), at + n.duration * .3);
        gain.gain.exponentialRampToValueAtTime(.00001, end);
        gain.gain.linearRampToValueAtTime(0, end + .01);
        oscillator.connect(gain).connect(bus);
        oscillator.onended = () => {
          oscillator.disconnect();
          gain.disconnect();
          if (--remaining === 0) {
            bus.disconnect();
            if (current === cue) current = null;
          }
        };
        cue.oscillators.push(oscillator);
        oscillator.start(at);
        oscillator.stop(end + .015);
      }
    }
    return true;
  }

  function play(name, preview = false) {
    if (!Object.hasOwn(CUES, name) || !audible()) return false;
    const c = context();
    if (!c) return false;
    const ticket = ++request;
    if (c.state === "running") return schedule(name, preview);
    const active = activation();
    if (active ? !active.isActive : !preview && wallTime() > gestureUntil) return false;
    const started = wallTime();
    // Only the latest gesture can start a sound after unlock. Expired timer alerts are dropped.
    void resume().then(() => {
      if (ticket === request && wallTime() - started < 350) schedule(name, preview);
    });
    return false;
  }

  const sfx = Object.fromEntries(Object.keys(CUES).map(name => [name, () => play(name)]));
  return { sfx, play, unlock, sync, stop };
}
