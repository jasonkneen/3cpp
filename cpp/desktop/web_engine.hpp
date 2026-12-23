// Binds cpp/web.cpp's GLES3 engine into quickjs-ng, the way cpp/metal.hpp
// binds the Metal engine into JavaScriptCore. src/mac.js reads the result as
// `__metal` on every native platform, Linux and Windows included. Include
// this only from a translation unit that has already defined API and
// textually included ../web.cpp (cpp/desktop/main.cpp does), so every name
// BIND reaches is the real function, with its real types, in the same TU.
#pragma once
#include "qjs_bind.hpp"
// src/mac.js calls _create the way Metal's own 3-argument create() takes it
// (no selector: there is one real window, not a chosen canvas); web.cpp's
// own create() keeps the selector WebGL needs. This gives JS the Metal-shaped
// call and passes GLES3 an empty one, same as attachSurface already ignores.
static int desktopCreate(int aa, int alpha, int preserve) {
  return create("", aa, alpha, preserve);
}
// clusterTriangles/dropClusters/drawClusters hand JS a real heap pointer, not
// an offset into the shared arena (cpp/arena.hpp): wasm32 can treat any
// pointer as a HEAPU8 offset, a 64-bit native build cannot. Left unbound here
// until cpp/web.cpp's own API gives them an arena-relative handle instead.
static JSValue webEngine(JSContext *js) {
  const auto object = shared::module(js);
#define BIND(name) shared::bind<name>(js, object, "_" #name);
  BIND(forget) BIND(activate) BIND(attachSurface) BIND(lights)
  shared::bind<desktopCreate>(js, object, "_create");
  BIND(compileProgram) BIND(programName) BIND(programInputs) BIND(upload)
  BIND(texture) BIND(textureLevel) BIND(dataTexture) BIND(textureName)
  BIND(attachment) BIND(cubeMipmaps) BIND(bindTarget) BIND(dropTarget)
  BIND(makeTarget) BIND(area) BIND(clearFrame) BIND(reset) BIND(adoptTexture)
  BIND(attribute) BIND(uploadCopies) BIND(dropCopies) BIND(constant)
  BIND(setEye) BIND(setSun) BIND(setLocal) BIND(draw) BIND(finish)
  BIND(backdrop) BIND(readPixels) BIND(release) BIND(destroy)
  BIND(compileProbe) BIND(filterProbe) BIND(stageSource) BIND(linkStages)
  BIND(submitBound) BIND(runFeedback)
  BIND(arrangeItems) BIND(replaceItem) BIND(placeItemCopy) BIND(sortQueue)
  BIND(uploadPlanes) BIND(packPlanes) BIND(measure) BIND(findNormals)
  BIND(movePoints) BIND(findPalette) BIND(rayReach) BIND(rayStrike)
  BIND(rayStruck) BIND(clipKeep) BIND(clipSample) BIND(clipDrop)
  BIND(shapeMake) BIND(shapeEdges) BIND(shapeTake) BIND(weld) BIND(toHalf)
  BIND(fromHalf) BIND(gltfBounds) BIND(gltfAccessor)
  BIND(prefilterPlan) BIND(prefilterEquirect) BIND(radianceFilter)
#define BINDNODE(name) shared::bind<nodes3d::name>(js, object, "_" #name);
  BINDNODE(nodeAlloc) BINDNODE(nodeFree) BINDNODE(nodeAttach)
  BINDNODE(nodeDetach) BINDNODE(nodeAddress) BINDNODE(nodePlace)
  BINDNODE(nodeCompose) BINDNODE(nodeResolveQuaternion) BINDNODE(worldUpdate)
  BINDNODE(nodeLayout)
#undef BINDNODE
#undef BIND
  return object;
}
