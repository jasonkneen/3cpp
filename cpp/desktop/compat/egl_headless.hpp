// A surfaceless EGL context for --headless and --test on a machine with no
// window system at all (this project's Spark node): the probe at
// ~/3cpp-port/probe/egl.c on that machine found this exact path gives
// "OpenGL ES 3.2 NVIDIA" through eglQueryDevicesEXT/eglGetPlatformDisplayEXT,
// with no X11/Wayland/EGL headers installed, only the libraries. So this
// loads libEGL.so.1 itself with dlopen and resolves every call by name,
// the way that probe does, instead of linking or including EGL/egl.h.
#pragma once
#include <cstdio>
#include <dlfcn.h>
namespace egl {
inline bool makeHeadlessContext() {
  void *libEGL = dlopen("libEGL.so.1", RTLD_NOW);
  void *libGLES = dlopen("libGLESv2.so.2", RTLD_NOW);
  if (!libEGL || !libGLES) {
    fprintf(stderr, "No libEGL.so.1/libGLESv2.so.2 to open headlessly: %s\n",
            dlerror());
    return false;
  }
#define SYM(lib, type, name) auto name = (type)dlsym(lib, #name)
  SYM(libEGL, void *(*)(const char *), eglGetProcAddress);
  SYM(libEGL, unsigned(*)(void *, int *, int *), eglInitialize);
  SYM(libEGL, unsigned(*)(unsigned), eglBindAPI);
  SYM(libEGL, unsigned(*)(void *, const int *, void **, int, int *),
      eglChooseConfig);
  SYM(libEGL, void *(*)(void *, void *, void *, const int *), eglCreateContext);
  SYM(libEGL, void *(*)(void *, void *, const int *), eglCreatePbufferSurface);
  SYM(libEGL, unsigned(*)(void *, void *, void *, void *), eglMakeCurrent);
#undef SYM
  if (!eglGetProcAddress || !eglInitialize)
    return false;
  const auto queryDevices =
      (unsigned (*)(int, void **, int *))eglGetProcAddress(
          "eglQueryDevicesEXT");
  const auto platformDisplay =
      (void *(*)(unsigned, void *, const int *))eglGetProcAddress(
          "eglGetPlatformDisplayEXT");
  if (!queryDevices || !platformDisplay)
    return false;
  constexpr unsigned EGL_PLATFORM_DEVICE_EXT = 0x313F, EGL_OPENGL_ES_API = 0x30A0,
                     EGL_SURFACE_TYPE = 0x3033, EGL_PBUFFER_BIT = 0x1,
                     EGL_RENDERABLE_TYPE = 0x3040, EGL_OPENGL_ES3_BIT = 0x40,
                     EGL_RED_SIZE = 0x3024, EGL_GREEN_SIZE = 0x3023,
                     EGL_BLUE_SIZE = 0x3022, EGL_ALPHA_SIZE = 0x3021,
                     EGL_DEPTH_SIZE = 0x3025, EGL_NONE = 0x3038,
                     EGL_CONTEXT_CLIENT_VERSION = 0x3098, EGL_WIDTH = 0x3057,
                     EGL_HEIGHT = 0x3056;
  void *devices[8];
  int deviceCount = 0;
  queryDevices(8, devices, &deviceCount);
  for (int i = 0; i < deviceCount; ++i) {
    void *display =
        platformDisplay(EGL_PLATFORM_DEVICE_EXT, devices[i], nullptr);
    int major = 0, minor = 0;
    if (!display || !eglInitialize(display, &major, &minor))
      continue;
    eglBindAPI(EGL_OPENGL_ES_API);
    const int want[] = {EGL_SURFACE_TYPE,
                        EGL_PBUFFER_BIT,
                        EGL_RENDERABLE_TYPE,
                        EGL_OPENGL_ES3_BIT,
                        EGL_RED_SIZE,
                        8,
                        EGL_GREEN_SIZE,
                        8,
                        EGL_BLUE_SIZE,
                        8,
                        EGL_ALPHA_SIZE,
                        8,
                        EGL_DEPTH_SIZE,
                        24,
                        EGL_NONE};
    void *config = nullptr;
    int configCount = 0;
    eglChooseConfig(display, want, &config, 1, &configCount);
    if (!configCount)
      continue;
    const int contextAttrs[] = {EGL_CONTEXT_CLIENT_VERSION, 3, EGL_NONE};
    void *ctx = eglCreateContext(display, config, nullptr, contextAttrs);
    const int surfaceAttrs[] = {EGL_WIDTH, 960, EGL_HEIGHT, 640, EGL_NONE};
    void *surface = eglCreatePbufferSurface(display, config, surfaceAttrs);
    if (ctx && surface && eglMakeCurrent(display, surface, surface, ctx))
      return true;
  }
  return false;
}
inline void *(*procAddress())(const char *) {
  void *libEGL = dlopen("libEGL.so.1", RTLD_NOW);
  return (void *(*)(const char *))dlsym(libEGL, "eglGetProcAddress");
}
} // namespace egl
