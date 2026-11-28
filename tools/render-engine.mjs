// Renders the AudioWorklet engine model offline to a WAV (rev sweep, lift-off, idle) for listening checks.
import fs from 'node:fs';
const SR = 48000;
globalThis.sampleRate = SR;
globalThis.AudioWorkletProcessor = class {};
let Proc;
globalThis.registerProcessor = (_n, c) => { Proc = c; };
await import('../src/audio/engineWorklet.js');
const out = process.argv[2] || 'reference/engine-demo.wav';
const char = Number(process.argv[3] ?? 0.45);
const p = new Proc();
const total = SR * 12, block = 128, data = new Float32Array(total);
let peak = 0, nan = 0;
for (let i = 0; i < total; i += block) {
  const t = i / SR;
  // 0-1s idle, 1-5s full throttle sweep 2500->8600, 5-7s lift (overrun), 7-10s partial throttle, 10-12 idle
  let rpm, thr;
  if (t < 1) { rpm = 2000; thr = 0.1; }
  else if (t < 5) { rpm = 2500 + (t - 1) / 4 * 6100; thr = 1; }
  else if (t < 7) { rpm = 8600 - (t - 5) / 2 * 3500; thr = 0; }
  else if (t < 10) { rpm = 5100 + Math.sin((t - 7) * 2) * 900; thr = 0.6; }
  else { rpm = 2000; thr = 0.05; }
  const L = new Float32Array(block);
  p.process([], [[L]], { rpm: [rpm], throttle: [thr], pitch: [1], gain: [0.9], cylinders: [2], character: [char] });
  for (let k = 0; k < block; k++) { const v = L[k]; if (!Number.isFinite(v)) nan++; peak = Math.max(peak, Math.abs(v)); data[i + k] = v; }
}
const buf = Buffer.alloc(44 + total * 2);
buf.write('RIFF', 0); buf.writeUInt32LE(36 + total * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
buf.write('data', 36); buf.writeUInt32LE(total * 2, 40);
for (let i = 0; i < total; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, data[i])) * 32000), 44 + i * 2);
fs.writeFileSync(out, buf);
// RMS per second
const rms = []; for (let s = 0; s < 12; s++) { let a = 0; for (let i = s * SR; i < (s + 1) * SR; i++) a += data[i] ** 2; rms.push(Math.sqrt(a / SR).toFixed(3)); }
console.log('peak', peak.toFixed(3), 'nan', nan, 'rms/s', rms.join(' '));
