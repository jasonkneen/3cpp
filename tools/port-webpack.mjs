// Webpack alias recipe: returns the `resolve` fragment to merge into your
// webpack config so every "three" import, including a dependency's, resolves
// to 3cpp. Webpack 5 already serves any `new URL("x.wasm", import.meta.url)`
// reference through its built-in asset modules, so no loader change is needed
// for the wasm siblings.
//
//   import { threeResolve } from "3cpp/../tools/port-webpack.mjs";
//   module.exports = { resolve: threeResolve(), ...rest };
//
// To fail the build if real three still gets in (a dependency's own copy, or
// a leftover "three" devDependency), add a ResolverPlugin or a post-build
// grep for the string "REVISION" followed by a three.js version number inside
// your bundle, which 3cpp's output never contains.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);

// 3cpp's built bundle uses a top-level await to start its engine. Webpack
// needs this experiment enabled to parse it (stable behavior varies by
// webpack version, so ask for it explicitly rather than guessing).
export function threeExperiments() {
  return { topLevelAwait: true };
}

export function threeResolve() {
  const addonsDir = join(dirname(require.resolve("3cpp")), "addons");
  return {
    alias: {
      "three/webgpu$": require.resolve("3cpp"),
      "three/tsl$": require.resolve("3cpp/tsl"),
      "three$": require.resolve("3cpp"),
      "three/addons": addonsDir,
      "three/examples/jsm": addonsDir,
    },
  };
}

export default threeResolve;
