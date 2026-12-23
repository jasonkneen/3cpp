#pragma once
#include <algorithm>
#include <cstdint>
#include <cstring>
#include <string>
#include <vector>
// OpenEXR scanline images. Every attribute's declared size, every channel
// name's length, and every chunk's y/dataSize is a value the file controls;
// each is checked against what is actually left in the buffer before it is
// read, the same discipline as hdr.hpp's RLE scanlines.
//
// Only NO_COMPRESSION (compression byte 0) scanline images decode today.
// RLE/ZIP/ZIPS/PIZ/PXR24/B44/B44A/DWAA/DWAB are each a real, separate
// decompressor (three's own EXRLoader.js runs to ~3400 lines covering all
// of them) - out of scope for now; header() reports which one a file uses
// so the loader can fail with a clear, specific message instead of
// pretending to decode it.
namespace cpp3::exr {

struct Reader {
  const uint8_t *data;
  size_t length, pos = 0;
  bool get(void *out, size_t n) {
    if (pos + n > length)
      return false;
    std::memcpy(out, data + pos, n);
    pos += n;
    return true;
  }
  bool i32(int32_t &v) { return get(&v, 4); }
  bool u64(uint64_t &v) { return get(&v, 8); }
  bool skip(size_t n) {
    if (pos + n > length)
      return false;
    pos += n;
    return true;
  }
  // A NUL-terminated string, at most 255 bytes of content.
  bool cstring(std::string &out) {
    out.clear();
    for (;;) {
      uint8_t c;
      if (!get(&c, 1))
        return false;
      if (!c)
        return true;
      if (out.size() >= 255)
        return false;
      out += char(c);
    }
  }
};

struct Channel {
  std::string name;
  int32_t pixelType = -1; // 0 UINT, 1 HALF, 2 FLOAT
};

struct Header {
  std::vector<Channel> channels;
  int32_t compression = -1;
  int32_t minX = 0, minY = 0, maxX = -1, maxY = -1;
  int32_t lineOrder = 0;
  size_t pixelDataStart = 0;
};

inline bool readChannelList(Reader &r, uint32_t size, std::vector<Channel> &out) {
  const size_t end = r.pos + size;
  if (end > r.length)
    return false;
  for (;;) {
    if (r.pos >= end)
      return false;
    uint8_t first;
    if (!r.get(&first, 1))
      return false;
    if (!first)
      break;
    Channel c;
    c.name = char(first);
    for (;;) {
      if (r.pos >= end)
        return false;
      uint8_t ch;
      if (!r.get(&ch, 1))
        return false;
      if (!ch)
        break;
      if (c.name.size() >= 255)
        return false;
      c.name += char(ch);
    }
    // pixelType(i32) + pLinear&reserved(4 bytes) + xSampling(i32) +
    // ySampling(i32).
    if (!r.i32(c.pixelType) || !r.skip(4))
      return false;
    int32_t xs, ys;
    if (!r.i32(xs) || !r.i32(ys))
      return false;
    if (xs != 1 || ys != 1)
      return false; // subsampled channels: not supported
    out.push_back(c);
  }
  return r.pos <= end;
}

// Parses the magic number, version and attribute list, stopping right where
// pixel data (or, for a scanline image, the chunk offset table) begins.
// Rejects tiled/deep/multipart files outright: their chunk layout is
// different and unchecked here.
inline bool readHeader(const uint8_t *data, size_t length, Header &h) {
  Reader r{data, length};
  int32_t magic, version;
  if (!r.i32(magic) || magic != 20000630 || !r.i32(version))
    return false;
  if (version & 0x1a00) // tiled (0x200), deep/non-image (0x800) or multipart (0x1000)
    return false;
  bool haveChannels = false, haveCompression = false, haveWindow = false;
  for (;;) {
    std::string name, type;
    if (!r.cstring(name))
      return false;
    if (name.empty())
      break;
    if (!r.cstring(type))
      return false;
    int32_t size;
    if (!r.i32(size) || size < 0 || size_t(size) > r.length - r.pos)
      return false;
    if (name == "channels" && type == "chlist") {
      if (!readChannelList(r, uint32_t(size), h.channels))
        return false;
      haveChannels = true;
      continue;
    }
    if (name == "compression" && type == "compression" && size == 1) {
      uint8_t c;
      if (!r.get(&c, 1))
        return false;
      h.compression = c;
      haveCompression = true;
      continue;
    }
    if (name == "dataWindow" && type == "box2i" && size == 16) {
      if (!r.i32(h.minX) || !r.i32(h.minY) || !r.i32(h.maxX) || !r.i32(h.maxY))
        return false;
      haveWindow = true;
      continue;
    }
    if (name == "lineOrder" && type == "lineOrder" && size == 1) {
      uint8_t lo;
      if (!r.get(&lo, 1))
        return false;
      h.lineOrder = lo;
      continue;
    }
    if (!r.skip(size_t(size)))
      return false;
  }
  if (!haveChannels || !haveCompression || !haveWindow)
    return false;
  if (h.maxX < h.minX || h.maxY < h.minY)
    return false;
  const int64_t w = int64_t(h.maxX) - h.minX + 1, ht = int64_t(h.maxY) - h.minY + 1;
  if (w < 1 || ht < 1 || w > 0x7fff || ht > 0x7fff)
    return false;
  h.pixelDataStart = r.pos;
  return true;
}

inline float halfToFloat(uint16_t value) {
  const unsigned exponent = (value >> 10) & 31, fraction = value & 1023;
  union {
    uint32_t u;
    float f;
  } bits{uint32_t(value & 0x8000) << 16};
  if (!exponent && fraction) {
    int e = -14;
    unsigned fr = fraction;
    while (!(fr & 1024)) {
      fr <<= 1;
      --e;
    }
    bits.u |= uint32_t(e + 127) << 23 | ((fr & 1023) << 13);
  } else if (exponent)
    bits.u |= uint32_t(exponent == 31 ? 255 : exponent + 112) << 23 | (fraction << 13);
  return bits.f;
}

// Decodes NO_COMPRESSION scanlines straight into `out` (width*height RGBA
// float texels; missing G/B channels are 0, missing alpha is 1). Each chunk
// declares its own first scanline (`y`), so any lineOrder works the same way.
inline bool decode(const uint8_t *data, size_t length, const Header &h,
                   float *out) {
  const int32_t w = h.maxX - h.minX + 1, height = h.maxY - h.minY + 1;
  if (h.compression != 0)
    return false;
  // Channels are stored in alphabetical order within each scanline, not
  // declaration order.
  std::vector<int> order(h.channels.size());
  for (size_t i = 0; i < order.size(); ++i)
    order[i] = int(i);
  std::sort(order.begin(), order.end(), [&](int a, int b) {
    return h.channels[a].name < h.channels[b].name;
  });
  size_t rowBytes = 0;
  for (auto &c : h.channels) {
    if (c.pixelType != 1 && c.pixelType != 2)
      return false; // UINT channels: not supported
    rowBytes += size_t(w) * (c.pixelType == 1 ? 2 : 4);
  }
  Reader r{data, length, h.pixelDataStart};
  // RGBA default: alpha 1, everything else 0 until a chunk overwrites it -
  // `out` is caller-allocated, uninitialized memory otherwise.
  for (int64_t i = 0; i < int64_t(w) * height; ++i) {
    out[i * 4 + 0] = out[i * 4 + 1] = out[i * 4 + 2] = 0;
    out[i * 4 + 3] = 1;
  }
  for (int32_t chunk = 0; chunk < height; ++chunk) {
    int32_t y;
    uint32_t dataSize;
    if (!r.i32(y) || !r.get(&dataSize, 4))
      return false;
    const size_t rowStart = r.pos;
    if (dataSize != rowBytes || r.pos + dataSize > r.length)
      return false;
    const int32_t row = y - h.minY;
    if (row < 0 || row >= height)
      return false;
    for (int idx : order) {
      const auto &c = h.channels[idx];
      const int channel = c.name == "R"   ? 0
                           : c.name == "G" ? 1
                           : c.name == "B" ? 2
                           : c.name == "A" ? 3
                                           : -1;
      const size_t bytes = size_t(w) * (c.pixelType == 1 ? 2 : 4);
      if (channel < 0) {
        if (!r.skip(bytes))
          return false;
        continue;
      }
      for (int32_t x = 0; x < w; ++x) {
        float v;
        if (c.pixelType == 1) {
          uint16_t half;
          if (!r.get(&half, 2))
            return false;
          v = halfToFloat(half);
        } else if (!r.get(&v, 4))
          return false;
        out[(size_t(row) * w + x) * 4 + channel] = v;
      }
    }
    r.pos = rowStart + dataSize;
  }
  return true;
}

} // namespace cpp3::exr
