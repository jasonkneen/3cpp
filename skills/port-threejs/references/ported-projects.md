# Projects ported with this skill

A running log of real, public Three.js projects ported end to end, kept current
as `compat`, `parts`, `storage` and `loaders` land pieces that unblock more of
them. "Just the build change" means: no project source edited besides the
bundler config, and the picture matches.

| Project | Bundler | Changed | Picture diff | Stopped by |
|---|---|---|---|---|
| pachoclo/vite-threejs-ts-template | Vite | build config only (alias) | rechecked with `AxesHelper`/`LoadingManager`/`PointLightHelper`/`DragControls` restored (all four landed in cpp-engine) and the unmodified original `src/scene.ts` otherwise - object-only pixels, frozen clock, against real three at the project's own declared version (0.182.0): mean 0.012/255, max 10, 0.00% of object pixels >12, zero console errors on either build - pixel-identical in practice | none - full pass, nothing but the build config needed. `3cpp check` reports zero MISSING findings. Earlier rows here were wrong twice over: the four helpers/controls, the CSS color strings, and `MeshStandardMaterial.wireframe` were each reported missing at some point and have all since landed |
| edwinwebb/three-seed | webpack 5 | build config only (alias) | runs with only the build change; colours differ because of three r147's defaults (see below), not a 3cpp bug — object-pixels-only, frozen clock: r147 vs 3cpp mean 24.2/255 max 139; r147 vs real three 0.188 (same source, no 3cpp) mean 23.6/255 max 138 — nearly identical to the 3cpp gap, so it's r147 vs modern three that differs; 3cpp vs real three 0.188 mean 2.2/255 max 9 | runs, colours differ until the version-compat switch below exists - not counted as a full pass (the lead's correction: a project that only "runs" with a visible colour difference isn't the same as one whose picture matches) |
| xulek/muonline-bmd-viewer | Vite | build config (alias wired this round — wasn't actually switched before despite the old row's claim) | not reached | rebuilt from scratch (fresh tarball, clean `node_modules`) after `Matrix4.transpose()`, `TransformControls` and `SkeletonUtils.clone()` all landed - the build gets further now, down to exactly 2 errors: `VertexNormalsHelper` not exported by its own addon shim (**parts**, per the lead) and `GLTFExporter` not exported by its own addon shim (**loaders**, per the lead) - both assigned, re-check once either lands |
| jackdbd/threejs-es6-webpack-starter — **unsupported, not counted below** | webpack 4 | attempted alias only | not reached | webpack 4 itself is no longer the blocker - see "webpack 4" below, `threeResolve()` now aliases to a downleveled bundle automatically. Still can't be ported: depends on `three.interaction`/`orbit-controls-es6`/`gltf-loader-ts`, third-party packages coupled to old three internals, and uses pre-r125 APIs (`Geometry`, `CubeGeometry`) that don't exist in current three.js either; separately, its own toolchain (`sharp`, `@babel/preset-env`) doesn't build on a current Node at all, 3cpp or not. Replaced in the count below by doinel1a/webpack-three-js (current three, webpack 5), kept here as a record of what an old-three/old-webpack project hits. |
| doinel1a/webpack-three-js | webpack 5 | build config only (no source change — see below) | rechecked with `wireframe: true` restored and the frozen-clock/object-only method, against real three at the project's own declared version (0.172.0): mean 0.000/255, max 0, 0.00% of object pixels >12 — pixel-identical | none — full pass. The earlier "`wireframe` draws nothing" finding was wrong: main traced it to the project's own `window.load` listener racing 3cpp's old top-level-await engine start, not to `wireframe` itself; removing `wireframe` only changed the timing by chance. Fixed by main's synchronous engine start (cpp-engine 4a68c16); `wireframe: true` is restored and now renders correctly |
| billpwchan/neon-zenith | Vite | not attempted beyond the checker | not reached | down from 61 to 9 missing `three/tsl` names after `nodes`' work this session: `Fn`, `If`, `Loop`, `Discard`, `varying`, `fog`, `lights` — **nodes**; `pass`, `renderOutput` and the `three/addons/tsl/display/BloomNode`/`FXAANode` shims — **nodes, waiting for passes** (the C++ effects behind them, after OutputPass and Bloom draw in C++) — TSL/node-material completeness, not a build-config gap |
| mrdoob/three.js's `examples/webgl_postprocessing_unreal_bloom.html` (dev branch, r188) | plain script tag (import map), no bundler | import map pointed at 3cpp instead of `../build/three.module.js`/`./jsm/`, `three/addons/libs/*` (stats.js/lil-gui - vendored third-party code with no three.js API at all, see below) left pointed at the real files, `clip.optimize()` dropped (reported, see "stopped by"), an explicit `controls.update()` added right after `new OrbitControls(...)` (reported, see "stopped by") | frozen clock, object-only pixels against a same-revision real-three@0.188.0 baseline built from the same HTML: mean 49.6/255, max 171, 90.5% of object pixels >12 - both screenshots show the same model pose and camera angle (the `lookAt` fix worked), but the bloom glow itself is visibly much weaker/sharper-edged in 3cpp than real three's soft diffuse halo, not just a minor rendering difference | two real engine gaps found this round, picked specifically because this official example exercises a glTF model, animation and post-processing bloom together (per the lead's ask for more variety in what's tested): (1) `OrbitControls`'s constructor doesn't call its own `update()` once internally the way real three's does - confirmed directly: constructing `OrbitControls` on a camera at a non-default position and reading its quaternion immediately after, real three's is already rotated toward the target, 3cpp's is still identity; calling `controls.update()` explicitly right after construction produces the exact same quaternion as real three's constructor does on its own (checked bit-for-bit), so `update()` itself is correct - only the implicit constructor call is missing. Double-checked this isn't a false positive in the two projects already marked as passing: `vite-threejs-ts-template`'s `scene.ts` already calls `cameraControls.update()` explicitly right after construction (and every frame), so it was never exposed to this gap; `webpack-three-js` places its camera on the Z axis, where the default look-down felicitously already points at the origin regardless. Any scene that (like this one) relies on the common `new OrbitControls(camera, dom)` pattern with no explicit initial `update()` or `lookAt()` call renders looking the wrong way entirely - this one rendered solid black until worked around. (2) `UnrealBloomPass`'s glow intensity/spread looks much weaker than real three's at identical GUI parameter values (threshold 0, strength 1, radius 0.5) - not numerically isolated the way the fog bug was, but clearly visible side by side. Also found and not 3cpp's to fix: `AnimationClip.prototype.optimize()` is missing (a real, non-trivial keyframe-deduplication method, not a no-op - confirmed by reading three's own source) - worked around by skipping the call, which doesn't affect playback correctness. `three/addons/libs/stats.module`/`libs/lil-gui.module.min` are not a 3cpp gap at all (added to `knownMissingAddons` with a clearer message this round) - they're three's own re-export of independent third-party packages with no three.js API surface |
| Codealuxz/three-site | esbuild | its own `examples/demo/main-normal.js` built directly against 3cpp (bypassing the project's own `plugin.js`), no source edits | redone with a seeded `Math.random` (same generator, same seed, injected before either page's scripts run) replacing the earlier unseeded comparison - the city layout now matches exactly (checked both screenshots side by side: identical building heights and positions), but a real colour difference remains once layout is no longer confounding it: mean 11.6/255, max 79, 49.9% of object pixels >12, concentrated in the fogged distance, not at the camera. Isolated with a minimal repro (plain `Fog(0x202020, 10, 50)` on a white `MeshBasicMaterial({fog:true})` plane, several distances): both sides agree exactly at the fog's own near/far bounds (z=10: 255 both; z=50: 32 both), but disagree in between (z=20: real 220, 3cpp 237; z=30: real 144, 3cpp 189; z=40: real 67, 3cpp 114). Real three's numbers match `smoothstep(near, far, depth)` exactly (confirmed by computing it by hand); 3cpp's numbers don't match linear interpolation either - consistent with 3cpp computing fogFactor from a non-linear depth value (e.g. post-projection/NDC depth) instead of linear eye-space distance. This is a real, reproducible classic-`Fog` falloff-curve bug, not a layout/randomness artifact - reported to the lead for routing to whoever owns `src/webgl.js`'s fog chunk | none for the checker; the project's own `plugin.js` parsing three.js's own `src/renderers/shaders` source tree at build time for shader trimming has no equivalent against 3cpp's single bundled `dist/3cpp.js` and stays out of scope for a port, not a build-config issue — worked around by building `main-normal.js` directly, as before. Not counted as a full pass: the fog falloff bug above is real |

Score so far (6 counted, threejs-es6-webpack-starter replaced): 2 of 6 need
nothing but the build change and the picture matches exactly
(vite-threejs-ts-template, webpack-three-js - the earlier
"webpack-three-js needed a source removal" was a wrong diagnosis, see its
row); three-seed also needs only the build change but doesn't count as a
pass, since its colours visibly differ until the version-compat switch
below exists (the lead's correction: "runs" isn't "matches"); three-site
builds and its checker is clean, but a real fog-falloff-curve bug (see its
row) keeps its picture from matching, so it doesn't count as a pass either;
the other 2 (muonline-bmd-viewer, neon-zenith) are still blocked on
specific engine gaps now reported to the owning agents. A 7th project added
this round (mrdoob/three.js's own official bloom example, picked for the
variety the lead asked for: a glTF model, animation and post-processing
together, on a plain script tag) found two more real engine gaps
(`OrbitControls` not orienting the camera on construction, `UnrealBloomPass`
glowing much less than real three's) and doesn't count as a pass either -
still looking for 4 more that do, to reach six. Honest count today: 2 of 7
pass exactly with only the build change.

## three version defaults (why an old project's colours look different)

Found by diffing three.js's own source across published versions — not from
memory or the migration guide's prose, which wasn't fetchable from this
machine. Originally recorded as one break at r155; the lead corrected this:
installing every published patch from 0.150.0 through 0.155.0 and reading
the actual code shows **two separate steps**, not one:

| | r151 and earlier | r152 – r154 | r155 and later |
|---|---|---|---|
| `ColorManagement.enabled` | `false` (named `.legacyMode` pre-r150) | `true` | `true` |
| `WebGLRenderer.outputEncoding` / `.outputColorSpace` | `outputEncoding`, default `LinearEncoding` | renamed `outputColorSpace`, default `SRGBColorSpace` | same |
| `Texture.encoding` / `.colorSpace` | `encoding` | renamed `colorSpace` | same |
| `useLegacyLights` (named `physicallyCorrectLights` pre-r150) | `true` (legacy) | still `true` (legacy) — confirmed in 0.152.0's `WebGLRenderer.js`: `this.useLegacyLights = true;` | `false`/removed — physically-correct becomes the only mode |

So a project on r152 – r154 needs only the colour-management/output-colour-space
change; a project on r151 or earlier needs both; a project on r155+ needs
neither. Checked 0.113.0 through 0.151.3 for any smaller steps in between:
none found — `physicallyCorrectLights`/`outputEncoding` are flat `false`/
`LinearEncoding` the whole way (0.113.0 through 0.147.0 predate
`ColorManagement.js` entirely; it appears between 0.137.0 and 0.140.0 already
defaulting to `legacyMode: true`, a pure introduction, not a default change).

The light intensity scale and distance-falloff formulas (both read via
`useLegacyLights`, so they move with the r155 step):

| | legacy (`useLegacyLights: true`) | physically-correct (`useLegacyLights: false`) |
|---|---|---|
| light intensity scale (`WebGLLights.js`) | ambient/hemisphere colour multiplied by `Math.PI` | no `Math.PI` multiplier (`scaleFactor = useLegacyLights ? Math.PI : 1`) |
| point/spot distance falloff (`lights_pars_begin.glsl.js`, `getDistanceAttenuation`) | windowed: `cutoffDistance > 0 && decayExponent > 0 ? pow(saturate(-d/cutoff + 1), decay) : 1.0` (no falloff at all if either is 0) | inverse-power law: `1 / max(pow(d, decay), 0.01)`, times an optional smooth window `pow2(saturate(1 - pow4(d/cutoff)))` if `cutoff > 0` |

`useLegacyLights` itself (the toggle, not just its default) was removed
entirely by r165 — by then "physically correct" is the only mode. 3cpp
matches current three.js's defaults (compat's measurement: 3cpp vs real three
0.188 object-only mean 2.2/255, max 9), so a project pinned before r155 shows
a real colour/lighting difference against its own usual look after porting —
confirmed directly: real three r147 vs real three 0.188, same unmodified
three-seed source, object-only mean 23.6/255 max 138; r147 vs 3cpp mean
24.2/255 max 139 (nearly identical to the three-vs-three gap above).

`3cpp check` warns up front (not a hard block) when a project's declared
three.js predates either step, and says which one(s) apply.

**Not implemented in 3cpp itself** (the lead is assigning this to compat,
frame and shaders): a legacy-compat mode so an r<155 project looks the same
after porting with no source changes. Proposed shape, so the bundler plugins
can activate it without an engine change of their own each time a detail
changes:
- Engine exposes one entry point, e.g. `setCompat({ legacyLights: true, legacyColorManagement: true })` — **two independent flags, not one**, since they now flip at different releases (r155 and r152 respectively).
- `legacyLights: true` picks the pre-r155 light-intensity scale (`* Math.PI` for ambient/hemisphere) and the pre-r155 distance-falloff formula above, instead of the current physically-correct ones.
- `legacyColorManagement: true` picks `ColorManagement.enabled = false` behaviour and an output colour space default of `LinearEncoding`-equivalent instead of `SRGBColorSpace`-equivalent.
- Each bundler plugin (`port-vite.mjs`/`port-esbuild.mjs`/`port-webpack.mjs`) reads the project's installed `node_modules/three/package.json` version at build time, same detection the checker now does, and sets each flag independently based on which step the project's version predates, with one line of console output saying so (e.g. `3cpp: detected three r152, enabling legacy light defaults only (colour management already matches). Pass { legacyCompat: false } to threePlugin() to disable.`). `threePlugin({ legacyCompat: false })` opts out, for a project that already migrated its own look away from legacy defaults while staying on an old three.js version for unrelated reasons.

## webpack 4

webpack 4 works. Earlier rounds both got this wrong in different ways: first
blocked on 3cpp's single top-level await, which the lead removed by making
the engine start synchronously; then, once re-measured instead of assumed,
reported as still blocked for a different reason (`import.meta.url` and
optional chaining in Emscripten's own glue code, which webpack 4's bundled
parser - `acorn@7.1.1`, predating optional-chaining support added in
7.4.0 - can't parse, and which webpack 4 has no `import.meta`/ESM-output
handling for at all). Both of those symptoms are real, but the lead's own
build+render proof (`scratchpad/porting/webpack4-proof`) showed the fix
doesn't need an engine change: one more esbuild pass over the already-built
`dist/3cpp.js`/`dist/3cpp-tsl.js` is enough -
`--target=es2019 --define:import.meta.url=__3cpp_url
"--banner:js=const __3cpp_url = document.currentScript ? document.currentScript.src : document.baseURI;"`
- downlevels the optional chaining and replaces `import.meta.url` with the
bundle's own URL while its classic `<script>` tag is executing (the same
thing `import.meta.url` would have given it, just computed a way acorn
7.1.1 can parse). That pass now runs automatically as part of `npm run
build:port` (`tools/port-webpack4.mjs`), producing
`dist/3cpp-webpack4.js`/`dist/3cpp-tsl-webpack4.js`, which ship in `files`.
`tools/port-webpack.mjs`'s `threeResolve()` detects the project's own
installed webpack version (reading its `node_modules/webpack/package.json`,
never guessed from a range) and aliases to these instead, automatically,
below webpack 5. `three/addons/*` needs no equivalent treatment - checked,
no `import.meta` or `?.` anywhere in `dist/addons`.

Re-verified independently rather than just trusting the lead's proof:
parsed the actual downleveled `dist/3cpp-webpack4.js`/
`dist/3cpp-tsl-webpack4.js` with a real `acorn@7.1.1` at `ecmaVersion:
2019, sourceType: "module"` - both parse clean now. Then built a real
scene with webpack 4.47.0 itself (`webpack --config webpack.config.cjs`,
`NODE_OPTIONS=--openssl-legacy-provider` for Node 17+'s OpenSSL3 vs.
webpack 4's MD4-based hashing, unrelated to 3cpp) importing the downleveled
bundle, served the output with a plain `<script src>` tag (not a module -
`document.currentScript` is only non-null during a classic script's own
synchronous execution, which is when `__3cpp_url` is captured, and
webpack 4's own output isn't valid ESM anyway), and read a pixel back from
a lit, textured box in real Chrome: `183,96,0,255`, matching the scene's
expected lit orange colour. webgpu.wasm/naga.wasm/draco_decoder_gltf.wasm
resolve the same way other bundlers' outputs do - relative to the running
bundle's own URL - so they ship beside the webpack 4 output exactly as
documented in `references/run.md`; not independently proven with a live
wasm fetch this round (the box-render proof doesn't exercise WebGPU or
Draco), but the resolution mechanism itself (`document.currentScript.src`
during a classic script's execution) is standard, bundler-independent DOM
behavior, not something 3cpp has to get right per-bundler.

Separately, actually attempting a real webpack-4 build of
jackdbd/threejs-es6-webpack-starter on current Node hit three more failures
before even reaching that point, all pre-existing and unrelated to 3cpp:
`sharp`'s prebuilt native binary doesn't match this machine's architecture
(used by `favicons-webpack-plugin`), Node 17+'s OpenSSL3 breaks webpack 4's
MD4-based hashing (`error:0308010C:digital envelope routines::unsupported`,
needs `NODE_OPTIONS=--openssl-legacy-provider`), and its installed
`@babel/preset-env`/`@babel/compat-data` versions don't match each other
(`Cannot find module '.../corejs3-shipped-proposals'`). These are the
project's own toolchain rotting on a modern Node, not a 3cpp issue — but
they mean this specific project can't be fully built at all right now,
3cpp or not.
