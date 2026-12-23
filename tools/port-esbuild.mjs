// esbuild plugin: routes "three" imports to 3cpp, and copies 3cpp's wasm
// siblings (and the lazily-loaded WebGPU engine file) next to the build
// output. esbuild has no automatic handling for the
// `new URL("x.wasm", import.meta.url)` idiom Emscripten uses (unlike Vite and
// webpack 5, which both detect and rewrite it) — an onEnd copy is the actual
// fix; a ".wasm" loader alone does nothing for these, since esbuild only
// applies a loader to a file it resolves through an import, and nothing in
// 3cpp's bundle imports the wasm files, it only builds a URL to fetch them.
//
//   import { threePlugin } from "3cpp/tools/port-esbuild.mjs";
//   await esbuild.build({ plugins: [threePlugin()], ... });
import { createRequire } from "node:module";
import { copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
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

// Kept as a documented no-op for projects that already set it: esbuild's
// "copy" loader never actually touches these files (see above), so this
// plugin no longer depends on it. Real copying happens in the onEnd hook.
export const threeLoaders = {};

const SIDECARS = ["webgpu.wasm", "naga.wasm", "webgpu.mjs", "draco_decoder_gltf.wasm"];

export function threePlugin() {
  return {
    name: "3cpp-three",
    setup(build) {
      // Every "three", "three/webgpu", "three/tsl", "three/addons/*" and
      // "three/examples/jsm/*" specifier, from the project or a dependency,
      // is rerouted here. Anything matching "three" that this can't map is a
      // build error, not a silent pass-through to a real three.js copy.
      build.onResolve({ filter: /^three(\/|$)/ }, (args) => {
        const target = resolveTarget(args.path);
        if (target?.startsWith("!")) return { errors: [{ text: target.slice(1) }] };
        if (target) return { path: target };
        return {
          errors: [
            {
              text: `3cpp-three: no 3cpp equivalent for "${args.path}". See the support table in skills/port-threejs/references/support-table.md.`,
            },
          ],
        };
      });
      build.onEnd(() => {
        const outDir = build.initialOptions.outdir ?? (build.initialOptions.outfile ? dirname(build.initialOptions.outfile) : null);
        if (!outDir) return; // write-to-stdout builds have nowhere to put a sidecar file
        const distDir = dirname(require.resolve("3cpp"));
        for (const name of SIDECARS) copyFileSync(join(distDir, name), join(outDir, name));
      });
    },
  };
}

export default threePlugin;
