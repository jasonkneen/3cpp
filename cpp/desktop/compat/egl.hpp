// One EGL context, loaded by name instead of linked, for both platforms that
// need it: Linux's own libEGL.so.1 (this project's Spark node has no -dev
// package, only the library, confirmed by the probe at ~/3cpp-port/probe/egl.c
// on that machine) and Windows's ANGLE libEGL.dll/libGLESv2.dll, which ships
// the same entry points under the same names. Only the two library names and
// how a symbol is pulled out of them differ by platform; the EGL calls
// themselves, their numeric enum values and the surfaceless-device path below
// are identical on both, so they live here once.
#pragma once
#include <cstdio>
#ifdef _WIN32
#include <windows.h>
#define EGL_LIB "libEGL.dll"
#define GLES_LIB "libGLESv2.dll"
#define OPEN_LIB(name) LoadLibraryA(name)
#define LIB_SYM(lib, name) GetProcAddress((HMODULE)(lib), name)
#else
#include <dlfcn.h>
#define EGL_LIB "libEGL.so.1"
#define GLES_LIB "libGLESv2.so.2"
#define OPEN_LIB(name) dlopen(name, RTLD_NOW)
#define LIB_SYM(lib, name) dlsym(lib, name)
#endif
namespace egl {
// True once a current, surfaceless-created context is made current: there is
// no window system at all on this machine, so draws go to an off-screen
// pbuffer the size save() falls back to.
inline bool makeHeadlessContext() {
  void *libEGL = OPEN_LIB(EGL_LIB);
  void *libGLES = OPEN_LIB(GLES_LIB);
  if (!libEGL || !libGLES) {
    fprintf(stderr, "No " EGL_LIB "/" GLES_LIB " to open headlessly\n");
    return false;
  }
#define SYM(lib, type, name) auto name = (type)LIB_SYM(lib, #name)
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
// The one function pointer both the headless path above and a windowed
// EGL/ANGLE context need to resolve every GLES3 entry point afterwards.
inline void *(*procAddress())(const char *) {
  void *libEGL = OPEN_LIB(EGL_LIB);
  return (void *(*)(const char *))LIB_SYM(libEGL, "eglGetProcAddress");
}
} // namespace egl
#undef EGL_LIB
#undef GLES_LIB
#undef OPEN_LIB
#undef LIB_SYM
