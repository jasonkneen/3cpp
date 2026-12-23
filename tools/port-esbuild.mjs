// esbuild plugin: routes "three" imports to 3cpp and copies 3cpp's wasm
// siblings next to the output. esbuild does not auto-handle
// `new URL("x.wasm", import.meta.url)` the way Vite/webpack do, so this also
// sets the ".wasm" loader to "copy", which esbuild supports since 0.17.
//
//   import { threePlugin, threeLoaders } from "3cpp/../tools/port-esbuild.mjs";
//   await esbuild.build({ plugins: [threePlugin()], loader: threeLoaders, ... });
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

function resolveTarget(id) {
  if (id === "three" || id === "three/webgpu") return require.resolve("3cpp");
  if (id === "three/tsl") return require.resolve("3cpp/tsl");
  const addon = id.match(/^three\/(?:addons|examples\/jsm)\/(.+?)(?:\.js)?$/);
  if (addon) return require.resolve(`3cpp/addons/${addon[1]}`);
  return null;
}

export const threeLoaders = { ".wasm": "copy" };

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
        if (target) return { path: target };
        return {
          errors: [
            {
              text: `3cpp-three: no 3cpp equivalent for "${args.path}". See the support table in skills/port-threejs/references/support-table.md.`,
            },
          ],
        };
      });
    },
  };
}

export default threePlugin;
