#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <vector>
// Radiance (.hdr) pixel decoding for HDRLoader (RGBELoader is three's old,
// deprecated name for the same format). The ASCII header is parsed by the
// loader in JavaScript - a regex over a string has no overrun risk, same
// reasoning as gltf.hpp's own comment on why its JSON stays in JS - only the
// scanline data is decoded here, where every count and offset is something
// an attacker fully controls. Every read is bounds-checked against `length`
// before it happens; malformed input returns false instead of reading past it.
namespace cpp3::hdr {

// One RGBE byte quad -> linear RGBA, alpha always 1. scale = 2^(e-128)/255,
// matching real three's RGBEByteToRGBFloat exactly (e==0 means black).
inline void rgbeToFloat(const uint8_t rgbe[4], float out[4]) {
  const float scale =
      rgbe[3] ? std::ldexp(1.0f / 255.0f, int(rgbe[3]) - 128) : 0.0f;
  out[0] = rgbe[0] * scale;
  out[1] = rgbe[1] * scale;
  out[2] = rgbe[2] * scale;
  out[3] = 1.0f;
}
// IEEE-754 binary32 -> binary16, round-to-nearest-even omitted (matches
// cpp/api.hpp's own toHalf(), duplicated here so this header stays
// self-contained the way environment.hpp's srgbToLinear does).
inline uint16_t floatToHalf(float value) {
  union {
    float f;
    uint32_t u;
  } bits{value};
  const unsigned sign = (bits.u >> 16) & 0x8000;
  int exponent = int((bits.u >> 23) & 255) - 127;
  unsigned fraction = bits.u & 0x7fffff;
  if (exponent > 15)
    return sign | (exponent == 128 && fraction ? 0x7e00 : 0x7bff);
  if (exponent < -24)
    return sign;
  if (exponent < -14)
    return sign | ((fraction | 0x800000) >> (-exponent - 1));
  return sign | ((exponent + 15) << 10) | (fraction >> 13);
}
inline void writeTexel(const float rgba[4], bool half, void *out) {
  if (half) {
    uint16_t *h = static_cast<uint16_t *>(out);
    for (int c = 0; c < 4; ++c)
      h[c] = floatToHalf(std::min(rgba[c], 65504.0f));
  } else {
    std::memcpy(out, rgba, 4 * sizeof(float));
  }
}
// Decodes `h` new-style run-length-encoded scanlines of `w` texels each -
// the layout real three's own HDRLoader supports (and the only one most
// encoders write). Every scanline starts 2,2,hi,lo (hi<<8|lo == w); its four
// channels (R,G,B,E) are each a run-length stream: a count over 128 repeats
// the next byte (count-128) times, otherwise count literal bytes follow.
inline bool decodeScanlines(const uint8_t *data, size_t length, int w, int h,
                            bool half, uint8_t *out, size_t texelBytes) {
  std::vector<uint8_t> scan(size_t(w) * 4);
  size_t pos = 0;
  for (int row = 0; row < h; ++row) {
    if (pos + 4 > length)
      return false;
    if (data[pos] != 2 || data[pos + 1] != 2 ||
        unsigned((data[pos + 2] << 8) | data[pos + 3]) != unsigned(w))
      return false;
    pos += 4;
    size_t ptr = 0;
    const size_t ptrEnd = scan.size();
    while (ptr < ptrEnd) {
      if (pos >= length)
        return false;
      unsigned count = data[pos++];
      const bool run = count > 128;
      if (run)
        count -= 128;
      if (!count || ptr + count > ptrEnd)
        return false;
      if (run) {
        if (pos >= length)
          return false;
        std::fill_n(scan.begin() + ptr, count, data[pos++]);
      } else {
        if (pos + count > length)
          return false;
        std::copy_n(data + pos, count, scan.begin() + ptr);
        pos += count;
      }
      ptr += count;
    }
    uint8_t *dst = out + size_t(row) * w * texelBytes;
    for (int i = 0; i < w; ++i) {
      const uint8_t rgbe[4] = {scan[i], scan[size_t(w) + i],
                               scan[size_t(w) * 2 + i],
                               scan[size_t(w) * 3 + i]};
      float rgba[4];
      rgbeToFloat(rgbe, rgba);
      writeTexel(rgba, half, dst + size_t(i) * texelBytes);
    }
  }
  return true;
}
// `data[0..length)` is everything after the ASCII header. Old-style files
// (width outside [8,0x7fff], or the first bytes aren't a 2,2 RLE marker)
// store exactly w*h flat RGBE quads with no scanline framing at all -
// matches real three's own fallback branch.
inline bool decodePixels(const uint8_t *data, size_t length, int w, int h,
                         bool half, void *out) {
  if (w < 1 || h < 1)
    return false;
  const size_t texelBytes = half ? 8 : 16;
  uint8_t *dst = static_cast<uint8_t *>(out);
  if (w < 8 || w > 0x7fff || length < 4 || data[0] != 2 || data[1] != 2 ||
      (data[2] & 0x80)) {
    const size_t need = size_t(w) * size_t(h) * 4;
    if (length != need)
      return false;
    for (size_t i = 0; i < size_t(w) * size_t(h); ++i) {
      float rgba[4];
      rgbeToFloat(data + i * 4, rgba);
      writeTexel(rgba, half, dst + i * texelBytes);
    }
    return true;
  }
  return decodeScanlines(data, length, w, h, half, dst, texelBytes);
}

} // namespace cpp3::hdr
