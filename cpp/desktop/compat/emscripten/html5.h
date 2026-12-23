// Stands in for Emscripten's WebGL context calls, for cpp/web.cpp to compile
// unchanged on Linux and Windows. On the headless EGL path (no window
// system: this project's Spark node) each canvas gets its own real EGL
// context from egl::createContext, honouring its own antialias flag, the
// way a real browser's own per-canvas contexts do. On the windowed SDL path
// there is still only the one real context SDL made before main() runs any
// JS, so every canvas there shares it regardless of antialias - a known,
// narrower gap than the headless path had until egl.hpp grew per-context
// support.
#pragma once
#include "../egl.hpp"
#include <GLES3/gl3.h>
#include <cstring>
#include <unordered_map>
typedef int EMSCRIPTEN_WEBGL_CONTEXT_HANDLE;
typedef int EMSCRIPTEN_RESULT;
#define EMSCRIPTEN_RESULT_SUCCESS 0
struct EmscriptenWebGLContextAttributes {
  int majorVersion = 2, minorVersion = 0;
  bool alpha = true, depth = true, stencil = false, antialias = true,
       premultipliedAlpha = true, preserveDrawingBuffer = false;
};
inline void
emscripten_webgl_init_context_attributes(EmscriptenWebGLContextAttributes *a) {
  *a = {};
}
inline std::unordered_map<int, egl::Surface> &desktopContexts() {
  static std::unordered_map<int, egl::Surface> ids;
  return ids;
}
// selector is unused: there is one canvas-sized pbuffer either way.
inline EMSCRIPTEN_WEBGL_CONTEXT_HANDLE emscripten_webgl_create_context(
    const char *, const EmscriptenWebGLContextAttributes *attrs) {
  static int next = 0;
  const int id = ++next;
  // egl::display is only set up on the headless path; the windowed SDL path
  // has no second real context to give this canvas, so it keeps sharing
  // the one SDL made (an empty Surface: make_context_current below is then
  // a no-op, since that context is already current).
  desktopContexts()[id] = egl::display
                               ? egl::createContext(attrs->antialias, attrs->alpha)
                               : egl::Surface{};
  return id;
}
inline EMSCRIPTEN_RESULT
emscripten_webgl_make_context_current(EMSCRIPTEN_WEBGL_CONTEXT_HANDLE id) {
  const auto it = desktopContexts().find(id);
  if (it == desktopContexts().end())
    return -1;
  if (!egl::display || egl::makeCurrent(it->second))
    return EMSCRIPTEN_RESULT_SUCCESS;
  return -1;
}
inline void
emscripten_webgl_destroy_context(EMSCRIPTEN_WEBGL_CONTEXT_HANDLE id) {
  const auto it = desktopContexts().find(id);
  if (it == desktopContexts().end())
    return;
  if (it->second.surface)
    egl::eglDestroySurface(egl::display, it->second.surface);
  // The first context anchors every other one's shared objects (textures,
  // programs, buffers): freeing it while any of those still exist would
  // take the objects with it. Every later canvas's own context has no such
  // dependent, so it is safe - and needed, or it leaks - to free here.
  if (it->second.ctx && it->second.ctx != egl::firstContext)
    egl::eglDestroyContext(egl::display, it->second.ctx);
  desktopContexts().erase(it);
}
inline bool emscripten_webgl_enable_extension(EMSCRIPTEN_WEBGL_CONTEXT_HANDLE,
                                               const char *name) {
  const auto all = (const char *)glGetString(GL_EXTENSIONS);
  return all && strstr(all, name);
}
