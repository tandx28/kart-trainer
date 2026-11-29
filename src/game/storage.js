// localStorage persistence with strict validation: anything malformed or out of range
// falls back to defaults, so a tampered or corrupted store can't break the game.

const PREFIX = 'kartTrainer.v1.';

export const DEFAULT_SETTINGS = {
  quality: 'high', fpsCap: 0, renderScale: 1, shadows: true, motionBlur: true,
  master: 0.8, engine: 0.8, sfx: 0.8, music: 0.4, menuMusic: true,
  rumble: 0.8, sensitivity: 1.0, deadzone: 0.08, units: 'kmh', showFps: false,
  drs: true, damage: false, night: false, camera: 'helmet', dynRes: true, raceMusic: false, lineMode: 'dynamic', tutorialSeen: false, playerName: '',
  consentVersion: 0, consentRemember: false, learnFromMe: true, coach: false, coachSound: true, camV: 2,
};

const SCHEMA = {
  quality: ['enum', ['low', 'medium', 'high', 'ultra']],
  fpsCap: ['enum', [0, 60, 120, 144, 165, 240]],
  renderScale: ['num', 0.5, 1],
  shadows: ['bool'], motionBlur: ['bool'],
  master: ['num', 0, 1], engine: ['num', 0, 1], sfx: ['num', 0, 1], music: ['num', 0, 1], menuMusic: ['bool'],
  rumble: ['num', 0, 1], sensitivity: ['num', 0.5, 1.5], deadzone: ['num', 0, 0.3],
  units: ['enum', ['kmh', 'mph']], showFps: ['bool'], drs: ['bool'], damage: ['bool'], night: ['bool'],
  camera: ['enum', ['chase', 'helmet', 'bumper', 'tv']],
  dynRes: ['bool'], raceMusic: ['bool'], lineMode: ['enum', ['off', 'full', 'dynamic']], tutorialSeen: ['bool'], playerName: ['name'],
  consentVersion: ['int', 0, 999], consentRemember: ['bool'], learnFromMe: ['bool'], coach: ['bool'], coachSound: ['bool'], camV: ['int', 0, 99],
};

function valid(rule, v) {
  switch (rule[0]) {
    case 'enum': return rule[1].includes(v);
    case 'num': return typeof v === 'number' && Number.isFinite(v) && v >= rule[1] && v <= rule[2];
    case 'bool': return typeof v === 'boolean';
    case 'int': return Number.isInteger(v) && v >= rule[1] && v <= rule[2];
    case 'name': return typeof v === 'string' && v.length <= 16 && /^[\p{L}\p{N} _.-]*$/u.test(v);
    default: return false;
  }
}

export function sanitizeSettings(obj) {
  const out = { ...DEFAULT_SETTINGS };
  if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
    for (const k of Object.keys(SCHEMA)) if (Object.prototype.hasOwnProperty.call(obj, k) && valid(SCHEMA[k], obj[k])) out[k] = obj[k];
  }
  return out;
}

function read(key) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw == null || raw.length > 2_000_000) return null;
    return JSON.parse(raw);
  } catch { return null; }
}

function write(key, value) {
  try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); return true; } catch { return false; }
}

export function loadSettings() {
  const raw = read('settings');
  const s = sanitizeSettings(raw);
  // First person became the default camera (settings v2): move older saves over once.
  if (raw && typeof raw === 'object' && raw.camV !== 2) { s.camera = 'helmet'; s.camV = 2; }
  return s;
}
export function saveSettings(s) { return write('settings', sanitizeSettings(s)); }

const SAFE_ID = /^[a-z0-9_-]{1,32}$/;
function recKey(track, kart) {
  if (!SAFE_ID.test(track) || !SAFE_ID.test(kart)) throw new Error('bad id');
  return `best.${track}.${kart}`;
}

// Ghost frames: [t, x, z, h, s] per sample, quantised to centimetres / milliradians.
export function encodeGhost(frames) {
  const n = frames.length;
  const arr = new Int32Array(n * 5);
  for (let i = 0; i < n; i++) {
    const f = frames[i];
    arr[i * 5] = Math.round(f[0] * 1000); arr[i * 5 + 1] = Math.round(f[1] * 100); arr[i * 5 + 2] = Math.round(f[2] * 100);
    arr[i * 5 + 3] = Math.round(f[3] * 1000); arr[i * 5 + 4] = Math.round(f[4] * 100);
  }
  let bin = '';
  const bytes = new Uint8Array(arr.buffer);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function decodeGhost(str) {
  if (typeof str !== 'string' || str.length > 1_500_000 || !/^[A-Za-z0-9+/=]*$/.test(str)) return null;
  try {
    const bin = atob(str);
    if (bin.length % 20 !== 0) return null;
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const arr = new Int32Array(bytes.buffer);
    const out = [];
    for (let i = 0; i < arr.length; i += 5) out.push([arr[i] / 1000, arr[i + 1] / 100, arr[i + 2] / 100, arr[i + 3] / 1000, arr[i + 4] / 100]);
    for (let i = 1; i < out.length; i++) if (!(out[i][0] >= out[i - 1][0])) return null;
    return out;
  } catch { return null; }
}

export function loadRecord(track, kart) {
  const r = read(recKey(track, kart));
  if (!r || typeof r !== 'object') return null;
  const time = r.time;
  if (typeof time !== 'number' || !Number.isFinite(time) || time <= 5 || time > 3600) return null;
  const ghost = r.ghost ? decodeGhost(r.ghost) : null;
  const sectors = Array.isArray(r.sectors) && r.sectors.length === 3 && r.sectors.every((x) => typeof x === 'number' && Number.isFinite(x)) ? r.sectors : null;
  return { time, ghost, sectors, date: typeof r.date === 'number' ? r.date : 0 };
}

export function saveRecord(track, kart, time, frames, sectors) {
  return write(recKey(track, kart), { time, ghost: frames ? encodeGhost(frames) : null, sectors, date: Date.now() });
}

export function clearRecords() {
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(PREFIX + 'best.')) keys.push(k); }
    keys.forEach((k) => localStorage.removeItem(k));
  } catch { /* storage unavailable */ }
}
