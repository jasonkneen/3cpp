// Binds cpp/web.cpp's GLES3 engine into quickjs-ng, the way cpp/metal.hpp
// binds the Metal engine into JavaScriptCore. src/mac.js reads the result as
// `__metal` on every native platform, Linux and Windows included. Include
// this only from a translation unit that has already defined API and
// textually included ../web.cpp (cpp/desktop/main.cpp does), so every name
// BIND reaches is the real function, with its real types, in the same TU.
#pragma once
#include "../bindings.hpp"
#include "qjs_bind.hpp"
// src/mac.js calls _create the way Metal's own 3-argument create() takes it
// (no selector: there is one real window, not a chosen canvas); web.cpp's
// own create() keeps the selector WebGL needs. This gives JS the Metal-shaped
// call and passes GLES3 an empty one, same as attachSurface already ignores.
static int desktopCreate(int aa, int alpha, int preserve) {
  ensureGL(); // main.cpp: the one real GL context, made on first use.
  return create("", aa, alpha, preserve);
}
// clusterTriangles/dropClusters/drawClusters hand JS a real heap pointer, not
// an offset into the shared arena (cpp/arena.hpp): wasm32 can treat any
// pointer as a HEAPU8 offset, a 64-bit native build cannot. Left unbound here
// until cpp/web.cpp's own API gives them an arena-relative handle instead.
static JSValue webEngine(JSContext *js) {
  const auto object = shared::module(js);
#define BIND(name) shared::bind<name>(js, object, "_" #name);
  SHARED_BINDINGS(BIND)
  shared::bind<desktopCreate>(js, object, "_create");
  BIND(attachSurface) BIND(programName) BIND(textureName) BIND(adoptTexture)
  BIND(stageSource) BIND(linkStages) BIND(submitBound) BIND(runFeedback)
  BIND(dataTextureLevel)
#undef BIND
#define BIND(name) shared::bind<nodes3d::name>(js, object, "_" #name);
  NODE_BINDINGS(BIND)
#undef BIND
  return object;
}
