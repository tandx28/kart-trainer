// Kart classes from RUD's published rental price lists (read 1 December 2026). Names and
// power come from those lists; the two-strokes use generic class names instead of the
// engine makers' trade marks, with power from the makers' published datasheets. Which circuit offers which kart is in each
// track's `karts` list. Top speeds, masses, grip and brakes are estimates: the Medini karts
// are calibrated to its reference times, the two-strokes lap Sepang in about 53 s with the Pro
// AI (2023 senior-class race timing sheets there show laps near 50.7 s), and the rest sit
// in between.
//
// style: 'rental' (bumper cage and roll bar), 'sprint' (open racing kart, no cage or roll
// bar) or 'electric'. line: the kart whose racing line this kart shares.
const RENTAL = { seats: 1, style: 'rental', line: 'stage2', cgFront: 0.58, maxSteerDeg: 24, engine: { cylinders: 2, character: 0.45 } };
const SPRINT = {
  seats: 1, style: 'sprint', cgFront: 0.58, cgHeight: 0.25, wheelbase: 1.045, track: 1.18, cdA: 0.5, crr: 0.018,
  maxSteerDeg: 24, length: 1.8, width: 1.4,
};
const E = { seats: 1, style: 'electric', line: 'stage2', wheelbase: 1.0, track: 1.08, cgFront: 0.58, cgHeight: 0.26, cdA: 0.55, crr: 0.022, maxSteerDeg: 25, length: 1.75, width: 1.28, maxRpm: 5000, engine: { cylinders: 1, character: 0.2, electric: 1 } };

export const KART_SPECS = {
  basice: {
    ...E, id: 'basice', name: 'Basic E', hp: 2, powerLabel: '1.5 kW electric', mass: 150, topSpeed: 28 / 3.6, mu: 1.35, brakeG: 0.6, color: 0x1f5fd0,
    blurb: '1.5 kW electric kart. Quiet, slow and easy: good for a first drive.',
  },
  stage2: {
    ...RENTAL, id: 'stage2', name: 'Stage 2', hp: 10,
    mass: 165, wheelbase: 1.05, track: 1.15, cgHeight: 0.28,
    topSpeed: 64 / 3.6, mu: 1.586, brakeG: 0.8, cdA: 0.55, crr: 0.022,
    length: 1.85, width: 1.35, color: 0xd8262e,
    blurb: '10 HP single-seater. The standard rental kart.',
  },
  super: {
    ...RENTAL, id: 'super', name: 'Super Stage', hp: 11,
    mass: 166, wheelbase: 1.05, track: 1.16, cgHeight: 0.28,
    topSpeed: 67 / 3.6, mu: 1.67, brakeG: 0.82, cdA: 0.55, crr: 0.021,
    length: 1.86, width: 1.36, color: 0x7a2fc0, engine: { cylinders: 2, character: 0.52 },
    blurb: '11 HP. A little quicker than Stage 2.',
  },
  stage3: {
    ...RENTAL, id: 'stage3', name: 'Stage 3', hp: 12,
    mass: 168, wheelbase: 1.06, track: 1.17, cgHeight: 0.275,
    topSpeed: 70 / 3.6, mu: 1.755, brakeG: 0.85, cdA: 0.55, crr: 0.0205,
    length: 1.88, width: 1.37, color: 0x2c3f86, engine: { cylinders: 2, character: 0.62 },
    blurb: '12 HP. Between Super Stage and Ultra Stage.',
  },
  ultra: {
    ...RENTAL, id: 'ultra', name: 'Ultra Stage', hp: 13,
    mass: 170, wheelbase: 1.06, track: 1.18, cgHeight: 0.27,
    topSpeed: 73 / 3.6, mu: 1.842, brakeG: 0.88, cdA: 0.55, crr: 0.02,
    length: 1.9, width: 1.38, color: 0x1f6fd6, engine: { cylinders: 2, character: 0.75 },
    blurb: '13 HP. Faster, grippier, less forgiving.',
  },
  twin: {
    ...RENTAL, id: 'twin', name: 'Super Twin', hp: 12, seats: 2,
    mass: 265, wheelbase: 1.3, track: 1.25, cgFront: 0.55, cgHeight: 0.32,
    topSpeed: 60 / 3.6, mu: 1.469, brakeG: 0.7, cdA: 0.75, crr: 0.024,
    maxSteerDeg: 22, length: 2.25, width: 1.45, color: 0xf2a516,
    blurb: '12 HP two-seater. Heavy and lazy on turn-in.',
    engine: { cylinders: 2, character: 0.3 },
  },
  sk4t: {
    ...SPRINT, id: 'sk4t', name: '4T Superkart', hp: 15, line: 'sk4t', mass: 162, topSpeed: 88 / 3.6, mu: 2.2, brakeG: 0.95, color: 0x4b3fc4, maxRpm: 9500,
    engine: { cylinders: 2, character: 0.8 }, blurb: '15 HP four-stroke racing chassis. No bumpers: keep it clean.',
  },
  sk4tplus: {
    ...SPRINT, id: 'sk4tplus', name: '4T Superkart Plus', hp: 17, line: 'sk4t', mass: 163, topSpeed: 93 / 3.6, mu: 2.27, brakeG: 0.97, color: 0x7fd21f, maxRpm: 10000,
    engine: { cylinders: 2, character: 0.88 }, blurb: '17 HP four-stroke racing chassis.',
  },
  gp125: {
    ...SPRINT, id: 'gp125', name: '125 GP Superkart', hp: 32, line: 'gp125', mass: 165, topSpeed: 118 / 3.6, mu: 2.85, brakeG: 1.05, color: 0xe8348a, maxRpm: 14000,
    engine: { cylinders: 2, character: 1 }, blurb: '32 HP two-stroke. Twice the power of anything above: for experienced drivers.',
  },
  senior125: {
    ...SPRINT, id: 'senior125', name: '125 Senior', hp: 30, line: 'gp125', mass: 162, topSpeed: 115 / 3.6, mu: 2.85, brakeG: 1.05, color: 0xd9541e, maxRpm: 13500,
    engine: { cylinders: 2, character: 0.95 }, blurb: '30 HP two-stroke, professional rental.',
  },
  dd125: {
    ...SPRINT, id: 'dd125', name: '125 Direct Drive', hp: 34, line: 'gp125', mass: 175, topSpeed: 122 / 3.6, mu: 2.87, brakeG: 1.12, color: 0x4a1a78, maxRpm: 12500,
    engine: { cylinders: 2, character: 0.97 }, blurb: '34 HP two-stroke, professional rental. Heavier, with the strongest brakes.',
  },
};

export const KART_IDS = Object.keys(KART_SPECS);
export const powerText = (s) => s.powerLabel || `${s.hp} HP`;
// The kart to use on a track: the wanted one if it is offered there, else the track's first.
export const kartFor = (track, id) => (track.karts.includes(id) ? id : track.karts[0]);
