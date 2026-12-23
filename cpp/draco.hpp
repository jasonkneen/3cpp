#pragma once
#include "draco/compression/decode.h"
#include "draco/mesh/mesh.h"
#include <cstdint>
#include <memory>
// Draco mesh decoding, straight from Google's own decoder source (vendored
// under cpp/draco/, decode-only: triangle meshes and point clouds, sequential
// and edgebreaker encoding -- see cpp/draco.LICENSE). One mesh is held open
// between dracoOpen and dracoClose at a time, matching how draco.js calls in:
// open, read every attribute and the index buffer, close. The file is
// Draco's own bitstream, which the decoder itself treats as hostile; nothing
// here re-checks what Decoder::DecodeMeshFromBuffer already validates.
namespace cpp3::draco {

inline std::unique_ptr<::draco::Mesh> &pendingMesh() {
  static std::unique_ptr<::draco::Mesh> mesh;
  return mesh;
}

// Decodes a compressed buffer into a mesh kept until dracoClose. Returns the
// point count on success, 0 on a bad bitstream or a point cloud with no
// faces (this only serves glTF's KHR_draco_mesh_compression, which is always
// a triangle mesh).
inline uint32_t dracoOpen(const uint8_t *data, uint32_t length) {
  ::draco::DecoderBuffer buffer;
  buffer.Init(reinterpret_cast<const char *>(data), length);
  ::draco::Decoder decoder;
  auto result = decoder.DecodeMeshFromBuffer(&buffer);
  if (!result.ok() || !result.value() || !result.value()->num_faces())
    return 0;
  pendingMesh() = std::move(result).value();
  return pendingMesh()->num_points();
}
inline uint32_t dracoFaceCount() {
  return pendingMesh() ? pendingMesh()->num_faces() : 0;
}
// Fills out (size floats per point, every point) with one attribute's
// values, converted to float but not glTF-normalized -- the same contract
// decodeAccessor has, so gltf.js applies the same normalization afterward
// either way.
inline int dracoAttribute(uint32_t uniqueId, uint32_t size, float *out) {
  auto &mesh = pendingMesh();
  if (!mesh || !out)
    return 0;
  const auto *a = mesh->GetAttributeByUniqueId(uniqueId);
  if (!a || a->num_components() != size)
    return 0;
  for (::draco::PointIndex i(0); i < mesh->num_points(); ++i)
    if (!a->ConvertValue<float>(a->mapped_index(i), (int8_t)size,
                                out + i.value() * size))
      return 0;
  return 1;
}
// Fills out (3 uint32s per face) with the triangle list.
inline int dracoIndices(uint32_t *out) {
  auto &mesh = pendingMesh();
  if (!mesh || !out)
    return 0;
  for (::draco::FaceIndex f(0); f < mesh->num_faces(); ++f) {
    const auto &face = mesh->face(f);
    out[3 * f.value()] = face[0].value();
    out[3 * f.value() + 1] = face[1].value();
    out[3 * f.value() + 2] = face[2].value();
  }
  return 1;
}
inline void dracoClose() { pendingMesh().reset(); }

} // namespace cpp3::draco
