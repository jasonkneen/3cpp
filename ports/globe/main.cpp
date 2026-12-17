#include "render.hpp"
Renderer game;
Camera &camera = game.camera;
void spin(float radians) {
  camera.rotation =
      normalize(angleAxis(radians, vec3(0, 1, 0)) * camera.rotation);
}
#ifdef __EMSCRIPTEN__
#define API extern "C" EMSCRIPTEN_KEEPALIVE
API int init() {
  EmscriptenWebGLContextAttributes attrs;
  emscripten_webgl_init_context_attributes(&attrs);
  attrs.majorVersion = 2;
  attrs.antialias = false;
  attrs.alpha = false;
  auto context = emscripten_webgl_create_context("#atlas", &attrs);
  if (context <= 0 || emscripten_webgl_make_context_current(context) !=
                          EMSCRIPTEN_RESULT_SUCCESS)
    return 0;
  game.init("/art.bin");
  return 1;
}
vector<int> list;
API void append(int id) {
  if (list.size() < 512)
    list.push_back(id >= 0 && id < count ? id : 2);
}
API void layout() {
  game.layout(list);
  list.clear();
}
API void resize(int pw, int ph, float w, float h, float zoom, float fov,
                float tilt, float margin) {
  game.resize(pw, ph);
  camera.resize(w, h, zoom, fov, tilt, margin);
}
API void render(float seconds, float wind, float orbit, int selected,
                int surfaceOnly) {
  game.seconds = seconds;
  game.wind = wind;
  game.orbit = orbit;
  game.selected = selected;
  game.draw(surfaceOnly != 0);
}
API void rotateBy(float a) { spin(a); }
API void resetView() { camera.rotation = {1, 0, 0, 0}; }
API void roll(float x, float y, float u, float v) { camera.roll(x, y, u, v); }
API int pick(float x, float y) { return camera.pick(game.map, x, y); }
API float *project(int slot, float height) {
  static float result[5];
  if (slot < 0 || slot >= int(game.map.centers.size()))
    return nullptr;
  auto center = game.map.centers[slot];
  auto p = camera.rotation * center;
  auto q = camera.project(center * height);
  result[0] = p.x;
  result[1] = p.y;
  result[2] = (p.z - 1 / camera.z) / (1 - 1 / camera.z);
  result[3] = q.x;
  result[4] = q.y;
  return result;
}
#else
#include "labels.hpp"
#include <SDL3/SDL.h>
#include <chrono>
#include <numeric>
void benchmark(Labels &overlay) {
  using clock = std::chrono::steady_clock;
  game.resize(1200, 800);
  printf("Offscreen, synchronized GPU, %s, %dx MSAA\n",
         glGetString(GL_RENDERER), game.aa.samples);
  for (float scale : {1.f, 1.9f}) {
    camera.resize(1200, 800, scale, 36, .32f, 0);
    vector<double> times;
    for (int i = -32; i < 180; i++) {
      if (i == 0)
        camera.rotation = {1, 0, 0, 0};
      auto start = clock::now();
      spin(circleRadians / 180);
      game.wind = game.seconds = i / 60.f;
      game.draw();
      overlay.draw(game);
      glFinish();
      if (i >= 0)
        times.push_back(
            std::chrono::duration<double, std::milli>(clock::now() - start)
                .count());
    }
    if (glGetError() != GL_NO_ERROR)
      fail("GL benchmark failed");
    std::sort(times.begin(), times.end());
    printf("zoom %.1f, %.1f FPS, %.2f ms median, %.2f ms p95\n", scale,
           180000. / std::accumulate(times.begin(), times.end(), 0.), times[89],
           times[170]);
  }
}
int main(int argc, char **argv) {
  if (!SDL_Init(SDL_INIT_VIDEO))
    fail(SDL_GetError());
  SDL_GL_SetAttribute(SDL_GL_CONTEXT_MAJOR_VERSION, 4);
  SDL_GL_SetAttribute(SDL_GL_CONTEXT_MINOR_VERSION, 1);
  SDL_GL_SetAttribute(SDL_GL_CONTEXT_PROFILE_MASK, SDL_GL_CONTEXT_PROFILE_CORE);
  SDL_GL_SetAttribute(SDL_GL_CONTEXT_FLAGS,
                      SDL_GL_CONTEXT_FORWARD_COMPATIBLE_FLAG);
  bool bench = argc > 1 && std::string(argv[1]) == "--bench";
  bool test = argc > 1 && std::string(argv[1]) == "--test";
  auto window = SDL_CreateWindow("Battleworld", 1200, 800,
                                 SDL_WINDOW_OPENGL | SDL_WINDOW_RESIZABLE |
                                     ((test || bench) ? SDL_WINDOW_HIDDEN : 0));
  if (!window)
    fail(SDL_GetError());
  auto context = SDL_GL_CreateContext(window);
  if (!context)
    fail(SDL_GetError());
#ifndef __APPLE__
  glewExperimental = GL_TRUE;
  if (glewInit() != GLEW_OK)
    fail("GLEW init failed");
  glGetError();
#endif
  SDL_GL_SetSwapInterval(1);
  game.init((std::string(SDL_GetBasePath()) + "art.bin").c_str());
  vector<int> ids;
  for (int i = 0; i < count; i++)
    ids.push_back(i);
  game.layout(ids);
  Labels overlay;
  overlay.init();
  auto openPanel = []() {
    if (game.selected < 0)
      return;
    std::string link = "http://127.0.0.1:5730/wasm/#world=" +
                       std::to_string(game.map.ids[game.selected]);
    SDL_OpenURL(link.c_str());
  };
  if (bench)
    benchmark(overlay);
  bool running = !bench, drag = false, moved = false;
  float x = 0, y = 0, zoom = 1, fov = 36, tilt = .32;
  auto last = SDL_GetTicks(), idle = last;
  while (running) {
    int w, h, pw, ph;
    SDL_GetWindowSize(window, &w, &h);
    SDL_GetWindowSizeInPixels(window, &pw, &ph);
    if (pw && ph) {
      game.resize(pw, ph);
      camera.resize(w, h, zoom, fov, tilt, 0);
    }
    SDL_Event e;
    while (SDL_PollEvent(&e)) {
      idle = SDL_GetTicks();
      switch (e.type) {
      case SDL_EVENT_QUIT:
        running = false;
        break;
      case SDL_EVENT_MOUSE_BUTTON_DOWN:
        x = e.button.x;
        y = e.button.y;
        drag = true;
        moved = false;
        break;
      case SDL_EVENT_MOUSE_MOTION:
        if (drag && (moved || std::hypot(e.motion.x - x, e.motion.y - y) > 4)) {
          camera.roll(x, y, e.motion.x, e.motion.y);
          x = e.motion.x;
          y = e.motion.y;
          moved = true;
        }
        break;
      case SDL_EVENT_MOUSE_BUTTON_UP:
        if (drag && !moved) {
          int target = overlay.hit({e.button.x, e.button.y});
          if (target == -2) {
            openPanel();
            break;
          }
          game.selected = target < 0
                              ? camera.pick(game.map, e.button.x, e.button.y)
                              : target;
          SDL_SetWindowTitle(window,
                             game.selected < 0
                                 ? "Battleworld"
                                 : art::names[game.map.ids[game.selected]]);
        }
        drag = false;
        break;
      case SDL_EVENT_MOUSE_WHEEL:
        zoom = clamp(zoom * std::exp(e.wheel.y * .08f), .8f, 2.15f);
        break;
      case SDL_EVENT_KEY_DOWN:
        if (e.key.key == SDLK_ESCAPE)
          running = false;
        if (e.key.key == SDLK_R) {
          zoom = 1;
          camera.rotation = {1, 0, 0, 0};
          game.orbit = 0;
          game.selected = -1;
        }
        if (e.key.key == SDLK_RETURN)
          openPanel();
        if (e.key.key == SDLK_LEFT || e.key.key == SDLK_RIGHT)
          spin(e.key.key == SDLK_LEFT ? -.15f : .15f);
        break;
      }
    }
    auto now = SDL_GetTicks();
    float dt = min(.1f, (now - last) * .001f);
    last = now;
    game.seconds += dt;
    if (!drag)
      game.wind += dt;
    if (!drag && now - idle > 5000 && game.selected < 0) {
      spin(dt * .021f / zoom);
      game.orbit += dt;
    }
    if (!pw || !ph) {
      SDL_Delay(50);
      continue;
    }
    game.draw();
    overlay.draw(game);
    if (test) {
      vector<unsigned char> frame(pw * ph * 4);
      glReadPixels(0, 0, pw, ph, GL_RGBA, GL_UNSIGNED_BYTE, frame.data());
      if (glGetError() != GL_NO_ERROR)
        fail("OpenGL error");
      std::ofstream file("frame.ppm", std::ios::binary);
      file << "P6\n" << pw << " " << ph << "\n255\n";
      for (int j = ph - 1; j >= 0; j--)
        for (int i = 0; i < pw; i++)
          file.write((char *)&frame[(j * pw + i) * 4], 3);
      printf("%s, %d worlds, %d x %d\n", glGetString(GL_VERSION), count, pw,
             ph);
      running = false;
    }
    SDL_GL_SwapWindow(window);
  }
  SDL_GL_DestroyContext(context);
  SDL_DestroyWindow(window);
  SDL_Quit();
}
#endif
