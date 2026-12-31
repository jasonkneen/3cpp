// The functions every engine gives JavaScript, for the native apps to bind. The
// browser gets them from Emscripten. A name that an engine does not define
// fails its build, and tests/host.mjs finds any that is missing from here.
#pragma once
#define SHARED_BINDINGS(BIND) \
  BIND(activate) BIND(area) BIND(arrangeItems) BIND(attachment)               \
  BIND(beginOcclusion) BIND(endOcclusion) BIND(resolveOcclusion) BIND(pollOcclusion) \
  BIND(blockTexture) BIND(blockLevel)                                         \
  BIND(attribute) BIND(dropAttribute) BIND(backdrop) BIND(bindTarget) BIND(clearFrame)            \
  BIND(clipDrop) BIND(clipKeep) BIND(clipSample) BIND(compileProbe)           \
  BIND(compileProgram) BIND(constant) BIND(copyFramebuffer) BIND(copyImage) BIND(cubeFace)    \
  BIND(cubeMipmaps) BIND(dataTexture)                                         \
  BIND(dataTextureRegion) BIND(dataTextureLevel) BIND(destroy) BIND(draw) BIND(dropCopies)            \
  BIND(dropTarget) BIND(exrDecode) BIND(exrHeader)                            \
  BIND(filterProbe) BIND(findNormals) BIND(findPalette) BIND(finish)          \
  BIND(forget) BIND(fromHalf) BIND(gltfAccessor) BIND(gltfBounds)             \
  BIND(hdrDecode) BIND(lights) BIND(makeTarget) BIND(measure)                \
  BIND(measureSkin) BIND(movePoints) BIND(orderInstances)                      \
  BIND(packPlanes) BIND(placeItemCopy) BIND(prefilterEquirect)                \
  BIND(prefilterPlan) BIND(programInputs) BIND(radianceFilter)                \
  BIND(radianceFilterCube)                                                    \
  BIND(rayReach) BIND(rayStrike) BIND(rayStruck) BIND(readPixels)             \
  BIND(release) BIND(replaceItem) BIND(reset) BIND(setEye) BIND(setLocal)     \
  BIND(setSun) BIND(shapeEdges) BIND(shapeMake) BIND(shapeTake)               \
  BIND(sortQueue) BIND(stlDecodeBinary)                                      \
  BIND(texture) BIND(textureLevel) BIND(toHalf) BIND(upload)                 \
  BIND(uploadCopies) BIND(uploadPlanes) BIND(weld)
// The same, for the functions of namespace nodes3d.
#define NODE_BINDINGS(BIND) \
  BIND(nodeAlloc) BIND(nodeFree) BIND(nodeAttach) BIND(nodeDetach)            \
  BIND(nodeAddress) BIND(nodePlace) BIND(nodeCompose)                         \
  BIND(nodeResolveQuaternion) BIND(worldUpdate) BIND(nodeLayout)
// Functions only the native apps give JavaScript: the browser decodes Draco
// with its own separate, lazily-fetched build (cpp/draco-web.cpp) instead of
// linking cpp/draco.hpp into the page's own module, so these are not in
// SHARED_BINDINGS and the web build does not define them.
#define NATIVE_BINDINGS(BIND) \
  BIND(dracoAttribute) BIND(dracoClose) BIND(dracoFaceCount)                  \
  BIND(dracoAttributeSize) BIND(dracoNamedAttribute) BIND(dracoReadAttribute) \
  BIND(dracoIndices) BIND(dracoOpen)
// The same, for the functions of namespace cpp3::passes (built-in
// post-processing: EffectComposer's own chain runs through these instead of
// JS's per-pass loop).
#define PASS_BINDINGS(BIND) \
  BIND(composePasses) BIND(createBloom) BIND(resizeBloom) BIND(dropBloom)    \
  BIND(createSmaa) BIND(resizeSmaa) BIND(dropSmaa)

// The native Metal backend accepts the same kernels as WebGPU. GLES builds
// have no compute bindings.
#define METAL_COMPUTE_BINDINGS(BIND)                                         \
  BIND(attachStorage) BIND(detachStorage) BIND(storageStream) BIND(setStorageInput) \
  BIND(storageImage) BIND(makeKernel) BIND(freeKernel) BIND(dispatchKernel)   \
  BIND(startTimestamp) BIND(stopTimestamp) BIND(readTimestamps)               \
  BIND(readStorage) BIND(writeStorage) BIND(readTexture) BIND(waitStorage)
