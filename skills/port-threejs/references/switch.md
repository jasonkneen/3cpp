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
import { threePlugin, threeLoaders } from "3cpp/tools/port-esbuild.mjs";

await esbuild.build({
  // ...your existing options
  plugins: [threePlugin()],
  loader: { ...threeLoaders }, // sets ".wasm": "copy"
});
```

esbuild has no asset pipeline for `new URL("x.wasm", import.meta.url)` the way Vite and
webpack do, so `threeLoaders` sets the `.wasm` loader to esbuild's built-in `"copy"`
loader, which copies the file to the output directory and rewrites the reference.
Without it esbuild will try to parse the wasm binary as JavaScript and fail.

## webpack

`tools/port-webpack.mjs` is ESM (required, since it uses `import.meta`), so a CommonJS
`webpack.config.js` needs a dynamic `import()`. Webpack 5 accepts a config that resolves
from a promise:

```js
// webpack.config.js
module.exports = (async () => {
  const { threeResolve, threeExperiments } = await import("3cpp/tools/port-webpack.mjs");
  return {
    // ...your existing config
    experiments: threeExperiments(), // 3cpp's bundle uses a top-level await to start its engine
    resolve: threeResolve(),
  };
})();
```

If your config is already `.mjs` or your project is `"type": "module"`, a plain
top-level `import` works instead. Webpack 5's asset modules already handle
`new URL("x.wasm", import.meta.url)` without extra loader config — just the
`experiments.topLevelAwait` flag above.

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
