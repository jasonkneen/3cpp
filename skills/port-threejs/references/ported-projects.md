# Projects ported with this skill

A running log of real, public Three.js projects ported end to end, kept current
as engine gaps close. "Just the build change" means: no project source edited
besides the bundler config, and the picture matches.

| Project | Bundler | Changed | Picture diff | Stopped by |
|---|---|---|---|---|
| pachoclo/vite-threejs-ts-template | Vite | build config only (alias) | object-only pixels, frozen clock, against real three at the project's own declared version (0.182.0): mean 0.012/255, max 10, 0.00% of object pixels >12, zero console errors on either build - pixel-identical in practice | none - full pass, nothing but the build config needed. `3cpp check` reports zero MISSING findings |
| edwinwebb/three-seed | webpack 5 | build config only (alias) | runs with only the build change; colours differ because of three r147's defaults (see "three version defaults" below), not a 3cpp bug - object-pixels-only, frozen clock: r147 vs 3cpp mean 24.2/255 max 139; r147 vs real three 0.188 (same source, no 3cpp) mean 23.6/255 max 138 - nearly identical to the 3cpp gap, so it's r147 vs modern three that differs; 3cpp vs real three 0.188 mean 2.2/255 max 9 | runs, colours differ until a legacy-compat switch exists (see "three version defaults") - not counted as a full pass: a project whose colours visibly differ isn't the same as one whose picture matches |
| xulek/muonline-bmd-viewer | Vite | build config (alias) | not reached | 2 `MISSING_EXPORT` errors: `VertexNormalsHelper` and `GLTFExporter` not exported by their own addon shims yet |
| doinel1a/webpack-three-js | webpack 5 | build config only | object-only pixels, frozen clock, against real three at the project's own declared version (0.172.0): mean 0.000/255, max 0, 0.00% of object pixels >12 - pixel-identical | none - full pass |
| billpwchan/neon-zenith | Vite | not attempted beyond the checker | not reached | 9 missing `three/tsl` names: `Fn`, `If`, `Loop`, `Discard`, `varying`, `fog`, `lights`, `pass`, `renderOutput`, plus the `three/addons/tsl/display/BloomNode`/`FXAANode` shims - TSL/node-material completeness, not a build-config gap |
| mrdoob/three.js's `examples/webgl_postprocessing_unreal_bloom.html` (dev branch, r188) | plain script tag (import map), no bundler | import map pointed at 3cpp instead of `../build/three.module.js`/`./jsm/`; `three/addons/libs/*` (stats.js/lil-gui - see "vendor libraries" below) kept pointed at the real files; `clip.optimize()` dropped (see "stopped by"); an explicit `controls.update()` added right after `new OrbitControls(...)` (see "stopped by") | frozen clock, object-only pixels against a same-revision real-three@0.188.0 baseline built from the same HTML: mean 49.6/255, max 171, 90.5% of object pixels >12 - both screenshots show the same model pose and camera angle once the `OrbitControls` workaround is applied, but the bloom glow itself is visibly much weaker/sharper-edged in 3cpp than real three's soft diffuse halo | `OrbitControls`'s constructor doesn't call its own `update()` once internally the way real three's does - confirmed directly: constructing `OrbitControls` on a camera at a non-default position and reading its quaternion immediately after, real three's is already rotated toward the target, 3cpp's is still identity; calling `controls.update()` explicitly right after construction produces the exact same quaternion as real three's constructor does on its own (checked bit-for-bit), so `update()` itself is correct - only the implicit constructor call is missing. Any scene that relies on the common `new OrbitControls(camera, dom)` pattern with no explicit initial `update()`/`lookAt()` call renders looking the wrong way until that's added. Separately, `UnrealBloomPass`'s glow intensity/spread looks much weaker than real three's at identical GUI parameter values (threshold 0, strength 1, radius 0.5) - not numerically isolated the way the fog bug below was, but clearly visible side by side. Also, `AnimationClip.prototype.optimize()` is missing (a real keyframe-deduplication method, not a no-op) - worked around by skipping the call, which doesn't affect playback correctness |
| Codealuxz/three-site | esbuild | its own `examples/demo/main-normal.js` built directly against 3cpp (bypassing the project's own `plugin.js`), no source edits | seeded `Math.random` (same generator, same seed, injected before either page's scripts run) so the procedural city layout matches exactly (checked both screenshots side by side: identical building heights and positions); a real colour difference remains once layout is no longer confounding it: mean 11.6/255, max 79, 49.9% of object pixels >12, concentrated in the fogged distance, not at the camera | a classic-`Fog` falloff-curve bug (see "fog" below). Isolated with a minimal repro (plain `Fog(0x202020, 10, 50)` on a white `MeshBasicMaterial({fog:true})` plane, several distances): both sides agree exactly at the fog's own near/far bounds (z=10: 255 both; z=50: 32 both), but disagree in between (z=20: real 220, 3cpp 237; z=30: real 144, 3cpp 189; z=40: real 67, 3cpp 114). Separately, the project's own `plugin.js` (which parses three.js's own `src/renderers/shaders` source tree at build time for shader trimming) has no equivalent against 3cpp's single bundled `dist/3cpp.js`; worked around by building `main-normal.js` directly instead |
| smallest React Three Fiber scene (Fiber 9.8, React 19.3, TypeScript; not a public project) | Vite 8 and 6 | nothing but `package.json` (3cpp installed as `three`) | runs with no console errors and `tsc` is clean; shapes and positions match, colours don't: object-only mean 24 to 27 of 255 against three 0.188 | ACES tone mapping, which Fiber turns on by default, is ignored, and ambient light has no specular part |
| pmndrs/react-three-next (bb29a61) | Next.js 14, webpack | build config only | not reached | dependencies (drei, three-stdlib) import names that 3cpp doesn't export: `Uniform`, `UniformsLib`, `CompressedTexture`, `RawShaderMaterial`, `MeshDepthMaterial`, `MeshNormalMaterial`, `MeshDistanceMaterial` and others |
| lakshaybhushan/vecto3d (d8078ff) | Next.js 16, Turbopack | build config only | not reached | the same names, and the `SVGLoader`, `GLTFExporter` and `STLExporter` addons |
| egmalt/house-planner (5c91280) | Vite 8 | build config only | not reached | the same names, and `postprocessing/Pass`, which n8ao imports |
| instructa/viber3d, starter template (ad11dfd) | Vite 6 | build config only | not reached | the same names |

Score so far: 2 of 11 public projects pass exactly with only the build change
(vite-threejs-ts-template, webpack-three-js). three-seed also needs only the
build change but doesn't count as a pass, since its colours visibly differ
until the legacy-compat switch described below exists. three-site builds and
its checker is clean, but the fog falloff bug below keeps its picture from
matching. The bloom example doesn't pass either, for the `OrbitControls`/
`UnrealBloomPass` reasons in its row. The remaining six (muonline-bmd-viewer,
neon-zenith and the four React Three Fiber projects) are blocked on specific
missing exports. `3cpp check` found nothing missing in viber3d and
house-planner, because it doesn't look inside dependencies.

## fog

Classic (non-node) `Fog`'s falloff curve doesn't match real three.js's. Real
three computes the fog factor from `smoothstep(near, far, depth)` and mixes it
into the already-tone-mapped/colour-converted screen colour; 3cpp mixes fog in
before that conversion, in linear light, which is what produces the pixel
differences above (three-site's row). `smoothstep` and the underlying depth
value are both correct in 3cpp - only the point in the pipeline where fog is
mixed in is wrong.

## vendor libraries

`three/addons/libs/stats.module.js`, `libs/lil-gui.module.min.js`,
`libs/tween.module.js`, and `libs/meshopt_decoder.module.js` are three.js's own
re-export of independent third-party libraries (Stats.js, lil-gui,
`@tweenjs/tween.js`, meshoptimizer's own decoder) with no three.js API surface
of their own. They ship as real files under `dist/addons/libs/`, built from
the actual npm packages, with their licences alongside - not a 3cpp
reimplementation, since there's no three.js API here to reimplement.
`meshopt_decoder.module.js` is copied verbatim from meshoptimizer's own
`meshopt_decoder.mjs` (it's where three's own copy of this file comes from);
whether 3cpp's `GLTFLoader.setMeshoptDecoder()` actually uses the decoder it's
handed, and whether there's a native (non-WebAssembly) equivalent for desktop
builds, is tracked separately - see the loaders section of the support table.

## three version defaults (why an old project's colours look different)

Three.js changed its defaults across two separate releases, not one:

| | r151 and earlier | r152 – r154 | r155 and later |
|---|---|---|---|
| `ColorManagement.enabled` | `false` (named `.legacyMode` pre-r150) | `true` | `true` |
| `WebGLRenderer.outputEncoding` / `.outputColorSpace` | `outputEncoding`, default `LinearEncoding` | renamed `outputColorSpace`, default `SRGBColorSpace` | same |
| `Texture.encoding` / `.colorSpace` | `encoding` | renamed `colorSpace` | same |
| `useLegacyLights` (named `physicallyCorrectLights` pre-r150) | `true` (legacy) | still `true` (legacy) | `false`/removed - physically-correct becomes the only mode |

So a project on r152 – r154 needs only the colour-management/output-colour-space
change; a project on r151 or earlier needs both; a project on r155+ needs
neither.

The light intensity scale and distance-falloff formulas (both read via
`useLegacyLights`, so they move with the r155 step):

| | legacy (`useLegacyLights: true`) | physically-correct (`useLegacyLights: false`) |
|---|---|---|
| light intensity scale | ambient/hemisphere colour multiplied by `Math.PI` | no `Math.PI` multiplier |
| point/spot distance falloff | windowed: `cutoffDistance > 0 && decayExponent > 0 ? pow(saturate(-d/cutoff + 1), decay) : 1.0` (no falloff at all if either is 0) | inverse-power law: `1 / max(pow(d, decay), 0.01)`, times an optional smooth window if `cutoff > 0` |

`useLegacyLights` itself (the toggle, not just its default) was removed
entirely by r165 - by then "physically correct" is the only mode. 3cpp
matches current three.js's defaults, so a project pinned before r155 shows a
real colour/lighting difference against its own usual look after porting.

`3cpp check` warns up front (not a hard block) when a project's declared
three.js predates either step, and says which one(s) apply.

**Not implemented in 3cpp itself yet**: a legacy-compat mode so an r<155
project looks the same after porting with no source changes. Proposed shape,
so the bundler plugins can activate it without an engine change of their own
each time a detail changes:
- Engine exposes one entry point, e.g. `setCompat({ legacyLights: true, legacyColorManagement: true })` - two independent flags, not one, since they flip at different releases (r155 and r152 respectively).
- `legacyLights: true` picks the pre-r155 light-intensity scale and distance-falloff formula above, instead of the current physically-correct ones.
- `legacyColorManagement: true` picks `ColorManagement.enabled = false` behaviour and an output colour space default of `LinearEncoding`-equivalent instead of `SRGBColorSpace`-equivalent.
- Each bundler plugin (`port-vite.mjs`/`port-esbuild.mjs`/`port-webpack.mjs`) reads the project's installed `node_modules/three/package.json` version at build time, same detection the checker uses, and sets each flag independently based on which step the project's version predates, with one line of console output saying so. `threePlugin({ legacyCompat: false })` opts out, for a project that already migrated its own look away from legacy defaults while staying on an old three.js version for unrelated reasons.

## webpack 4

webpack 4 works: Emscripten's generated glue code inside 3cpp's normal bundle
uses `import.meta.url` and optional chaining, which webpack 4's bundled
`acorn@7.1.1` parser (predating optional-chaining support, added in 7.4.0)
can't parse and has no `import.meta`/ESM-output handling for at all - but the
fix doesn't need an engine change. One more esbuild pass over the already-built
`dist/3cpp.js`/`dist/3cpp-tsl.js` is enough -
`--target=es2019 --define:import.meta.url=__3cpp_url
"--banner:js=const __3cpp_url = document.currentScript ? document.currentScript.src : document.baseURI;"`
- downlevels the optional chaining and replaces `import.meta.url` with the
bundle's own URL while its classic `<script>` tag is executing (the same
thing `import.meta.url` would have given it, just computed a way acorn 7.1.1
can parse). That pass runs automatically as part of `npm run build:port`
(`tools/port-webpack4.mjs`), producing
`dist/3cpp-webpack4.js`/`dist/3cpp-tsl-webpack4.js`, which ship in `files`.
See "webpack" in `switch.md` for the alias recipe - `tools/port-webpack.mjs`'s
`threeResolve()` is ESM and can't be called from a webpack 4 config at all, so
webpack 4 needs a plain CommonJS alias written directly instead.
`three/addons/*` needs no equivalent treatment - no `import.meta` or `?.`
anywhere in `dist/addons`.

Verified by parsing the actual downleveled `dist/3cpp-webpack4.js`/
`dist/3cpp-tsl-webpack4.js` with a real `acorn@7.1.1` at `ecmaVersion: 2019,
sourceType: "module"` (both parse clean), and by building a real scene with
webpack 4.47.0 itself (`NODE_OPTIONS=--openssl-legacy-provider` needed on
Node 17+ for webpack 4's own MD4-based hashing under OpenSSL 3, unrelated to
3cpp) importing the downleveled bundle, served with a plain `<script src>` tag
(not a module - `document.currentScript` is only non-null during a classic
script's own synchronous execution, which is when `__3cpp_url` is captured,
and webpack 4's own output isn't valid ESM anyway), and reading a pixel back
from a lit, textured box in real Chrome: matched the scene's expected lit
orange colour. `webgpu.wasm`/`naga.wasm`/`draco_decoder_gltf.wasm` resolve the
same way other bundlers' outputs do - relative to the running bundle's own
URL via `document.currentScript.src`, standard bundler-independent DOM
behavior, so they ship beside the webpack 4 output exactly as documented in
`run.md`.

jackdbd/threejs-es6-webpack-starter (webpack 4, old three.js) is not
portable regardless: it depends on `three.interaction`/`orbit-controls-es6`/
`gltf-loader-ts`, third-party packages coupled to old three internals, and
uses pre-r125 APIs (`Geometry`, `CubeGeometry`) that don't exist in current
three.js either. Its own toolchain (`sharp`, `@babel/preset-env`) also
doesn't build on a current Node at all, 3cpp or not.
