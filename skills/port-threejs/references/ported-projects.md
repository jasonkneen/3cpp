# Projects ported with this skill

A running log of real, public Three.js projects ported end to end, kept current
as `compat`, `parts`, `storage` and `loaders` land pieces that unblock more of
them. "Just the build change" means: no project source edited besides the
bundler config, and the picture matches.

| Project | Bundler | Changed | Picture diff | Stopped by |
|---|---|---|---|---|
| pachoclo/vite-threejs-ts-template | Vite | build config only + removed `AxesHelper`/`LoadingManager`/`PointLightHelper`/`DragControls` usage | mean 0.11/255, max 5 (standard materials, sun, OrbitControls) once CSS color strings were swapped for hex | `AxesHelper`, `LoadingManager`, `PointLightHelper`, `DragControls` missing; CSS color strings (now flagged by the checker) |
| edwinwebb/three-seed | webpack 5 | build config only (alias + `experiments.topLevelAwait`) | mean 1.49/255, max 146, 2.33% of pixels differing by >12 (static floating-island + flower GLTF scene, no camera motion) | none — full pass |
| xulek/muonline-bmd-viewer | Vite | build config + stubbed `GLTFExporter`/`VertexNormalsHelper`/`TransformControls` call sites, plain `.clone()` instead of `SkeletonUtils.clone()` | not reached | `Matrix4.transpose()` missing (crashes on load, reported to storage); `SkeletonUtils`, `TransformControls` addons missing |
| jackdbd/threejs-es6-webpack-starter | webpack 4 | attempted alias only | not reached | webpack 4 has no `experiments.topLevelAwait` (webpack 5+ only) — 3cpp's bundle can't load under webpack 4 at all; also depends on `three.interaction`/`orbit-controls-es6`/`gltf-loader-ts`, third-party packages coupled to old three internals, and uses pre-r125 APIs (`Geometry`, `CubeGeometry`) that don't exist in current three.js either |
| billpwchan/neon-zenith | Vite | not attempted beyond the checker | not reached | 23 call sites across 5+ files import from `three/tsl` (`Fn`, node-material functions); this is TSL/node-material completeness, not a build-config gap — blocked on the `nodes` agent |
| Codealuxz/three-site | esbuild | its own `examples/demo/main-normal.js` built directly against 3cpp (bypassing the project's own `plugin.js`) | not reached | `Color.offsetHSL()`/`getHSL()` missing (reported to storage); separately, the project's own `plugin.js` parses three.js's own `src/renderers/shaders` source tree at build time for shader trimming — that feature has no equivalent against 3cpp's single bundled `dist/3cpp.js` and is out of scope for a port, not a build-config issue |

Score so far: 1 of 6 needs nothing but the build change (three-seed); 1 more
(vite-threejs-ts-template) needed a handful of missing-helper removals plus
the CSS-color-string workaround; the other 4 are blocked on specific engine
gaps now reported to the owning agents, re-check once those land.
