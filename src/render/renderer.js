// Rendering: scene graph, lighting (day sun + IBL, night floodlights), sky, post
// processing, cameras, learning overlays and tyre effects.
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { buildCircuit } from './trackMesh.js';
import { buildKart, updateKartVisual } from './kartMesh.js';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';
import { speedZone, brakePoints } from '../track/racingLine.js';
import * as TX from './textures.js';

// Blender's skies are in physical radiance; these scale them to the game's lights and exposure.
const SKY_SCALE = { day: { bg: 0.075, env: 0.09 }, night: { bg: 1.0, env: 2.2 } };

export const QUALITY = {
  // maxPR caps the effective device pixel ratio (Retina screens otherwise render 4x pixels).
  low: { maxPR: 1.0, shadows: 1024, post: false, ao: false, bloom: false, msaa: 0 },
  medium: { maxPR: 1.25, shadows: 2048, post: true, ao: false, bloom: true, msaa: 2 },
  high: { maxPR: 1.5, shadows: 2048, post: true, ao: false, bloom: true, msaa: 4 },
  ultra: { maxPR: 2.0, shadows: 4096, post: true, ao: true, bloom: true, msaa: 4 },
};

const SpeedBlurShader = {
  uniforms: { tDiffuse: { value: null }, strength: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float strength; varying vec2 vUv;
    void main(){
      vec2 c = vec2(0.5, 0.55);
      vec2 dir = vUv - c;
      float mask = smoothstep(0.12, 0.75, length(dir));
      vec4 acc = vec4(0.0);
      float s = strength * mask;
      for (int i = 0; i < 8; i++) {
        float t = float(i) / 7.0;
        acc += texture2D(tDiffuse, vUv - dir * s * t * 0.12);
      }
      gl_FragColor = acc / 8.0;
    }`,
};

const UPV = new THREE.Vector3(0, 1, 0);
const ZONE_COL = { max: new THREE.Color(0xe53935), mid: new THREE.Color(0x3d8bff), min: new THREE.Color(0xffc21a) };

export class GameRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.05, 3000);
    this.kartObjs = new Map();
    this.settings = { quality: 'high', motionBlur: true, shadows: true, renderScale: 1 };
    this.night = false;
    this.camState = { pos: new THREE.Vector3(), look: new THREE.Vector3(), yaw: 0, init: false };
    this._setupLights();
    this._setupSky();
    this._setupEffects();
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  _setupLights() {
    const sun = (this.sun = new THREE.DirectionalLight(0xfff1dc, 3.0));
    sun.castShadow = true;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.045; // avoids shadow acne on the small kart parts
    const sc = sun.shadow.camera;
    sc.left = -45; sc.right = 45; sc.top = 45; sc.bottom = -45; sc.near = 1; sc.far = 400;
    this.scene.add(sun, sun.target);
    this.hemi = new THREE.HemisphereLight(0xcfe3ff, 0x4c5a32, 0.55);
    this.scene.add(this.hemi);
    // Pool of floodlight spots repositioned to the poles nearest the camera at night.
    this.spots = [];
    for (let k = 0; k < 12; k++) {
      const sp = new THREE.SpotLight(0xfff2dc, 0, 75, 0.95, 0.75, 1.3);
      this.scene.add(sp, sp.target);
      this.spots.push(sp);
    }
  }

  _setupSky() {
    const sky = (this.sky = new Sky());
    sky.scale.setScalar(4500);
    const u = sky.material.uniforms;
    u.turbidity.value = 2.5; u.rayleigh.value = 1.1; u.mieCoefficient.value = 0.003; u.mieDirectionalG.value = 0.82;
    if (u.cloudCoverage) { u.cloudCoverage.value = 0.32; u.cloudDensity.value = 0.45; u.cloudScale.value = 0.00025; }
    this.sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 48), THREE.MathUtils.degToRad(215));
    u.sunPosition.value.copy(this.sunDir);
    this.scene.add(sky);
    // Night sky dome with stars.
    const domeMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false,
      uniforms: {},
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `varying vec3 vP; void main(){ float h = max(vP.y, 0.0);
        vec3 top = vec3(0.012,0.02,0.05), hor = vec3(0.09,0.07,0.08);
        vec3 col = mix(hor, top, pow(h, 0.45));
        gl_FragColor = vec4(col, 1.0); }`,
    });
    this.nightDome = new THREE.Mesh(new THREE.SphereGeometry(4000, 32, 16), domeMat);
    const starGeo = new THREE.BufferGeometry();
    const sp = [];
    for (let k = 0; k < 1500; k++) {
      const v = new THREE.Vector3().randomDirection();
      if (v.y < 0.08) v.y = Math.abs(v.y) + 0.08;
      v.normalize().multiplyScalar(3800); sp.push(v.x, v.y, v.z);
    }
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    this.stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0.8, depthWrite: false }));
    this.nightDome.add(this.stars);
    this.nightDome.visible = false;
    this.scene.add(this.nightDome);
    this._buildEnvMaps();
    this._loadBlenderSky();
  }

  // Physically based day and night skies rendered in Blender (tools/blender/build_world.py):
  // half-float EXR panoramas used as the visible sky and, through PMREM, as the image-based
  // light. Until they load (or if they fail) the procedural sky above is used.
  _loadBlenderSky() {
    const base = new URL('./env/', document.baseURI).href;
    const exr = (f) => new EXRLoader().loadAsync(base + f);
    Promise.all([fetch(base + 'sky.json').then((r) => (r.ok ? r.json() : Promise.reject(new Error('sky.json')))), exr('sky-day.exr'), exr('sky-night.exr')]).then(([meta, day, night]) => {
      for (const t of [day, night]) t.mapping = THREE.EquirectangularReflectionMapping;
      const pm = new THREE.PMREMGenerator(this.renderer);
      // Turn the panorama so Blender's sun sits exactly where the game's sun light comes from
      // (the background is looked up with backgroundRotation applied to the view direction).
      const yaw = (meta.day.sunUV[0] - 0.5) * 2 * Math.PI - Math.atan2(this.sunDir.z, this.sunDir.x);
      this.bsky = { meta, day, night, envDay: pm.fromEquirectangular(day).texture, envNight: pm.fromEquirectangular(night).texture, yaw };
      pm.dispose();
      this.setNight(this.night);
    }).catch(() => { /* keep the procedural sky */ });
  }

  _buildEnvMaps() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    const skyCopy = new Sky(); skyCopy.scale.setScalar(1000);
    Object.keys(this.sky.material.uniforms).forEach((k) => { skyCopy.material.uniforms[k].value = this.sky.material.uniforms[k].value; });
    envScene.add(skyCopy);
    this.envDay = pmrem.fromScene(envScene, 0.02).texture;
    const nScene = new THREE.Scene();
    nScene.background = new THREE.Color(0x0b0d14);
    const glow = new THREE.Mesh(new THREE.SphereGeometry(5, 8, 8), new THREE.MeshBasicMaterial({ color: 0x9a8f7a, side: THREE.BackSide }));
    nScene.add(glow);
    this.envNight = pmrem.fromScene(nScene, 0.04).texture;
    pmrem.dispose();
  }

  _setupEffects() {
    // Skid marks: ring buffer of instanced quads lying on the road.
    const g = new THREE.PlaneGeometry(0.16, 0.45); g.rotateX(-Math.PI / 2);
    const m = new THREE.MeshBasicMaterial({ map: TX.skidMark(), transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, color: 0x000000 });
    this.skidMax = 5000;
    this.skids = new THREE.InstancedMesh(g, m, this.skidMax);
    this.skids.count = 0; this.skidHead = 0;
    this.skids.frustumCulled = false;
    this.scene.add(this.skids);
    // Smoke sprites.
    this.smoke = [];
    const smat = new THREE.SpriteMaterial({ map: TX.smokeSprite(), transparent: true, depthWrite: false, opacity: 0 });
    for (let k = 0; k < 90; k++) {
      const s = new THREE.Sprite(smat.clone());
      s.visible = false; s.userData = { life: 0, vx: 0, vz: 0 };
      this.scene.add(s); this.smoke.push(s);
    }
    this.smokeHead = 0;
  }

  // Blender-built world assets (textures, track maps, trees). Circuits built before they
  // arrived are rebuilt the next time their track is shown.
  setWorldAssets(a) {
    this.worldAssets = a;
    for (const c of this._circuits?.values() || []) if (c !== this.circuit) disposeTree(c.group);
    this._staleCircuit = this.circuit;
    this._circuits = new Map();
  }

  setTrack(world) {
    this.trackDef = world.track.def;
    // Circuits are cached per track: rebuilding meshes and textures is the slow part of
    // switching sessions, so keep built circuits and just swap them in and out.
    if (this.circuit) this.scene.remove(this.circuit.group);
    if (this._staleCircuit) { disposeTree(this._staleCircuit.group); this._staleCircuit = null; }
    this._circuits ||= new Map();
    if (this.overlay) { this.scene.remove(this.overlay); disposeTree(this.overlay); }
    if (this.dynLine) { this.scene.remove(this.dynLine); disposeTree(this.dynLine); this.dynLine = null; }
    this.world = world;
    const tr = world.track;
    this.circuit = this._circuits.get(tr.def.id);
    if (!this.circuit) {
      const wa = this.worldAssets;
      this.circuit = buildCircuit(tr, { detail: wa?.detail?.[tr.def.id], trees: wa?.trees, timeUniform: (this.uTime ||= { value: 0 }), line: world.line, anisotropy: this.maxAniso, trackName: (tr.def.signName || tr.def.name.toUpperCase()), scenery: tr.def.scenery || {}, seed: tr.def.id.length });
      this._circuits.set(tr.def.id, this.circuit);
    } else if (this._bAnim?.size || this.circuit.barrier.dirty) {
      // Re-stack tyre walls knocked about in the previous session.
      const b = this.circuit.barrier, m = new THREE.Matrix4(), q = new THREE.Quaternion();
      b.base.forEach((p, k) => { b.positions[k] = [...p]; q.setFromAxisAngle(UPV, b.rot[k]); m.compose(new THREE.Vector3(p[0], 0, p[1]), q, new THREE.Vector3(1, 1, 1)); b.mesh.setMatrixAt(k, m); });
      b.mesh.instanceMatrix.needsUpdate = true;
      b.dirty = false;
    }
    this._bAnim?.clear();
    this.circuit.barrier.mesh.castShadow = this.settings.quality === 'high' || this.settings.quality === 'ultra';
    this.scene.add(this.circuit.group);
    this.skids.count = 0; this.skidHead = 0;
    this._buildIndoor(tr);
    this.setNight(this.night);
  }

  _buildIndoor(tr) {
    if (this.roof) { this.scene.remove(this.roof); disposeTree(this.roof); this.roof = null; }
    if (!tr.def.indoor) return;
    // Indoor venues: hall walls and a roof with light panels.
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < tr.n; i++) { minX = Math.min(minX, tr.x[i]); maxX = Math.max(maxX, tr.x[i]); minZ = Math.min(minZ, tr.z[i]); maxZ = Math.max(maxZ, tr.z[i]); }
    const pad = 14, w = maxX - minX + pad * 2, d = maxZ - minZ + pad * 2, h = 9;
    const g = new THREE.Group();
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x23272e, roughness: 0.85, side: THREE.BackSide });
    const hall = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
    hall.position.set((minX + maxX) / 2, h / 2 - 0.01, (minZ + maxZ) / 2);
    hall.receiveShadow = true;
    g.add(hall);
    const panelMat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: tr.def.neon ? 0x8a3cff : 0xffffff, emissiveIntensity: 2.2 });
    for (let x = minX - pad + 8; x < maxX + pad - 4; x += 14) for (let z = minZ - pad + 8; z < maxZ + pad - 4; z += 14) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(6, 0.5), panelMat);
      p.rotation.x = Math.PI / 2; p.position.set(x, h - 0.05, z); g.add(p);
    }
    this.roof = g;
    this.scene.add(g);
  }

  addKart(kart, opts = {}) {
    const obj = buildKart(kart.spec, { color: kart.color, number: kart.id + 1, helmet: opts.helmet ?? 0xffffff, suit: opts.suit, livery: kart.color === kart.spec.color ? this.trackDef?.liveries?.[kart.spec.id] : undefined });
    if (opts.ghost) {
      obj.traverse((o) => {
        if (o.isMesh) {
          o.material = o.material.clone();
          o.material.userData.shared = false;
          o.material.transparent = true; o.material.opacity = 0.28; o.material.depthWrite = false;
          o.castShadow = false;
        }
      });
    }
    this.scene.add(obj);
    this.kartObjs.set(kart, obj);
    return obj;
  }

  removeKarts() {
    for (const [, o] of this.kartObjs) { this.scene.remove(o); disposeTree(o); }
    this.kartObjs.clear();
  }

  // Learning overlays: racing line coloured by speed zone, brake boards, turn-in cones,
  // corner number boards.
  // guide: optional { line, profile } (e.g. the line learned from players' laps).
  buildOverlays(world, spec, guide = null) {
    if (this.overlay) { this.scene.remove(this.overlay); disposeTree(this.overlay); }
    const tr = world.track, line = guide?.line || world.line, prof = guide?.profile || world.idealProfile(spec);
    const g = new THREE.Group();
    const n = tr.n;
    const pos = new Float32Array(n * 2 * 3), col = new Float32Array(n * 2 * 3), idx = [];
    for (let i = 0; i < n; i++) {
      const o = line.offset[i];
      const c = ZONE_COL[speedZone(prof.v[i], prof.vTop)];
      for (const [k, d] of [[0, o - 0.16], [1, o + 0.16]]) {
        pos.set([tr.x[i] + tr.nx[i] * d, 0.031, tr.z[i] + tr.nz[i] * d], (i * 2 + k) * 3);
        col.set([c.r, c.g, c.b], (i * 2 + k) * 3);
      }
      const a = i * 2, b = ((i + 1) % n) * 2;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    lg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    lg.setIndex(idx);
    const lineMesh = new THREE.Mesh(lg, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, toneMapped: false }));
    lineMesh.name = 'racingLine';
    g.add(lineMesh);
    this.lineMesh = lineMesh;

    const markers = new THREE.Group(); markers.name = 'markers';
    const brakeTex = TX.textPanel('BRAKE', { bg: '#c62828', accent: '#ffffff', w: 512, h: 256, font: 'bold 130px system-ui, sans-serif' });
    const brakeMat = new THREE.MeshStandardMaterial({ map: brakeTex, emissive: 0xffffff, emissiveMap: brakeTex, emissiveIntensity: 0.25, side: THREE.DoubleSide });
    const barMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, polygonOffset: true, polygonOffsetFactor: -6, depthWrite: false });
    const coneMat = new THREE.MeshStandardMaterial({ color: 0xff7a00, roughness: 0.5 });
    const coneGeo = new THREE.ConeGeometry(0.16, 0.45, 12);
    for (const bp of brakePoints(tr, prof)) {
      const i = bp.i;
      // Board on the outside of the upcoming corner.
      let kAhead = 0;
      for (let o = 0; o < 40; o++) kAhead += tr.curv[(i + o) % n];
      const side = kAhead > 0 ? -1 : 1;
      const p = tr.pointAt(bp.s, side * (tr.halfWidth + 0.9));
      const board = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.45), brakeMat);
      board.position.set(p.x, 0.65, p.z); board.rotation.y = -p.heading - Math.PI / 2;
      markers.add(board);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.45), coneMat);
      post.position.set(p.x, 0.22, p.z); markers.add(post);
      // Bar painted across the racing line at the braking point.
      const lp = tr.pointAt(bp.s, line.offset[i]);
      const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.25, 1.6), barMat);
      bar.rotation.x = -Math.PI / 2; bar.rotation.z = -lp.heading; bar.position.set(lp.x, 0.033, lp.z);
      markers.add(bar);
      // Turn-in cone at the end of the braking zone, at the line's edge position.
      let j = i; while (prof.braking[j % n] && j - i < 200) j++;
      const ti = j % n;
      const cp = tr.pointAt(tr.s[ti], line.offset[ti] + Math.sign(line.offset[ti] || 1) * 0.9);
      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.position.set(cp.x, 0.24, cp.z); cone.castShadow = true;
      markers.add(cone);
    }
    g.add(markers);
    this.markers = markers;

    // Corner number boards (part of the learning set but always shown).
    for (const c of tr.corners) {
      const side = tr.curv[c.i] > 0 ? -1 : 1; // outside of the corner
      const clear = side > 0 ? tr.clearR[c.i] : tr.clearL[c.i];
      const p = tr.pointAt(c.s, side * (tr.halfWidth + clear + 0.9));
      const tex = TX.textPanel(c.name, { bg: '#111418', accent: '#ffc21a', w: 256, h: 256, font: 'bold 130px system-ui, sans-serif' });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1), new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.3, side: THREE.DoubleSide }));
      m.position.set(p.x, 1.5, p.z);
      m.lookAt(tr.x[(c.i - 30 + n) % n], 1.5, tr.z[(c.i - 30 + n) % n]);
      g.add(m);
    }
    this.overlay = g;
    this.scene.add(g);
  }

  setAids({ line = true, markers = true, dynamic = false } = {}) {
    if (this.lineMesh) this.lineMesh.visible = line;
    if (this.markers) this.markers.visible = markers;
    this.dynamicLineOn = dynamic;
    if (this.dynLine) this.dynLine.visible = dynamic;
  }

  // Dynamic optimal line: the next ~90 m of the racing line, coloured by what the driver
  // must do at their current speed: green = accelerate, yellow = lift, red = brake.
  // vAllow[j] is the fastest speed at point j from which every upcoming target speed can
  // still be reached with the kart's real braking; it is compared with the current speed.
  updateDynamicLine(world, kart, profile) {
    const N = 180;
    if (!this.dynLine) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(N * 2 * 4), 4).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(N * 2 * 2), 2));
      const idx = [];
      for (let j = 0; j < N - 1; j++) { const a = j * 2, b = a + 2; idx.push(a, a + 1, b, a + 1, b + 1, b); }
      g.setIndex(idx);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, map: TX.chevron(), depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8, toneMapped: false }));
      m.frustumCulled = false; m.renderOrder = 2;
      this.dynLine = m; this._vAllow = new Float32Array(N);
      this.scene.add(m);
    }
    const tr = world.track, line = world.line, n = tr.n, step = 1; // 0.5 m per point
    const st = kart.state, i0 = st.proj.i;
    const dec = profile.decel * 0.95, u = Math.max(0, kart.u);
    const va = this._vAllow;
    // Backward pass over the window (plus a look-ahead tail so corners just beyond count).
    let next = Infinity;
    for (let j = N - 1 + 60; j >= 0; j--) {
      const idx = (i0 + 3 + j * step) % n;
      const vHere = Math.min(profile.v[idx], Math.sqrt(next * next + 2 * dec * tr.ds * step));
      next = vHere;
      if (j < N) va[j] = vHere;
    }
    const pos = this.dynLine.geometry.attributes.position.array, col = this.dynLine.geometry.attributes.color.array, uv = this.dynLine.geometry.attributes.uv.array;
    const half = 0.28;
    for (let j = 0; j < N; j++) {
      const idx = (i0 + 3 + j * step) % n;
      const o = line.offset[idx];
      for (const [k, d] of [[0, o - half], [1, o + half]]) {
        const b = (j * 2 + k) * 3;
        pos[b] = tr.x[idx] + tr.nx[idx] * d; pos[b + 1] = 0.034; pos[b + 2] = tr.z[idx] + tr.nz[idx] * d;
        const c = (j * 2 + k) * 2; uv[c] = k; uv[c + 1] = (st.proj.s + j * tr.ds * step) / 1.6;
      }
      const ratio = u / Math.max(0.1, va[j]);
      let r, g2, bl;
      if (ratio > 1.02) { r = 1; g2 = 0.16; bl = 0.12; } // brake
      else if (ratio > 0.93) { r = 1; g2 = 0.8; bl = 0.1; } // lift / coast
      else { r = 0.1; g2 = 0.95; bl = 0.35; } // accelerate
      const fade = Math.min(1, j / 8) * Math.min(1, (N - j) / 30);
      for (let k = 0; k < 2; k++) { const c = (j * 2 + k) * 4; col[c] = r; col[c + 1] = g2; col[c + 2] = bl; col[c + 3] = 0.85 * fade; }
    }
    const geo = this.dynLine.geometry;
    geo.attributes.position.needsUpdate = true; geo.attributes.color.needsUpdate = true; geo.attributes.uv.needsUpdate = true;
  }

  // Compile every shader the scene can need (day and night sky included) without blocking
  // the page where the browser supports parallel shader compilation. Called behind the
  // loading screen so the first frame after it doesn't stall.
  async precompile() {
    const vis = [this.sky.visible, this.nightDome.visible];
    this.sky.visible = true; this.nightDome.visible = true;
    try {
      if (this.renderer.compileAsync) await this.renderer.compileAsync(this.scene, this.camera);
      else this.renderer.compile(this.scene, this.camera);
    } catch { /* a failed pre-compile only means shaders compile on first use */ }
    finally { [this.sky.visible, this.nightDome.visible] = vis; }
  }

  setNight(on) {
    this.night = on;
    const s = this.scene;
    const B = this.bsky;
    this.sky.visible = !on && !B;
    this.nightDome.visible = on && !B;
    s.environment = B ? (on ? B.envNight : B.envDay) : on ? this.envNight : this.envDay;
    s.environmentIntensity = on ? 0.35 : 0.45;
    if (B) {
      // Blender's sky is in physical units: scale it to the game's lighting.
      const k = on ? SKY_SCALE.night : SKY_SCALE.day;
      s.background = on ? B.night : B.day;
      s.backgroundIntensity = k.bg;
      s.environmentIntensity = k.env;
      s.backgroundRotation.set(0, B.yaw, 0);
      s.environmentRotation.set(0, B.yaw, 0);
    } else s.background = null;
    if (on) {
      // One fog object of one type for day and night: changing the fog type (or swapping
      // material maps) recompiles every shader and froze the game for a moment.
      (s.fog ||= new THREE.FogExp2(0, 0)).color.set(0x07090f); s.fog.density = 0.0016;
      this.sun.color.set(0xf3efe6); this.sun.intensity = 0.9; // overhead floodlight key (shadows)
      this.hemi.color.set(0x3a4560); this.hemi.groundColor.set(0x14161b); this.hemi.intensity = 0.32;
      this.renderer.toneMappingExposure = 0.95;
    } else {
      (s.fog ||= new THREE.FogExp2(0, 0)).color.set(0xa9bfd3); s.fog.density = 0.00042;
      this.sun.color.set(0xfff1dc); this.sun.intensity = 4.2;
      this.hemi.color.set(0xcfe3ff); this.hemi.groundColor.set(0x4c5a32); this.hemi.intensity = 0.45;
      this.renderer.toneMappingExposure = 0.62;
    }
    if (B) {
      // Fog fades distant scenery into the sky's own horizon colour.
      const h = B.meta[on ? 'night' : 'day'].horizon, k = (on ? SKY_SCALE.night : SKY_SCALE.day).bg;
      s.fog.color.setRGB(h[0] * k, h[1] * k, h[2] * k);
    }
    if (this.circuit) {
      for (const e of this.circuit.night.emissives) e.mat.emissiveIntensity = on ? e.on : (e.off ?? 0);
      if (this.circuit.night.glow) this.circuit.night.glow.opacity = on ? 0.75 : 0;
      // Matte surfaces under the floodlights: no glossy hot-spots on the asphalt and lines.
      this.circuit.group.traverse((o) => {
        if (o.name !== 'asphalt' || !o.material) return;
        const m = o.material;
        // Uniform-only changes (no needsUpdate), so the switch costs no shader compile.
        m.roughness = 1;
        m.envMapIntensity = on ? 0.15 : 1;
        m.normalScale.set(on ? 0.35 : 0.6, on ? 0.35 : 0.6);
      });
    }
    for (const sp of this.spots) sp.intensity = 0;
    if (this.bloom) this._tuneBloom();
  }

  applySettings(st) {
    this.settings = { ...this.settings, ...st };
    const q = QUALITY[this.settings.quality] || QUALITY.high;
    const sm = this.settings.shadows ? q.shadows : 0;
    this.renderer.shadowMap.enabled = sm > 0;
    if (sm && this.sun.shadow.mapSize.x !== sm) {
      this.sun.shadow.mapSize.set(sm, sm);
      this.sun.shadow.map?.dispose(); this.sun.shadow.map = null;
    }
    this.scene.traverse((o) => { if (o.material && o.material.needsUpdate !== undefined) o.material.needsUpdate = true; });
    // Tyre walls are ~2-3k instances: only cast shadows on the higher presets.
    if (this.circuit?.barrier) this.circuit.barrier.mesh.castShadow = this.settings.quality === 'high' || this.settings.quality === 'ultra';
    this._buildComposer(q);
    this.resize();
  }

  _buildComposer(q) {
    if (this.composer) { this.composer.dispose?.(); this.composer = null; }
    this.bloom = null; this.blurPass = null; this.gtao = null;
    if (!q.post) return;
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: q.msaa });
    const c = new EffectComposer(this.renderer, rt);
    c.addPass(new RenderPass(this.scene, this.camera));
    if (q.ao) {
      this.gtao = new GTAOPass(this.scene, this.camera, 4, 4);
      this.gtao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1.0, scale: 1.0 });
      this.gtao.blendIntensity = 0.85;
      c.addPass(this.gtao);
    }
    if (q.bloom) {
      this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.2, 0.4, 0.9);
      this._tuneBloom();
      c.addPass(this.bloom);
    }
    if (this.settings.motionBlur) {
      this.blurPass = new ShaderPass(SpeedBlurShader);
      c.addPass(this.blurPass);
    }
    c.addPass(new OutputPass());
    this.composer = c;
  }

  _tuneBloom() {
    if (!this.bloom) return;
    // Bloom runs on HDR values before tone mapping: by day only the sun glints/sky bleed,
    // at night lamps, signage and lit windows glow.
    this.bloom.strength = this.night ? 0.38 : 0.05;
    this.bloom.threshold = this.night ? 1.1 : 4.0;
    this.bloom.radius = this.night ? 0.45 : 0.2;
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    const q = QUALITY[this.settings.quality] || QUALITY.high;
    const pr = Math.min(window.devicePixelRatio || 1, q.maxPR) * (this.settings.renderScale ?? 1) * (this.dynScale ?? 1);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.composer) { this.composer.setPixelRatio(pr); this.composer.setSize(w, h); }
  }

  // Place karts (interpolated), update effects and cameras, then draw.
  render(dt, alpha, view) {
    const { focus, mode, lookBack, menuOrbit, tvCam } = view;
    for (const [k, obj] of this.kartObjs) {
      if (k.hidden) { obj.visible = false; continue; }
      obj.visible = true;
      const x = k.px + (k.x - k.px) * alpha, z = k.pz + (k.z - k.pz) * alpha;
      let dh = k.h - k.ph; if (dh > Math.PI) dh -= 2 * Math.PI; if (dh < -Math.PI) dh += 2 * Math.PI;
      obj.position.set(x, 0.0, z);
      obj.rotation.y = -(k.ph + dh * alpha);
      updateKartVisual(obj, k, dt, k === focus && mode === 'helmet' && !menuOrbit && !tvCam);
      if (!k.isGhost) this._tyreFx(k, dt);
    }
    this._updateSmoke(dt);
    this._updateBarriers(dt);
    this._updateCamera(dt, focus, mode, lookBack, menuOrbit, tvCam);
    if (this._shake > 0.0005) {
      const s = this._shake;
      this.camera.position.x += (Math.random() - 0.5) * s; this.camera.position.y += (Math.random() - 0.5) * s; this.camera.position.z += (Math.random() - 0.5) * s;
      this._shake *= Math.exp(-dt * 9);
    }
    this._updateLights(focus);
    if (this.sky.material.uniforms.time) this.sky.material.uniforms.time.value += dt;
    if (this.uTime) this.uTime.value += dt;
    // Animate the venue crowd (cheering reacts to nearby karts).
    if (this.circuit?.crowd) {
      this._crowdT = (this._crowdT || 0) + dt;
      this.circuit.crowd.update(this._crowdT, dt, this._kartList || (this._kartList = []));
      this._kartList.length = 0;
      for (const [k] of this.kartObjs) if (!k.isGhost) this._kartList.push(k);
    }
    if (this.blurPass) {
      const v = focus ? Math.abs(focus.u) : 0;
      const target = mode === 'chase' || mode === 'tv' ? 0 : Math.max(0, (v - 12) / 10) * 0.6;
      this.blurPass.uniforms.strength.value += (target - this.blurPass.uniforms.strength.value) * Math.min(1, dt * 4);
      this.blurPass.enabled = this.blurPass.uniforms.strength.value > 0.01;
    }
    // Skip passes that would have no visible effect this frame.
    if (this.bloom) this.bloom.enabled = this.night || !!this.world?.track.def.indoor;
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }

  // ---- Tyre-wall impacts ----
  // Stacks near the contact point get an impulse away from the track, wobble on a damped
  // spring, tilt, and settle slightly displaced (as real tyre walls do).
  barrierHit(x, z, nx, nz, speed, isPlayer) {
    const b = this.circuit?.barrier;
    if (!b || speed < 0.8) return;
    // Scraping along a wall fires contacts every physics step; animate at most ~10x/s.
    const now = performance.now();
    if (now - (this._lastHitT || 0) < 100 && speed < (this._lastHitV || 0) * 1.5) return;
    this._lastHitT = now; this._lastHitV = speed;
    this._bAnim ||= new Map();
    const cx = Math.floor(x / 2), cz = Math.floor(z / 2);
    const mag = Math.min(2.2, speed * 0.16);
    for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gz = cz - 1; gz <= cz + 1; gz++) {
      for (const k of b.grid.get(gx + ',' + gz) || []) {
        const [px, pz] = b.positions[k];
        const d = Math.hypot(px - x, pz - z);
        if (d > 1.7) continue;
        const f = Math.exp(-(d * d) / 0.9);
        const a = this._bAnim.get(k) || { ox: 0, oz: 0, vx: 0, vz: 0, rx: 0, rz: 0, tilt: 0, vt: 0 };
        a.vx -= nx * mag * f; a.vz -= nz * mag * f;
        a.vt += mag * f * 2.2;
        // Stacks spring back to their place so the visible tyres always match the collider.
        a.dx = -nx; a.dz = -nz;
        this._bAnim.set(k, a);
        b.dirty = true;
      }
    }
    // Rubber dust from the impact.
    const n = Math.min(4, 1 + Math.floor(speed / 3));
    for (let i = 0; i < n; i++) this._puff(x + (Math.random() - 0.5) * 0.6, z + (Math.random() - 0.5) * 0.6, { worldVelocity: () => ({ x: -nx * 2, z: -nz * 2 }) }, 0x5b5348);
    if (isPlayer && speed > 2.5) this.shakeCamera(Math.min(0.08, speed * 0.01));
  }

  shakeCamera(amount) {
    // Rate-limited: a kart scraping along a wall shouldn't shake the view every frame.
    const now = performance.now();
    if (now - (this._shakeT || 0) < 350 && amount < (this._shake || 0) * 2) return;
    this._shakeT = now;
    this._shake = Math.max(this._shake || 0, amount);
  }

  _updateBarriers(dt) {
    if (!this._bAnim || !this._bAnim.size || !this.circuit?.barrier) return;
    const b = this.circuit.barrier, m = (this._bm ||= new THREE.Matrix4()), q = (this._bq ||= new THREE.Quaternion());
    const qt = (this._bqt ||= new THREE.Quaternion()), ax = (this._bax ||= new THREE.Vector3()), p = (this._bp ||= new THREE.Vector3()), one = (this._b1 ||= new THREE.Vector3(1, 1, 1));
    const h = Math.min(dt, 1 / 30);
    for (const [k, a] of this._bAnim) {
      // Damped springs: position towards the settled offset, tilt towards upright.
      const kx = -60 * (a.ox - a.rx) - 9 * a.vx, kz = -60 * (a.oz - a.rz) - 9 * a.vz;
      a.vx += kx * h; a.vz += kz * h; a.ox += a.vx * h; a.oz += a.vz * h;
      a.vt += (-90 * a.tilt - 10 * a.vt) * h; a.tilt += a.vt * h;
      const [px, pz] = b.positions[k];
      p.set(px + a.ox, 0, pz + a.oz);
      q.setFromAxisAngle(UPV, b.rot[k]);
      ax.set(a.dz || 0, 0, -(a.dx || 0)).normalize();
      if (ax.lengthSq() > 0) { qt.setFromAxisAngle(ax, Math.max(-0.5, Math.min(0.5, a.tilt))); q.premultiply(qt); }
      m.compose(p, q, one);
      b.mesh.setMatrixAt(k, m);
      if (Math.abs(a.vx) + Math.abs(a.vz) + Math.abs(a.vt) + Math.abs(a.tilt) < 0.002 && Math.abs(a.ox - a.rx) + Math.abs(a.oz - a.rz) < 0.002) {
        b.positions[k] = [px + a.rx, pz + a.rz, b.positions[k][2]];
        this._bAnim.delete(k);
      }
    }
    b.mesh.instanceMatrix.needsUpdate = true;
  }

  _tyreFx(k, dt) {
    k._skidAcc = (k._skidAcc || 0) + Math.abs(k.u) * dt;
    const sliding = k.slide > 0.55 && Math.abs(k.u) > 3 && k.surface !== 'grass';
    if (sliding && k._skidAcc > 0.3) {
      k._skidAcc = 0;
      const ch = Math.cos(k.h), sh = Math.sin(k.h);
      const rx = -k.spec.wheelbase * (1 - k.spec.cgFront);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -k.h + Math.PI / 2);
      for (const side of [-1, 1]) {
        const lx = rx, lz = side * k.spec.track / 2;
        const x = k.x + lx * ch - lz * sh, z = k.z + lx * sh + lz * ch;
        m.compose(new THREE.Vector3(x, 0.028, z), q, new THREE.Vector3(1, 1, 1));
        this.skids.setMatrixAt(this.skidHead, m);
        this.skidHead = (this.skidHead + 1) % this.skidMax;
        this.skids.count = Math.min(this.skidMax, this.skids.count + 1);
      }
      this.skids.instanceMatrix.needsUpdate = true;
      if (k.slide > 0.75 || k.lockup > 0.4) this._puff(k.x - ch * 0.6, k.z - sh * 0.6, k);
    }
    if (k.surface === 'grass' && Math.abs(k.u) > 4 && Math.random() < dt * 12) this._puff(k.x, k.z, k, 0x9b8a6a);
    // Heavy damage: dark smoke from the engine side.
    const dmg = k.damage?.total || 0;
    if (dmg > 0.4 && Math.random() < dt * (4 + dmg * 14)) {
      const ch = Math.cos(k.h), sh = Math.sin(k.h);
      this._puff(k.x - ch * 0.5 - sh * 0.4, k.z - sh * 0.5 + ch * 0.4, k, 0x3a3a3a);
    }
  }

  _puff(x, z, k, color = 0xdddddd) {
    const s = this.smoke[this.smokeHead];
    this.smokeHead = (this.smokeHead + 1) % this.smoke.length;
    s.visible = true; s.position.set(x, 0.3, z); s.scale.setScalar(0.6);
    s.material.color.set(color);
    s.userData.life = 1.4;
    const v = k.worldVelocity({});
    s.userData.vx = v.x * 0.15; s.userData.vz = v.z * 0.15;
  }

  _updateSmoke(dt) {
    for (const s of this.smoke) {
      if (!s.visible) continue;
      const u = s.userData;
      u.life -= dt;
      if (u.life <= 0) { s.visible = false; continue; }
      s.position.x += u.vx * dt; s.position.z += u.vz * dt; s.position.y += 0.35 * dt;
      s.scale.setScalar(s.scale.x + dt * 1.6);
      s.material.opacity = Math.min(0.5, u.life * 0.4);
    }
  }

  _updateCamera(dt, k, mode, lookBack, orbit, tvCam) {
    const cam = this.camera, cs = this.camState;
    // Depth precision: a close near plane is only needed inside the cockpit. Pushing it out
    // elsewhere stops distant road markings and kerbs from z-fighting.
    const near = orbit || !k ? 1.0 : tvCam ? 0.5 : mode === 'helmet' || mode === 'bumper' ? 0.04 : 0.2;
    if (cam.near !== near) { cam.near = near; cam.updateProjectionMatrix(); }
    if (tvCam) {
      cam.position.copy(tvCam.pos);
      cs.look.lerp(tvCam.target, cs.init ? Math.min(1, dt * 6) : 1);
      cs.init = true;
      cam.lookAt(cs.look);
      cam.fov = tvCam.fov; cam.updateProjectionMatrix();
      return;
    }
    if (orbit || !k) {
      const t = performance.now() / 1000;
      const tr = this.world?.track;
      const c = orbit?.center || { x: 0, z: 0 };
      const r = orbit?.radius ?? 140;
      cam.position.set(c.x + Math.cos(t * 0.05) * r, orbit?.height ?? 60, c.z + Math.sin(t * 0.05) * r);
      cam.lookAt(c.x, 0, c.z);
      cam.fov = 50; cam.updateProjectionMatrix();
      cs.init = false;
      return;
    }
    const obj = this.kartObjs.get(k);
    const yaw = -obj.rotation.y;
    const fx = Math.cos(yaw), fz = Math.sin(yaw);
    const rxv = -fz, rzv = fx;
    const back = lookBack ? -1 : 1;
    if (mode === 'chase') {
      // Spring-follow: heading blends towards the travel direction only at speed (at a
      // standstill or when pinned against a wall the velocity direction is noise), and the
      // camera position/target are smoothed so contact jitter never reaches the view.
      const vel = k.worldVelocity({});
      const sp = Math.hypot(vel.x, vel.z);
      const w = Math.max(0, Math.min(1, (sp - 3) / 5)) * (k.u > 0 ? 1 : 0);
      const velYaw = Math.atan2(vel.z, vel.x);
      let dv = velYaw - yaw; while (dv > Math.PI) dv -= 2 * Math.PI; while (dv < -Math.PI) dv += 2 * Math.PI;
      const target = lookBack ? yaw + Math.PI : yaw + dv * 0.4 * w;
      if (!cs.init) { cs.yaw = target; cs.init = true; cs.pos.set(obj.position.x, 0, obj.position.z); }
      let d = target - cs.yaw; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      cs.yaw += d * Math.min(1, dt * (lookBack ? 20 : 5));
      cs.pos.x += (obj.position.x - cs.pos.x) * Math.min(1, dt * 18);
      cs.pos.z += (obj.position.z - cs.pos.z) * Math.min(1, dt * 18);
      const dist = 4.0 + sp * 0.03, hgt = 1.55;
      cam.position.set(cs.pos.x - Math.cos(cs.yaw) * dist, hgt, cs.pos.z - Math.sin(cs.yaw) * dist);
      cam.lookAt(cs.pos.x + Math.cos(cs.yaw) * 2.5, 0.55, cs.pos.z + Math.sin(cs.yaw) * 2.5);
      cam.fov = 62 + Math.min(10, sp * 0.4);
    } else {
      const u = obj.userData;
      if (mode === 'helmet') {
        // First person: the driver's eyes, inside the helmet. The head leans with lateral g,
        // turns slightly towards the apex, bobs on kerbs, and the view follows the body
        // roll. Own arms, hands, wheel and nose stay visible.
        const eye = (this._eye ||= new THREE.Vector3()).copy(u.eye);
        u.body.updateMatrixWorld();
        u.body.localToWorld(eye);
        const vib = (k.surface === 'kerb' ? 0.006 : k.surface === 'grass' ? 0.004 : 0.0012) * Math.min(1, Math.abs(k.u) / 8);
        const t = performance.now();
        eye.y += Math.sin(t * 0.09) * vib + Math.sin(t * 0.031) * vib * 0.5;
        // Looking back: the head turns and rises over the shoulder so the view clears the
        // seat, roll bar and headrest.
        cs.backBlend = (cs.backBlend ?? 0) + ((lookBack ? 1 : 0) - (cs.backBlend ?? 0)) * Math.min(1, dt * 12);
        eye.y += 0.34 * cs.backBlend;
        eye.x += -Math.sin(yaw) * 0.28 * cs.backBlend; eye.z += Math.cos(yaw) * 0.28 * cs.backBlend;
        cam.position.copy(eye);
        const look = (cs.headYaw ??= 0);
        const targetYaw = (lookBack ? Math.PI : 0) + k.steer * 0.22 + Math.max(-0.12, Math.min(0.12, -k.r * 0.05));
        cs.headYaw = look + (targetYaw - look) * Math.min(1, dt * (lookBack ? 14 : 5));
        const hy = yaw + cs.headYaw;
        const lean = Math.max(-0.1, Math.min(0.1, -k.ay * 0.007));
        cam.up.set(-Math.sin(hy) * lean, 1, Math.cos(hy) * lean).normalize();
        cam.lookAt(eye.x + Math.cos(hy) * 10, eye.y - 0.55 - Math.max(-0.2, Math.min(0.2, k.ax * 0.02)), eye.z + Math.sin(hy) * 10);
        cam.up.set(0, 1, 0);
        cam.fov = 80 + Math.min(5, Math.abs(k.u) * 0.15);
      } else {
        // Bumper cam sits just ahead of the bumper cage, high enough to see over it.
        const ox = k.rim ? k.rim.front + 0.08 : k.spec.wheelbase * k.spec.cgFront + 0.7, oy = 0.42;
        const wx = obj.position.x + fx * ox, wz = obj.position.z + fz * ox;
        cam.position.set(wx, oy, wz);
        const lean = Math.max(-0.08, Math.min(0.08, -k.ay * 0.006));
        cam.up.set(rxv * lean, 1, rzv * lean).normalize();
        cam.lookAt(wx + fx * 10 * back, oy - 0.25, wz + fz * 10 * back);
        cam.up.set(0, 1, 0);
        cam.fov = 78 + Math.min(6, Math.abs(k.u) * 0.2);
      }
    }
    cam.updateProjectionMatrix();
  }

  _updateLights(focus) {
    const cx = this.camera.position.x, cz = this.camera.position.z;
    const fx = focus ? focus.x : cx, fz = focus ? focus.z : cz;
    // Shadow-casting key light follows the focus so shadows stay sharp.
    const dir = this.night ? new THREE.Vector3(0.15, 1, 0.1).normalize() : this.sunDir;
    this.sun.position.set(fx + dir.x * 120, dir.y * 120, fz + dir.z * 120);
    this.sun.target.position.set(fx, 0, fz);
    if (this.night && this.circuit) {
      const floods = this.circuit.night.floods;
      const sorted = floods.map((f) => [f, (f.x - cx) ** 2 + (f.z - cz) ** 2]).sort((a, b) => a[1] - b[1]);
      this.spots.forEach((sp, k) => {
        const f = sorted[k]?.[0];
        if (!f) { sp.intensity = 0; return; }
        sp.position.set(f.x, 11, f.z);
        sp.target.position.set(f.x + (f.tx - f.x) * 1.4, 0, f.z + (f.tz - f.z) * 1.4);
        sp.intensity = 230;
      });
    }
  }

  // Top-down outline of the track for the minimap (normalised 0..1).
  minimapPath() {
    const tr = this.world.track;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < tr.n; i++) { minX = Math.min(minX, tr.x[i]); maxX = Math.max(maxX, tr.x[i]); minZ = Math.min(minZ, tr.z[i]); maxZ = Math.max(maxZ, tr.z[i]); }
    const span = Math.max(maxX - minX, maxZ - minZ);
    const nrm = (x, z) => [(x - minX) / span, (z - minZ) / span];
    const sf = tr.pointAt(0, -tr.halfWidth), sf2 = tr.pointAt(0, tr.halfWidth);
    return {
      minX, minZ, span, width: (tr.halfWidth * 2) / span,
      pts: Array.from({ length: Math.ceil(tr.n / 4) }, (_, k) => nrm(tr.x[k * 4], tr.z[k * 4])),
      start: [nrm(sf.x, sf.z), nrm(sf2.x, sf2.z)],
      // Corner labels pushed to the outside of each corner so they don't cover the track.
      corners: tr.corners.map((c) => { const side = tr.curv[c.i] > 0 ? -1 : 1; const p = tr.pointAt(c.s, side * (tr.halfWidth + 9)); return { n: c.n, p: nrm(p.x, p.z) }; }),
    };
  }
}

// Free GPU resources of a subtree. Materials flagged userData.shared are reused by other
// objects and kept; textures are memoised by the texture module and kept as well.
export function disposeTree(root) {
  root.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) {
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      ms.forEach((m) => { if (!m.userData?.shared) m.dispose(); });
    }
  });
}
