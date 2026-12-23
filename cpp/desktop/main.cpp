// The Linux and Windows app: a window, and enough of a browser to run a
// scene in it, over GLES3 instead of the Mac's Metal. Mirrors cpp/metal.mm.
#include <SDL3/SDL.h>
#define API extern "C" EMSCRIPTEN_KEEPALIVE
#include "../web.cpp"
#include "compat/egl.hpp"
#include "host.hpp"
#include "web_engine.hpp"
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
int main(int argc, char **argv) {
  const bool test = argc > 1 && !strcmp(argv[1], "--test"),
             headless = test || (argc > 1 && !strcmp(argv[1], "--headless")),
             // Proves the runtime, script engine and file loading on a
             // machine with no GPU and no display at all (windows's Wine
             // run): no SDL, no EGL, no GL calls of any kind, just quickjs
             // running host.js and scene.js to the point where nothing is
             // left waiting. Asked for by windows; see cpp/desktop/main.cpp
             // history for why: ANGLE's libEGL.dll does not implement the
             // eglQueryDevicesEXT path egl::makeHeadlessContext() needs, and
             // there is no display for the SDL fallback either.
             noGPU = argc > 1 && !strcmp(argv[1], "--no-gpu");
  check(shared::memory() != nullptr, "Not enough memory");
  SDL_Window *window = nullptr;
  SDL_GLContext gl = nullptr;
  if (noGPU) {
    // scene.js calls straight into web.cpp's create()/activate() as soon as
    // it builds a renderer, so every gl* pointer needs to be something
    // callable even with no real context: see gl_loader.hpp's loadGLStubs.
    loadGLStubs();
  } else {
    // A machine with no window system at all (no X11, no Wayland: this
    // project's Spark) can still run --headless and --test, over a
    // surfaceless EGL context gotten the way compat/egl.hpp explains.
    const bool noWindowSystem = headless && egl::makeHeadlessContext();
    bool loaded;
    if (noWindowSystem) {
      loaded = loadGLFunctions(egl::procAddress());
    } else {
      check(SDL_Init(SDL_INIT_VIDEO), SDL_GetError());
      SDL_GL_SetAttribute(SDL_GL_CONTEXT_PROFILE_MASK, SDL_GL_CONTEXT_PROFILE_ES);
      SDL_GL_SetAttribute(SDL_GL_CONTEXT_MAJOR_VERSION, 3);
      SDL_GL_SetAttribute(SDL_GL_CONTEXT_MINOR_VERSION, 0);
      // Unlike the headless EGL path, there is still only ever the one real
      // context SDL makes here before any JS runs, so every canvas on this
      // windowed path shares its multisampling regardless of its own
      // antialias flag - a known, narrower version of the gap egl.hpp's
      // createContext no longer has. Not yet exercised on a real display.
      SDL_GL_SetAttribute(SDL_GL_MULTISAMPLEBUFFERS, 1);
      SDL_GL_SetAttribute(SDL_GL_MULTISAMPLESAMPLES, 4);
      window = SDL_CreateWindow(
          "3cpp  /  GLES3", 960, 640,
          SDL_WINDOW_OPENGL | SDL_WINDOW_RESIZABLE |
              SDL_WINDOW_HIGH_PIXEL_DENSITY |
              (headless ? SDL_WINDOW_HIDDEN : 0));
      check(window, SDL_GetError());
      gl = SDL_GL_CreateContext(window);
      check(gl, SDL_GetError());
      loaded = loadGLFunctions((void *(*)(const char *))SDL_GL_GetProcAddress);
    }
    check(loaded, "GLES3 functions did not all resolve, see stderr above");
  }
  const auto folder = folderOf(argv[0]);
  JSRuntime *rt = JS_NewRuntime();
  host::trackRejections(rt);
  JSContext *js = JS_NewContext(rt);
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
  host::open(js, folder);
  eval(js, readFile(folder + "/host.js"), "host.js");
  if (window)
    JS_SetPropertyStr(js, g, "devicePixelRatio",
                      JS_NewFloat64(js, SDL_GetWindowPixelDensity(window)));
  eval(js, readFile(folder + "/scene.js"), "scene.js");
  // A test's one frame, and --no-gpu's whole run, wait for whatever the
  // scene is loading, then stop: --no-gpu never called SDL_Init, so it must
  // return before anything below touches SDL.
  do
    host::turn(rt, headless);
  while ((test || noGPU) && host::waiting);
  if (noGPU)
    return 0;
  const auto start = SDL_GetTicks();
  while (running) {
    SDL_Event event;
    while (!headless && SDL_PollEvent(&event))
      if (event.type == SDL_EVENT_QUIT ||
          (event.type == SDL_EVENT_KEY_DOWN && event.key.key == SDLK_ESCAPE))
        running = false;
      else
        host::input(js, event, window);
    host::turn(rt, headless);
    JSValueConst tick[] = {JS_NewFloat64(js, test ? 0 : SDL_GetTicks() - start)};
    host::call(js, "__tick", 1, tick);
    if (test)
      break;
    // GLES3 draws straight into the window's own framebuffer, unlike
    // Metal's separate texture: swapping is the whole of presenting it.
    if (!headless)
      SDL_GL_SwapWindow(window);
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
    if (window)
      SDL_GetWindowSizeInPixels(window, &w, &h);
    save(argc > 2 ? argv[2] : "dist/frame.ppm", w, h);
    return 0;
  }
  if (!headless) {
    SDL_GL_DestroyContext(gl);
    SDL_DestroyWindow(window);
  }
  SDL_Quit();
  return 0;
}
