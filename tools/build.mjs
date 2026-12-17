import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { resolve } from "node:path";
const run = (file) => execFileSync("bash", [file], { stdio: "inherit" });
run("tools/wasm.sh");
const bundle = { bundle: true, target: "es2022", legalComments: "eof" };
await build({
  ...bundle,
  entryPoints: ["src/index.js"],
  outfile: "dist/three.js",
  format: "esm",
});
copyFileSync("node_modules/three-core/LICENSE", "dist/three.LICENSE");
copyFileSync("examples/index.html", "dist/index.html");
const entry = process.argv[2] || "examples/demo.js";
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
    alias: { three: resolve("src/metal.js") },
  });
  run("tools/metal.sh");
}
