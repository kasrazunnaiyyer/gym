// Generic coaching cues only. These are also the exact lookup keys used by FX.say().
// Regenerate audio after changing a phrase in the runner or program catalog.
import { WARMUP, WARM_SLOTS, warmSwap, MOBILITY, CARDIO } from "./program.js";
import { ex as exInfo } from "./exercises.js";

export const normalizeCoachText = (text) => String(text).replace(/\s+/g, " ").trim();
const name = (id) => exInfo(id).short || exInfo(id).name;
const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const lines = new Map();
function add(id, text, style = "guide") {
  text = normalizeCoachText(text);
  if (!lines.has(text)) lines.set(text, Object.freeze({ id, text, style }));
}

// The normal preview is a real warm-up cue, so its recording also serves the workout.
add("preview-warmup", "Wall slides. 2 sets of 10.");
add("preview-pr", "That's a personal record. Strong work.", "celebrate");

const warmMoves = Object.values(WARMUP).flatMap((steps) => steps.flatMap((step) => [
  step,
  ...(WARM_SLOTS[step.slot]?.options || []).map((option) => warmSwap(step, option.ex)),
]));
for (const step of warmMoves) {
  add(`warm-${step.ex}-${slug(step.text)}`, `${name(step.ex)}. ${step.text.replace(/\bmin\b/g, "minutes")}.`);
  add(`next-${step.ex}`, `Time. Next, ${name(step.ex)}.`, "transition");
}
add("warm-complete", "Time. Warm-up done.", "encourage");

for (const step of MOBILITY) add(`mobility-${step.ex}-${slug(step.label)}`, `${name(step.ex)}. ${step.label}.`, "calm");
for (const minutes of [...new Set(Object.values(CARDIO.EASY.minutes).flat())]) {
  add(`easy-start-${minutes}`, `Easy pace. ${minutes} minutes.`, "calm");
  add(`easy-done-${minutes}`, `${minutes} minutes. Done whenever you like.`, "encourage");
}
add("interval-warm", "Warm up. Ten minutes, easy.", "calm");
for (const step of CARDIO.INTERVALS.steps.filter((step) => step.zone === "hard")) {
  add(`interval-${slug(step.label)}`, `${step.label}. Four minutes. Go.`, "energize");
}
add("interval-easy", "Easy. Three minutes. Breathe.", "calm");
add("interval-cool", "Cool down. Five minutes, easy.", "calm");
add("interval-minute", "One minute.", "encourage");
add("interval-complete", "Four by four done. Well done.", "celebrate");

export const COACH_LINES = Object.freeze([...lines.values()]);
