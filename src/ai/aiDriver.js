// AI driver: pure-pursuit steering on the racing line, speed tracking against a
// tier-scaled speed profile, and racecraft:
//  - personalities: aggressive (late brakers, divebombers), balanced, cautious (early
//    brakers, rarely attack);
//  - attacking: pull out of the slipstream on straights (with DRS where allowed) and
//    divebomb up the inside into braking zones;
//  - defending: cover the inside line before a corner when someone is close behind,
//    committing once per corner (no weaving);
//  - tier-dependent brake-point errors and occasional overdriven corners.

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
    // Personality: higher tiers skew aggressive; rookies skew cautious.
    const a = tier.aggression ?? 0.5, roll = this.rand();
    this.style = roll < a * 0.6 ? 'aggressive' : roll > 0.55 + a * 0.4 ? 'cautious' : 'balanced';
    this.brakeBias = this.style === 'aggressive' ? 1.5 + this.rand() * 1.5 : this.style === 'cautious' ? -(2 + this.rand() * 2.5) : 0;
    this.attack = null; // { mode: 'divebomb' | 'pullout', side, until }
    // Natural pace spread between drivers of the same tier (about ±1.5% corner speed).
    this.pace = tier.id === 'tour' ? 1 : 1 + (this.rand() - 0.5) * 0.03;
    this.defendCorner = -1;
  }

  // Distance (samples) to the next braking point and the direction of the corner after it.
  static cornerInfo(prof, track) {
    if (prof._next) return prof._next;
    const n = track.n, dist = new Int32Array(n), side = new Int8Array(n);
    let d = n, sg = 1;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = n - 1; i >= 0; i--) {
        const start = prof.braking[i] && !prof.braking[(i - 1 + n) % n];
        if (start) {
          d = 0;
          let k = 0; for (let o = 0; o < 80; o++) k += track.curv[(i + o) % n];
          sg = k >= 0 ? 1 : -1;
        } else d++;
        dist[i] = Math.min(d, n); side[i] = sg;
      }
    }
    return (prof._next = { dist, side });
  }

  update(dt) {
    const k = this.kart, w = this.world, tr = w.track, line = w.line;
    const st = k.state;
    const prof = w.profileFor(k.spec, this.tier);
    const u = Math.max(0, k.u);
    const i = st.proj.i;
    const n = tr.n;

    // --- Racecraft ---
    const ci = AIDriver.cornerInfo(prof, tr);
    const toBrake = ci.dist[i] * tr.ds, inside = ci.side[i]; // metres; +1 = corner turns right
    const hwI = tr.halfWidth - 1.3; // furthest the kart centre goes from the middle: rim stays on track
    const lineHere = line.offset[i];
    const aggr = this.tier.aggression ?? 0.5;
    this.targetOffset *= 0.985;
    let capSpeed = Infinity, lateBrake = this.brakeBias, slowInside = 1;
    const ahead = w.kartAhead(k, 25), behind = w.kartBehind(k, 10);
    const now = w.time;
    // Opening phase after the green light: everyone follows and keeps racing room; no
    // lunges or defensive moves until the pack has strung out (avoids first-corner pile-ups).
    const opening = now - (w.goTime ?? 0) < 12;
    if (opening) { this.attack = null; this.defendCorner = -1; }
    // Is someone alongside on our left / right? (blocks moves towards that side)
    let besideL = false, besideR = false;
    for (const o of w.karts) {
      if (o === k) continue;
      let dS = o.state.proj.s - st.proj.s;
      if (dS < -tr.length / 2) dS += tr.length; else if (dS > tr.length / 2) dS -= tr.length;
      if (Math.abs(dS) > 3) continue;
      const lat = o.state.proj.d - st.proj.d;
      if (Math.abs(lat) < 3) { if (lat < 0) besideL = true; else besideR = true; }
    }
    const sideBlocked = (side) => (side > 0 ? besideR : besideL);
    let yieldCap = Infinity;
    if (opening) {
      for (const o of w.karts) {
        if (o === k) continue;
        let dS = o.state.proj.s - st.proj.s;
        if (dS < -tr.length / 2) dS += tr.length; else if (dS > tr.length / 2) dS -= tr.length;
        // Slightly behind someone alongside: back off and slot in single file.
        if (dS > 0 && dS < 3.5 && Math.abs(o.state.proj.d - st.proj.d) < 2.6) yieldCap = Math.min(yieldCap, Math.max(0, o.u) - 0.8);
      }
    }
    if (this.attack && now > this.attack.until) this.attack = null;
    if (ahead) {
      const gap = ahead.gap, other = ahead.kart;
      const myLat = st.proj.d, otherLat = other.state.proj.d;
      const overlapLat = Math.abs(myLat - otherLat) < 1.6;
      const closing = u - Math.max(0, other.u);
      const brave = this.style === 'aggressive' ? 1 : this.style === 'cautious' ? 0.25 : 0.6;
      // Divebomb: close behind entering a braking zone -> lunge up the inside, brake late.
      // Only if the inside is free (the car ahead isn't already covering it) and we're quick enough.
      const insideFree = inside * otherLat < hwI - 2.2;
      if (!opening && !this.attack && gap < 9 && gap > 2 && toBrake < 30 && toBrake > 6 && insideFree && !sideBlocked(inside) && closing > -0.5 && this.rand() < aggr * brave * 0.06) {
        this.attack = { mode: 'divebomb', side: inside, until: now + 3, other };
      }
      // Straight-line pass: slipstreaming/closing on a straight -> pull out to the side with room.
      if (!opening && !this.attack && gap < 12 && toBrake > 45 && (closing > 0.2 || k.drsActive || gap < 5) && this.rand() < aggr * 0.05 + 0.01) {
        const roomR = tr.halfWidth - 0.8 - otherLat, roomL = otherLat + tr.halfWidth - 0.8;
        this.attack = { mode: 'pullout', side: roomR > roomL ? 1 : -1, until: now + 4 };
      }
      if (this.attack?.mode === 'divebomb') {
        // Abort if the defender has shut the door (now on the inside, right in front of us).
        if (this.attack.other === other && inside * otherLat > hwI - 1.6 && gap < 4) this.attack = null;
        else {
          this.targetOffset = inside * hwI - lineHere;
          lateBrake += 1.2 + aggr * 2.2; // the lunge: brake later than the line says
          slowInside = 0.93; // a tighter inside line is slower through the apex
        }
      } else if (this.attack?.mode === 'pullout') {
        this.targetOffset = otherLat + this.attack.side * 1.8 - lineHere;
        // Alongside into the next braking zone: out-brake them to complete the pass.
        if (toBrake < 25 && gap < 3) { lateBrake += 1 + aggr * 1.8; if (this.attack.side === inside) slowInside = 0.95; }
      } else if (overlapLat && gap < 4) {
        // Default traffic: side-step if nearly touching.
        const roomR = tr.halfWidth - 0.8 - otherLat, roomL = otherLat + tr.halfWidth - 0.8;
        this.targetOffset = otherLat + (roomR > roomL ? 1 : -1) * 1.7 - lineHere;
      }
      // Don't drive into the back of someone we are not passing.
      // Never drive into the back of the kart ahead (also while attacking: no punting).
      if (overlapLat && gap < (this.attack ? 2.6 : 3.4)) capSpeed = Math.max(0, other.u) + gap * 0.5 - 0.5;
    }
    // Defend: someone close behind before a corner -> cover the inside once (no weaving).
    const threat = behind && behind.gap < 5 && Math.max(0, behind.kart.u) > u - 0.3;
    if (!opening && threat && !this.attack && this.defendCorner < 0 && toBrake < 45 && toBrake > 10 && !sideBlocked(inside)) {
      const willing = this.style === 'cautious' ? 0.35 : this.style === 'aggressive' ? 0.6 : 0.8;
      if (this.rand() < willing * 0.05) this.defendCorner = (i + ci.dist[i]) % n; // braking point we defend into
    }
    if (this.attack && sideBlocked(this.attack.side) && this.attack.mode === 'divebomb') this.attack = null;
    if (this.defendCorner >= 0 && sideBlocked(inside)) this.defendCorner = -1;
    if (this.defendCorner >= 0) {
      const dTo = ((this.defendCorner - i + n) % n) * tr.ds;
      if (dTo > 60) this.defendCorner = -1; // corner passed
      else { this.targetOffset = inside * (hwI - 0.9) - lineHere; slowInside = Math.min(slowInside, 0.96); lateBrake -= 1; }
    }
    // Side-by-side awareness: leave a kart's width to anyone alongside (racing room),
    // so passes and defences don't end in a squeeze into the tyres.
    let room = 0; // per-frame nudge (not accumulated across frames)
    for (const o of w.karts) {
      if (o === k) continue;
      let ds = o.state.proj.s - st.proj.s;
      if (ds < -tr.length / 2) ds += tr.length; else if (ds > tr.length / 2) ds -= tr.length;
      if (Math.abs(ds) > 2.4) continue;
      const lat = st.proj.d - o.state.proj.d;
      if (Math.abs(lat) < 2.1) {
        const away = Math.sign(lat || (st.proj.d > 0 ? -1 : 1)) * (2.1 - Math.abs(lat));
        room += away * 0.8;
        if (Math.abs(st.proj.d) > hwI - 0.3 && Math.sign(st.proj.d) === Math.sign(away)) {
          // Squeezed against the edge: lift and tuck in behind instead of hitting the wall.
          capSpeed = Math.min(capSpeed, Math.max(0, o.u) - 0.6);
          this.attack = null;
        }
      }
    }
    this.targetOffset = Math.max(-hwI - lineHere, Math.min(hwI - lineHere, this.targetOffset));
    const want = Math.max(-hwI - lineHere, Math.min(hwI - lineHere, this.targetOffset + Math.max(-1.6, Math.min(1.6, room))));
    this.offset += (want - this.offset) * Math.min(1, 2.5 * dt);

    // --- Steering: pure pursuit on (line + offset) ---
    const look = 2.6 + 0.28 * u;
    const li = (i + Math.round(look / tr.ds)) % n;
    let off = line.offset[li] + this.offset;
    // Traffic offsets keep the bumper rim inside the white lines; the racing line itself
    // (which may put the inside wheels on the kerb) is always allowed.
    const lim = Math.max(tr.halfWidth - 1.0, Math.abs(line.offset[li]));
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
    let steer = Math.max(-1, Math.min(1, delta / maxD + this.noise));
    if (this.spinErr !== undefined && Math.abs(this.spinErr) > 1.0 && u > 2) steer = Math.max(-1, Math.min(1, this.spinErr * 1.2));

    // --- Speed ---
    // Per braking zone, roll a brake-point error and an occasional overdrive mistake.
    const bz = prof.braking[i] ? i : -1;
    if (bz >= 0 && this.lastBrakeZone < 0) {
      this.brakeShift = (this.rand() - 0.5) * 2 * this.tier.brakeErr;
      this.cornerPush = this.rand() < this.tier.mistakeRate ? 1.07 + this.rand() * 0.05 : 1;
    }
    this.lastBrakeZone = bz;
    const probe = (i + Math.round((0.6 + u * 0.05 + this.brakeShift + lateBrake) / tr.ds) + n) % n;
    let vT = prof.v[probe] * this.cornerPush * this.pace;
    // Off the racing line the kart can't carry the line's speed.
    if (Math.abs(tr.curv[probe]) > 0.03 || prof.braking[probe]) vT *= 1 - 0.04 * Math.max(0, Math.abs(this.offset) - 0.8);
    vT = Math.min(vT, yieldCap);
    // Off the racing line (passing/defending) the corner must be taken a little slower.
    if (Math.abs(this.offset) > 1.2 && prof.braking[probe]) vT *= slowInside;
    vT = Math.min(vT, capSpeed);
    let throttle = 0, brake = 0;
    const err = vT - u;
    if (err > 0.15) throttle = 1;
    else if (err > -0.3) throttle = Math.max(0, 0.55 + err * 2);
    else brake = Math.min(1, -err * 0.9);
    if (k.slide > 0.6) throttle *= 0.5;
    // Spin recovery: pointing well away from the track direction -> off the power, gentle
    // brake, steer back towards the direction of travel.
    {
      const th = Math.atan2(tr.tz[i], tr.tx[i]);
      let err = th - k.h; while (err > Math.PI) err -= 2 * Math.PI; while (err < -Math.PI) err += 2 * Math.PI;
      if (Math.abs(err) > 1.0 && u > 2) { throttle = 0; brake = 0.35; }
      this.spinErr = err;
    }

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
    this.mode = this.attack?.mode || (this.defendCorner >= 0 ? 'defend' : '');

    k.setInputs(throttle, brake, steer);
  }
}
