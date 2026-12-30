# Switching the build

Clone the source and use the [build prerequisites](https://github.com/jasonkneen/3cpp#run). From a directory beside the app, run

```sh
git clone https://github.com/jasonkneen/3cpp.git
(cd 3cpp && npm ci && WEB_ONLY=1 npm run build && npm run build:port && npm pack)
cd your-app
npm install ../3cpp/3cpp-0.1.0.tgz
```

That gives you both side by side, for the bundler recipes below. For React Three Fiber, or
any project whose dependencies import `three`, install it under the name `three` instead:
see the next section.

(Remove `three` once the port is verified — see SKILL.md step 9 — but not yet if
other tooling in the project still needs it during the port.)

From here on, invoke the CLI as `npx --no-install 3cpp ...`, never a bare `npx 3cpp`:
until the name is published, nothing stops someone else registering a package called
`3cpp`, and a bare `npx` would fetch and run whatever that turns out to be.
`--no-install` refuses to fetch anything and only runs the copy you just installed.
Once 3cpp is published to the registry, this paragraph and the install line above are
the only two places across these docs that change.

## Install it as `three` (no config)

Put 3cpp in `node_modules/three`, and every `import "three"` finds it: the project's own,
and every dependency's. Nothing in the bundler config or the code changes.

```sh
npm pkg set 'overrides.three=$three'
npm install three@file:./3cpp-0.1.0.tgz
npm ls three    # every line should say three@npm:3cpp
```

`overrides` does two jobs: it stops npm from refusing the install because a package asks
for `three >= 0.156`, and it replaces copies of three.js that packages bring along.

- **yarn**: set `three` to the same `file:` path in `dependencies` and in `resolutions`.
- **pnpm**: the same, in `dependencies` and in `pnpm.overrides`.

Use this for React Three Fiber and for any project whose dependencies import `three`
(see [react.md](react.md)). Checked with a React Three Fiber scene in npm, yarn 1 and
pnpm 10, and with module resolution in Vite 6 and 8, webpack 5 (in Next.js 14),
Turbopack (in Next.js 16) and esbuild. webpack 4 can't read this build of 3cpp: use its
recipe below. The bundle is byte for byte the one that the Vite plugin below gives.

Two things to know:

- Vite 7 and older move dependencies while the dev server runs, which breaks the wasm
  files for `WebGPURenderer` and Draco: "Incorrect response MIME type". Add
  `optimizeDeps: { exclude: ["three"] }` to the Vite config. Builds and Vite 8 don't need it.
- Many addons that 3cpp doesn't have give an error only when the page runs, not in the
  build. Run `npx --no-install 3cpp check .` first.

The sections below switch the bundler instead. They keep `three` and `3cpp` side by side,
which is useful while you compare, and stop the build when real three.js gets in.

## Vite

```js
// vite.config.js
import { defineConfig } from "vite";
import { threePlugin } from "3cpp/tools/port-vite.mjs";

export default defineConfig({
  plugins: [threePlugin(), /* ...your other plugins, after this one */],
});
```

`threePlugin()` resolves `three`, `three/webgpu`, `three/tsl`, `three/addons/*` and
`three/examples/jsm/*` to 3cpp, for the project's own imports and any dependency's. It
also excludes 3cpp from Vite's dependency pre-bundler, which would otherwise relocate
the wasm file references and break them, and fails the build if real `three` still
resolves from inside `node_modules/three`. The dev server bundles dependencies ahead of
time without asking plugins, so the plugin passes the same rule to that step too
(checked with Vite 6 and 8).

## esbuild

```js
// build.mjs
import * as esbuild from "esbuild";
import { threePlugin } from "3cpp/tools/port-esbuild.mjs";

await esbuild.build({
  // ...your existing options
  plugins: [threePlugin()],
});
```

esbuild has no asset pipeline for `new URL("x.wasm", import.meta.url)` the way Vite and
webpack do — it only applies a loader to a file it actually resolves through an import,
and nothing in 3cpp's bundle imports the wasm files; it only builds a URL to fetch them
at runtime. So `threePlugin()` copies 3cpp's wasm siblings (and the lazily-loaded WebGPU
engine file) next to your `outfile`/`outdir` itself, in an `onEnd` hook, every build.

## webpack

`tools/port-webpack.mjs` is ESM (required, since it uses `import.meta`), so a CommonJS
`webpack.config.js` needs a dynamic `import()`. Webpack 5 accepts a config that resolves
from a promise:

```js
// webpack.config.js
module.exports = (async () => {
  const { threeResolve } = await import("3cpp/tools/port-webpack.mjs");
  return {
    // ...your existing config
    resolve: threeResolve(),
  };
})();
```

If your config is already `.mjs` or your project is `"type": "module"`, a plain
top-level `import` works instead. Webpack 5's asset modules already handle
`new URL("x.wasm", import.meta.url)` without extra loader config, and 3cpp's engine
starts synchronously (no top-level await), so no `experiments` entry is needed at all.

Confirmed working under webpack 5 production builds: `WebGPURenderer`, and a non-root
`output.publicPath`. Not confirmed: DRACOLoader - `DRACOLoader.module()` in src/draco.js
always imports `draco3dgltf/draco_decoder_gltf_nodejs.js` for its decoder factory, even
on the browser path, and that package's Node-targeted glue code references `__filename`
at module scope. Webpack statically bundles it, and the bundle throws
`__filename is not defined` as soon as the browser actually runs it - reproduced at both
the project root and under a base path, so it isn't a base-path issue, specifically a
webpack-bundling-this-one-import issue (Vite doesn't hit it). Don't port a project that
loads Draco-compressed glTF models through webpack until this is fixed upstream in
src/draco.js.

webpack 4's own config loader doesn't accept a config that resolves from a promise, and
(tested directly) webpack-cli's own `v8-compile-cache` require shim can't load an ESM
file either, even on a Node new enough for `require(esm)` elsewhere - so
`threeResolve()` itself can't be called from a webpack 4 config at all. Since you're
already on webpack 4 explicitly here, write the alias directly instead - this is plain
CommonJS, no ESM import involved:

```js
// webpack.config.js
const { dirname, join } = require("path");
const distDir = dirname(require.resolve("3cpp"));
module.exports = {
  // ...your existing config
  resolve: {
    alias: {
      "three/webgpu$": join(distDir, "3cpp-webpack4.js"),
      "three/tsl$": join(distDir, "3cpp-tsl-webpack4.js"),
      "three$": join(distDir, "3cpp-webpack4.js"),
      "three/addons": join(distDir, "addons"),
      "three/examples/jsm": join(distDir, "addons"),
    },
  },
};
```

`dist/3cpp-webpack4.js`/`dist/3cpp-tsl-webpack4.js` are downleveled copies of the normal
bundle that webpack 4's own parser can actually read (it predates optional-chaining and
`import.meta` support) - see "webpack 4" in `ported-projects.md` for the full story and
the real build+render proof this is based on. On Node 17 and later, also set
`NODE_OPTIONS=--openssl-legacy-provider` (webpack 4's own MD4-based hashing breaks under
OpenSSL 3, unrelated to 3cpp).

## Next.js

Next.js 15+ defaults to Turbopack, which has its own alias config - use it directly
rather than forcing webpack:

```ts
// next.config.ts
import type { NextConfig } from "next";
import { turbopackResolveAlias } from "3cpp/tools/port-turbopack.mjs";

const nextConfig: NextConfig = {
  turbopack: {
    resolveAlias: turbopackResolveAlias(),
  },
};

export default nextConfig;
```

Use `tools/port-turbopack.mjs`, not a hand-rolled `resolveAlias` object - Turbopack's
production builds (confirmed on Next.js 16.5.3) reject two shapes that look reasonable
but silently never work:

- Aliasing to an absolute filesystem path (e.g. `require.resolve("3cpp")`) fails the
  build outright: "Module not found: ... aliased to server relative '<path>' inside of
  [project]/" - even though the path is real and `require.resolve` finds it fine
  outside Turbopack. A bare package-specifier string (`"3cpp"`, `"3cpp/tsl"`) works as
  a `resolveAlias` target instead.
- A wildcard entry (`"three/addons/*": "3cpp/addons/*"`) re-resolves the substituted
  value through 3cpp's own `exports` map. Three.js addon imports are usually written
  with `.js`, and 3cpp's `"./addons/*": "./dist/addons/*.js"` pattern appends another
  `.js` on top - so the wildcard form doubles the extension and the file is never
  found.

`turbopackResolveAlias()` lists one exact (non-wildcard) alias per known addon - both
with and without `.js` - with the target's `.js` dropped so 3cpp's own export pattern
supplies it exactly once, using bare package-specifier targets throughout, never a
resolved path. Verified end to end on real builds: a Draco-compressed glTF model
(`GLTFLoader` + `DRACOLoader`) and `WebGPURenderer` both load and render correctly,
including under a non-root `basePath`.

Unlike the Vite and esbuild plugins, this has no generic fallback: it only knows the
addon paths listed in `tools/port-notes.mjs`. Importing an addon that isn't in that
list, or not aliasing `three` at all while a real `three` package is still installed,
builds silently against real three.js instead of failing loudly - run `3cpp check`
after any `turbopack.resolveAlias` change to catch that.

If the project pins webpack explicitly (`next build --webpack` / `next dev --webpack`),
use the webpack recipe above instead, inside Next's own `webpack(config)` config
function:

```ts
// next.config.ts
import type { NextConfig } from "next";
import { threeResolve } from "3cpp/tools/port-webpack.mjs";

const nextConfig: NextConfig = {
  webpack(config) {
    config.resolve.alias = { ...config.resolve.alias, ...threeResolve().alias };
    return config;
  },
};

export default nextConfig;
```

Next.js 14 and older use webpack by default and can't read `next.config.ts`. In a
CommonJS `next.config.js`, export an async function and load the helper with `import()`:

```js
// next.config.js
module.exports = async () => {
  const { threeResolve } = await import("3cpp/tools/port-webpack.mjs");
  return {
    // ...your existing config
    webpack(config) {
      config.resolve.alias = { ...config.resolve.alias, ...threeResolve().alias };
      return config;
    },
  };
};
```

A plain `webpack(config)` key with no `turbopack` config, on a Next version that
defaults to Turbopack, fails the build outright telling you to migrate or pass
`--webpack`/`--turbopack` explicitly - the `turbopack.resolveAlias` recipe above avoids
that entirely, so prefer it unless something else in the project already forces
webpack.

## Plain import map (no bundler)

```sh
node node_modules/3cpp/tools/port-importmap.mjs --base /node_modules/3cpp/dist > importmap.json
```

Inline the generated JSON directly into the page, inside the `<script type="importmap">`
tag itself, before any module script - do not reference it with a `src` attribute.
Browser support for `<script type="importmap" src="...">` is inconsistent (confirmed:
a real, current Chromium build silently fails to apply an external import map loaded
this way, with no console error beyond the resulting "failed to resolve module
specifier"), while an inline import map has worked everywhere import maps exist at all:

```html
<script type="importmap">
  PASTE THE GENERATED JSON HERE
</script>
<script type="module" src="/main.js"></script>
```

Use `--merge existing-importmap.json` to add 3cpp's entries to one you already have. There
is no build-time guard on this path (there's no build step to hook): run
`npx --no-install 3cpp check .` after switching to confirm nothing still points at a real
`three` URL.
