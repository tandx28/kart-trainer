// Venue dressing modelled on the real outdoor rental-kart site at Medini (aerial and
// visitor photos): a dry sandy infield with a small muddy pond, an industrial café
// (grey corrugated-metal walls, blue roof, glass front) with a rooftop viewing deck,
// umbrellas and oil-drum tables, a green-roofed kart canopy, a car park and road outside,
// Norfolk pines, orange street lights, spectators, flags and a start gantry, with low hills
// on the horizon. Everything is procedural and instanced to stay cheap.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as TX from './textures.js';
import { Crowd } from './crowd.js';
import { buildKart, mergeStatic } from './kartMesh.js';
import { KART_SPECS } from '../physics/kartSpecs.js';

const UP = new THREE.Vector3(0, 1, 0);

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function convexHull(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

export function buildVenue(track, night, opts = {}) {
  const g = new THREE.Group();
  g.name = 'venue';
  const crowd = new Crowd();
  // local (x, y, z) of a placed object -> world position, and local yaw -> world yaw
  const toW = (obj, x, y, z) => { obj.updateMatrixWorld(true); return obj.localToWorld(new THREE.Vector3(x, y, z)); };
  const shirtCols = [0xffffff, 0x1d2b4f, 0xd62828, 0x2f8a55, 0xf2a516, 0x333333, 0x7d5ba6, 0x3a86ff, 0xe5e5e5, 0xff8fab];
  const shirt = () => shirtCols[Math.floor(r() * shirtCols.length)];
  const r = rng(opts.seed ?? 7);
  const hw = track.halfWidth, n = track.n;
  const distToTrack = (x, z) => {
    let m = Infinity;
    for (let i = 0; i < n; i += 4) m = Math.min(m, (track.x[i] - x) ** 2 + (track.z[i] - z) ** 2);
    return Math.sqrt(m);
  };
  const clearOf = (x, z, need) => distToTrack(x, z) > hw + need;

  // ---- Sandy infield inside the compound (convex hull of the circuit, expanded) ----
  const hullPts = [];
  for (let i = 0; i < n; i += 6) {
    const d = hw + Math.max(track.clearL[i], track.clearR[i]) + 3;
    for (const s of [-1, 1]) hullPts.push([track.x[i] + track.nx[i] * d * s, track.z[i] + track.nz[i] * d * s]);
  }
  const hull = convexHull(hullPts);
  const shape = new THREE.Shape(hull.map(([x, z]) => new THREE.Vector2(x, -z)));
  const infGeo = new THREE.ShapeGeometry(shape, 1);
  infGeo.rotateX(-Math.PI / 2);
  const uv = infGeo.attributes.uv;
  for (let k = 0; k < uv.count; k++) uv.setXY(k, infGeo.attributes.position.getX(k) / 6, infGeo.attributes.position.getZ(k) / 6);
  const dirt = TX.dirt();
  const infield = new THREE.Mesh(infGeo, new THREE.MeshStandardMaterial({ map: dirt.map, normalMap: dirt.normalMap, roughness: 0.97 }));
  infield.position.y = 0.004;
  infield.receiveShadow = true;
  g.add(infield);
  // Perimeter wall of the compound (low concrete) following the hull.
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xb9b4a8, roughness: 0.9 });
  for (let k = 0; k < hull.length; k++) {
    const a = hull[k], b = hull[(k + 1) % hull.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const w = new THREE.Mesh(new THREE.BoxGeometry(len, 0.9, 0.2), wallMat);
    w.position.set((a[0] + b[0]) / 2, 0.45, (a[1] + b[1]) / 2);
    w.rotation.y = -Math.atan2(b[1] - a[1], b[0] - a[0]);
    w.castShadow = true; w.receiveShadow = true;
    g.add(w);
  }

  // ---- Muddy pond at the infield point furthest from the track ----
  let best = null;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of hull) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
  for (let t = 0; t < 400; t++) {
    const x = minX + r() * (maxX - minX), z = minZ + r() * (maxZ - minZ);
    const d = distToTrack(x, z);
    if (!best || d > best.d) best = { x, z, d };
  }
  if (best && best.d > hw + 8 && opts.pond !== false) {
    const pr = Math.min(9, best.d - hw - 5);
    const pond = new THREE.Mesh(new THREE.CircleGeometry(pr, 40), new THREE.MeshPhysicalMaterial({ color: 0x5a4e36, roughness: 0.35, metalness: 0, clearcoat: 0.25, clearcoatRoughness: 0.4 }));
    pond.rotation.x = -Math.PI / 2; pond.position.set(best.x, 0.012, best.z); pond.scale.set(1, 0.75, 1);
    g.add(pond);
    const rim = new THREE.Mesh(new THREE.RingGeometry(pr, pr + 1.4, 40), new THREE.MeshStandardMaterial({ color: 0x5e5240, roughness: 1 }));
    rim.rotation.x = -Math.PI / 2; rim.position.set(best.x, 0.008, best.z); rim.scale.set(1, 0.75, 1);
    g.add(rim);
  }

  // ---- Buildings on the outside of the main straight ----
  const out = track.clearL[0] >= track.clearR[0] ? -1 : 1;
  const clr0 = out < 0 ? track.clearL[0] : track.clearR[0];
  const place = (obj, s, off, face = true) => {
    const p = track.pointAt(s, out * (hw + clr0 + off));
    obj.position.set(p.x, 0, p.z);
    // Local +z = right of travel; buildings face the track with their +z front.
    obj.rotation.y = -p.heading + (face ? (out > 0 ? Math.PI : 0) : 0);
    g.add(obj);
    return p;
  };
  const cafe = buildCafe(night, opts.signText || 'KART CIRCUIT', r);
  const cafeP = place(cafe, -30, 16);
  {
    const H = 7.2, deckY = H + 0.2, cy = cafe.rotation.y;
    const addL = (x, y, z, opts) => { const w = toW(cafe, x, y, z); crowd.add({ ...opts, x: w.x, z: w.z, y, yaw: (opts.yaw || 0) + cy, path: opts.path?.map(([px, pz]) => { const q = toW(cafe, px, 0, pz); return [q.x, q.z]; }) }); };
    for (let k = 0; k < 6; k++) {
      const x = -12.5 + k * 5, z = 4.3;
      addL(x - 0.7, deckY, z, { kind: k % 2 ? 'eat' : 'sit', yaw: Math.PI / 2, color: shirt() });
      addL(x + 0.7, deckY, z, { kind: 'eat', yaw: -Math.PI / 2, color: shirt() });
    }
    for (let k = 0; k < 8; k++) addL(-13 + k * 3.6 + r(), deckY, 6.5, { kind: k % 3 === 0 ? 'phone' : 'cheer', yaw: 0, color: shirt() });
    // Forecourt life: people strolling, a couple chatting by the planters.
    for (let k = 0; k < 4; k++) addL(-12 + k * 6, 0, 9.4 + (k % 2) * 1.6, { kind: 'walk', path: [[-14 + k * 2, 9.4 + (k % 2) * 1.6], [10 + k, 9.4 + (k % 2) * 1.6]], speed: 0.8 + r() * 0.5, color: shirt() });
    addL(-15.6, 0, 11.3, { kind: 'stand', yaw: 1.2, color: shirt() });
    addL(-14.6, 0, 11.6, { kind: 'stand', yaw: -1.9, color: shirt() });
    // Food truck with awning, menu board and a queue; picnic tables with people eating.
    g.add(buildFoodCourt(cafe, night, crowd, addL, shirt, r));
  }
  // Keep trees out of building footprints, the paddock and the car park.
  const zone = (s, off, rad) => { const q = track.pointAt(s, out * (hw + clr0 + off)); return { x: q.x, z: q.z, r: rad }; };
  track.noTreeZones = [zone(-30, 16, 24), zone(-88, 9, 30), zone(-40, 40, 42), zone(-90, 30, 25)];
  void cafeP;
  // Kart staging / pit area beside the straight, past the clubhouse.
  const paddock = buildPaddock(night, r, KART_SPECS, hw, track.def);
  place(paddock, -88, 1.4, false);
  if (out < 0) paddock.rotation.y += Math.PI;
  for (const p of paddock.userData.people) {
    const w = toW(paddock, p.x, p.y || 0, p.z);
    const path = p.path?.map(([px, pz]) => { const q = toW(paddock, px, 0, pz); return [q.x, q.z]; });
    crowd.add({ ...p, x: w.x, z: w.z, y: p.y || 0, yaw: (p.yaw || 0) + paddock.rotation.y, path });
  }
  paddock.updateMatrixWorld(true);
  // Physics uses the track model's own copy of these (track.obstacles); check they agree.
  if (import.meta.env?.DEV) paddock.userData.obstacles.forEach((o, k) => {
    const v = paddock.localToWorld(new THREE.Vector3(o.x, 0, o.z)), q = track.obstacles[k];
    if (!q || Math.hypot(q.x - v.x, q.z - v.z) > 1e-6) console.error('paddock obstacles out of step with trackModel', k);
  });
  if (track.pit) g.add(buildPitRamps(track));
  const gantry = buildGantry(night, hw);
  const gp = track.pointAt(0, 0);
  gantry.position.set(gp.x, 0, gp.z); gantry.rotation.y = -gp.heading;
  g.add(gantry);

  // ---- Car park + road outside the compound, with street lights and cars ----
  const lotMat = new THREE.MeshStandardMaterial({ color: 0x3a3c40, roughness: 0.95 });
  const lot = new THREE.Mesh(new THREE.PlaneGeometry(70, 26), lotMat);
  lot.rotation.x = -Math.PI / 2; lot.receiveShadow = true;
  const lp = track.pointAt(-40, out * (hw + clr0 + 40));
  if (clearOf(lp.x, lp.z, 18)) {
    lot.position.set(lp.x, 0.006, lp.z); lot.rotation.z = -lp.heading;
    g.add(lot);
    // Parking bay lines.
    const lineMat = new THREE.MeshBasicMaterial({ color: 0xdedede });
    const bays = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.12, 5), lineMat, 30);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    for (let k = 0; k < 30; k++) {
      const along = -33 + (k % 15) * 4.6, row = k < 15 ? -8 : 8;
      const c = Math.cos(lp.heading), sn = Math.sin(lp.heading);
      v.set(lp.x + c * along - sn * row, 0.01, lp.z + sn * along + c * row);
      e.set(-Math.PI / 2, 0, -lp.heading + Math.PI / 2); q.setFromEuler(e);
      m.compose(v, q, one); bays.setMatrixAt(k, m);
    }
    g.add(bays);
    g.add(buildCars(lp, r, 22));
  }
  // Road beyond the car park.
  const rp = track.pointAt(-40, out * (hw + clr0 + 62));
  const road = new THREE.Mesh(new THREE.PlaneGeometry(500, 12), new THREE.MeshStandardMaterial({ color: 0x2f3134, roughness: 0.9 }));
  road.rotation.x = -Math.PI / 2; road.rotation.z = -rp.heading; road.position.set(rp.x, 0.005, rp.z); road.receiveShadow = true;
  g.add(road);
  const dash = new THREE.InstancedMesh(new THREE.PlaneGeometry(3, 0.15), new THREE.MeshBasicMaterial({ color: 0xe8e8e0 }), 60);
  const lampMat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xffa040, emissiveIntensity: 0 });
  night.emissives.push({ mat: lampMat, on: 4 });
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x6d7278, metalness: 0.6, roughness: 0.5 });
  {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    const c = Math.cos(rp.heading), sn = Math.sin(rp.heading);
    for (let k = 0; k < 60; k++) {
      const along = -240 + k * 8;
      v.set(rp.x + c * along, 0.01, rp.z + sn * along);
      e.set(-Math.PI / 2, 0, -rp.heading); q.setFromEuler(e);
      m.compose(v, q, one); dash.setMatrixAt(k, m);
    }
    g.add(dash);
    for (let k = 0; k < 12; k++) {
      const along = -220 + k * 40, side = 7;
      const x = rp.x + c * along - sn * side * out, z = rp.z + sn * along + c * side * out;
      if (!clearOf(x, z, 6)) continue;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 9, 8), poleMat);
      pole.position.set(x, 4.5, z); pole.castShadow = true; g.add(pole);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.18, 0.35), lampMat);
      lamp.position.set(x + sn * out * 0.8, 9, z - c * out * 0.8); g.add(lamp);
    }
    // Cars travelling the road (static snapshot) for life at a distance.
    const roadCars = { x: rp.x, z: rp.z, heading: rp.heading };
    g.add(buildCars(roadCars, r, 10, true));
  }

  // ---- Norfolk pines (as at the café) and shrubs ----
  g.add(buildPines(track, r, clearOf, hull));

  // ---- Spectators along the fence by the main straight and on the café deck ----
  addSpectators(crowd, track, r, out, hw + clr0 + 2.6, clearOf, shirt);

  // ---- Flags at the start line ----
  g.add(buildFlags(track, out, hw + clr0 + 1.2, opts.timeUniform));

  g.add(crowd.build());
  g.userData.crowd = crowd;

  // ---- Low hills on the horizon ----
  const hillMat = new THREE.MeshStandardMaterial({ color: 0x4d6146, roughness: 1, flatShading: true });
  let cx = 0, cz = 0;
  for (let i = 0; i < n; i++) { cx += track.x[i]; cz += track.z[i]; }
  cx /= n; cz /= n;
  for (let k = 0; k < 14; k++) {
    const a = (k / 14) * Math.PI * 2 + r() * 0.3, d = 900 + r() * 300;
    const hill = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), hillMat);
    hill.scale.set(160 + r() * 200, 30 + r() * 60, 120 + r() * 120);
    hill.position.set(cx + Math.cos(a) * d, -2, cz + Math.sin(a) * d);
    hill.rotation.y = r() * 3;
    g.add(hill);
  }
  return g;
}

// ---------------------------------------------------------------------------------------
// Clubhouse: two-storey industrial building (grey corrugated cladding, blue pitched roof
// with overhang and ridge cap), a mullioned glass café front facing the track, entrance
// canopy and doors, roller-shutter kart workshop with lit interior, AC units and downpipes,
// an external stair to a rooftop viewing deck (timber floor, glass balustrade, umbrellas,
// oil-drum tables and stools, string lights), and a gravel forecourt with pine planters,
// benches and queue stanchions.
function buildCafe(night, sign, r) {
  const g = new THREE.Group();
  const corr = TX.corrugated();
  const wall = new THREE.MeshStandardMaterial({ map: corr.map, normalMap: corr.normalMap, color: 0xc4c8cc, metalness: 0.55, roughness: 0.45 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x2b2e33, metalness: 0.6, roughness: 0.4 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x2f6fb3, metalness: 0.45, roughness: 0.45 });
  const white = new THREE.MeshStandardMaterial({ color: 0xf0f0ec, roughness: 0.6 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x1b2730, roughness: 0.04, metalness: 0.25, clearcoat: 1, emissive: 0xffd9a8, emissiveIntensity: 0 });
  night.emissives.push({ mat: glass, on: 0.9 });
  const add = (geo, mat, x, y, z, ry = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = true; m.receiveShadow = true; g.add(m); return m; };
  const W = 30, D = 14, H = 7.2;
  // Main hall and a lower workshop wing.
  add(new THREE.BoxGeometry(W, H, D), wall, 0, H / 2, 0);
  add(new THREE.BoxGeometry(12, 4.6, 10), wall, -W / 2 - 6, 2.3, -1);
  // Pitched blue roof (two slopes) with overhang and ridge cap over the back half of the hall.
  for (const s of [-1, 1]) {
    const slope = add(new THREE.BoxGeometry(W + 1.2, 0.18, 4.4), roofMat, 0, H + 0.95, -D / 4 + s * 2.0);
    slope.rotation.x = s * 0.28;
  }
  add(new THREE.BoxGeometry(W + 1.4, 0.25, 0.35), trim, 0, H + 1.55, -D / 4);
  add(new THREE.BoxGeometry(13, 0.18, 11), roofMat, -W / 2 - 6, 4.75, -1);
  // Glazed café front (ground floor) with mullions; upper-floor ribbon window.
  add(new THREE.BoxGeometry(W - 6, 3.4, 0.12), glass, 2, 1.9, D / 2 + 0.03);
  for (let k = 0; k <= 8; k++) add(new THREE.BoxGeometry(0.1, 3.5, 0.18), trim, -10 + k * 3, 1.9, D / 2 + 0.06);
  add(new THREE.BoxGeometry(W - 6, 0.12, 0.2), trim, 2, 3.65, D / 2 + 0.06);
  add(new THREE.BoxGeometry(W - 4, 1.1, 0.12), glass, 0, 5.4, D / 2 + 0.03);
  // Entrance canopy and doors.
  add(new THREE.BoxGeometry(6, 0.22, 2.6), white, -11, 3.9, D / 2 + 1.3);
  for (const x of [-13.6, -8.4]) add(new THREE.CylinderGeometry(0.08, 0.08, 3.9, 10), trim, x, 1.95, D / 2 + 2.4);
  add(new THREE.BoxGeometry(2.2, 2.6, 0.1), glass, -11, 1.3, D / 2 + 0.05);
  // Façade sign (generic text, no third-party branding).
  const tex = TX.textPanel(sign, { bg: '#11151a', accent: '#2f6fb3' });
  const signMat = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.1 });
  night.emissives.push({ mat: signMat, on: 1.4, off: 0.1 });
  add(new THREE.PlaneGeometry(11, 2.2), signMat, 6, 4.6, D / 2 + 0.12);
  // Workshop roller shutter (half open) with a lit interior and a tool wall.
  const shutter = new THREE.MeshStandardMaterial({ map: corr.map, color: 0x9aa0a6, metalness: 0.6, roughness: 0.5 });
  add(new THREE.BoxGeometry(5, 1.6, 0.1), shutter, -W / 2 - 6, 3.4, 4.05);
  const interior = new THREE.MeshStandardMaterial({ color: 0x2a2d31, emissive: 0xfff0d8, emissiveIntensity: 0.15 });
  night.emissives.push({ mat: interior, on: 0.7, off: 0.15 });
  add(new THREE.BoxGeometry(4.8, 2.6, 0.05), interior, -W / 2 - 6, 1.3, 3.98);
  // AC units and downpipes on the side wall.
  const acMat = new THREE.MeshStandardMaterial({ color: 0xe8e8e8, roughness: 0.5 });
  for (let k = 0; k < 3; k++) add(new THREE.BoxGeometry(0.9, 0.7, 0.35), acMat, W / 2 + 0.2, 1.2 + k * 0.0, -4 + k * 3, Math.PI / 2);
  for (const x of [-W / 2 + 0.3, W / 2 - 0.3]) add(new THREE.CylinderGeometry(0.07, 0.07, H, 8), trim, x, H / 2, D / 2 + 0.1);
  // Rooftop viewing deck over the front half: timber floor, glass balustrade, furniture.
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x8a6e52, roughness: 0.8 });
  add(new THREE.BoxGeometry(W, 0.2, D / 2), deckMat, 0, H + 0.1, D / 4);
  const balMat = new THREE.MeshPhysicalMaterial({ color: 0xaad4e6, transparent: true, opacity: 0.22, roughness: 0.05 });
  add(new THREE.BoxGeometry(W, 1.0, 0.04), balMat, 0, H + 0.7, D / 2 - 0.05);
  add(new THREE.BoxGeometry(W, 0.06, 0.08), trim, 0, H + 1.22, D / 2 - 0.05);
  for (const s of [-1, 1]) add(new THREE.BoxGeometry(0.04, 1.0, D / 2), balMat, s * (W / 2 - 0.05), H + 0.7, D / 4);
  const drumMat = new THREE.MeshStandardMaterial({ color: 0xf4f4f2, metalness: 0.35, roughness: 0.45 });
  const canvasMat = new THREE.MeshStandardMaterial({ color: 0xece5d4, roughness: 0.9, side: THREE.DoubleSide });
  const stoolMat = new THREE.MeshStandardMaterial({ color: 0x8b5a3c, roughness: 0.6 });
  for (let k = 0; k < 6; k++) {
    const x = -12.5 + k * 5, z = D / 4 + 0.8;
    add(new THREE.CylinderGeometry(0.3, 0.3, 0.9, 14), drumMat, x, H + 0.65, z);
    add(new THREE.CylinderGeometry(0.42, 0.42, 0.04, 16), stoolMat, x, H + 1.12, z);
    for (const sx of [-0.7, 0.7]) add(new THREE.CylinderGeometry(0.18, 0.15, 0.7, 10), stoolMat, x + sx, H + 0.55, z);
    add(new THREE.CylinderGeometry(0.03, 0.03, 2.4, 6), trim, x, H + 1.4, z - 0.1);
    add(new THREE.ConeGeometry(1.7, 0.5, 8, 1, true), canvasMat, x, H + 2.6, z - 0.1);
  }
  // String lights across the deck (glow at night).
  const bulbMat = new THREE.MeshStandardMaterial({ color: 0x333333, emissive: 0xffd28a, emissiveIntensity: 0 });
  night.emissives.push({ mat: bulbMat, on: 3 });
  const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.06, 6, 4), bulbMat, 60);
  const m4 = new THREE.Matrix4();
  for (let k = 0; k < 60; k++) { const t = k / 59; m4.makeTranslation(-W / 2 + t * W, H + 3.2 - Math.sin(t * Math.PI * 6) ** 2 * 0.35, D / 2 - 0.4); bulbs.setMatrixAt(k, m4); }
  g.add(bulbs);
  // External stair from the forecourt to the deck.
  for (let k = 0; k < 14; k++) add(new THREE.BoxGeometry(1.4, 0.12, 0.42), trim, W / 2 + 0.9, 0.5 * (k + 1), D / 2 - 0.4 - k * 0.42);
  add(new THREE.BoxGeometry(0.06, 7.2, 0.06), trim, W / 2 + 1.6, 3.6, D / 2 - 3.3);
  // Gravel forecourt with pine planters, benches and queue stanchions.
  const gravel = new THREE.MeshStandardMaterial({ color: 0xcfc9bd, roughness: 1 });
  const fc = add(new THREE.BoxGeometry(W + 4, 0.04, 6), gravel, 0, 0.02, D / 2 + 3);
  fc.castShadow = false;
  const planter = new THREE.MeshStandardMaterial({ color: 0x5e5a55, roughness: 0.9 });
  const needles = new THREE.MeshStandardMaterial({ color: 0x2f5a2c, roughness: 0.9, flatShading: true });
  for (const x of [-15, 14]) {
    add(new THREE.BoxGeometry(1.4, 0.6, 1.4), planter, x, 0.3, D / 2 + 3.2);
    for (let t = 0; t < 5; t++) add(new THREE.ConeGeometry(1.1 - t * 0.18, 0.7, 7), needles, x, 1.6 + t * 0.8, D / 2 + 3.2);
    add(new THREE.CylinderGeometry(0.1, 0.12, 4.5, 6), trim, x, 2.6, D / 2 + 3.2);
  }
  for (const x of [-4, 4]) add(new THREE.BoxGeometry(1.8, 0.45, 0.5), stoolMat, x, 0.25, D / 2 + 4.6);
  for (let k = 0; k < 6; k++) add(new THREE.CylinderGeometry(0.04, 0.06, 1, 8), trim, -2 + k * 1.2, 0.5, D / 2 + 2.2);
  add(new THREE.BoxGeometry(6, 0.06, 0.03), new THREE.MeshStandardMaterial({ color: 0x1d2b4f }), 1, 0.92, D / 2 + 2.2);
  void r;
  return g;
}

// ---------------------------------------------------------------------------------------
// Kart staging / pit area ("kart stopping area"): an asphalt apron beside the main straight
// behind a pit wall with a gated opening, painted lanes and numbered boxes, parked rental
// karts in herringbone rows under a green-roofed shelter, a marshal booth with a pit board
// and flags, a weighing scale, fuel cans, a helmet rack, spare-tyre piles, staff in hi-vis
// vests, and drivers queuing behind railings.
function buildPaddock(night, r, specs, hw, def) {
  const g = new THREE.Group();
  const add = (geo, mat, x, y, z, ry = 0, shadow = true) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = shadow; m.receiveShadow = true; g.add(m); return m; };
  const L = 46, D = 16; // apron along the straight (x) and away from it (z)
  const asphalt = TX.asphalt();
  const apMat = new THREE.MeshStandardMaterial({ map: asphalt.map, normalMap: asphalt.normalMap, roughness: 0.95, color: 0x8c8c8c });
  const apron = add(new THREE.PlaneGeometry(L, D), apMat, 0, 0.012, D / 2, 0, false);
  apron.rotation.x = -Math.PI / 2;
  apron.material.map = asphalt.map.clone(); apron.material.map.repeat.set(L / 1.5, D / 1.5); apron.material.map.needsUpdate = true;
  apron.material.normalMap = null; apron.material.color.set(0xa8a8a8);
  // Pit wall (concrete, red/white top) with a gated opening towards the track.
  const conc = new THREE.MeshStandardMaterial({ color: 0xd9d6cf, roughness: 0.9 });
  const cap = new THREE.MeshStandardMaterial({ color: 0xc8262a, roughness: 0.6 });
  // Pit wall between the track-side tyres and the pit lane; the lane enters/leaves at the
  // ends of the apron (see TrackModel.pit), so the wall stops short of both ends.
  for (const [x0, x1] of [[-15, 15]]) {
    add(new THREE.BoxGeometry(x1 - x0, 1.0, 0.35), conc, (x0 + x1) / 2, 0.5, 0);
    add(new THREE.BoxGeometry(x1 - x0, 0.08, 0.4), cap, (x0 + x1) / 2, 1.04, 0);
  }
  // Lane markings: entry/exit arrows lane and numbered boxes.
  const paint = new THREE.MeshBasicMaterial({ color: 0xf2f2ea });
  const yellow = new THREE.MeshBasicMaterial({ color: 0xffc400 });
  const flat = (w, d, mat, x, z, ry = 0) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat); m.rotation.x = -Math.PI / 2; m.rotation.z = ry; m.position.set(x, 0.02, z); g.add(m); };
  flat(L - 2, 0.15, yellow, 0, 3.2);
  flat(L - 2, 0.15, yellow, 0, 6.2);
  const nboxes = 10;
  for (let k = 0; k < nboxes; k++) {
    const x = -L / 2 + 3 + k * 4.2;
    flat(0.12, 4.6, paint, x - 1.6, 9.2, -0.5);
    flat(0.12, 4.6, paint, x + 1.6, 9.2, -0.5);
    const num = TX.textPanel(String(k + 1), { bg: '#2b2b2b', fg: '#ffffff', accent: '#2b2b2b', w: 128, h: 128, font: 'bold 90px system-ui, sans-serif' });
    const nm = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), new THREE.MeshBasicMaterial({ map: num, transparent: true }));
    nm.rotation.x = -Math.PI / 2; nm.position.set(x, 0.021, 11.9); g.add(nm);
  }
  // Parked rental karts (driverless) in herringbone boxes; merged per material.
  const karts = new THREE.Group();
  // The karts this venue offers, its main class most often.
  const ids = def.karts.filter((id) => !def.soon?.includes(id));
  for (let k = 0; k < 8; k++) {
    const id = k % 2 === 0 ? ids[0] : ids[((k - 1) / 2) % ids.length], spec = specs[id];
    const kart = buildKart(spec, { number: 11 + k, driver: false, livery: def.liveries?.[id] });
    kart.traverse((o) => { o.userData.dynamic = false; });
    kart.position.set(-L / 2 + 3 + k * 4.2, 0, 9.2);
    kart.rotation.y = -Math.PI / 2 - 0.5;
    karts.add(kart);
  }
  mergeStatic(karts);
  karts.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.add(karts);
  // Green-roofed shelter over the boxes.
  const steel = new THREE.MeshStandardMaterial({ color: 0xb8bec4, metalness: 0.8, roughness: 0.35 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x2f8a55, roughness: 0.55, metalness: 0.25, side: THREE.DoubleSide });
  for (let x = -L / 2 + 1; x <= L / 2 - 1; x += 7.5) for (const z of [6.8, 13.2]) add(new THREE.CylinderGeometry(0.12, 0.12, 4.4, 8), steel, x, 2.2, z);
  const roof = add(new THREE.BoxGeometry(L, 0.15, 7.6), roofMat, 0, 4.5, 10);
  roof.rotation.x = -0.05;
  // Marshal booth by the gate with a pit board and flags.
  const booth = new THREE.MeshStandardMaterial({ color: 0xf0f0ec, roughness: 0.6 });
  add(new THREE.BoxGeometry(2.4, 2.4, 1.6), booth, 7, 1.2, 1.2);
  add(new THREE.BoxGeometry(2.8, 0.15, 2.0), cap, 7, 2.5, 1.2);
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x1b2730, roughness: 0.05, emissive: 0xffe0b0, emissiveIntensity: 0 });
  night.emissives.push({ mat: glass, on: 0.8 });
  add(new THREE.BoxGeometry(1.8, 1.0, 0.05), glass, 7, 1.6, 2.02);
  const flagCols = [0x2bd46b, 0xffc400, 0x1d4ed8, 0xd62828, 0xffffff];
  flagCols.forEach((c, k) => add(new THREE.PlaneGeometry(0.6, 0.4), new THREE.MeshStandardMaterial({ color: c, side: THREE.DoubleSide }), 8.3 + (k % 3) * 0.1, 1.4 + k * 0.18, 2.1 - k * 0.02, Math.PI / 2, false));
  const board = TX.textPanel('PIT IN · SLOW', { bg: '#111', accent: '#ffc400', w: 512, h: 160, font: 'bold 80px system-ui, sans-serif' });
  add(new THREE.PlaneGeometry(2.4, 0.75), new THREE.MeshBasicMaterial({ map: board }), -7, 1.9, -0.25, Math.PI);
  add(new THREE.CylinderGeometry(0.05, 0.05, 1.6, 6), steel, -7, 0.8, -0.2);
  // Weighing scale, fuel cans, helmet rack, spare tyres.
  add(new THREE.BoxGeometry(2.2, 0.08, 1.6), new THREE.MeshStandardMaterial({ color: 0x5a6068, metalness: 0.7 }), 21, 0.04, 9.4);
  const red = new THREE.MeshStandardMaterial({ color: 0xc8262a, roughness: 0.5 });
  for (let k = 0; k < 4; k++) add(new THREE.BoxGeometry(0.3, 0.45, 0.2), red, 19 + k * 0.4, 0.23, 14.6);
  const rack = add(new THREE.BoxGeometry(3, 1.8, 0.5), steel, -18, 0.9, 14.7);
  rack.material = new THREE.MeshStandardMaterial({ color: 0x4a4f55, metalness: 0.6 });
  const helmetCols = [0xffffff, 0xd62828, 0x1d4ed8, 0xffc400, 0x111111, 0x2bd46b];
  for (let k = 0; k < 12; k++) add(new THREE.SphereGeometry(0.15, 12, 10), new THREE.MeshPhysicalMaterial({ color: helmetCols[k % 6], clearcoat: 1, roughness: 0.25 }), -19.2 + (k % 6) * 0.48, 1.25 + Math.floor(k / 6) * 0.45, 14.35);
  const tyreGeo = new THREE.TorusGeometry(0.18, 0.08, 8, 14); tyreGeo.rotateX(Math.PI / 2);
  const tyreMat = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.9 });
  const tyres = new THREE.InstancedMesh(tyreGeo, tyreMat, 24);
  const m4 = new THREE.Matrix4();
  for (let k = 0; k < 24; k++) { m4.makeTranslation(21.5 - Math.floor(k / 6) * 0.5, 0.08 + (k % 6) * 0.16, 13.5); tyres.setMatrixAt(k, m4); }
  tyres.castShadow = true; g.add(tyres);
  // People (added to the animated crowd once the paddock is placed; see buildVenue).
  g.userData.people = [
    // Staff in hi-vis walking the boxes, a marshal waving at pit exit, one at pit entry.
    ...[[-20, 7.7, 0xffd400], [-6, 7.9, 0xff7a00], [8, 7.6, 0xffd400]].map(([x, z, c], k) => ({ x, z, color: c, kind: 'walk', path: [[x, z], [x + 12, z]], speed: 0.9 + k * 0.15 })),
    { x: 23, z: 1.2, color: 0xff7a00, kind: 'wave', yaw: Math.PI / 2 },
    { x: -23, z: 1.3, color: 0xffd400, kind: 'stand', yaw: -Math.PI / 2 },
    { x: 16, z: 11.6, color: 0xff7a00, kind: 'stand', yaw: 0 },
    // Drivers queuing in suits, chatting; two walking to their karts.
    ...Array.from({ length: 10 }, (_, k) => ({ x: -L / 2 + 2 + k * 1.1, z: 15.3, color: [0x1d2b4f, 0x333333, 0xd62828, 0xffffff, 0x2f8a55][k % 5], kind: k % 3 === 0 ? 'phone' : 'stand', yaw: Math.PI + (k % 2 ? 0.4 : -0.3), scale: 0.92 + (k % 3) * 0.05 })),
    { x: -10, z: 13, color: 0x1d2b4f, kind: 'walk', path: [[-10, 13], [-6, 10.4]], speed: 1 },
    { x: 4, z: 13, color: 0xd62828, kind: 'walk', path: [[4, 13], [8, 10.4]], speed: 1.1 },
  ];
  // Podium with trophies at the far end of the apron, three drivers celebrating on it.
  const podMat = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.5 });
  const num = (t) => TX.textPanel(t, { bg: '#d62828', fg: '#ffffff', accent: '#d62828', w: 128, h: 128, font: 'bold 96px system-ui, sans-serif' });
  [[0, 0.9, '1'], [-1.3, 0.6, '2'], [1.3, 0.4, '3']].forEach(([dx, h, t]) => {
    add(new THREE.BoxGeometry(1.2, h, 1.0), podMat, 27 + dx, h / 2, 5);
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), new THREE.MeshBasicMaterial({ map: num(t) }));
    plate.position.set(27 + dx, h / 2, 5.51); g.add(plate);
  });
  const gold = new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 1, roughness: 0.25 });
  for (const [dx, h] of [[0, 0.9], [-1.3, 0.6], [1.3, 0.4]]) { add(new THREE.CylinderGeometry(0.12, 0.05, 0.3, 12), gold, 27 + dx + 0.35, h + 0.15, 4.75); }
  g.userData.people.push(
    { x: 27, z: 5.0, y: 0.9, color: 0x1d2b4f, kind: 'cheer', yaw: 0 },
    { x: 25.7, z: 5.0, y: 0.6, color: 0x2f8a55, kind: 'cheer', yaw: 0 },
    { x: 28.3, z: 5.0, y: 0.4, color: 0xd62828, kind: 'wave', yaw: 0 },
  );
  add(new THREE.BoxGeometry(14, 0.05, 0.05), steel, -L / 2 + 8, 1.0, 14.6);
  for (let k = 0; k < 8; k++) add(new THREE.CylinderGeometry(0.03, 0.03, 1, 6), steel, -L / 2 + 1 + k * 2, 0.5, 14.6);
  // Solid obstacles for the physics (local coords): parked karts, booth, racks, scale area.
  g.userData.obstacles = [
    ...Array.from({ length: 8 }, (_, k) => ({ x: -L / 2 + 3 + k * 4.2, z: 9.2, r: 1.0 })),
    { x: 7, z: 1.2, r: 1.3 }, { x: -18, z: 14.7, r: 1.4 }, { x: 21, z: 13.5, r: 1.0 }, { x: 20, z: 14.6, r: 0.9 },
  ];
  void hw;
  return g;
}

// Pit entry / exit ramps: asphalt ribbons following TrackModel.pitCentre, with white
// edge lines and PIT IN / PIT OUT markings.
function buildPitRamps(track) {
  const g = new THREE.Group();
  const p = track.pit, hw = track.halfWidth;
  const asphalt = TX.asphalt();
  const mat = new THREE.MeshStandardMaterial({ map: asphalt.map, roughness: 0.95, color: 0x9a9a9a, polygonOffset: true, polygonOffsetFactor: -1 });
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xf2f2ea, polygonOffset: true, polygonOffsetFactor: -2 });
  const ribbon = (s0, s1, half, y, m, offFn) => {
    const pos = [], idx = [];
    const N = Math.ceil((s1 - s0) / 0.5);
    for (let k = 0; k <= N; k++) {
      const rs = s0 + ((s1 - s0) * k) / N;
      const c = offFn(rs);
      for (const e of [-1, 1]) { const pt = track.pointAt(rs, p.out * (c + e * half)); pos.push(pt.x, y, pt.z); }
      if (k < N) { const a = k * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const uv = []; for (let k = 0; k <= N; k++) uv.push(0, k * 0.25, 1, k * 0.25);
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx); geo.computeVertexNormals();
    const nrm = geo.attributes.normal; for (let k = 0; k < nrm.count; k++) nrm.setXYZ(k, 0, 1, 0);
    const mesh = new THREE.Mesh(geo, m); mesh.receiveShadow = true;
    mesh.material.side = THREE.DoubleSide;
    return mesh;
  };
  const centre = (rs) => track.pitCentre(rs) ?? p.laneOff;
  for (const [a, b] of [[p.sEntry0, p.sEntry1 + 2], [p.sLane1 - 2, p.sExit1]]) {
    g.add(ribbon(a, b, p.laneHalf, 0.016, mat, centre));
    for (const e of [-1, 1]) g.add(ribbon(a, b, 0.07, 0.02, lineMat, (rs) => centre(rs) + e * (p.laneHalf - 0.1)));
  }
  // Painted words and signs.
  for (const [rs, txt] of [[p.sEntry0 + 6, 'PIT IN'], [p.sExit1 - 6, 'PIT OUT']]) {
    const tex = TX.textPanel(txt, { bg: '#00000000', fg: '#ffffff', accent: '#00000000', w: 512, h: 160, font: 'bold 110px system-ui, sans-serif' });
    const pt = track.pointAt(rs, p.out * centre(rs));
    const m = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.0), new THREE.MeshBasicMaterial({ map: tex, transparent: true, polygonOffset: true, polygonOffsetFactor: -3 }));
    m.rotation.x = -Math.PI / 2; m.rotation.z = -pt.heading - Math.PI / 2; m.position.set(pt.x, 0.024, pt.z);
    g.add(m);
    const sp = track.pointAt(rs, p.out * (hw + 0.8));
    const boardTex = TX.textPanel(txt + ' →', { bg: '#0d1013', accent: '#ffc400', w: 512, h: 160, font: 'bold 90px system-ui, sans-serif' });
    const board = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.5), new THREE.MeshStandardMaterial({ map: boardTex, side: THREE.DoubleSide }));
    board.position.set(sp.x, 1.0, sp.z); board.rotation.y = -sp.heading - Math.PI / 2;
    g.add(board);
  }
  return g;
}

// Food truck, picnic tables, vending machines and bins beside the clubhouse (cafe-local
// coordinates, attached to the café group).
function buildFoodCourt(cafe, night, crowd, addL, shirt, r) {
  const g = new THREE.Group();
  const add = (geo, mat, x, y, z, ry = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = true; m.receiveShadow = true; g.add(m); return m; };
  const truckMat = new THREE.MeshStandardMaterial({ color: 0xf5f1e6, roughness: 0.5 });
  const accent = new THREE.MeshStandardMaterial({ color: 0xd62828, roughness: 0.5 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.6 });
  const tx = 24, tz = 12;
  add(new THREE.BoxGeometry(5.5, 2.5, 2.3), truckMat, tx, 1.65, tz);
  add(new THREE.BoxGeometry(1.6, 1.8, 2.2), truckMat, tx + 3.4, 1.3, tz);
  add(new THREE.BoxGeometry(5.5, 0.35, 2.32), accent, tx, 0.55, tz);
  for (const [x, zz] of [[-1.8, -1.1], [-1.8, 1.1], [2.6, -1.1], [2.6, 1.1]]) { const w = add(new THREE.CylinderGeometry(0.38, 0.38, 0.25, 14), dark, tx + x, 0.38, tz + zz); w.rotation.x = Math.PI / 2; }
  const lit = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, emissive: 0xffe2b0, emissiveIntensity: 0.2 });
  night.emissives.push({ mat: lit, on: 1.4, off: 0.2 });
  add(new THREE.BoxGeometry(3.2, 1.1, 0.05), lit, tx - 0.4, 2.0, tz - 1.17);
  const awning = add(new THREE.BoxGeometry(3.6, 0.05, 1.2), accent, tx - 0.4, 2.8, tz - 1.7); awning.rotation.x = -0.3;
  const menu = TX.textPanel('SNACKS · DRINKS', { bg: '#111', accent: '#d62828', w: 512, h: 128, font: 'bold 64px system-ui, sans-serif' });
  const mm = new THREE.MeshStandardMaterial({ map: menu, emissive: 0xffffff, emissiveMap: menu, emissiveIntensity: 0.2 });
  night.emissives.push({ mat: mm, on: 1, off: 0.2 });
  const board = new THREE.Mesh(new THREE.PlaneGeometry(3, 0.75), mm); board.position.set(tx - 0.4, 3.25, tz - 1.18); board.rotation.y = Math.PI; g.add(board);
  // Queue at the truck.
  for (let k = 0; k < 4; k++) addL(tx - 1.6 + k * 0.1, 0, tz - 2.3 - k * 0.9, { kind: k === 0 ? 'stand' : k === 2 ? 'phone' : 'stand', yaw: 0, color: shirt() });
  // Picnic tables with diners and food.
  const wood = new THREE.MeshStandardMaterial({ color: 0x8b5a3c, roughness: 0.75 });
  const food = [new THREE.MeshStandardMaterial({ color: 0xd9a441 }), new THREE.MeshStandardMaterial({ color: 0xd62828 }), new THREE.MeshStandardMaterial({ color: 0xf5f5f5 })];
  for (let t = 0; t < 3; t++) {
    const px = 16 + t * 4.2, pz = 17;
    add(new THREE.BoxGeometry(2.2, 0.06, 0.9), wood, px, 0.76, pz);
    for (const s of [-1, 1]) add(new THREE.BoxGeometry(2.2, 0.05, 0.3), wood, px, 0.45, pz + s * 0.75);
    for (const s of [-1, 1]) add(new THREE.BoxGeometry(0.08, 0.76, 1.8), wood, px + s * 0.9, 0.38, pz);
    for (let f = 0; f < 3; f++) add(f === 2 ? new THREE.CylinderGeometry(0.05, 0.05, 0.16, 10) : new THREE.BoxGeometry(0.22, 0.07, 0.16), food[f], px - 0.6 + f * 0.6, 0.83, pz + (f % 2 ? 0.2 : -0.2));
    addL(px - 0.5, -0.2, pz - 0.85, { kind: 'eat', yaw: 0, color: shirt() });
    addL(px + 0.5, -0.2, pz + 0.85, { kind: t === 1 ? 'sit' : 'eat', yaw: Math.PI, color: shirt() });
    if (t !== 2) addL(px + 0.5, -0.2, pz - 0.85, { kind: 'sit', yaw: 0, color: shirt() });
  }
  // Vending machines (lit at night) and bins by the entrance.
  const vend = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, emissive: 0x9fc4ff, emissiveIntensity: 0.1 });
  night.emissives.push({ mat: vend, on: 1.2, off: 0.1 });
  for (let k = 0; k < 2; k++) add(new THREE.BoxGeometry(1.0, 1.9, 0.8), k ? accent : vend, -18 - k * 1.1, 0.95, 8.4);
  const binMat = new THREE.MeshStandardMaterial({ color: 0x2f8a55, roughness: 0.6 });
  for (const x of [-9, 9, 20]) add(new THREE.CylinderGeometry(0.3, 0.26, 0.9, 12), binMat, x, 0.45, 8.6);
  cafe.add(g);
  void r; void crowd;
  return new THREE.Group();
}

// Start/finish gantry with a timing board and start lights.
function buildGantry(night, hw) {
  const g = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: 0x2b2e33, metalness: 0.7, roughness: 0.4 });
  for (const s of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.3, 4.6, 0.3), steel);
    leg.position.set(0, 2.3, s * (hw + 1.6)); leg.castShadow = true; g.add(leg);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.8, hw * 2 + 3.6), steel);
  beam.position.y = 4.8; beam.castShadow = true; g.add(beam);
  const tex = TX.textPanel('START · FINISH', { bg: '#0d1013', accent: '#d62828', w: 1024, h: 160, font: 'bold 96px system-ui, sans-serif' });
  const mat = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.15 });
  night.emissives.push({ mat, on: 1.2, off: 0.15 });
  for (const face of [-1, 1]) {
    const b = new THREE.Mesh(new THREE.PlaneGeometry(hw * 2, 0.7), mat);
    b.position.set(face * 0.26, 4.8, 0); b.rotation.y = face * Math.PI / 2; g.add(b);
  }
  return g;
}

function buildCars(at, r, count, onRoad = false) {
  const body = new THREE.BoxGeometry(4.3, 0.75, 1.8); body.translate(0, 0.65, 0);
  const cabin = new THREE.BoxGeometry(2.3, 0.6, 1.6); cabin.translate(-0.2, 1.3, 0);
  const geo = mergeGeometries([body, cabin]);
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.5 });
  const cars = new THREE.InstancedMesh(geo, mat, count);
  const cols = [0xffffff, 0xd0d0d0, 0x222222, 0x8a1c1c, 0x1c3f8a, 0x9aa0a6, 0xc0c4c8];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), col = new THREE.Color();
  const c = Math.cos(at.heading), s = Math.sin(at.heading);
  for (let k = 0; k < count; k++) {
    let along, side, yaw;
    if (onRoad) { along = -220 + r() * 440; side = r() > 0.5 ? 3 : -3; yaw = -at.heading + (side > 0 ? Math.PI : 0); }
    else { along = -33 + (k % 15) * 4.6 + 2.3; side = k < 15 ? -8 : 8; yaw = -at.heading + Math.PI / 2 + (r() - 0.5) * 0.1; }
    v.set(at.x + c * along - s * side, 0, at.z + s * along + c * side);
    q.setFromAxisAngle(UP, yaw);
    m.compose(v, q, one); cars.setMatrixAt(k, m);
    cars.setColorAt(k, col.setHex(cols[Math.floor(r() * cols.length)]));
  }
  cars.castShadow = true; cars.receiveShadow = true;
  return cars;
}

// Norfolk Island pines: straight trunk with tiered, flattened whorls of branches.
function buildPines(track, r, clearOf, hull) {
  const tiers = [];
  for (let t = 0; t < 6; t++) {
    const c = new THREE.ConeGeometry(1.6 - t * 0.22, 0.9, 7, 1, false);
    c.translate(0, 3 + t * 1.15, 0);
    tiers.push(c);
  }
  const trunk = new THREE.CylinderGeometry(0.12, 0.2, 10, 6); trunk.translate(0, 5, 0);
  const crown = mergeGeometries(tiers);
  const crownMat = new THREE.MeshStandardMaterial({ color: 0x2f5a2c, roughness: 0.9, flatShading: true });
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b5644, roughness: 0.95 });
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of hull) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
  const spots = [];
  for (let t = 0; t < 1200 && spots.length < 55; t++) {
    const x = minX - 40 + r() * (maxX - minX + 80), z = minZ - 40 + r() * (maxZ - minZ + 80);
    if (!clearOf(x, z, 12) || (track.noTreeZones || []).some((zn) => (zn.x - x) ** 2 + (zn.z - z) ** 2 < zn.r * zn.r)) continue;
    spots.push([x, z, 0.8 + r() * 0.6]);
  }
  const g = new THREE.Group();
  const tm = new THREE.InstancedMesh(trunk, trunkMat, spots.length), cm = new THREE.InstancedMesh(crown, crownMat, spots.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  spots.forEach(([x, z, s], k) => {
    q.setFromAxisAngle(UP, r() * 6); v.set(x, 0, z); sc.set(s, s, s);
    m.compose(v, q, sc); tm.setMatrixAt(k, m); cm.setMatrixAt(k, m);
  });
  tm.castShadow = cm.castShadow = true;
  g.add(tm, cm);
  return g;
}

// Simple spectators (body + head) standing behind the fence along the main straight.
// Spectators along the fence by the main straight: most cheer (more when karts pass),
// some film on their phones, some just watch.
function addSpectators(crowd, track, r, out, off, clearOf, shirt) {
  let n = 0;
  for (let t = 0; t < 140 && n < 52; t++) {
    const s = -4 - r() * 58, extra = r() * 2.6;
    const p = track.pointAt(s, out * (off + extra));
    // clearOf(…, need) tests distance > halfWidth + need; spectators stand just behind the fence.
    if (!clearOf(p.x, p.z, off - track.halfWidth - 0.6)) continue;
    const roll = r();
    crowd.add({ x: p.x, z: p.z, yaw: -p.heading + (out < 0 ? Math.PI / 2 : -Math.PI / 2) + (r() - 0.5) * 0.6, color: shirt(), scale: 0.9 + r() * 0.18, kind: roll < 0.6 ? 'cheer' : roll < 0.78 ? 'phone' : 'stand' });
    n++;
  }
}

// Flags on poles by the start line; the cloth waves in the vertex shader.
function buildFlags(track, out, off, timeUniform) {
  const g = new THREE.Group();
  const colors = [0xd62828, 0xffffff, 0x1d2b4f, 0xffc400, 0x2bd46b];
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xdddddd, metalness: 0.6, roughness: 0.4 });
  const uTime = timeUniform || { value: 0 };
  for (let k = 0; k < 5; k++) {
    const p = track.pointAt(-3 - k * 9, out * (off + 2.2));
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 7, 6), poleMat);
    pole.position.set(p.x, 3.5, p.z); g.add(pole);
    const cloth = new THREE.PlaneGeometry(1.6, 1.0, 12, 4); cloth.translate(0.8, 0, 0);
    const mat = new THREE.MeshStandardMaterial({ color: colors[k], side: THREE.DoubleSide, roughness: 0.8 });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = uTime;
      sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\n float wv = position.x / 1.6; transformed.z += sin(position.x * 3.0 - uTime * 6.0 + ' + k.toFixed(1) + ') * 0.18 * wv; transformed.y -= wv * wv * 0.12;');
    };
    const flag = new THREE.Mesh(cloth, mat);
    flag.position.set(p.x, 6.4, p.z); flag.rotation.y = r0(k);
    g.add(flag);
  }
  return g;
}

function r0(k) { return (k * 0.7) % 3; }
