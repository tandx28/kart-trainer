// Detailed procedural rental kart and driver. Modelled on a modern rental kart: tube
// chassis, full wrap-around plastic bumper ring, shaped nose and side pods, fibreglass
// bucket seat, 4-stroke engine with finned cylinder, air box, muffler, chain and brake
// disc, and lathe-turned wheels. The driver has a proper helmet (shell, chin bar, visor,
// spoiler), suit, gloves and shoes; the arms are a two-bone IK rig whose hands stay on the
// steering wheel as it turns.
//
// Local frame: +X forward, +Y up, +Z right; origin at the CG on the ground.
// Static parts are merged per material to keep draw calls low.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { numberPlate, liveryTexture, checkerPlate, kartTyre } from './textures.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

// Body panels modelled in Blender (tools/blender/build_karts.py) from the same kart specs:
// smooth nose, side pods and rear panel per kart class. Loaded once; until (or unless) they
// arrive, the hand-built panels below are used.
const BLENDER = new Map();
export function loadBlenderBodies(url) {
  return new GLTFLoader().loadAsync(url).then((gltf) => {
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      const [id, part] = o.name.split('__');
      if (!part) return;
      const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
      if (!BLENDER.has(id)) BLENDER.set(id, {});
      BLENDER.get(id)[part] = g;
    });
    return BLENDER.size;
  }).catch(() => 0);
}
export const hasBlenderBodies = () => BLENDER.size > 0;


const V = (x, y, z) => new THREE.Vector3(x, y, z);
const UPV = V(0, 1, 0);

const shared = {};
function mats() {
  if (shared.ready) return shared;
  Object.assign(shared, {
    ready: true,
    tube: new THREE.MeshStandardMaterial({ color: 0x8f969c, metalness: 0.9, roughness: 0.32 }),
    darkMetal: new THREE.MeshStandardMaterial({ color: 0x2b2e33, metalness: 0.8, roughness: 0.42 }),
    alu: new THREE.MeshStandardMaterial({ color: 0xc7ccd2, metalness: 1.0, roughness: 0.22 }),
    plastic: new THREE.MeshPhysicalMaterial({ color: 0x15171a, roughness: 0.55, metalness: 0, clearcoat: 0.25, clearcoatRoughness: 0.6 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x1a1a1b, roughness: 0.9, metalness: 0 }),
    tyre: new THREE.MeshStandardMaterial({ map: kartTyre(), roughness: 0.82, metalness: 0 }),
    engine: new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.65, roughness: 0.48 }),
    engineRed: new THREE.MeshStandardMaterial({ color: 0xb3202a, roughness: 0.45, metalness: 0.2 }),
    exhaust: new THREE.MeshStandardMaterial({ color: 0x6d5a48, metalness: 0.85, roughness: 0.5 }),
    seat: new THREE.MeshPhysicalMaterial({ color: 0x101820, roughness: 0.35, clearcoat: 0.7, clearcoatRoughness: 0.2, side: THREE.DoubleSide }),
    pad: new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.95 }),
    visor: new THREE.MeshPhysicalMaterial({ color: 0x0b0d12, metalness: 0.5, roughness: 0.04, clearcoat: 1, iridescence: 0.6, iridescenceIOR: 1.6 }),
    glove: new THREE.MeshStandardMaterial({ color: 0x1b1c20, roughness: 0.85 }),
    shoe: new THREE.MeshStandardMaterial({ color: 0x0e0e10, roughness: 0.7 }),
    chain: new THREE.MeshStandardMaterial({ color: 0x3a3c40, metalness: 0.9, roughness: 0.5 }),
  });
  for (const m of Object.values(shared)) if (m && m.isMaterial) m.userData.shared = true;
  return shared;
}

function paint(color) {
  return new THREE.MeshPhysicalMaterial({ color, roughness: 0.28, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.08 });
}

// Cylinder between two points (tubes, limbs).
function rod(a, b, r, mat, seg = 10) {
  const len = a.distanceTo(b);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg, 1), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(UPV, b.clone().sub(a).normalize());
  return m;
}

// Smooth bent tube through points.
function bentTube(pts, r, mat) {
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  return new THREE.Mesh(new THREE.TubeGeometry(curve, pts.length * 8, r, 10, false), mat);
}

function roundedRectShape(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

// Full wrap-around rental bumper: a rounded ring extruded upward.
function bumperRing(len, wid, thick, height, mat) {
  const outer = roundedRectShape(len, wid, 0.32);
  const inner = roundedRectShape(len - thick * 2, wid - thick * 2, 0.24);
  outer.holes.push(new THREE.Path(inner.getPoints(24).reverse()));
  const g = new THREE.ExtrudeGeometry(outer, { depth: height, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.018, bevelSegments: 3, curveSegments: 24 });
  g.rotateX(-Math.PI / 2); // shape XY -> XZ, extrude along +Y
  return new THREE.Mesh(g, mat);
}

// Side-profile extrusion (profile in XY, extruded across Z and centred).
function profileExtrude(pts, width, mat, bevel = 0.03) {
  const s = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 4, curveSegments: 16 });
  g.translate(0, 0, -(width - bevel * 2) / 2);
  return new THREE.Mesh(g, mat);
}

function wheel(radius, width, rimMat) {
  const M = mats();
  const g = new THREE.Group();
  // Tyre: rounded shoulders and a flat tread, lathe-turned around the axle.
  const pts = [];
  const rIn = radius * 0.6, wh = width / 2, sh = 0.16 * radius;
  pts.push(new THREE.Vector2(rIn, -wh * 0.9));
  for (let k = 0; k <= 18; k++) {
    const t = k / 18, a = -Math.PI / 2 + t * Math.PI;
    const y = wh * Math.sin(a);
    const edge = Math.max(0, Math.abs(y) - (wh - sh)) / sh; // 0 on tread, 1 at sidewall
    const r = radius - sh * (1 - Math.sqrt(Math.max(0, 1 - edge * edge)));
    pts.push(new THREE.Vector2(Math.max(rIn, r), y));
  }
  pts.push(new THREE.Vector2(rIn, wh * 0.9));
  const tyreGeo = new THREE.LatheGeometry(pts, 40);
  tyreGeo.rotateX(Math.PI / 2);
  g.add(new THREE.Mesh(tyreGeo, M.tyre));
  // Rim: dished lathe profile.
  const rp = [[0.02, -wh * 0.95], [rIn * 0.98, -wh * 0.95], [rIn, -wh * 0.85], [rIn * 0.96, 0], [rIn, wh * 0.85], [rIn * 0.98, wh * 0.95], [rIn * 0.35, wh * 0.6], [0.02, wh * 0.6]]
    .map(([r, y]) => new THREE.Vector2(r, y));
  const rimGeo = new THREE.LatheGeometry(rp, 32);
  rimGeo.rotateX(Math.PI / 2);
  g.add(new THREE.Mesh(rimGeo, rimMat));
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(rIn * 0.28, rIn * 0.28, width * 0.9, 16), M.darkMetal);
  hub.rotation.x = Math.PI / 2; g.add(hub);
  for (let k = 0; k < 3; k++) {
    const sp = new THREE.Mesh(new THREE.BoxGeometry(rIn * 1.7, rIn * 0.22, 0.012), rimMat);
    sp.rotation.z = (k / 3) * Math.PI; sp.position.z = wh * 0.62; g.add(sp);
  }
  const valve = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.02, 6), M.alu);
  valve.position.set(rIn * 0.9, 0, wh * 0.6); valve.rotation.x = Math.PI / 2; g.add(valve);
  mergeStatic(g); // ~4 draw calls per wheel instead of 8
  return g;
}

// Merge all static meshes under `root` per material into single meshes.
export function mergeStatic(root) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const groups = new Map();
  const remove = [];
  root.traverse((o) => {
    if (!o.isMesh || o.userData.dynamic) return;
    let p = o.parent;
    while (p && p !== root) { if (p.userData.dynamic) return; p = p.parent; }
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    for (const n of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(n)) g.deleteAttribute(n);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    const key = o.material.uuid;
    if (!groups.has(key)) groups.set(key, { mat: o.material, geos: [] });
    groups.get(key).geos.push(g);
    remove.push(o);
  });
  remove.forEach((o) => { o.parent.remove(o); o.geometry.dispose(); });
  for (const { mat, geos } of groups.values()) {
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    const m = new THREE.Mesh(merged, mat);
    m.castShadow = true; m.receiveShadow = true;
    root.add(m);
  }
}

function helmet(color, stripe) {
  const M = mats();
  const g = new THREE.Group();
  const shellMat = new THREE.MeshPhysicalMaterial({ color, roughness: 0.18, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.05 });
  const stripeMat = new THREE.MeshPhysicalMaterial({ color: stripe, roughness: 0.2, clearcoat: 1 });
  const shell = new THREE.Mesh(new THREE.SphereGeometry(0.15, 32, 24), shellMat);
  shell.scale.set(1.12, 1.0, 0.96); g.add(shell);
  // Visor across the eye port (slightly proud of the shell).
  // SphereGeometry's phi = 0 points along -X, so the segments are centred on phi = PI (+X).
  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.153, 28, 12, Math.PI * 0.6, Math.PI * 0.8, Math.PI * 0.34, Math.PI * 0.21), M.visor);
  visor.scale.set(1.13, 1.0, 0.97); g.add(visor);
  // Visor frame/brow and chin vent.
  const brow = new THREE.Mesh(new THREE.TorusGeometry(0.148, 0.007, 6, 40, Math.PI * 0.8), M.plastic);
  brow.rotation.set(Math.PI / 2, 0, -Math.PI * 0.4); brow.position.y = 0.03; brow.scale.set(1.13, 0.97, 1); g.add(brow);
  const vent = new THREE.Mesh(new RoundedBoxGeometry(0.03, 0.035, 0.07, 2, 0.01), M.plastic);
  vent.position.set(0.158, -0.075, 0); vent.rotation.z = -0.5; g.add(vent);
  // Centre stripe and rear spoiler.
  for (const ph of [0, Math.PI]) {
    const st = new THREE.Mesh(new THREE.SphereGeometry(0.1515, 24, 16, ph - 0.12, 0.24, 0, Math.PI * (ph ? 0.3 : 0.62)), stripeMat);
    st.scale.copy(shell.scale); g.add(st);
  }
  const spoiler = new THREE.Mesh(new RoundedBoxGeometry(0.06, 0.02, 0.14, 2, 0.008), M.plastic);
  spoiler.position.set(-0.155, 0.06, 0); spoiler.rotation.z = -0.4; g.add(spoiler);
  g.scale.setScalar(0.9);
  mergeStatic(g);
  return g;
}

// Two-bone IK: elbow position for shoulder S, hand H, segment lengths a, b, pole direction.
const _d = V(0, 0, 0), _p = V(0, 0, 0);
function solveElbow(S, H, a, b, pole, out) {
  _d.copy(H).sub(S);
  let d = _d.length();
  d = Math.min(Math.max(d, Math.abs(a - b) + 1e-3), a + b - 1e-3);
  _d.normalize();
  const x = (a * a - b * b + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, a * a - x * x));
  _p.copy(pole).addScaledVector(_d, -pole.dot(_d)).normalize();
  return out.copy(S).addScaledVector(_d, x).addScaledVector(_p, h);
}

const _q = V(0, 0, 0);
function placeRod(mesh, a, b) {
  const len = a.distanceTo(b);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(UPV, _q.copy(b).sub(a).normalize());
  mesh.scale.set(1, len, 1);
}

function buildDriver(suitColor, accent, helmetColor, seat) {
  const M = mats();
  const g = new THREE.Group();
  const suit = new THREE.MeshStandardMaterial({ color: suitColor, roughness: 0.78 });
  const acc = new THREE.MeshStandardMaterial({ color: accent, roughness: 0.7 });
  const [sx, sz] = seat;
  // Torso with chest panel, hips.
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.26, 6, 16), suit);
  torso.scale.set(0.8, 1, 1.02);
  torso.position.set(sx - 0.03, 0.46, sz); torso.rotation.z = 0.22; g.add(torso);
  const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.162, 0.2, 4, 12), acc);
  chest.scale.set(0.81, 1, 0.22); chest.position.copy(torso.position); chest.rotation.z = 0.22; g.add(chest);
  const hips = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12), suit);
  hips.scale.set(1.1, 0.7, 1.25); hips.position.set(sx - 0.02, 0.24, sz); g.add(hips);
  // Neck brace.
  const brace = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.035, 10, 24), M.pad);
  brace.rotation.x = Math.PI / 2; brace.position.set(sx - 0.08, 0.7, sz); g.add(brace);
  // Head / helmet (dynamic: leans and turns).
  const head = helmet(helmetColor, accent);
  head.position.set(sx - 0.07, 0.87, sz);
  head.userData.dynamic = true;
  g.add(head);
  // Legs: thighs, shins, shoes on the pedals.
  for (const s of [-1, 1]) {
    const hip = V(sx + 0.02, 0.24, sz + s * 0.09), knee = V(sx + 0.36, 0.34, sz + s * 0.13), ankle = V(sx + 0.66, 0.17, sz + s * 0.1);
    g.add(rod(hip, knee, 0.072, suit, 14), rod(knee, ankle, 0.058, suit, 14));
    const kneeBall = new THREE.Mesh(new THREE.SphereGeometry(0.068, 12, 10), suit); kneeBall.position.copy(knee); g.add(kneeBall);
    const shoe = new THREE.Mesh(new RoundedBoxGeometry(0.17, 0.08, 0.08, 2, 0.03), M.shoe);
    shoe.position.set(ankle.x + 0.06, ankle.y + 0.02, ankle.z); shoe.rotation.z = 0.7; g.add(shoe);
  }
  // Arms: dynamic IK rig.
  const arm = { side: [] };
  const upperGeo = new THREE.CylinderGeometry(0.043, 0.038, 1, 12);
  const foreGeo = new THREE.CylinderGeometry(0.037, 0.031, 1, 12);
  for (const s of [-1, 1]) {
    const shoulder = V(sx - 0.1, 0.64, sz + s * 0.19);
    const sBall = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 10), suit); sBall.position.copy(shoulder); g.add(sBall);
    const upper = new THREE.Mesh(upperGeo, suit), fore = new THREE.Mesh(foreGeo, acc);
    const elbow = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 8), suit);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.046, 12, 10), M.glove);
    hand.scale.set(1.25, 0.9, 1);
    for (const m of [upper, fore, elbow, hand]) { m.userData.dynamic = true; m.castShadow = true; g.add(m); }
    arm.side.push({ s, shoulder, upper, fore, elbow, hand, E: V(0, 0, 0), H: V(0, 0, 0), pole: V(-0.25, -0.55, s * 0.9) });
  }
  g.userData = { head, arm };
  return g;
}

// Steering wheel rig: wheel group oriented to face the driver, plus the column.
function buildSteering(seatX, seatZ, colTo, M, accentMat) {
  const C = V(seatX + 0.42, 0.5, seatZ);
  const A = V(-0.57, 0.82, 0).normalize(); // wheel axis, pointing at the driver
  const R = V(0, 0, 1), U = V(0.82, 0.57, 0).normalize();
  const rig = new THREE.Group();
  rig.position.copy(C);
  rig.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(R, U, A));
  rig.userData.dynamic = true;
  const spin = new THREE.Group(); rig.add(spin);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.016, 10, 40), M.plastic);
  const grips = [-1, 1].map((s) => { const gr = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.022, 10, 12, 0.9), M.pad); gr.rotation.z = s > 0 ? -0.45 : Math.PI - 0.45; return gr; });
  const hubM = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.03, 16), M.alu); hubM.rotation.x = Math.PI / 2;
  const spokes = [-0.2, Math.PI + 0.2, -Math.PI / 2].map((a) => { const sp = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.022, 0.012), M.alu); sp.rotation.z = a; sp.position.set(Math.cos(a) * 0.065, Math.sin(a) * 0.065, 0); return sp; });
  const mark = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.03, 0.03), accentMat); mark.position.set(0, 0.14, 0);
  for (const m of [rim, ...grips, hubM, ...spokes, mark]) spin.add(m);
  mergeStatic(spin);
  const column = rod(C.clone().addScaledVector(A, -0.02), colTo, 0.013, M.tube);
  return { rig, spin, C, A, R, U, column, radius: 0.14, angle: 0 };
}

const _h = V(0, 0, 0);
function handPoint(st, s, out) {
  // Hands near 9 and 3 o'clock, rotating with the wheel. A right turn is clockwise as the
  // driver sees it, i.e. a negative rotation about the axis that points at the driver.
  const th = -st.angle + (s < 0 ? Math.PI : 0) + s * 0.25;
  _h.set(Math.cos(th) * st.radius, Math.sin(th) * st.radius, 0);
  return out.copy(st.C).addScaledVector(st.R, _h.x).addScaledVector(st.U, _h.y).addScaledVector(st.A, 0.015);
}

// Livery colour sets matching the venue's karts: Stage 2 (white / navy / red),
// Ultra Stage (white / black / lime), Super Twin (blue / navy / yellow). AI karts use
// their own colour as the main livery colour on a white base.
export const LIVERIES = {
  stage2: { base: 0xf1f3f6, main: 0x1d2b4f, stripe: 0xd62828, accent: 0xffc400 },
  ultra: { base: 0xf4f5f2, main: 0x16181b, stripe: 0xa8d61a, accent: 0xc6ef2a },
  super: { base: 0xf3f2f6, main: 0x3b2a5c, stripe: 0x7d35c9, accent: 0xffc400 },
  stage3: { base: 0xe9edf2, main: 0x28336b, stripe: 0xb4dc2a, accent: 0xffc400 },
  basice: { base: 0x17191d, main: 0x1f5fd0, stripe: 0xf2c21a, accent: 0xf2c21a },
  sk4t: { base: 0xeef0f7, main: 0x3a35a8, stripe: 0x8b5cf0, accent: 0xffc400 },
  sk4tplus: { base: 0xf2f5ee, main: 0x17191c, stripe: 0x86d61f, accent: 0xffc400 },
  gp125: { base: 0xf6f4f2, main: 0xe0307f, stripe: 0x9ae01f, accent: 0xffc400 },
  senior125: { base: 0xf4f1ee, main: 0x1b1d22, stripe: 0xe0601f, accent: 0xff8a2a },
  dd125: { base: 0xe9e6f2, main: 0x3d1668, stripe: 0x9a5be0, accent: 0xd8c2ff },
  twin: { base: 0x1f5fbf, main: 0x0f2a5a, stripe: 0xffd400, accent: 0xffd400 },
};

// Planar UV projection so the livery texture wraps the sculpted bodywork.
function projectUV(geo, axisU, axisV, flipU = false) {
  geo.computeBoundingBox();
  const b = geo.boundingBox, p = geo.attributes.position;
  const uv = new Float32Array(p.count * 2);
  const a = { x: 0, y: 1, z: 2 };
  const min = [b.min.x, b.min.y, b.min.z], max = [b.max.x, b.max.y, b.max.z];
  const iu = a[axisU], iv = a[axisV];
  for (let k = 0; k < p.count; k++) {
    const P = [p.getX(k), p.getY(k), p.getZ(k)];
    let u = (P[iu] - min[iu]) / Math.max(1e-6, max[iu] - min[iu]);
    if (flipU) u = 1 - u;
    uv[k * 2] = u; uv[k * 2 + 1] = (P[iv] - min[iv]) / Math.max(1e-6, max[iv] - min[iv]);
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

// Move vertices with a function (x, y, z) -> [x, y, z] (tapers and sculpting).
function sculpt(geo, fn) {
  const p = geo.attributes.position;
  for (let k = 0; k < p.count; k++) {
    const r = fn(p.getX(k), p.getY(k), p.getZ(k));
    p.setXYZ(k, r[0], r[1], r[2]);
  }
  geo.computeVertexNormals();
  return geo;
}

function extrudeProfile(pts, depth, bevel, holes = []) {
  const s = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  for (const h of holes) s.holes.push(h);
  const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(0.001, depth - bevel * 2), bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 4, curveSegments: 20 });
  g.translate(0, 0, -(depth - bevel * 2) / 2);
  return g;
}

// Open racing-kart bodywork: low side pods, rear bumper, front bumper hoop. No cage.
// A Blender panel as a mesh with the livery mapped on like the hand-built panels.
function blenderPart(bp, name, material, uvAxes) {
  const g = bp?.[name];
  if (!g) return null;
  const geo = g.clone();
  if (uvAxes) projectUV(geo, uvAxes[0], uvAxes[1], uvAxes[2]);
  return new THREE.Mesh(geo, material);
}

function sprintBody(body, { fx, rx, W, hw, bodyMat, mainMat, cage, M, bp }) {
  const len = fx - rx - 0.36, cx = (fx + rx) / 2;
  for (const s of [-1, 1]) {
    const g = extrudeProfile([[0, 0.02], [len, 0], [len + 0.03, 0.08], [len - 0.06, 0.16], [0.1, 0.2], [0, 0.17]], 0.2, 0.035);
    sculpt(g, (x, y, z) => [x, y - Math.max(0, z * s) * 0.35 * (y > 0.1 ? 1 : 0), z]);
    projectUV(g, 'x', 'y', s < 0);
    const bpod = blenderPart(bp, s > 0 ? 'podR' : 'podL', bodyMat, ['x', 'y', s < 0]);
    if (bpod) body.add(bpod);
    else { const pod = new THREE.Mesh(g, bodyMat); pod.position.set(cx - len / 2, 0.06, s * (hw - 0.1)); body.add(pod); }
    body.add(rod(V(cx - 0.15, 0.12, s * 0.28), V(cx - 0.15, 0.12, s * (hw - 0.12)), 0.012, cage));
    body.add(rod(V(cx + 0.15, 0.12, s * 0.28), V(cx + 0.15, 0.12, s * (hw - 0.12)), 0.012, cage));
    body.add(rod(V(rx - 0.05, 0.12, s * 0.28), V(rx - 0.3, 0.15, s * 0.3), 0.014, cage));
  }
  const brear = blenderPart(bp, 'rear', mainMat);
  if (brear) body.add(brear);
  else { const rear = new THREE.Mesh(new RoundedBoxGeometry(0.11, 0.17, W - 0.1, 4, 0.045), mainMat); rear.position.set(rx - 0.3, 0.16, 0); body.add(rear); }
  body.add(bentTube([V(fx + 0.1, 0.09, -0.3), V(fx + 0.4, 0.1, -0.34), V(fx + 0.52, 0.1, 0), V(fx + 0.4, 0.1, 0.34), V(fx + 0.1, 0.09, 0.3)], 0.013, cage));
  void M;
}

export function buildKart(spec, { color = spec.color, number = 1, helmet: helmetColor = 0xffffff, suit = 0x1e2430, livery, driver = true, useBlender = true } = {}) {
  const M = mats();
  const root = new THREE.Group();
  const body = new THREE.Group(); // rolls/pitches with load transfer
  root.add(body);
  const bp = useBlender ? BLENDER.get(spec.id) : null;
  const twin = spec.seats > 1, open = spec.style === 'sprint', electric = spec.style === 'electric';
  const lv = livery || (spec.color === color ? LIVERIES[spec.id] : null) || { base: 0xf1f3f6, main: color, stripe: 0x222222, accent: 0xffffff };
  const liv = liveryTexture(lv);
  const bodyMat = new THREE.MeshPhysicalMaterial({ map: liv, roughness: 0.3, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.08 });
  const mainMat = new THREE.MeshPhysicalMaterial({ color: lv.main, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.1 });
  const accentMat = new THREE.MeshPhysicalMaterial({ color: lv.accent, roughness: 0.3, clearcoat: 1 });
  const cage = new THREE.MeshStandardMaterial({ color: 0x2a2c30, metalness: 0.75, roughness: 0.38 });
  const floorMat = new THREE.MeshStandardMaterial({ map: checkerPlate(), color: 0xd8dce0, metalness: 0.9, roughness: 0.35 });
  const L = spec.wheelbase, W = spec.track;
  const fx = L * spec.cgFront, rx = -L * (1 - spec.cgFront);
  const rF = 0.135, rR = 0.142, wF = 0.13, wR = 0.2;
  const halfIn = twin ? 0.46 : 0.3, y0 = 0.075;
  const hw = W / 2 + 0.06; // bodywork half width near the wheels

  // ---- Chassis tubes (mostly hidden, visible through the floor gaps) ----
  for (const s of [-1, 1]) {
    body.add(bentTube([V(rx - 0.12, y0, s * halfIn), V(rx + 0.3, y0, s * halfIn), V(fx - 0.25, y0, s * halfIn * 0.85), V(fx + 0.05, y0 + 0.02, s * halfIn * 0.6), V(fx + 0.22, y0 + 0.05, s * halfIn * 0.35)], 0.016, M.tube));
    body.add(rod(V(fx, y0, s * (W / 2 - 0.1)), V(fx, y0 + 0.14, s * (W / 2 - 0.1)), 0.014, M.darkMetal)); // kingpins
    body.add(rod(V(fx, y0, s * halfIn * 0.7), V(fx, y0, s * (W / 2 - 0.1)), 0.015, M.tube));
    // Track rods to the steering column.
    body.add(rod(V(fx - 0.06, y0 + 0.06, s * (W / 2 - 0.12)), V(fx - 0.18, y0 + 0.07, s * 0.03), 0.008, M.alu));
  }
  body.add(rod(V(rx, rR, -W / 2 + 0.05), V(rx, rR, W / 2 - 0.05), 0.022, M.alu, 16)); // rear axle
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.012, 32), M.darkMetal); disc.rotation.x = Math.PI / 2; disc.position.set(rx, rR, -0.12); body.add(disc);
  const caliper = new THREE.Mesh(new RoundedBoxGeometry(0.06, 0.05, 0.05, 2, 0.01), M.engineRed); caliper.position.set(rx + 0.07, rR + 0.06, -0.12); body.add(caliper);

  // ---- Aluminium floor plate between the nose and the seat ----
  const floor = new THREE.Mesh(new THREE.BoxGeometry(fx - rx + 0.25, 0.008, halfIn * 2 - 0.04), floorMat);
  floor.position.set((fx + rx) / 2 + 0.08, y0 + 0.024, 0); body.add(floor);

  // ---- Tubular bumper cage (two levels, outboard of the wheels) ----
  if (!open) {
  const xf = fx + 0.62, xr = rx - 0.42, zc = W / 2 + 0.24, r1 = 0.019;
  const loop = (y, inset) => [
    V(xf - 0.08, y, -(zc - 0.32 - inset)), V(xf, y, -(zc - 0.45 - inset) * 0.3), V(xf, y, (zc - 0.45 - inset) * 0.3), V(xf - 0.08, y, zc - 0.32 - inset),
    V(xf - 0.3, y, zc - inset), V(fx + 0.1, y, zc - inset), V(fx - 0.18, y, zc - 0.03 - inset), V(rx + 0.25, y, zc - 0.03 - inset), V(rx - 0.05, y, zc - inset),
    V(xr + 0.12, y, zc - 0.06 - inset), V(xr, y, zc - 0.3 - inset), V(xr, y, -(zc - 0.3 - inset)), V(xr + 0.12, y, -(zc - 0.06 - inset)),
    V(rx - 0.05, y, -(zc - inset)), V(rx + 0.25, y, -(zc - 0.03 - inset)), V(fx - 0.18, y, -(zc - 0.03 - inset)), V(fx + 0.1, y, -(zc - inset)), V(xf - 0.3, y, -(zc - inset)),
  ];
  const lowerCurve = new THREE.CatmullRomCurve3(loop(0.1, 0), true, 'centripetal', 0.3);
  body.add(new THREE.Mesh(new THREE.TubeGeometry(lowerCurve, 160, r1, 10, true), cage));
  const midCurve = new THREE.CatmullRomCurve3(loop(0.2, 0.02), true, 'centripetal', 0.3);
  body.add(new THREE.Mesh(new THREE.TubeGeometry(midCurve, 160, r1 * 0.9, 10, true), cage));
  // Upper side rails along the pods and around the front, with posts down to the loops.
  for (const s of [-1, 1]) {
    body.add(bentTube([V(fx + 0.12, 0.2, s * (zc - 0.02)), V(fx - 0.1, 0.32, s * (zc - 0.05)), V(rx + 0.3, 0.32, s * (zc - 0.05)), V(rx - 0.08, 0.3, s * (zc - 0.03)), V(xr + 0.08, 0.2, s * (zc - 0.1))], r1 * 0.9, cage));
    for (const px of [fx - 0.05, (fx + rx) / 2, rx + 0.2]) body.add(rod(V(px, 0.1, s * (zc - 0.03)), V(px, 0.32, s * (zc - 0.05)), r1 * 0.8, cage));
    body.add(rod(V(xf - 0.08, 0.1, s * (zc - 0.32)), V(xf - 0.14, 0.26, s * (zc - 0.38)), r1 * 0.8, cage));
    // Mounting brackets to the chassis.
    body.add(rod(V(fx + 0.2, 0.1, s * (zc - 0.05)), V(fx, y0, s * (W / 2 - 0.1)), r1 * 0.7, cage));
    body.add(rod(V(rx - 0.05, 0.1, s * (zc - 0.02)), V(rx + 0.05, y0, s * halfIn), r1 * 0.7, cage));
  }
  body.add(bentTube([V(xf - 0.14, 0.26, -(zc - 0.38)), V(xf - 0.06, 0.27, 0), V(xf - 0.14, 0.26, zc - 0.38)], r1 * 0.9, cage));
  body.add(bentTube([V(xr + 0.1, 0.22, -(zc - 0.2)), V(xr + 0.04, 0.3, 0), V(xr + 0.1, 0.22, zc - 0.2)], r1 * 0.9, cage));
  }

  // ---- Front fairing: low faceted wedge between the front wheels ----
  const nose = new THREE.Group(); nose.userData.dynamic = true; body.add(nose);
  const noseW = twin || open ? 1.0 : 0.86;
  const fairingGeo = extrudeProfile([[0, 0], [0.5, 0], [0.56, 0.04], [0.5, 0.09], [0.22, 0.14], [0.0, 0.16], [-0.04, 0.08]], noseW, 0.035);
  // Faceted wedge: narrower at the top and towards the tip, with a raised centre ridge.
  sculpt(fairingGeo, (x, y, z) => {
    const half = noseW / 2, zn = Math.abs(z) / half;
    return [x, y + (1 - zn) * 0.03 * (y / 0.16), z * (1 - y * 1.2) * (1 - Math.max(0, x - 0.3) * 0.8)];
  });
  projectUV(fairingGeo, 'x', 'z');
  const bnose = blenderPart(bp, 'nose', bodyMat, ['x', 'z']);
  if (bnose) nose.add(bnose);
  else { const fairing = new THREE.Mesh(fairingGeo, bodyMat); fairing.position.set(fx - 0.02, 0.06, 0); nose.add(fairing); }
  if (!open) for (const s of [-1, 1]) {
    // Raised corner fins at the outside of the fairing.
    const finGeo = extrudeProfile([[0, 0], [0.24, 0], [0.18, 0.12], [0.02, 0.17]], 0.07, 0.015);
    projectUV(finGeo, 'x', 'y');
    const fin = new THREE.Mesh(finGeo, mainMat); fin.position.set(fx + 0.3, 0.08, s * (noseW / 2 + 0.015)); fin.rotation.x = s * 0.18; nose.add(fin);
  }
  // Central "shark-fin" spine from the fairing up to the steering column, number plate on top.
  const spineGeo = extrudeProfile([[0, 0], [0.42, 0], [0.42, 0.1], [0.16, 0.32], [0.02, 0.4], [-0.06, 0.36]], 0.16, 0.03);
  sculpt(spineGeo, (x, y, z) => [x, y, z * (1 - y * 1.1)]);
  projectUV(spineGeo, 'x', 'y');
  const spine = new THREE.Mesh(spineGeo, bodyMat); spine.position.set(fx - 0.28, 0.14, 0); body.add(spine);
  // Number plate on the sloped top face of the spine (face normal ~ (0.5, 0.87)).
  // The extrusion bevel (3 cm) sits proud of the profile, so offset past it.
  const nrm = V(0.5, 0.87, 0).normalize(), pc = V(fx - 0.19, 0.5, 0).addScaledVector(nrm, 0.036);
  const plate = new THREE.Mesh(new THREE.CircleGeometry(0.06, 28), new THREE.MeshStandardMaterial({ map: numberPlate(number, '#' + new THREE.Color(lv.accent).getHexString()), roughness: 0.4, transparent: true, side: THREE.DoubleSide }));
  plate.position.copy(pc); plate.lookAt(pc.clone().add(nrm)); body.add(plate);

  // ---- Side pods with rear wheel arches, wrapping into the rear deck ----
  if (open) sprintBody(body, { fx, rx, W, hw, bodyMat, mainMat, cage, M, bp });
  else {
  const podLen = fx - rx + 0.15;
  for (const s of [-1, 1]) {
    // Profile x runs from the rear end (rear axle at x = 0.34); the bottom edge rises over
    // the rear wheel to form the arch, then drops low ahead of it.
    const prof = [[0.0, 0.27], [0.58, 0.27], [0.68, 0.05], [podLen - 0.2, 0.03], [podLen, 0.1], [podLen - 0.06, 0.2], [podLen * 0.55, 0.3], [0.3, 0.4], [0.02, 0.39], [-0.04, 0.32]];
    const podGeo = extrudeProfile(prof, 0.26, 0.04);
    // Sculpt: the outer top edge rolls down (rounded shoulder) and the inner wall leans in,
    // and the front of the pod tapers towards the front wheel.
    sculpt(podGeo, (x, y, z) => {
      const out = z * s; // > 0 on the outside
      const t = Math.max(0, out) / 0.13;
      const yy = y - t * t * Math.max(0, y - 0.12) * 0.45;
      const taper = 1 - Math.max(0, x - (podLen - 0.45)) * 0.9;
      return [x, yy, z * (1 - Math.max(0, yy - 0.22) * 0.5) * taper + (1 - taper) * -s * 0.04];
    });
    projectUV(podGeo, 'x', 'y', s < 0);
    const bpod = blenderPart(bp, s > 0 ? 'podR' : 'podL', bodyMat, ['x', 'y', s < 0]);
    const pod = bpod || new THREE.Mesh(podGeo, bodyMat);
    if (!bpod) pod.position.set(rx - 0.34, 0.08, s * (hw - 0.02)); // Blender panels are already in place
    body.add(pod);
    // Black inner liner above the rear wheel (wheel arch).
    const liner = new THREE.Mesh(new THREE.CylinderGeometry(rR + 0.04, rR + 0.04, 0.24, 24, 1, true, Math.PI * 0.5, Math.PI), M.plastic);
    liner.rotation.x = Math.PI / 2; liner.position.set(rx, rR, s * (hw - 0.02)); liner.material.side = THREE.DoubleSide; body.add(liner);
  }
  // Rear deck joining the pods behind the seat (engine cover), with an opening on the right
  // that shows the red engine, and a fuel tank on the left.
  const deckW = hw - 0.12 + 0.02; // from the left pod to just right of centre
  const deckGeo = extrudeProfile([[0, 0], [0.36, 0], [0.36, 0.14], [0.24, 0.22], [0.0, 0.2]], deckW, 0.025);
  const deck = new THREE.Mesh(deckGeo, M.plastic); deck.position.set(rx - 0.31, 0.16, -deckW / 2 + 0.02); body.add(deck);
  // Rear panel in the livery colour across the back.
  const brp = blenderPart(bp, 'rear', mainMat);
  if (brp) body.add(brp);
  else { const rearPanel = new THREE.Mesh(new RoundedBoxGeometry(0.025, 0.15, hw * 2 - 0.36, 2, 0.01), mainMat); rearPanel.position.set(rx - 0.405, 0.24, 0); body.add(rearPanel); }
  const tankBox = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.1, 0.14, 2, 0.03), M.plastic); tankBox.position.set(rx - 0.2, 0.42, -0.3); body.add(tankBox);
  const tankCap = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.02, 12), M.darkMetal); tankCap.position.set(rx - 0.2, 0.48, -0.3); body.add(tankCap);
  }

  // ---- Engine (red 4-stroke single) on the right, visible through the pod ----
  if (electric) {
    // Battery packs either side of the seat, no engine.
    for (const s of [-1, 1]) { const b = new THREE.Mesh(new RoundedBoxGeometry(0.42, 0.16, 0.16, 3, 0.03), M.plastic); b.position.set(-0.08, 0.2, s * (W / 2 - 0.3)); body.add(b); }
  } else {
  const twoStroke = open && spec.hp > 25;
  const ex = rx + 0.18, ez = W / 2 - 0.28;
  const engMat = M.engineRed;
  const block = new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.2, 0.22, 3, 0.03), M.engine); block.position.set(ex, 0.2, ez); body.add(block);
  const cyl = new THREE.Group(); cyl.position.set(ex + 0.02, 0.34, ez); cyl.rotation.z = 0.45;
  for (let f = 0; f < 6; f++) { const fin = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.008, 0.16, 1, 0.003), M.engine); fin.position.y = f * 0.018 - 0.04; cyl.add(fin); }
  body.add(cyl);
  const fan = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.07, 28), engMat); fan.rotation.x = Math.PI / 2; fan.position.set(ex, 0.24, ez + 0.13); body.add(fan);
  for (let k = 0; k < 8; k++) { const vane = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.06, 0.012), M.darkMetal); const a = (k / 8) * Math.PI * 2; vane.position.set(ex + Math.cos(a) * 0.06, 0.24 + Math.sin(a) * 0.06, ez + 0.17); vane.rotation.z = a; body.add(vane); }
  if (twoStroke) {
    // Tuned expansion-chamber exhaust along the side, and a radiator on the other side.
    const pipe = [[0.02, 0], [0.028, 0.08], [0.06, 0.24], [0.06, 0.4], [0.03, 0.56], [0.022, 0.66]].map(([r, y]) => new THREE.Vector2(r, y));
    const ch = new THREE.Mesh(new THREE.LatheGeometry(pipe, 20), M.exhaust); ch.rotation.z = Math.PI / 2; ch.position.set(ex + 0.2, 0.32, ez + 0.16); body.add(ch);
    const rad = new THREE.Mesh(new RoundedBoxGeometry(0.06, 0.3, 0.2, 2, 0.015), M.darkMetal); rad.position.set(-0.02, 0.32, -(W / 2 - 0.28)); rad.rotation.z = 0.35; body.add(rad);
  }
  const muffler = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.24, 18), M.exhaust); muffler.rotation.z = Math.PI / 2; muffler.position.set(ex - 0.24, 0.3, ez - 0.05); body.add(muffler);
  body.add(rod(V(ex - 0.02, 0.2, W / 2 - 0.25), V(rx, rR + 0.08, W / 2 - 0.25), 0.008, M.chain));
  body.add(rod(V(ex - 0.02, 0.14, W / 2 - 0.25), V(rx, rR - 0.08, W / 2 - 0.25), 0.008, M.chain));
  }

  // ---- Seats with harness, roll bar, steering, drivers ----
  const seats = twin ? [[-0.06, -0.26], [-0.06, 0.26]] : [[-0.1, 0]];
  const drivers = [], steering = [];
  const strapMat = new THREE.MeshStandardMaterial({ color: 0x2b2d31, roughness: 0.9 });
  seats.forEach(([sx, sz], k) => {
    // Lower-back bucket (shoulder height) so the view behind isn't blocked by the seat.
    const prof = [[0.0, 0.0], [0.16, 0.01], [0.2, 0.08], [0.21, 0.26], [0.2, 0.38], [0.18, 0.41]].map(([r, y]) => new THREE.Vector2(r, y));
    const shell = new THREE.Mesh(new THREE.LatheGeometry(prof, 28, Math.PI * 0.5, Math.PI), M.seat);
    shell.position.set(sx - 0.06, 0.12, sz); shell.rotation.z = 0.28; body.add(shell);
    // 4-point harness straps over the seat back.
    if (!open) for (const s of [-1, 1]) {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.32, 0.045), strapMat);
      strap.position.set(sx - 0.175, 0.46, sz + s * 0.08); strap.rotation.z = 0.28; body.add(strap);
    }
    const st = buildSteering(sx, sz, V(fx - 0.12, 0.2, sz), M, accentMat);
    body.add(st.rig, st.column);
    steering.push(st);
    for (const s of [-1, 1]) { const p = new THREE.Mesh(new RoundedBoxGeometry(0.03, 0.1, 0.06, 1, 0.01), M.alu); p.position.set(fx, 0.17, sz + s * 0.1); p.rotation.z = 0.5; body.add(p); }
    if (driver) {
      const d = buildDriver(k === 0 ? suit : 0x3d4b5c, k === 0 ? lv.main : 0xdddddd, k === 0 ? helmetColor : 0xe8e8e8, [sx, sz]);
      body.add(d);
      drivers.push(d);
    }
  });
  // Roll bar behind the seat(s): twin uprights, rounded top, padded headrest, braces.
  if (!open) {
  const rbZ = twin ? 0.5 : 0.17, rbX = rx + 0.02, rbTop = 1.08;
  body.add(bentTube([V(rbX, 0.3, -rbZ), V(rbX - 0.01, rbTop - 0.12, -rbZ), V(rbX - 0.015, rbTop, -rbZ * 0.6), V(rbX - 0.015, rbTop, rbZ * 0.6), V(rbX - 0.01, rbTop - 0.12, rbZ), V(rbX, 0.3, rbZ)], 0.02, cage));
  body.add(rod(V(rbX - 0.005, 0.66, -rbZ), V(rbX - 0.005, 0.66, rbZ), 0.016, cage));
  for (const s of [-1, 1]) body.add(rod(V(rbX, 0.66, s * rbZ), V(rx - 0.32, 0.34, s * (rbZ + 0.05)), 0.014, cage));
  for (const [sx, sz] of seats) {
    const pad = new THREE.Mesh(new RoundedBoxGeometry(0.05, 0.3, 0.2, 3, 0.03), M.pad);
    pad.position.set(rbX + 0.02, 0.86, sz); body.add(pad);
  }
  }

  // ---- Wheels ----
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xd6d9dd, metalness: 0.85, roughness: 0.25 });
  const fl = wheel(rF, wF, rimMat), fr = wheel(rF, wF, rimMat), rl = wheel(rR, wR, rimMat), rr = wheel(rR, wR, rimMat);
  const fPivotL = new THREE.Group(), fPivotR = new THREE.Group();
  fPivotL.position.set(fx, rF, -W / 2); fPivotR.position.set(fx, rF, W / 2);
  fl.rotation.y = Math.PI;
  fPivotL.add(fl); fPivotR.add(fr);
  rl.position.set(rx, rR, -W / 2 - 0.03); rr.position.set(rx, rR, W / 2 + 0.03); rl.rotation.y = Math.PI;
  root.add(fPivotL, fPivotR, rl, rr);

  mergeStatic(body);
  mergeStatic(nose);

  root.userData = {
    body, wheels: [fl, fr, rl, rr], flip: [-1, 1, -1, 1], steerPivots: [fPivotL, fPivotR], drivers, steering, nose,
    eye: V(seats[0][0] - 0.02, 0.95, seats[0][1]),
  };
  return root;
}

const _tmp = V(0, 0, 0);
// Apply the kart's dynamic state to its model (interpolated pose set by caller).
export function updateKartVisual(obj, kart, dt, firstPerson = false) {
  const u = obj.userData;
  u.steerPivots[0].rotation.y = -kart.delta;
  u.steerPivots[1].rotation.y = -kart.delta;
  u.wheels.forEach((w, i) => { w.rotation.z = -kart.wheelRot * u.flip[i]; });
  // Body roll/pitch from accelerations (small: karts are stiff).
  const roll = Math.max(-0.05, Math.min(0.05, -kart.ay * 0.004));
  const pitch = Math.max(-0.04, Math.min(0.04, kart.ax * 0.003));
  const k = Math.min(1, dt * 10);
  u.body.rotation.x += (roll - u.body.rotation.x) * k;
  u.body.rotation.z += (pitch - u.body.rotation.z) * k;
  // Steering wheel (about 100 degrees each way at full lock) and arm IK.
  const wheelAngle = kart.steer * 1.75;
  const lean = Math.max(-0.25, Math.min(0.25, -kart.ay * 0.016));
  u.steering.forEach((st, idx) => {
    st.angle = idx === 0 ? wheelAngle : wheelAngle * 0.3; // passenger barely steers
    st.spin.rotation.z = -st.angle;
    const d = u.drivers[idx].userData;
    for (const side of d.arm.side) {
      handPoint(st, side.s, side.H);
      solveElbow(side.shoulder, side.H, 0.29, 0.28, side.pole, side.E);
      placeRod(side.upper, side.shoulder, side.E);
      placeRod(side.fore, side.E, _tmp.copy(side.H));
      side.elbow.position.copy(side.E);
      side.hand.position.copy(side.H);
    }
    // Head leans into corners and looks towards the apex.
    d.head.rotation.x = lean;
    d.head.rotation.y = -kart.steer * 0.25;
    d.head.visible = !(firstPerson && idx === 0);
  });
  // Damage: bent nose, cambered front wheels.
  const dm = kart.damage;
  if (dm) {
    u.nose.rotation.y = (dm.left - dm.right) * 0.25;
    u.nose.position.y = -dm.front * 0.05;
    u.steerPivots[0].rotation.x = -dm.left * 0.25;
    u.steerPivots[1].rotation.x = dm.right * 0.25;
  }
}
