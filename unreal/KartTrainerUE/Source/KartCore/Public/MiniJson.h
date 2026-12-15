// Minimal JSON reader for the shared data files (shared/*.json). Plain C++17, no engine
// dependencies, so the same simulation core builds inside Unreal and in the standalone
// parity test. Numbers are parsed with strtod, which reads the shortest round-trip form that
// JavaScript writes exactly, so both versions start from bit-identical data.
#pragma once
#include <cstdlib>
#include <map>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

namespace kt {

struct Json {
  enum Type { Null, Bool, Number, String, Array, Object } type = Null;
  bool b = false;
  double num = 0;
  std::string str;
  std::vector<Json> arr;
  std::map<std::string, Json> obj;

  const Json& operator[](const std::string& k) const {
    static const Json none;
    auto it = obj.find(k);
    return it == obj.end() ? none : it->second;
  }
  const Json& operator[](size_t i) const { return arr.at(i); }
  bool has(const std::string& k) const { return obj.count(k) > 0; }
  bool isNull() const { return type == Null; }
  double d(double def = 0) const { return type == Number ? num : def; }
  int i(int def = 0) const { return type == Number ? static_cast<int>(num) : def; }
  bool flag(bool def = false) const { return type == Bool ? b : def; }
  std::vector<double> doubles() const {
    std::vector<double> v; v.reserve(arr.size());
    for (const auto& e : arr) v.push_back(e.num);
    return v;
  }

  static Json parse(const std::string& text) {
    size_t p = 0;
    Json j = value(text, p);
    ws(text, p);
    if (p != text.size()) throw std::runtime_error("json: trailing data");
    return j;
  }

 private:
  static void ws(const std::string& t, size_t& p) { while (p < t.size() && (t[p] == ' ' || t[p] == '\n' || t[p] == '\r' || t[p] == '\t')) p++; }
  static Json value(const std::string& t, size_t& p) {
    ws(t, p);
    if (p >= t.size()) throw std::runtime_error("json: unexpected end");
    Json j;
    char c = t[p];
    if (c == '{') {
      j.type = Object; p++; ws(t, p);
      if (t[p] == '}') { p++; return j; }
      for (;;) {
        ws(t, p);
        Json k = value(t, p);
        ws(t, p); if (t[p] != ':') throw std::runtime_error("json: expected :"); p++;
        j.obj[k.str] = value(t, p);
        ws(t, p);
        if (t[p] == ',') { p++; continue; }
        if (t[p] == '}') { p++; return j; }
        throw std::runtime_error("json: expected , or }");
      }
    }
    if (c == '[') {
      j.type = Array; p++; ws(t, p);
      if (t[p] == ']') { p++; return j; }
      for (;;) {
        j.arr.push_back(value(t, p));
        ws(t, p);
        if (t[p] == ',') { p++; continue; }
        if (t[p] == ']') { p++; return j; }
        throw std::runtime_error("json: expected , or ]");
      }
    }
    if (c == '"') {
      j.type = String; p++;
      while (p < t.size() && t[p] != '"') {
        if (t[p] == '\\') {
          p++;
          char e = t[p];
          if (e == 'n') j.str += '\n'; else if (e == 't') j.str += '\t'; else if (e == 'u') {
            unsigned cp = std::stoul(t.substr(p + 1, 4), nullptr, 16); p += 4;
            if (cp < 0x80) j.str += char(cp);
            else if (cp < 0x800) { j.str += char(0xC0 | (cp >> 6)); j.str += char(0x80 | (cp & 0x3F)); }
            else { j.str += char(0xE0 | (cp >> 12)); j.str += char(0x80 | ((cp >> 6) & 0x3F)); j.str += char(0x80 | (cp & 0x3F)); }
          } else j.str += e;
          p++;
        } else j.str += t[p++];
      }
      p++;
      return j;
    }
    if (t.compare(p, 4, "true") == 0) { j.type = Bool; j.b = true; p += 4; return j; }
    if (t.compare(p, 5, "false") == 0) { j.type = Bool; p += 5; return j; }
    if (t.compare(p, 4, "null") == 0) { p += 4; return j; }
    char* end = nullptr;
    j.type = Number; j.num = std::strtod(t.c_str() + p, &end);
    if (end == t.c_str() + p) throw std::runtime_error("json: bad value");
    p = end - t.c_str();
    return j;
  }
};

}  // namespace kt
