// Builds the circuit and its surroundings from a TrackModel: asphalt, painted lines,
// kerbs, rubbered racing line, start/finish, grid boxes, tyre barriers, catch fencing,
// floodlights, clubhouse, paddock, palms and a distant skyline.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as TX from './textures.js';
import { buildVenue } from './venue.js';

const UP = new THREE.Vector3(0, 1, 0);

// Ribbon along the centreline between lateral offsets dA..dB (functions of index i).
function ribbon(track, dA, dB, y, opts = {}) {
  const n = track.n;
  const step = opts.step ?? 1;
  const from = opts.from ?? 0, to = opts.to ?? n; // index range, may wrap
  const closed = opts.closed ?? (from === 0 && to === n);
  const idx = [];
  for (let i = from; i < to + (closed ? 0 : 1); i += step) idx.push(i % n);
  const count = idx.length;
  const pos = new Float32Array(count * 2 * 3), uv = new Float32Array(count * 2 * 2);
  const col = opts.colorFn ? new Float32Array(count * 2 * 3) : null;
  const yA = typeof y === 'function' ? y : () => y;
  let vAcc = 0;
  for (let k = 0; k < count; k++) {
    const i = idx[k];
    const a = dA(i), b = dB(i);
    pos.set([track.x[i] + track.nx[i] * a, yA(i, 0), track.z[i] + track.nz[i] * a], k * 6);
    pos.set([track.x[i] + track.nx[i] * b, yA(i, 1), track.z[i] + track.nz[i] * b], k * 6 + 3);
    if (k > 0) vAcc += track.ds * step;
    const v = vAcc / (opts.vScale ?? 7);
    const uA = opts.uFn ? opts.uFn(a) : 0, uB = opts.uFn ? opts.uFn(b) : 1;
    uv.set([uA, v, uB, v], k * 4);
    if (col) { const c = opts.colorFn(i); col.set([c, c, c, c, c, c], k * 6); }
  }
  // Wind triangles so the front face points up regardless of which side dA/dB are on.
  const flip = dA(idx[0]) > dB(idx[0]);
  const index = [];
  const segs = closed ? count : count - 1;
  for (let k = 0; k < segs; k++) {
    const a = k * 2, b = ((k + 1) % count) * 2;
    if (!flip) index.push(a, a + 1, b, a + 1, b + 1, b);
    else index.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  // Ribbons are built in a consistent winding; force upward normals for flat surfaces.
  if (opts.flat !== false) {
    const nrm = g.attributes.normal;
    for (let k = 0; k < nrm.count; k++) nrm.setXYZ(k, 0, 1, 0);
  }
  return g;
}

function runs(track, pred) {
  // Contiguous index ranges where pred(i) is true; handles wrap-around.
  const n = track.n, out = [];
  let start = -1;
  for (let i = 0; i < n; i++) {
    const p = pred(i);
    if (p && start < 0) start = i;
    if (!p && start >= 0) { out.push([start, i - 1]); start = -1; }
  }
  if (start >= 0) {
    if (out.length && out[0][0] === 0) out[0] = [start, out[0][1] + n];
    else out.push([start, n - 1]);
  }
  return out;
}

// Blender-baked shading and wear map for this circuit (tools/blender/build_world.py, stage
// "tracks"), drawn over the ground in world space: R = sky occlusion beside the tyre walls and
// kerbs, G = rubbered racing line and brake marks, B = dust at the edges and corner exits.
function applyDetail(mat, detail, kind) {
  if (!detail) return;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev.call(mat, sh, r);
    sh.uniforms.detailMap = { value: detail.texture };
    sh.uniforms.detailRect = { value: new THREE.Vector3(detail.rect.minX, detail.rect.minZ, detail.rect.size) };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vDetailXZ;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDetailXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    const surface = kind === 'asphalt'
      ? 'diffuseColor.rgb *= 1.0 - kDet.g * 0.85; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.32, 0.28, 0.22), kDet.b * 0.3);'
      : 'diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.43, 0.37, 0.27), kDet.b * 0.65);';
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D detailMap; uniform vec3 detailRect; varying vec2 vDetailXZ;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 kDet = texture2D(detailMap, vec2((vDetailXZ.x - detailRect.x) / detailRect.z, 1.0 - (vDetailXZ.y - detailRect.y) / detailRect.z)).rgb;
        diffuseColor.rgb *= mix(1.0, kDet.r, 0.85);
        ${surface}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + (kind === 'asphalt' ? 'roughnessFactor *= 1.0 - kDet.g * 0.22;' : ''));
  };
  const key = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => key() + '|detail-' + kind;
}

export function buildCircuit(track, opts = {}) {
  const group = new THREE.Group();
  group.name = 'circuit';
  const hw = track.halfWidth;
  const night = { lights: [], emissives: [] };
  const anis = opts.anisotropy ?? 8;

  // --- Ground ---
  const gTex = TX.grass();
  const groundMat = new THREE.MeshStandardMaterial({ map: gTex.map, normalMap: gTex.normalMap, roughness: 0.95, metalness: 0 });
  groundMat.map.repeat.set(300, 300); groundMat.normalMap.repeat.set(300, 300);
  // Break up visible tiling: blend the texture with itself at two other scales/rotations
  // and modulate brightness with a very low-frequency pattern (mown stripes, patches).
  groundMat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `
      #ifdef USE_MAP
        vec2 uvA = vMapUv;
        vec2 uvB = mat2(0.8, -0.6, 0.6, 0.8) * vMapUv * 0.37 + 0.13;
        vec2 uvC = vMapUv * 0.031;
        vec4 tA = texture2D(map, uvA);
        vec4 tB = texture2D(map, uvB);
        float macro = texture2D(map, uvC).g;
        vec4 texelColor = mix(tA, tB, 0.5);
        texelColor.rgb *= mix(0.72, 1.18, smoothstep(0.25, 0.75, macro));
        texelColor.rgb *= 0.94 + 0.06 * sign(sin(vMapUv.x * 0.9));
        diffuseColor *= texelColor;
      #endif`);
  };
  applyDetail(groundMat, opts.detail, 'ground');
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  ground.name = 'ground';
  group.add(ground);

  // Runoff verges (lighter, worn grass/dirt) next to the track edge.
  const vergeMat = new THREE.MeshStandardMaterial({ color: 0x8a8166, roughness: 1, map: gTex.map });
  const verge = new THREE.Mesh(
    ribbon(track, (i) => -hw - Math.min(2.2, track.clearL[i]), (i) => hw + Math.min(2.2, track.clearR[i]), 0.008, { uFn: (d) => d / 5, vScale: 5 }),
    vergeMat,
  );
  applyDetail(vergeMat, opts.detail, 'ground');
  verge.receiveShadow = true;
  group.add(verge);

  // --- Asphalt ---
  const aTex = TX.asphalt();
  for (const t of [aTex.map, aTex.normalMap, aTex.roughnessMap]) t.anisotropy = anis;
  const patch = (i) => 0.86 + 0.14 * (0.5 + 0.5 * Math.sin(i * 0.013) * Math.cos(i * 0.0071 + 1.3));
  const asphaltMat = new THREE.MeshStandardMaterial({
    map: aTex.map, normalMap: aTex.normalMap, roughnessMap: aTex.roughnessMap, roughness: 1, metalness: 0,
    normalScale: new THREE.Vector2(0.6, 0.6), vertexColors: true,
  });
  applyDetail(asphaltMat, opts.detail, 'asphalt');
  const road = new THREE.Mesh(ribbon(track, () => -hw - 0.35, () => hw + 0.35, 0.02, { uFn: (d) => (d + hw) / 3.5, vScale: 3.5, colorFn: patch }), asphaltMat);
  road.receiveShadow = true;
  road.name = 'asphalt';
  group.add(road);

  // White edge lines.
  const lineMat = new THREE.MeshStandardMaterial({ color: 0xe8e8e2, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2 });
  for (const sgn of [-1, 1]) {
    const m = new THREE.Mesh(ribbon(track, () => sgn * (hw - 0.05), () => sgn * (hw - 0.17), 0.024), lineMat);
    m.receiveShadow = true;
    group.add(m);
  }

  // Rubbered-in racing line (dark, slightly glossier strip).
  if (opts.line && !opts.detail) { // the baked map already has the rubbered line
    const rubMat = new THREE.MeshStandardMaterial({ color: 0x000000, transparent: true, opacity: 0.32, roughness: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
    const L = opts.line;
    const rub = new THREE.Mesh(ribbon(track, (i) => L.offset[i] - 0.75, (i) => L.offset[i] + 0.75, 0.022), rubMat);
    rub.receiveShadow = true;
    group.add(rub);
  }

  // --- Kerbs ---
  const kerbMat = new THREE.MeshStandardMaterial({ map: TX.kerb(), roughness: 0.6 });
  for (const side of [-1, 1]) {
    const has = (i) => { const k = track.kerbSides(i); return side > 0 ? k.right : k.left; };
    for (const [a, b] of runs(track, has)) {
      if (b - a < 6) continue;
      const g = ribbon(track, () => side * (hw - 0.1), () => side * (hw + 1.0), (i, edge) => 0.03 + edge * 0.05,
        { from: a, to: b, closed: false, vScale: 2, flat: false });
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, kerbMat);
      m.receiveShadow = true; m.castShadow = false;
      group.add(m);
    }
  }

  // --- Start/finish and grid ---
  const sf = new THREE.Mesh(ribbon(track, () => -hw, () => hw, 0.026, { from: 0, to: 3, closed: false, uFn: (d) => (d + hw) / (2 * hw), vScale: 1.5 }),
    new THREE.MeshStandardMaterial({ map: TX.checker(), roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -3 }));
  group.add(sf);
  const gridMat = new THREE.MeshStandardMaterial({ color: 0xf0f0ea, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3 });
  for (let slot = 0; slot < 8; slot++) {
    const row = Math.floor(slot / 2), side = slot % 2 === 0 ? -1 : 1;
    const s = -6 - row * 4.2 - (side > 0 ? 2.1 : 0) + 1.1;
    const p = track.pointAt(s, side * 1.6);
    const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 1.5), gridMat);
    bar.rotation.x = -Math.PI / 2;
    bar.rotation.z = -p.heading;
    bar.position.set(p.x, 0.027, p.z);
    group.add(bar);
  }

  // --- Tyre barriers (instanced stacks) ---
  // A stack of three real tyres: each a lathe-turned tyre section (rounded tread,
  // sidewalls and the open bead hole), slightly offset and rotated so stacks look hand-
  // placed. Shared by every instance; per-instance colour gives painted rows.
  const stackGeo = tyreStackGeometry();
  const stackMat = new THREE.MeshStandardMaterial({ map: TX.barrierTyre(), roughness: 0.88, metalness: 0, color: 0xffffff, side: THREE.DoubleSide });
  // Stack positions come from the track model so the visible tyres are exactly the
  // physics colliders.
  const positions = track.stacks.map((st) => [st.x, st.z, st.i]);
  const outer = track.stacks.filter((st) => st.clear >= (track.def.runoffM ?? 9) - 0.01 && st.i % 2 === 0)
    .map((st) => ({ i: st.i, side: st.side, x: st.x, z: st.z }));
  const stacks = new THREE.InstancedMesh(stackGeo, stackMat, positions.length);
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(1, 1, 1), pv = new THREE.Vector3();
  const colA = new THREE.Color(0x121213), colRed = new THREE.Color(0xa81c1c), colBlue = new THREE.Color(0x1d3f9a), colWhite = new THREE.Color(0xd8d8d8);
  positions.forEach(([x, z, i], k) => {
    q.setFromAxisAngle(UP, (k * 1.7) % (Math.PI * 2));
    pv.set(x, 0, z);
    mtx.compose(pv, q, sc);
    stacks.setMatrixAt(k, mtx);
    // Mostly black tyres with occasional painted runs, like a real tyre wall.
    const run = Math.floor(k / 5) % 11;
    stacks.setColorAt(k, run === 3 ? colRed : run === 8 ? colWhite : run === 6 ? colBlue : colA);
  });
  stacks.castShadow = true; stacks.receiveShadow = true;
  stacks.name = 'barriers';
  stacks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(stacks);
  // Spatial grid (2 m cells) so impacts can find the stacks they hit.
  const grid = new Map();
  positions.forEach(([x, z], k) => {
    const key = Math.floor(x / 2) + ',' + Math.floor(z / 2);
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(k);
  });
  const barrier = { mesh: stacks, positions, base: positions.map((p) => [...p]), grid, rot: positions.map((_, k) => (k * 1.7) % (Math.PI * 2)) };

  // --- Catch fence + floodlights on the outer perimeter ---
  const fenceTex = TX.fence();
  const fenceMat = new THREE.MeshStandardMaterial({ map: fenceTex, alphaTest: 0.4, transparent: false, side: THREE.DoubleSide, metalness: 0.6, roughness: 0.5 });
  const postGeo = new THREE.CylinderGeometry(0.04, 0.04, 2.6, 6);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x8a9096, metalness: 0.8, roughness: 0.35 });
  const fencePts = outer.map((o) => {
    const d = o.side * 1.6;
    return { x: o.x + track.nx[o.i] * d, z: o.z + track.nz[o.i] * d, ...o };
  });
  // Fence panels between consecutive close points on the same side.
  const fpos = [], fuv = [], fidx = [];
  let posts = [];
  for (const side of [-1, 1]) {
    const pts = fencePts.filter((p) => p.side === side);
    for (let k = 0; k < pts.length - 1; k++) {
      const a = pts[k], b = pts[k + 1];
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      if (len > 2.5) continue;
      const base = fpos.length / 3;
      fpos.push(a.x, 0, a.z, b.x, 0, b.z, a.x, 2.4, a.z, b.x, 2.4, b.z);
      const u0 = k * len / 1.2;
      fuv.push(u0, 0, u0 + len / 1.2, 0, u0, 2, u0 + len / 1.2, 2);
      fidx.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
      if (k % 3 === 0) posts.push(a);
    }
  }
  if (fpos.length) {
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(fpos, 3));
    fg.setAttribute('uv', new THREE.Float32BufferAttribute(fuv, 2));
    fg.setIndex(fidx); fg.computeVertexNormals();
    const fm = new THREE.Mesh(fg, fenceMat);
    fm.castShadow = true;
    group.add(fm);
    const pm = new THREE.InstancedMesh(postGeo, postMat, posts.length);
    posts.forEach((p, k) => { mtx.makeTranslation(p.x, 1.3, p.z); pm.setMatrixAt(k, mtx); });
    group.add(pm);
  }

  // Floodlight poles every ~36 m along the whole lap, alternating sides where there is
  // room behind the tyres (so infield sections are lit too, not only the outer perimeter).
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.7, roughness: 0.4 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xfff3d6, emissiveIntensity: 0, roughness: 0.3 });
  night.emissives.push({ mat: headMat, on: 9 });
  const floods = [];
  const poleGeo = new THREE.CylinderGeometry(0.09, 0.14, 11, 8), headGeo = new THREE.BoxGeometry(1.4, 0.35, 0.5);
  const placed = [];
  let lastS = -1e9, flip = 1;
  for (let i = 0; i < track.n; i += 4) {
    const s0 = track.s[i];
    if (s0 - lastS < 36) continue;
    for (const side of [flip, -flip]) {
      const clear = side > 0 ? track.clearR[i] : track.clearL[i];
      if (clear < 2.2) continue;
      const d = side * (hw + clear + 1.6);
      const x = track.x[i] + track.nx[i] * d, z = track.z[i] + track.nz[i] * d;
      if (placed.some(([px, pz]) => (px - x) ** 2 + (pz - z) ** 2 < 20 * 20)) continue;
      // Keep poles off other sections of the track.
      let ok = true;
      for (let j = 0; j < track.n; j += 6) if ((track.x[j] - x) ** 2 + (track.z[j] - z) ** 2 < (hw + 1.2) ** 2) { ok = false; break; }
      if (!ok) continue;
      placed.push([x, z]);
      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.set(x, 5.5, z); pole.castShadow = true; group.add(pole);
      const head = new THREE.Mesh(headGeo, headMat);
      head.position.set(x - track.nx[i] * side * 0.4, 11, z - track.nz[i] * side * 0.4);
      head.lookAt(track.x[i], 0, track.z[i]);
      group.add(head);
      floods.push({ x, z, tx: track.x[i], tz: track.z[i], head });
      lastS = s0; flip = -flip;
      break;
    }
  }
  // Soft glow sprites on the lamp heads (visible at night only).
  const glowMat = new THREE.SpriteMaterial({ map: TX.glowSprite(), color: 0xfff1d6, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 });
  night.glow = glowMat;
  for (const f of floods) { const sp = new THREE.Sprite(glowMat); sp.position.copy(f.head.position); sp.scale.setScalar(4.5); group.add(sp); }
  night.floods = floods;

  // --- Venue: sandy infield, pond, café with viewing deck, canopy, car park, road,
  // pines, spectators, flags, gantry, hills (see venue.js) ---
  const outsideSide = track.clearL[0] >= track.clearR[0] ? -1 : 1;
  const clr0 = outsideSide < 0 ? track.clearL[0] : track.clearR[0];
  let crowd = null;
  if (!(opts.scenery?.indoor)) { const venue = buildVenue(track, night, { seed: opts.seed, signText: opts.trackName, timeUniform: opts.timeUniform, pond: opts.scenery?.pond !== false }); group.add(venue); crowd = venue.userData.crowd; }

  // Trackside advertising boards on the outside of the main straight.
  const boards = ['KART TRAINER', 'LEARN THE LINE', 'BRAKE LATE', 'APEX', opts.trackName ?? 'CIRCUIT'];
  for (let b = 0; b < 5; b++) {
    const s = -10 - b * 14;
    const p = track.pointAt(s, outsideSide * (hw + clr0 + 1.2));
    const tex = TX.textPanel(boards[b], { accent: ['#2bd46b', '#e63946', '#3a86ff', '#ffbe0b', '#2bd46b'][b] });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.0), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0 }));
    night.emissives.push({ mat: m.material, on: 0.6 });
    m.position.set(p.x, 0.75, p.z);
    m.rotation.y = -p.heading + (outsideSide < 0 ? 0 : Math.PI);
    group.add(m);
  }

  // --- Palms and shrubs away from the track ---
  const scen = buildScenery(track, night, opts.seed ?? 1, opts.scenery ?? {}, opts.trees);
  group.add(scen);

  return { group, night, barrier, crowd };
}

function tyreStackGeometry() {
  const prof = [];
  const rIn = 0.17, rOut = 0.29, h = 0.2;
  // Cross-section of a car tyre: bead -> sidewall -> rounded shoulder -> tread and back.
  // Closed loop (bead/inner wall included) so the tyre is a solid ring, not a hollow shell.
  prof.push([rIn, -h * 0.42], [rIn + 0.02, -h * 0.5], [rOut - 0.035, -h * 0.5], [rOut - 0.008, -h * 0.4], [rOut, -h * 0.2], [rOut, h * 0.2], [rOut - 0.008, h * 0.4], [rOut - 0.035, h * 0.5], [rIn + 0.02, h * 0.5], [rIn, h * 0.42], [rIn, -h * 0.42]);
  const geos = [];
  for (let t = 0; t < 3; t++) {
    const g = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 10);
    g.rotateY(t * 0.9);
    g.translate((t - 1) * 0.012, h / 2 + t * (h + 0.006), (t % 2 ? -0.01 : 0.008));
    geos.push(g);
  }
  const merged = mergeGeometries(geos, false);
  geos.forEach((g) => g.dispose());
  return merged;
}

function buildScenery(track, night, seed, cfg, trees = null) {
  const g = new THREE.Group();
  let s = seed * 9973;
  const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < track.n; i++) {
    minX = Math.min(minX, track.x[i]); maxX = Math.max(maxX, track.x[i]);
    minZ = Math.min(minZ, track.z[i]); maxZ = Math.max(maxZ, track.z[i]);
  }
  const far = (x, z, dmin) => {
    for (let i = 0; i < track.n; i += 4) if ((track.x[i] - x) ** 2 + (track.z[i] - z) ** 2 < dmin * dmin) return false;
    // Not inside the venue's building / paddock / car-park zones (set by venue.js).
    return !(track.noTreeZones || []).some((zn) => (zn.x - x) ** 2 + (zn.z - z) ** 2 < zn.r * zn.r);
  };
  // Palm trees.
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 1, 7, 6);
  trunkGeo.translate(0, 0.5, 0);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x7a6650, roughness: 0.95 });
  const frondGeo = new THREE.PlaneGeometry(4.4, 1.6, 6, 1);
  frondGeo.rotateX(Math.PI / 2); // leaf blade lies flat, then droops via the vertex bend below
  frondGeo.translate(2.2, 0, 0);
  const pp = frondGeo.attributes.position;
  for (let k = 0; k < pp.count; k++) { const x = pp.getX(k); pp.setY(k, -0.09 * x * x); }
  frondGeo.computeVertexNormals();
  const frondMat = new THREE.MeshStandardMaterial({ map: TX.palmFrond(), alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.8 });
  const palms = [];
  const pad = cfg.indoor ? 0 : 60;
  for (let t = 0; t < 900 && palms.length < (cfg.indoor ? 0 : 70); t++) {
    const x = minX - pad + r() * (maxX - minX + 2 * pad), z = minZ - pad + r() * (maxZ - minZ + 2 * pad);
    if (!far(x, z, 16)) continue;
    palms.push({ x, z, h: 6 + r() * 6, lean: (r() - 0.5) * 0.25, rot: r() * 6.28 });
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  if (trees) {
    // Palms and shrubs modelled in Blender (tools/blender/build_world.py, stage "trees").
    const inst = (part, list) => {
      const im = new THREE.InstancedMesh(part.geometry, part.material, Math.max(1, list.length));
      list.forEach((p, k) => { e.set(p.lean, p.rot, p.lean * 0.5); q.setFromEuler(e); sc.setScalar(p.s); v.set(p.x, 0, p.z); m.compose(v, q, sc); im.setMatrixAt(k, m); });
      im.count = list.length; im.castShadow = true; im.receiveShadow = true;
      g.add(im);
    };
    const A = [], Bv = [];
    palms.forEach((p) => (r() < 0.6 ? A : Bv).push({ ...p, lean: p.lean * 0.4 }));
    for (const p of A) p.s = p.h / 9; // model heights: palm A 9 m, palm B 7 m
    for (const p of Bv) p.s = p.h / 7;
    inst(trees.palmA.trunk, A); inst(trees.palmA.leaf, A);
    inst(trees.palmB.trunk, Bv); inst(trees.palmB.leaf, Bv);
    const shrubs = [];
    for (let t2 = 0; t2 < 900 && shrubs.length < (cfg.indoor ? 0 : 90); t2++) {
      const x = minX - pad + r() * (maxX - minX + 2 * pad), z = minZ - pad + r() * (maxZ - minZ + 2 * pad);
      if (far(x, z, 11)) shrubs.push({ x, z, s: 0.7 + r() * 0.8, lean: 0, rot: r() * 6.28 });
    }
    inst(trees.bush.leaf, shrubs);
  }
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, Math.max(1, palms.length));
  const fronds = new THREE.InstancedMesh(frondGeo, frondMat, Math.max(1, palms.length * 9));
  palms.forEach((p, k) => {
    e.set(p.lean, p.rot, p.lean * 0.5); q.setFromEuler(e); sc.set(1, p.h, 1); v.set(p.x, 0, p.z);
    m.compose(v, q, sc); trunks.setMatrixAt(k, m);
    const top = new THREE.Vector3(0, p.h, 0).applyQuaternion(q).add(v);
    for (let f = 0; f < 9; f++) {
      e.set((f % 2 ? -0.25 : 0.1) + r() * 0.2, (f / 9) * Math.PI * 2 + p.rot, 0.15 + r() * 0.25, 'YZX');
      q.setFromEuler(e); sc.set(0.8 + r() * 0.4, 1, 1);
      m.compose(top, q, sc); fronds.setMatrixAt(k * 9 + f, m);
    }
  });
  trunks.count = palms.length; fronds.count = palms.length * 9;
  trunks.castShadow = fronds.castShadow = true;
  if (!trees) g.add(trunks, fronds);

  // Distant skyline (Medini / Iskandar towers).
  if (cfg.skyline !== false && !cfg.indoor) {
    const boxGeo = new THREE.BoxGeometry(1, 1, 1); boxGeo.translate(0, 0.5, 0);
    const dayTex = TX.windows(false), nightTex = TX.windows(true);
    const towerMat = new THREE.MeshStandardMaterial({ map: dayTex, roughness: 0.35, metalness: 0.5, emissive: 0xffffff, emissiveMap: nightTex, emissiveIntensity: 0 });
    night.emissives.push({ mat: towerMat, on: 1.1 });
    const N = 22;
    const towers = new THREE.InstancedMesh(boxGeo, towerMat, N);
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    for (let k = 0; k < N; k++) {
      const ang = r() * Math.PI * 2, dist = 520 + r() * 420;
      const w = 18 + r() * 26, h = 25 + r() * (r() > 0.8 ? 120 : 50);
      v.set(cx + Math.cos(ang) * dist, 0, cz + Math.sin(ang) * dist);
      q.setFromAxisAngle(UP, r() * 3); sc.set(w, h, w * (0.6 + r() * 0.6));
      m.compose(v, q, sc); towers.setMatrixAt(k, m);
    }
    dayTex.repeat.set(1, 3); nightTex.repeat.set(1, 3);
    g.add(towers);
  }
  return g;
}
