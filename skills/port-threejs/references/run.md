# Running it

After switching the build (references/switch.md):

```sh
npm install
npm run build   # or your project's existing build command
npm run dev     # or whatever starts the dev server
```

## Most common first-run failures

**404 or MIME-type error loading `engine.wasm` / `webgpu.wasm` / `naga.wasm` /
`draco_decoder_gltf.wasm`.** 3cpp's JS loads these by filename, next to wherever the JS
file itself was served from (`new URL("engine.wasm", import.meta.url)` or Emscripten's
`locateFile`). They must end up as siblings of the bundled `three`-replacement chunk in
the production output, with their exact names, served with `Content-Type:
application/wasm`. Vite and webpack handle this automatically; esbuild needs the
`.wasm: "copy"` loader from `port-esbuild.mjs` (already wired if you followed switch.md).
If you see this in dev but not in a production build (or vice versa), the dev server and
the production server are serving `dist/` differently — check both are pointed at the
same output directory that your bundler actually wrote the wasm files into.

**Two renderers, or `instanceof` checks failing, or a blank screen with no error.** Some
dependency pulled in a second copy of `three` (its own `node_modules/three`, or a
`peerDependencies` resolution that didn't go through your alias). The switch configs in
`references/switch.md` are supposed to fail the build when this happens; if you got a
blank screen instead of a build error, run `npx 3cpp check .` — it flags any
`three`/`addons` import it can't map, and a stray `node_modules/three` copy usually shows
up as an "unknown" or "missing" classification worth investigating by hand.

**Dependency pre-bundling moved the wasm reference (Vite).** `threePlugin()` already
excludes `3cpp` from `optimizeDeps`. If you still see this, check `optimizeDeps.exclude`
in your config isn't being overwritten by another plugin or a merge later in the config.

**Build fails with "no 3cpp equivalent for '...'".** That's the esbuild/Vite guard
telling you the project imports a `three/addons/*` path with no 3cpp shim at all yet
(`npx 3cpp check .` will have already told you this). Either remove that import's usage
or wait for 3cpp to add it — don't silently let it fall through to real three.js.

**`require('three')` from a CJS dependency.** The switch plugins route `require`d
specifiers the same as `import`ed ones. If a dependency resolves `three` through its own
`node_modules/three` instead of asking the bundler (rare, but some older CJS packages
do), that copy isn't under the plugin's control; `npx 3cpp check .` won't see it either
since it's inside `node_modules`. Patch or replace that dependency.
