// Vite plugin: routes every "three" import (yours and any dependency's) to
// 3cpp, serves 3cpp's wasm siblings unchanged in dev and build, and fails the
// build if real three still gets resolved. Add it before any other plugin
// that touches module resolution (three.js-adjacent plugins, GLSL loaders):
//
//   import { threePlugin } from "3cpp/../tools/port-vite.mjs"; // from node_modules/3cpp
//   export default defineConfig({ plugins: [threePlugin(), ...] });
import { createRequire } from "node:module";
import { knownMissingAddons } from "./port-notes.mjs";

const require = createRequire(import.meta.url);

// Returns a resolved file path, or a string starting with "!" carrying a
// build-error message. knownMissingAddons is checked by name before
// require.resolve, not by letting resolve fail: tools/port-addons.mjs writes
// a real (deliberately throwing) stub file for every one of those paths, so
// require.resolve alone would succeed for them too, pushing the error from a
// clear build-time message down to whenever that module actually runs.
function resolveTarget(id) {
  if (id === "three" || id === "three/webgpu") return require.resolve("3cpp");
  if (id === "three/tsl") return require.resolve("3cpp/tsl");
  const addon = id.match(/^three\/(?:addons|examples\/jsm)\/(.+?)(?:\.js)?$/);
  if (addon) {
    if (knownMissingAddons.includes(addon[1]))
      return `!3cpp-three: no 3cpp equivalent for "${id}" yet. See skills/port-threejs/references/support-table.md.`;
    try {
      return require.resolve(`3cpp/addons/${addon[1]}`);
    } catch {
      return `!3cpp-three: no 3cpp equivalent for "${id}" yet (not in the support table at all). See skills/port-threejs/references/support-table.md.`;
    }
  }
  return null;
}

// Leaves "three" as an import in pre-bundled dependencies, so that Vite asks
// resolveId below for it, as it does for the project's own files, and both get
// the same copy of 3cpp. A require() can't stay in browser code, so that goes
// through a small module that imports it.
const THREE = /^three(\/|$)/;
const facade = (id) => `import * as three from ${JSON.stringify(id)}; module.exports = { ...three };`;
const keepThreeOutside = {
  name: "3cpp-three-deps",
  resolveId(id, importer, { kind } = {}) {
    if (!THREE.test(id) || !importer) return null;
    return kind === "require-call" ? "\0require:" + id : { id, external: true };
  },
  load(id) {
    return id.startsWith("\0require:") ? facade(id.slice(9)) : null;
  },
};
const keepThreeOutsideEsbuild = {
  name: "3cpp-three-deps",
  setup(build) {
    build.onResolve({ filter: THREE }, ({ path, kind }) =>
      kind === "require-call" ? { path, namespace: "3cpp-require" } : kind === "entry-point" ? null : { path, external: true },
    );
    build.onLoad({ filter: /./, namespace: "3cpp-require" }, ({ path }) => ({ contents: facade(path), resolveDir: process.cwd() }));
  },
};

export function threePlugin() {
  return {
    name: "3cpp-three",
    enforce: "pre",
    async resolveId(id, importer, options) {
      const target = resolveTarget(id);
      if (target?.startsWith("!")) this.error(target.slice(1));
      if (target) return this.resolve(target, importer, { ...options, skipSelf: true });
      // Guard: nothing may import real three, including through a
      // dependency's own node_modules copy.
      if (/(^|\/)node_modules\/three\//.test(id) || /(^|\/)three\/(build|src)\//.test(id))
        this.error(`3cpp-three: real three.js was resolved (${id}). Remove the "three" dependency: everything should come from 3cpp.`);
      return null;
    },
    // Vite already serves/copies any `new URL("x.wasm", import.meta.url)`
    // reference as a plain asset; this just stops Vite's asset inliner from
    // base64-ing 3cpp's wasm files, which would break Emscripten's loader.
    // The dev server bundles dependencies ahead of time without calling this
    // plugin's resolveId, so real three would end up inside every one that
    // imports it (@react-three/fiber, drei, ...): the bundler for those gets
    // its own copy of the rule, for whichever bundler this Vite has.
    config() {
      const optimizeDeps = { exclude: ["3cpp"] };
      if (this?.meta?.rolldownVersion) optimizeDeps.rolldownOptions = { plugins: [keepThreeOutside] };
      else optimizeDeps.esbuildOptions = { plugins: [keepThreeOutsideEsbuild] };
      return { assetsInclude: ["**/*.wasm"], optimizeDeps };
    },
  };
}

export default threePlugin;
