// One copy of the block layout rules for the browser and native uploaders.
// Formats passed by the host are the linear GL enum, plus a separate sRGB bit.
#pragma once
#include <cstdint>
#include <vector>

namespace blocks {
constexpr unsigned RGBA = 1023, RGB1 = 33776, BC1 = 33777, BC2 = 33778,
                   BC3 = 33779, BC4 = 36283, BC4S = 36284, BC5 = 36285,
                   BC5S = 36286, BC7 = 36492, BC6S = 36494, BC6 = 36495,
                   ETC1 = 36196, R11 = 37488, R11S = 37489, RG11 = 37490,
                   RG11S = 37491, ETC2 = 37492, ETC2A = 37496, ASTC = 37808;
struct Layout {
  unsigned x, y, bytes;
  unsigned across(unsigned w) const { return (w + x - 1) / x; }
  unsigned down(unsigned h) const { return (h + y - 1) / y; }
  unsigned row(unsigned w) const { return across(w) * bytes; }
  size_t size(unsigned w, unsigned h) const { return size_t(row(w)) * down(h); }
};
static Layout layout(unsigned format) {
  constexpr Layout astc[] = {{4,4,16},{5,4,16},{5,5,16},{6,5,16},{6,6,16},
      {8,5,16},{8,6,16},{8,8,16},{10,5,16},{10,6,16},{10,8,16},{10,10,16},
      {12,10,16},{12,12,16}};
  if (format - ASTC < 14) return astc[format - ASTC];
  switch (format) {
  case RGBA: return {1,1,4};
  case RGB1: case BC1: case BC4: case BC4S:
  case ETC1: case ETC2: case R11: case R11S: return {4,4,8};
  case BC2: case BC3: case BC5: case BC5S: case BC6: case BC6S: case BC7:
  case ETC2A: case RG11: case RG11S: return {4,4,16};
  default: return {1,1,0};
  }
}

// On devices without S3TC/RGTC, or for unaligned base levels, expand once
// on upload. Authored mips, transparency and the sRGB sampler are preserved.
static bool canExpand(unsigned f) {
  return (f >= RGB1 && f <= BC3) || f == BC4 || f == BC5;
}
using Byte = uint8_t;
static unsigned le16(const Byte *p) { return p[0] | (p[1] << 8); }
static void channel(const Byte *p, Byte *dst) {
  unsigned table[8] = {p[0],p[1],0,0,0,0,0,255};
  const int n = p[0] > p[1] ? 7 : 5;
  for (int k = 1; k < n; ++k)
    table[k+1] = ((n-k)*p[0] + k*p[1] + n/2) / n;
  uint64_t code = 0;
  for (int k = 7; k >= 2; --k) code = (code << 8) | p[k];
  for (int i = 0; i < 16; ++i, code >>= 3)
    dst[4*i] = Byte(table[code & 7]);
}
static void unpack(unsigned f, const Byte *p, Byte *out) {
  if (f == BC4 || f == BC5) {
    for (int i = 0; i < 16; ++i) out[4*i+3] = 255;
    channel(p,out);
    if (f == BC5) channel(p+8,out+1);
    return;
  }
  const Byte *q = p + (f == BC2 || f == BC3 ? 8 : 0);
  const bool three = (f == RGB1 || f == BC1) && le16(q) <= le16(q+2);
  unsigned rgb[4][3] = {};
  for (int i = 0; i < 2; ++i) {
    const unsigned c = le16(q+2*i), r = c>>11, g = (c>>5)&63, b = c&31;
    rgb[i][0] = (r<<3) | (r>>2);
    rgb[i][1] = (g<<2) | (g>>4);
    rgb[i][2] = (b<<3) | (b>>2);
  }
  for (int i = 0; i < 3; ++i) {
    const auto a = rgb[0][i], b = rgb[1][i];
    rgb[2][i] = three ? (a+b)/2 : (2*a+b+1)/3;
    rgb[3][i] = three ? 0 : (a+2*b+1)/3;
  }
  for (int i = 0; i < 16; ++i) {
    const unsigned index = (q[4+i/4] >> (2*(i%4))) & 3;
    for (int j = 0; j < 3; ++j) out[4*i+j] = Byte(rgb[index][j]);
    out[4*i+3] = three && index == 3 && f == BC1 ? 0 : 255;
    if (f == BC2) out[4*i+3] = ((p[i/2] >> (4*(i%2))) & 15)*17;
  }
  if (f == BC3) channel(p,out+3);
}
static bool create(unsigned id, unsigned w, unsigned h, unsigned depth,
                   unsigned levels, unsigned format, unsigned how, bool cube, bool srgb);
static void write(unsigned id, unsigned level, unsigned slice, unsigned w, unsigned h,
                  unsigned format, const Byte *data, Layout layout);
} // namespace blocks

// Returns the chosen storage format. Zero indicates the device cannot sample
// this format and the engine has no decoder for it.
API unsigned blockTexture(unsigned id, unsigned w, unsigned h, unsigned depth,
                          unsigned levels, unsigned f, unsigned how, bool cube, bool srgb) {
  if (!w || !h || !levels || !depth || !blocks::layout(f).bytes) return 0;
  if (blocks::create(id,w,h,depth,levels,f,how,cube,srgb)) return f;
  if (blocks::canExpand(f) && blocks::create(id,w,h,depth,levels,blocks::RGBA,how,cube,srgb))
    return blocks::RGBA;
  return 0;
}
API bool blockLevel(unsigned id, unsigned level, unsigned slice, unsigned w, unsigned h,
                    unsigned f, unsigned stored, const uint8_t *bytes, unsigned length) {
  const auto source = blocks::layout(f);
  if (!source.bytes || source.size(w,h) != length) return false;
  if (stored == f) {
    blocks::write(id,level,slice,w,h,f,bytes,source);
    return true;
  }
  if (stored != blocks::RGBA || !blocks::canExpand(f)) return false;
  std::vector<uint8_t> pixels(size_t(w)*h*4);
  for (unsigned y=0; y<h; y+=4)
    for (unsigned x=0; x<w; x+=4) {
      uint8_t tile[64] = {};
      blocks::unpack(f,bytes,tile);
      bytes += source.bytes;
      for (unsigned j=0; j<4 && y+j<h; ++j)
        std::memcpy(pixels.data()+4*((y+j)*w+x),tile+16*j,4*std::min(4u,w-x));
    }
  blocks::write(id,level,slice,w,h,stored,pixels.data(),blocks::layout(stored));
  return true;
}
