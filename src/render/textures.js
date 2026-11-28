// Procedural textures generated on canvases at load time, so the game ships with no
// binary assets. Each generator returns THREE textures with sensible wrapping.
import * as THREE from 'three';

function canvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d', { willReadFrequently: true })];
}

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

// Tileable value noise with octaves.
function makeNoise(size, seed, octaves = 5) {
  const r = rng(seed);
  const out = new Float32Array(size * size);
  let amp = 1, total = 0;
  for (let o = 0; o < octaves; o++) {
    const cells = 4 << o;
    const grid = new Float32Array(cells * cells).map(() => r());
    const step = size / cells;
    for (let y = 0; y < size; y++) {
      const gy = y / step, y0 = Math.floor(gy) % cells, y1 = (y0 + 1) % cells, fy = gy - Math.floor(gy);
      const sy = fy * fy * (3 - 2 * fy);
      for (let x = 0; x < size; x++) {
        const gx = x / step, x0 = Math.floor(gx) % cells, x1 = (x0 + 1) % cells, fx = gx - Math.floor(gx);
        const sx = fx * fx * (3 - 2 * fx);
        const a = grid[y0 * cells + x0], b = grid[y0 * cells + x1], c = grid[y1 * cells + x0], d = grid[y1 * cells + x1];
        out[y * size + x] += amp * (a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy);
      }
    }
    total += amp; amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

function toTexture(c, srgb = true, repeat = true) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

function normalFromHeight(h, size, strength) {
  const [c, g] = canvas(size);
  const img = g.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const xl = h[y * size + ((x - 1 + size) % size)], xr = h[y * size + ((x + 1) % size)];
    const yu = h[((y - 1 + size) % size) * size + x], yd = h[((y + 1) % size) * size + x];
    let nx = (xl - xr) * strength, ny = (yu - yd) * strength, nz = 1;
    const l = Math.hypot(nx, ny, nz);
    const i = (y * size + x) * 4;
    img.data[i] = (nx / l * 0.5 + 0.5) * 255;
    img.data[i + 1] = (ny / l * 0.5 + 0.5) * 255;
    img.data[i + 2] = (nz / l * 0.5 + 0.5) * 255;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return toTexture(c, false);
}

const cache = new Map();
function memo(key, fn) {
  if (!cache.has(key)) cache.set(key, fn());
  return cache.get(key);
}

export function asphalt() {
  return memo('asphalt', () => {
    const size = 512;
    const n = makeNoise(size, 7, 6);
    const r = rng(11);
    const height = new Float32Array(size * size);
    const [c, g] = canvas(size);
    const img = g.createImageData(size, size);
    const [rc, rg] = canvas(size);
    const rimg = rg.createImageData(size, size);
    for (let i = 0; i < size * size; i++) {
      const grain = r();
      let v = 52 + n[i] * 26 + (grain - 0.5) * 22;
      let h = n[i] * 0.4 + grain * 0.6;
      if (grain > 0.985) { v += 45; h += 0.6; } // light aggregate stones
      else if (grain < 0.02) { v -= 20; h -= 0.4; } // pits
      height[i] = h;
      img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v * 1.03; img.data[i * 4 + 3] = 255;
      const rough = 210 + (grain - 0.5) * 50 - n[i] * 30;
      rimg.data[i * 4] = rimg.data[i * 4 + 1] = rimg.data[i * 4 + 2] = rough; rimg.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    rg.putImageData(rimg, 0, 0);
    return { map: toTexture(c), normalMap: normalFromHeight(height, size, 2.2), roughnessMap: toTexture(rc, false) };
  });
}

export function grass() {
  return memo('grass', () => {
    const size = 512;
    const n = makeNoise(size, 23, 6);
    const r = rng(5);
    const [c, g] = canvas(size);
    const img = g.createImageData(size, size);
    const height = new Float32Array(size * size);
    for (let i = 0; i < size * size; i++) {
      const blade = r();
      const t = n[i];
      height[i] = blade * 0.7 + t * 0.3;
      // Tropical lawn: olive-green, less saturated, with dry yellowish patches.
      const dry = Math.max(0, t - 0.62) * 2.2;
      img.data[i * 4] = 50 + t * 26 + blade * 18 + dry * 40;
      img.data[i * 4 + 1] = 74 + t * 34 + blade * 26 + dry * 18;
      img.data[i * 4 + 2] = 34 + t * 12 + blade * 8;
      img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return { map: toTexture(c), normalMap: normalFromHeight(height, size, 3) };
  });
}

export function kerb() {
  return memo('kerb', () => {
    const [c, g] = canvas(64, 256);
    g.fillStyle = '#d8d8d4'; g.fillRect(0, 0, 64, 256);
    g.fillStyle = '#c8262a'; g.fillRect(0, 0, 64, 128);
    // Worn edges
    const r = rng(3);
    for (let i = 0; i < 900; i++) {
      g.fillStyle = `rgba(40,40,40,${r() * 0.18})`;
      g.fillRect(r() * 64, r() * 256, 1 + r() * 2, 1 + r() * 2);
    }
    return toTexture(c);
  });
}

export function checker() {
  return memo('checker', () => {
    const [c, g] = canvas(256, 64);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 16; x++) {
      g.fillStyle = (x + y) % 2 ? '#111' : '#eee';
      g.fillRect(x * 16, y * 16, 16, 16);
    }
    return toTexture(c);
  });
}

export function tyre() {
  return memo('tyre', () => {
    const [c, g] = canvas(256, 64);
    g.fillStyle = '#151516'; g.fillRect(0, 0, 256, 64);
    for (let x = 0; x < 256; x += 8) {
      g.fillStyle = '#0c0c0d'; g.fillRect(x, 10, 4, 44);
    }
    return toTexture(c);
  });
}

export function windows(lit = false) {
  return memo('windows' + lit, () => {
    const [c, g] = canvas(256);
    const r = rng(lit ? 99 : 98);
    g.fillStyle = lit ? '#000' : '#6d7785'; g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 8; x++) {
      const on = r() > 0.45;
      if (lit) g.fillStyle = on ? `rgb(${230 + r() * 25},${200 + r() * 40},${140 + r() * 60})` : '#000';
      else g.fillStyle = `rgb(${120 + r() * 40},${150 + r() * 40},${175 + r() * 40})`;
      g.fillRect(x * 32 + 4, y * 16 + 3, 24, 10);
    }
    return toTexture(c);
  });
}

export function palmFrond() {
  return memo('frond', () => {
    // Solid, fairly wide leaflets so the alpha survives mipmapping at distance
    // (thin strokes average out below the alpha-test threshold and vanish).
    const [c, g] = canvas(512, 128);
    g.clearRect(0, 0, 512, 128);
    for (let x = 8; x < 500; x += 9) {
      const len = 58 * Math.sin((x / 512) * Math.PI) + 8;
      const shade = 60 + ((x * 7) % 40);
      g.fillStyle = `rgb(${38 + shade / 4},${shade + 52},${26})`;
      for (const dir of [-1, 1]) {
        g.beginPath();
        g.moveTo(x - 4, 64);
        g.quadraticCurveTo(x + 10, 64 + dir * len * 0.5, x + 22, 64 + dir * len);
        g.quadraticCurveTo(x + 14, 64 + dir * len * 0.4, x + 5, 64);
        g.closePath();
        g.fill();
      }
    }
    g.strokeStyle = '#5b5a2c'; g.lineWidth = 6;
    g.beginPath(); g.moveTo(0, 64); g.lineTo(512, 64); g.stroke();
    return toTexture(c, true, false);
  });
}

export function fence() {
  return memo('fence', () => {
    const [c, g] = canvas(64);
    g.clearRect(0, 0, 64, 64);
    g.strokeStyle = 'rgba(190,195,200,0.9)'; g.lineWidth = 1.5;
    for (let i = -64; i < 128; i += 10) {
      g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 64, 64); g.stroke();
      g.beginPath(); g.moveTo(i + 64, 0); g.lineTo(i, 64); g.stroke();
    }
    return toTexture(c);
  });
}

export function textPanel(text, { bg = '#101418', fg = '#ffffff', accent = '#2bd46b', w = 1024, h = 256, font = 'bold 120px system-ui, sans-serif' } = {}) {
  return memo('panel:' + text + bg + fg + accent, () => {
    const [c, g] = canvas(w, h);
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.fillStyle = accent; g.fillRect(0, h - 18, w, 18);
    g.fillStyle = fg; g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, w / 2, h / 2 - 6, w - 40);
    return toTexture(c, true, false);
  });
}

export function numberPlate(num, color = '#ffd400') {
  return memo('num' + num + color, () => {
    const [c, g] = canvas(128);
    g.fillStyle = color; g.beginPath(); g.arc(64, 64, 62, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#111'; g.font = 'bold 78px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(String(num), 64, 70);
    return toTexture(c, true, false);
  });
}

export function smokeSprite() {
  return memo('smoke', () => {
    const [c, g] = canvas(64);
    const grd = g.createRadialGradient(32, 32, 2, 32, 32, 32);
    grd.addColorStop(0, 'rgba(235,235,235,0.55)');
    grd.addColorStop(1, 'rgba(235,235,235,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    return toTexture(c, true, false);
  });
}

export function skidMark() {
  return memo('skid', () => {
    const [c, g] = canvas(32, 64);
    const r = rng(17);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 32; x++) {
      const edge = Math.min(x, 31 - x) / 6;
      g.fillStyle = `rgba(10,10,10,${Math.min(1, edge) * (0.5 + r() * 0.5)})`;
      g.fillRect(x, y, 1, 1);
    }
    return toTexture(c);
  });
}

export function glowSprite() {
  return memo('glow', () => {
    const [c, g] = canvas(64);
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,250,235,1)');
    grd.addColorStop(0.25, 'rgba(255,240,210,0.6)');
    grd.addColorStop(1, 'rgba(255,240,210,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    return toTexture(c, true, false);
  });
}

export function chevron() {
  return memo('chevron', () => {
    // White chevrons on a soft band (tinted per vertex), pointing along +v (direction of travel).
    const [c, g] = canvas(64, 64);
    g.fillStyle = 'rgba(255,255,255,0.55)'; g.fillRect(0, 0, 64, 64);
    g.fillStyle = 'rgba(255,255,255,1)';
    g.beginPath(); g.moveTo(4, 14); g.lineTo(32, 46); g.lineTo(60, 14); g.lineTo(60, 28); g.lineTo(32, 60); g.lineTo(4, 28); g.closePath(); g.fill();
    const t = toTexture(c, true, true);
    return t;
  });
}
