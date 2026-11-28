import fs from 'node:fs';
const b = fs.readFileSync(process.argv[2]); const SR = b.readUInt32LE(24); const n = (b.length - 44) / 2;
const x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = b.readInt16LE(44 + i * 2) / 32768;
// Spectral centroid over 4096-sample frames at t = 0.5s, 3s, 4.5s, 6s
for (const t of [0.5, 3, 4.5, 6, 8.5]) {
  const N = 4096, s0 = Math.floor(t * SR); let num = 0, den = 0;
  for (let k = 1; k < N / 2; k += 2) { let re = 0, im = 0; for (let i = 0; i < N; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N); const a = -2 * Math.PI * k * i / N; re += x[s0 + i] * w * Math.cos(a); im += x[s0 + i] * w * Math.sin(a); } const m = Math.hypot(re, im); num += m * k * SR / N; den += m; }
  console.log('t', t, 'centroid Hz', (num / den).toFixed(0));
}
