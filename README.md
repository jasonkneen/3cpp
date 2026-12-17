# 3cpp

3cpp runs a growing subset of Three.js scenes on two C++ rendering backends. The same [example](examples/demo.js) imports `three`, constructs a scene and calls `new THREE.WebGLRenderer()` on both platforms.

| Platform | Scene code | Graphics |
| --- | --- | --- |
| Browser | JavaScript modules | Emscripten C++ → WebAssembly → WebGL 2 |
| macOS | JavaScriptCore with a minimal frame and canvas host | Objective-C++ → Metal with SDL3 presentation |

3cpp implements its own scene graph, material classes, transforms and procedural geometry using gl-matrix and earcut. The bare `three` specifier is a compatibility key resolved to `3cpp.js` on the web and the native adapter on macOS. The build rejects upstream Three.js package inputs. Only the optional reference page uses Space's copy of Three.js.

The JavaScript adapter traverses the scene, culls objects, sorts draws and caches geometry. C++ owns GPU resources and drawing. Both backends consume [the same vertex and uniform layout](cpp/abi.hpp). WebGL compiles GLSL ES directly. On macOS shaderc compiles GLSL to SPIR-V and SPIRV-Cross generates Metal shading language. Material variants compile on first use and stay cached for the renderer lifetime.

## Run

Use Node 22 or newer, npm and an activated Emscripten SDK with `em++` on PATH. To install a local SDK if needed, run these commands from the project root.

```sh
git clone --depth 1 https://github.com/emscripten-core/emsdk.git .local/emsdk
.local/emsdk/emsdk install 7.0.5
.local/emsdk/emsdk activate 7.0.5
```

On macOS install Xcode command line tools and run `brew install pkg-config sdl3 shaderc spirv-cross`. The Metal host targets Apple silicon. Set `WEB_ONLY=1` for both build and test to skip native work on macOS.

```sh
npm ci
npm run build
npm start
```

Open [the demo](http://127.0.0.1:5830/). In a second terminal run `npm run desktop` for the Metal window. Press Escape to close it. Run `npm test` with Google Chrome installed and the default example built. The test starts its own loopback server, checks draw counts, texture updates and disposal, and compares a fixed browser frame to Metal on macOS. Native readback goes to `dist/frame.ppm`.

## Try another scene

Run `npm run build -- ./path/to/scene.js` with a trusted entry file using bare imports from `three`. Reload the browser and relaunch the desktop executable. Run `npm run build` to restore the example. The desktop host bundles the scene and replaces the module at build time. Browser integration uses the [import map](examples/index.html). Serve `3cpp.js` and `engine.wasm` together with WASM MIME type `application/wasm` and include `gl-matrix.LICENSE` and `earcut.LICENSE`. The module uses top-level await so the renderer constructor stays synchronous.

### Compatibility today

- Perspective and orthographic cameras, transforms, groups, layers, indexed and non-indexed buffer geometry, material groups, draw ranges, wireframes, lines and fixed-size points. InstancedMesh currently issues one draw per instance.
- Basic materials, vertex colors, linear fog, opacity, alpha testing, depth and face culling. Standard and Physical materials support GGX highlights, metallic response and a clearcoat approximation under ambient light and one directional light. Phong remains approximate.
- Selected `onBeforeCompile` hooks for vertex positions, UVs, color, normal, roughness, metalness and emission. Up to eight extra float or vector uniforms per variant. Hooks that require other chunks or defines may not work.
- RGBA8 DataTexture maps, plus browser images readable by a 2D canvas. Sampling currently uses linear filtering and clamp-to-edge. Set `needsUpdate` after changing buffer or texture data.
- Native supports one renderer and a minimal animation loop. It lacks browser DOM interaction, network loaders and WebGL context access. Native antialiasing options are currently ignored.
- Shadow maps, arbitrary ShaderMaterial programs, skinning, morph targets, advanced physical material extensions, environment lighting, render targets, post-processing, XR, WebGPU and most addons remain outstanding. Some unsupported options are ignored. This is an early compatibility layer.

### Next compatibility tests

Add isolated reference scenes for material and texture settings, then render targets and shadows, glTF skinning, hardware instancing and browser controls. Compare each against the pinned Three.js release and measure frame times separately from image fidelity.

## Original globe port

[ports/globe](ports/globe) preserves the dedicated Battleworld C++ renderer. It uses desktop OpenGL and browser WebGL 2, with its own shaders and baked art. The generic Metal example runs independently. The globe still needs the separate Battleworld native checkout, GLM, FreeType and SDL3. Its world links target the local Battleworld server on port 5730.

```sh
bash ports/globe/build.sh ../battleworld-native
./dist/globe/battleworld --test
```

Generated packs, SDKs and binaries stay out of Git.

## Space test bed

The [roadmap and test instructions](ROADMAP.md) track compatibility against the sibling Space game. With both projects installed, run `npm run build:space`, `npm run test:space` and `npm start`. Open [3cpp](http://127.0.0.1:5830/space/) or launch `npm run desktop:space`. Optional `npm run compare:space` builds [the stock reference](http://127.0.0.1:5830/space/stock.html) in `.local/reference` using the sibling checkout and compares both renderers. The first fixture uses the game's animated rover. Run `npm run audit:space` for full-source API usage and missing methods.
