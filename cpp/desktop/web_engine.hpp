// Binds cpp/web.cpp's GLES3 engine into quickjs-ng, the way cpp/metal.hpp
// binds the Metal engine into JavaScriptCore. src/mac.js reads the result as
// `__metal` on every native platform, Linux and Windows included. Include
// this only from a translation unit that has already defined API and
// textually included ../web.cpp (cpp/desktop/main.cpp does), so every name
// BIND reaches is the real function, with its real types, in the same TU.
#pragma once
#include "../bindings.hpp"
#include "qjs_bind.hpp"
// src/mac.js calls _create the way Metal's own 4-argument create() takes it
// (no selector: there is one real window, not a chosen canvas); web.cpp's
// own create() keeps the selector WebGL needs. This gives JS the Metal-shaped
// call and passes GLES3 an empty one, same as attachSurface already ignores.
static int desktopCreate(int aa, int alpha, int preserve, int stencil) {
  ensureGL(); // main.cpp: the one real GL context, made on first use.
  return create("", aa, alpha, preserve, stencil);
}
// Called with the canvas's size before anything is drawn, as on the Mac. A
// window has its own size, set by the window system instead (SDL's resize
// events on the windowed path, or the first ever canvas not having its own
// fbo at all on the headless path - there is nothing to do for it here).
static void resize(int w, int h) {
  auto &c = desktopContexts().at(current->ctx);
  w = std::max(1, w);
  h = std::max(1, h);
  if (c.width == w && c.height == h)
    return;
  if (!egl::display && !c.fbo)
    return; // the window itself on the windowed path
  GLint target = 0;
  glGetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING, &target);
  if (egl::display) {
    if (!egl::resize(c.surface, w, h))
      throw std::runtime_error("The canvas is too large");
    c.width = w;
    c.height = h;
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
  } else {
    makeWindowedTarget(c, w, h); // rebuilds c.fbo/color/depth and c.width/height
    glBindFramebuffer(GL_FRAMEBUFFER, c.fbo);
  }
  glDisable(GL_SCISSOR_TEST);
  glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
  clearFrame(true, true, true, 0, 0, 0, 0);
  glBindFramebuffer(GL_FRAMEBUFFER, target);
}
// clusterTriangles/dropClusters/drawClusters hand JS a real heap pointer, not
// an offset into the shared arena (cpp/arena.hpp): wasm32 can treat any
// pointer as a HEAPU8 offset, a 64-bit native build cannot. Left unbound here
// until cpp/web.cpp's own API gives them an arena-relative handle instead.
static JSValue webEngine(JSContext *js) {
  const auto object = shared::module(js);
#define BIND(name) shared::bind<name>(js, object, "_" #name);
  SHARED_BINDINGS(BIND) NATIVE_BINDINGS(BIND)
  shared::bind<desktopCreate>(js, object, "_create");
  BIND(resize)
  BIND(attachSurface) BIND(programName) BIND(textureName) BIND(adoptTexture)
  BIND(stageSource) BIND(linkStages) BIND(submitBound) BIND(runFeedback)
#undef BIND
#define BIND(name) shared::bind<nodes3d::name>(js, object, "_" #name);
  NODE_BINDINGS(BIND)
#undef BIND
  // web.cpp's own passes.hpp functions, textually included above, same as
  // cpp/metal.hpp binds them - these were missing until now, leaving
  // src/webgl.js's wrapper methods present but unusable on native Linux.
#define BIND(name) shared::bind<cpp3::passes::name>(js, object, "_" #name);
  PASS_BINDINGS(BIND)
#undef BIND
  return object;
}
