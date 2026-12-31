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
import { copyFileSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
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
      const options=build.initialOptions;
      // esbuild reports both inputs and outputs relative to its physical
      // working directory. Resolve symlinks before applying ".." segments
      // or an output under a linked project can lose all of its WASM files.
      const root=realpathSync(options.absWorkingDir ?? process.cwd());
      const engine=require.resolve("3cpp");
      // Classic scripts cannot use import.meta. Capture their script URL at
      // evaluation time, before an async loader runs and currentScript is
      // cleared. Restrict the substitution to 3cpp's own generated module.
      if (options.format!=="esm" && !options.define?.["import.meta.url"]) {
        build.onLoad({filter:/[/\\]3cpp\.js$/},args=>{
          if (args.path!==engine) return;
          const base="const cpp3ScriptURL=typeof document==='undefined' ? globalThis.location?.href : "+
            "document.currentScript?.src || document.baseURI;\n";
          return {loader:"js",resolveDir:dirname(engine),
            contents:base+readFileSync(engine,"utf8").replaceAll("import.meta.url","cpp3ScriptURL")};
        });
      }
      // Output chunks can be nested below outdir, or split away from the
      // entry point. Ask esbuild which ones actually include the renderer.
      if (options.outdir) options.metafile=true;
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
      build.onEnd(result=>{
        if (result.errors.length || options.write===false) return;
        const dirs=new Set();
        if (options.outfile) dirs.add(dirname(resolve(root,options.outfile)));
        else if (options.outdir) {
          for (const [file,output] of Object.entries(result.metafile.outputs))
            if (Object.keys(output.inputs).some(input=>resolve(root,input)===engine))
              dirs.add(dirname(resolve(root,file)));
        }
        for (const dir of dirs)
          for (const name of SIDECARS) copyFileSync(join(dirname(engine),name),join(dir,name));
      });
    },
  };
}

export default threePlugin;
