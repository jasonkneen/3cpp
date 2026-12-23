# 3cpp

3cpp runs a growing subset of Three.js scenes on two C++ rendering backends. The same [scene](tests/parity-scene.js) imports `three`, constructs a scene and calls `new THREE.WebGLRenderer()` on both platforms.

| Platform | Scene code | Graphics |
| --- | --- | --- |
| Browser | JavaScript modules | Emscripten C++ → WebAssembly → WebGL 2 or WebGPU |
| macOS | JavaScriptCore with [stand-ins](src/host.js) for the browser features scenes use | Objective-C++ → Metal with SDL3 presentation |

3cpp implements its own scene graph, material classes and transforms using gl-matrix, and procedural geometry using [a C++ port](cpp/earcut.hpp) of earcut. The bare `three` specifier is a compatibility key resolved to `3cpp.js` on the web and to the same source on macOS, where `#engine` picks the built-in engine over the WebAssembly one. The build rejects upstream Three.js package inputs.

JavaScript keeps the scene graph and the Three.js interface. C++ culls and sorts, owns GPU resources and drawing, and does the maths for shapes, picking, skinning and animation. The [WebGL](cpp/web.cpp), [WebGPU](cpp/webgpu.cpp) and [Metal](cpp/metal.hpp) engines take the same calls, [memory layout](cpp/abi.hpp) and shaders, and share [what is not specific to one](cpp/api.hpp). WebGL compiles GLSL ES directly. For WebGPU, C++ [rewrites it](cpp/vulkan.hpp) and naga translates it to WGSL. On macOS shaderc compiles it to SPIR-V and SPIRV-Cross generates Metal shading language. Material variants compile on first use and stay cached for the renderer lifetime.

## Run

Use Node 22 or newer, npm and an activated Emscripten SDK with `em++` on PATH. The first build downloads Emscripten's WebGPU headers into `.local/emcache`. To install a local SDK if needed, run these commands from the project root.

```sh
git clone --depth 1 https://github.com/emscripten-core/emsdk.git .local/emsdk
.local/emsdk/emsdk install 7.0.5
.local/emsdk/emsdk activate 7.0.5
```

On macOS install Xcode command line tools and run `brew install pkg-config sdl3 shaderc spirv-cross`. The Metal host targets Apple silicon. Set `WEB_ONLY=1` for both build and test to skip native work on macOS.

On Linux and Windows, `cmake -S cpp/desktop -B build && cmake --build build` builds `dist/3cpp(.exe)` over GLES3 (Mesa/NVIDIA on Linux, ANGLE on Windows), fetching SDL3 and quickjs-ng itself - nothing third-party is committed. A build host with no window-system headers at all (containers, CI, this project's own Spark) still configures and builds a windowless binary: `--headless` and `--test` work, cpp/desktop/CMakeLists.txt prints a warning instead of failing, and SDL3 falls back to its own dummy/offscreen driver. To actually open a window on Linux, install development headers for whichever windowing system you use before configuring - X11 needs `libx11-dev libxext-dev libxrandr-dev libxcursor-dev libxi-dev libxss-dev libxtst-dev libxkbcommon-dev` (Debian/Ubuntu package names; Wayland needs its own `wayland-client`/`wayland-egl`/`wayland-cursor`/`xkbcommon` development packages instead). Windows needs no extra packages: ANGLE ships with the fetched SDL3.

```sh
npm ci
npm run build
npm start
```

Open [the demos](http://127.0.0.1:5830/). Their source is in [examples/demos](examples/demos), listed in [examples/demos.mjs](examples/demos.mjs). To add one, write `examples/demos/<name>.js`, add its entry, run `node tests/demos.mjs --thumbnails` after a build to draw its picture, then build again.

In a second terminal run `npm run desktop` for the Metal window, which shows the parity scene. Press Escape to close it. The first launch after a shader changes waits for macOS to compile it, which can take several seconds; later launches use the system's cache.

## Test

Run `npm test` after a build, with Google Chrome installed. Each file starts its own loopback server and also runs alone, e.g. `node tests/backends.mjs`.

| File | Checks |
| --- | --- |
| `parity` | One fixed frame on WebGL against Metal, draw counts, texture updates and disposal |
| `api` | Shapes, picking, skinning and animation against [known answers](tests/maths-cases.js) and the original earcut, in Node and in the Mac app, and that both builds export the same names |
| `backends` | Shadows, skinning, instancing, blending, environment light, glass and post-processing on WebGL, WebGPU and Metal, against pixels worked out by hand |
| `instancing` | Copies in an `InstancedMesh` match separate meshes pixel for pixel, and each engine draws them in one call |
| `gltf` | Interleaved, skinned, animated and Draco files, and rejection of broken ones |
| `controls` | OrbitControls with real mouse input |
| `framebuffer`, `pbr` | Render targets, passes, probes, antialiasing and texture maps on WebGL, WebGPU and Metal |
| `static-glb`, `math` | Static models, vector maths |
| `demos` | Every demo loads, moves, answers a drag, stays off the network and looks the same in the Mac app |
| `host` | The Mac app's pictures, models, Draco, timers and input |

## Try another scene

Run `npm run build -- ./path/to/scene.js` with a trusted entry file using bare imports from `three`. Open [scene.html](http://127.0.0.1:5830/scene.html) and relaunch the desktop executable. Run `npm run build` to restore the parity scene, which the tests need. The desktop host bundles the scene and replaces the module at build time. Browser integration uses the [import map](examples/scene.html). Serve `3cpp.js` and `engine.wasm` together with WASM MIME type `application/wasm`, add `webgpu.wasm` and `naga.wasm` if you use `WebGPURenderer`, and include `gl-matrix.LICENSE` and `earcut.LICENSE`. The module uses top-level await so the renderer constructor stays synchronous.

### Compatibility today

- Perspective and orthographic cameras, transforms, groups, layers, indexed and non-indexed buffer geometry, material groups, draw ranges, wireframes, lines and fixed-size points. An InstancedMesh or InstancedBufferGeometry takes one draw however many copies it has. Its copies are still drawn one at a time for transmissive materials, and when only some of them are mirrored. As in Three.js, set `needsUpdate` after changing `instanceMatrix` or `instanceColor`.
- Basic materials, vertex colors, linear fog, opacity, alpha testing, depth and face culling. Standard and Physical materials support GGX highlights, metallic response and a clearcoat approximation under ambient light and one directional light. Up to eight additional point, spot or hemisphere lights provide diffuse lighting. Phong remains approximate.
- Selected `onBeforeCompile` hooks for vertex positions, UVs, color, normal, roughness, metalness and emission. Hooks that require other chunks or defines may not work.
- RGBA8 DataTexture maps, plus browser images readable by a 2D canvas. Sampling supports linear or nearest filtering, and clamped or repeating edges. Set `needsUpdate` after changing buffer or texture data.
- The Mac app shows one canvas and has no page around it: no HTML elements, 2D canvas or WebGL context. Scenes get the mouse, keyboard, window size, timers, `fetch` and picture loading.
- `WebGPURenderer` draws the same scenes, render targets, cube cameras and effects through WebGPU. Await `init()` before the first render: it downloads the [WebGPU engine](src/webgpu.js), which other pages never load. Read targets back with `readRenderTargetPixelsAsync`.
- A ShaderMaterial cannot declare names the engine's own shader block uses, such as `tint`, `sun`, `fog` or `lights`.
- Morph targets, XR and most addons remain outstanding. Some unsupported options are ignored. This is an early compatibility layer.

## Original globe port

[ports/globe](ports/globe) preserves the dedicated Battleworld C++ renderer. It uses desktop OpenGL and browser WebGL 2, with its own shaders and baked art. The generic Metal example runs independently. The globe still needs the separate Battleworld native checkout, GLM, FreeType and SDL3. Its world links target the local Battleworld server on port 5730.

```sh
bash ports/globe/build.sh ../battleworld-native
./dist/globe/battleworld --test
```

Generated packs, SDKs and binaries stay out of Git.

## Optional TreeGen Native

Build with `npm run build:treegen` (CMake 3.28+, Emscripten, Git and C++23).
This fetches [TreeGen Native](https://github.com/SamG-Coder/treegen-native/tree/dfaaea67db2bad0f83940de74732bba616b3e582)
at a pinned revision. Serve the generated treegen.wasm next to the importing bundle and distribute
treegen.LICENSE with it. When bundling for browsers with esbuild, mark node:module
and node:fs external for Emscripten's Node-only imports.

```js
import { createTreeGen } from '3cpp/treegen';
const garden = await createTreeGen();
const birch = garden.grow('Silver Birch', { seed: 7, resolution: 128 });
scene.add(birch);
```

Use garden.species for names and kinds. Growth is synchronous. Generate once per
recipe outside the frame loop, then reuse the geometry and materials for instances.
Dispose geometries, materials and shared maps when done. Run `npm run test:treegen`
after building the engine and addon. For native use, run `bash tools/treegen.sh native`
or add cpp/treegen as a CMake subdirectory and link the treegen target. The native
sample writes OBJ files, e.g. `.local/treegen-native-build/grow3cpp "Silver Birch" birch.obj seed 7`.

## Porting an existing Three.js project

Load the `port-threejs` skill (`skills/port-threejs/SKILL.md`) for the full walkthrough.
In short: install 3cpp from the tarball or git URL you were given (not yet on the public
npm registry), run `npx --no-install 3cpp check <project-dir>` to see what's supported,
partial or missing before changing anything, add one plugin or alias block for your
bundler (Vite, esbuild, webpack, Next.js, or a plain import map — `tools/port-vite.mjs`,
`tools/port-esbuild.mjs`, `tools/port-webpack.mjs`, `tools/port-importmap.mjs`), run it,
diff a captured frame against the original build, fix what the checker flagged as
partial, and remove the `three` dependency once pictures match. The support table at
`skills/port-threejs/references/support-table.md` is generated from 3cpp's own exports
(`npm run build:port`) and can't go stale — a test enforces that.

## Licenses

Selected GLSL shaders and SMAA lookup images in `src/shaders` carry the [Three.js MIT license](THREE-LICENSE). The glTF decoder uses Google's Apache-2.0 licensed draco3dgltf package.
