// Vite plugin: routes every "three" import (yours and any dependency's) to
// 3cpp, serves 3cpp's wasm siblings unchanged in dev and build, and fails the
// build if real three still gets resolved. Add it before any other plugin
// that touches module resolution (three.js-adjacent plugins, GLSL loaders):
//
//   import { threePlugin } from "3cpp/../tools/port-vite.mjs"; // from node_modules/3cpp
//   export default defineConfig({ plugins: [threePlugin(), ...] });
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

function resolveTarget(id) {
  if (id === "three" || id === "three/webgpu") return require.resolve("3cpp");
  if (id === "three/tsl") return require.resolve("3cpp/tsl");
  const addon = id.match(/^three\/(?:addons|examples\/jsm)\/(.+?)(?:\.js)?$/);
  if (addon) return require.resolve(`3cpp/addons/${addon[1]}`);
  return null;
}

export function threePlugin() {
  return {
    name: "3cpp-three",
    enforce: "pre",
    async resolveId(id, importer, options) {
      const target = resolveTarget(id);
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
    config() {
      return { assetsInclude: ["**/*.wasm"], optimizeDeps: { exclude: ["3cpp"] } };
    },
  };
}

export default threePlugin;
