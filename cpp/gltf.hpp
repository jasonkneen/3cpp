#pragma once
#include <cstdint>
#include <cstring>
#include <vector>
// glTF 2 accessor decoding. Every offset, count and stride is checked in
// 64-bit before any byte is read: the file is treated as hostile. JavaScript
// frames the GLB container and parses the JSON itself (DataView and
// JSON.parse are already bounds-checked and faster than reimplementing
// them); this only walks the already-trusted accessor fields to decode the
// binary chunk, and builds Three.js-style objects from the result.
namespace cpp3::gltf {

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
  if (!out)
    return 0;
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
