// The Mac app: a window, and enough of a browser to run a scene in it.
#include "host.hpp"
#include "metal.hpp"
#import <JavaScriptCore/JavaScriptCore.h>
#import <QuartzCore/CAMetalLayer.h>
#include <SDL3/SDL.h>
static void check(bool ok, NSString *message) {
  if (!ok) {
    fprintf(stderr, "%s\n", message.UTF8String);
    exit(1);
  }
}
static NSString *folder() {
  return NSBundle.mainBundle.executablePath.stringByDeletingLastPathComponent;
}
static NSString *script(NSString *file) {
  NSError *error = nil;
  auto s = [NSString
      stringWithContentsOfFile:[folder() stringByAppendingPathComponent:file]
                      encoding:NSUTF8StringEncoding
                         error:&error];
  check(s != nil, error.localizedDescription);
  return s;
}
// Turns the canvas the right way up into the window.
static void present(CAMetalLayer *layer) {
  if (contexts.empty())
    return;
  auto &c = contexts.begin()->second;
  if (!c.drawn)
    return;
  c.drawn = false;
  // The layer stretches it over the window, as a browser does a canvas.
  layer.drawableSize = CGSizeMake(c.width, c.height);
  auto drawable = [layer nextDrawable];
  if (!drawable)
    return;
  static const auto shown = [&] {
    auto d = [MTLRenderPipelineDescriptor new];
    d.vertexFunction = filler(@"corner");
    d.fragmentFunction = filler(@"shown");
    d.colorAttachments[0].pixelFormat = layer.pixelFormat;
    return build(d);
  }();
  endPass();
  auto d = [MTLRenderPassDescriptor renderPassDescriptor];
  d.colorAttachments[0].texture = drawable.texture;
  d.colorAttachments[0].loadAction = MTLLoadActionDontCare;
  d.colorAttachments[0].storeAction = MTLStoreActionStore;
  auto draws = [working() renderCommandEncoderWithDescriptor:d];
  [draws setRenderPipelineState:shown];
  [draws setFragmentTexture:c.color atIndex:0];
  [draws setFragmentBytes:&c.alpha length:1 atIndex:0];
  [draws drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
  [draws endEncoding];
  [working() presentDrawable:drawable];
  // A browser clears a canvas it has shown, unless asked to keep it.
  if (!c.preserve) {
    blank(c.color);
    blank(c.depth);
    if (c.sampled)
      blank(c.sampled);
  }
}
// Writes the canvas as a picture, for the tests to compare.
static void save(const char *file) {
  check(!contexts.empty() && contexts.begin()->second.color,
        @"Scene did not render");
  activate(contexts.begin()->first);
  bindTarget(0, 0);
  const int w = current->width, h = current->height;
  std::vector<unsigned char> all(size_t(w) * h * 4);
  check(readPixels(0, 0, w, h, 0, all.data()), @"Cannot read the canvas");
  auto f = fopen(file, "wb");
  check(f, @"Cannot write the picture");
  fprintf(f, "P6\n%d %d\n255\n", w, h);
  for (int y = h; y--;)
    for (int x = 0; x < w; ++x)
      fwrite(&all[(size_t(y) * w + x) * 4], 1, 3, f);
  fclose(f);
  printf("Metal %s %dx%d\n", gpu.name.UTF8String, w, h);
}
int main(int argc, char **argv) {
  @autoreleasepool {
    // A test draws one frame and saves it. A headless script runs until it
    // closes itself.
    const bool test = argc > 1 && !strcmp(argv[1], "--test"),
               headless = test || (argc > 1 && !strcmp(argv[1], "--headless"));
    gpu = MTLCreateSystemDefaultDevice();
    check(gpu != nil, @"Metal unavailable");
    check(shared::memory(), @"Not enough memory");
    queue = [gpu newCommandQueue];
    SDL_Window *window = nullptr;
    SDL_MetalView view = nullptr;
    CAMetalLayer *layer = nil;
    if (!headless) {
      check(SDL_Init(SDL_INIT_VIDEO), @(SDL_GetError()));
      window = SDL_CreateWindow("3cpp  /  Metal", 960, 640,
                                SDL_WINDOW_METAL | SDL_WINDOW_RESIZABLE |
                                    SDL_WINDOW_HIGH_PIXEL_DENSITY);
      check(window, @(SDL_GetError()));
      view = SDL_Metal_CreateView(window);
      check(view, @(SDL_GetError()));
      layer = (__bridge CAMetalLayer *)SDL_Metal_GetLayer(view);
      layer.device = gpu;
      layer.pixelFormat = MTLPixelFormatBGRA8Unorm;
    }
    auto js = [JSContext new];
    js.exceptionHandler = ^(JSContext *, JSValue *e) {
      fprintf(stderr, "%s %s\n", e.toString.UTF8String,
              e[@"stack"].toString.UTF8String);
      exit(1);
    };
    js[@"__metal"] =
        [JSValue valueWithJSValueRef:engine(js.JSGlobalContextRef)
                           inContext:js];
    host::open(js, folder());
    js[@"print"] = ^(NSString *s) {
      fprintf(stderr, "%s\n", s.UTF8String);
    };
    __block bool running = true;
    js[@"close"] = ^{
      running = false;
    };
    [js evaluateScript:script(@"host.js")];
    if (window)
      js[@"devicePixelRatio"] = @(SDL_GetWindowPixelDensity(window));
    [js evaluateScript:script(@"scene.js")];
    // A test's one frame waits for whatever the scene is loading.
    do
      host::turn(test ? .02 : 0);
    while (test && host::waiting);
    const auto start = SDL_GetTicks();
    while (running) {
      @autoreleasepool {
        SDL_Event event;
        while (!headless && SDL_PollEvent(&event))
          if (event.type == SDL_EVENT_QUIT ||
              (event.type == SDL_EVENT_KEY_DOWN && event.key.key == SDLK_ESCAPE))
            running = false;
          else
            host::input(js, event, window);
        host::turn(0);
        [js[@"__tick"]
            callWithArguments:@[ @(test ? 0 : SDL_GetTicks() - start) ]];
        if (test)
          break;
        if (!headless)
          present(layer);
        submit();
        SDL_Delay(1);
      }
    }
    if (test) {
      if (argc > 3) {
        check(!strcmp(argv[3], "--rear"), @"Unknown test pose");
        [js[@"demo"][@"rear"] callWithArguments:@[ @YES, @YES ]];
      }
      save(argc > 2 ? argv[2] : "dist/frame.ppm");
      return 0;
    }
    if (headless)
      return 0;
    SDL_Metal_DestroyView(view);
    SDL_DestroyWindow(window);
    SDL_Quit();
  }
}
