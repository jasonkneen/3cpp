# 3cpp widget renderer

`3cpp::renderer` is an embeddable C++20 library. The host supplies the graphics device and owns submission, presentation and lifetime of the window. The same stream of UI primitives works with Metal on macOS and WebGPU in Emscripten. The library shares the engine's Metal pipeline construction, WebGPU shader and bind-group helpers and GLSL to WGSL translator. It has no Qt, SDL, JavaScriptCore or scene-graph dependency.

## Build

Run these commands from the 3cpp checkout on a Mac with Apple Clang, CMake 3.25+, Ninja, Node, `glslc` and `spirv-cross` on the path.

```sh
cmake -S renderer -B .local/ui-metal -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build .local/ui-metal
MTL_DEBUG_LAYER=1 ctest --test-dir .local/ui-metal --output-on-failure
cmake --install .local/ui-metal --prefix "$PWD/.local/metal-sdk"
```

For the browser, activate Emscripten with the emdawnwebgpu port available. The default translation step builds the repository's locked Naga compiler with Cargo and the `wasm32-unknown-unknown` Rust target. Set `-DCPP3_NAGA_WASM=/path/to/naga.wasm` to use an existing 3cpp translator. Use a separate build directory and installation prefix for each architecture.

```sh
emcmake cmake -S renderer -B .local/ui-web -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build .local/ui-web
cmake --install .local/ui-web --prefix "$PWD/.local/web-sdk"
```

Include the source via `add_subdirectory(path/to/3cpp/renderer 3cpp-renderer)` or use the installed package.

```cmake
find_package(3cpp CONFIG REQUIRED)
target_link_libraries(my_ui PRIVATE 3cpp::renderer)
```

## Record a frame

```cpp
#include <3cpp/renderer.hpp>
using namespace cpp3::ui;

void paint(Frame& f, float seconds) {
    f.reset(640, 360, 2, seconds); // 1280 by 720 physical pixels
    f.mask({0, 0, 640, 360}, 18);
    f.gradient({0, 0, 640, 360}, 0, {.07f,.13f,.26f,1}, {.08f,.48f,.64f,1});
    f.shader({12,12,616,336}, 12, 1, {.2f,.7f,1,.5f}, {.5f,.2f,1,.5f}, {6,.2f});
    f.shadow({166,88,308,196}, 22, {0,0,0,.2f}, 18);
    f.glass({166,82,308,196}, 22, {1,1,1,.16f}, {1,1,1,.7f}, 3, 9);
}
```

Rectangles are left, top, width, height. Line endpoints are x1, y1, x2, y2. Supply straight RGBA values in the drawing color space. The fragment shader outputs premultiplied alpha. Coordinates, stroke widths, corners, blur and refraction use logical pixels from the top left. `mask` applies to the entire frame. `setSeconds` changes just the frame clock. Timed path segments and custom shaders can animate while keeping instance data resident.

A normal frame batches all shapes into one instanced strip draw. For glass, the first pass records the scene preceding the first lens into a sampleable texture. The first lens resolves that image and renders refraction, tint and a rim. Remaining lenses sample the same scene. They have no access to unrelated windows, sibling controls or text painted later by a toolkit.

## Host contracts

- In Objective-C++, include `<3cpp/metal.hpp>` and create a `MetalRenderer` per device and color format. Supply an active color-only, single-sample encoder with a full-size viewport and matching target format. For glass, call `background(encoder, frame)` first on a transparent, sampleable intermediate. End that pass before calling `encode(encoder, frame, intermediateTexture)` on the final encoder. Without glass, call `encode(encoder, frame)` alone. The host ends the pass and commits. Rebind pipeline and draw state if continuing the same encoder.
- In WebAssembly, include `<3cpp/webgpu.hpp>` and create a `WebGPURenderer` per independently submitted surface, using its actual canvas format. Call `record(encoder, view, frame, widthPx, heightPx)`. It clears the destination and records one or two passes. Finish and submit before recording another frame on the same renderer. Recreate it if the device or format changes.

## Widget textures and paths

`Frame::ellipse` draws a filled or stroked ellipse. `Frame::image` samples a normalized subrectangle of a premultiplied RGBA texture. Bind the texture with `encode(encoder, frame, texture, commands)` on Metal or the optional final atlas argument to `record` on WebGPU. Keep batches in paint order. Separate batches when the source texture changes, including the glass background. For an encoder with unretained resources, pass its command buffer to `background` and `encode` to retain the instance data through completion. The host keeps render targets alive.

On Metal, `MetalPaths::rasterize(commands, atlas, tiles)` records a compute pass before the render encoder opens. Supply a shader-readable and writable RGBA8 unorm texture on the same device. Each `PathTile` points to closed contours in tile-local physical pixels. Use nonoverlapping atlas rectangles inside the texture. The compute shader supports nonzero and even-odd fill rules, an optional second clip path and linear, radial and conical gradients. The caller can reuse coverage masks with different foreground colors. Text layout, glyph selection and outline construction belong to the host. The renderer never reads the atlas back to the CPU.

## Procedural backgrounds

`Frame::wallpaper` records a single instance for `Wallpaper::Aurora`, `Wallpaper::LiquidGlass`, `Wallpaper::Contour` or `Wallpaper::Halftone`. Pass a base color followed by three palette colors. Intensity blends the pattern into the base. Scale changes feature size. Quiet center attenuates contrast under text. Grain is measured in 8-bit levels.

```cpp
void background(cpp3::ui::Frame& f, float seconds) {
    f.reset(640, 360, 2, seconds);
    f.wallpaper({0,0,640,360}, 0, cpp3::ui::Wallpaper::Aurora,
                {.08f,.09f,.11f,1}, {.47f,.32f,.99f,1},
                {.15f,.81f,.87f,1}, {.91f,.48f,1,1}, .94f, 1, .85f, 3);
}
```

Advance the 36-second loop with `setSeconds` before submission. The built-in patterns use [wallpaper.glsl](shaders/wallpaper.glsl) on Metal and WebGPU. They need no intermediate texture, including the ribbed LiquidGlass pattern. The separate `Frame::glass` lens samples earlier primitives. Custom `CPP3_UI_SHADER` effects can coexist with these backgrounds.

## App shaders

`-DCPP3_UI_SHADER=/absolute/path/to/effects.glsl` selects the GLSL function compiled into this renderer. Start with [effects.glsl](shaders/effects.glsl). Keep its signature and return straight RGBA. Choose the effect with the third argument of `Frame::shader`. Positive IDs call `cpp3Effect` with local UV coordinates, logical size, the frame clock, two colors and two `vec4` parameter blocks. ID zero draws the built-in ribbon field over the card color passed in the first parameter block.

The build generates Metal Shading Language or WGSL from [one vertex source](shaders/ui.vert) and [one fragment source](shaders/ui.frag). The host compiles the pipeline when the renderer is created. Changing the application shader requires rebuilding the library. Shader source is trusted application code.
