// Stands in for Emscripten's WebGL context calls, for cpp/web.cpp to compile
// unchanged on Linux and Windows. There is one real GLES3 context, made by
// SDL before main() runs any JS, so these just hand out bookkeeping ids.
#pragma once
#include <GLES3/gl3.h>
#include <cstring>
#include <unordered_set>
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
inline std::unordered_set<int> &desktopContexts() {
  static std::unordered_set<int> ids;
  return ids;
}
// selector is unused: one real GPU context serves every logical canvas.
inline EMSCRIPTEN_WEBGL_CONTEXT_HANDLE
emscripten_webgl_create_context(const char *, const EmscriptenWebGLContextAttributes *) {
  static int next = 0;
  desktopContexts().insert(++next);
  return next;
}
inline EMSCRIPTEN_RESULT
emscripten_webgl_make_context_current(EMSCRIPTEN_WEBGL_CONTEXT_HANDLE id) {
  return desktopContexts().count(id) ? EMSCRIPTEN_RESULT_SUCCESS : -1;
}
inline void
emscripten_webgl_destroy_context(EMSCRIPTEN_WEBGL_CONTEXT_HANDLE id) {
  desktopContexts().erase(id);
}
inline bool emscripten_webgl_enable_extension(EMSCRIPTEN_WEBGL_CONTEXT_HANDLE,
                                               const char *name) {
  const auto all = (const char *)glGetString(GL_EXTENSIONS);
  return all && strstr(all, name);
}
