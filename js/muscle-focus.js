// Lightweight, offline anatomical reminders based on the exercise catalog.
// Highlights are coaching targets, not measured activation or a body scan.
import { ex as exInfo } from "./exercises.js";
import { esc } from "./ui.js";

const GROUP_FOCUS = {
  front_delts: ["Front shoulders", "front", "upper", ["front_delts"]],
  side_delts: ["Side shoulders", "front", "upper", ["side_delts"]],
  rear_delts: ["Rear shoulders", "back", "upper", ["rear_delts"]],
  chest: ["Chest", "front", "upper", ["chest", "upper_chest"]],
  back: ["Lats", "back", "upper", ["lats"]],
  biceps: ["Biceps", "front", "upper", ["biceps"]],
  triceps: ["Triceps", "back", "upper", ["triceps"]],
  core: ["Core", "front", "upper", ["core"]],
  quads: ["Front thighs", "front", "lower", ["quads"]],
  hams: ["Hamstrings & glutes", "back", "lower", ["hamstrings", "glutes"]],
  calves: ["Calves", "back", "lower", ["calves"]],
  adductors: ["Inner thighs", "front", "lower", ["adductors"]],
  neck: ["Front of neck", "front", "upper", ["neck"]],
  power: ["Leg drive", "front", "lower", ["quads"]],
};
const OVERRIDES = {
  incline_db_press: ["Upper chest", "front", "upper", ["upper_chest"]],
  chest_supported_row: ["Mid-back & lats", "back", "upper", ["upper_back", "lats"]],
  seated_cable_row: ["Mid-back & lats", "back", "upper", ["upper_back", "lats"]],
  single_arm_cable_row: ["Mid-back & lats", "back", "upper", ["upper_back", "lats"]],
  one_arm_db_row: ["Lats & mid-back", "back", "upper", ["lats", "upper_back"]],
  prone_y_raise: ["Upper back & rear shoulders", "back", "upper", ["upper_back", "rear_delts"]],
  face_pull: ["Rear shoulders & upper back", "back", "upper", ["rear_delts", "upper_back"]],
  hip_thrust: ["Glutes", "back", "lower", ["glutes"]],
  seated_leg_curl: ["Hamstrings", "back", "lower", ["hamstrings"]],
  lying_leg_curl: ["Hamstrings", "back", "lower", ["hamstrings"]],
  dead_hang: ["Grip & forearms", "front", "upper", ["forearms"]],
  farmers_carry: ["Grip & core", "front", "upper", ["forearms", "core"]],
  neck_extension: ["Back of neck", "back", "upper", ["neck"]],
  broad_jump: ["Glutes & hamstrings", "back", "lower", ["glutes", "hamstrings"]],
};

export function exerciseFocus(id) {
  const e = exInfo(id);
  if (["warmup", "mobility", "cardio"].includes(e.kind)) return null;
  const spec = OVERRIDES[id] || GROUP_FOCUS[e.group];
  if (!spec) return null;
  const [label, view, crop, regions] = spec;
  return { label, view, crop, regions: [...regions], perSide: !!e.perSide, cue: e.cues?.[0] || "" };
}

// Each path describes the viewer's left half. The opposite half is mirrored.
const FRONT = {
  neck: "M72 51L72 60L78 65L78 51Z",
  front_delts: "M51 66L59 73L52 86L47 83L45 74Z",
  side_delts: "M48 66Q37 69 38 87L44 94L49 86L44 75Z",
  upper_chest: "M60 67L78 69L78 79L56 77L54 74Z",
  chest: "M55 80L78 82L78 91Q65 99 52 87Z",
  biceps: "M39 96L47 92L45 111L36 126L32 121Z",
  forearms: "M31 127L36 131L28 156L22 170L19 166L23 146Z",
  core: "M57 99L77 100L77 139L66 147L54 136Z",
  quads: "M51 157Q62 150 71 158L70 183L62 218L54 215L50 188Z",
  adductors: "M72 151L78 159L72 185L68 199L70 174Z",
  calves: "M54 227L63 224L61 252L57 273L53 269L52 247Z",
};
const BACK = {
  neck: "M72 51L72 60L78 71L78 51Z",
  rear_delts: "M51 66Q38 68 39 88L50 87L60 74Z",
  upper_back: "M62 67L78 77L78 102L61 100L53 91Z",
  lats: "M54 96L60 104L78 106L78 139L67 144L55 119Z",
  triceps: "M39 94L49 91L45 113L36 129L31 123Z",
  forearms: "M31 130L36 134L28 157L22 170L19 166L23 148Z",
  glutes: "M53 145L77 147L77 173Q61 184 49 171Z",
  hamstrings: "M50 181L75 179L69 202L63 221L54 219L50 203Z",
  calves: "M54 229L64 225L64 245L59 270L54 274L51 251Z",
};
const OUTLINE = '<path class="focus-body" d="M70 49L69 58Q63 61 53 64Q40 66 37 80L31 110L26 132L20 153L16 172Q16 180 22 180L29 170L37 148L44 128L49 110L51 137L48 155L47 183L50 213L51 246L50 277L46 293Q44 299 49 300L63 300Q67 298 65 291L64 278L66 249L71 218L76 184L80 171L84 184L89 218L94 249L96 278L95 291Q93 298 97 300L111 300Q116 299 114 293L110 277L109 246L110 213L113 183L112 155L109 137L111 110L116 128L123 148L131 170L138 180Q144 180 144 172L140 153L134 132L129 110L123 80Q120 66 107 64L91 58L90 49Z"/><ellipse class="focus-body" cx="80" cy="31" rx="16" ry="21"/>';

function figure(view, regions, side = null) {
  const paths = view === "front" ? FRONT : BACK;
  return OUTLINE + Object.entries(paths).map(([region, d]) => [false, true].map((mirror) => {
    // Facing us: the person's left is on the right of the image. Back view reverses that.
    const bodySide = (view === "front" ? mirror : !mirror) ? "left" : "right";
    const active = regions.includes(region) && (!side || side === bodySide);
    return `<path class="focus-region${active ? " is-target" : ""}" data-region="${region}" data-body-side="${bodySide}" d="${d}"${mirror ? ' transform="translate(160 0) scale(-1 1)"' : ""}/>`;
  }).join("")).join("");
}

export function renderMuscleFocus(id, sideIndex = 0) {
  const focus = exerciseFocus(id);
  if (!focus) return "";
  const side = focus.perSide ? sideIndex === 1 ? "right" : "left" : null;
  const viewLabel = focus.view === "front" ? "Front" : "Back";
  const viewBox = focus.crop === "lower" ? "38 135 84 170" : "13 48 134 127";
  const description = `${focus.label}${side ? `, your ${side} side` : ""}. ${viewLabel} view. Highlighted in orange.`;
  return `<aside class="mind-focus" aria-label="Muscle focus"><div class="focus-visual"><svg viewBox="${viewBox}" role="img" aria-label="${esc(description)}">${figure(focus.view, focus.regions, side)}</svg><span>${viewLabel}${side ? ` · ${side}` : ""}</span></div><div class="focus-copy"><span class="focus-eyebrow">Focus here</span><strong>${esc(focus.label)}</strong>${focus.cue ? `<p>${esc(focus.cue)}</p>` : ""}</div></aside>`;
}

const REGION_GROUP = {
  front_delts: "Shoulders", side_delts: "Shoulders", rear_delts: "Shoulders",
  chest: "Chest", upper_chest: "Chest", lats: "Back", upper_back: "Back",
  biceps: "Biceps", triceps: "Triceps", core: "Core", forearms: "Forearms",
  quads: "Quads", hamstrings: "Hamstrings", glutes: "Glutes", calves: "Calves",
  adductors: "Inner thighs", neck: "Neck",
};

export function sessionTargets(blocks = []) {
  const main = new Set(), optional = new Set(), regions = new Set();
  for (const block of blocks) for (const item of block.items || []) {
    if (item.sets === 0) continue;
    const focus = exerciseFocus(item.ex);
    if (!focus) continue;
    for (const region of focus.regions) {
      (block.optional ? optional : main).add(REGION_GROUP[region]);
      if (!block.optional) regions.add(region);
    }
  }
  return { main: [...main], optional: [...optional].filter((name) => !main.has(name)), regions: [...regions] };
}

export function renderSessionTargets(blocks) {
  const targets = sessionTargets(blocks);
  if (!targets.main.length) return "";
  return `<div class="today-targets"><svg class="today-target-map" viewBox="0 0 340 310" role="img" aria-label="Front and back views highlighting today’s main muscle groups"><g>${figure("front", targets.regions)}</g><g transform="translate(180 0)">${figure("back", targets.regions)}</g></svg><div><span class="focus-eyebrow">Muscles today</span><p>${targets.main.map(esc).join(" · ")}</p>${targets.optional.length ? `<small>Optional · ${targets.optional.map(esc).join(" · ")}</small>` : ""}</div></div>`;
}
