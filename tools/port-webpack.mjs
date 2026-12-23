// Webpack alias recipe: returns the `resolve` fragment to merge into your
// webpack config so every "three" import, including a dependency's, resolves
// to 3cpp. 3cpp's engine starts synchronously (no top-level await, no
// engine.wasm sidecar), so no webpack experiments or asset-module config is
// needed for it.
//
//   import { threeResolve } from "3cpp/../tools/port-webpack.mjs";
//   module.exports = { resolve: threeResolve(), ...rest };
//
// webpack 4 and earlier can't parse 3cpp's normal bundle: Emscripten's own
// generated glue code inside it uses optional chaining (added to V8/acorn
// after webpack 4 shipped) and `import.meta.url`, which webpack 4's resolver
// has no concept of at all. This is detected automatically (by reading the
// installed webpack's own version) and, below webpack 5, aliases to a
// downleveled copy instead - same API, same behavior, just parseable by an
// older acorn. See "webpack 4" in
// ../skills/port-threejs/references/ported-projects.md for the full
// writeup and the real build/render proof this is based on. Node 17+ also
// needs NODE_OPTIONS=--openssl-legacy-provider for webpack 4's own MD4-based
// hashing, unrelated to 3cpp.
//
// To fail the build if real three still gets in (a dependency's own copy, or
// a leftover "three" devDependency), add a ResolverPlugin or a post-build
// grep for the string "REVISION" followed by a three.js version number inside
// your bundle, which 3cpp's output never contains.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);

// webpack 4 ignores package.json "exports" for its own module resolution
// (not relevant here - we hand it literal resolved paths below, we just
// can't use require.resolve("3cpp/dist/3cpp-webpack4.js") ourselves, since
// that subpath isn't in 3cpp's exports map on purpose: it's an internal
// implementation file, not a public entry point).
function installedWebpackMajor() {
  try {
    const projectRequire = createRequire(join(process.cwd(), "package.json"));
    const { version } = JSON.parse(
      readFileSync(projectRequire.resolve("webpack/package.json"), "utf8"),
    );
    return parseInt(version, 10);
  } catch {
    return null; // not found, or not readable - assume a modern bundler
  }
}

export function threeResolve() {
  const distDir = dirname(require.resolve("3cpp"));
  const addonsDir = join(distDir, "addons");
  const major = installedWebpackMajor();
  const legacy = major !== null && major < 5;
  const core = legacy ? join(distDir, "3cpp-webpack4.js") : require.resolve("3cpp");
  const tsl = legacy
    ? join(distDir, "3cpp-tsl-webpack4.js")
    : require.resolve("3cpp/tsl");
  return {
    alias: {
      "three/webgpu$": core,
      "three/tsl$": tsl,
      "three$": core,
      "three/addons": addonsDir,
      "three/examples/jsm": addonsDir,
    },
  };
}

export default threeResolve;
