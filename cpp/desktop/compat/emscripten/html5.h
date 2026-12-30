// Stands in for Emscripten's WebGL context calls, for cpp/web.cpp to compile
// unchanged on Linux and Windows. On the headless EGL path (no window
// system: this project's Spark node) each canvas gets its own real EGL
// context from egl::createContext, honouring its own antialias flag, the
// way a real browser's own per-canvas contexts do. On the windowed SDL path
// there is still only the one real context SDL made before main() runs any
// JS: by this project's own convention the first canvas ever created is the
// one real window (desktopCreate() in web_engine.hpp ignores every canvas's
// own selector for exactly this reason), so it keeps that context's actual
// backbuffer; every later canvas shares the same context but needs its own
// place to draw, the way a pbuffer already gives each headless canvas one,
// so it gets a synthetic framebuffer instead. Without this, two canvases on
// the windowed path were indistinguishable: both drew into the one real
// backbuffer, and whichever rendered last in a frame was what every
// canvas's own readPixels saw.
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
// Either an EGL Surface (headless path) or a synthetic framebuffer (windowed
// path, every canvas after the first). Exactly one of surface.ctx and fbo is
// ever set for a given canvas; width/height is this canvas's own size
// either way, tracked here rather than read back out of egl::Surface so
// resize() has one place to check regardless of which path made it.
struct Canvas {
  egl::Surface surface;
  unsigned fbo = 0, color = 0, depth = 0;
  int width = 0, height = 0;
};
inline std::unordered_map<int, Canvas> &desktopContexts() {
  static std::unordered_map<int, Canvas> ids;
  return ids;
}
// (Re)builds a windowed canvas's own framebuffer at a given size, freeing
// any previous one first. Depth only, no stencil: matches the pbuffer
// config egl.hpp's createContext asks for, so the two paths' canvases are
// backed the same way. Leaves the framebuffer binding as it found it.
inline void makeWindowedTarget(Canvas &c, int w, int h) {
  if (c.fbo) {
    glDeleteFramebuffers(1, &c.fbo);
    glDeleteTextures(1, &c.color);
    glDeleteRenderbuffers(1, &c.depth);
  }
  GLint prev = 0;
  glGetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING, &prev);
  glGenFramebuffers(1, &c.fbo);
  glBindFramebuffer(GL_FRAMEBUFFER, c.fbo);
  glGenTextures(1, &c.color);
  glBindTexture(GL_TEXTURE_2D, c.color);
  glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE,
              nullptr);
  glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D,
                         c.color, 0);
  glGenRenderbuffers(1, &c.depth);
  glBindRenderbuffer(GL_RENDERBUFFER, c.depth);
  glRenderbufferStorage(GL_RENDERBUFFER, GL_DEPTH_COMPONENT24, w, h);
  glFramebufferRenderbuffer(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT,
                            GL_RENDERBUFFER, c.depth);
  c.width = w;
  c.height = h;
  glBindFramebuffer(GL_FRAMEBUFFER, prev);
}
// selector is unused: there is one canvas-sized pbuffer, or one window plus
// one canvas-sized synthetic target, either way.
inline EMSCRIPTEN_WEBGL_CONTEXT_HANDLE emscripten_webgl_create_context(
    const char *, const EmscriptenWebGLContextAttributes *attrs) {
  static int next = 0;
  const int id = ++next;
  Canvas c;
  if (egl::display) {
    c.surface = egl::createContext(attrs->antialias, attrs->alpha);
    c.width = c.surface.width;
    c.height = c.surface.height;
  } else if (id > 1) {
    makeWindowedTarget(c, 300, 150);
  }
  // id == 1 on the windowed path: the real window, c.fbo stays 0 (FBO 0).
  desktopContexts()[id] = c;
  return id;
}
inline EMSCRIPTEN_RESULT
emscripten_webgl_make_context_current(EMSCRIPTEN_WEBGL_CONTEXT_HANDLE id) {
  const auto it = desktopContexts().find(id);
  if (it == desktopContexts().end())
    return -1;
  if (egl::display)
    return egl::makeCurrent(it->second.surface) ? EMSCRIPTEN_RESULT_SUCCESS
                                                 : -1;
  glBindFramebuffer(GL_FRAMEBUFFER, it->second.fbo);
  return EMSCRIPTEN_RESULT_SUCCESS;
}
inline void
emscripten_webgl_destroy_context(EMSCRIPTEN_WEBGL_CONTEXT_HANDLE id) {
  const auto it = desktopContexts().find(id);
  if (it == desktopContexts().end())
    return;
  if (it->second.surface.surface)
    egl::eglDestroySurface(egl::display, it->second.surface.surface);
  // The first context anchors every other one's shared objects (textures,
  // programs, buffers): freeing it while any of those still exist would
  // take the objects with it. Every later canvas's own context has no such
  // dependent, so it is safe - and needed, or it leaks - to free here.
  if (it->second.surface.ctx && it->second.surface.ctx != egl::firstContext)
    egl::eglDestroyContext(egl::display, it->second.surface.ctx);
  if (it->second.fbo) {
    glDeleteFramebuffers(1, &it->second.fbo);
    glDeleteTextures(1, &it->second.color);
    glDeleteRenderbuffers(1, &it->second.depth);
  }
  desktopContexts().erase(it);
}
inline bool emscripten_webgl_enable_extension(EMSCRIPTEN_WEBGL_CONTEXT_HANDLE,
                                               const char *name) {
  const auto all = (const char *)glGetString(GL_EXTENSIONS);
  // GLES 3 includes ETC2/EAC. Desktop drivers advertise the rest with
  // their GL extension names instead of the browser aliases.
  if (!strcmp(name, "WEBGL_compressed_texture_etc")) return true;
  if (!all) return false;
  if (!strcmp(name, "WEBGL_compressed_texture_s3tc"))
    return strstr(all, "GL_EXT_texture_compression_s3tc") != nullptr;
  if (!strcmp(name, "WEBGL_compressed_texture_s3tc_srgb"))
    return strstr(all, "GL_EXT_texture_compression_s3tc_srgb") != nullptr;
  if (!strcmp(name, "WEBGL_compressed_texture_astc"))
    return strstr(all, "GL_KHR_texture_compression_astc_ldr") != nullptr;
  return strstr(all, name) != nullptr;
}
