// Port of the web game's simulation. Each function names the JavaScript it mirrors; keep the
// operations and their order identical so tools/parity.mjs keeps passing.
#include "KartCore.h"

#include <algorithm>
#include <fstream>
#include <limits>
#include <sstream>
#include <stdexcept>

namespace kt {

static constexpr double K_PI = 3.141592653589793;  // not "PI": Unreal defines a PI macro
static constexpr double G = 9.81;
static constexpr double STACK_R = 0.29;  // trackModel.js
static inline double sq(double v) { return v * v; }

double jsHypot(double a, double b) {
  a = std::fabs(a); b = std::fabs(b);
  if (std::isinf(a) || std::isinf(b)) return INFINITY;
  if (std::isnan(a) || std::isnan(b)) return NAN;
  double mx = std::max(a, b);
  if (mx == 0) return 0;
  double sum = 0, comp = 0;
  for (double v : {a, b}) {
    double nrm = v / mx, summand = nrm * nrm - comp, prelim = sum + summand;
    comp = (prelim - sum) - summand;
    sum = prelim;
  }
  return std::sqrt(sum) * mx;
}

double jsRound(double x) {
  double f = std::floor(x);
  return x - f >= 0.5 ? f + 1 : f;
}

// ---------------- data ----------------
KartSpec KartSpec::fromJson(const Json& j) {
  KartSpec s;
  s.id = j["id"].str; s.name = j["name"].str; s.style = j["style"].str; s.line = j["line"].str;
  s.hp = j["hp"].d(); s.mass = j["mass"].d(); s.wheelbase = j["wheelbase"].d(); s.track = j["track"].d();
  s.cgFront = j["cgFront"].d(); s.cgHeight = j["cgHeight"].d(); s.topSpeed = j["topSpeed"].d(); s.mu = j["mu"].d();
  s.brakeG = j["brakeG"].d(); s.cdA = j["cdA"].d(); s.crr = j["crr"].d(); s.maxSteerDeg = j["maxSteerDeg"].d();
  s.length = j["length"].d(); s.width = j["width"].d(); s.maxRpm = j["maxRpm"].d(8600); s.seats = j["seats"].i(1);
  s.electric = j["engine"]["electric"].d() != 0 || j["engine"]["electric"].flag();
  return s;
}

AITier AITier::fromJson(const Json& j) {
  AITier t;
  t.id = j["id"].str; t.grip = j["grip"].d(); t.top = j["top"].d(1); t.brakeErr = j["brakeErr"].d();
  t.steerNoise = j["steerNoise"].d(); t.mistakeRate = j["mistakeRate"].d(); t.aggression = j["aggression"].d(0.5);
  return t;
}

static std::string readFile(const std::string& p) {
  std::ifstream f(p, std::ios::binary);
  if (!f) throw std::runtime_error("cannot open " + p);
  std::stringstream ss; ss << f.rdbuf();
  return ss.str();
}

Track Track::fromJson(const Json& j) {
  Track t;
  t.id = j["id"].str; t.name = j["name"].str; t.fullName = j["fullName"].str;
  t.n = j["n"].i(); t.ds = j["ds"].d(); t.length = j["length"].d(); t.halfWidth = j["halfWidth"].d();
  t.x = j["x"].doubles(); t.z = j["z"].doubles(); t.tx = j["tx"].doubles(); t.tz = j["tz"].doubles();
  t.nx = j["nx"].doubles(); t.nz = j["nz"].doubles(); t.s = j["s"].doubles(); t.curv = j["curv"].doubles();
  t.clearL = j["clearL"].doubles(); t.clearR = j["clearR"].doubles();
  for (const auto& d : j["drs"].arr) t.drs.push_back({d["from"].d(), d["to"].d()});
  if (!j["pit"].isNull()) {
    const Json& p = j["pit"];
    Pit q;
    q.out = p["out"].i(); q.clr0 = p["clr0"].d(); q.wallOff = p["wallOff"].d(); q.laneOff = p["laneOff"].d(); q.laneHalf = p["laneHalf"].d();
    q.sEntry0 = p["sEntry0"].d(); q.sEntry1 = p["sEntry1"].d(); q.sLane1 = p["sLane1"].d(); q.sExit1 = p["sExit1"].d();
    q.apronS0 = p["apron"]["s0"].d(); q.apronS1 = p["apron"]["s1"].d(); q.apronD0 = p["apron"]["d0"].d(); q.apronD1 = p["apron"]["d1"].d();
    t.pit = q;
  }
  // Stacks and their 2 m collision grid, in the same order as trackModel.js builds them.
  int k = 0;
  for (const auto& s : j["stacks"].arr) {
    t.stacks.push_back({s["x"].d(), s["z"].d()});
    t.stackGrid[{(int)std::floor(t.stacks.back().x / 2), (int)std::floor(t.stacks.back().z / 2)}].push_back(k++);
  }
  for (const auto& o : j["obstacles"].arr) t.obstacles.push_back({o["x"].d(), o["z"].d(), o["r"].d()});
  for (const auto& [fam, l] : j["lines"].obj) {
    Line ln; ln.offset = l["offset"].doubles(); ln.x = l["x"].doubles(); ln.z = l["z"].doubles();
    ln.curv = l["curv"].doubles(); ln.segLen = l["segLen"].doubles(); ln.n = (int)ln.offset.size();
    t.lines[fam] = std::move(ln);
  }
  for (const auto& k2 : j["karts"].arr) t.karts.push_back(k2.str);
  for (const auto& [id, v] : j["targets"].obj) t.targets[id] = v.d();
  return t;
}

SharedData SharedData::load(const std::string& dir, const std::vector<std::string>& trackIds) {
  SharedData d;
  Json k = Json::parse(readFile(dir + "/karts.json"));
  for (const auto& s : k["karts"].arr) d.specs[s["id"].str] = KartSpec::fromJson(s);
  for (const auto& t : k["tiers"].arr) d.tiers[t["id"].str] = AITier::fromJson(t);
  for (const auto& [id, s] : k["surfaces"].obj) d.surfaces[id] = {s["grip"].d(), s["drag"].d()};
  for (const auto& id : trackIds) d.tracks.emplace(id, Track::fromJson(Json::parse(readFile(dir + "/track-" + id + ".json"))));
  return d;
}

// ---------------- track queries (trackModel.js) ----------------
double Track::wrapS(double v) const { v = std::fmod(v, length); return v < 0 ? v + length : v; }

int Track::nearestIndex(double px, double pz) const {
  int best = 0; double bd = INFINITY;
  for (int i = 0; i < n; i++) { double d = sq(x[i] - px) + sq(z[i] - pz); if (d < bd) { bd = d; best = i; } }
  return best;
}

void Track::project(double px, double pz, int hint, Proj& out) const {
  int best = 0;
  if (hint < 0) best = nearestIndex(px, pz);
  else {
    double bd = INFINITY;
    for (int o = -30; o <= 30; o++) {
      int i = (hint + o + n) % n;
      double d = sq(x[i] - px) + sq(z[i] - pz);
      if (d < bd) { bd = d; best = i; }
    }
    if (bd > 15 * 15) best = nearestIndex(px, pz);
  }
  double dx = px - x[best], dz = pz - z[best];
  double along = dx * tx[best] + dz * tz[best];
  out.i = best;
  out.s = wrapS(s[best] + along);
  out.d = dx * nx[best] + dz * nz[best];
}

Track::Point Track::pointAt(double sv, double d) const {
  double f = wrapS(sv) / ds;
  int i = (int)std::floor(f) % n, j = (i + 1) % n;
  double w = f - std::floor(f);
  double px = x[i] + (x[j] - x[i]) * w, pz = z[i] + (z[j] - z[i]) * w;
  double qx = nx[i] + (nx[j] - nx[i]) * w, qz = nz[i] + (nz[j] - nz[i]) * w;
  return {px + qx * d, pz + qz * d, std::atan2(tz[i], tx[i])};
}

bool Track::inDRS(double sv) const {
  for (const auto& zz : drs) if (zz.from <= zz.to ? sv >= zz.from && sv <= zz.to : sv >= zz.from || sv <= zz.to) return true;
  return false;
}

double Track::relS(double sv) const { double r = wrapS(sv); if (r > length / 2) r -= length; return r; }

std::optional<double> Track::pitCentre(double rs) const {
  if (!pit || rs < pit->sEntry0 || rs > pit->sExit1) return std::nullopt;
  auto sm = [](double t) { return t * t * (3 - 2 * t); };
  double edge = halfWidth - 1.2;
  if (rs < pit->sEntry1) return edge + (pit->laneOff - edge) * sm((rs - pit->sEntry0) / (pit->sEntry1 - pit->sEntry0));
  if (rs > pit->sLane1) return pit->laneOff + (edge - pit->laneOff) * sm((rs - pit->sLane1) / (pit->sExit1 - pit->sLane1));
  return pit->laneOff;
}

bool Track::inPit(double sv, double d) const {
  if (!pit || jsSign(d) != pit->out) return false;
  double rs = relS(sv), ad = std::fabs(d);
  auto c = pitCentre(rs);
  if (c && std::fabs(ad - *c) < pit->laneHalf + 0.3 && ad > halfWidth - 0.2) return true;
  return rs > pit->apronS0 && rs < pit->apronS1 && ad > pit->apronD0 && ad < pit->apronD1;
}

std::pair<bool, bool> Track::kerbSides(int i) const {
  double k = curv[i], a = std::fabs(k);
  if (a < 0.025) return {false, false};
  bool insideLeft = !(k > 0), outside = a > 0.045;
  return {insideLeft || outside, !insideLeft || outside};
}

// ---------------- speed profile (racingLine.js speedProfile) ----------------
Profile speedProfile(const Line& line, const KartSpec& spec, double gripScale, double topScale) {
  const int n = line.n;
  const double mu = spec.mu * gripScale * 0.8;
  const double vTop = spec.topSpeed * topScale;
  const double m = spec.mass;
  const double power = spec.hp * 745.7 * 0.95;
  Profile P;
  std::vector<double>& v = P.v; v.assign(n, 0);
  for (int i = 0; i < n; i++) {
    double k = std::fabs(line.curv[i]);
    v[i] = std::min(vTop, k > 1e-5 ? std::sqrt((mu * G) / k) : vTop);
  }
  auto accel = [&](double vi, int i) {
    double latUse = std::min(1.0, (vi * vi * std::fabs(line.curv[i])) / (mu * G));
    double tract = mu * G * 0.6 * std::sqrt(std::max(0.0, 1 - latUse * latUse));
    double fPow = power / std::max(vi, 3.2) / m;
    double res = spec.crr * G + (0.5 * 1.2 * spec.cdA * vi * vi) / m;
    return std::min(tract, fPow) - res;
  };
  auto decel = [&](double vi, int i) {
    double latUse = std::min(1.0, (vi * vi * std::fabs(line.curv[i])) / (mu * G));
    double L = spec.wheelbase, aF = spec.cgFront * L;
    double rearLimit = (spec.mu * gripScale * G * aF / L) / (1 + spec.mu * gripScale * spec.cgHeight * 0.5 / L);
    double dMax = std::min(spec.brakeG * G * gripScale, rearLimit) * 0.95;
    return dMax * std::sqrt(std::max(0.0, 1 - latUse * latUse)) + spec.crr * G;
  };
  for (int pass = 0; pass < 2; pass++) {
    for (int k = 0; k < n; k++) {
      int i = k, j = (k + 1) % n;
      double vMax = std::sqrt(v[i] * v[i] + 2 * std::max(0.0, accel(v[i], i)) * line.segLen[i]);
      if (v[j] > vMax) v[j] = vMax;
    }
    for (int k = n - 1; k >= 0; k--) {
      int i = k, j = (k + 1) % n;
      double vMax = std::sqrt(v[j] * v[j] + 2 * decel(v[j], j) * line.segLen[i]);
      if (v[i] > vMax) v[i] = vMax;
    }
  }
  double t = 0;
  for (int i = 0; i < n; i++) t += line.segLen[i] / std::max(0.5, (v[i] + v[(i + 1) % n]) / 2);
  P.braking.assign(n, 0);
  for (int i = 0; i < n; i++) {
    int j = (i + 1) % n;
    double dv = (v[j] * v[j] - v[i] * v[i]) / (2 * std::max(1e-6, line.segLen[i]));
    P.braking[i] = dv < -3 ? 1 : 0;
  }
  P.lapTime = t; P.vTop = vTop; P.decel = decel(vTop * 0.6, 0);
  return P;
}

// ---------------- kart (kart.js) ----------------
static const double B_FRONT = 7.5, B_REAR = 13, C_FRONT = 1.45, C_REAR = 1.12, MU_FRONT = 0.82, MU_REAR = 1.0;
static inline double tyreForce(double alpha, double fz, double mu, double B, double C) { return -mu * fz * std::sin(C * std::atan(B * alpha)); }

Kart::Kart(const KartSpec& sp, int id_) : spec(&sp), id(id_) {
  L = sp.wheelbase; a = sp.wheelbase * sp.cgFront; b = sp.wheelbase - a;
  Iz = sp.mass * (sp.length * sp.length + sp.width * sp.width) / 14;
  double fx = sp.wheelbase * sp.cgFront, rx = -sp.wheelbase * (1 - sp.cgFront);
  bool open = sp.style == "sprint";
  double front = fx + (open ? 0.6 : 0.64), rear = rx - (open ? 0.36 : 0.44), halfW = sp.track / 2 + (open ? 0.15 : 0.26);
  hitR = std::min(0.42, halfW);
  double r0 = hitR, xs[3] = {rear + r0, (rear + front) / 2, front - r0}, zs[2] = {-(halfW - r0), halfW - r0};
  hitPts = {{{xs[0], zs[0]}, {xs[0], zs[1]}, {xs[1], zs[0]}, {xs[1], zs[1]}, {xs[2], zs[0]}, {xs[2], zs[1]}}};
  rim = {front, rear, halfW};
  reset(0, 0, 0);
}

void Kart::reset(double x_, double z_, double h_) {
  x = x_; z = z_; h = h_;
  u = 0; v = 0; r = 0;
  delta = 0; ax = 0; ay = 0; axF = 0;
  throttle = 0; brake = 0; steer = 0; reverse = 0; brakeP = 0;
  rpm = 1800; wheelSpin = 0; slide = 0; lockup = 0;
  wheelRot = 0; kerb = 0;
  px = x; pz = z; ph = h;
}

void Kart::setInputs(double t, double b_, double s, double rv) {
  reverse = std::min(1.0, std::max(0.0, rv));
  throttle = std::min(1.0, std::max(0.0, t));
  brake = std::min(1.0, std::max(0.0, b_));
  steer = std::min(1.0, std::max(-1.0, s));
}

void Kart::step(double dt, const Surface& surf) {
  const KartSpec& s = *spec;
  const double m = s.mass;
  px = x; pz = z; ph = h;
  Damage& dmg = damage;
  double powerMul = 1 - 0.35 * std::min(1.0, dmg.rear + dmg.total * 0.3);
  double gripMul = surf.grip * (1 - 0.12 * std::min(1.0, dmg.front));
  double steerBias = 0.05 * (dmg.left - dmg.right);
  double mu = s.mu * gripMul;

  double u0 = u;
  double lockScale = 1 / (1 + std::fabs(u0) / 26);
  double target = (steer * s.maxSteerDeg * K_PI / 180) * lockScale + steerBias;
  double rate = 5.5 * dt;
  delta += std::max(-rate, std::min(rate, target - delta));
  double dl = delta;

  double hh = s.cgHeight * 0.32;
  axF += (ax - axF) * std::min(1.0, dt * 6);
  double fzF = std::max(0.15 * m * G, m * G * b / L - m * axF * hh / L);
  double fzR = std::max(0.15 * m * G, m * G * a / L + m * axF * hh / L);

  double drsMul = drsActive ? 1.08 : 1;
  double vTop = pitLimiter ? 25 / 3.6 : s.topSpeed * drsMul * (1 - 0.12 * std::min(1.0, dmg.rear));
  double power = s.hp * 745.7 * 0.95 * powerMul * drsMul;
  double absU = std::fabs(u0);
  double drive = 0;
  if (throttle > 0.02 && !(reverse > 0)) {
    double fPow = power / std::max(absU, 3.2);
    double governor = std::max(0.0, std::min(1.0, (vTop - u0) / (vTop * 0.06)));
    drive = throttle * std::min(fPow, mu * fzR * 1.05) * governor;
  }
  if (reverse > 0 && throttle < 0.05) {
    double vRev = 2.8, gov = std::max(0.0, std::min(1.0, (vRev + u0) / 0.6));
    drive = -reverse * std::min(power / 3.2, mu * fzR * 0.6) * 0.65 * gov;
  }
  double brakeF = 0;
  double pedal = brake * brake * (3 - 2 * brake);
  brakeP += ((reverse > 0 ? 0 : pedal) - brakeP) * std::min(1.0, dt / (pedal > brakeP ? 0.15 : 0.08));
  if (brakeP > 0.001 && absU > 0.05) brakeF = -jsSign(u0) * brakeP * s.brakeG * m * G;
  double uDen = std::max(absU, 2.5);
  double af = std::atan2(v + a * r, uDen) - dl * jsSign(u0 != 0 ? u0 : 1);
  double ar = std::atan2(v - b * r, uDen);
  double fyF = tyreForce(af, fzF, mu * MU_FRONT, B_FRONT, C_FRONT);
  double fyR = tyreForce(ar, fzR, mu * MU_REAR, B_REAR, C_REAR);

  double fxMax = mu * fzR;
  double longCap = std::sqrt(std::max(0.0, fxMax * fxMax - sq(0.8 * fyR)));
  double fxR = drive + brakeF;
  wheelSpin = 0; lockup = 0;
  if (std::fabs(fxR) > longCap) {
    double excess = (std::fabs(fxR) - longCap) / fxMax;
    if (drive > 0) wheelSpin = std::min(1.0, excess);
    else lockup = std::min(1.0, excess);
    fxR = jsSign(fxR) * longCap;
  }
  double rearLatCap = std::max(0.45 * fxMax, std::sqrt(std::max(0.0, fxMax * fxMax - fxR * fxR))) * (1 - 0.25 * lockup);
  if (std::fabs(fyR) > rearLatCap) fyR = jsSign(fyR) * rearLatCap;

  double sgnU = jsSign(u0);
  double roll = -sgnU * (s.crr + surf.drag * std::min(1.0, absU / 4)) * m * G;
  double aero = -0.5 * 1.2 * s.cdA * draft * u0 * absU;
  double scrub = -sgnU * 0.07 * std::fabs(fyR);
  double limiterDrag = pitLimiter && u0 > vTop + 0.3 ? -m * 3.5 : 0;

  double cosD = std::cos(dl), sinD = std::sin(dl);
  double fx = fxR - fyF * sinD + roll + aero + scrub + limiterDrag;
  double fy = fyF * cosD + fyR;
  double mz = a * fyF * cosD - b * fyR;

  double du = fx / m + v * r;
  double dv = fy / m - u * r;
  double rKin = (u0 * std::tan(dl)) / L;
  double over = r - rKin;
  bool overRotating = std::fabs(r) > std::fabs(rKin) && over * jsSign(r != 0 ? r : 1) > 0;
  double axleDamp = overRotating ? -over * Iz * 3.0 * std::min(1.0, absU / 6) : 0;
  double dr = (mz + axleDamp) / Iz;
  ax = fx / m; ay = fy / m;

  u += du * dt;
  v += dv * dt;
  r += dr * dt;

  if (throttle < 0.05 && !(reverse > 0) && jsSign(u) != sgnU && sgnU != 0) u = 0;
  if (u < -3.2) u = -3.2;

  if (absU < 3) {
    double w = 1 - absU / 3;
    double rK = u * std::tan(dl) / L;
    r += (rK - r) * std::min(1.0, w * 12 * dt);
    v *= 1 - std::min(1.0, w * 10 * dt);
  }

  h += r * dt;
  if (h > K_PI) h -= 2 * K_PI; else if (h < -K_PI) h += 2 * K_PI;
  double ch = std::cos(h), sh = std::sin(h);
  x += (u * ch - v * sh) * dt;
  z += (u * sh + v * ch) * dt;

  double slipR = std::fabs(ar), slipF = std::fabs(af);
  slide = std::min(1.0, std::max(0.0, (std::max(slipR, slipF * 0.75) - 0.13) * 5) + lockup * 0.6 + wheelSpin * 0.5);
  double gearRatio = s.maxRpm / std::max(1.0, s.topSpeed * drsMul);
  double wheelRpm = std::fabs(u) * gearRatio;
  double clutchRpm = s.electric ? 0 : 2400 + throttle * 2600;
  rpm += ((std::max(wheelRpm, throttle > 0 ? clutchRpm : s.electric ? 0 : 1800)) - rpm) * std::min(1.0, 14 * dt);
  wheelRot += (u / 0.13) * dt;
}

void Kart::applyImpulse(double jx, double jz, double cx, double cz) {
  double m = spec->mass, ch = std::cos(h), sh = std::sin(h);
  double ju = jx * ch + jz * sh, jv = -jx * sh + jz * ch;
  u += ju / m; v += jv / m;
  double rx = cx - x, rz = cz - z;
  r += (rx * jz - rz * jx) / Iz;
}

void Kart::worldVelocity(double& vx, double& vz) const {
  double ch = std::cos(h), sh = std::sin(h);
  vx = u * ch - v * sh; vz = u * sh + v * ch;
}

void Kart::setWorldVelocity(double vx, double vz) {
  double ch = std::cos(h), sh = std::sin(h);
  u = vx * ch + vz * sh; v = -vx * sh + vz * ch;
}

double& Damage::zone(const std::string& zn) {
  if (zn == "front") return front; if (zn == "rear") return rear; if (zn == "left") return left; return right;
}

// ---------------- world (world.js) ----------------
World::World(const Track& t, const std::map<std::string, KartSpec>& specs, const std::map<std::string, Surface>& surf, WorldOpts o)
    : track(t), drsEnabled(o.drs), damageEnabled(o.damage), lapsTarget(o.laps), surfaces(surf) {
  const KartSpec& ref = o.spec ? *o.spec : specs.at(t.karts.at(0));
  line = &t.lines.at(ref.line);
}

Profile& World::profileFor(const KartSpec& spec, const AITier* tier) {
  std::string key = spec.id + ":" + (tier ? tier->id : "ideal");
  auto it = profiles.find(key);
  if (it == profiles.end()) it = profiles.emplace(key, speedProfile(*line, spec, tier ? tier->grip : 1, tier ? tier->top : 1)).first;
  return it->second;
}

Kart* World::addKart(const KartSpec& spec, const AITier* ai, std::optional<uint32_t> seed) {
  auto k = std::make_unique<Kart>(spec, (int)karts.size());
  Kart* p = k.get();
  karts.push_back(std::move(k));
  if (ai) ais.push_back(std::make_unique<AIDriver>(p, this, ai, seed ? *seed : (uint32_t)(p->id * 7919 + 13)));
  return p;
}

Track::Point World::gridSlot(int slot) const {
  int row = slot / 2; double side = slot % 2 == 0 ? -1 : 1;
  double s = -6 - row * 4.2 - (side > 0 ? 2.1 : 0);
  return track.pointAt(s, side * 1.6);
}

void World::placeOnGrid(Kart* k, int slot) { auto p = gridSlot(slot); k->reset(p.x, p.z, p.heading); initProgress(k); }
void World::placeAt(Kart* k, double s, double d) { auto p = track.pointAt(s, d); k->reset(p.x, p.z, p.heading); initProgress(k); }

void World::initProgress(Kart* k) {
  KartState& st = k->state;
  track.project(k->x, k->z, -1, st.proj);
  st.lap = 0; st.checkpoint = st.proj.s > track.length / 2 ? 2 : 0;
  st.lapStart = time; st.sectorStart = time; st.valid = true;
  st.finished = false; st.finishTime = 0; st.lapTimes.clear();
  st.prevS = st.proj.s;
  st.started = st.proj.s < track.length / 2;
  st.progress = progressOf(k);
}

double World::progressOf(const Kart* k) const {
  const KartState& st = k->state; double L = track.length, s = st.proj.s;
  double rel = st.started ? s : s - L;
  return st.lap * L + rel;
}

std::string World::surfaceAt(const Kart* k) const {
  const KartState& st = k->state;
  double d = st.proj.d, ad = std::fabs(d), hw = track.halfWidth;
  if (ad <= hw) return "asphalt";
  if (track.inPit(st.proj.s, d)) return "pit";
  auto sides = track.kerbSides(st.proj.i);
  if (ad <= hw + 1.0 && (d > 0 ? sides.second : sides.first)) return "kerb";
  return "grass";
}

std::optional<World::Near> World::kartAhead(const Kart* k, double range) const {
  std::optional<Near> best; double L = track.length;
  for (const auto& o : karts) {
    if (o.get() == k) continue;
    double gap = o->state.proj.s - k->state.proj.s;
    if (gap < -L / 2) gap += L; else if (gap > L / 2) gap -= L;
    if (gap > 0.5 && gap < range && (!best || gap < best->gap)) best = Near{o.get(), gap};
  }
  return best;
}

std::optional<World::Near> World::kartBehind(const Kart* k, double range) const {
  std::optional<Near> best; double L = track.length;
  for (const auto& o : karts) {
    if (o.get() == k) continue;
    double gap = k->state.proj.s - o->state.proj.s;
    if (gap < -L / 2) gap += L; else if (gap > L / 2) gap -= L;
    if (gap > 0.5 && gap < range && (!best || gap < best->gap)) best = Near{o.get(), gap};
  }
  return best;
}

void World::drafting() {
  for (auto& kp : karts) {
    Kart* k = kp.get();
    k->draft = 1;
    if (k->remote || k->u < 8) continue;
    auto a = kartAhead(k, 9);
    if (!a) continue;
    if (std::fabs(a->kart->state.proj.d - k->state.proj.d) < 1.1) k->draft = 1 - 0.38 * (1 - a->gap / 9);
  }
}

void World::step(double dt) {
  time += dt;
  if (((++draftN) & 7) == 0) drafting();
  for (auto& ai : ais) if (!ai->kart->state.finished || ai->kart->state.coolDown) ai->update(dt);
  for (auto& kp : karts) {
    Kart* k = kp.get();
    KartState& st = k->state;
    if (k->remote) continue;
    if (phase == "grid") k->setInputs(0, 1, k->steer);
    std::string surf = surfaceAt(k);
    st.surface = surf;
    k->kerb = surf == "kerb" ? 1 : 0;
    k->pitLimiter = surf == "pit";
    k->step(dt, surfaces.at(surf));
    track.project(k->x, k->z, st.proj.i, st.proj);
    barrier(k);
  }
  kartCollisions();
  for (auto& kp : karts) {
    Kart* k = kp.get();
    if (!k->remote) { timing(k); continue; }
    if (k->state.finished && std::find(finishOrder.begin(), finishOrder.end(), k->id) == finishOrder.end()) {
      finishOrder.push_back(k->id);
      if (finishOrder.size() == karts.size()) phase = "finished";
    }
  }
}

void World::kartCircles(const Kart* k, double* out) const {
  double ch = std::cos(k->h), sh = std::sin(k->h);
  for (int c = 0; c < 6; c++) {
    double lx = k->hitPts[c][0], lz = k->hitPts[c][1];
    out[c * 2] = k->x + lx * ch - lz * sh;
    out[c * 2 + 1] = k->z + lx * sh + lz * ch;
  }
}

double World::resolve(Kart* k, double cx, double cz, double, double nx, double nz, double pen, double e, double scrub) {
  k->x += nx * pen; k->z += nz * pen;
  double vx, vz; k->worldVelocity(vx, vz);
  double rx = cx - k->x, rz = cz - k->z;
  double pvx = vx - k->r * rz, pvz = vz + k->r * rx;
  double vn = pvx * nx + pvz * nz;
  if (vn >= 0) return 0;
  double rn = rx * nz - rz * nx;
  double j = (-(1 + e) * vn) / (1 / k->spec->mass + (rn * rn) / k->Iz);
  k->applyImpulse(nx * j, nz * j, cx, cz);
  double v2x, v2z; k->worldVelocity(v2x, v2z);
  double tx = -nz, tz = nx, vt = v2x * tx + v2z * tz;
  k->setWorldVelocity(v2x - tx * vt * scrub, v2z - tz * vt * scrub);
  return -vn;
}

void World::barrier(Kart* k) {
  const Track& tr = track; KartState& st = k->state; const double R = STACK_R;
  double c[12]; kartCircles(k, c);
  double r = k->hitR;
  struct Hit { double vn, nx, nz, x, z; std::string zone; };
  std::optional<Hit> hit;
  for (int e = 0; e < 6; e++) {
    double cx = c[e * 2], cz = c[e * 2 + 1];
    int gx = (int)std::floor(cx / 2), gz = (int)std::floor(cz / 2);
    for (int a = -1; a <= 1; a++) for (int b = -1; b <= 1; b++) {
      auto cell = tr.stackGrid.find({gx + a, gz + b});
      if (cell == tr.stackGrid.end()) continue;
      for (int si : cell->second) {
        const Stack& s = tr.stacks[si];
        double dx = cx - s.x, dz = cz - s.z;
        double d2 = dx * dx + dz * dz, minD = r + R;
        if (d2 >= minD * minD || d2 < 1e-9) continue;
        double d = std::sqrt(d2);
        dx /= d; dz /= d;
        double vn = resolve(k, cx, cz, r, dx, dz, minD - d, 0.25, 0.1);
        if (vn > 0 && (!hit || vn > hit->vn)) hit = Hit{vn, dx, dz, s.x + dx * R, s.z + dz * R, e < 2 ? "rear" : e > 3 ? "front" : dz * std::cos(k->h) - dx * std::sin(k->h) > 0 ? "left" : "right"};
      }
    }
  }
  Proj tmp; tr.project(k->x, k->z, st.proj.i, tmp);
  int i = tmp.i;
  double limR = tr.halfWidth + tr.clearR[i] + 1.4, limL = -(tr.halfWidth + tr.clearL[i] + 1.4);
  if (tr.inPit(tmp.s, tmp.d) || (tr.pit && jsSign(tmp.d) == tr.pit->out && tr.pitCentre(tr.relS(tmp.s)).has_value())) {
    for (const auto& ob : tr.obstacles) {
      for (int e = 0; e < 6; e++) {
        double cx = c[e * 2], cz = c[e * 2 + 1];
        double dx = cx - ob.x, dz = cz - ob.z;
        double d2 = dx * dx + dz * dz, minD = r + ob.r;
        if (d2 >= minD * minD || d2 < 1e-9) continue;
        double dd = std::sqrt(d2); dx /= dd; dz /= dd;
        double vn = resolve(k, cx, cz, r, dx, dz, minD - dd, 0.2, 0.15);
        if (vn > 0 && (!hit || vn > hit->vn)) hit = Hit{vn, dx, dz, ob.x + dx * ob.r, ob.z + dz * ob.r, "front"};
      }
    }
  } else if (tmp.d > limR) resolve(k, k->x, k->z, 0, -tr.nx[i], -tr.nz[i], tmp.d - limR, 0.2, 0.2);
  else if (tmp.d < limL) resolve(k, k->x, k->z, 0, tr.nx[i], tr.nz[i], limL - tmp.d, 0.2, 0.2);
  if (hit) impact(k, hit->vn, hit->nx, hit->nz, "barrier", hit->zone, nullptr, hit->x, hit->z);
}

void World::kartCollisions() {
  size_t nK = karts.size();
  double a[12], bb[12];
  for (size_t p = 0; p < nK; p++) {
    for (size_t q = p + 1; q < nK; q++) {
      Kart* A = karts[p].get(); Kart* B = karts[q].get();
      if (A->ghostOnly || B->ghostOnly) continue;
      if (sq(A->x - B->x) + sq(A->z - B->z) > 12) continue;
      kartCircles(A, a); kartCircles(B, bb);
      bool found = false; double bPen = 0, bax = 0, baz = 0, bbx = 0, bbz = 0, bdx = 0, bdz = 0;
      for (int ea = 0; ea < 6; ea++) for (int eb = 0; eb < 6; eb++) {
        double ax = a[ea * 2], az = a[ea * 2 + 1], bx = bb[eb * 2], bz = bb[eb * 2 + 1];
        double dx = bx - ax, dz = bz - az, minD = A->hitR + B->hitR;
        double d2 = dx * dx + dz * dz;
        if (d2 >= minD * minD || d2 < 1e-9) continue;
        double pen = minD - std::sqrt(d2);
        if (!found || pen > bPen) { found = true; bPen = pen; bax = ax; baz = az; bbx = bx; bbz = bz; bdx = dx; bdz = dz; }
      }
      if (!found) continue;
      double dist = jsHypot(bdx, bdz), dx = bdx / dist, dz = bdz / dist;
      if (A->remote && B->remote) continue;
      double ima = A->remote ? 0 : 1 / A->spec->mass, imb = B->remote ? 0 : 1 / B->spec->mass;
      double wa = ima / (ima + imb), wb = imb / (ima + imb);
      A->x -= dx * bPen * wa; A->z -= dz * bPen * wa;
      B->x += dx * bPen * wb; B->z += dz * bPen * wb;
      double cx = (bax + bbx) / 2, cz = (baz + bbz) / 2;
      double vax, vaz, vbx, vbz; A->worldVelocity(vax, vaz); B->worldVelocity(vbx, vbz);
      double rax = cx - A->x, raz = cz - A->z, rbx = cx - B->x, rbz = cz - B->z;
      double vrel = ((vbx - B->r * rbz) - (vax - A->r * raz)) * dx + ((vbz + B->r * rbx) - (vaz + A->r * rax)) * dz;
      if (vrel >= 0) continue;
      double e = 0.35;
      double rna = rax * dz - raz * dx, rnb = rbx * dz - rbz * dx;
      double j = (-(1 + e) * vrel) / (ima + imb + (A->remote ? 0 : (rna * rna) / A->Iz) + (B->remote ? 0 : (rnb * rnb) / B->Iz));
      if (!A->remote) A->applyImpulse(-dx * j, -dz * j, cx, cz);
      if (!B->remote) B->applyImpulse(dx * j, dz * j, cx, cz);
      auto zone = [](const Kart* k, double px, double pz) -> std::string {
        double ch = std::cos(k->h), sh = std::sin(k->h);
        double lx = (px - k->x) * ch + (pz - k->z) * sh, ly = -(px - k->x) * sh + (pz - k->z) * ch;
        return std::fabs(lx) > std::fabs(ly) * 1.2 ? (lx > 0 ? "front" : "rear") : ly > 0 ? "right" : "left";
      };
      impact(A, -vrel, -dx, -dz, "kart", zone(A, cx, cz), B, cx, cz);
      impact(B, -vrel, dx, dz, "kart", zone(B, cx, cz), A, cx, cz);
    }
  }
}

void World::impact(Kart* k, double speed, double nx, double nz, const std::string& kind, const std::string& zone, const Kart* other, double cx, double cz) {
  if (speed < 0.4) return;
  events.push_back({time, k->id, kind, speed, zone, other ? other->id : -1, k->x, k->z, nx, nz, cx, cz, 0, false});
  if (damageEnabled && speed > 2.5) {
    double amt = std::min(0.5, (speed - 2.5) * 0.04);
    double& z = k->damage.zone(zone);
    z = std::min(1.0, z + amt);
    k->damage.total = std::min(1.0, k->damage.total + amt * 0.5);
  }
}

void World::timing(Kart* k) {
  KartState& st = k->state; double L = track.length;
  double s = st.proj.s, prev = st.prevS ? *st.prevS : s;
  st.prevS = s;
  bool off = std::fabs(st.proj.d) > track.halfWidth + 1.3 && st.surface != "pit";
  st.offTrack = off;
  if (off) st.valid = false;
  if (st.checkpoint == 0 && s > L / 3 && s < L / 2 && prev <= L / 3) { st.checkpoint = 1; sector(k, 0); }
  else if (st.checkpoint == 1 && s > (2 * L) / 3 && prev <= (2 * L) / 3) { st.checkpoint = 2; sector(k, 1); }
  bool crossed = prev > L - 40 && s < 40;
  if (crossed) {
    if (!st.started) {
      st.started = true; st.lapStart = time; st.sectorStart = time; st.checkpoint = 0; st.valid = true;
    } else if (st.checkpoint == 2) {
      sector(k, 2);
      double lapTime = time - st.lapStart;
      st.lap++;
      st.lastLap = LapRecord{lapTime, st.valid, st.sectors};
      st.lapTimes.push_back(*st.lastLap);
      if (st.valid && (!st.bestLap || lapTime < *st.bestLap)) st.bestLap = lapTime;
      st.lapStart = time; st.sectorStart = time; st.checkpoint = 0; st.valid = true;
      st.sectors = {NAN, NAN, NAN};
      Event ev{}; ev.t = time; ev.kart = k->id; ev.kind = "lap"; ev.lapTime = lapTime; ev.valid = st.lastLap->valid; ev.other = -1;
      events.push_back(ev);
      if (lapsTarget > 0 && !st.finished && (st.lap >= lapsTarget || !finishOrder.empty())) {
        st.finished = true; st.finishTime = time; st.coolDown = true;
        finishOrder.push_back(k->id);
        if (finishOrder.size() == karts.size()) phase = "finished";
      }
    }
  }
  st.progress = progressOf(k);
}

void World::sector(Kart* k, int idx) { KartState& st = k->state; st.sectors[idx] = time - st.sectorStart; st.sectorStart = time; }

std::vector<Kart*> World::standings() const {
  std::vector<Kart*> out; for (auto& k : karts) out.push_back(k.get());
  auto pos = [&](int id) { return std::find(finishOrder.begin(), finishOrder.end(), id) - finishOrder.begin(); };
  std::stable_sort(out.begin(), out.end(), [&](Kart* a, Kart* b) {
    bool fa = a->state.finished, fb = b->state.finished;
    if (fa && fb) return pos(a->id) < pos(b->id);
    if (fa != fb) return fa;
    return b->state.progress < a->state.progress;
  });
  return out;
}

void World::resetKartToTrack(Kart* k) {
  KartState& st = k->state;
  double s = st.proj.s;
  auto p = track.pointAt(s, std::max(-1.5, std::min(1.5, st.proj.d * 0.3)));
  int keepLap = st.lap; bool started = st.started; int cp = st.checkpoint; double ls = st.lapStart, ss = st.sectorStart; auto secs = st.sectors;
  k->reset(p.x, p.z, p.heading);
  track.project(k->x, k->z, st.proj.i, st.proj);
  st.lap = keepLap; st.started = started; st.checkpoint = cp; st.lapStart = ls; st.sectorStart = ss; st.sectors = secs; st.prevS = st.proj.s; st.valid = false;
}

// ---------------- AI (aiDriver.js) ----------------
uint32_t mulberryNext(uint32_t& a) {
  a = a + 0x6d2b79f5u;
  uint32_t t = a;
  t = (t ^ (t >> 15)) * (t | 1u);
  t ^= t + (t ^ (t >> 7)) * (t | 61u);
  return t ^ (t >> 14);
}

AIDriver::AIDriver(Kart* k, World* w, const AITier* t, uint32_t seed) : kart(k), world(w), tier(t), seedState(seed) {
  double a = tier->aggression, roll = rand();
  style = roll < a * 0.6 ? "aggressive" : roll > 0.55 + a * 0.4 ? "cautious" : "balanced";
  brakeBias = style == "aggressive" ? 1.5 + rand() * 1.5 : style == "cautious" ? -(2 + rand() * 2.5) : 0;
  pace = tier->id == "tour" ? 1 : 1 + (rand() - 0.5) * 0.03;
}

double AIDriver::rand() { return mulberryNext(seedState) / 4294967296.0; }

static void cornerInfo(Profile& prof, const Track& track) {
  if (!prof.nextDist.empty()) return;
  int n = track.n;
  prof.nextDist.assign(n, 0); prof.nextSide.assign(n, 0);
  int d = n, sg = 1;
  for (int pass = 0; pass < 2; pass++) {
    for (int i = n - 1; i >= 0; i--) {
      bool start = prof.braking[i] && !prof.braking[(i - 1 + n) % n];
      if (start) {
        d = 0;
        double k = 0; for (int o = 0; o < 80; o++) k += track.curv[(i + o) % n];
        sg = k >= 0 ? 1 : -1;
      } else d++;
      prof.nextDist[i] = std::min(d, n); prof.nextSide[i] = (int8_t)sg;
    }
  }
}

void AIDriver::update(double dt) {
  Kart* k = kart; World* w = world; const Track& tr = w->track; const Line& line = *w->line;
  KartState& st = k->state;
  Profile& prof = w->profileFor(*k->spec, tier);
  double u = std::max(0.0, k->u);
  int i = st.proj.i, n = tr.n;

  cornerInfo(prof, tr);
  double toBrake = prof.nextDist[i] * tr.ds; double inside = prof.nextSide[i];
  double hwI = tr.halfWidth - 1.3;
  double lineHere = line.offset[i];
  double aggr = tier->aggression;
  targetOffset *= 0.985;
  double capSpeed = INFINITY, lateBrake = brakeBias, slowInside = 1;
  auto ahead = w->kartAhead(k, 25), behind = w->kartBehind(k, 10);
  double now = w->time;
  bool opening = now - w->goTime < 12;
  if (opening) { attack.reset(); defendCorner = -1; }
  bool besideL = false, besideR = false;
  for (auto& op : w->karts) {
    Kart* o = op.get(); if (o == k) continue;
    double dS = o->state.proj.s - st.proj.s;
    if (dS < -tr.length / 2) dS += tr.length; else if (dS > tr.length / 2) dS -= tr.length;
    if (std::fabs(dS) > 3) continue;
    double lat = o->state.proj.d - st.proj.d;
    if (std::fabs(lat) < 3) { if (lat < 0) besideL = true; else besideR = true; }
  }
  auto sideBlocked = [&](double side) { return side > 0 ? besideR : besideL; };
  double yieldCap = INFINITY;
  if (opening) {
    for (auto& op : w->karts) {
      Kart* o = op.get(); if (o == k) continue;
      double dS = o->state.proj.s - st.proj.s;
      if (dS < -tr.length / 2) dS += tr.length; else if (dS > tr.length / 2) dS -= tr.length;
      if (dS > 0 && dS < 3.5 && std::fabs(o->state.proj.d - st.proj.d) < 2.6) yieldCap = std::min(yieldCap, std::max(0.0, o->u) - 0.8);
    }
  }
  if (attack && now > attack->until) attack.reset();
  if (ahead) {
    double gap = ahead->gap; Kart* other = ahead->kart;
    double myLat = st.proj.d, otherLat = other->state.proj.d;
    bool overlapLat = std::fabs(myLat - otherLat) < 1.6;
    double closing = u - std::max(0.0, other->u);
    double brave = style == "aggressive" ? 1 : style == "cautious" ? 0.25 : 0.6;
    bool insideFree = inside * otherLat < hwI - 2.2;
    if (!opening && !attack && gap < 9 && gap > 2 && toBrake < 30 && toBrake > 6 && insideFree && !sideBlocked(inside) && closing > -0.5 && rand() < aggr * brave * 0.06) {
      attack = Attack{"divebomb", inside, now + 3, other};
    }
    if (!opening && !attack && gap < 12 && toBrake > 45 && (closing > 0.2 || k->drsActive || gap < 5) && rand() < aggr * 0.05 + 0.01) {
      double roomR = tr.halfWidth - 0.8 - otherLat, roomL = otherLat + tr.halfWidth - 0.8;
      attack = Attack{"pullout", roomR > roomL ? 1.0 : -1.0, now + 4, nullptr};
    }
    if (attack && attack->mode == "divebomb") {
      if (attack->other == other && inside * otherLat > hwI - 1.6 && gap < 4) attack.reset();
      else {
        targetOffset = inside * hwI - lineHere;
        lateBrake += 1.2 + aggr * 2.2;
        slowInside = 0.93;
      }
    } else if (attack && attack->mode == "pullout") {
      targetOffset = otherLat + attack->side * 1.8 - lineHere;
      if (toBrake < 25 && gap < 3) { lateBrake += 1 + aggr * 1.8; if (attack->side == inside) slowInside = 0.95; }
    } else if (overlapLat && gap < 4) {
      double roomR = tr.halfWidth - 0.8 - otherLat, roomL = otherLat + tr.halfWidth - 0.8;
      targetOffset = otherLat + (roomR > roomL ? 1 : -1) * 1.7 - lineHere;
    }
    if (overlapLat && gap < (attack ? 2.6 : 3.4)) capSpeed = std::max(0.0, other->u) + gap * 0.5 - 0.5;
  }
  bool threat = behind && behind->gap < 5 && std::max(0.0, behind->kart->u) > u - 0.3;
  if (!opening && threat && !attack && defendCorner < 0 && toBrake < 45 && toBrake > 10 && !sideBlocked(inside)) {
    double willing = style == "cautious" ? 0.35 : style == "aggressive" ? 0.6 : 0.8;
    if (rand() < willing * 0.05) defendCorner = (i + prof.nextDist[i]) % n;
  }
  if (attack && sideBlocked(attack->side) && attack->mode == "divebomb") attack.reset();
  if (defendCorner >= 0 && sideBlocked(inside)) defendCorner = -1;
  if (defendCorner >= 0) {
    double dTo = ((defendCorner - i + n) % n) * tr.ds;
    if (dTo > 60) defendCorner = -1;
    else { targetOffset = inside * (hwI - 0.9) - lineHere; slowInside = std::min(slowInside, 0.96); lateBrake -= 1; }
  }
  double room = 0;
  for (auto& op : w->karts) {
    Kart* o = op.get(); if (o == k) continue;
    double ds = o->state.proj.s - st.proj.s;
    if (ds < -tr.length / 2) ds += tr.length; else if (ds > tr.length / 2) ds -= tr.length;
    if (std::fabs(ds) > 2.4) continue;
    double lat = st.proj.d - o->state.proj.d;
    if (std::fabs(lat) < 2.1) {
      double sgn = lat != 0 ? jsSign(lat) : (st.proj.d > 0 ? -1 : 1);
      double away = sgn * (2.1 - std::fabs(lat));
      room += away * 0.8;
      if (std::fabs(st.proj.d) > hwI - 0.3 && jsSign(st.proj.d) == jsSign(away)) {
        capSpeed = std::min(capSpeed, std::max(0.0, o->u) - 0.6);
        attack.reset();
      }
    }
  }
  targetOffset = std::max(-hwI - lineHere, std::min(hwI - lineHere, targetOffset));
  double want = std::max(-hwI - lineHere, std::min(hwI - lineHere, targetOffset + std::max(-1.6, std::min(1.6, room))));
  offset += (want - offset) * std::min(1.0, 2.5 * dt);

  double look = 2.6 + 0.28 * u;
  int li = (i + (int)jsRound(look / tr.ds)) % n;
  double off = line.offset[li] + offset;
  double lim = std::max(tr.halfWidth - 1.0, std::fabs(line.offset[li]));
  off = std::max(-lim, std::min(lim, off));
  double tx = tr.x[li] + tr.nx[li] * off, tz = tr.z[li] + tr.nz[li] * off;
  double dx = tx - k->x, dz = tz - k->z;
  double ch = std::cos(k->h), sh = std::sin(k->h);
  double fwd = dx * ch + dz * sh, right = -dx * sh + dz * ch;
  double alpha = std::atan2(right, std::max(0.1, fwd));
  double ld = jsHypot(dx, dz);
  double delta = std::atan2(2 * k->L * std::sin(alpha), ld);
  double rDes = u * std::tan(delta) / k->L;
  delta += -0.06 * (k->r - rDes);
  noise += ((rand() - 0.5) * tier->steerNoise - noise) * std::min(1.0, 3 * dt);
  double lockScale = 1 / (1 + u / 26);
  double maxD = (k->spec->maxSteerDeg * K_PI) / 180 * lockScale;
  double steer = std::max(-1.0, std::min(1.0, delta / maxD + noise));
  if (spinErr && std::fabs(*spinErr) > 1.0 && u > 2) steer = std::max(-1.0, std::min(1.0, *spinErr * 1.2));

  int bz = prof.braking[i] ? i : -1;
  if (bz >= 0 && lastBrakeZone < 0) {
    brakeShift = (rand() - 0.5) * 2 * tier->brakeErr;
    cornerPush = rand() < tier->mistakeRate ? 1.07 + rand() * 0.05 : 1;
  }
  lastBrakeZone = bz;
  int probe = (int)(((long long)i + (long long)jsRound((0.6 + u * 0.05 + brakeShift + lateBrake) / tr.ds) + n) % n);
  if (probe < 0) probe += n;  // JS % keeps the dividend's sign; a negative probe would read undefined there
  double vT = prof.v[probe] * cornerPush * pace;
  if (std::fabs(tr.curv[probe]) > 0.03 || prof.braking[probe]) vT *= 1 - 0.04 * std::max(0.0, std::fabs(offset) - 0.8);
  vT = std::min(vT, yieldCap);
  if (std::fabs(offset) > 1.2 && prof.braking[probe]) vT *= slowInside;
  vT = std::min(vT, capSpeed);
  double throttle = 0, brake = 0;
  double err = vT - u;
  if (err > 0.15) throttle = 1;
  else if (err > -0.3) throttle = std::max(0.0, 0.55 + err * 2);
  else brake = std::min(1.0, -err * 0.9);
  if (k->slide > 0.6) throttle *= 0.5;
  {
    double th = std::atan2(tr.tz[i], tr.tx[i]);
    double e2 = th - k->h; while (e2 > K_PI) e2 -= 2 * K_PI; while (e2 < -K_PI) e2 += 2 * K_PI;
    if (std::fabs(e2) > 1.0 && u > 2) { throttle = 0; brake = 0.35; }
    spinErr = e2;
  }
  if (recover > 0) {
    recover -= dt;
    k->drsActive = false;
    k->setInputs(0, 0, -jsSign(steer != 0 ? steer : 1), 1);
    return;
  }
  if (u < 0.8 && w->phase != "grid") stuckT += dt; else stuckT = 0;
  if (stuckT > 1.4) {
    stuckN++;
    stuckT = 0;
    if (stuckN > 3) { w->resetKartToTrack(k); stuckN = 0; }
    else { recover = 1.2; return; }
  }
  if (u > 4) stuckN = 0;
  k->drsActive = w->drsEnabled && tr.inDRS(st.proj.s) && ahead.has_value() && ahead->gap / std::max(1.0, u) < 1.0;
  mode = attack ? attack->mode : (defendCorner >= 0 ? "defend" : "");
  k->setInputs(throttle, brake, steer);
}

// ---------------- player controls (input.js + game.js _playerControls) ----------------
double PlayerControls::shapeStick(double x) const {
  double a = std::fabs(x);
  if (a < deadzone) return 0;
  double t = (a - deadzone) / (1 - deadzone);
  return jsSign(x) * std::min(1.0, std::pow(t, 1.25) * sensitivity);
}

void PlayerControls::apply(World& w, Kart* k, double dt, bool kLeft, bool kRight, bool kUp, bool kDown,
                           double padX, double padRT, double padLT, bool drsHeld) {
  double padSteer = shapeStick(padX), padThrottle = trigger(padRT), padBrake = trigger(padLT);
  if (padThrottle > 0.05 || padBrake > 0.05 || std::fabs(padSteer) > 0.05) usingKeyboard = false;
  if (kLeft || kRight || kUp || kDown) usingKeyboard = true;
  double target = (kRight ? 1 : 0) - (kLeft ? 1 : 0);
  double rate = target == 0 ? 6 : jsSign(target) != jsSign(kbSteer) ? 8 : 3.2;
  kbSteer += std::max(-rate * dt, std::min(rate * dt, target - kbSteer));
  double steer = usingKeyboard && std::fabs(kbSteer) > std::fabs(padSteer) ? kbSteer * sensitivity : padSteer;
  steer = std::max(-1.0, std::min(1.0, steer));
  double throttle = std::max(kUp ? 1.0 : 0.0, padThrottle), brake = std::max(kDown ? 1.0 : 0.0, padBrake);
  if (throttle > 0.08) revT = 0;
  else if (brake > 0.25 && (std::fabs(k->u) < 0.6 || revT > 0.3)) revT += dt;
  else if (brake < 0.1) revT = 0;
  double rev = revT > 0.3 ? std::max(0.5, brake) : 0;
  k->setInputs(throttle, rev > 0 ? 0 : brake, steer, rev);
  auto ahead = w.kartAhead(k, 25);
  bool avail = w.drsEnabled && w.track.inDRS(k->state.proj.s) && ahead && ahead->gap / std::max(1.0, k->u) < 1.0;
  k->drsActive = avail && drsHeld;
}

}  // namespace kt
