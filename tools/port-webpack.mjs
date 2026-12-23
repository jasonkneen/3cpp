// Webpack alias recipe: returns the `resolve` fragment to merge into your
// webpack config so every "three" import, including a dependency's, resolves
// to 3cpp. 3cpp's engine starts synchronously (no top-level await, no
// engine.wasm sidecar), so no webpack experiments or asset-module config is
// needed for it.
//
//   import { threeResolve } from "3cpp/../tools/port-webpack.mjs";
//   module.exports = { resolve: threeResolve(), ...rest };
//
// This is for webpack 5 and later only: this file is ESM, and webpack 4's
// config loader can't call it at all (not even via a promise-returning
// config - see "webpack" in ../skills/port-threejs/references/switch.md,
// which has webpack 4's own plain-CommonJS alias recipe instead, aliasing
// to dist/3cpp-webpack4.js, a downleveled copy webpack 4's parser can
// actually read).
//
// To fail the build if real three still gets in (a dependency's own copy, or
// a leftover "three" devDependency), add a ResolverPlugin or a post-build
// grep for the string "REVISION" followed by a three.js version number inside
// your bundle, which 3cpp's output never contains.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);

export function threeResolve() {
  const distDir = dirname(require.resolve("3cpp"));
  const addonsDir = join(distDir, "addons");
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
