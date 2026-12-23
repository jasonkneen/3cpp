// Generates dist/3cpp-webpack4.js and dist/3cpp-tsl-webpack4.js: downleveled
// copies of 3cpp's two entry bundles that webpack 4's own parser (acorn, well
// below the version that added optional-chaining support, and with no
// understanding of `import.meta` at all) can actually parse.
//
// webpack 4 does not need a different engine build or a non-ESM Emscripten
// output - dist/3cpp.js already runs correctly once two syntax forms that
// Emscripten's own generated glue code emits are gone:
//   - optional chaining (`a?.b`): fixed by an es2019 esbuild target, which
//     downlevels it to an equivalent conditional.
//   - `import.meta.url` (used to locate webgpu.wasm/naga.wasm/
//     draco_decoder_gltf.wasm next to the running bundle): fixed by defining
//     it away at build time and replacing it with a banner that computes the
//     same thing from `document.currentScript.src` (the bundle's own URL
//     while its classic <script> tag is still executing) or
//     `document.baseURI` as a fallback. The replacement must ship as a plain
//     <script src>, not a module script - that's the only time
//     `document.currentScript` is non-null, and it's also how webpack 4's
//     own output (which isn't valid ESM) has to be loaded anyway.
//
// Verified against a real webpack 4.47.0 build, parsed with webpack 4's own
// bundled acorn 7.1.1 (es2019, sourceType "module"), and run in real Chrome:
// renders correctly. See "webpack 4" in
// skills/port-threejs/references/ported-projects.md for the full writeup.
//
// Run after `npm run build` (it post-processes the already-built bundles).
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const esbuild = join(root, "node_modules/.bin/esbuild");
const banner =
  "const __3cpp_url = document.currentScript ? document.currentScript.src : document.baseURI;";

function downlevel(src, out) {
  if (!existsSync(join(root, src))) {
    console.error(`Build 3cpp first: npm run build (missing ${src})`);
    process.exit(1);
  }
  execFileSync(
    esbuild,
    [
      src,
      "--bundle",
      "--format=esm",
      "--target=es2019",
      "--define:import.meta.url=__3cpp_url",
      `--banner:js=${banner}`,
      `--outfile=${out}`,
    ],
    { cwd: root, stdio: "inherit" },
  );
}

downlevel("dist/3cpp.js", "dist/3cpp-webpack4.js");
downlevel("dist/3cpp-tsl.js", "dist/3cpp-tsl-webpack4.js");
