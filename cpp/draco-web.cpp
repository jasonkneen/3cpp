// The browser's own Draco decoder: a standalone module (see tools/wasm.sh's
// -sSTANDALONE_WASM), fetched and instantiated by src/draco.js only when a
// glTF file actually uses KHR_draco_mesh_compression, instead of being
// linked into the engine every page loads. Native apps link cpp/draco.hpp
// straight into their own engine module instead (see cpp/api.hpp).
#include "draco.hpp"
#include <cstdint>

extern "C" {
uint32_t dracoOpen(const uint8_t *data, uint32_t length) {
  return cpp3::draco::dracoOpen(data, length);
}
uint32_t dracoFaceCount() { return cpp3::draco::dracoFaceCount(); }
int dracoAttribute(uint32_t uniqueId, uint32_t size, float *out) {
  return cpp3::draco::dracoAttribute(uniqueId, size, out);
}
int dracoNamedAttribute(int type) {
  return cpp3::draco::dracoNamedAttribute(type);
}
int dracoAttributeSize(uint32_t id) {
  return cpp3::draco::dracoAttributeSize(id);
}
int dracoReadAttribute(uint32_t id, uint32_t size, uint32_t type, void *out) {
  return cpp3::draco::dracoReadAttribute(id, size, type, out);
}
int dracoIndices(uint32_t *out) { return cpp3::draco::dracoIndices(out); }
void dracoClose() { cpp3::draco::dracoClose(); }
}
