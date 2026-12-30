// The Linux and Windows app: a window, and enough of a browser to run a
// scene in it, over GLES3 instead of the Mac's Metal. Mirrors cpp/metal.mm.
#include <SDL3/SDL.h>
#define API extern "C" EMSCRIPTEN_KEEPALIVE
#include "../web.cpp"
#include "compat/egl.hpp"
#include "host.hpp"
#include <cstdio>
#include <cstring>
#include <quickjs.h>
#include <string>
#include <vector>
static void check(bool ok, const char *message) {
  if (!ok) {
    fprintf(stderr, "%s\n", message);
    exit(1);
  }
}
// Set in main(), before any script runs, and read by ensureGL().
static bool desktopHeadless = false;
static SDL_Window *desktopWindow = nullptr;
static SDL_GLContext desktopGL = nullptr;
static JSContext *desktopJS = nullptr;
// Makes the one real GL context. A headless run only gets here through
// desktopCreate(), so a script that never draws needs no graphics at all.
static void ensureGL() {
  static bool ready = false;
  if (ready)
    return;
  ready = true;
  // A machine with no window system at all (no X11, no Wayland: this
  // project's Spark) can still run --headless and --test, over a
  // surfaceless EGL context gotten the way compat/egl.hpp explains.
  const bool noWindowSystem = desktopHeadless && egl::makeHeadlessContext();
  bool loaded;
  if (noWindowSystem) {
    loaded = loadGLFunctions(egl::procAddress());
  } else {
    // A --headless/--test run that gets here fell through because
    // makeHeadlessContext() itself failed (see its own attempt log above):
    // without this line, a returned frame.ppm would be ambiguous between
    // "the headless path drew this" and "the headless path failed and this
    // is whatever SDL's hidden-window fallback managed instead".
    if (desktopHeadless)
      fprintf(stderr,
              "makeHeadlessContext() failed; falling through to a hidden "
              "SDL window instead\n");
    check(SDL_Init(SDL_INIT_VIDEO), SDL_GetError());
    // windows: a real WGL driver that claims WGL_EXT_create_context_es2_profile
    // would otherwise win over ANGLE here, though ANGLE is wanted
    // (native ES3 on Windows, Intel especially, is the one SDL
    // can't be trusted to pick correctly). This hint forces the EGL/ANGLE
    // path regardless of what the native driver claims to support.
    SDL_SetHint(SDL_HINT_OPENGL_ES_DRIVER, "1");
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_PROFILE_MASK, SDL_GL_CONTEXT_PROFILE_ES);
    SDL_GL_SetAttribute(SDL_GL_STENCIL_SIZE, 8);
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_MAJOR_VERSION, 3);
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_MINOR_VERSION, 0);
    // Unlike the headless EGL path, there is still only ever the one real
    // context SDL makes here before any JS runs, so every canvas on this
    // windowed path shares its multisampling regardless of its own
    // antialias flag - a known, narrower version of the gap egl.hpp's
    // createContext no longer has. Not yet exercised on a real display.
    SDL_GL_SetAttribute(SDL_GL_MULTISAMPLEBUFFERS, 1);
    SDL_GL_SetAttribute(SDL_GL_MULTISAMPLESAMPLES, 4);
#ifdef _WIN32
    // SDL's own EGL loader picks the ANGLE backend here, not egl.hpp (that
    // file only runs for --headless/--test). Same reasoning as egl.hpp's
    // Windows block: ask explicitly for D3D11 hardware, then D3D11 WARP, and
    // log which one actually ran, rather than trust an unspecified default.
    // SDL_EGL_SetAttributeCallbacks' result is only read while the EGL
    // library is (re)loaded, so switching attempts forces an unload/reload
    // rather than just overwriting the array SDL already read.
    static const SDL_EGLAttrib angleHardware[] = {
        egl::EGL_PLATFORM_ANGLE_TYPE_ANGLE,
        egl::EGL_PLATFORM_ANGLE_TYPE_D3D11_ANGLE,
        egl::EGL_PLATFORM_ANGLE_DEVICE_TYPE_ANGLE,
        egl::EGL_PLATFORM_ANGLE_DEVICE_TYPE_HARDWARE_ANGLE, egl::EGL_NONE};
    static const SDL_EGLAttrib angleWarp[] = {
        egl::EGL_PLATFORM_ANGLE_TYPE_ANGLE,
        egl::EGL_PLATFORM_ANGLE_TYPE_D3D11_ANGLE,
        egl::EGL_PLATFORM_ANGLE_DEVICE_TYPE_ANGLE,
        egl::EGL_PLATFORM_ANGLE_DEVICE_TYPE_D3D_WARP_ANGLE, egl::EGL_NONE};
    static const SDL_EGLAttrib *angleAttempt = angleHardware;
    static const char *angleAttemptName = "D3D11 hardware";
    SDL_EGL_SetAttributeCallbacks(
        [](void *) -> SDL_EGLAttrib * {
          return const_cast<SDL_EGLAttrib *>(angleAttempt);
        },
        nullptr, nullptr, nullptr);
#endif
    desktopWindow = SDL_CreateWindow(
        "3cpp  /  GLES3", 960, 640,
        SDL_WINDOW_OPENGL | SDL_WINDOW_RESIZABLE |
            SDL_WINDOW_HIGH_PIXEL_DENSITY |
            (desktopHeadless ? SDL_WINDOW_HIDDEN : 0));
    check(desktopWindow, SDL_GetError());
    desktopGL = SDL_GL_CreateContext(desktopWindow);
#ifdef _WIN32
    if (!desktopGL) {
      fprintf(stderr, "ANGLE backend attempt: %s failed: %s\n",
              angleAttemptName, SDL_GetError());
      angleAttempt = angleWarp;
      angleAttemptName = "D3D11 WARP";
      SDL_GL_UnloadLibrary();
      check(SDL_GL_LoadLibrary(nullptr), SDL_GetError());
      desktopGL = SDL_GL_CreateContext(desktopWindow);
    }
    if (desktopGL)
      fprintf(stderr, "ANGLE backend in use: %s\n", angleAttemptName);
    else
      fprintf(stderr, "ANGLE backend attempt: %s failed: %s\n",
              angleAttemptName, SDL_GetError());
#endif
    check(desktopGL, SDL_GetError());
    loaded = loadGLFunctions((void *(*)(const char *))SDL_GL_GetProcAddress);
    const auto g = JS_GetGlobalObject(desktopJS);
    // No manifest needed for per-monitor DPI awareness on Windows: SDL3's
    // own WIN_VideoInit calls WIN_InitDPIAwareness unconditionally at
    // SDL_Init(SDL_INIT_VIDEO) time (confirmed by reading SDL_windowsvideo.c
    // directly), requesting DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 by
    // default since this project never sets the SDL_WINDOWS_DPI_AWARENESS
    // hint. SDL_GetWindowPixelDensity() tracks that context's scale, so
    // devicePixelRatio below already follows a monitor change correctly.
    JS_SetPropertyStr(desktopJS, g, "devicePixelRatio",
                      JS_NewFloat64(desktopJS, SDL_GetWindowPixelDensity(desktopWindow)));
    JS_FreeValue(desktopJS, g);
  }
  check(loaded, "GLES3 functions did not all resolve, see stderr above");
}
#include "web_engine.hpp"
static std::string folderOf(const char *argv0) {
  std::string path = SDL_GetBasePath() ? SDL_GetBasePath() : "./";
  if (!path.empty() && path.back() == '/')
    path.pop_back();
  return path;
}
static std::string readFile(const std::string &path) {
  auto f = fopen(path.c_str(), "rb");
  check(f, ("Cannot read " + path).c_str());
  fseek(f, 0, SEEK_END);
  const auto size = ftell(f);
  fseek(f, 0, SEEK_SET);
  std::string out(size, 0);
  const auto got = fread(out.data(), 1, size, f);
  fclose(f);
  check(got == (size_t)size, ("Short read of " + path).c_str());
  return out;
}
static void eval(JSContext *js, const std::string &code, const char *name) {
  const auto r = JS_Eval(js, code.data(), code.size(), name, JS_EVAL_TYPE_GLOBAL);
  if (JS_IsException(r)) {
    const auto e = JS_GetException(js);
    const auto s = JS_ToCString(js, e);
    fprintf(stderr, "%s\n", s);
    exit(1);
  }
  JS_FreeValue(js, r);
}
// Writes the canvas as a picture, for the tests to compare. web.cpp has no
// notion of a canvas's own size (the browser tracks that); the window's
// drawable, or the headless pbuffer's fixed size, stands in for it here.
static void save(const char *file, int w, int h) {
  check(!contexts.empty(), "Scene did not render");
  activate(contexts.begin()->first);
  bindTarget(0, 0);
  std::vector<unsigned char> all(size_t(w) * h * 4);
  check(readPixels(0, 0, w, h, 0, all.data()), "Cannot read the canvas");
  auto f = fopen(file, "wb");
  check(f, "Cannot write the picture");
  fprintf(f, "P6\n%d %d\n255\n", w, h);
  for (int y = h; y--;)
    for (int x = 0; x < w; ++x)
      fwrite(&all[(size_t(y) * w + x) * 4], 1, 3, f);
  fclose(f);
  printf("GLES3 %s %dx%d\n", glGetString(GL_RENDERER), w, h);
}
#ifndef BUILD_COMMIT
#define BUILD_COMMIT "unknown"
#endif
int main(int argc, char **argv) {
  // Printed unconditionally, before anything that could fail: so a result
  // sent back (frame.ppm, result.txt, a crash before either) can always be
  // matched to the exact source it was built from.
  fprintf(stderr, "3cpp build " BUILD_COMMIT "\n");
  const bool test = argc > 1 && !strcmp(argv[1], "--test"),
             headless = test || (argc > 1 && !strcmp(argv[1], "--headless"));
  desktopHeadless = headless;
  check(shared::memory() != nullptr, "Not enough memory");
  const auto folder = folderOf(argv[0]);
  JSRuntime *rt = JS_NewRuntime();
  host::trackRejections(rt);
  JSContext *js = JS_NewContext(rt);
  desktopJS = js;
  const auto g = JS_GetGlobalObject(js);
  JS_SetPropertyStr(js, g, "__metal", webEngine(js));
  JS_SetPropertyStr(
      js, g, "print",
      JS_NewCFunction(
          js,
          [](JSContext *js, JSValueConst, int n, JSValueConst *v) -> JSValue {
            if (n) {
              size_t l = 0;
              const auto s = JS_ToCStringLen(js, &l, v[0]);
              fwrite(s, 1, l, stderr);
              fputc('\n', stderr);
              JS_FreeCString(js, s);
            }
            return JS_UNDEFINED;
          },
          "print", 1));
  static bool running = true;
  JS_SetPropertyStr(
      js, g, "close",
      JS_NewCFunction(
          js,
          [](JSContext *, JSValueConst, int, JSValueConst *) -> JSValue {
            running = false;
            return JS_UNDEFINED;
          },
          "close", 0));
  // A game may ask for the window's size or pixel ratio before it draws.
  if (!headless)
    ensureGL();
  host::open(js, folder);
  eval(js, readFile(folder + "/host.js"), "host.js");
  eval(js, readFile(folder + "/scene.js"), "scene.js");
  // A test's one frame waits for whatever the scene is loading, then stops.
  do
    host::turn(rt, headless);
  while (test && host::waiting);
  const auto start = SDL_GetTicks();
  while (running) {
    SDL_Event event;
    while (!headless && SDL_PollEvent(&event))
      if (event.type == SDL_EVENT_QUIT ||
          (event.type == SDL_EVENT_KEY_DOWN && event.key.key == SDLK_ESCAPE))
        running = false;
      else
        host::input(js, event, desktopWindow);
    host::turn(rt, headless);
    JSValueConst tick[] = {JS_NewFloat64(js, test ? 0 : SDL_GetTicks() - start)};
    host::call(js, "__tick", 1, tick);
    if (test)
      break;
    // GLES3 draws straight into the window's own framebuffer, unlike
    // Metal's separate texture: swapping is the whole of presenting it.
    if (!headless)
      SDL_GL_SwapWindow(desktopWindow);
    else
      SDL_Delay(1);
  }
  if (test) {
    if (argc > 3) {
      check(!strcmp(argv[3], "--rear"), "Unknown test pose");
      const auto demo = JS_GetPropertyStr(js, g, "demo");
      const auto rear = JS_GetPropertyStr(js, demo, "rear");
      JSValueConst args[] = {JS_TRUE, JS_TRUE};
      JS_Call(js, rear, demo, 2, args);
    }
    int w = 960, h = 640;
    if (desktopWindow)
      SDL_GetWindowSizeInPixels(desktopWindow, &w, &h);
    save(argc > 2 ? argv[2] : "dist/frame.ppm", w, h);
    return 0;
  }
  if (!headless) {
    SDL_GL_DestroyContext(desktopGL);
    SDL_DestroyWindow(desktopWindow);
  }
  SDL_Quit();
  return 0;
}
