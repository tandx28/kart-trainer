// AudioWorklet engine model. Instead of oscillators (which sound like a chiptune),
// it simulates what a microphone near a racing engine hears:
//  1. Combustion: every firing event injects a short pressure pulse whose strength
//     follows throttle/load, with cycle-to-cycle variation like a real engine.
//  2. Exhaust: the pulse train excites a tuned pipe (feedback comb filter) and a bank of
//     resonators (header, collector, muffler body) that give the "braaap" timbre.
//  3. Intake + mechanical: band-limited noise synchronised to the crank (valvetrain,
//     chain, intake roar) rising with rpm.
//  4. Overrun: on lift-off at high rpm occasional pops/crackles from unburnt fuel.
//  5. Output saturation and a DC blocker.
// Parameters (k-rate): rpm, throttle, pitch (doppler factor), gain, cylinders, character.

class EngineProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'rpm', defaultValue: 1800, minValue: 0, maxValue: 20000, automationRate: 'k-rate' },
      { name: 'throttle', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'pitch', defaultValue: 1, minValue: 0.5, maxValue: 2, automationRate: 'k-rate' },
      { name: 'gain', defaultValue: 0, minValue: 0, maxValue: 2, automationRate: 'k-rate' },
      { name: 'cylinders', defaultValue: 2, minValue: 1, maxValue: 8, automationRate: 'k-rate' },
      { name: 'electric', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'character', defaultValue: 0.5, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this.sr = sampleRate;
    this.phase = 0; // crank phase in firing intervals
    this.pulse = 0; // remaining samples of the current pulse
    this.pulseLen = 1;
    this.pulseAmp = 0;
    this.seed = 22222;
    // Exhaust pipe comb filter.
    this.combBuf = new Float32Array(4096);
    this.combIdx = 0;
    // Resonators: [freq Hz, decay (r), mix]
    this.res = [[95, 0.9965, 1.0], [240, 0.994, 0.7], [610, 0.988, 0.45], [1450, 0.975, 0.22], [3100, 0.96, 0.08]]
      .map(([f, r, m]) => ({ f, r, m, y1: 0, y2: 0 }));
    this.lp = 0; this.lp2 = 0; this.hp = 0; this.hpx = 0;
    this.nlp = 0; this.nbp1 = 0; this.nbp2 = 0;
    this.pop = 0; this.popEnv = 0;
    this.thrS = 0; this.rpmS = 1800;
    this.firingIdx = 0;
  }

  rand() {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  // Electric motor: a soft whine with gear harmonics that follows rpm, silent at rest.
  motor(L, R, rpm, thr, pitch, gain) {
    const sr = this.sr;
    for (let i = 0; i < L.length; i++) {
      this.rpmS += (rpm - this.rpmS) * 0.0015;
      this.thrS += (thr - this.thrS) * 0.002;
      this.ePh = ((this.ePh || 0) + ((this.rpmS / 60) * 8 * pitch) / sr) % 1;
      const a = this.ePh * 2 * Math.PI, lvl = Math.min(1, this.rpmS / 1500) * (0.05 + 0.11 * this.thrS);
      const o = (Math.sin(a) + 0.35 * Math.sin(2 * a) + 0.12 * Math.sin(3 * a)) * lvl * gain;
      L[i] = o; if (R !== L) R[i] = o;
    }
  }

  process(_in, outputs, p) {
    const out = outputs[0];
    const L = out[0], R = out[1] || out[0];
    const n = L.length, sr = this.sr;
    const pitch = p.pitch[0];
    const targetRpm = p.rpm[0], targetThr = p.throttle[0], gain = p.gain[0];
    const cyl = Math.max(1, Math.round(p.cylinders[0]));
    const ch = p.character[0];
    if (p.electric[0] > 0.5) { this.motor(L, R, targetRpm, targetThr, pitch, gain); return true; }
    // Resonator coefficients (pitch shifts everything for doppler).
    for (const r of this.res) {
      const w = (2 * Math.PI * r.f * (0.85 + ch * 0.3) * pitch) / sr;
      r.c1 = 2 * r.r * Math.cos(w);
      r.c2 = -r.r * r.r;
    }
    // Pipe length tuned for a ~ 90 Hz quarter-wave (longer for a deeper character).
    const combLen = Math.min(4000, Math.max(20, Math.round(sr / ((80 + ch * 40) * pitch))));
    const combFb = 0.42 + ch * 0.18;

    for (let i = 0; i < n; i++) {
      // Smooth controls per sample to avoid zipper noise.
      this.rpmS += (targetRpm - this.rpmS) * 0.0015;
      this.thrS += (targetThr - this.thrS) * 0.002;
      const rpm = this.rpmS, thr = this.thrS;
      // 4-stroke: each cylinder fires once every 2 revolutions.
      const firingHz = (rpm / 120) * cyl * pitch;
      this.phase += firingHz / sr;
      if (this.phase >= 1) {
        this.phase -= 1;
        this.firingIdx++;
        // Uneven firing order adds the lumpy, racy character (big-bang / V-twin style).
        const uneven = cyl > 1 && this.firingIdx % 2 ? 0.35 * ch : 0;
        this.phase -= uneven * 0.25;
        const load = 0.18 + 0.82 * thr;
        const misfire = thr < 0.05 && rpm > 4500 && this.rand() < 0.04;
        this.pulseAmp = load * (0.85 + 0.3 * this.rand()) * (misfire ? 0 : 1);
        this.pulseLen = Math.max(8, Math.round(sr * (0.0016 + 0.0012 * (1 - thr))));
        this.pulse = this.pulseLen;
        // Overrun pop (afterfire) when off throttle at high rpm.
        if (thr < 0.08 && rpm > 5000 && this.rand() < 0.018) { this.pop = 1; this.popEnv = 1; }
      }
      // Combustion pressure pulse: raised-cosine burst plus a little broadband noise.
      let x = 0;
      if (this.pulse > 0) {
        const t = 1 - this.pulse / this.pulseLen;
        x = this.pulseAmp * (0.5 - 0.5 * Math.cos(2 * Math.PI * t)) * (1 + (this.rand() - 0.5) * 0.6);
        this.pulse--;
      }
      // Afterfire crackle.
      if (this.popEnv > 0.001) {
        x += (this.rand() * 2 - 1) * this.popEnv * 1.8;
        this.popEnv *= 0.9965;
      }
      // Exhaust pipe: feedback comb (standing waves in the pipe).
      const rd = (this.combIdx - combLen + 4096) & 4095;
      const y0 = x + this.combBuf[rd] * combFb;
      this.combBuf[this.combIdx] = y0;
      this.combIdx = (this.combIdx + 1) & 4095;
      // Resonator bank.
      let body = 0;
      for (const r of this.res) {
        const y = y0 + r.c1 * r.y1 + r.c2 * r.y2;
        r.y2 = r.y1; r.y1 = y;
        body += y * r.m;
      }
      body *= 0.0003;
      // Intake roar and mechanical noise: noise band-passed around an rpm-linked centre,
      // amplitude-modulated by the firing phase.
      const wn = this.rand() * 2 - 1;
      const fc = Math.min(0.45, (600 + rpm * 0.35) * pitch / sr * 2 * Math.PI);
      this.nbp1 += fc * (wn - this.nbp1);
      this.nbp2 += fc * 0.5 * (this.nbp1 - this.nbp2);
      const intake = (this.nbp1 - this.nbp2) * (0.08 + 0.25 * thr) * (0.6 + 0.4 * Math.sin(2 * Math.PI * this.phase)) * Math.min(1, rpm / 6000);
      let s = body + intake;
      // Throttle-dependent tone: open throttle is brighter.
      const lpc = 0.05 + 0.17 * thr * Math.min(1, rpm / 7000);
      this.lp += lpc * (s - this.lp);
      this.lp2 += 0.35 * (this.lp - this.lp2);
      s = this.lp2;
      // DC blocker.
      const hpOut = s - this.hpx + 0.995 * this.hp;
      this.hpx = s; this.hp = hpOut;
      // Soft saturation (exhaust is loud and compressed).
      let o = Math.tanh(hpOut * 1.4) * gain;
      L[i] = o;
      if (R !== L) R[i] = o;
    }
    return true;
  }
}

registerProcessor('engine-processor', EngineProcessor);
