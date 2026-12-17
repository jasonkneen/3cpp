# 3cpp roadmap driven by Space

The target is to run Space with the same scene and gameplay source on stock Three.js, 3cpp Wasm/WebGL 2 and native Metal. Keep Three.js as the reference and default in Space. Introduce changes in 3cpp behind the module resolver. Keep platform services separate from graphics so browser dependencies are visible. A match on Space covers only the features that game exercises.

## Reproduce the baseline

Use sibling checkouts of `3cpp` and `space`. Follow the [3cpp prerequisites](README.md#run) and install Space's dependencies with Node 24 and npm ci. Run these commands in 3cpp.

```sh
npm ci
npm run build:space
npm run test:exports
npm test
npm run test:space
# Optional comparison using the sibling checkout
npm run compare:space
npm start
```

- [3cpp rover](http://127.0.0.1:5830/space/) and [stock Three.js rover](http://127.0.0.1:5830/space/stock.html) use the same scene source and independent builds. Run `npm run desktop:space` on macOS.
- The build imports Space's current working files directly. The baseline commit is `6482c42ec468750866fb60b08431dbb3f95054f3`. Rebuild after edits. Record dirty status along with the commit when comparing performance.
- Inspect `dist/space/web.png`, `stock.png`, and on macOS `frame.ppm`. The tests compare RGB readbacks at time zero and check that a subsequent steering and travel update changes instance buffers. They also check geometry counts and texture lifecycle.
- The isolated viewer uses Space's actual baked rover, update logic and material definitions from `src/models/surfaceRover.js`. The camera, lights and display stand belong to the fixture. The native host resolves URL strings for module initialization. It does not load Space's image assets yet.

### M0 · Rover baseline established

At 960 × 640 on the M3 Max, the rover and stand draw 15,212 triangles. The browser uses Space's installed Three.js 0.185.1 for the reference and the independent 3cpp scene implementation for the candidate. The stock comparison is opt-in.

| Comparison | Mean absolute RGB error out of 255 | Channels differing by more than 12 |
| --- | ---: | ---: |
| Wasm vs Metal | 0.0008 | 0.00% |
| Wasm vs stock | 0.0090 | 0.00% |

The full-frame mean includes a large flat background. Inspect tyre tread, windshield, panel seams, lights and wheel joints separately. Rover shader hooks now run on both platforms. Automated tests compare individual crops, exercise brake and reverse lamp changes and check the rear view. Matching geometry counts alone cannot establish visual parity.

### Full game inventory

The source audit records file and line references in `dist/space/audit.json`. At the checkpoint it found 452 source files, 139 distinct Three.js symbols, 21 addon import paths, 45 assignments to onBeforeCompile and 23 distinct methods called directly on an identifier named renderer. All 139 direct symbols and 23 renderer methods now resolve. The browser supports single-sample render targets and mapped PBR materials. Native Metal has a smaller feature set. The audit counts names and does not establish behavioral compatibility.

The [Aster Vale browser mission](http://127.0.0.1:5830/space/play.html) exercises surface contact, camera-relative EVA, the Arrow ship, landing gear and the planet flight loop. The campaign entry still needs the SkyReach system's embedded Three.js aliases replaced, remaining addons, shader hooks and generic shadows. The static GLB path does not cover animated skins or Draco.

Run `npm run test:exports` after building to refresh this inventory, check both entry points and exercise the Space gear animation runtime, picking, geometry, scene helpers and GPU fixtures. The tests cover selected behavior. For example, WebGLRenderTarget supports sizing and lifecycle while GPU target binding still belongs to M4.

The scanner includes inactive routes, can match unrelated renderer variables and misses aliases, dynamic access and addon internals. Existing exports can have incomplete behavior. Use actual game runs to confirm blockers.

## Delivery order and acceptance gates

| Milestone | Implementation | Evidence required to advance |
| --- | --- | --- |
| M1 · Hardware instancing | Replace the per-instance loop in src/renderer.js with a shared matrix and tint buffer layout. Use WebGL vertex divisors and indexed instanced draws, and Metal instance IDs. Upload only changed ranges and release buffers on disposal. | Reduce rover draws from 85 to 14 or fewer on both backends. Keep 15,212 triangles. Compare parked, turning and uneven suspension poses, including a second frame with no writes. |
| M2 · Renderer state | Implement setDrawingBufferSize, viewport get/set, scissor and scissor test, clear, clearDepth, resetState, renderer.info reset behavior, initTexture, compile and compileAsync. Keep forceContextLoss browser-specific. | Exercise Space's src/main.js resize, warmup and split viewport paths. Check pixels after state restoration, resizing and resource teardown. Report unsupported settings explicitly. |
| M3 · Rover materials (partial) | Hook translation, Metal compilation and first rover comparisons passed. Extend to ShaderLib, repeat sampling, wider physical shading and color management. | Match close-ups of tyres and panel seams. Verify brake and reverse lamps change with input. Compare cropped frame errors to stock, flag unsupported hooks, and keep shader compilation out of steady-state frames. |
| M4 · Flight lighting and targets | Extend the WebGL framebuffer path with depth textures, PCF shadows, GPU environment filtering, ACES exposure and logarithmic depth. Extend the current local light and CPU probe support. Support HDR intermediate buffers and the Space composer passes including bloom and antialiasing. | Compare day, eclipse, cockpit and far-orbit scenes with identical camera and exposure. Check depth precision and render-target reuse through resize and view changes. |
| M5 · Ships and terrain | Run the actual GLTFLoader, DRACOLoader, imported fleet, landing gear, LOD and terrain workers. Provide native asset decoding and worker services, skeleton animation and required addon paths. | Load a ship, deploy gear, land, switch to a rover and return. Check asset failures and resource counts after repeat transitions. |
| M6 · Full game opt-in | Add a separate launch profile resolving bare three imports to 3cpp and retaining addon subpaths. Use isolated saves and disable external writes in acceptance runs. Implement native input, timing, audio and UI services or explicitly host the browser UI. | Run Space's game, traffic LOD, world LOD and habitat acceptance suites with the stock and candidate browser profiles. Replay the same flight and landing inputs on Metal. No silent fallback to the stock renderer. |
| M7 · Broader compatibility | Expand beyond Space using independent Three.js examples and API behavior tests. Add WebGPU as another backend after the shared rendering contracts stabilize. | Publish a per-platform feature matrix identifying supported, approximate and unsupported paths. Require behavior tests before marking a feature supported. |

## Performance protocol

Use a fixed game revision, camera track, viewport, pixel ratio, antialiasing, exposure, shadow resolution and asset cache state. Record at least three alternating runs per backend after warmup. Report median and p95 frame time, GPU time where available, draw calls, uploaded bytes, memory, shader stalls and load time. Keep offscreen readback separate from presented frame rates. Compare speed only after passing the same visual gates.
