// KL international kart circuit: rhythm sections, technical corners. Direction assumed from OSM node order.
// Geometry: OpenStreetMap way 1553797207 (© OpenStreetMap contributors, ODbL), projected to
// metres (x east, y south). Scaled to 976 m. NOTE: RUD's site lists its KL circuit at
// 1,580 m (December 2026), so this is probably not the full current layout. Corners, start/finish and
// DRS zones are detected automatically from the layout.
export default {
  id: 'kl',
  name: 'KL International',
  fullName: 'KL International Kart Circuit',
  location: 'Kuala Lumpur',
  lengthM: 976,
  widthM: 7,
  direction: 'clockwise',
  indoor: false,
  autoLayout: true,
  // Pro-AI reference times (no published real-world lap times for this layout).
  // Karts on the venue's price list (Basic E is listed there as coming soon).
  karts: ['stage2', 'super', 'stage3', 'basice'],
  soon: ['basice'],
  targets: { stage2: 65.3, super: 63.6, stage3: 61.9, basice: 120.7 },
  targetsAreAI: true,
  points: [
    [-60.46, -13.68], [-59.96, -49.94], [-25.73, -50.92], [-3.85, -51.55], [1.8, -47.12], [2.73, -27.94],
    [-5.05, -25.92], [-23.5, -21.11], [-30.1, -23.83], [-33.45, -28.56], [-38.29, -29.03], [-42.63, -26.85],
    [-39.05, 13.57], [-34.09, 18.71], [-23.98, 20.21], [-15.08, 16.83], [-11.54, 10.07], [-6.72, -6.71],
    [1.59, -10.28], [34.01, -14.59], [39.2, -14.08], [52.28, -12.8], [57.79, -15.35], [60.56, -20.9],
    [59.49, -29.59], [50.98, -37.93], [44.59, -39.69], [39.2, -36.98], [32.48, -30.12], [26.78, -29.85],
    [24.09, -33.88], [23.15, -42.83], [25.23, -46.66], [30.41, -48.24], [55.84, -49.02], [61.71, -45.13],
    [66.41, -40.63], [72.15, -32.75], [74.04, -18.67], [74.32, 2.52], [74.82, 41.53], [71.94, 48.35],
    [64.79, 52.53], [-66.23, 61.67], [-70.96, 59.26], [-73.32, 52.82], [-74.03, 35.29], [-71.22, 32.48],
    [-65.32, 31.77], [-58.96, 35.87], [-52.09, 44.98], [-39.13, 50.84], [19.27, 48.24], [22.83, 44.78],
    [24.92, 39.08], [25.28, 31.11], [22.43, 22.99], [6.73, 8.54], [1.98, 8.18], [-1.07, 11.37],
    [-5.53, 27.56], [-8.96, 31.59], [-13.84, 34.23], [-20.98, 35.26], [-44.67, 31.94], [-50.92, 28.19],
    [-55.4, 22.48], [-59.25, 11.97],
  ],
  scenery: { theme: 'tropical-outdoor', skyline: true },
};
