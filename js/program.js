// The training program as data: sessions, phases, the week, cardio, mobility, travel.
// Source: health/training-plan.md, v2 (chosen 2026-12-09; the week changed on 2026-12-20: Sunday is a
// gym day, Thursday the gym is closed). Change the plan there first, then here.
//
// Lift blocks: { ex, sets, reps: [lo, hi], rest (seconds after the set), p2 (sets in phase 2),
//   minPhase (first phase it appears), optional (shown as "if time"), extra (full body only,
//   left out in phase 1) } or a superset { pair: [itemA, itemB], rest } where each item is
//   { ex, sets, reps, p2 }. needs: "neck" = only once neck work is switched on (settings.neckCleared).
//   An item's rir is the fewest reps to leave on it, whatever the phase asks.
//
// Built to take an hour at most, warm-up included, at full sets (his limit, 2026-12-20: "45 mins.. or
// maybe 1 hour"; test/engine.test.js checks it with estimateMinutes). The heavy first lifts stay
// straight sets; the time comes from pairing moves that do not tire each other and from 60 to 90
// seconds of rest elsewhere. Supersets like these keep size and strength gains (Zhang 2025, 19
// studies); rest past 90 seconds adds no size (Singer 2024), and in a pair each muscle also rests
// while the other one works, so 45 seconds there is about 90 for the muscle.

export const PROGRAM_VERSION = "v2.3-2026-12-20";

export const DATES = {
  intro: "2026-12-12", // the first light session
  week1: "2026-12-13", // Sunday of program week 1; deload weeks count from here
  runWalkFrom: "2026-12-15",
};

export const ROTATION = ["UA", "LA", "UB", "LB"];

// Neck work, his ask of 2026-12-20 ("I do want a bigger neck btw"). Lifting alone does not grow it:
// 12 weeks of squats, deadlifts and rows left the neck the same size, and adding 3 sets of neck
// extension three days a week grew it 13% (Conley 1997). So three days a week: every full-body day,
// then Monday, Wednesday and Friday. Always light, always 3 or more reps left.
const NECK = [
  { ex: "neck_extension", sets: 2, reps: [12, 15], rir: 3 },
  { ex: "neck_curl", sets: 2, reps: [12, 15], rir: 3 },
];

export const SESSIONS = {
  GYM_LIGHT: {
    name: "Gym · lighter session",
    focus: "Fresh areas, easy effort",
    kind: "full",
    note: "Only areas clear of recent work, high soreness and pain. Keep four or more clean reps left. Follow with comfortable easy cardio or the mobility flow.",
    blocks: [
      { ex: "seated_leg_curl", sets: 2, reps: [10, 15], rest: 90, rir: 4 },
      { ex: "seated_calf", sets: 2, reps: [10, 15], rest: 90, rir: 4 },
      { ex: "cable_crunch", sets: 2, reps: [10, 15], rest: 90, rir: 4 },
      { ex: "db_lateral", sets: 2, reps: [12, 15], rest: 90, rir: 4 },
      { ex: "rope_pushdown", sets: 2, reps: [10, 15], rest: 90, rir: 4 },
    ],
  },
  UA: {
    name: "Upper A",
    focus: "Shoulders",
    kind: "upper",
    blocks: [
      { ex: "db_shoulder_press", sets: 3, reps: [6, 10], rest: 120 },
      { ex: "cable_lateral", sets: 4, reps: [12, 20], rest: 30, p2: 3 }, // one arm rests while the other works
      { ex: "lat_pulldown", sets: 3, reps: [8, 12], rest: 90 },
      {
        // The same bench at about 30 degrees: press lying back, then row lying face down on it.
        pair: [
          { ex: "incline_db_press", sets: 3, reps: [8, 12] },
          { ex: "chest_supported_row", sets: 3, reps: [8, 12] },
        ],
        rest: 60,
      },
      {
        pair: [
          { ex: "incline_db_curl", sets: 3, reps: [10, 15] },
          { ex: "overhead_rope_ext", sets: 3, reps: [10, 15] },
        ],
        rest: 45,
      },
      { ex: "face_pull", sets: 2, reps: [15, 20], rest: 45 }, // the rope and the cable are already there
    ],
  },
  LA: {
    name: "Lower A",
    focus: "Hack squat",
    kind: "lower",
    blocks: [
      { ex: "box_jump", sets: 3, reps: [3, 3], rest: 45, minPhase: 3 },
      { ex: "hack_squat", sets: 3, reps: [6, 10], rest: 120 },
      { ex: "rdl", sets: 3, reps: [8, 10], rest: 120 },
      {
        pair: [
          { ex: "leg_extension", sets: 3, reps: [12, 15] },
          { ex: "seated_leg_curl", sets: 3, reps: [10, 15] },
        ],
        rest: 45,
      },
      {
        pair: [
          { ex: "standing_calf", sets: 3, reps: [10, 15] },
          { ex: "db_lateral", sets: 3, reps: [12, 20], p2: 3 },
        ],
        rest: 45,
      },
      { ex: "cable_crunch", sets: 2, reps: [10, 15], rest: 45 },
      { pair: NECK, rest: 30, needs: "neck" },
    ],
  },
  UB: {
    name: "Upper B",
    focus: "Lats",
    kind: "upper",
    blocks: [
      { ex: "pull_up", sets: 3, reps: [6, 10], rest: 120 },
      {
        pair: [
          { ex: "single_arm_cable_row", sets: 3, reps: [10, 12] },
          { ex: "db_lateral", sets: 4, reps: [12, 20], p2: 3 },
        ],
        rest: 60,
      },
      { ex: "chest_press", sets: 3, reps: [8, 12], rest: 90 },
      {
        // Controlled push-up skill practice paired with rear-delt work.
        pair: [
          { ex: "push_up", sets: 2, reps: [6, 12], rir: 3, note: "Controlled bodyweight practice. Start at a fixed bench height; progress to the floor only after two complete sessions at 12 reps with 3 left." },
          { ex: "reverse_pec_deck", sets: 2, reps: [15, 20] },
        ],
        rest: 45,
      },
      {
        pair: [
          { ex: "preacher_curl", sets: 3, reps: [10, 15] },
          { ex: "rope_pushdown", sets: 3, reps: [10, 15] },
        ],
        rest: 45,
      },
      { pair: NECK, rest: 30, needs: "neck" },
      { ex: "hammer_curl", sets: 2, reps: [10, 15], rest: 60, optional: true },
    ],
  },
  LB: {
    name: "Lower B",
    focus: "Split squat",
    kind: "lower",
    blocks: [
      { ex: "broad_jump", sets: 3, reps: [3, 3], rest: 45, minPhase: 3 },
      { ex: "bulgarian_split_squat", sets: 3, reps: [8, 12], rest: 75 }, // one leg rests while the other works
      { ex: "leg_press", sets: 3, reps: [10, 15], rest: 90 },
      {
        pair: [
          { ex: "lying_leg_curl", sets: 3, reps: [10, 15] },
          { ex: "adductor_machine", sets: 2, reps: [12, 15] },
        ],
        rest: 45,
      },
      {
        pair: [
          { ex: "seated_calf", sets: 3, reps: [12, 15] },
          { ex: "cable_lateral", sets: 3, reps: [12, 20], p2: 3 },
        ],
        rest: 30,
      },
      { ex: "farmers_carry", sets: 2, reps: [30, 40], rest: 60 },
      { pair: NECK, rest: 30, needs: "neck" },
      { ex: "back_extension", sets: 2, reps: [10, 15], rest: 75, optional: true },
    ],
  },
  // Phase 1 (the first two weeks back) and any week that calls for full body.
  FB: {
    name: "Full body",
    focus: "Everything, twice",
    kind: "full",
    blocks: [
      { ex: "leg_press", sets: 2, reps: [10, 12], rest: 120 },
      { ex: "chest_press", sets: 2, reps: [10, 12], rest: 90 },
      { ex: "lat_pulldown", sets: 2, reps: [10, 12], rest: 90 },
      { ex: "seated_cable_row", sets: 2, reps: [10, 12], rest: 90 },
      { ex: "db_shoulder_press", sets: 2, reps: [10, 12], rest: 90 },
      { ex: "db_lateral", sets: 2, reps: [12, 15], rest: 60 },
      { ex: "rdl", sets: 2, reps: [8, 10], rest: 90, extra: true },
      { pair: NECK, rest: 30, needs: "neck" },
      {
        pair: [
          { ex: "db_curl", sets: 2, reps: [10, 15] },
          { ex: "rope_pushdown", sets: 2, reps: [10, 15] },
        ],
        rest: 45,
        extra: true,
        optional: true,
      },
    ],
  },
  // A short day: 30 minutes, the big movements only.
  EXPRESS: {
    name: "Express",
    focus: "30 minutes",
    kind: "full",
    blocks: [
      { ex: "leg_press", sets: 2, reps: [10, 12], rest: 90 },
      { ex: "chest_press", sets: 2, reps: [10, 12], rest: 90 },
      { ex: "lat_pulldown", sets: 2, reps: [10, 12], rest: 90 },
      { ex: "db_lateral", sets: 2, reps: [12, 15], rest: 45 },
      {
        pair: [
          { ex: "db_curl", sets: 2, reps: [10, 15] },
          { ex: "rope_pushdown", sets: 2, reps: [10, 15] },
        ],
        rest: 60,
      },
    ],
  },
  // Test day (Option A, his pick of 2026-12-13): after the two re-entry weeks, and again in the week
  // before each deload. One set per main lift to the last clean rep; the app sets the next weights
  // from it. All lifts stop with two clean reps left; no failed repetitions.
  TEST: {
    name: "Strength check-in",
    focus: "Find your numbers",
    kind: "full",
    test: true,
    note: "One controlled set per lift after warm-up sets. Stop with two clean reps left, before failure or loss of form. Record effort so the estimate can be used.",
    blocks: [
      { ex: "leg_press", sets: 1, reps: [6, 15], rest: 180 },
      { ex: "chest_press", sets: 1, reps: [6, 15], rest: 180 },
      { ex: "lat_pulldown", sets: 1, reps: [6, 15], rest: 180 },
      { ex: "seated_cable_row", sets: 1, reps: [6, 15], rest: 180 },
      { ex: "db_shoulder_press", sets: 1, reps: [6, 15], rest: 180, rir: 2, note: "Stop with two clean reps left. Never attempt a failed dumbbell rep." },
    ],
  },
  // The very first session: light, about 30 minutes.
  INTRO: {
    name: "First session",
    focus: "Light start",
    kind: "full",
    rir: 4,
    note: "Light on purpose. Every set should feel like 4 or 5 more reps were there.",
    blocks: [
      { ex: "leg_press", sets: 2, reps: [12, 12], rest: 90 },
      { ex: "chest_press", sets: 2, reps: [12, 12], rest: 90 },
      { ex: "lat_pulldown", sets: 2, reps: [12, 12], rest: 90 },
      { ex: "seated_cable_row", sets: 2, reps: [12, 12], rest: 90 },
    ],
  },
};

// Effort targets by phase (reps in reserve: how many more clean reps were left).
export const PHASES = {
  0: { name: "First session", rir: 4, label: "Easy start" },
  1: { name: "Re-entry", rir: 3, label: "Weeks 1-2: full body, 2 sets, 3 reps in reserve", sessionsToAdvance: 5, minDays: 9 },
  2: { name: "Build", rir: 2, rirText: "2-3", label: "Weeks 3-4: upper/lower, 2 sets (lateral raises 3)", sessionsToAdvance: 7, minDays: 9 },
  3: { name: "Full program", rir: 1, rirText: "1-2", label: "Full sets, jumps, intervals" },
};

// His gym is closed on Thursdays: that day never gets a lift or a machine, always easy cardio elsewhere.
export const CLOSED_DAY = 4;

// Preferred day type per ISO weekday (1 = Monday), used when the week is on track. The training week
// runs Sunday to Saturday, so Sunday (7) is its first day. Intervals sit on Saturday, the day before
// an upper-body session (nextLiftSessions starts every week with one).
export const TEMPLATE = {
  1: { 7: "LIFT", 1: "EASY", 2: "LIFT", 3: "REST", 4: "EASY", 5: "LIFT", 6: "EASY" },
  2: { 7: "LIFT", 1: "LIFT", 2: "REST", 3: "LIFT", 4: "EASY", 5: "LIFT", 6: "EASY" },
  3: { 7: "LIFT", 1: "LIFT", 2: "REST", 3: "LIFT", 4: "EASY", 5: "LIFT", 6: "INTERVALS" },
};

// What a full week holds, by phase.
export const WEEK_TARGETS = {
  1: { lifts: 3, cardio: 3 },
  2: { lifts: 4, cardio: 2 },
  3: { lifts: 4, cardio: 2 },
};

// Each move: what to do (text, also read out), how long when it is timed (sec), and the two
// things to get right (cues), shown on its own step of the guided warm-up.
// A move with a slot can be changed for another that does the same job (WARM_SLOTS); the pick is
// remembered. His gym has no bands (2026-12-20), so the shoulder move is wall slides by default.
const BIKE = { slot: "machine", ex: "bike", text: "5 min easy", sec: 300, cues: ["Easy pace: you can talk in full sentences.", "Let the heart rate climb slowly; no racing."] };
const WALL_SLIDE = { cues: ["Back and forearms on the wall, arms in a W.", "Slide up into a Y and back down, slowly, without shrugging."] };
const SHOULDERS = { slot: "shoulders", ex: "wall_slide", ...WALL_SLIDE };
const SQUAT = { ex: "bw_squat", text: "10 slow reps", cues: ["Sit down between your heels, chest up.", "Three seconds down, stand up tall."] };
export const WARMUP = {
  upper: [BIKE, { ...SHOULDERS, text: "2 sets of 10" }],
  lower: [BIKE, SQUAT, { ex: "leg_swing", text: "10 each way, each leg", cues: ["Hold a wall. Swing one leg forward and back, then side to side.", "Loose and relaxed, a little higher each swing."] }],
  full: [BIKE, { ...SHOULDERS, text: "10 slow reps" }, SQUAT],
};

// What can stand in for a warm-up move. A machine keeps the move's time and cues; another shoulder
// move brings its own.
export const WARM_SLOTS = {
  machine: {
    title: "Which machine?",
    note: "Five easy minutes on any of them warms you up the same.",
    options: [{ ex: "bike" }, { ex: "stair_climber" }, { ex: "incline_walk" }, { ex: "rower" }, { ex: "cross_trainer" }],
  },
  shoulders: {
    title: "Which shoulder move?",
    note: "All three wake up the upper back before pressing and pulling.",
    options: [
      { ex: "wall_slide", ...WALL_SLIDE },
      { ex: "arm_circle", text: "10 each way", cues: ["Arms straight out to the sides.", "Ten circles forward, ten back, small to large."] },
      { ex: "band_pull_apart", text: "15 reps", cues: ["Arms straight, band at chest height.", "Pull it to your chest and squeeze the shoulder blades together."] },
    ],
  },
};
export function warmSwap(step, exId) {
  const slot = step.slot && WARM_SLOTS[step.slot];
  const pick = slot && slot.options.find((o) => o.ex === exId);
  return pick ? { ...step, ...pick } : step;
}
// A session's warm-up with his picks (settings.warm: { machine: "stair_climber", ... }).
export function warmupFor(kind, picks) {
  return (WARMUP[kind] || WARMUP.full).map((x) => (x.slot && picks && picks[x.slot] ? warmSwap(x, picks[x.slot]) : x));
}

export const CARDIO = {
  EASY: {
    name: "Easy cardio",
    minutes: { 0: [30, 40], 1: [30, 40], 2: [40, 45], 3: [40, 45] },
    machines: ["bike", "incline_walk", "stair_climber", "cross_trainer", "rower", "swim", "run_walk"],
    outside: ["brisk_walk", "run_walk", "bicycle", "swim"], // the day the gym is closed
    talk: "Easy means you can talk in full sentences.",
  },
  INTERVALS: {
    name: "Intervals 4x4",
    machines: ["bike", "rower", "incline_walk"],
    talk: "Hard means only a few words at a time. Easy means you get your breath back.",
    steps: [
      { label: "Warm-up", sec: 600, zone: "easy" },
      { label: "Hard 1 of 4", sec: 240, zone: "hard" },
      { label: "Easy", sec: 180, zone: "easy" },
      { label: "Hard 2 of 4", sec: 240, zone: "hard" },
      { label: "Easy", sec: 180, zone: "easy" },
      { label: "Hard 3 of 4", sec: 240, zone: "hard" },
      { label: "Easy", sec: 180, zone: "easy" },
      { label: "Hard 4 of 4", sec: 240, zone: "hard" },
      { label: "Cool-down", sec: 300, zone: "easy" },
    ],
  },
};

// The 10-minute morning mobility flow.
export const MOBILITY = [
  { ex: "hip_90_90", sec: 60, label: "Switch slowly" },
  { ex: "deep_squat_hold", sec: 30, label: "Hold 1 of 2" },
  { ex: "deep_squat_hold", sec: 30, label: "Hold 2 of 2" },
  { ex: "couch_stretch", sec: 45, label: "Left leg back" },
  { ex: "couch_stretch", sec: 45, label: "Right leg back" },
  { ex: "worlds_greatest", sec: 75, label: "5 a side" },
  { ex: "open_book", sec: 75, label: "8 a side" },
  { ex: "wall_slide", sec: 45, label: "10 slow reps" },
  { ex: "dog_to_cobra", sec: 60, label: "5 slow reps" },
];

// No gym: a 20-minute room circuit, 4 rounds.
export const TRAVEL = {
  name: "Room circuit",
  focus: "20 minutes, no gym",
  rounds: 4,
  restBetween: 60,
  items: [
    { ex: "push_up", reps: "10-15" },
    { ex: "bulgarian_split_squat", reps: "10 a leg", note: "Rear foot on the bed, no weight" },
    { ex: "pike_push_up", reps: "8-10" },
    { ex: "prone_y_raise", reps: "15" },
    { ex: "plank", reps: "30 s" },
  ],
};

// The three check numbers, recorded in every deload week.
export const CHECKS = [
  { id: "chinups", short: "Chins", label: "Strict chin-ups", unit: "reps", hint: "Palms facing you, from a dead hang, chin over the bar. Count clean reps." },
  { id: "hang", short: "Hang", label: "Dead hang", unit: "s", hint: "Straight arms until the grip gives." },
  { id: "fourByFour", short: "4x4", label: "4x4 average", unit: "W or km/h", hint: "The average of the four hard bouts on Saturday, on the same machine each time." },
];
