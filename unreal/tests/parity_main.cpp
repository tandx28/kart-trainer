// Runs the scenarios written by tools/parity.mjs through the C++ simulation core and prints
// the same trace format as the JavaScript run, so the two can be compared.
//   parity <shared-dir> <scenarios.json>  >  trace.json
#include <algorithm>
#include <cstdio>
#include <fstream>
#include <sstream>

#include "KartCore.h"

using namespace kt;

static std::string readAll(const char* p) { std::ifstream f(p); std::stringstream s; s << f.rdbuf(); return s.str(); }

// Scripted inputs: integer steps only, so both versions compute exactly the same values.
static void scripted(Kart* k, long step) {
  long t = step % 1440;            // 6 s cycle at 240 Hz
  double thr = t < 960 ? 1 : 0;
  double brk = t >= 1080 ? 0.8 : 0;
  long sw = step % 960;            // 4 s steering triangle wave
  double steer = (sw < 480 ? sw : 960 - sw) / 480.0 * 1.4 - 0.7;
  k->setInputs(thr, brk, steer);
}

int main(int argc, char** argv) {
  if (argc < 3) { std::fprintf(stderr, "usage: parity <shared-dir> <scenarios.json>\n"); return 2; }
  Json sc = Json::parse(readAll(argv[2]));
  std::vector<std::string> ids;
  for (const auto& s : sc.arr) if (std::find(ids.begin(), ids.end(), s["track"].str) == ids.end()) ids.push_back(s["track"].str);
  SharedData D = SharedData::load(argv[1], ids);
  std::printf("[");
  bool firstS = true;
  for (const auto& s : sc.arr) {
    const Track& tr = D.tracks.at(s["track"].str);
    WorldOpts o; o.spec = &D.specs.at(s["lineKart"].str); o.drs = s["drs"].flag(); o.damage = s["damage"].flag(); o.laps = s["laps"].i();
    World w(tr, D.specs, D.surfaces, o);
    w.goTime = s["goTime"].d();
    std::vector<Kart*> ks;
    for (const auto& kd : s["karts"].arr) {
      const AITier* tier = kd["tier"].isNull() ? nullptr : &D.tiers.at(kd["tier"].str);
      Kart* k = w.addKart(D.specs.at(kd["kart"].str), tier, kd["seed"].isNull() ? std::nullopt : std::optional<uint32_t>((uint32_t)kd["seed"].d()));
      if (kd.has("grid")) w.placeOnGrid(k, kd["grid"].i()); else w.placeAt(k, kd["s"].d(), kd["d"].d());
      ks.push_back(k);
    }
    if (s["gridUntil"].d() > 0) w.phase = "grid";
    long steps = s["steps"].i(), every = s["every"].i();
    std::printf("%s{\"name\":\"%s\",\"frames\":[", firstS ? "" : ",", s["name"].str.c_str());
    firstS = false;
    bool firstF = true;
    for (long st = 1; st <= steps; st++) {
      if (w.phase == "grid" && st * World::PHYS_DT >= s["gridUntil"].d()) w.phase = "running";
      if (s["script"].flag()) scripted(ks[0], st);
      w.step();
      if (st % every == 0) {
        std::printf("%s[", firstF ? "" : ","); firstF = false;
        for (size_t q = 0; q < ks.size(); q++) {
          Kart* k = ks[q];
          std::printf("%s[%.17g,%.17g,%.17g,%.17g,%.17g,%.17g,%d,%.17g]", q ? "," : "", k->x, k->z, k->h, k->u, k->v, k->r, k->state.lap, k->state.progress);
        }
        std::printf("]");
      }
    }
    std::printf("],\"laps\":[");
    for (size_t q = 0; q < ks.size(); q++) {
      std::printf("%s[", q ? "," : "");
      for (size_t l = 0; l < ks[q]->state.lapTimes.size(); l++) std::printf("%s%.17g", l ? "," : "", ks[q]->state.lapTimes[l].time);
      std::printf("]");
    }
    std::printf("],\"finish\":[");
    for (size_t q = 0; q < w.finishOrder.size(); q++) std::printf("%s%d", q ? "," : "", w.finishOrder[q]);
    std::printf("],\"events\":%zu}", w.events.size());
  }
  std::printf("]\n");
  return 0;
}
