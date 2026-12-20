// Re-entry, recovery and deload rules. Each rule names the evidence it rests on;
// the full rationale and references are in app/gym/RULES.md.
//
// Gap tiers are chosen by the days between the last lifting session and today.
//   load:  multiplier on the last working weights, per ramp session (the last value repeats)
//   sets:  normal | minus1 (one fewer set on exercises with 3 or more) | half
//   rir:   reps-in-reserve target during the ramp (null = the phase's own)
//   ramp:  how many lifting sessions the ramp lasts
//   jumps / intervals: pause during the ramp, or not
//   restart: start again from phase 1 (full body)

export const GAP_TIERS = [
  {
    id: "normal",
    from: 0,
    to: 4,
    label: "On track",
    load: [1],
    sets: "normal",
    rir: null,
    ramp: 0,
    jumps: true,
    intervals: true,
    message: "",
  },
  {
    id: "short",
    from: 5,
    to: 10,
    label: "Short break",
    load: [1],
    sets: "normal",
    rir: "+1",
    ramp: 1,
    jumps: true,
    intervals: true,
    message: "First session back after a short break: same weights, one more rep left in every set.",
  },
  {
    id: "break",
    from: 11,
    to: 21,
    label: "Two to three weeks off",
    load: [0.9],
    sets: "minus1",
    rir: 3,
    ramp: 4,
    jumps: false,
    intervals: true,
    message: "Back after a few weeks: one rotation at 90% of your last weights, one set fewer. Strength comes back quickly.",
  },
  {
    id: "layoff",
    from: 22,
    to: 56,
    label: "Three to eight weeks off",
    load: [0.8, 0.8, 0.8, 0.8, 0.9, 0.9, 0.9, 0.9],
    sets: "minus1",
    rir: 3,
    ramp: 8,
    jumps: false,
    intervals: false,
    message: "Back after a long break: two weeks of ramp, 80% then 90% of your last weights. No jumps or intervals yet.",
  },
  {
    id: "restart",
    from: 57,
    to: 99999,
    label: "Over two months off",
    load: [0.65],
    sets: "normal",
    rir: 3,
    ramp: 0,
    restart: true,
    jumps: false,
    intervals: false,
    message: "Over two months off: the program restarts from the full-body weeks at about two thirds of your last weights.",
  },
];

// Cardio: if no cardio session for this many days, hard intervals turn into easy sessions
// for the next few cardio sessions.
export const CARDIO_GAP = { days: 14, easySessions: 2 };

// Deload: every Nth program week, half the sets at 3 reps in reserve, plus the check numbers.
// Skipped when a break of at least `skipIfBreak` days without lifting fell in the last `lookback` days:
// the break already did the job.
export const DELOAD = { every: 8, skipIfBreak: 7, lookback: 21, rir: 3, sets: "half" };

// Progression (double progression).
export const PROGRESSION = {
  dropAfterMisses: 2, // sessions in a row below the bottom of the range before the weight drops
  dropFactor: 0.9,
  e1rmMaxReps: 12, // estimated 1RM only from sets of 12 reps or fewer
  prMargin: 0.02, // an estimated-max record beats the old one by 2%: a true max varies about 2% day to day (Amdi 2026)
  wayOver: 3, // reps past the top of the range that mean the weight was far too light
  farLeft: 4, // the "4 or more left" button: a floor, not a count
  farBonus: 4, // what it counts as on top: people that far from failure undercount by 4 to 5 reps (Zourdos 2021)
  likeMin: 0.8, // a first guess from his other lifts: at least 0.8x and at most 1.5x the body-weight guess,
  likeMax: 1.5,
  likeAssist: 1.25, // and at most 1.25x on assisted pull-ups, where too little help stops the set
  bigJump: 0.15, // a next step over 15% of the load is a big jump (light dumbbells, cable stacks)
  bigJumpExtra: 2, // before a big jump: the top of the range plus 2 on every set
  bigStepCap: 1.1, // a bigger step is at most +10%...
  calibrationCap: 1.25, // ...or +25% in the first two sessions of an exercise, while its weight is still being found
  bestMinReps: 5, // a set counts as a best weight from 5 reps
  testReps: 10, // a test set aims to fail at about 10 reps: Epley is reliable under about 12 (LeSuer 1997)
  retestEvery: 8, // weeks: retest in the week before each deload (DELOAD.every)
};

// A partial session moves the rotation on only if at least this share of its working sets was done.
export const ROTATION_MIN_SHARE = 0.5;

// Sleep: under this many hours, a lifting day becomes easy cardio.
export const SHORT_SLEEP_HOURS = 6;
