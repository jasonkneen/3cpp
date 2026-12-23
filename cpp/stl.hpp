#pragma once
#include <cstdint>
#include <cstring>
// Binary STL facet decoding for STLLoader. The 80-byte header and the
// uint32 face count right after it are read by the loader in JavaScript -
// fixed-size, no overrun risk, same reasoning as hdr.hpp's own header -
// only the facet records (attacker-sized by that count) are decoded here.
// Pure byte reinterpretation, no floating-point arithmetic of its own, so
// there is no rounding to keep in step with anything JS does.
namespace cpp3::stl {

// `bytes` starts at the file's facet records (offset 84, after the header
// and face count the loader already read); `faces` is that count. Each
// facet is 50 bytes: a little-endian float32 normal, three little-endian
// float32 vertices, then a 2-byte attribute field this ignores (matching
// real three's STLLoader, which does not read vertex colors from it unless
// a "COLOR=" header marker was found - handled by the loader in JS, since
// it only touches the header). `positions`/`normals` are each faces*9
// floats (3 vertices per face, xyz each); every vertex of a face gets that
// face's one normal copied to it, exactly as the file stores it - never
// recomputed, matching real three even for a degenerate (0,0,0) normal.
inline bool decodeBinary(const uint8_t *bytes, uint32_t length, uint32_t faces,
                          float *positions, float *normals) {
  const size_t faceBytes = 50, need = size_t(faces) * faceBytes;
  if (length < need)
    return false;
  for (uint32_t f = 0; f < faces; ++f) {
    const uint8_t *facet = bytes + size_t(f) * faceBytes;
    float normal[3];
    std::memcpy(normal, facet, 3 * sizeof(float));
    for (int v = 0; v < 3; ++v) {
      float vertex[3];
      std::memcpy(vertex, facet + (1 + v) * 3 * sizeof(float), 3 * sizeof(float));
      const size_t at = (size_t(f) * 3 + v) * 3;
      positions[at] = vertex[0];
      positions[at + 1] = vertex[1];
      positions[at + 2] = vertex[2];
      normals[at] = normal[0];
      normals[at + 1] = normal[1];
      normals[at + 2] = normal[2];
    }
  }
  return true;
}

} // namespace cpp3::stl
