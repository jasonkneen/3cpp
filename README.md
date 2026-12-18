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
- Basic materials, vertex colors, linear fog, opacity, alpha testing, depth and face culling. Standard and Physical materials support GGX highlights, metallic response and a clearcoat approximation under ambient light and one directional light. Up to eight additional point, spot or hemisphere lights provide diffuse lighting. Phong remains approximate.
- Selected `onBeforeCompile` hooks for vertex positions, UVs, color, normal, roughness, metalness and emission. Up to eight extra float or vector uniforms per variant. Hooks that require other chunks or defines may not work.
- RGBA8 DataTexture maps, plus browser images readable by a 2D canvas. Sampling currently uses linear filtering and clamp-to-edge. Set `needsUpdate` after changing buffer or texture data.
- Native supports one renderer and a minimal animation loop. It lacks browser DOM interaction, network loaders and WebGL context access. Native antialiasing options are currently ignored.
- Full shadow coverage, arbitrary ShaderMaterial programs, morph targets, advanced physical material extensions, XR, WebGPU and most addons remain outstanding. Some unsupported options are ignored. This is an early compatibility layer.

### Next compatibility tests

Add isolated reference scenes for material and texture settings, then shadows, hardware instancing and browser controls. Compare each against the pinned Three.js release and measure frame times separately from image fidelity.

## Original globe port

[ports/globe](ports/globe) preserves the dedicated Battleworld C++ renderer. It uses desktop OpenGL and browser WebGL 2, with its own shaders and baked art. The generic Metal example runs independently. The globe still needs the separate Battleworld native checkout, GLM, FreeType and SDL3. Its world links target the local Battleworld server on port 5730.

```sh
bash ports/globe/build.sh ../battleworld-native
./dist/globe/battleworld --test
```

Generated packs, SDKs and binaries stay out of Git.

## Space test bed

The [roadmap and test instructions](ROADMAP.md) track compatibility against the sibling Space game. With both projects installed, run `npm run build:space`, `npm run test:space` and `npm start`. Open [3cpp](http://127.0.0.1:5830/space/) or launch `npm run desktop:space`. Optional `npm run compare:space` builds [the stock reference](http://127.0.0.1:5830/space/stock.html) in `.local/reference` using the sibling checkout and compares both renderers. The first fixture uses the game's animated rover. Run `npm run audit:space` for full-source API usage and missing methods.


### Original Space campaign (experimental)

Install dependencies in both sibling checkouts. Run `npm run check:campaign` to link Space and its Aster Vale terrain against 3cpp. Run `npm run start:campaign` to build the browser renderer and serve the original game on http://127.0.0.1:5831/. The server copies the initial JSON stores into `.local/campaign/` on first run. Changes there persist separately from the original saves.

Space supplies the game logic. The campaign and survey share terrain code in `../space/src/planet/vale`. The game and scene adapter remain JavaScript. The browser graphics backend runs C++ via WebAssembly.

Try [Paleglass Torus](http://127.0.0.1:5831/?landscape=torus) for a fresh start 120 m over the interior. This preview builds the terrain before starting flight. Normal campaign flights prepare the same terrain during approach. Run `node tests/campaign-torus.mjs` against the server to verify active ground draws. Use `PORT` to target another server.

Linking checks exports only. Start a new game to test orbit or open [Aster Vale approach](http://127.0.0.1:5831/?landscape=regional) to test terrain. Arrow Up applies thrust. W controls pitch. The WebGL path supports directional shadows and filtered cubemap lighting. The bloom pass rolls off bright highlights and normalizes the five blur weights to preserve contrast over sunlit terrain. Shader coverage and visual parity are incomplete. The separate browser checks `npm run test:title`, `npm run test:skin` and `npm run test:interior` exercise the original title, astronaut animation and compressed ship interior after a build. These checks do not establish campaign parity.

Selected GLSL shaders and SMAA lookup images in `src/shaders` carry the [Three.js MIT license](THREE-LICENSE). The glTF decoder uses Google's Apache-2.0 licensed draco3dgltf package.

### Space export checks

Run `npm run test:exports` after `npm run build:space` with the sibling game installed. It checks every direct Space symbol against the browser bundle and the native adapter. The test runs the game's animation runtime, checks spatial queries and geometry, renders a small scene in Chrome and compares the sampled colors with Metal on macOS. The reference Three.js package is unnecessary for these checks.

| Area | Supported subset and limits |
| --- | --- |
| Geometry and picking | Basic path sampling, planar triangulation with holes, ring and tube meshes, regular solids, edge outlines, bounding volumes and triangle picking. Curves use sampled paths. Picking omits skin deformation and per-group face culling. |
| Animation | Named property tracks, scalar and vector interpolation, quaternion slerp, looping, reverse playback and rest-pose reset. Concurrent actions do not blend weights. |
| Shaders and lights | GLSL float and vector uniforms, simple ShaderMaterial programs, per-instance attributes through separate draws, fog, billboards and local lights. Arbitrary includes, uniform arrays and custom samplers still need work. |
| Batching | BatchedMesh uses child meshes. InstancedBufferGeometry and InstancedMesh still submit separate draws. |
| Targets and probes | DepthTexture and WebGLRenderTarget describe resources and resizing. PMREMGenerator can prefilter small CPU probes from RGBA data or flat scene colors. The WebGL backend also filters GPU cubemaps for roughness-dependent reflections. |

See [the roadmap](ROADMAP.md) for the outstanding renderer and addon work.

### Fly the three-planet system

Build with `WEB_ONLY=1 npm run build:space` and run `npm start`. Open [Flight mode](http://127.0.0.1:5830/space/play.html?mode=flight). It runs the Aster Vale flight and traversal loop independently of the campaign, with shared Space weapon visuals and dust, 3cpp bloom and three landable bodies. It uses no campaign saves. Rocks and vegetation are scenery.

Start over Aster Vale. Terra is straight ahead and Rime is to starboard. Hold Up for full throttle, then release. Press L once the nearest planet changes to land there, or keep flying and pitch down to skim the surface. Autoland finds a dry patch, stops to extend the gear and deploys the rover. Press E to walk and B to fly again. R returns to orbit.

| Action | Keyboard | Standard controller |
| --- | --- | --- |
| Turn and pitch | A/D and W/S | Left stick, pull back to climb |
| Throttle | Up/Down | RT/LT |
| Flat yaw | | LB/RB |
| Camera | Mouse, C to center | Right stick |
| Roll and vertical thrust | Q/E for roll | Click R3 to switch right stick modes |
| Fire and missile | Space and M | A and X |
| Land | L | D-pad down |
| Walk or board rover | E | A |
| Relaunch | B | X |

Run `npm run test:system` after building for Chrome flight, landing and traversal checks with a simulated controller. Use `npm run test:flight` for the single-planet benchmark. Run `node tests/system-perf.mjs` separately to measure real-time frame gaps at 1460 × 1075 during Terra approach, landing, relaunch and low flight. The benchmark uses browser animation timestamps and includes the rover handoff.

### Play the Aster Vale survey

After `npm run build:space` and `npm start`, open [Aster Vale](http://127.0.0.1:5830/space/play.html). This browser mission combines Space's surface traversal, six-wheel contact solver, rover and explorer with a 3cpp terrain and HUD. It runs separately from the campaign entry and needs no stock renderer.

Aster Vale has a dry survey basin, dune fields, saltwater basins and scattered succulents. Add `?planet=earth` to the survey URL or `&planet=earth` to the regional campaign preview for the [Terra survey](http://127.0.0.1:5830/space/play.html?planet=earth) and [temperate approach](http://127.0.0.1:5831/?landscape=regional&planet=earth). This replaces the surface for that session. Water has a level contact surface with animated shading. Rocks and vegetation are scenery.

- Drag to orbit, scroll to zoom and press C to recenter.
- Drive with WASD. Hold Shift to boost or Space to brake. F navigates to the nearest remaining sample.
- Press E to exit, collect a nearby sample or board again. On foot, WASD follows the camera. S turns the astronaut toward you.
- Collect both samples for 280 credits. R restarts the survey.

Run `npm run test:gameplay` for the Chrome interaction test. It checks camera movement, wheel travel, walking, collection, reset and the WebAssembly request.

### Arrow flight test

Press B to enter the Arrow. This test combines boarding and launch. The ship rises into a hover. Hold the up arrow to build throttle and briefly press S to pitch up. Release both to maintain the climb. Throttle and pitch persist until changed. L starts autoland, which looks for a flatter site and deploys the gear. After touchdown the rover and sample sites are placed near the new landing spot. Collected sample credits persist until reset.

| Action | Keyboard | Standard gamepad |
| --- | --- | --- |
| Surface movement | WASD | Left stick |
| Interact with rover or sample | E | A |
| Board and launch | B | X on surface |
| Pitch down / up | W / S | Left stick forward / back |
| Bank into turn | A / D | Left stick left / right |
| Flat yaw | | LB / RB |
| Orbit camera | Drag | Right stick (default) |
| Roll and vertical thrust | Q / E to roll | Click R3 to switch modes. Right stick left / right rolls, forward / back rises / descends |
| Throttle up / down | Up / down arrows | RT / LT |
| Boost | Shift | B |
| Flight brake | X | Reduce throttle with LT |
| Guns / missile | Space / M | A / X in flight |
| Landing gear | N | Automatic after a 0.3 s hover within 10 m at less than 0.25 m/s |
| Autoland | L | D-pad down |

This is a flight and surface test. Projectiles are visual, with no combat targets. Flight is assisted relative to the local horizon. The 15.6 km radius sphere uses procedural terrain and an altitude-dependent sky. It has no orbital gravity simulation. The Arrow's WebGL shading uses the game's hull textures, packed occlusion, roughness and metalness, normal maps, and an approximate sky reflection. The gear uses standard materials in place of the Seeker plating shader.

Run `npm run test:flight` for the keyboard and simulated gamepad round trip. Run `node tests/pbr.mjs`, `node tests/framebuffer.mjs` and `node tests/static-glb.mjs` for the renderer checks.

### Optional TreeGen Native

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
