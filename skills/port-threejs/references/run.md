# Running it

After switching the build (references/switch.md):

```sh
npm install
npm run build   # or your project's existing build command
npm run dev     # or whatever starts the dev server
```

## Most common first-run failures

**A WASM request fails.** Check the network tab for the decoder used by compressed
models (`draco_decoder_gltf.wasm`) and the WebGPU assets (`webgpu.mjs`, `webgpu.wasm`,
`naga.wasm`). Serve WASM responses with `Content-Type: application/wasm`. The
browser must receive the matching build of each asset. A successful response
containing an HTML fallback page will still fail.

Vite and webpack 5 can generate hashed filenames and rewrite the corresponding
URLs. Preserve their generated directory layout under the deployment base URL.
For esbuild, `threePlugin()` copies the assets beside the renderer chunks when
writing to disk. Check both the development server and the production output.

**Two renderers, failed `instanceof` checks or a blank screen.** Check
`npm ls three`, the bundler's module list and the scripts and workers the
browser loads. A dependency may have bundled its own runtime. The
`npx --no-install 3cpp check .` command checks application imports and skips
`node_modules`. Inspect the delivered bundle for additional copies.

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
