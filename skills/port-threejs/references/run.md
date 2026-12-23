# Running it

After switching the build (references/switch.md):

```sh
npm install
npm run build   # or your project's existing build command
npm run dev     # or whatever starts the dev server
```

## Most common first-run failures

**404 or MIME-type error loading `webgpu.wasm` / `naga.wasm` /
`draco_decoder_gltf.wasm`.** (The WebGL2 engine itself starts synchronously with no
separate `.wasm` file — these are the remaining sidecars, only needed if your project
touches `three/webgpu` or glTF Draco decoding.) 3cpp's JS loads these by filename, next
to wherever the JS file itself was served from (Emscripten's `locateFile`, or `new
URL(..., import.meta.url)`). They must end up as siblings of the bundled
`three`-replacement chunk in the production output, with their exact names, served with
`Content-Type: application/wasm`. Vite and webpack handle this automatically; esbuild's
`threePlugin()` copies them itself in an `onEnd` hook (already wired if you followed
switch.md) since esbuild's own `.wasm: "copy"` loader only fires for files actually
resolved through an `import`/`require`, not Emscripten's `new URL(...)` idiom. If you see
this in dev but not in a production build (or vice versa), the dev server and the
production server are serving `dist/` differently — check both are pointed at the same
output directory that your bundler actually wrote the wasm files into.

**Two renderers, or `instanceof` checks failing, or a blank screen with no error.** Some
dependency pulled in a second copy of `three` (its own `node_modules/three`, or a
`peerDependencies` resolution that didn't go through your alias). The switch configs in
`references/switch.md` are supposed to fail the build when this happens; if you got a
blank screen instead of a build error, run `npx --no-install 3cpp check .` — it flags any
`three`/`addons` import it can't map, and a stray `node_modules/three` copy usually shows
up as an "unknown" or "missing" classification worth investigating by hand.

**Dependency pre-bundling moved the wasm reference (Vite).** `threePlugin()` already
excludes `3cpp` from `optimizeDeps`. If you still see this, check `optimizeDeps.exclude`
in your config isn't being overwritten by another plugin or a merge later in the config.

**Build fails with "no 3cpp equivalent for '...'".** That's the esbuild/Vite guard
telling you the project imports a `three/addons/*` path with no 3cpp shim at all yet
(`npx --no-install 3cpp check .` will have already told you this). Either remove that import's usage
or wait for 3cpp to add it — don't silently let it fall through to real three.js.

**`require('three')` from a CJS dependency.** The switch plugins route `require`d
specifiers the same as `import`ed ones. If a dependency resolves `three` through its own
`node_modules/three` instead of asking the bundler (rare, but some older CJS packages
do), that copy isn't under the plugin's control; `npx --no-install 3cpp check .` won't see it either
since it's inside `node_modules`. Patch or replace that dependency.
