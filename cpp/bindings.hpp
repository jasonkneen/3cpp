// The functions every engine gives JavaScript, for the native apps to bind. The
// browser gets them from Emscripten. A name that an engine does not define
// fails its build, and tests/host.mjs finds any that is missing from here.
#pragma once
#define SHARED_BINDINGS(BIND) \
  BIND(activate) BIND(area) BIND(arrangeItems) BIND(attachment)               \
  BIND(attribute) BIND(backdrop) BIND(bindTarget) BIND(clearFrame)            \
  BIND(clipDrop) BIND(clipKeep) BIND(clipSample) BIND(compileProbe)           \
  BIND(compileProgram) BIND(constant) BIND(cubeMipmaps) BIND(dataTexture)     \
  BIND(destroy) BIND(draw) BIND(dropCopies) BIND(dropTarget)                  \
  BIND(filterProbe) BIND(findNormals) BIND(findPalette) BIND(finish)          \
  BIND(forget) BIND(fromHalf) BIND(gltfAccessor) BIND(gltfBounds)             \
  BIND(lights) BIND(makeTarget) BIND(measure) BIND(movePoints)                \
  BIND(packPlanes) BIND(placeItemCopy) BIND(prefilterEquirect)                \
  BIND(prefilterPlan) BIND(programInputs) BIND(radianceFilter)                \
  BIND(rayReach) BIND(rayStrike) BIND(rayStruck) BIND(readPixels)             \
  BIND(release) BIND(replaceItem) BIND(reset) BIND(setEye) BIND(setLocal)     \
  BIND(setSun) BIND(shapeEdges) BIND(shapeMake) BIND(shapeTake)               \
  BIND(sortQueue) BIND(texture) BIND(textureLevel) BIND(toHalf) BIND(upload)  \
  BIND(uploadCopies) BIND(uploadPlanes) BIND(weld)
// The same, for the functions of namespace nodes3d.
#define NODE_BINDINGS(BIND) \
  BIND(nodeAlloc) BIND(nodeFree) BIND(nodeAttach) BIND(nodeDetach)            \
  BIND(nodeAddress) BIND(nodePlace) BIND(nodeCompose)                         \
  BIND(nodeResolveQuaternion) BIND(worldUpdate) BIND(nodeLayout)
// The same, for the functions of namespace cpp3::passes (built-in
// post-processing: EffectComposer's own chain runs through these instead of
// JS's per-pass loop).
#define PASS_BINDINGS(BIND) \
  BIND(composePasses) BIND(createBloom) BIND(resizeBloom) BIND(dropBloom)    \
  BIND(createSmaa) BIND(resizeSmaa) BIND(dropSmaa)
