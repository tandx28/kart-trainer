// Animated low-poly crowd. Each person is six instanced parts (torso, head, two legs, two
// arms) with joints at the hips and shoulders, so people can walk, cheer, sit and eat,
// wave, or hold up a phone. All people of the venue share one set of instanced meshes
// (6 draw calls) and are posed procedurally every frame.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const HIP_Y = 0.86, SHOULDER_Y = 1.42;

function colorize(geo, hex) {
  const c = new THREE.Color(hex), n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo;
}

export class Crowd {
  constructor() { this.people = []; }

  // p: { x, z, y = 0, yaw, color, kind: 'stand'|'cheer'|'walk'|'sit'|'eat'|'wave'|'phone',
  //      path: [[x, z], [x, z]] (walkers ping-pong between the ends), speed, scale }
  add(p) {
    this.people.push({ y: 0, scale: 1, speed: 1.2, phase: Math.random() * 100, t: Math.random(), dir: 1, ...p });
    return this;
  }

  build() {
    const N = Math.max(1, this.people.length);
    const torso = new THREE.CapsuleGeometry(0.19, 0.42, 3, 8); torso.translate(0, 1.2, 0);
    const head = mergeGeometries([
      colorize(new THREE.SphereGeometry(0.12, 10, 8).translate(0, 1.66, 0), 0xc89a76),
      colorize(new THREE.SphereGeometry(0.125, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 1.69, -0.01), 0x1b1512),
    ]);
    // Limbs hang from their joint at the origin.
    const leg = mergeGeometries([
      colorize(new THREE.CapsuleGeometry(0.085, 0.66, 2, 6).translate(0, -0.42, 0), 0x2a2f3a),
      colorize(new THREE.BoxGeometry(0.13, 0.08, 0.26).translate(0, -0.82, 0.05), 0x111111),
    ]);
    const arm = mergeGeometries([
      new THREE.CapsuleGeometry(0.06, 0.44, 2, 6).translate(0, -0.27, 0),
    ]);
    const hand = colorize(new THREE.SphereGeometry(0.055, 6, 5).translate(0, -0.55, 0), 0xc89a76);
    const armGeo = mergeGeometries([colorize(arm, 0xffffff), hand]);
    const shirt = new THREE.MeshStandardMaterial({ roughness: 0.85 });
    const vc = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
    const shirtVc = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
    this.parts = {
      torso: new THREE.InstancedMesh(torso, shirt, N),
      head: new THREE.InstancedMesh(head, vc, N),
      legL: new THREE.InstancedMesh(leg, vc, N),
      legR: new THREE.InstancedMesh(leg, vc, N),
      armL: new THREE.InstancedMesh(armGeo, shirtVc, N),
      armR: new THREE.InstancedMesh(armGeo, shirtVc, N),
    };
    const col = new THREE.Color();
    this.people.forEach((p, k) => {
      col.setHex(p.color);
      this.parts.torso.setColorAt(k, col);
      this.parts.armL.setColorAt(k, col); this.parts.armR.setColorAt(k, col); // sleeves (hands tinted slightly)
    });
    const g = new THREE.Group();
    for (const m of Object.values(this.parts)) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.castShadow = true; m.frustumCulled = false;
      g.add(m);
    }
    this.group = g;
    this._m = new THREE.Matrix4(); this._b = new THREE.Matrix4(); this._j = new THREE.Matrix4();
    this._q = new THREE.Quaternion(); this._e = new THREE.Euler(); this._v = new THREE.Vector3(); this._s = new THREE.Vector3();
    this.update(0, 0, []);
    return g;
  }

  // Pose everyone. karts: objects with x, z (for cheering when a kart goes past).
  update(time, dt, karts) {
    if (!this.parts) return;
    const P = this.parts, base = this._b, joint = this._j, out = this._m, q = this._q, e = this._e, v = this._v, s = this._s;
    this.people.forEach((p, k) => {
      const ph = time * 1.0 + p.phase;
      let x = p.x, z = p.z, yaw = p.yaw, bob = 0, y = p.y;
      let legL = 0, legR = 0, armLx = 0.05, armRx = 0.05, armLz = 0.08, armRz = -0.08;
      switch (p.kind) {
        case 'walk': {
          const [a, b] = p.path;
          const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
          p.t += (p.dir * p.speed * dt) / len;
          if (p.t > 1) { p.t = 1; p.dir = -1; } else if (p.t < 0) { p.t = 0; p.dir = 1; }
          x = a[0] + (b[0] - a[0]) * p.t; z = a[1] + (b[1] - a[1]) * p.t;
          yaw = Math.atan2(b[0] - a[0], b[1] - a[1]) + (p.dir < 0 ? Math.PI : 0);
          const w = Math.sin(ph * 6 * p.speed);
          legL = w * 0.5; legR = -w * 0.5; armLx = -w * 0.4; armRx = w * 0.4;
          bob = Math.abs(Math.cos(ph * 6 * p.speed)) * 0.04;
          break;
        }
        case 'cheer': {
          // Excited when a kart is close: arms up, jumping.
          let near = 0;
          for (const kt of karts) { const d2 = (kt.x - x) ** 2 + (kt.z - z) ** 2; if (d2 < 400) near = Math.max(near, 1 - Math.sqrt(d2) / 20); }
          const lift = Math.max(near, 0.15 + 0.15 * Math.sin(ph * 0.7));
          const wave = Math.sin(ph * 9) * 0.35;
          armLx = -lift * 2.6 + wave * lift; armRx = -lift * 2.6 - wave * lift;
          armLz = 0.3 * lift; armRz = -0.3 * lift;
          bob = near > 0.3 ? Math.abs(Math.sin(ph * 8)) * 0.18 * near : 0;
          break;
        }
        case 'sit':
        case 'eat': {
          y += 0.65 - HIP_Y + 0.02; // hips on a stool/bench
          legL = legR = -1.45; // thighs forward
          armLx = -0.5; armRx = -0.5;
          if (p.kind === 'eat') {
            const c = (Math.sin(ph * 1.6) + 1) / 2; // hand to mouth and back
            armRx = -0.6 - c * 1.7; armRz = -0.25 * c;
          } else armLx = armRx = -0.35 + Math.sin(ph * 0.8) * 0.1; // chatting
          bob = Math.sin(ph * 1.3) * 0.01;
          break;
        }
        case 'wave': armRx = -2.7; armRz = -0.25 + Math.sin(ph * 7) * 0.45; break; // marshal / greeter
        case 'phone': armRx = -1.45; armLx = -1.3; armLz = 0.45; break; // filming the action
        default: armLx = 0.05 + Math.sin(ph * 0.9) * 0.04; armRx = 0.05 - Math.sin(ph * 0.9) * 0.04; bob = Math.sin(ph * 0.5) * 0.008;
      }
      q.setFromAxisAngle(UP, yaw); v.set(x, y + bob, z); s.setScalar(p.scale);
      base.compose(v, q, s);
      P.torso.setMatrixAt(k, base); P.head.setMatrixAt(k, base);
      const limb = (mesh, jx, jy, rx, rz) => {
        e.set(rx, 0, rz); q.setFromEuler(e); v.set(jx, jy, 0); s.set(1, 1, 1);
        joint.compose(v, q, s); out.multiplyMatrices(base, joint); mesh.setMatrixAt(k, out);
      };
      limb(P.legL, -0.1, HIP_Y, legL, 0); limb(P.legR, 0.1, HIP_Y, legR, 0);
      limb(P.armL, -0.27, SHOULDER_Y, armLx, armLz); limb(P.armR, 0.27, SHOULDER_Y, armRx, armRz);
    });
    for (const m of Object.values(P)) m.instanceMatrix.needsUpdate = true;
  }
}

const UP = new THREE.Vector3(0, 1, 0);
