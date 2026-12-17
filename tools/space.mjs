import { build } from "esbuild";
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
};
const resolveThree = (native) => ({
  name: "space-three",
  setup(b) {
    b.onResolve({ filter: /^three$/ }, () =>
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
await build({
  entryPoints: ["../space/node_modules/three/build/three.module.js"],
  bundle: true,
  format: "esm",
  outfile: out + "/stock.js",
});
copyFileSync("../space/node_modules/three/LICENSE", out + "/stock.LICENSE");
const html = readFileSync("examples/index.html", "utf8").replace(
  "Orbital knot",
  "Space rover",
);
writeFileSync(out + "/index.html", html);
writeFileSync(
  out + "/stock.html",
  html.replace("./three.js", "./stock.js").replace("3cpp", "Three.js"),
);
if (process.platform === "darwin" && !process.env.WEB_ONLY) {
  for (const file of ["3cpp", "host.js", "shaders.metal"])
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
