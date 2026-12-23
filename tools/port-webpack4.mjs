// Generates dist/3cpp-webpack4.js and dist/3cpp-tsl-webpack4.js: downleveled
// copies of 3cpp's two entry bundles that webpack 4's own parser (acorn,
// below the version that added optional-chaining support, with no
// `import.meta` support at all) can actually parse.
//
// Emscripten's generated glue code emits optional chaining (`a?.b`, fixed by
// an es2019 esbuild target) and `import.meta.url` (used to locate
// webgpu.wasm/naga.wasm/draco_decoder_gltf.wasm next to the running bundle,
// fixed by defining it away and replacing it with a banner computing the
// same thing from `document.currentScript.src`, non-null only while a
// classic, non-module `<script>` tag is executing - which is also how
// webpack 4's own output has to load anyway). See "webpack 4" in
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
