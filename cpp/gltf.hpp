#pragma once
#include <algorithm>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>
// glTF 2 container, JSON and accessor decoding. Every offset, count and stride
// is checked in 64-bit before any byte is read: the file is treated as hostile.
// JavaScript keeps the fetch and builds Three.js-style objects from what this
// returns; it never re-parses the container or walks accessor bytes itself.
namespace cpp3::gltf {

constexpr int kMaxDepth = 64;

// --- Minimal JSON: parses straight into a tagged binary form JS decodes in
// one pass, so the parsed document still looks like plain JSON to JavaScript.
// Tags: 0 null, 1 false, 2 true, 3 number (f64 LE), 4 string (u32 len + utf8),
// 5 array (u32 count + values), 6 object (u32 count + (string key, value)s).
struct Writer {
  std::vector<uint8_t> out;
  void u8(uint8_t v) { out.push_back(v); }
  void u32(uint32_t v) {
    for (int i = 0; i < 4; i++)
      out.push_back(uint8_t(v >> (8 * i)));
  }
  void f64(double v) {
    uint64_t bits;
    std::memcpy(&bits, &v, 8);
    for (int i = 0; i < 8; i++)
      out.push_back(uint8_t(bits >> (8 * i)));
  }
  void text(const std::string &s) {
    u32((uint32_t)s.size());
    out.insert(out.end(), s.begin(), s.end());
  }
};

struct Parser {
  const char *s;
  size_t n, i = 0;
  bool more() const { return i < n; }
  void skip() {
    while (more() &&
           (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\r'))
      i++;
  }
  bool lit(const char *word, size_t len) {
    if (i + len > n || std::memcmp(s + i, word, len))
      return false;
    i += len;
    return true;
  }
};

inline bool jsonString(Parser &p, std::string &out) {
  if (!p.more() || p.s[p.i] != '"')
    return false;
  p.i++;
  out.clear();
  while (true) {
    if (!p.more())
      return false;
    unsigned char c = (unsigned char)p.s[p.i++];
    if (c == '"')
      return true;
    if (c < 0x20)
      return false; // raw control characters are not valid in a JSON string
    if (c != '\\') {
      out += char(c);
      continue;
    }
    if (!p.more())
      return false;
    char e = p.s[p.i++];
    auto hex4 = [&](size_t at) -> int {
      if (at + 4 > p.n)
        return -1;
      int v = 0;
      for (int k = 0; k < 4; k++) {
        char h = p.s[at + k];
        int d = h >= '0' && h <= '9'   ? h - '0'
                : h >= 'a' && h <= 'f' ? h - 'a' + 10
                : h >= 'A' && h <= 'F' ? h - 'A' + 10
                                       : -1;
        if (d < 0)
          return -1;
        v = v * 16 + d;
      }
      return v;
    };
    switch (e) {
    case '"':
      out += '"';
      break;
    case '\\':
      out += '\\';
      break;
    case '/':
      out += '/';
      break;
    case 'b':
      out += '\b';
      break;
    case 'f':
      out += '\f';
      break;
    case 'n':
      out += '\n';
      break;
    case 'r':
      out += '\r';
      break;
    case 't':
      out += '\t';
      break;
    case 'u': {
      int cp = hex4(p.i);
      if (cp < 0)
        return false;
      p.i += 4;
      uint32_t code = (uint32_t)cp;
      if (code >= 0xD800 && code <= 0xDBFF) {
        if (p.i + 2 > p.n || p.s[p.i] != '\\' || p.s[p.i + 1] != 'u')
          return false;
        int lo = hex4(p.i + 2);
        if (lo < 0xDC00 || lo > 0xDFFF)
          return false;
        p.i += 6;
        code = 0x10000 + ((code - 0xD800) << 10) + (uint32_t(lo) - 0xDC00);
      } else if (code >= 0xDC00 && code <= 0xDFFF)
        return false; // lone low surrogate
      if (code < 0x80)
        out += char(code);
      else if (code < 0x800) {
        out += char(0xC0 | (code >> 6));
        out += char(0x80 | (code & 0x3F));
      } else if (code < 0x10000) {
        out += char(0xE0 | (code >> 12));
        out += char(0x80 | ((code >> 6) & 0x3F));
        out += char(0x80 | (code & 0x3F));
      } else {
        out += char(0xF0 | (code >> 18));
        out += char(0x80 | ((code >> 12) & 0x3F));
        out += char(0x80 | ((code >> 6) & 0x3F));
        out += char(0x80 | (code & 0x3F));
      }
      break;
    }
    default:
      return false;
    }
  }
}

inline bool jsonNumber(Parser &p, double &out) {
  size_t start = p.i;
  if (p.more() && p.s[p.i] == '-')
    p.i++;
  if (!p.more() || p.s[p.i] < '0' || p.s[p.i] > '9')
    return false;
  if (p.s[p.i] == '0')
    p.i++;
  else
    while (p.more() && p.s[p.i] >= '0' && p.s[p.i] <= '9')
      p.i++;
  if (p.more() && p.s[p.i] == '.') {
    p.i++;
    if (!p.more() || p.s[p.i] < '0' || p.s[p.i] > '9')
      return false;
    while (p.more() && p.s[p.i] >= '0' && p.s[p.i] <= '9')
      p.i++;
  }
  if (p.more() && (p.s[p.i] == 'e' || p.s[p.i] == 'E')) {
    p.i++;
    if (p.more() && (p.s[p.i] == '+' || p.s[p.i] == '-'))
      p.i++;
    if (!p.more() || p.s[p.i] < '0' || p.s[p.i] > '9')
      return false;
    while (p.more() && p.s[p.i] >= '0' && p.s[p.i] <= '9')
      p.i++;
  }
  size_t len = p.i - start;
  if (!len || len > 63)
    return false;
  char buf[64];
  std::memcpy(buf, p.s + start, len);
  buf[len] = 0;
  out = std::strtod(buf, nullptr);
  return true;
}

inline bool jsonValue(Parser &p, Writer &w, int depth);

inline bool jsonArray(Parser &p, Writer &w, int depth) {
  p.i++;
  Writer inner;
  uint32_t count = 0;
  p.skip();
  if (p.more() && p.s[p.i] == ']')
    p.i++;
  else
    while (true) {
      if (!jsonValue(p, inner, depth + 1))
        return false;
      count++;
      p.skip();
      if (!p.more())
        return false;
      if (p.s[p.i] == ',') {
        p.i++;
        continue;
      }
      if (p.s[p.i] == ']') {
        p.i++;
        break;
      }
      return false;
    }
  w.u8(5);
  w.u32(count);
  w.out.insert(w.out.end(), inner.out.begin(), inner.out.end());
  return true;
}

inline bool jsonObject(Parser &p, Writer &w, int depth) {
  p.i++;
  Writer inner;
  uint32_t count = 0;
  p.skip();
  if (p.more() && p.s[p.i] == '}')
    p.i++;
  else
    while (true) {
      p.skip();
      std::string key;
      if (!jsonString(p, key))
        return false;
      inner.text(key);
      p.skip();
      if (!p.more() || p.s[p.i] != ':')
        return false;
      p.i++;
      if (!jsonValue(p, inner, depth + 1))
        return false;
      count++;
      p.skip();
      if (!p.more())
        return false;
      if (p.s[p.i] == ',') {
        p.i++;
        continue;
      }
      if (p.s[p.i] == '}') {
        p.i++;
        break;
      }
      return false;
    }
  w.u8(6);
  w.u32(count);
  w.out.insert(w.out.end(), inner.out.begin(), inner.out.end());
  return true;
}

inline bool jsonValue(Parser &p, Writer &w, int depth) {
  if (depth > kMaxDepth)
    return false;
  p.skip();
  if (!p.more())
    return false;
  char c = p.s[p.i];
  if (c == '{')
    return jsonObject(p, w, depth);
  if (c == '[')
    return jsonArray(p, w, depth);
  if (c == '"') {
    std::string s;
    if (!jsonString(p, s))
      return false;
    w.u8(4);
    w.text(s);
    return true;
  }
  if (p.lit("true", 4)) {
    w.u8(2);
    return true;
  }
  if (p.lit("false", 5)) {
    w.u8(1);
    return true;
  }
  if (p.lit("null", 4)) {
    w.u8(0);
    return true;
  }
  double num;
  if (jsonNumber(p, num)) {
    w.u8(3);
    w.f64(num);
    return true;
  }
  return false;
}

inline bool parseJson(const char *text, size_t length,
                      std::vector<uint8_t> &out) {
  Parser p{text, length};
  Writer w;
  if (!jsonValue(p, w, 0))
    return false;
  p.skip();
  if (p.more())
    return false; // trailing garbage after the one document
  out = std::move(w.out);
  return true;
}

// --- GLB container. Errors: 1 bad header/JSON chunk, 2 bad BIN chunk framing,
// 3 malformed JSON.
inline uint32_t u32At(const uint8_t *data, uint32_t at) {
  uint32_t v;
  std::memcpy(&v, data + at, 4); // glTF is little-endian; so is every target.
  return v;
}
// The last document's serialized bytes, until gltfCopy collects them. A
// browser and the Mac app give JavaScript two different memories to write
// into, so this hands the result to the one JavaScript already asked for
// with its own _malloc, instead of returning a pointer of its own.
inline std::vector<uint8_t> &pendingJson() {
  static std::vector<uint8_t> buf;
  return buf;
}
inline int openGltf(const uint8_t *data, uint32_t length, uint32_t *jsonLen,
                    uint32_t *binOffset, uint32_t *binLen) {
  *jsonLen = *binOffset = *binLen = 0;
  const char *jsonText;
  size_t jsonTextLen;
  if (length >= 12 && u32At(data, 0) == 0x46546c67u) {
    if (length < 20)
      return 1;
    if (u32At(data, 4) != 2 || u32At(data, 8) != length)
      return 1;
    uint32_t chunkLen = u32At(data, 12);
    if (u32At(data, 16) != 0x4e4f534au)
      return 1;
    uint64_t jsonEnd = 20ull + chunkLen;
    if (jsonEnd > length)
      return 1;
    jsonText = reinterpret_cast<const char *>(data + 20);
    jsonTextLen = chunkLen;
    if (jsonEnd < length) {
      if (jsonEnd + 8 > length)
        return 2;
      uint32_t at = (uint32_t)jsonEnd;
      uint32_t binChunkLen = u32At(data, at);
      if (u32At(data, at + 4) != 0x004e4942u)
        return 2;
      uint64_t binStart = (uint64_t)at + 8;
      if (binStart + binChunkLen > length)
        return 2;
      *binOffset = (uint32_t)binStart;
      *binLen = binChunkLen;
    }
  } else {
    jsonText = reinterpret_cast<const char *>(data);
    jsonTextLen = length;
  }
  std::vector<uint8_t> serialized;
  if (!parseJson(jsonText, jsonTextLen, serialized))
    return 3;
  *jsonLen = (uint32_t)serialized.size();
  pendingJson() = std::move(serialized);
  return 0;
}
// Copies the pending document into a buffer JavaScript sized from *jsonLen
// and allocated itself, then drops the pending copy.
inline void copyJson(uint8_t *out, uint32_t capacity) {
  auto &buf = pendingJson();
  std::memcpy(out, buf.data(), std::min<size_t>(capacity, buf.size()));
  buf.clear();
  buf.shrink_to_fit();
}

// --- Accessors.
inline uint32_t componentWidth(uint32_t componentType) {
  switch (componentType) {
  case 5120:
  case 5121:
    return 1;
  case 5122:
  case 5123:
    return 2;
  case 5125:
  case 5126:
    return 4;
  default:
    return 0;
  }
}
inline bool isSignedNarrow(uint32_t componentType) {
  return componentType == 5120 || componentType == 5122;
}
// True if `count` rows of `strideBytes` apart (0 means tight), each
// `numComponents` wide at `width` bytes, fit from `byteOffset` in a region of
// `regionLength` bytes. All arithmetic is 64-bit so nothing wraps.
inline bool accessorBounds(uint32_t width, uint32_t numComponents,
                           uint32_t count, uint32_t byteOffset,
                           uint32_t strideBytes, uint32_t regionLength) {
  if (!width || !numComponents || !count)
    return false;
  uint64_t rowBytes = (uint64_t)numComponents * width;
  uint64_t stride = strideBytes ? strideBytes : rowBytes;
  if (stride < rowBytes)
    return false;
  uint64_t need = ((uint64_t)count - 1) * stride + rowBytes;
  return (uint64_t)byteOffset + need <= regionLength;
}
inline double readComponent(const uint8_t *p, uint32_t componentType) {
  switch (componentType) {
  case 5120: {
    int8_t v;
    std::memcpy(&v, p, 1);
    return v;
  }
  case 5121:
    return *p;
  case 5122: {
    int16_t v;
    std::memcpy(&v, p, 2);
    return v;
  }
  case 5123: {
    uint16_t v;
    std::memcpy(&v, p, 2);
    return v;
  }
  case 5125: {
    uint32_t v;
    std::memcpy(&v, p, 4);
    return v;
  }
  case 5126: {
    float v;
    std::memcpy(&v, p, 4);
    return v;
  }
  }
  return 0;
}
inline double normalizeMax(uint32_t componentType, uint32_t width) {
  int bits = int(width) * 8 - (isSignedNarrow(componentType) ? 1 : 0);
  double v = 1.0;
  for (int i = 0; i < bits; i++)
    v *= 2.0;
  return v - 1.0;
}
inline void decodeDense(const uint8_t *src, uint32_t componentType,
                        uint32_t width, uint32_t numComponents, uint32_t count,
                        uint64_t strideBytes, bool normalized, float *out) {
  double max = normalized ? normalizeMax(componentType, width) : 1.0;
  for (uint32_t r = 0; r < count; r++) {
    const uint8_t *row = src + r * strideBytes;
    for (uint32_t k = 0; k < numComponents; k++) {
      double n = readComponent(row + (uint64_t)k * width, componentType);
      double v = normalized ? (n / max < -1.0 ? -1.0 : n / max) : n;
      out[(size_t)r * numComponents + k] = (float)v;
    }
  }
}
inline uint32_t indexWidth(uint32_t componentType) {
  return componentType == 5121   ? 1
         : componentType == 5123 ? 2
         : componentType == 5125 ? 4
                                 : 0;
}
inline uint32_t readIndex(const uint8_t *p, uint32_t width) {
  if (width == 1)
    return *p;
  if (width == 2) {
    uint16_t v;
    std::memcpy(&v, p, 2);
    return v;
  }
  uint32_t v;
  std::memcpy(&v, p, 4);
  return v;
}
// The general accessor path: interleaved, normalised and/or sparse, always
// producing `count * numComponents` floats. `hasBase` false zero-fills before
// the sparse overlay, matching an accessor with no bufferView of its own.
inline int decodeAccessor(const uint8_t *bin, uint32_t binLength,
                          uint32_t componentType, uint32_t numComponents,
                          uint32_t count, uint32_t hasBase, uint32_t dataOffset,
                          uint32_t strideBytes, uint32_t normalized,
                          uint32_t sparseCount,
                          uint32_t sparseIndexComponentType,
                          uint32_t sparseIndexOffset,
                          uint32_t sparseValueOffset, float *out) {
  uint32_t width = componentWidth(componentType);
  if (!width || !numComponents || !count)
    return 0;
  uint64_t stride = strideBytes ? strideBytes : (uint64_t)numComponents * width;
  if (stride < (uint64_t)numComponents * width)
    return 0;
  if (hasBase) {
    if (!accessorBounds(width, numComponents, count, dataOffset, strideBytes,
                        binLength))
      return 0;
    decodeDense(bin + dataOffset, componentType, width, numComponents, count,
                stride, normalized, out);
  } else
    std::memset(out, 0, sizeof(float) * (size_t)count * numComponents);
  if (sparseCount) {
    uint32_t idxWidth = indexWidth(sparseIndexComponentType);
    if (!idxWidth)
      return 0;
    uint64_t idxNeed = (uint64_t)sparseCount * idxWidth;
    uint64_t valNeed = (uint64_t)sparseCount * numComponents * width;
    if ((uint64_t)sparseIndexOffset + idxNeed > binLength)
      return 0;
    if ((uint64_t)sparseValueOffset + valNeed > binLength)
      return 0;
    std::vector<float> values((size_t)sparseCount * numComponents);
    decodeDense(bin + sparseValueOffset, componentType, width, numComponents,
                sparseCount, (uint64_t)numComponents * width, normalized,
                values.data());
    for (uint32_t i = 0; i < sparseCount; i++) {
      uint32_t idx =
          readIndex(bin + sparseIndexOffset + (uint64_t)i * idxWidth, idxWidth);
      if (idx >= count)
        return 0;
      std::memcpy(out + (size_t)idx * numComponents,
                  values.data() + (size_t)i * numComponents,
                  sizeof(float) * numComponents);
    }
  }
  return 1;
}

} // namespace cpp3::gltf
