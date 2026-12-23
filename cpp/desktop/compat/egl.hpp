// One EGL display, loaded by name instead of linked, for both platforms that
// need it: Linux's own libEGL.so.1 (this project's Spark node has no -dev
// package, only the library, confirmed by the probe at ~/3cpp-port/probe/egl.c
// on that machine) and Windows's ANGLE libEGL.dll/libGLESv2.dll, which ships
// the same entry points under the same names. Only the two library names and
// how a symbol is pulled out of them differ by platform; the EGL calls
// themselves, their numeric enum values and the surfaceless-device path below
// are identical on both, so they live here once.
//
// web.cpp's antialias and alpha flags are per canvas, and a real browser
// gives each canvas its own GL context with its own pbuffer-equivalent
// format, so two canvases in the same page can differ. This keeps that true
// here too: makeHeadlessContext() picks the device and remembers one pbuffer
// config per combination of the two flags, and createContext() hands out
// another real context plus surface from whichever config matches, sharing
// objects with the first so textures and programs still cross canvases the
// way a single real GPU would.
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
constexpr unsigned EGL_PLATFORM_DEVICE_EXT = 0x313F, EGL_OPENGL_ES_API = 0x30A0,
                   EGL_SURFACE_TYPE = 0x3033, EGL_PBUFFER_BIT = 0x1,
                   EGL_RENDERABLE_TYPE = 0x3040, EGL_OPENGL_ES3_BIT = 0x40,
                   EGL_RED_SIZE = 0x3024, EGL_GREEN_SIZE = 0x3023,
                   EGL_BLUE_SIZE = 0x3022, EGL_ALPHA_SIZE = 0x3021,
                   EGL_DEPTH_SIZE = 0x3025, EGL_NONE = 0x3038,
                   EGL_CONTEXT_CLIENT_VERSION = 0x3098, EGL_WIDTH = 0x3057,
                   EGL_HEIGHT = 0x3056, EGL_SAMPLE_BUFFERS = 0x3032,
                   EGL_SAMPLES = 0x3031;
inline void *display = nullptr, *firstContext = nullptr;
// One config per combination of web.cpp's two context flags that actually
// change the pbuffer's own format: antialias (sample buffers) and alpha (an
// alpha channel at all, so alpha:false reads back always-opaque the way a
// browser's own no-alpha backbuffer does). Index as config[antialias][alpha].
inline void *config[2][2] = {};
inline void *(*eglGetProcAddress)(const char *) = nullptr;
inline unsigned (*eglInitialize)(void *, int *, int *) = nullptr;
inline unsigned (*eglBindAPI)(unsigned) = nullptr;
inline unsigned (*eglChooseConfig)(void *, const int *, void **, int,
                                   int *) = nullptr;
inline void *(*eglCreateContext)(void *, void *, void *,
                                 const int *) = nullptr;
inline void *(*eglCreatePbufferSurface)(void *, void *,
                                        const int *) = nullptr;
inline unsigned (*eglMakeCurrent)(void *, void *, void *, void *) = nullptr;
// A real context plus the one pbuffer surface it draws into: both are
// needed again every time make_context_current switches back to it.
struct Surface {
  void *ctx = nullptr, *surface = nullptr;
};
inline Surface createContext(bool antialias, bool alpha = true);
inline bool makeCurrent(const Surface &s) {
  return s.ctx && s.surface &&
         eglMakeCurrent(display, s.surface, s.surface, s.ctx);
}
// True once a surfaceless-created display is ready and its first real
// context (multisampled, the common case) is current: there is no window
// system at all on this machine, so draws go to an off-screen pbuffer the
// size save() falls back to.
inline bool makeHeadlessContext() {
  void *libEGL = OPEN_LIB(EGL_LIB);
  void *libGLES = OPEN_LIB(GLES_LIB);
  if (!libEGL || !libGLES) {
    fprintf(stderr, "No " EGL_LIB "/" GLES_LIB " to open headlessly\n");
    return false;
  }
#define LOAD(type, name) name = (type)LIB_SYM(libEGL, #name)
  LOAD(void *(*)(const char *), eglGetProcAddress);
  LOAD(unsigned (*)(void *, int *, int *), eglInitialize);
  LOAD(unsigned (*)(unsigned), eglBindAPI);
  LOAD(unsigned (*)(void *, const int *, void **, int, int *), eglChooseConfig);
  LOAD(void *(*)(void *, void *, void *, const int *), eglCreateContext);
  LOAD(void *(*)(void *, void *, const int *), eglCreatePbufferSurface);
  LOAD(unsigned (*)(void *, void *, void *, void *), eglMakeCurrent);
#undef LOAD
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
  void *devices[8];
  int deviceCount = 0;
  queryDevices(8, devices, &deviceCount);
  for (int i = 0; i < deviceCount; ++i) {
    void *d = platformDisplay(EGL_PLATFORM_DEVICE_EXT, devices[i], nullptr);
    int major = 0, minor = 0;
    if (!d || !eglInitialize(d, &major, &minor))
      continue;
    eglBindAPI(EGL_OPENGL_ES_API);
    bool haveBase = false;
    for (int aa = 0; aa < 2; ++aa)
      for (int al = 0; al < 2; ++al) {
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
                            al ? 8 : 0,
                            EGL_DEPTH_SIZE,
                            24,
                            EGL_SAMPLE_BUFFERS,
                            aa ? 1 : 0,
                            EGL_SAMPLES,
                            aa ? 4 : 0,
                            EGL_NONE};
        int n = 0;
        eglChooseConfig(d, want, &config[aa][al], 1, &n);
        if (!n)
          config[aa][al] = nullptr;
        else if (!aa && al)
          haveBase = true; // the one combination every scene needs
      }
    if (!haveBase)
      continue;
    display = d;
    break;
  }
  if (!display)
    return false;
  const auto first = createContext(true);
  firstContext = first.ctx;
  return makeCurrent(first);
}
// Another real context sharing objects with the first one (textures,
// programs, buffers), from whichever of the four configs matches these two
// flags, falling back to the plain alpha:true one if this device has no
// config for that exact combination. Already current on return.
inline Surface createContext(bool antialias, bool alpha) {
  void *c = config[antialias][alpha] ? config[antialias][alpha]
                                      : config[0][1];
  const int contextAttrs[] = {EGL_CONTEXT_CLIENT_VERSION, 3, EGL_NONE};
  void *ctx = eglCreateContext(display, c, firstContext, contextAttrs);
  // __resized() only ever changes JS-side bookkeeping (innerWidth,
  // domElement.width): there is no window to resize for real, so this
  // pbuffer has to be big enough up front for the largest canvas any test
  // or demo asks for (1280x800 today) and draws just use a smaller viewport
  // within it, the way GL already allows.
  const int surfaceAttrs[] = {EGL_WIDTH, 1920, EGL_HEIGHT, 1080, EGL_NONE};
  void *surface = eglCreatePbufferSurface(display, c, surfaceAttrs);
  const Surface s{ctx, surface};
  return makeCurrent(s) ? s : Surface{};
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
