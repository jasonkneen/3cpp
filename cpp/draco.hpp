#pragma once
#include "draco/compression/decode.h"
#include "draco/mesh/mesh.h"
#include <cstdint>
#include <memory>

// One synchronous open/read/close sequence per decoder instance. Both the
// standalone browser module and the native host link this same decoder.
namespace cpp3::draco {
struct Decoded {
  std::unique_ptr<::draco::PointCloud> points;
  ::draco::Mesh *mesh = nullptr;
};
inline Decoded &pending() {
  static Decoded value;
  return value;
}
inline void dracoClose() { pending() = {}; }

inline uint32_t dracoOpen(const uint8_t *data, uint32_t length) {
  dracoClose();
  ::draco::DecoderBuffer buffer;
  buffer.Init(reinterpret_cast<const char *>(data), length);
  ::draco::Decoder decoder;
  const auto type = decoder.GetEncodedGeometryType(&buffer);
  if (!type.ok()) return 0;
  auto result = decoder.DecodePointCloudFromBuffer(&buffer);
  if (!result.ok() || !result.value() || !result.value()->num_points())
    return 0;
  auto &geometry = pending();
  geometry.points = std::move(result).value();
  if (type.value() == ::draco::TRIANGULAR_MESH)
    geometry.mesh = static_cast<::draco::Mesh *>(geometry.points.get());
  // glTF accessors supply their own normalization. Keep integer component
  // values raw here so reading into floats won't normalize them twice.
  for (int i = 0; i < geometry.points->num_attributes(); ++i)
    geometry.points->attribute(i)->set_normalized(false);
  return geometry.points->num_points();
}

inline uint32_t dracoFaceCount() {
  const auto *mesh = pending().mesh;
  return mesh ? mesh->num_faces() : 0;
}
inline int dracoNamedAttribute(int type) {
  using Attribute = ::draco::GeometryAttribute;
  const auto &points = pending().points;
  if (!points || type < 0 || type >= Attribute::NAMED_ATTRIBUTES_COUNT)
    return -1;
  const auto *a = points->GetNamedAttribute(static_cast<Attribute::Type>(type));
  return a ? static_cast<int>(a->unique_id()) : -1;
}
inline int dracoAttributeSize(uint32_t id) {
  const auto &points = pending().points;
  const auto *a = points ? points->GetAttributeByUniqueId(id) : nullptr;
  return a ? a->num_components() : 0;
}

template<class T>
inline bool readValues(const ::draco::PointAttribute &a, uint32_t count,
                       uint32_t size, void *out) {
  auto *dst = static_cast<T *>(out);
  for (::draco::PointIndex i(0); i < count; ++i) {
    if (!a.ConvertValue<T>(a.mapped_index(i), static_cast<int8_t>(size), dst))
      return false;
    dst += size;
  }
  return true;
}

// Use the requested array's component type throughout. Converting joint or
// feature IDs through float first loses precision beyond 24 bits.
inline int dracoReadAttribute(uint32_t id, uint32_t size, uint32_t type, void *out) {
  const auto &points = pending().points;
  if (!points || !out || !size || size > 127) return 0;
  const auto *a = points->GetAttributeByUniqueId(id);
  if (!a || a->num_components() != size) return 0;
  const uint32_t n = points->num_points();
  switch (type) {
  case 5120: return readValues<int8_t>(*a, n, size, out);
  case 5121: return readValues<uint8_t>(*a, n, size, out);
  case 5122: return readValues<int16_t>(*a, n, size, out);
  case 5123: return readValues<uint16_t>(*a, n, size, out);
  case 5124: return readValues<int32_t>(*a, n, size, out);
  case 5125: return readValues<uint32_t>(*a, n, size, out);
  case 5126: return readValues<float>(*a, n, size, out);
  default: return 0;
  }
}
inline int dracoAttribute(uint32_t id, uint32_t size, float *out) {
  return dracoReadAttribute(id, size, 5126, out);
}
inline int dracoIndices(uint32_t *out) {
  const auto *mesh = pending().mesh;
  if (!mesh || !out) return 0;
  for (::draco::FaceIndex f(0); f < mesh->num_faces(); ++f) {
    const auto &face = mesh->face(f);
    for (int corner = 0; corner < 3; ++corner)
      *out++ = face[corner].value();
  }
  return 1;
}
} // namespace cpp3::draco
