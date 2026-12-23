# Switching the build

Install 3cpp first: `npm install 3cpp` (and remove `three` once the port is verified —
see SKILL.md step 8). Do not remove `three` yet if other tooling in the project still
needs it during the port.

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
resolves from inside `node_modules/three`.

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

## Plain import map (no bundler)

```sh
node node_modules/3cpp/tools/port-importmap.mjs --base /node_modules/3cpp/dist > importmap.json
```

Then serve it before any module script:

```html
<script type="importmap" src="/importmap.json"></script>
<script type="module" src="/main.js"></script>
```

Use `--merge existing-importmap.json` to add 3cpp's entries to one you already have. There
is no build-time guard on this path (there's no build step to hook): run
`npx 3cpp check .` after switching to confirm nothing still points at a real `three` URL.
