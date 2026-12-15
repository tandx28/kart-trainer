// Exports everything the two versions of the game must share, so the Unreal version uses the
// same tracks, racing lines, kart specs and AI tiers as the web version, number for number:
//   node tools/export-shared.mjs            writes shared/*.json
//   node tools/export-shared.mjs --check    fails if shared/ is out of date (run by npm test)
//
// Geometry and racing lines are exported rather than recomputed in C++, so the only code
// both sides implement is the per-step simulation (kart physics, collisions, timing, AI and
// the speed profile), and tools/parity.mjs checks those step by step.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { World } from '../src/game/world.js';
import { KART_SPECS } from '../src/physics/kartSpecs.js';
import { AI_TIERS } from '../src/ai/aiDriver.js';
import { TRACKS } from '../src/tracks/index.js';
import { STACK_R } from '../src/track/trackModel.js';
import { LIVERIES } from '../src/render/kartMesh.js';

export const SHARED_VERSION = 1;
const arr = (a) => Array.from(a);

export function buildShared() {
  const files = {};
  files['karts.json'] = {
    version: SHARED_VERSION,
    physDt: 1 / 240,
    stackR: STACK_R,
    karts: Object.values(KART_SPECS),
    tiers: Object.values(AI_TIERS),
    liveries: LIVERIES,
    surfaces: { asphalt: { grip: 1, drag: 0 }, pit: { grip: 0.98, drag: 0 }, kerb: { grip: 0.94, drag: 0.01 }, grass: { grip: 0.55, drag: 0.24 } },
  };
  for (const def of TRACKS) {
    const families = [...new Set(def.karts.map((id) => KART_SPECS[id].line))];
    const lines = {};
    let tr;
    for (const fam of families) {
      const w = new World(def, { spec: KART_SPECS[fam] });
      tr = w.track;
      lines[fam] = { offset: arr(w.line.offset), x: arr(w.line.x), z: arr(w.line.z), curv: arr(w.line.curv), segLen: arr(w.line.segLen) };
    }
    // Braking zones on the main kart's ideal line: index ranges [from, to] (wear and brake marks).
    const main = KART_SPECS[def.karts[0]], wm = new World(def, { spec: main }), prof = wm.idealProfile(main), brakeZones = [];
    for (let i = 0; i < tr.n; i++) if (prof.braking[i] && !prof.braking[(i - 1 + tr.n) % tr.n]) { let j = i; while (prof.braking[j % tr.n] && j - i < tr.n) j++; brakeZones.push([i, j % tr.n]); }
    files[`track-${def.id}.json`] = {
      version: SHARED_VERSION,
      id: def.id, name: def.name, fullName: def.fullName, location: def.location, lengthM: def.lengthM,
      karts: def.karts, soon: def.soon ?? [], targets: def.targets, targetsAreAI: !!def.targetsAreAI,
      liveries: def.liveries ?? {},
      n: tr.n, ds: tr.ds, length: tr.length, halfWidth: tr.halfWidth,
      x: arr(tr.x), z: arr(tr.z), tx: arr(tr.tx), tz: arr(tr.tz), nx: arr(tr.nx), nz: arr(tr.nz), s: arr(tr.s), curv: arr(tr.curv),
      clearL: arr(tr.clearL), clearR: arr(tr.clearR),
      drs: tr.drs.map((z) => ({ from: z.from, to: z.to })),
      corners: tr.corners.map((c) => ({ name: c.name, s: c.s, i: c.i, tip: c.tip ?? '' })),
      pit: tr.pit,
      stacks: tr.stacks.map((s) => ({ x: s.x, z: s.z })),
      obstacles: tr.obstacles,
      mainLine: main.line, brakeZones,
      lines,
    };
  }
  return files;
}

// Same data? Numbers may differ in the last bits: different JavaScript engines (Node 22 vs
// 24, Chrome vs Safari) round the geometry maths slightly differently.
export function sameData(a, b, path = '') {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)) ? null : `${path}: ${a} vs ${b}`;
  if (Array.isArray(a) !== Array.isArray(b) || typeof a !== typeof b) return `${path}: type differs`;
  if (a && typeof a === 'object') {
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return `${path}: keys differ`;
    for (const k of ka) { const r = sameData(a[k], b[k], `${path}.${k}`); if (r) return r; }
    return null;
  }
  return a === b ? null : `${path}: ${a} vs ${b}`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const files = buildShared(), check = process.argv.includes('--check');
  mkdirSync('shared', { recursive: true });
  let stale = [];
  for (const [name, obj] of Object.entries(files)) {
    const text = JSON.stringify(obj) + '\n', path = `shared/${name}`;
    if (check) { if (!existsSync(path) || sameData(obj, JSON.parse(readFileSync(path, 'utf8')))) stale.push(name); }
    else writeFileSync(path, text);
  }
  if (check && stale.length) { console.error('shared/ is out of date:', stale.join(', '), '\nRun: node tools/export-shared.mjs'); process.exit(1); }
  console.log(check ? 'shared/ is up to date' : `wrote ${Object.keys(files).length} files to shared/`);
}
