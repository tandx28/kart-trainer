// Procedural rental-kart model: tube chassis, plastic bodywork, wheels, engine,
// seat(s), steering wheel and driver(s). Local frame: +X forward, +Y up, +Z right.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { numberPlate } from './textures.js';

const sharedMats = {};
function mats() {
  if (sharedMats.ready) return sharedMats;
  Object.assign(sharedMats, {
    ready: true,
    tube: new THREE.MeshStandardMaterial({ color: 0x2a2d31, metalness: 0.85, roughness: 0.35 }),
    black: new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.55, metalness: 0.1 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.88 }),
    rim: new THREE.MeshStandardMaterial({ color: 0xc9ccd0, metalness: 0.9, roughness: 0.25 }),
    engine: new THREE.MeshStandardMaterial({ color: 0x3c4046, metalness: 0.7, roughness: 0.45 }),
    exhaust: new THREE.MeshStandardMaterial({ color: 0x8c7a66, metalness: 0.9, roughness: 0.4 }),
    seat: new THREE.MeshStandardMaterial({ color: 0x1b2433, roughness: 0.4, metalness: 0.2 }),
    visor: new THREE.MeshPhysicalMaterial({ color: 0x0a0c10, metalness: 0.3, roughness: 0.05, clearcoat: 1 }),
    skin: new THREE.MeshStandardMaterial({ color: 0x202226, roughness: 0.8 }), // gloves
  });
  for (const m of Object.values(sharedMats)) if (m && m.isMaterial) m.userData.shared = true;
  return sharedMats;
}

function bodyPaint(color) {
  return new THREE.MeshPhysicalMaterial({ color, roughness: 0.32, metalness: 0.05, clearcoat: 0.8, clearcoatRoughness: 0.15 });
}

function tube(a, b, r, mat) {
  const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 8), mat);
  m.position.copy(va).add(vb).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
  return m;
}

function wheel(radius, width, rimColor) {
  const M = mats();
  const g = new THREE.Group();
  // Tyre profile revolved around the axle.
  const pts = [];
  const r0 = radius * 0.62;
  for (let k = 0; k <= 10; k++) {
    const t = k / 10, a = -Math.PI / 2 + t * Math.PI;
    pts.push(new THREE.Vector2(r0 + (radius - r0) * (0.55 + 0.45 * Math.cos(a)) , (width / 2) * Math.sin(a)));
  }
  const tyreGeo = new THREE.LatheGeometry(pts, 28);
  tyreGeo.rotateX(Math.PI / 2);
  const tyre = new THREE.Mesh(tyreGeo, M.rubber);
  const rimMat = rimColor ? new THREE.MeshStandardMaterial({ color: rimColor, metalness: 0.6, roughness: 0.3 }) : M.rim;
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(r0 * 1.02, r0 * 1.02, width * 0.86, 20), rimMat);
  rim.rotation.x = Math.PI / 2;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(r0 * 0.35, r0 * 0.35, width * 0.95, 10), M.tube);
  hub.rotation.x = Math.PI / 2;
  // Spokes make rotation visible.
  for (let k = 0; k < 5; k++) {
    const sp = new THREE.Mesh(new THREE.BoxGeometry(r0 * 1.7, 0.012, width * 0.9), M.tube);
    sp.rotation.z = (k / 5) * Math.PI;
    g.add(sp);
  }
  g.add(tyre, rim, hub);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

function driver(suit, helmet) {
  const M = mats();
  const g = new THREE.Group();
  const suitMat = new THREE.MeshStandardMaterial({ color: suit, roughness: 0.75 });
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.32, 4, 10), suitMat);
  torso.position.set(-0.02, 0.5, 0); torso.rotation.z = 0.28; g.add(torso);
  const helmetMat = new THREE.MeshPhysicalMaterial({ color: helmet, roughness: 0.25, clearcoat: 1, metalness: 0.1 });
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 20, 14), helmetMat);
  head.position.set(0.05, 0.86, 0); head.scale.set(1.08, 1, 0.95); g.add(head);
  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.152, 16, 8, -0.9, 1.8, 1.1, 0.7), M.visor);
  visor.position.copy(head.position); visor.scale.copy(head.scale); g.add(visor);
  for (const side of [-1, 1]) {
    const upper = tube([0.0, 0.64, side * 0.17], [0.2, 0.47, side * 0.2], 0.05, suitMat);
    const fore = tube([0.2, 0.47, side * 0.2], [0.38, 0.47, side * 0.16], 0.045, suitMat);
    const glove = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), M.skin);
    glove.position.set(0.39, 0.47, side * 0.16);
    g.add(upper, fore, glove);
    const thigh = tube([-0.05, 0.27, side * 0.1], [0.38, 0.3, side * 0.12], 0.075, suitMat);
    const shin = tube([0.38, 0.3, side * 0.12], [0.72, 0.18, side * 0.1], 0.06, suitMat);
    g.add(thigh, shin);
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.userData.head = head;
  return g;
}

export function buildKart(spec, { color = spec.color, number = 1, helmet = 0xffffff, suit = 0x222a35 } = {}) {
  const M = mats();
  const root = new THREE.Group();
  const body = new THREE.Group(); // rolls/pitches with load transfer
  root.add(body);
  const paint = bodyPaint(color);
  const twin = spec.seats > 1;
  const L = spec.wheelbase, W = spec.track;
  const fx = L * spec.cgFront, rx = -L * (1 - spec.cgFront); // axle x positions relative to CG
  const rF = 0.13, rR = 0.14;

  // Chassis rails and cross members.
  const railY = 0.07, halfIn = twin ? 0.42 : 0.3;
  for (const s of [-1, 1]) {
    body.add(tube([rx - 0.1, railY, s * halfIn], [fx + 0.15, railY, s * halfIn * 0.8], 0.016, M.tube));
  }
  body.add(tube([rx, railY, -W / 2], [rx, railY, W / 2], 0.025, M.tube)); // rear axle
  body.add(tube([fx, railY, -halfIn], [fx, railY, halfIn], 0.016, M.tube));
  body.add(tube([fx - 0.4, railY, -halfIn], [fx - 0.4, railY, halfIn], 0.014, M.tube));

  // Floor tray.
  const floor = new THREE.Mesh(new THREE.BoxGeometry(L * 0.9, 0.01, halfIn * 2), M.black);
  floor.position.set((fx + rx) / 2 + 0.05, railY + 0.01, 0); body.add(floor);

  // Front nose fairing (rounded wedge).
  const noseGeo = new RoundedBoxGeometry(0.42, 0.2, W * 0.95, 3, 0.07);
  const nose = new THREE.Mesh(noseGeo, paint);
  nose.position.set(fx + 0.32, 0.16, 0); nose.rotation.z = -0.08; body.add(nose);
  // Front panel ("nassau") in front of the driver's legs.
  const panel = new THREE.Mesh(new RoundedBoxGeometry(0.06, 0.2, twin ? 0.9 : 0.4, 2, 0.03), paint);
  panel.position.set(fx - 0.02, 0.25, 0); panel.rotation.z = 0.45; body.add(panel);
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.2), new THREE.MeshStandardMaterial({ map: numberPlate(number), roughness: 0.5, transparent: true }));
  plate.position.set(fx + 0.0, 0.34, 0); plate.rotation.y = Math.PI / 2; plate.rotation.x = 0; plate.rotateX(-0.35);
  body.add(plate);

  // Side pods.
  for (const s of [-1, 1]) {
    const pod = new THREE.Mesh(new RoundedBoxGeometry(L * 0.62, 0.17, 0.24, 3, 0.06), paint);
    pod.position.set((fx + rx) / 2 + 0.02, 0.15, s * (W / 2 - 0.02)); body.add(pod);
  }
  // Wrap-around rear bumper (black plastic).
  const rb = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.13, W + 0.2, 3, 0.05), M.black);
  rb.position.set(rx - 0.3, 0.12, 0); body.add(rb);

  // Seat(s), steering wheel(s), drivers.
  const seatXs = twin ? [[-0.05, -0.24], [-0.05, 0.24]] : [[-0.08, 0]];
  const drivers = [];
  seatXs.forEach(([sx, sz], k) => {
    const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.17, 0.42, 14, 1, true, Math.PI * 0.5, Math.PI), M.seat);
    seat.material.side = THREE.DoubleSide;
    seat.position.set(sx - 0.05, 0.33, sz); seat.rotation.z = 0.3; body.add(seat);
    const col = tube([sx + 0.45, 0.47, sz], [fx - 0.02, 0.2, sz], 0.012, M.tube); body.add(col);
    const wheelS = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.016, 8, 24), M.black);
    wheelS.position.set(sx + 0.45, 0.48, sz); wheelS.rotation.y = Math.PI / 2; wheelS.rotateX(0.35);
    body.add(wheelS);
    const d = driver(k === 0 ? suit : 0x5a2a2a, k === 0 ? helmet : 0xdedede);
    d.position.set(sx - 0.05, 0.02, sz); body.add(d);
    drivers.push({ group: d, wheel: wheelS });
  });

  // Engine on the right of the rear, with exhaust.
  const eng = new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.28, 0.24, 2, 0.04), M.engine);
  eng.position.set(rx + 0.12, 0.26, W / 2 - 0.3); body.add(eng);
  const head = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.2, 12), M.engine);
  head.position.set(rx + 0.12, 0.46, W / 2 - 0.3); head.rotation.z = 0.4; body.add(head);
  const ex = tube([rx + 0.2, 0.3, W / 2 - 0.18], [rx - 0.25, 0.26, W / 2 - 0.12], 0.035, M.exhaust); body.add(ex);
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.22, 12), M.black);
  tank.position.set(fx - 0.25, 0.18, 0); tank.rotation.x = Math.PI / 2; body.add(tank);

  // Wheels. Front pair steer; all spin.
  const wheels = [];
  const fl = wheel(rF, 0.13), fr = wheel(rF, 0.13), rl = wheel(rR, 0.2), rr = wheel(rR, 0.2);
  const fPivotL = new THREE.Group(), fPivotR = new THREE.Group();
  fPivotL.position.set(fx, rF, -W / 2); fPivotR.position.set(fx, rF, W / 2);
  fPivotL.add(fl); fPivotR.add(fr);
  rl.position.set(rx, rR, -W / 2 - 0.02); rr.position.set(rx, rR, W / 2 + 0.02);
  root.add(fPivotL, fPivotR, rl, rr);
  wheels.push(fl, fr, rl, rr);

  body.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });

  root.userData = { body, wheels, steerPivots: [fPivotL, fPivotR], drivers, paint, nose, rb, eyeHeight: 0.92, eyeX: seatXs[0][0] + 0.06, eyeZ: seatXs[0][1] };
  return root;
}

// Apply the kart's dynamic state to its model (interpolated pose set by caller).
export function updateKartVisual(obj, kart, dt) {
  const u = obj.userData;
  const delta = kart.delta;
  u.steerPivots[0].rotation.y = -delta;
  u.steerPivots[1].rotation.y = -delta;
  for (const w of u.wheels) w.rotation.z = -kart.wheelRot;
  for (const d of u.drivers) d.wheel.rotation.x = 0.35 + kart.steer * 1.2;
  // Body roll/pitch from accelerations (small, karts are stiff).
  const roll = Math.max(-0.05, Math.min(0.05, -kart.ay * 0.004));
  const pitch = Math.max(-0.04, Math.min(0.04, kart.ax * 0.003));
  u.body.rotation.x += (roll - u.body.rotation.x) * Math.min(1, dt * 10);
  u.body.rotation.z += (pitch - u.body.rotation.z) * Math.min(1, dt * 10);
  // Driver leans into corners.
  for (const d of u.drivers) d.group.rotation.x = Math.max(-0.2, Math.min(0.2, -kart.ay * 0.012));
  // Damage: bent nose and loose bumper.
  const dm = kart.damage;
  if (dm) {
    u.nose.rotation.y = (dm.left - dm.right) * 0.25;
    u.nose.position.y = 0.16 - dm.front * 0.06;
    u.rb.rotation.y = (dm.rear) * 0.2;
    // Bent front stub axles: visible camber on the damaged side.
    u.steerPivots[0].rotation.x = -dm.left * 0.25;
    u.steerPivots[1].rotation.x = dm.right * 0.25;
  }
}
