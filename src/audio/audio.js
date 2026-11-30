// Web Audio sound: RPM-driven single-cylinder 4-stroke engine synth per kart (player
// plus the nearest AI, positioned with HRTF panning and manual doppler), tyre squeal,
// kerb rumble, wind, impacts, start-light beeps, day/night ambience and an optional
// generative menu pad. Everything is synthesised; no audio files are loaded.

function noiseBuffer(ctx, seconds = 2, brown = false) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
  }
  return buf;
}

function engineWave(ctx) {
  // Thumpy single-cylinder: strong odd/even low harmonics with fast roll-off.
  const n = 24, real = new Float32Array(n), imag = new Float32Array(n);
  for (let k = 1; k < n; k++) imag[k] = (k % 2 ? 1 : 0.6) / Math.pow(k, 1.1) * (k < 4 ? 1.3 : 1);
  return ctx.createPeriodicWave(real, imag);
}

class EngineVoice {
  constructor(a, out, positional) {
    const ctx = a.ctx;
    this.ctx = ctx;
    this.osc = ctx.createOscillator(); this.osc.setPeriodicWave(a.wave);
    this.osc2 = ctx.createOscillator(); this.osc2.type = 'sawtooth';
    this.noise = ctx.createBufferSource(); this.noise.buffer = a.noise; this.noise.loop = true;
    this.nf = ctx.createBiquadFilter(); this.nf.type = 'bandpass'; this.nf.Q.value = 1.2;
    this.g1 = ctx.createGain(); this.g2 = ctx.createGain(); this.gn = ctx.createGain();
    this.g2.gain.value = 0.18; this.gn.gain.value = 0.12;
    this.shaper = ctx.createWaveShaper(); this.shaper.curve = a.curve;
    this.lp = ctx.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.Q.value = 2;
    this.out = ctx.createGain(); this.out.gain.value = 0;
    this.osc.connect(this.g1); this.osc2.connect(this.g2); this.noise.connect(this.nf).connect(this.gn);
    this.g1.connect(this.shaper); this.g2.connect(this.shaper); this.gn.connect(this.shaper);
    this.shaper.connect(this.lp).connect(this.out);
    if (positional) {
      this.pan = ctx.createPanner();
      this.pan.panningModel = 'HRTF'; this.pan.distanceModel = 'inverse'; this.pan.refDistance = 4; this.pan.rolloffFactor = 1.3; this.pan.maxDistance = 400;
      this.out.connect(this.pan).connect(out);
    } else this.out.connect(out);
    this.osc.start(); this.osc2.start(); this.noise.start();
    this.kart = null;
  }

  set(kart, level, doppler = 1) {
    const t = this.ctx.currentTime;
    const rpm = kart ? kart.rpm : 0;
    const f = Math.max(14, (rpm / 120) * doppler); // firing frequency of a 4-stroke single
    this.osc.frequency.setTargetAtTime(f * 2, t, 0.02);
    this.osc2.frequency.setTargetAtTime(f * 4.02, t, 0.02);
    this.nf.frequency.setTargetAtTime(400 + rpm * 0.25, t, 0.05);
    const thr = kart ? kart.throttle : 0;
    this.lp.frequency.setTargetAtTime(300 + thr * 2600 + rpm * 0.12, t, 0.04);
    this.out.gain.setTargetAtTime(level * (0.32 + 0.68 * thr) * (kart ? 1 : 0), t, 0.05);
  }

  stop() { try { this.osc.stop(); this.osc2.stop(); this.noise.stop(); this.out.disconnect(); } catch { /* already stopped */ } }
}

// Physical-model engine voice running in an AudioWorklet (see engineWorklet.js).
class WorkletVoice {
  constructor(a, out, positional) {
    const ctx = a.ctx;
    this.ctx = ctx;
    this.node = new AudioWorkletNode(ctx, 'engine-processor', { numberOfInputs: 0, outputChannelCount: [1] });
    this.prm = this.node.parameters;
    if (positional) {
      this.pan = ctx.createPanner();
      this.pan.panningModel = 'HRTF'; this.pan.distanceModel = 'inverse'; this.pan.refDistance = 4; this.pan.rolloffFactor = 1.3; this.pan.maxDistance = 400;
      this.node.connect(this.pan).connect(out);
    } else this.node.connect(out);
  }

  set(kart, level, doppler = 1) {
    const t = this.ctx.currentTime, P = this.prm;
    const eng = kart?.spec?.engine || { cylinders: 2, character: 0.5 };
    P.get('rpm').setTargetAtTime(kart ? kart.rpm : 0, t, 0.015);
    P.get('throttle').setTargetAtTime(kart ? kart.throttle : 0, t, 0.02);
    P.get('pitch').setTargetAtTime(Math.min(1.6, Math.max(0.6, doppler)), t, 0.03);
    P.get('gain').setTargetAtTime(kart ? level : 0, t, 0.05);
    P.get('cylinders').value = eng.cylinders;
    P.get('character').value = eng.character;
    P.get('electric').value = eng.electric ? 1 : 0;
  }

  stop() { try { this.node.disconnect(); } catch { /* already gone */ } }
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.vol = { master: 0.8, engine: 0.8, sfx: 0.8, music: 0.4 };
    this.musicOn = true;
  }

  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC({ latencyHint: 'interactive' }));
    this.master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);
    this.busEngine = ctx.createGain(); this.busSfx = ctx.createGain(); this.busAmb = ctx.createGain(); this.busMusic = ctx.createGain();
    for (const b of [this.busEngine, this.busSfx, this.busAmb, this.busMusic]) b.connect(this.master);
    this.wave = engineWave(ctx);
    this.noise = noiseBuffer(ctx, 2);
    this.brown = noiseBuffer(ctx, 4, true);
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(x * 2.2); }
    this.curve = curve;
    // Start with the simple oscillator voices, then swap in the physical-model worklet
    // voices once the module has loaded (older browsers keep the fallback).
    this.player = new EngineVoice(this, this.busEngine, false);
    this.aiVoices = [0, 1, 2, 3].map(() => new EngineVoice(this, this.busEngine, true));
    if (ctx.audioWorklet) {
      ctx.audioWorklet.addModule(new URL('./engineWorklet.js', import.meta.url)).then(() => {
        const oldP = this.player, oldAI = this.aiVoices;
        this.player = new WorkletVoice(this, this.busEngine, false);
        this.aiVoices = [0, 1, 2, 3].map(() => new WorkletVoice(this, this.busEngine, true));
        oldP.stop(); oldAI.forEach((v) => v.stop());
        this.engineModel = 'worklet';
      }).catch(() => { this.engineModel = 'oscillator'; });
    }
    // Tyre squeal.
    this.sq = ctx.createBufferSource(); this.sq.buffer = this.noise; this.sq.loop = true;
    const sqf = ctx.createBiquadFilter(); sqf.type = 'bandpass'; sqf.frequency.value = 1900; sqf.Q.value = 9;
    this.sqG = ctx.createGain(); this.sqG.gain.value = 0;
    this.sq.connect(sqf).connect(this.sqG).connect(this.busSfx); this.sq.start();
    this.sqf = sqf;
    // Kerb rumble.
    this.kerbOsc = ctx.createOscillator(); this.kerbOsc.type = 'square'; this.kerbOsc.frequency.value = 28;
    const kf = ctx.createBiquadFilter(); kf.type = 'lowpass'; kf.frequency.value = 180;
    this.kerbG = ctx.createGain(); this.kerbG.gain.value = 0;
    this.kerbOsc.connect(kf).connect(this.kerbG).connect(this.busSfx); this.kerbOsc.start();
    // Off-track: gravelly crunch (band-passed noise with random grain modulation) and a low
    // chassis rumble from the uneven ground, separate from the kerb buzz.
    this.dirt = ctx.createBufferSource(); this.dirt.buffer = this.noise; this.dirt.loop = true;
    const df = ctx.createBiquadFilter(); df.type = 'bandpass'; df.frequency.value = 650; df.Q.value = 0.9;
    const dGrain = ctx.createGain(); dGrain.gain.value = 0.5;
    const grainOsc = ctx.createOscillator(); grainOsc.type = 'sawtooth'; grainOsc.frequency.value = 17;
    const grainAmt = ctx.createGain(); grainAmt.gain.value = 0.45;
    grainOsc.connect(grainAmt).connect(dGrain.gain); grainOsc.start();
    this.dirtG = ctx.createGain(); this.dirtG.gain.value = 0;
    this.dirt.connect(df).connect(dGrain).connect(this.dirtG).connect(this.busSfx); this.dirt.start();
    this.dirtF = df; this.grainOsc = grainOsc;
    this.rumble = ctx.createBufferSource(); this.rumble.buffer = this.brown; this.rumble.loop = true;
    const rf = ctx.createBiquadFilter(); rf.type = 'lowpass'; rf.frequency.value = 120;
    this.rumbleG = ctx.createGain(); this.rumbleG.gain.value = 0;
    this.rumble.connect(rf).connect(this.rumbleG).connect(this.busSfx); this.rumble.start();
    // Wind.
    this.wind = ctx.createBufferSource(); this.wind.buffer = this.noise; this.wind.loop = true;
    const wf = ctx.createBiquadFilter(); wf.type = 'lowpass'; wf.frequency.value = 700;
    this.windG = ctx.createGain(); this.windG.gain.value = 0;
    this.wind.connect(wf).connect(this.windG).connect(this.busSfx); this.wind.start();
    // Ambience.
    this.amb = ctx.createBufferSource(); this.amb.buffer = this.brown; this.amb.loop = true;
    this.ambG = ctx.createGain(); this.ambG.gain.value = 0.18;
    this.amb.connect(this.ambG).connect(this.busAmb); this.amb.start();
    this.crickets = ctx.createOscillator(); this.crickets.frequency.value = 4600;
    const am = ctx.createGain(); am.gain.value = 0;
    const lfo = ctx.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 26;
    const lfoG = ctx.createGain(); lfoG.gain.value = 0.5;
    lfo.connect(lfoG).connect(am.gain);
    this.cricketG = ctx.createGain(); this.cricketG.gain.value = 0;
    this.crickets.connect(am).connect(this.cricketG).connect(this.busAmb);
    this.crickets.start(); lfo.start();
    this.applyVolumes();
  }

  get ready() { return !!this.ctx; }

  applyVolumes(v = this.vol) {
    this.vol = { ...this.vol, ...v };
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.vol.master, t, 0.05);
    this.busEngine.gain.setTargetAtTime(this.vol.engine * 0.6, t, 0.05);
    this.busSfx.gain.setTargetAtTime(this.vol.sfx, t, 0.05);
    this.busAmb.gain.setTargetAtTime(this.vol.sfx * 0.6, t, 0.05);
    this.busMusic.gain.setTargetAtTime(this.vol.music * 0.5, t, 0.05);
  }

  setNight(on) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.cricketG.gain.setTargetAtTime(on ? 0.012 : 0, t, 0.5);
    this.ambG.gain.setTargetAtTime(on ? 0.1 : 0.18, t, 0.5);
  }

  setIndoor(on) {
    if (!this.ctx) return;
    this.cricketG.gain.value = 0;
    this.ambG.gain.value = on ? 0.06 : 0.18;
  }

  // Per-frame update: player kart + nearest AI karts relative to the listener.
  update(player, others, cam, paused) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const L = ctx.listener;
    if (L.positionX) {
      L.positionX.setTargetAtTime(cam.position.x, t, 0.02); L.positionY.setTargetAtTime(cam.position.y, t, 0.02); L.positionZ.setTargetAtTime(cam.position.z, t, 0.02);
      const f = cam.getWorldDirection(this._fwd || (this._fwd = cam.position.clone()));
      L.forwardX.setTargetAtTime(f.x, t, 0.02); L.forwardY.setTargetAtTime(f.y, t, 0.02); L.forwardZ.setTargetAtTime(f.z, t, 0.02);
    }
    const mute = paused ? 0 : 1;
    this.player.set(player, 0.5 * mute);
    const sorted = (others || []).filter((k) => !k.hidden).map((k) => [k, (k.x - cam.position.x) ** 2 + (k.z - cam.position.z) ** 2]).sort((a, b) => a[1] - b[1]);
    this.aiVoices.forEach((v, idx) => {
      const k = sorted[idx]?.[0];
      if (!k) { v.set(null, 0); return; }
      // Doppler from radial velocity relative to the listener.
      const dx = k.x - cam.position.x, dz = k.z - cam.position.z, dist = Math.hypot(dx, dz) || 1;
      const vel = k.worldVelocity({});
      const pv = player ? player.worldVelocity({}) : { x: 0, z: 0 };
      const radial = ((vel.x - pv.x) * dx + (vel.z - pv.z) * dz) / dist;
      const dop = 343 / (343 + radial);
      v.pan.positionX.setTargetAtTime(k.x, t, 0.02); v.pan.positionY.setTargetAtTime(0.4, t, 0.02); v.pan.positionZ.setTargetAtTime(k.z, t, 0.02);
      v.set(k, 0.38 * mute, dop);
    });
    const sp = player ? Math.abs(player.u) : 0;
    const slide = player ? player.slide : 0;
    this.sqG.gain.setTargetAtTime(mute * (player && player.surface !== 'grass' ? Math.max(0, slide - 0.3) * 0.25 * Math.min(1, sp / 6) : 0), t, 0.04);
    this.sqf.frequency.setTargetAtTime(1500 + slide * 900, t, 0.05);
    this.kerbG.gain.setTargetAtTime(mute * (player?.kerb ? 0.3 * Math.min(1, sp / 8) : 0), t, 0.02);
    this.kerbOsc.frequency.setTargetAtTime(14 + sp * 1.8, t, 0.05);
    this.windG.gain.setTargetAtTime(mute * Math.min(0.12, sp * sp * 0.00035), t, 0.1);
    const offTrack = player && player.surface === 'grass' && sp > 0.8;
    const k = Math.min(1, sp / 10);
    this.dirtG.gain.setTargetAtTime(mute * (offTrack ? 0.22 * k : 0), t, 0.05);
    this.dirtF.frequency.setTargetAtTime(450 + sp * 22, t, 0.1);
    this.grainOsc.frequency.setTargetAtTime(8 + sp * 1.6, t, 0.1);
    this.rumbleG.gain.setTargetAtTime(mute * (offTrack ? 0.9 * k : 0), t, 0.05);
    if (offTrack) this.sqG.gain.setTargetAtTime(0, t, 0.05); // no tyre squeal on loose ground
  }

  impact(strength) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 500 + strength * 120;
    const g = ctx.createGain();
    const peak = Math.min(1, 0.15 + strength * 0.08);
    g.gain.setValueAtTime(peak, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    src.connect(f).connect(g).connect(this.busSfx);
    src.start(t, Math.random()); src.stop(t + 0.4);
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.2);
    const og = ctx.createGain(); og.gain.setValueAtTime(peak * 0.8, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    o.connect(og).connect(this.busSfx); o.start(t); o.stop(t + 0.3);
  }

  beep(high = false) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator(); o.type = 'square'; o.frequency.value = high ? 1320 : 660;
    const g = this.ctx.createGain(); g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + (high ? 0.6 : 0.25));
    o.connect(g).connect(this.busSfx); o.start(t); o.stop(t + 0.7);
  }

  click() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator(); o.frequency.value = 880;
    const g = this.ctx.createGain(); g.gain.setValueAtTime(0.05, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
    o.connect(g).connect(this.busSfx); o.start(t); o.stop(t + 0.08);
  }

  // Main theme: the bundled royalty-free track, streamed through the music bus so the
  // music volume slider and the master compressor apply. Falls back to a generated pad if
  // the file cannot play. `level` < 1 ducks it under the engines while driving.
  music(on, level = 1) {
    if (!this.ctx) return;
    this.musicOn = on;
    const t = this.ctx.currentTime;
    if (on) {
      if (!this.theme) {
        const el = new Audio();
        el.loop = true; el.preload = 'auto';
        const src = this.ctx.createMediaElementSource(el);
        const g = this.ctx.createGain(); g.gain.value = 0;
        src.connect(g).connect(this.busMusic);
        this.theme = { el, g, failed: false };
        // The theme ships as a packed data file (see tools/pack-audio.mjs).
        fetch(new URL('./audio/theme.dat', document.baseURI)).then((r) => { if (!r.ok) throw new Error('theme'); return r.arrayBuffer(); }).then((ab) => {
          const d = new Uint8Array(ab);
          for (let i = 0; i < d.length; i++) d[i] ^= 0x5a;
          el.src = URL.createObjectURL(new Blob([d], { type: 'audio/mpeg' }));
          this.theme.ready = true;
          if (this.musicOn) el.play().catch(() => {});
        }).catch(() => { this.theme.failed = true; if (this.musicOn) this._pad(true); });
        el.addEventListener('error', () => { this.theme.failed = true; if (this.musicOn) this._pad(true); });
      }
      if (this.theme.failed) { this._pad(true); return; }
      if (this.theme.ready) this.theme.el.play().catch(() => { this.theme.failed = true; this._pad(true); });
      this.theme.g.gain.cancelScheduledValues(t);
      this.theme.g.gain.setTargetAtTime(level, t, 0.6);
    } else {
      this._pad(false);
      if (this.theme) {
        this.theme.g.gain.cancelScheduledValues(t);
        this.theme.g.gain.setTargetAtTime(0, t, 0.35);
        clearTimeout(this._pauseT);
        this._pauseT = setTimeout(() => { if (!this.musicOn) this.theme.el.pause(); }, 1600);
      }
    }
  }

  // Fallback generative pad (used only if the theme file fails to load).
  _pad(on) {
    if (on && !this.musicNodes) {
      const ctx = this.ctx;
      const out = ctx.createGain(); out.gain.value = 0; out.connect(this.busMusic);
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1200; lp.connect(out);
      const voices = [0, 1, 2, 3].map(() => {
        const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(); o1.type = o2.type = 'sawtooth';
        o2.detune.value = 9;
        const g = ctx.createGain(); g.gain.value = 0.06;
        o1.connect(g); o2.connect(g); g.connect(lp); o1.start(); o2.start();
        return [o1, o2];
      });
      const chords = [[57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 67], [52, 55, 59, 64]];
      let step = 0;
      const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);
      const tick = () => {
        const t = ctx.currentTime, c = chords[step % chords.length];
        voices.forEach(([a, b], k) => { a.frequency.setTargetAtTime(midi(c[k]), t, 0.4); b.frequency.setTargetAtTime(midi(c[k]), t, 0.4); });
        step++;
      };
      tick();
      const id = setInterval(tick, 4000);
      out.gain.setTargetAtTime(1, ctx.currentTime, 1.5);
      this.musicNodes = { out, voices, id };
    } else if (!on && this.musicNodes) {
      const { out, voices, id } = this.musicNodes;
      clearInterval(id);
      out.gain.setTargetAtTime(0, this.ctx.currentTime, 0.4);
      setTimeout(() => voices.flat().forEach((o) => { try { o.stop(); } catch { /* stopped */ } }), 1500);
      this.musicNodes = null;
    }
  }
}
