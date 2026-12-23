# Projects ported with this skill

A running log of real, public Three.js projects ported end to end, kept current
as `compat`, `parts`, `storage` and `loaders` land pieces that unblock more of
them. "Just the build change" means: no project source edited besides the
bundler config, and the picture matches.

| Project | Bundler | Changed | Picture diff | Stopped by |
|---|---|---|---|---|
| pachoclo/vite-threejs-ts-template | Vite | build config only + removed `AxesHelper`/`LoadingManager`/`PointLightHelper`/`DragControls` usage + swapped CSS color strings for hex | rechecked with frozen clock, object-only pixels, against real three at the project's own declared version (0.182.0): mean 1.91/255, 6.35% of object pixels >12 — looked at the pictures: this is mostly GridHelper rendering dashed/broken lines instead of solid ones in 3cpp (reported to parts), plus a visibly harder/less soft shadow edge; the cube's own color and lighting match closely | `AxesHelper`, `LoadingManager`, `PointLightHelper`, `DragControls` missing; CSS color strings (now flagged by the checker); `MeshStandardMaterial.wireframe` still missing (lil-gui binding error, non-fatal to the picture); GridHelper dashed-lines rendering bug |
| edwinwebb/three-seed | webpack 5 | build config only (alias) | runs with only the build change; colours differ because of three r147's defaults (see below), not a 3cpp bug — object-pixels-only, frozen clock: r147 vs 3cpp mean 24.2/255 max 139; r147 vs real three 0.188 (same source, no 3cpp) mean 23.6/255 max 138 — nearly identical to the 3cpp gap, so it's r147 vs modern three that differs; 3cpp vs real three 0.188 mean 2.2/255 max 9 | none — full pass, pending the version-compat switch below for exact-looking r147 colours |
| xulek/muonline-bmd-viewer | Vite | build config (alias wired this round — wasn't actually switched before despite the old row's claim) | not reached | `Matrix4.transpose()` and `TransformControls` now land (storage/compat) — real build attempted, first errors are `VertexNormalsHelper` and `GLTFExporter` not exported by their own addon shims (genuinely missing, reported to the owning agent); `SkeletonUtils.clone()` and the `VectorKeyframeTrack`/`QuaternionKeyframeTrack` animation-track classes are also still missing per the checker, not yet reached by the build itself |
| jackdbd/threejs-es6-webpack-starter — **unsupported, not counted below** | webpack 4 | attempted alias only | not reached | webpack 4 has no `experiments.topLevelAwait` (webpack 5+ only) — 3cpp's bundle can't load under webpack 4 at all (confirmed not practical to remove: see below); also depends on `three.interaction`/`orbit-controls-es6`/`gltf-loader-ts`, third-party packages coupled to old three internals, and uses pre-r125 APIs (`Geometry`, `CubeGeometry`) that don't exist in current three.js either. Replaced in the count below by doinel1a/webpack-three-js (current three, webpack 5), kept here as a record of what an old-three/old-webpack project hits. The checker now detects an installed webpack <5 and says so up front (`BLOCKED: ...`) instead of silently failing deep into a build. |
| doinel1a/webpack-three-js | webpack 5 | build config only (no source change — see below) | rechecked with `wireframe: true` restored and the frozen-clock/object-only method, against real three at the project's own declared version (0.172.0): mean 0.000/255, max 0, 0.00% of object pixels >12 — pixel-identical | none — full pass. The earlier "`wireframe` draws nothing" finding was wrong: main traced it to the project's own `window.load` listener racing 3cpp's old top-level-await engine start, not to `wireframe` itself; removing `wireframe` only changed the timing by chance. Fixed by main's synchronous engine start (cpp-engine 4a68c16); `wireframe: true` is restored and now renders correctly |
| billpwchan/neon-zenith | Vite | not attempted beyond the checker | not reached | down from 61 to 9 missing `three/tsl` names after `nodes`' work this session: `Fn`, `If`, `Loop`, `Discard`, `varying`, `fog`, `lights` — **nodes**; `pass`, `renderOutput` and the `three/addons/tsl/display/BloomNode`/`FXAANode` shims — **nodes, waiting for passes** (the C++ effects behind them, after OutputPass and Bloom draw in C++) — TSL/node-material completeness, not a build-config gap |
| Codealuxz/three-site | esbuild | its own `examples/demo/main-normal.js` built directly against 3cpp (bypassing the project's own `plugin.js`), no source edits | renders now — `Color.offsetHSL()`/`getHSL()` landed (storage). No MISSING findings at all, down from the earlier block. Visually matches a same-build real-three@0.188.0 baseline closely (frozen clock, object-only pixels: mean 11.6/255, 50% >12) but the scene procedurally randomizes building heights/positions on every load with an unseeded RNG the clock freeze doesn't control, so that number is mostly different random layouts, not an engine gap — looked at both pictures side by side and the city, lighting and colour read the same | none for the checker; the project's own `plugin.js` parsing three.js's own `src/renderers/shaders` source tree at build time for shader trimming has no equivalent against 3cpp's single bundled `dist/3cpp.js` and stays out of scope for a port, not a build-config issue — worked around by building `main-normal.js` directly, as before |

Score so far (6 counted, threejs-es6-webpack-starter replaced): 2 of 6 need
nothing but the build change (three-seed, webpack-three-js — the earlier
"webpack-three-js needed a source removal" was a wrong diagnosis, see its
row); 2 more (vite-threejs-ts-template, three-site) render with a small
source change or build-approach difference around real, reported gaps; the
other 2 (muonline-bmd-viewer, neon-zenith) are still blocked on specific
engine gaps now reported to the owning agents, re-check once those land.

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

Originally blocked by 3cpp's single top-level await (`export const wasm =
await createEngine();` in src/wasm.js, needing it to be made lazy, which
would have meant async-ifying object construction across most of src/ — a
different project, not a build-tooling fix). The lead has since made the
engine start synchronously instead, so that reason is gone. Re-measured
whether webpack 4 can load 3cpp now, as asked, instead of assuming: parsed
`dist/3cpp.js` directly with webpack 4's own bundled parser (`acorn@7.1.1`,
found in a real webpack-4 project's `node_modules`) at `ecmaVersion: 2020`,
and it still fails — `globalThis.process?.versions?.node` (optional
chaining, generated by Emscripten's own glue code) is a syntax error,
because 7.1.1 predates acorn's optional-chaining support (added in 7.4.0);
the bundle also uses `import.meta.url` a few lines later, in the same
Emscripten-generated block, which needs webpack 5's ESM output handling —
webpack 4 doesn't support `import.meta` or output ES module bundles at all.
So: webpack 4 genuinely still cannot load 3cpp, but the real reason changed.
A fix would need two separate things, not a build-tooling flag: (1) an
older `target` in 3cpp's own `tools/build.mjs` esbuild config, to downlevel
`?.`/`??` and the like in the handwritten source, which is straightforward;
and (2) rebuilding the Emscripten engine in a non-ESM output mode (dropping
`-sEXPORT_ES6`) to remove `import.meta.url` entirely, which is a real
engine-build change (not something a porting bundler plugin can do), and may
affect how the engine locates its own wasm siblings. Judged not practical
for this skill to take on; `3cpp check` detects an installed webpack below
version 5 and prints a `BLOCKED: ...` message (and a nonzero exit code)
before anything else, instead of a porter discovering this deep into a
failed build.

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
