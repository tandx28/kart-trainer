// Checks that the Unreal version's C++ simulation core behaves exactly like the web game:
//   node tools/parity.mjs           build the C++ test, run every scenario in both, compare
// Each scenario is run in JavaScript (src/) and in C++ (unreal/.../KartCore) from the same
// shared data, and every kart's position, heading, speeds, lap and progress are compared
// every 0.1 s, plus lap times, finishing order and the number of collision events.
//
// Solo runs must agree for the whole run. Multi-kart races must agree for their first
// `exactFor` seconds: the C++ standard library and the browser's JavaScript engine round
// sin, cos, atan2 and tan differently in the last bit, and in a pack of karts trading
// paint those 1e-17 differences grow until, after a couple of minutes, two runs are no
// longer the same race. (Chrome and Safari already differ from each other in the same way.)
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { World, PHYS_DT, AI_TIERS } from '../src/game/world.js';
import { KART_SPECS } from '../src/physics/kartSpecs.js';
import { TRACK_BY_ID, TRACKS } from '../src/tracks/index.js';

const OUT = process.env.PARITY_DIR || 'unreal/tests/build';
const TOL = 1e-6; // metres / radians / m s-1

function scripted(k, step) {
  const t = step % 1440;
  const thr = t < 960 ? 1 : 0, brk = t >= 1080 ? 0.8 : 0;
  const sw = step % 960;
  const steer = ((sw < 480 ? sw : 960 - sw) / 480) * 1.4 - 0.7;
  k.setInputs(thr, brk, steer);
}

export function scenarios(full = true) {
  const list = [];
  for (const def of TRACKS) {
    // A human-like scripted driver that hits walls: physics, barriers, surfaces, recovery.
    list.push({ name: `${def.id}/scripted`, track: def.id, lineKart: def.karts[0], script: true, steps: 240 * 30, every: 24,
      karts: [{ kart: def.karts[0], tier: null, seed: null, s: def.lengthM - 25, d: 0 }] });
    // Every kart lapping alone with the Pro AI.
    for (const id of full ? def.karts : def.karts.slice(0, 1)) {
      list.push({ name: `${def.id}/${id}/pro`, track: def.id, lineKart: id, steps: 240 * 75, every: 24,
        karts: [{ kart: id, tier: 'pro', seed: 99, s: def.lengthM - 25, d: 0 }] });
    }
  }
  // A full race from a standing start: grid, lights, racecraft, contact, DRS and damage.
  const tiers = ['rookie', 'club', 'pro', 'alien'];
  list.push({ name: 'medini/race', exactFor: 60, track: 'medini', lineKart: 'stage2', drs: true, damage: true, laps: 3, goTime: 2, gridUntil: 2, steps: 240 * 200, every: 24,
    karts: Array.from({ length: 8 }, (_, i) => ({ kart: 'stage2', tier: tiers[i % 4], seed: 1000 + i * 37, grid: i })) });
  list.push({ name: 'sepang/race-gp125', exactFor: 60, track: 'sepang', lineKart: 'gp125', drs: true, damage: false, laps: 2, goTime: 2, gridUntil: 2, steps: 240 * 130, every: 24,
    karts: Array.from({ length: 6 }, (_, i) => ({ kart: 'gp125', tier: tiers[(i + 1) % 4], seed: 7 + i * 101, grid: i })) });
  return list;
}

export function runJs(sc) {
  const def = TRACK_BY_ID[sc.track];
  const w = new World(def, { spec: KART_SPECS[sc.lineKart], drs: !!sc.drs, damage: !!sc.damage, laps: sc.laps ?? 0 });
  w.goTime = sc.goTime ?? 0;
  const ks = sc.karts.map((kd) => {
    const k = w.addKart(KART_SPECS[kd.kart], { ai: kd.tier ? AI_TIERS[kd.tier] : null, seed: kd.seed ?? undefined });
    if (kd.grid !== undefined) w.placeOnGrid(k, kd.grid); else w.placeAt(k, kd.s, kd.d);
    return k;
  });
  if ((sc.gridUntil ?? 0) > 0) w.phase = 'grid';
  const frames = [];
  for (let st = 1; st <= sc.steps; st++) {
    if (w.phase === 'grid' && st * PHYS_DT >= sc.gridUntil) w.phase = 'running';
    if (sc.script) scripted(ks[0], st);
    w.step();
    if (st % sc.every === 0) frames.push(ks.map((k) => [k.x, k.z, k.h, k.u, k.v, k.r, k.state.lap, k.state.progress]));
  }
  return { name: sc.name, frames, laps: ks.map((k) => k.state.lapTimes.map((l) => l.time)), finish: [...w.finishOrder], events: w.events.length };
}

export function compare(a, b, exactFor = Infinity) {
  const r = { name: a.name, exactFor, maxErr: 0, firstDiverge: null, lapDiff: 0, sameLaps: true, sameFinish: true, events: [a.events, b.events] };
  const nF = Math.min(a.frames.length, Math.round(exactFor * 10));
  for (let f = 0; f < nF; f++) {
    for (let k = 0; k < a.frames[f].length; k++) {
      for (let q = 0; q < 8; q++) {
        const e = Math.abs(a.frames[f][k][q] - b.frames[f][k][q]);
        if (!(e <= r.maxErr)) r.maxErr = Number.isNaN(e) ? Infinity : e;
        if (r.firstDiverge === null && !(e <= TOL)) r.firstDiverge = { t: ((f + 1) * 0.1).toFixed(1), kart: k, field: ['x', 'z', 'h', 'u', 'v', 'r', 'lap', 'progress'][q], js: a.frames[f][k][q], cpp: b.frames[f][k][q] };
      }
    }
  }
  a.laps.forEach((l, k) => {
    if (l.length !== b.laps[k].length) r.sameLaps = false;
    l.forEach((t, i) => { r.lapDiff = Math.max(r.lapDiff, Math.abs(t - (b.laps[k][i] ?? Infinity))); });
  });
  r.sameFinish = JSON.stringify(a.finish) === JSON.stringify(b.finish);
  const whole = nF === a.frames.length;
  r.ok = r.firstDiverge === null && (!whole || (r.sameLaps && r.lapDiff <= TOL && r.sameFinish && a.events === b.events));
  return r;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  mkdirSync(OUT, { recursive: true });
  const bin = `${OUT}/parity`;
  const cxx = process.env.CXX || 'c++';
  execFileSync(cxx, ['-std=c++17', '-O2', '-ffp-contract=off', '-Iunreal/KartTrainerUE/Source/KartCore/Public',
    'unreal/KartTrainerUE/Source/KartCore/Private/KartCore.cpp', 'unreal/tests/parity_main.cpp', '-o', bin], { stdio: 'inherit' });
  const list = scenarios(!process.argv.includes('--quick'));
  writeFileSync(`${OUT}/scenarios.json`, JSON.stringify(list));
  const cpp = JSON.parse(execFileSync(bin, ['shared', `${OUT}/scenarios.json`], { maxBuffer: 1 << 30 }).toString());
  let bad = 0;
  list.forEach((sc, i) => {
    const r = compare(runJs(sc), cpp[i], sc.exactFor);
    if (!r.ok) bad++;
    console.log(`${r.ok ? 'OK  ' : 'DIFF'} ${r.name.padEnd(24)}${Number.isFinite(r.exactFor) ? ` (first ${r.exactFor} s)` : ''} max err ${r.maxErr.toExponential(1)}  lap diff ${r.lapDiff.toExponential(1)}  events ${r.events.join('/')}${r.firstDiverge ? '  first > tol at ' + JSON.stringify(r.firstDiverge) : ''}${r.sameFinish ? '' : '  FINISH ORDER DIFFERS'}`);
  });
  console.log(bad ? `${bad} of ${list.length} scenarios differ` : `All ${list.length} scenarios match`);
  process.exit(bad ? 1 : 0);
}
