// Kart Trainer simulation core: a C++17 port of the web game's per-step simulation
// (src/physics/kart.js, src/game/world.js, src/ai/aiDriver.js and speedProfile from
// src/track/racingLine.js). Track geometry and racing lines are not recomputed here: they
// are loaded from shared/*.json, exported by tools/export-shared.mjs, so both versions drive
// on identical numbers. tools/parity.mjs runs both versions side by side and checks they
// agree step by step.
//
// Keep this file in step with the JavaScript: the same operations in the same order.
// No Unreal types, so it also builds as a plain command-line test.
#pragma once
#include <array>
#include <cmath>
#include <cstdint>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "MiniJson.h"

// Set by Unreal for the KartCore module; empty in the standalone parity build.
#ifndef KARTCORE_API
#define KARTCORE_API
#endif

namespace kt {

// JavaScript's Math.hypot (V8): scaled, compensated sum, so results match bit for bit.
KARTCORE_API double jsHypot(double a, double b);
// JavaScript's Math.round: rounds .5 towards +infinity.
KARTCORE_API double jsRound(double x);
inline double jsSign(double x) { return x > 0 ? 1.0 : x < 0 ? -1.0 : x; }

struct KARTCORE_API KartSpec {
  std::string id, name, style, line;
  double hp = 10, mass = 165, wheelbase = 1.05, track = 1.15, cgFront = 0.58, cgHeight = 0.28;
  double topSpeed = 17.8, mu = 1.5, brakeG = 0.8, cdA = 0.55, crr = 0.022, maxSteerDeg = 24;
  double length = 1.85, width = 1.35, maxRpm = 8600;
  int seats = 1;
  bool electric = false;
  static KartSpec fromJson(const Json& j);
};

struct KARTCORE_API AITier {
  std::string id;
  double grip = 1, top = 1, brakeErr = 0, steerNoise = 0, mistakeRate = 0, aggression = 0.5;
  static AITier fromJson(const Json& j);
};

struct Surface { double grip = 1, drag = 0; };

struct Line { std::vector<double> offset, x, z, curv, segLen; int n = 0; };

struct Profile {
  std::vector<double> v;
  std::vector<uint8_t> braking;
  double lapTime = 0, vTop = 0, decel = 0;
  // AIDriver.cornerInfo cache.
  std::vector<int32_t> nextDist;
  std::vector<int8_t> nextSide;
};
KARTCORE_API Profile speedProfile(const Line& line, const KartSpec& spec, double gripScale = 1, double topScale = 1);

struct Proj { int i = 0; double s = 0, d = 0; };
struct Stack { double x, z; };
struct Obstacle { double x, z, r; };
struct DrsZone { double from, to; };
struct Pit {
  int out = 1; double clr0 = 0, wallOff = 0, laneOff = 0, laneHalf = 2.2;
  double sEntry0 = -128, sEntry1 = -110, sLane1 = -66, sExit1 = -50;
  double apronS0 = 0, apronS1 = 0, apronD0 = 0, apronD1 = 0;
};

class KARTCORE_API Track {
 public:
  std::string id, name, fullName;
  int n = 0;
  double ds = 0, length = 0, halfWidth = 0;
  std::vector<double> x, z, tx, tz, nx, nz, s, curv, clearL, clearR;
  std::vector<DrsZone> drs;
  std::optional<Pit> pit;
  std::vector<Stack> stacks;
  std::map<std::pair<int, int>, std::vector<int>> stackGrid;
  std::vector<Obstacle> obstacles;
  std::map<std::string, Line> lines;  // by kart family (KartSpec::line)
  std::vector<std::string> karts;
  std::map<std::string, double> targets;

  static Track fromJson(const Json& j);
  double wrapS(double s) const;
  int nearestIndex(double x, double z) const;
  void project(double x, double z, int hint, Proj& out) const;
  struct Point { double x, z, heading; };
  Point pointAt(double s, double d = 0) const;
  bool inDRS(double s) const;
  double relS(double s) const;
  std::optional<double> pitCentre(double rs) const;
  bool inPit(double s, double d) const;
  std::pair<bool, bool> kerbSides(int i) const;  // left, right
};

struct LapRecord { double time; bool valid; std::array<double, 3> sectors; };

struct KartState {
  Proj proj;
  int lap = 0, checkpoint = 0;
  double lapStart = 0, sectorStart = 0, progress = 0, finishTime = 0;
  std::optional<double> bestLap, prevS;
  std::array<double, 3> sectors{NAN, NAN, NAN};
  std::optional<LapRecord> lastLap;
  std::vector<LapRecord> lapTimes;
  bool valid = true, finished = false, offTrack = false, started = false, coolDown = false;
  std::string surface = "asphalt";
};

struct KARTCORE_API Damage { double front = 0, rear = 0, left = 0, right = 0, total = 0; double& zone(const std::string& z); };

class KARTCORE_API Kart {
 public:
  Kart(const KartSpec& spec, int id);
  const KartSpec* spec;
  int id;
  double L, a, b, Iz, hitR;
  std::array<std::array<double, 2>, 6> hitPts;
  struct { double front, rear, halfW; } rim;
  double x = 0, z = 0, h = 0, u = 0, v = 0, r = 0;
  double delta = 0, ax = 0, ay = 0, axF = 0;
  double throttle = 0, brake = 0, steer = 0, reverse = 0, brakeP = 0;
  double rpm = 1800, wheelSpin = 0, slide = 0, lockup = 0, wheelRot = 0, kerb = 0;
  double px = 0, pz = 0, ph = 0;
  double draft = 1;
  bool drsActive = false, pitLimiter = false, remote = false, ghostOnly = false;
  Damage damage;
  KartState state;

  void reset(double x, double z, double h);
  void setInputs(double throttle, double brake, double steer, double reverse = 0);
  void step(double dt, const Surface& surf);
  void applyImpulse(double jx, double jz, double cx, double cz);
  void worldVelocity(double& vx, double& vz) const;
  void setWorldVelocity(double vx, double vz);
};

struct Event { double t; int kart; std::string kind; double speed; std::string zone; int other; double x, z, nx, nz, cx, cz; double lapTime; bool valid; };

class World;

KARTCORE_API uint32_t mulberryNext(uint32_t& a);

class KARTCORE_API AIDriver {
 public:
  AIDriver(Kart* kart, World* world, const AITier* tier, uint32_t seed);
  void update(double dt);
  Kart* kart; World* world; const AITier* tier;
  double rand();
  std::string style, mode;
  double offset = 0, targetOffset = 0, brakeShift = 0, cornerPush = 1, noise = 0, brakeBias = 0, pace = 1;
  int lastBrakeZone = -1, defendCorner = -1;
  struct Attack { std::string mode; double side, until; Kart* other; };
  std::optional<Attack> attack;
  std::optional<double> spinErr;
  double recover = 0, stuckT = 0; int stuckN = 0;
 private:
  uint32_t seedState;
};

struct WorldOpts { const KartSpec* spec = nullptr; bool drs = false, damage = false; int laps = 0; };

class KARTCORE_API World {
 public:
  static constexpr double PHYS_DT = 1.0 / 240.0;
  World(const Track& track, const std::map<std::string, KartSpec>& specs, const std::map<std::string, Surface>& surfaces, WorldOpts opts);
  const Track& track;
  const Line* line;
  std::vector<std::unique_ptr<Kart>> karts;
  std::vector<std::unique_ptr<AIDriver>> ais;
  double time = 0, goTime = 0;
  bool drsEnabled, damageEnabled;
  int lapsTarget;
  std::string phase = "running";
  std::vector<int> finishOrder;
  std::vector<Event> events;

  Kart* addKart(const KartSpec& spec, const AITier* ai = nullptr, std::optional<uint32_t> seed = std::nullopt);
  Track::Point gridSlot(int slot) const;
  void placeOnGrid(Kart* k, int slot);
  void placeAt(Kart* k, double s, double d = 0);
  Profile& profileFor(const KartSpec& spec, const AITier* tier);
  struct Near { Kart* kart; double gap; };
  std::optional<Near> kartAhead(const Kart* k, double range) const;
  std::optional<Near> kartBehind(const Kart* k, double range) const;
  void step(double dt = PHYS_DT);
  void resetKartToTrack(Kart* k);
  std::string surfaceAt(const Kart* k) const;
  std::vector<Kart*> standings() const;

 private:
  const std::map<std::string, Surface>& surfaces;
  std::map<std::string, Profile> profiles;
  int draftN = 0;
  void initProgress(Kart* k);
  double progressOf(const Kart* k) const;
  void drafting();
  void kartCircles(const Kart* k, double* out) const;
  double resolve(Kart* k, double cx, double cz, double r, double nx, double nz, double pen, double e, double scrub);
  void barrier(Kart* k);
  void kartCollisions();
  void impact(Kart* k, double speed, double nx, double nz, const std::string& kind, const std::string& zone, const Kart* other, double cx, double cz);
  void timing(Kart* k);
  void sector(Kart* k, int idx);
};

// Player controls, as the web game applies them (src/input/input.js and
// Game._playerControls): stick deadzone and response curve, keyboard steering ramp,
// trigger deadzone, reverse after holding the brake at a standstill, and DRS on request.
struct KARTCORE_API PlayerControls {
  double deadzone = 0.08, sensitivity = 1.0;
  double kbSteer = 0, revT = 0;
  bool usingKeyboard = true;
  double shapeStick(double x) const;
  static double trigger(double v) { return v < 0.04 ? 0 : (v - 0.04) / 0.96; }
  // Raw device state in, kart inputs out. Pass pad values in [-1, 1] / [0, 1].
  void apply(World& w, Kart* k, double dt, bool kLeft, bool kRight, bool kUp, bool kDown,
             double padX, double padRT, double padLT, bool drsHeld);
};

// Loads shared/karts.json and shared/track-<id>.json from a folder.
struct KARTCORE_API SharedData {
  std::map<std::string, KartSpec> specs;
  std::map<std::string, AITier> tiers;
  std::map<std::string, Surface> surfaces;
  std::map<std::string, Track> tracks;
  static SharedData load(const std::string& dir, const std::vector<std::string>& trackIds);
};

}  // namespace kt
