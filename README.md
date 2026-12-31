# 3cpp

[Live demos](https://chadcn.dev/3cpp/) · [Migration guide](skills/port-threejs/SKILL.md) · [Compatibility](skills/port-threejs/references/support-table.md) · [Benchmarks](benchmarks/) · [MIT](LICENSE)

**3cpp replaces the Three.js runtime for supported scenes.** Keep your JavaScript scene, camera, materials and animation code. Resolve `three` and supported addons to 3cpp, which implements the scene API and renders through C++. In the browser the renderer runs as WebAssembly. On macOS the same scene can run in a native Metal window.

Start with the [compatibility checker](#porting-an-existing-threejs-project). Custom shader hooks, loaders, TSL graphs and third-party packages may need changes. The [parity scene](tests/parity-scene.js) uses the same `new THREE.WebGLRenderer()` call on both platforms.

## Rendering performance

On an Apple M3 Max, the December 28, 2026 benchmark build recorded lower median paired frame times than Three.js r188 in **15 of 15 WebGPU** and **10 of 15 WebGL** workloads.

| Scene | WebGPU frame time change | WebGL frame time change |
| --- | ---: | ---: |
| 2,000 meshes with shadows | −44.4% | −21.5% |
| 1,000 materials | −40.5% | −23.5% |
| 2,000 meshes | −31.7% | −6.6% |

Lower is better. Glasshouse took 2.4% longer on WebGL. These historical results apply to the measured build and machine. See [all 30 tests, individual batches and methodology](benchmarks/).

[Shared vertex upload test](benchmarks/attribute-streams.md) measures two shaders using the same attributes at different locations. Run `npm run bench:attributes` after a build. The test checks WebGL2, WebGPU and the native renderer.

## Architecture

| Platform | Scene code | Graphics |
| --- | --- | --- |
| Browser | JavaScript modules | Emscripten C++ → WebAssembly → WebGL 2 or WebGPU |
| macOS | JavaScriptCore with [stand-ins](src/host.js) for the browser features scenes use | Objective-C++ → Metal with SDL3 presentation |

3cpp implements its own scene graph, material classes and transforms using gl-matrix, and procedural geometry using [a C++ port](cpp/earcut.hpp) of earcut. The bare `three` specifier is a compatibility key resolved to `3cpp.js` on the web and to the same source on macOS, where `#engine` picks the built-in engine over the WebAssembly one. The build rejects upstream Three.js package inputs.

JavaScript keeps the scene graph and the Three.js interface. C++ culls and sorts, owns GPU resources and drawing, and does the maths for shapes, picking, skinning and animation. The [WebGL](cpp/web.cpp), [WebGPU](cpp/webgpu.cpp) and [Metal](cpp/metal.hpp) engines take the same calls, [memory layout](cpp/abi.hpp) and shaders, and share [what is not specific to one](cpp/api.hpp). WebGL compiles GLSL ES directly. For WebGPU, C++ [rewrites it](cpp/vulkan.hpp) and naga translates it to WGSL. On macOS shaderc compiles it to SPIR-V and SPIRV-Cross generates Metal shading language. Material variants compile on first use and stay cached for the renderer lifetime.

The `three/tsl` entry shares node identities, materials and native scene handles with `three` and `three/webgpu`. Tools that only construct shader graphs can import `3cpp/tsl/graph` without starting the renderer or loading WebAssembly.

## Run

Use Node 22 or newer, npm, Rust with Cargo (run `rustup target add wasm32-unknown-unknown`) and an activated Emscripten SDK with `em++` on PATH. The first build downloads Emscripten's WebGPU headers into `.local/emcache`. To install a local SDK if needed, run these commands from the project root.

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

When updating an existing installation, rebuild the engine and copy the matching browser bundle and WASM files together. A stale `draco_decoder_gltf.wasm` or `webgpu.wasm` can break a newer `3cpp.js`. The standard build also generates the loader addons under `dist/addons`.

Open [the demos](http://127.0.0.1:5830/). Their source is in [examples/demos](examples/demos), listed in [examples/demos.mjs](examples/demos.mjs). To add one, write `examples/demos/<name>.js`, add its entry, run `node tests/demos.mjs --thumbnails` after a build to draw its picture, then build again.

In a second terminal run `npm run desktop` for the Metal window, which shows the parity scene. Press Escape to close it. The first launch after a shader changes waits for macOS to compile it, which can take several seconds; later launches use the system's cache.

## Test

Run `npm test` after a build, with Google Chrome installed. Each file starts its own loopback server and also runs alone, e.g. `node tests/backends.mjs`.

| File | Checks |
| --- | --- |
| `parity` | One fixed frame on WebGL against Metal, draw counts, texture updates and disposal |
| `api` | Shapes, picking, skinning and animation against [known answers](tests/maths-cases.js) and the original earcut, in Node and in the Mac app, and that both builds export the same names |
| `raster` | Depth comparisons, masked color writes, polygon offset, blend factors and equations. Set `THREE_BUILD` to check the same draws against r187. |
| `backends` | Shadows, skinning, instancing, blending, environment light, glass and post-processing on WebGL, WebGPU and Metal, against pixels worked out by hand |
| `instancing` | Copies in an `InstancedMesh` match separate meshes pixel for pixel, and each engine draws them in one call |
| `gltf` | Interleaved, skinned, animated and Draco files, and rejection of broken ones |
| `draco`, `draco-web` | Standalone meshes, point clouds, typed attributes, compressed GLB views, worker limits and rendered colors |
| `resident`, `crowd-color` | GPU animation textures after releasing CPU pixels, clone updates and animated instance tint |
| `attribute-streams` | Shader slot changes, dirty updates, interleaved streams, shared geometry and disposal |
| `mip`, `sky-capture` | Active mip level, filtered sky captures and restoration of the previous cube face and mip |
| `ambient-ground`, `ambient-pass` | Tilted surfaces, packed depth, baked AO, SSAO, SAO and compositing |
| `controls` | OrbitControls with real mouse input |
| `framebuffer`, `pbr` | Render targets, passes, probes, antialiasing and texture maps on WebGL, WebGPU and Metal |
| `static-glb`, `math` | Static models, vector maths |
| `demos` | Every demo loads, moves, answers a drag, stays off the network and looks the same in the Mac app |
| `host` | The Mac app's pictures, models, Draco, timers and input |

## Try another scene

Run `npm run build -- ./path/to/scene.js` with a trusted entry file using bare imports from `three`. Open [scene.html](http://127.0.0.1:5830/scene.html) and relaunch the desktop executable. Run `npm run build` to restore the parity scene, which the tests need. The desktop host bundles the scene and replaces the module at build time. Browser integration uses the [import map](examples/scene.html). The WebGL 2 engine is embedded in `3cpp.js`. For WebGPU also serve `webgpu.wasm` and `naga.wasm` alongside it with MIME type `application/wasm`. Keep the license notices with your build. The module uses top-level await so the renderer constructor stays synchronous.

### Compatibility today

- Perspective and orthographic cameras, transforms, groups, layers, indexed and non-indexed buffer geometry, material groups, draw ranges, wireframes, lines and fixed-size points. An InstancedMesh or InstancedBufferGeometry takes one draw however many copies it has. Its copies are still drawn one at a time for transmissive materials, and when only some of them are mirrored. As in Three.js, set `needsUpdate` after changing `instanceMatrix` or `instanceColor`.
- Basic, normal, matcap, toon, standard and physical materials. Lighting includes multiple directional, point, spot and hemisphere lights, rectangular emitters and spherical harmonic probes. One directional light can cast a shadow, including a cascaded atlas. Standard and physical materials integrate rectangular emitters with [linearly transformed cosines](https://eheitzresearch.wordpress.com/415-2/), including clearcoat. The [GGX tables](src/data/ggx.ltc) carry the [LTC authors’ notice](tools/licenses/ltc.LICENSE).
- The GPU evaluates relative and absolute morph targets, per-instance morph weights and skinning. Update changed buffer attributes with `needsUpdate`. The renderer uploads the joint palette and weights without rebuilding vertex buffers for each pose.
- TSL supports live uniforms, texture reads, varyings, assignments, branches and loops. RenderPipeline, scene passes and render-to-texture nodes can share named color attachments and depth. The WebGPU renderer also runs compute graphs on WebGPU in Chrome and Metal in the native macOS app. Storage buffers can feed vertex attributes directly.
- Use `glslFn` for custom shader functions, including helper dependencies, texture parameters and writable arguments. `wgslFn` lowers ordinary scalar and vector functions into the shared shader pipeline. WGSL storage declarations, pointers and full shader entry points still need a dedicated implementation.
- Materials respect the renderer's tone mapping, exposure and output color space. The same six tone curves are available as TSL nodes. Run `THREE_BUILD=/path/to/r187/build node tests/tsl-render.mjs` to compare sampled shader output against an isolated reference renderer. The default test uses recorded values.
- Selected `onBeforeCompile` hooks for vertex positions, UVs, color, normal, roughness, metalness and emission. Hooks that require other chunks or defines may not work.
- Data textures support one to four channels, cube maps, 3D volumes and 2D arrays. Call `addLayerUpdate(layer)` before setting `needsUpdate` to upload only selected array layers. Use `setRenderTarget(target, layer)` to draw into a layer.
- DDS and KTX loaders preserve supplied mip levels and cubemap faces. Compressed textures can use BC, ETC2/EAC and ASTC formats when the device supports them. The upload path can expand BC1–3 and unsigned BC4–5 when native storage is unavailable.
- Browser HTMLTexture, CanvasTexture, VideoTexture and VideoFrameTexture upload directly to WebGL2 and WebGPU. The HTML path uses drawable canvas subtrees where available and self-contained SVG snapshots elsewhere.
- ArrayCamera renders per-eye viewports on all three backends. WebXRController handles grip, aim, hand joints and pinch events. Immersive presentation currently needs an XRWebGLLayer on WebGL2. The automated tests simulate session input and compare actual GPU output. Physical headset behavior is unverified.
- ObjectLoader and BufferGeometryLoader read scene JSON including interleaved geometry, shared textures and materials, animation clips, skeletons and light targets. Set `THREE_BUILD` to a local reference build directory when running `node tests/scene-document.mjs` to include the two-way interchange check.
- NodeLoader, NodeMaterialLoader and NodeObjectLoader restore typed shader expressions, shared uniforms and texture samplers. Scenes can also use registered node and material classes. JavaScript callbacks need custom serialization. The r187 loader used in the reverse comparison needs a test-only UUID setter.
- The Mac app shows one canvas and has no page around it: no HTML elements, 2D canvas or WebGL context. Scenes get the mouse, keyboard, window size, timers, `fetch` and picture loading.
- `WebGPURenderer` draws the same scenes, render targets, cube cameras and effects through WebGPU. Await `init()` before the first render: it downloads the [WebGPU engine](src/webgpu.js), which other pages never load. Read targets back with `readRenderTargetPixelsAsync`.
- ShaderMaterial accepts custom uniforms such as `tint`, `sun` and `direction`. The GLSL adapter separates them from engine fields. Color and depth-packing chunks are available to custom shaders.
- `GLTFLoader` accepts `setDRACOLoader(new DRACOLoader())`. The browser fetches the bundled Draco WASM on demand and decodes primitives on up to four workers by default. Use `setWorkerLimit(n)` to limit concurrency and `dispose()` after loading. Pages that block workers use the same decoder locally. Native builds link it directly.
- DataTexture pixels may be released in `onUpdate`. Keep the GPU texture alive and retain an asset source for a new renderer or context loss. Compatible clones can reuse an existing GPU copy. Set `needsUpdate` when supplying new pixels.
- `SSAOPass` and `SAOPass` reconstruct view positions from depth, then filter the result against depth and normals. Their sampling patterns can differ from those of other renderers.
- WebXR sessions, some shader nodes, material features and addons remain incomplete. See the [support table](skills/port-threejs/references/support-table.md) for known gaps.

To compare exported names, scalar constants and prototype methods with a reference build on disk, run `node tools/parity-report.mjs /path/to/three/build --json`. The reference stays outside the engine. Run `node tests/renderer-parity.mjs` for pixel checks and `node tests/compute.mjs` for storage, dispatch and GPU-to-draw checks.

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

Build a local package from this checkout after installing the [prerequisites](#run). The public release is distributed through GitHub.

```sh
npm ci
WEB_ONLY=1 npm run build
npm run build:port
npm run test:port
npm pack
```

In your app directory, install the resulting archive and inspect the project before editing it.

```sh
npm install /path/to/3cpp/3cpp-0.1.0.tgz
npx --no-install 3cpp check .
npx --no-install 3cpp port .
```

The last command previews the changes. Follow the [port-threejs skill](skills/port-threejs/SKILL.md) for Vite, esbuild, webpack, Next.js, React Three Fiber and import maps. Review [supported imports](skills/port-threejs/references/support-table.md), compare the original and migrated scene at the same animation time, and exercise input and workers. Remove upstream Three.js from the production dependency graph and verify the final bundles and runtime. A clean import scan alone cannot establish visual parity.

## Licenses

Original 3cpp code is available under the [MIT license](LICENSE). Third-party code retains its own notices. See [Three.js](THREE-LICENSE) for selected shaders and SMAA data, [earcut](cpp/earcut.LICENSE), [Draco](cpp/draco.LICENSE) and [Naga](tools/licenses/naga.LICENSE). The package build collects additional dependency notices in `dist/`.
