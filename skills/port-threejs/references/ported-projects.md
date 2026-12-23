# Projects ported with this skill

A running log of real, public Three.js projects ported end to end, kept current
as `compat`, `parts`, `storage` and `loaders` land pieces that unblock more of
them. "Just the build change" means: no project source edited besides the
bundler config, and the picture matches.

| Project | Bundler | Changed | Picture diff | Stopped by |
|---|---|---|---|---|
| pachoclo/vite-threejs-ts-template | Vite | build config only + removed `AxesHelper`/`LoadingManager`/`PointLightHelper`/`DragControls` usage + swapped CSS color strings for hex | rechecked with frozen clock, object-only pixels, against real three at the project's own declared version (0.182.0): mean 1.91/255, 6.35% of object pixels >12 — looked at the pictures: this is mostly GridHelper rendering dashed/broken lines instead of solid ones in 3cpp (reported to parts), plus a visibly harder/less soft shadow edge; the cube's own color and lighting match closely | `AxesHelper`, `LoadingManager`, `PointLightHelper`, `DragControls` missing; CSS color strings (now flagged by the checker); `MeshStandardMaterial.wireframe` still missing (lil-gui binding error, non-fatal to the picture); GridHelper dashed-lines rendering bug |
| edwinwebb/three-seed | webpack 5 | build config only (alias + `experiments.topLevelAwait`) | runs with only the build change; colours differ because of three r147's defaults (see below), not a 3cpp bug — object-pixels-only, frozen clock: r147 vs 3cpp mean 24.2/255 max 139; r147 vs real three 0.188 (same source, no 3cpp) mean 23.6/255 max 138 — nearly identical to the 3cpp gap, so it's r147 vs modern three that differs; 3cpp vs real three 0.188 mean 2.2/255 max 9 | none — full pass, pending the version-compat switch below for exact-looking r147 colours |
| xulek/muonline-bmd-viewer | Vite | build config + stubbed `GLTFExporter`/`VertexNormalsHelper`/`TransformControls` call sites, plain `.clone()` instead of `SkeletonUtils.clone()` | not reached | `Matrix4.transpose()` missing (crashes on load, reported to storage); `SkeletonUtils`, `TransformControls` addons missing |
| jackdbd/threejs-es6-webpack-starter — **unsupported, not counted below** | webpack 4 | attempted alias only | not reached | webpack 4 has no `experiments.topLevelAwait` (webpack 5+ only) — 3cpp's bundle can't load under webpack 4 at all (confirmed not practical to remove: see below); also depends on `three.interaction`/`orbit-controls-es6`/`gltf-loader-ts`, third-party packages coupled to old three internals, and uses pre-r125 APIs (`Geometry`, `CubeGeometry`) that don't exist in current three.js either. Replaced in the count below by doinel1a/webpack-three-js (current three, webpack 5), kept here as a record of what an old-three/old-webpack project hits. The checker now detects an installed webpack <5 and says so up front (`BLOCKED: ...`) instead of silently failing deep into a build. |
| doinel1a/webpack-three-js | webpack 5 | build config only, except removing `wireframe: true` from one `ShaderMaterial` (see bug below) | mean 0.039/255, max 209 (antialiased quad edge), 0.09% of pixels >12 | `ShaderMaterial` with `wireframe: true` draws nothing at all (no error) — `MeshBasicMaterial` wireframe already works via the helpers path, so this looks specific to custom `ShaderMaterial`; reported, not yet fixed |
| billpwchan/neon-zenith | Vite | not attempted beyond the checker | not reached | down from 61 to 9 missing `three/tsl` names after `nodes`' work this session (rechecked against their branch's own src/tsl.js, not a stale dist): `Fn`, `fog`, `varying`, `lights`, `If`, `Discard`, `Loop`, `pass`, `renderOutput`; also missing the `three/addons/tsl/display/BloomNode`/`FXAANode` shims — TSL/node-material completeness, not a build-config gap — blocked on `nodes`, with `pass`/`renderOutput`/`lights`/`fog`/the two display-node addons possibly owned elsewhere (asked main) |
| Codealuxz/three-site | esbuild | its own `examples/demo/main-normal.js` built directly against 3cpp (bypassing the project's own `plugin.js`) | not reached | `Color.offsetHSL()`/`getHSL()` missing (reported to storage); separately, the project's own `plugin.js` parses three.js's own `src/renderers/shaders` source tree at build time for shader trimming — that feature has no equivalent against 3cpp's single bundled `dist/3cpp.js` and is out of scope for a port, not a build-config issue |

Score so far (6 counted, threejs-es6-webpack-starter replaced): 1 of 6 needs
nothing but the build change (three-seed); 2 more (vite-threejs-ts-template,
webpack-three-js) needed one or two small source removals around real,
reported bugs; the other 3 are blocked on specific engine gaps now reported
to the owning agents, re-check once those land.

## three version defaults (why an old project's colours look different)

Found by diffing three.js's own source across published versions (installed
real `three@<version>` for 0.113.0, 0.126.0, 0.132.0, 0.137.0, 0.150.0,
0.155.0, 0.160.0, 0.165.0, 0.172.0, 0.188.0 and read the actual code — not
from memory or the migration guide's prose, which wasn't fetchable from this
machine). Three defaults changed together, all at r155:

| | before r155 | from r155 |
|---|---|---|
| `ColorManagement.enabled` | `false` (named `.legacyMode` pre-r150) | `true` |
| `WebGLRenderer.outputEncoding` / `.outputColorSpace` | `outputEncoding`, default `LinearEncoding` | renamed `outputColorSpace`, default `SRGBColorSpace` |
| `Texture.encoding` / `.colorSpace` | `encoding` | renamed `colorSpace` |
| light intensity scale (`WebGLLights.js`) | `useLegacyLights` (named `physicallyCorrectLights` pre-r150, default `false`/legacy there too) defaults to legacy: ambient/hemisphere colour is multiplied by `Math.PI` | defaults to physically-correct: no `Math.PI` multiplier (`scaleFactor = useLegacyLights ? Math.PI : 1`) |
| point/spot light distance falloff (`lights_pars_begin.glsl.js`, `getDistanceAttenuation`) | legacy windowed falloff: `cutoffDistance > 0 && decayExponent > 0 ? pow(saturate(-d/cutoff + 1), decay) : 1.0` (no falloff at all if either is 0) | physically-correct inverse-power law: `1 / max(pow(d, decay), 0.01)`, times an optional smooth window `pow2(saturate(1 - pow4(d/cutoff)))` if `cutoff > 0` |

`useLegacyLights` itself (the toggle, not just its default) was removed
entirely by r165 — by then "physically correct" is the only mode. 3cpp
matches current three.js's defaults (compat's measurement: 3cpp vs real three
0.188 object-only mean 2.2/255, max 9), so a project pinned before r155 shows
a real colour/lighting difference against its own usual look after porting —
confirmed directly: real three r147 vs real three 0.188, same unmodified
three-seed source, object-only mean 23.6/255 max 138; r147 vs 3cpp mean
24.2/255 max 139 (nearly identical to the three-vs-three gap above).

`3cpp check` now warns up front (not a hard block) when a project's declared
three.js is older than r155.

**Not implemented in 3cpp itself** (the lead is assigning this to compat,
frame and shaders): a legacy-compat mode so an r<155 project looks the same
after porting with no source changes. Proposed shape, so the bundler plugins
can activate it without an engine change of their own each time a detail
changes:
- Engine exposes one entry point, e.g. `setCompat({ legacyLights: true, legacyColorManagement: true })` (or a single `legacyMode(true)` if compat/frame prefer one flag covering both — they're always toggled together historically, at the same r155 release).
- `legacyLights: true` picks the pre-r155 light-intensity scale (`* Math.PI` for ambient/hemisphere) and the pre-r155 distance-falloff formula above, instead of the current physically-correct ones.
- `legacyColorManagement: true` picks `ColorManagement.enabled = false` behaviour and an output colour space default of `LinearEncoding`-equivalent instead of `SRGBColorSpace`-equivalent.
- Each bundler plugin (`port-vite.mjs`/`port-esbuild.mjs`/`port-webpack.mjs`) reads the project's installed `node_modules/three/package.json` version at build time, same detection the checker now does, and if it's below r155, injects a call to this entry point before the app's own code runs, with one line of console output saying it did so and why (e.g. `3cpp: detected three r147, enabling legacy light/colour defaults to match it. Pass { legacyCompat: false } to threePlugin() to disable.`). `threePlugin({ legacyCompat: false })` opts out, for a project that already migrated its own look away from legacy defaults while staying on an old three.js version for unrelated reasons.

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
