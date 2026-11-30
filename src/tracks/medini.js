// RUD Karting Medini (full 874 m layout), traced from the published circuit map.
// Coordinates are pixel positions on reference/medini-874-map.webp (x right, y down),
// listed clockwise starting at the start/finish line. The track builder scales the
// closed spline so its centreline length equals `lengthM`.
export default {
  id: 'medini',
  name: 'Medini',
  fullName: 'Medini Full Circuit',
  location: 'Iskandar Puteri, Johor',
  lengthM: 874,
  widthM: 7,
  direction: 'clockwise',
  indoor: false,
  // Karts on the venue's price list, and Pro AI target laps (s). 59.7 comes from a published
  // video title (kart class assumed to be Stage 2); the other two are estimates.
  karts: ['stage2', 'ultra', 'twin'],
  targets: { stage2: 59.7, ultra: 55.0, twin: 63.0 },
  points: [
    [1025, 1012], [940, 1012], [870, 1010], [825, 997], [800, 970], [786, 930],
    [776, 880], [758, 846], [725, 832], [660, 836], [585, 840], [548, 830],
    [526, 800], [528, 765], [556, 738], [610, 722], [660, 708], [688, 684],
    [690, 648], [668, 622], [630, 610], [578, 594], [535, 570], [510, 535],
    [508, 490], [528, 443], [560, 390], [592, 335], [622, 310], [655, 306],
    [683, 322], [696, 356], [695, 420], [693, 480], [694, 535], [715, 572],
    [770, 650], [840, 750], [900, 838], [950, 888], [1030, 910], [1100, 892],
    [1155, 848], [1180, 785], [1172, 718], [1135, 668], [1080, 638], [1000, 632],
    [910, 630], [870, 612], [845, 575], [810, 505], [775, 432], [745, 375],
    [738, 330], [760, 296], [800, 285], [840, 300], [870, 340], [910, 410],
    [955, 480], [992, 535], [1030, 557], [1100, 564], [1160, 572], [1190, 560],
    [1198, 520], [1200, 440], [1198, 380], [1182, 352], [1150, 348], [1060, 350],
    [985, 352], [950, 345], [924, 320], [918, 285], [935, 258], [975, 243],
    [1040, 236], [1120, 224], [1200, 212], [1255, 208], [1290, 228], [1302, 270],
    [1298, 360], [1292, 480], [1285, 620], [1278, 760], [1270, 880], [1258, 950],
    [1228, 993], [1170, 1010], [1100, 1012],
  ],
  // Corner labels: position on the map (x, y) is matched to the nearest centreline point.
  corners: [
    { n: 1, at: [800, 975], name: 'T1', tip: 'Long left. Brake late, carry speed onto the short run to T2.' },
    { n: 2, at: [765, 850], name: 'T2', tip: 'Left kink into the T3 hairpin. Stay right to open the hairpin.' },
    { n: 3, at: [530, 790], name: 'T3', tip: 'Slowest corner. Brake hard, late apex, rotate the kart early.' },
    { n: 4, at: [690, 660], name: 'T4', tip: 'Right-hander. Use the kerb, keep the kart straight on exit.' },
    { n: 5, at: [510, 510], name: 'T5', tip: 'Fast right sweeper. Light lift only.' },
    { n: 6, at: [650, 305], name: 'T6', tip: 'Tight right hairpin. Wide entry, late apex.' },
    { n: 7, at: [694, 535], name: 'T7', tip: 'Left flick onto the long diagonal. Full throttle early.' },
    { n: 8, at: [1170, 760], name: 'T8', tip: 'Long left loop. Patience: hold a tight line, power out.' },
    { n: 9, at: [855, 590], name: 'T9', tip: 'Right turn onto the uphill-looking diagonal. Do not run wide.' },
    { n: 10, at: [770, 292], name: 'T10', tip: 'Right hairpin. Brake in a straight line.' },
    { n: 11, at: [1000, 540], name: 'T11', tip: 'Left onto the short straight. Exit speed matters.' },
    { n: 12, at: [1192, 560], name: 'T12', tip: 'Left, tightening. Turn in late.' },
    { n: 13, at: [1185, 352], name: 'T13', tip: 'Left onto the short straight to T14.' },
    { n: 14, at: [920, 300], name: 'T14', tip: 'Right hairpin. Get it rotated, then full power to T15.' },
    { n: 15, at: [1295, 235], name: 'T15', tip: 'Right onto the back straight. Flat out to T16.' },
    { n: 16, at: [1240, 980], name: 'T16', tip: 'Fast right onto the main straight. Use all the road.' },
  ],
  // DRS / push-to-pass zones from the map, as start/end positions on the map.
  drs: [
    { from: [720, 580], to: [940, 860] },
    { from: [900, 380], to: [990, 520] },
    { from: [1300, 280], to: [1270, 880] },
  ],
  // Pit / paddock building, inside the infield near the main straight.
  pit: { at: [1050, 1040], side: 'outside' },
  scenery: { theme: 'tropical-outdoor', skyline: true },
};
