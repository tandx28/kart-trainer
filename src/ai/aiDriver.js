// AI driver: pure-pursuit steering on the racing line, speed tracking against a
// tier-scaled speed profile, traffic awareness (follow / pick a side to pass), DRS use
// and tier-dependent mistakes.

export const AI_TIERS = {
  rookie: { id: 'rookie', name: 'Rookie', grip: 0.64, top: 0.86, brakeErr: 6.0, steerNoise: 0.07, mistakeRate: 0.16, aggression: 0.1 },
  club: { id: 'club', name: 'Club', grip: 0.8, top: 0.94, brakeErr: 3.0, steerNoise: 0.035, mistakeRate: 0.07, aggression: 0.4 },
  pro: { id: 'pro', name: 'Pro', grip: 0.975, top: 1, brakeErr: 0.9, steerNoise: 0.012, mistakeRate: 0.02, aggression: 0.7 },
  alien: { id: 'alien', name: 'Alien', grip: 1.05, top: 1.03, brakeErr: 0.2, steerNoise: 0.004, mistakeRate: 0.003, aggression: 0.95 },
  tour: { id: 'tour', name: 'Tour', grip: 0.6, top: 0.7, brakeErr: 0, steerNoise: 0, mistakeRate: 0, aggression: 0 },
};

// Small deterministic PRNG so headless tests are reproducible.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class AIDriver {
  constructor(kart, world, tier, seed = 1) {
    this.kart = kart;
    this.world = world;
    this.tier = tier;
    this.rand = mulberry32(seed);
    this.offset = 0; // extra lateral offset from the racing line (overtakes)
    this.targetOffset = 0;
    this.brakeShift = 0; // metres; positive = brakes late
    this.cornerPush = 1; // >1 = overdrives a corner (mistake)
    this.lastBrakeZone = -1;
    this.noise = 0;
  }

  update(dt) {
    const k = this.kart, w = this.world, tr = w.track, line = w.line;
    const st = k.state;
    const prof = w.profileFor(k.spec, this.tier);
    const u = Math.max(0, k.u);
    const i = st.proj.i;
    const n = tr.n;

    // --- Traffic ---
    this.targetOffset *= 0.98;
    let capSpeed = Infinity;
    const ahead = w.kartAhead(k, 14);
    if (ahead) {
      const gap = ahead.gap;
      const other = ahead.kart;
      const myLat = st.proj.d, otherLat = other.state.proj.d;
      const overlapLat = Math.abs(myLat - otherLat) < 1.5;
      const closing = u - Math.max(0, other.u);
      if (overlapLat && gap < 9 && (closing > 0.3 || gap < 3)) {
        // Choose the side with more room relative to the other kart.
        const lineOff = line.offset[other.state.proj.i];
        const roomRight = tr.halfWidth - 0.8 - otherLat, roomLeft = otherLat - (-tr.halfWidth + 0.8);
        const side = roomRight > roomLeft ? 1 : -1;
        if (this.rand() < this.tier.aggression || gap < 4) {
          this.targetOffset = otherLat + side * 1.7 - lineOff;
        }
      }
      if (overlapLat && gap < 3.2) capSpeed = Math.max(0, other.u) + gap * 0.6 - 0.4;
    }
    this.offset += (this.targetOffset - this.offset) * Math.min(1, 2.5 * dt);

    // --- Steering: pure pursuit on (line + offset) ---
    const look = 2.6 + 0.28 * u;
    const li = (i + Math.round(look / tr.ds)) % n;
    let off = line.offset[li] + this.offset;
    const lim = tr.halfWidth - 0.7;
    off = Math.max(-lim, Math.min(lim, off));
    const tx = tr.x[li] + tr.nx[li] * off, tz = tr.z[li] + tr.nz[li] * off;
    const dx = tx - k.x, dz = tz - k.z;
    const ch = Math.cos(k.h), sh = Math.sin(k.h);
    const fwd = dx * ch + dz * sh, right = -dx * sh + dz * ch;
    const alpha = Math.atan2(right, Math.max(0.1, fwd));
    const ld = Math.hypot(dx, dz);
    let delta = Math.atan2(2 * k.L * Math.sin(alpha), ld);
    // Yaw-rate damping (catches slides).
    const rDes = u * Math.tan(delta) / k.L;
    delta += -0.06 * (k.r - rDes);
    this.noise += ((this.rand() - 0.5) * this.tier.steerNoise - this.noise) * Math.min(1, 3 * dt);
    const lockScale = 1 / (1 + u / 26);
    const maxD = (k.spec.maxSteerDeg * Math.PI) / 180 * lockScale;
    const steer = Math.max(-1, Math.min(1, delta / maxD + this.noise));

    // --- Speed ---
    // Per braking zone, roll a brake-point error and an occasional overdrive mistake.
    const bz = prof.braking[i] ? i : -1;
    if (bz >= 0 && this.lastBrakeZone < 0) {
      this.brakeShift = (this.rand() - 0.5) * 2 * this.tier.brakeErr;
      this.cornerPush = this.rand() < this.tier.mistakeRate ? 1.07 + this.rand() * 0.05 : 1;
    }
    this.lastBrakeZone = bz;
    const probe = (i + Math.round((0.6 + u * 0.05 + this.brakeShift) / tr.ds) + n) % n;
    let vT = prof.v[probe] * this.cornerPush;
    vT = Math.min(vT, capSpeed);
    let throttle = 0, brake = 0;
    const err = vT - u;
    if (err > 0.15) throttle = 1;
    else if (err > -0.3) throttle = Math.max(0, 0.55 + err * 2);
    else brake = Math.min(1, -err * 0.9);
    if (k.slide > 0.6) throttle *= 0.5;

    // Recovery: stuck (e.g. nosed into the tyres after a spin) -> reverse out with opposite
    // lock; if that fails for several seconds the marshals put the kart back on track.
    if (this.recover > 0) {
      this.recover -= dt;
      k.drsActive = false;
      k.setInputs(0, 0, -Math.sign(steer || 1), 1);
      return;
    }
    if (u < 0.8 && w.phase !== 'grid') this.stuckT = (this.stuckT || 0) + dt; else this.stuckT = 0;
    if (this.stuckT > 1.4) {
      this.stuckN = (this.stuckN || 0) + 1;
      this.stuckT = 0;
      if (this.stuckN > 3) { w.resetKartToTrack(k); this.stuckN = 0; }
      else { this.recover = 1.2; return; }
    }
    if (u > 4) this.stuckN = 0;

    // DRS: within a zone and under one second behind someone.
    k.drsActive = w.drsEnabled && tr.inDRS(st.proj.s) && !!ahead && ahead.gap / Math.max(1, u) < 1.0;

    k.setInputs(throttle, brake, steer);
  }
}
