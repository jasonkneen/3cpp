import { build } from "./independent.mjs";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import demos from "../examples/demos.mjs";
import { sceneImports } from "./scene-aliases.mjs";
const run = (file) => execFileSync("bash", [file], { stdio: "inherit" });
run("tools/wasm.sh");
run("tools/naga.sh");
const bundle = {
  bundle: true,
  target: "es2022",
  legalComments: "eof",
  loader: {
    ".vert": "text",
    ".frag": "text",
    ".glsl": "text",
    ".ltc": "base64",
    ".png": "dataurl",
  },
};
// Compile the worker separately, then embed the closed script. Using
// Function.toString() at runtime breaks when minifiers inject helper calls.
const [dracoWorker]=await build({
  ...bundle,entryPoints:["src/draco-worker.js"],format:"iife",write:false,minify:true,
});
await build({
  ...bundle,
  define:{__CPP3_DRACO_WORKER__:JSON.stringify(dracoWorker.text)},
  external: ["node:fs"],
  entryPoints: ["src/index.js"],
  outfile: "dist/3cpp.js",
  format: "esm",
});
// Keep the graph-only entry independent of the WASM engine.
await build({
  ...bundle,
  entryPoints: ["src/tsl.js"],
  outfile: "dist/3cpp-tsl-graph.js",
  format: "esm",
});
await import("./tsl-entry.mjs");
// Keep the normal build usable from a fresh checkout. Applications import
// the loaders through dist/addons, including the decoder configuration.
for (const file of ["tools/port-addons.mjs","tools/port-libs.mjs"])
  execFileSync(process.execPath,[file],{stdio:"inherit"});
copyFileSync("THREE-LICENSE", "dist/THREE-LICENSE");
copyFileSync("tools/licenses/ltc.LICENSE", "dist/ltc.LICENSE");
copyFileSync("node_modules/gl-matrix/LICENSE.md", "dist/gl-matrix.LICENSE");
copyFileSync("cpp/earcut.LICENSE", "dist/earcut.LICENSE");
// Draco's decoder (cpp/draco/) links straight into the native apps;
// tools/wasm.sh already wrote the browser's own separate build of the same
// source to dist/draco_decoder_gltf.wasm, kept at draco3dgltf's old name
// for the existing tooling below.
copyFileSync("cpp/draco.LICENSE", "dist/draco.LICENSE");
copyFileSync("cpp/draco.AUTHORS", "dist/draco.AUTHORS");
mkdirSync("dist/demos", { recursive: true });
writeFileSync(
  "dist/index.html",
  readFileSync("examples/index.html", "utf8").replace(
    "{{demos}}",
    demos
      .map(
        ({ name, title, about }) =>
          `<li><a href="/demos/${name}.html"><img src="/demos/${name}.jpg" alt="" width="1280" height="800" /><h2>${title}</h2><p>${about}</p></a></li>`,
      )
      .join("\n"),
  ),
);
copyFileSync("examples/scene.html", "dist/scene.html");
const template = readFileSync("examples/demo.html", "utf8");
for (const demo of demos) {
  writeFileSync(
    "dist/demos/" + demo.name + ".html",
    template.replace(/{{(\w+)}}/g, (_, key) => demo[key]),
  );
  copyFileSync(
    "examples/demos/" + demo.name + ".jpg",
    "dist/demos/" + demo.name + ".jpg",
  );
}
await build({
  ...bundle,
  entryPoints: demos.map((demo) => "examples/demos/" + demo.name + ".js"),
  outdir: "dist/demos",
  format: "esm",
  external: ["three"],
});
const entry = process.argv[2] || "tests/parity-scene.js";
await build({
  ...bundle,
  entryPoints: [entry],
  outfile: "dist/demo.js",
  format: "esm",
  external: ["three"],
});
if (process.platform === "darwin" && !process.env.WEB_ONLY) {
  await build({
    ...bundle,
    entryPoints: [entry],
    outfile: "dist/scene.js",
    format: "iife",
    plugins: [sceneImports],
    conditions: ["metal"],
    define: { "import.meta.url": "document.baseURI" },
    external: ["node:fs"],
  });
  run("tools/metal.sh");
}
