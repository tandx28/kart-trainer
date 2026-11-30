// Sim-lite kart dynamics: single-track (bicycle) model with a saturating tyre curve,
// longitudinal weight transfer, rear-axle drive and rear-only brakes (as on rental
// karts), a friction circle on the rear axle and solid-axle scrub. Units: SI, 2D in the
// XZ plane. Heading h: forward = (cos h, sin h); right = (-sin h, cos h).

const G = 9.81;

function tyreForce(alpha, fz, mu, B, C) {
  // Simplified Pacejka "magic formula" with a gentle fall-off past the peak.
  return -mu * fz * Math.sin(C * Math.atan(B * alpha));
}

// Rear tyres are wider and the solid rear axle resists yaw, so rear cornering stiffness is
// well above the front: B_r * b > B_f * a gives the stable understeer karts have.
const B_FRONT = 7.5, B_REAR = 13;
const C_FRONT = 1.45, C_REAR = 1.12; // rear keeps more grip past its peak (less snap)
// Narrow front tyres: less grip per unit load than the wide rears, so the front reaches
// its limit first and the kart understeers at the limit instead of spinning.
const MU_FRONT = 0.82, MU_REAR = 1.0;

export class Kart {
  constructor(spec, opts = {}) {
    this.spec = spec;
    this.id = opts.id ?? 0;
    this.isPlayer = !!opts.isPlayer;
    this.L = spec.wheelbase;
    // cgFront: CG distance from the front axle as a fraction of wheelbase (>0.5 = rear-biased).
    this.a = spec.wheelbase * spec.cgFront;
    this.b = spec.wheelbase - this.a;
    this.Iz = spec.mass * (spec.length * spec.length + spec.width * spec.width) / 14;
    // Hitbox: the tubular bumper rim (rounded rectangle) as six circles. Matches the
    // model in kartMesh.js (cage front fx+0.62, rear rx-0.42, half width track/2+0.24).
    const fx = spec.wheelbase * spec.cgFront, rx = -spec.wheelbase * (1 - spec.cgFront);
    // Open racing karts have no cage: nose cone, rear bumper and wheels set the outline.
    const open = spec.style === 'sprint';
    const front = fx + (open ? 0.6 : 0.64), rear = rx - (open ? 0.36 : 0.44), halfW = spec.track / 2 + (open ? 0.15 : 0.26);
    const r = (this.hitR = Math.min(0.42, halfW));
    const xs = [rear + r, (rear + front) / 2, front - r], zs = [-(halfW - r), halfW - r];
    this.hitPts = [[xs[0], zs[0]], [xs[0], zs[1]], [xs[1], zs[0]], [xs[1], zs[1]], [xs[2], zs[0]], [xs[2], zs[1]]];
    this.rim = { front, rear, halfW };
    this.reset(0, 0, 0);
    this.damage = { front: 0, rear: 0, left: 0, right: 0, total: 0 };
    this.drsActive = false;
  }

  reset(x, z, h) {
    this.x = x; this.z = z; this.h = h;
    this.u = 0; this.v = 0; this.r = 0;
    this.delta = 0; this.ax = 0; this.ay = 0; this.axF = 0;
    this.throttle = 0; this.brake = 0; this.steer = 0; this.reverse = 0; this.brakeP = 0;
    this.rpm = 1800; this.wheelSpin = 0; this.slide = 0; this.lockup = 0;
    this.wheelRot = 0; this.surface = 'asphalt'; this.kerb = 0;
    this.px = x; this.pz = z; this.ph = h; // previous state for render interpolation
  }

  get speed() { return Math.hypot(this.u, this.v); }

  // reverse: 0..1 reverse drive (used instead of brake once the kart has stopped).
  setInputs(throttle, brake, steer, reverse = 0) {
    this.reverse = Math.min(1, Math.max(0, reverse));
    this.throttle = Math.min(1, Math.max(0, throttle));
    this.brake = Math.min(1, Math.max(0, brake));
    this.steer = Math.min(1, Math.max(-1, steer));
  }

  step(dt, surf) {
    const s = this.spec, m = s.mass, a = this.a, b = this.b, L = this.L;
    this.px = this.x; this.pz = this.z; this.ph = this.h;

    const dmg = this.damage;
    const powerMul = 1 - 0.35 * Math.min(1, dmg.rear + dmg.total * 0.3);
    const gripMul = (surf?.grip ?? 1) * (1 - 0.12 * Math.min(1, dmg.front));
    const steerBias = 0.05 * (dmg.left - dmg.right); // bent steering pulls to one side
    const mu = s.mu * gripMul;

    // Steering: speed-sensitive lock, rate limited.
    const u = this.u;
    const lockScale = 1 / (1 + Math.abs(u) / 26);
    const target = (this.steer * s.maxSteerDeg * Math.PI / 180) * lockScale + steerBias;
    const rate = 5.5 * dt;
    this.delta += Math.max(-rate, Math.min(rate, target - this.delta));
    const delta = this.delta;

    // Normal loads with longitudinal transfer.
    // Karts have no suspension; chassis flex softens and delays load transfer, so use a
    // reduced effective CG height on a low-passed acceleration (avoids feedback spins).
    const h = s.cgHeight * 0.32;
    this.axF += (this.ax - this.axF) * Math.min(1, dt * 6);
    const fzF = Math.max(0.15 * m * G, m * G * b / L - m * this.axF * h / L);
    const fzR = Math.max(0.15 * m * G, m * G * a / L + m * this.axF * h / L);

    // Drive force: power-limited with a governor near top speed (DRS raises it).
    const drsMul = this.drsActive ? 1.08 : 1;
    // Pit-lane speed limiter: 25 km/h.
    const vTop = this.pitLimiter ? 25 / 3.6 : s.topSpeed * drsMul * (1 - 0.12 * Math.min(1, dmg.rear));
    const power = s.hp * 745.7 * 0.95 * powerMul * drsMul;
    const absU = Math.abs(u);
    let drive = 0;
    if (this.throttle > 0.02 && !(this.reverse > 0)) {
      const fPow = power / Math.max(absU, 3.2);
      const governor = Math.max(0, Math.min(1, (vTop - u) / (vTop * 0.06)));
      drive = this.throttle * Math.min(fPow, mu * fzR * 1.05) * governor;
    }
    if (this.reverse > 0 && this.throttle < 0.05) {
      // Reverse: low-power drive backwards with a ~10 km/h governor.
      const vRev = 2.8, gov = Math.max(0, Math.min(1, (vRev + u) / 0.6));
      drive = -this.reverse * Math.min(power / 3.2, mu * fzR * 0.6) * 0.65 * gov;
    }
    let brakeF = 0;
    // Brake pedal is progressive: light presses give gentle deceleration.
    const pedal = this.brake * this.brake * (3 - 2 * this.brake);
    // Hydraulic pressure builds over ~0.15 s rather than instantly.
    this.brakeP += ((this.reverse > 0 ? 0 : pedal) - this.brakeP) * Math.min(1, dt / (pedal > this.brakeP ? 0.15 : 0.08));
    if (this.brakeP > 0.001 && absU > 0.05) brakeF = -Math.sign(u) * this.brakeP * s.brakeG * m * G;
    // Slip angles; minimum speed in the denominator keeps low-speed maths stable.
    const uDen = Math.max(absU, 2.5);
    const af = Math.atan2(this.v + a * this.r, uDen) - delta * Math.sign(u || 1);
    const ar = Math.atan2(this.v - b * this.r, uDen);
    let fyF = tyreForce(af, fzF, mu * MU_FRONT, B_FRONT, C_FRONT);
    let fyR = tyreForce(ar, fzR, mu * MU_REAR, B_REAR, C_REAR);

    // Rear friction circle with cornering priority: the rear tyres first carry the side
    // force the corner needs, and braking/drive get what grip is left (like a driver who
    // trails off the brake as they turn in). Asking for more than that locks or spins the
    // rears a little instead of snapping the kart round.
    const fxMax = mu * fzR;
    const longCap = Math.sqrt(Math.max(0, fxMax * fxMax - (0.8 * fyR) ** 2));
    let fxR = drive + brakeF;
    this.wheelSpin = 0; this.lockup = 0;
    if (Math.abs(fxR) > longCap) {
      const excess = (Math.abs(fxR) - longCap) / fxMax;
      if (drive > 0) this.wheelSpin = Math.min(1, excess);
      else this.lockup = Math.min(1, excess);
      fxR = Math.sign(fxR) * longCap;
    }
    const rearLatCap = Math.max(0.45 * fxMax, Math.sqrt(Math.max(0, fxMax * fxMax - fxR * fxR))) * (1 - 0.25 * this.lockup);
    if (Math.abs(fyR) > rearLatCap) fyR = Math.sign(fyR) * rearLatCap;

    // Resistances: rolling, aero, solid-axle scrub, surface drag.
    const sgnU = Math.sign(u);
    // Rolling + surface drag builds with speed (grass mainly slows a moving kart; it must
    // not pin a kart that is pulling away slowly, e.g. reversing off the grass).
    const roll = -sgnU * (s.crr + (surf?.drag ?? 0) * Math.min(1, absU / 4)) * m * G;
    const aero = -0.5 * 1.2 * s.cdA * (this.draft ?? 1) * u * absU; // draft < 1 in a slipstream
    const scrub = -sgnU * 0.07 * Math.abs(fyR);
    // Pit limiter also slows a kart that enters too fast (about 0.35 g of engine braking).
    const limiterDrag = this.pitLimiter && u > vTop + 0.3 ? -m * 3.5 : 0;

    const cosD = Math.cos(delta), sinD = Math.sin(delta);
    const fx = fxR - fyF * sinD + roll + aero + scrub + limiterDrag;
    const fy = fyF * cosD + fyR;
    const mz = a * fyF * cosD - b * fyR;

    const du = fx / m + this.v * this.r;
    const dv = fy / m - this.u * this.r;
    // Solid rear axle: both rear wheels turn at the same speed, which resists yaw beyond
    // what the steering asks for. Modelled as damping towards the kinematic yaw rate; it
    // keeps slides catchable instead of snapping into spins.
    const rKin = (u * Math.tan(delta)) / L;
    const over = this.r - rKin;
    const overRotating = Math.abs(this.r) > Math.abs(rKin) && over * Math.sign(this.r || 1) > 0;
    const axleDamp = overRotating ? -over * this.Iz * 3.0 * Math.min(1, absU / 6) : 0;
    const dr = (mz + axleDamp) / this.Iz;
    this.ax = fx / m; this.ay = fy / m;

    this.u += du * dt;
    this.v += dv * dt;
    this.r += dr * dt;

    // Prevent rolling/brake creep from flipping direction.
    if (this.throttle < 0.05 && !(this.reverse > 0) && Math.sign(this.u) !== sgnU && sgnU !== 0) this.u = 0;
    if (this.u < -3.2) this.u = -3.2;

    // Low speed: blend towards kinematic steering so the kart can manoeuvre when slow.
    if (absU < 3) {
      const w = 1 - absU / 3;
      const rKin = this.u * Math.tan(delta) / L;
      this.r += (rKin - this.r) * Math.min(1, w * 12 * dt);
      this.v *= 1 - Math.min(1, w * 10 * dt);
    }

    this.h += this.r * dt;
    if (this.h > Math.PI) this.h -= 2 * Math.PI; else if (this.h < -Math.PI) this.h += 2 * Math.PI;
    const ch = Math.cos(this.h), sh = Math.sin(this.h);
    this.x += (this.u * ch - this.v * sh) * dt;
    this.z += (this.u * sh + this.v * ch) * dt;

    // Telemetry for audio, rumble, visuals.
    const slipR = Math.abs(ar), slipF = Math.abs(af);
    this.slide = Math.min(1, Math.max(0, (Math.max(slipR, slipF * 0.75) - 0.13) * 5) + this.lockup * 0.6 + this.wheelSpin * 0.5);
    const gearRatio = (s.maxRpm ?? 8600) / Math.max(1, s.topSpeed * drsMul);
    const wheelRpm = Math.abs(this.u) * gearRatio;
    const electric = !!s.engine?.electric;
    const clutchRpm = electric ? 0 : 2400 + this.throttle * 2600;
    this.rpm += ((Math.max(wheelRpm, this.throttle > 0 ? clutchRpm : electric ? 0 : 1800)) - this.rpm) * Math.min(1, 14 * dt);
    this.wheelRot += (this.u / 0.13) * dt;
  }

  // Apply an impulse (world frame) at world-space point (cx, cz).
  applyImpulse(jx, jz, cx, cz) {
    const m = this.spec.mass;
    const ch = Math.cos(this.h), sh = Math.sin(this.h);
    // World -> body
    const ju = jx * ch + jz * sh, jv = -jx * sh + jz * ch;
    this.u += ju / m; this.v += jv / m;
    const rx = cx - this.x, rz = cz - this.z;
    // Yaw (positive = clockwise viewed from above in this frame): torque = r × J (z-down 2D)
    this.r += (rx * jz - rz * jx) / this.Iz;
  }

  worldVelocity(out = {}) {
    const ch = Math.cos(this.h), sh = Math.sin(this.h);
    out.x = this.u * ch - this.v * sh;
    out.z = this.u * sh + this.v * ch;
    return out;
  }

  setWorldVelocity(vx, vz) {
    const ch = Math.cos(this.h), sh = Math.sin(this.h);
    this.u = vx * ch + vz * sh;
    this.v = -vx * sh + vz * ch;
  }
}
