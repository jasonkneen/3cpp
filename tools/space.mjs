import { build } from "./independent.mjs";
import { mkdirSync, copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";
const revision = execFileSync("git", ["-C", "../space", "rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
const out = "dist/space";
mkdirSync(out, { recursive: true });
const options = {
  entryPoints: ["examples/space.js"],
  target: "es2022",
  bundle: true,
  loader: { ".glsl": "text" },
};
const resolveThree = (native) => ({
  name: "space-three",
  setup(b) {
    b.onResolve({ filter: /^three(\/.*)?$/ }, () =>
      native
        ? { path: resolve("src/metal.js") }
        : { path: "three", external: true },
    );
  },
});
await build({
  ...options,
  plugins: [resolveThree(false)],
  format: "esm",
  outfile: out + "/demo.js",
});
const html = readFileSync("examples/index.html", "utf8").replace(
  "Orbital knot",
  "Space rover",
);
writeFileSync(out + "/index.html", html);
if (process.platform === "darwin" && !process.env.WEB_ONLY) {
  for (const file of ["3cpp", "host.js"])
    copyFileSync("dist/" + file, out + "/" + file);
  await build({
    ...options,
    plugins: [resolveThree(true)],
    define: {
      "import.meta.url": JSON.stringify(
        new URL("../../space/src/pbrTextures.js", import.meta.url).href,
      ),
    },
    format: "iife",
    outfile: out + "/scene.js",
  });
}
console.log("Space source", revision);
await build({
  ...options,
  entryPoints: ["examples/play.js"],
  plugins: [resolveThree(false)],
  format: "esm",
  outfile: out + "/play.js",
});
copyFileSync("examples/play.html", out + "/play.html");
// Space resolves its PBR atlases relative to the bundled script.
for (const set of [
  "ship_hull_used",
  "used_universe",
  "structure_metal_gritty",
  "painted_metal_light",
  "painted_metal_dark",
]) {
  const dir = "assets/textures/" + set;
  mkdirSync("dist/" + dir, { recursive: true });
  for (const map of ["albedo", "normal", "orm"])
    copyFileSync(
      "../space/" + dir + "/" + map + ".webp",
      "dist/" + dir + "/" + map + ".webp",
    );
}
