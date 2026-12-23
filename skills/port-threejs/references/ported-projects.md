# Projects ported with this skill

A running log of real, public Three.js projects ported end to end, kept current
as `compat`, `parts`, `storage` and `loaders` land pieces that unblock more of
them. "Just the build change" means: no project source edited besides the
bundler config, and the picture matches.

| Project | Bundler | Changed | Picture diff | Stopped by |
|---|---|---|---|---|
| pachoclo/vite-threejs-ts-template | Vite | build config only + removed `AxesHelper`/`LoadingManager`/`PointLightHelper`/`DragControls` usage | mean 0.11/255, max 5 (standard materials, sun, OrbitControls) once CSS color strings were swapped for hex | `AxesHelper`, `LoadingManager`, `PointLightHelper`, `DragControls` missing; CSS color strings (now flagged by the checker) |
| edwinwebb/three-seed | webpack 5 | build config only (alias + `experiments.topLevelAwait`) | runs with only the build change; colours differ because of three r147's defaults (see below), not a 3cpp bug — object-pixels-only, frozen clock: r147 vs 3cpp mean 24.2/255 max 139; r147 vs real three 0.188 (same source, no 3cpp) mean 23.6/255 max 138 — nearly identical to the 3cpp gap, so it's r147 vs modern three that differs; 3cpp vs real three 0.188 mean 2.2/255 max 9 | none — full pass, pending the version-compat switch below for exact-looking r147 colours |
| xulek/muonline-bmd-viewer | Vite | build config + stubbed `GLTFExporter`/`VertexNormalsHelper`/`TransformControls` call sites, plain `.clone()` instead of `SkeletonUtils.clone()` | not reached | `Matrix4.transpose()` missing (crashes on load, reported to storage); `SkeletonUtils`, `TransformControls` addons missing |
| jackdbd/threejs-es6-webpack-starter — **unsupported, not counted below** | webpack 4 | attempted alias only | not reached | webpack 4 has no `experiments.topLevelAwait` (webpack 5+ only) — 3cpp's bundle can't load under webpack 4 at all (confirmed not practical to remove: see below); also depends on `three.interaction`/`orbit-controls-es6`/`gltf-loader-ts`, third-party packages coupled to old three internals, and uses pre-r125 APIs (`Geometry`, `CubeGeometry`) that don't exist in current three.js either. Replaced in the count below by doinel1a/webpack-three-js (current three, webpack 5), kept here as a record of what an old-three/old-webpack project hits. The checker now detects an installed webpack <5 and says so up front (`BLOCKED: ...`) instead of silently failing deep into a build. |
| doinel1a/webpack-three-js | webpack 5 | build config only, except removing `wireframe: true` from one `ShaderMaterial` (see bug below) | mean 0.039/255, max 209 (antialiased quad edge), 0.09% of pixels >12 | `ShaderMaterial` with `wireframe: true` draws nothing at all (no error) — `MeshBasicMaterial` wireframe already works via the helpers path, so this looks specific to custom `ShaderMaterial`; reported, not yet fixed |
| billpwchan/neon-zenith | Vite | not attempted beyond the checker | not reached | 23 call sites across 5+ files import from `three/tsl` (`Fn`, node-material functions); this is TSL/node-material completeness, not a build-config gap — blocked on the `nodes` agent |
| Codealuxz/three-site | esbuild | its own `examples/demo/main-normal.js` built directly against 3cpp (bypassing the project's own `plugin.js`) | not reached | `Color.offsetHSL()`/`getHSL()` missing (reported to storage); separately, the project's own `plugin.js` parses three.js's own `src/renderers/shaders` source tree at build time for shader trimming — that feature has no equivalent against 3cpp's single bundled `dist/3cpp.js` and is out of scope for a port, not a build-config issue |

Score so far (6 counted, threejs-es6-webpack-starter replaced): 1 of 6 needs
nothing but the build change (three-seed); 2 more (vite-threejs-ts-template,
webpack-three-js) needed one or two small source removals around real,
reported bugs; the other 3 are blocked on specific engine gaps now reported
to the owning agents, re-check once those land.

## webpack 4 and top-level await

Measured whether 3cpp's `export const wasm = await createEngine();` (the
single top-level await in the bundle, in src/wasm.js) could be made lazy so
older bundlers could load it too. It can't, without an invasive rewrite:
nearly everything in the engine — not just rendering, geometry and math
helpers too — assumes synchronous access to that instance from the moment
it's imported. Making it lazy would mean async-ifying object construction
across most of src/, which is a different project, not a build-tooling fix.
So: webpack 4 genuinely cannot load 3cpp. `3cpp check` now detects an
installed webpack below version 5 and prints a `BLOCKED: ...` message (and a
nonzero exit code) before anything else, instead of a porter discovering this
deep into a failed build.
