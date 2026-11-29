// Venue dressing modelled on the real outdoor rental-kart site at Medini (aerial and
// visitor photos): a dry sandy infield with a small muddy pond, an industrial café
// (grey corrugated-metal walls, blue roof, glass front) with a rooftop viewing deck,
// umbrellas and oil-drum tables, a green-roofed kart canopy, a car park and road outside,
// Norfolk pines, orange street lights, spectators, flags and a start gantry, with low hills
// on the horizon. Everything is procedural and instanced to stay cheap.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as TX from './textures.js';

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
    obj.rotation.y = -p.heading + (face ? (out < 0 ? Math.PI : 0) : 0);
    g.add(obj);
    return p;
  };
  const cafe = buildCafe(night, opts.signText || 'KART CIRCUIT', r);
  place(cafe, -30, 16);
  const canopy = buildCanopy(r);
  place(canopy, -72, 12);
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
  g.add(buildSpectators(track, r, out, hw + clr0 + 2.6, clearOf));

  // ---- Flags at the start line ----
  g.add(buildFlags(track, out, hw + clr0 + 1.2, opts.timeUniform));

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

// Industrial café: corrugated-metal box with a blue roof, a glazed front facing the track,
// and a rooftop viewing deck with railings, umbrellas and oil-drum tables.
function buildCafe(night, sign, r) {
  const g = new THREE.Group();
  const corr = TX.corrugated();
  const wall = new THREE.MeshStandardMaterial({ map: corr.map, normalMap: corr.normalMap, color: 0xc4c8cc, metalness: 0.55, roughness: 0.45 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x2f6fb3, metalness: 0.4, roughness: 0.5 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x1d2a33, roughness: 0.05, metalness: 0.2, clearcoat: 1, emissive: 0xffd8a0, emissiveIntensity: 0 });
  night.emissives.push({ mat: glass, on: 0.8 });
  const W = 28, D = 12, H = 6;
  const body = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), wall);
  body.position.y = H / 2; body.castShadow = body.receiveShadow = true; g.add(body);
  // Pitched blue roof over the back half; flat deck over the front half.
  const roof = new THREE.Mesh(new THREE.BoxGeometry(W + 0.6, 0.25, D / 2 + 0.6), roofMat);
  roof.position.set(0, H + 1.0, -D / 4); roof.rotation.x = 0.18; roof.castShadow = true; g.add(roof);
  const deck = new THREE.Mesh(new THREE.BoxGeometry(W, 0.2, D / 2), new THREE.MeshStandardMaterial({ color: 0x8a7a66, roughness: 0.8 }));
  deck.position.set(0, H + 0.1, D / 4); deck.receiveShadow = true; g.add(deck);
  // Glass front facing the track (+z local) on the ground floor.
  const front = new THREE.Mesh(new THREE.BoxGeometry(W - 4, H - 1.6, 0.15), glass);
  front.position.set(0, (H - 1.6) / 2 + 0.3, D / 2 + 0.02); g.add(front);
  // Railing around the deck.
  const railMat = new THREE.MeshStandardMaterial({ color: 0xe8e8e8, metalness: 0.5, roughness: 0.4 });
  const rail = new THREE.Mesh(new THREE.BoxGeometry(W, 0.05, 0.05), railMat); rail.position.set(0, H + 1.1, D / 2); g.add(rail);
  const glassRail = new THREE.Mesh(new THREE.BoxGeometry(W, 0.9, 0.03), new THREE.MeshPhysicalMaterial({ color: 0xaad4e6, transparent: true, opacity: 0.25, roughness: 0.05 }));
  glassRail.position.set(0, H + 0.65, D / 2); g.add(glassRail);
  // Umbrellas and oil-drum tables on the deck.
  const drumMat = new THREE.MeshStandardMaterial({ color: 0xf2f2f0, metalness: 0.3, roughness: 0.5 });
  const canvasMat = new THREE.MeshStandardMaterial({ color: 0xe9e2d0, roughness: 0.9, side: THREE.DoubleSide });
  for (let k = 0; k < 5; k++) {
    const x = -11 + k * 5.5, z = D / 4 + 0.6;
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.9, 14), drumMat); drum.position.set(x, H + 0.65, z); g.add(drum);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.4, 6), railMat); pole.position.set(x, H + 1.4, z); g.add(pole);
    const top = new THREE.Mesh(new THREE.ConeGeometry(1.6, 0.5, 8, 1, true), canvasMat); top.position.set(x, H + 2.6, z); top.castShadow = true; g.add(top);
  }
  // Sign on the parapet.
  const tex = TX.textPanel(sign, { bg: '#11151a', accent: '#2f6fb3' });
  const signMat = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.1 });
  night.emissives.push({ mat: signMat, on: 1.3, off: 0.1 });
  const s = new THREE.Mesh(new THREE.PlaneGeometry(10, 2.2), signMat); s.position.set(0, H - 1.0, D / 2 + 0.1); g.add(s);
  void r;
  return g;
}

// Green-roofed steel canopy sheltering parked rental karts.
function buildCanopy(r) {
  const g = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: 0xb8bec4, metalness: 0.8, roughness: 0.35 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x2f8a55, roughness: 0.6, metalness: 0.2, side: THREE.DoubleSide });
  for (let x = -12; x <= 12; x += 6) for (const z of [-4, 4]) {
    const c = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 4.5, 8), steel);
    c.position.set(x, 2.25, z); c.castShadow = true; g.add(c);
  }
  const roof = new THREE.Mesh(new THREE.BoxGeometry(26, 0.15, 10), roofMat);
  roof.position.y = 4.6; roof.castShadow = true; roof.receiveShadow = true; g.add(roof);
  // Parked karts: simple bodies in a row, livery-ish colours.
  const cols = [0xf1f3f6, 0x1d2b4f, 0xd62828, 0xc6ef2a, 0x1f5fbf];
  const bodyGeo = new THREE.BoxGeometry(1.9, 0.3, 1.4);
  const seatGeo = new THREE.BoxGeometry(0.4, 0.5, 0.45);
  const geos = [];
  for (let k = 0; k < 8; k++) {
    const b = bodyGeo.clone(); b.translate(-10.5 + k * 3, 0.25, 2); geos.push(b);
    const s = seatGeo.clone(); s.translate(-10.8 + k * 3, 0.6, 2); geos.push(s);
  }
  const m = new THREE.Mesh(mergeGeometries(geos), new THREE.MeshStandardMaterial({ color: cols[Math.floor(r() * cols.length)], roughness: 0.5 }));
  m.castShadow = true; g.add(m);
  return g;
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
    if (!clearOf(x, z, 12)) continue;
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
function buildSpectators(track, r, out, off, clearOf) {
  const body = new THREE.CapsuleGeometry(0.22, 0.85, 3, 8); body.translate(0, 0.75, 0);
  const head = new THREE.SphereGeometry(0.14, 10, 8); head.translate(0, 1.52, 0);
  const geo = mergeGeometries([body, head]);
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.85 });
  const N = 48;
  const ppl = new THREE.InstancedMesh(geo, mat, N);
  const cols = [0xffffff, 0x1d2b4f, 0xd62828, 0x2f8a55, 0xf2a516, 0x333333, 0x7d5ba6, 0x3a86ff];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), col = new THREE.Color();
  let k = 0;
  for (let t = 0; t < N * 2 && k < N; t++) {
    const s = -4 - r() * 70, extra = r() * 2.5;
    const p = track.pointAt(s, out * (off + extra));
    if (!clearOf(p.x, p.z, off - 0.5)) continue;
    v.set(p.x, 0, p.z);
    q.setFromAxisAngle(UP, -p.heading + (out < 0 ? Math.PI / 2 : -Math.PI / 2) + (r() - 0.5) * 0.8);
    m.compose(v, q, one.set(1, 0.9 + r() * 0.2, 1)); ppl.setMatrixAt(k, m);
    ppl.setColorAt(k, col.setHex(cols[Math.floor(r() * cols.length)]));
    k++;
  }
  ppl.count = k;
  ppl.castShadow = true;
  return ppl;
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
