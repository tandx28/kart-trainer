// Kart classes available at RUD Karting Medini (from the venue's published price list:
// Stage 2 10 HP, Ultra Stage 13 HP, Super Twin 12 HP two-seater). Top speeds, masses and
// grip are estimates for rental 4-stroke karts; they are calibrated so the Pro AI laps
// the Medini circuit close to the real reference times.
export const KART_SPECS = {
  stage2: {
    id: 'stage2', name: 'Stage 2', hp: 10, seats: 1,
    mass: 165, wheelbase: 1.05, track: 1.15, cgFront: 0.58, cgHeight: 0.28,
    topSpeed: 64 / 3.6, mu: 1.586, brakeG: 0.8, cdA: 0.55, crr: 0.022,
    maxSteerDeg: 24, length: 1.85, width: 1.35, color: 0xd8262e,
    blurb: '10 HP single-seater. The standard rental kart.',
    engine: { cylinders: 2, character: 0.45 },
  },
  ultra: {
    id: 'ultra', name: 'Ultra Stage', hp: 13, seats: 1,
    mass: 170, wheelbase: 1.06, track: 1.18, cgFront: 0.58, cgHeight: 0.27,
    topSpeed: 73 / 3.6, mu: 1.842, brakeG: 0.88, cdA: 0.55, crr: 0.02,
    maxSteerDeg: 24, length: 1.9, width: 1.38, color: 0x1f6fd6,
    blurb: '13 HP. Faster, grippier, less forgiving.',
    engine: { cylinders: 2, character: 0.75 },
  },
  twin: {
    id: 'twin', name: 'Super Twin', hp: 12, seats: 2,
    mass: 265, wheelbase: 1.3, track: 1.25, cgFront: 0.55, cgHeight: 0.32,
    topSpeed: 60 / 3.6, mu: 1.469, brakeG: 0.7, cdA: 0.75, crr: 0.024,
    maxSteerDeg: 22, length: 2.25, width: 1.45, color: 0xf2a516,
    blurb: '12 HP two-seater. Heavy and lazy on turn-in.',
    engine: { cylinders: 2, character: 0.3 },
  },
};

export const KART_IDS = Object.keys(KART_SPECS);
