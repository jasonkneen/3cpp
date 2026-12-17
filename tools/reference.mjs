// Optional ground truth. Only the comparison page uses Space's installed Three.js.
import { build } from "esbuild";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
const out = ".local/reference/";
await build({
  entryPoints: ["../space/node_modules/three/build/three.module.js"],
  bundle: true,
  format: "esm",
  outfile: out + "stock.js",
});
await build({
  entryPoints: ["examples/space.js"],
  bundle: true,
  format: "esm",
  plugins: [
    {
      name: "reference",
      setup(b) {
        b.onResolve({ filter: /^three$/ }, () => ({
          path: "three",
          external: true,
        }));
      },
    },
  ],
  outfile: out + "reference.js",
});
copyFileSync("../space/node_modules/three/LICENSE", out + "stock.LICENSE");
writeFileSync(
  out + "stock.html",
  readFileSync("dist/space/index.html", "utf8")
    .replace("./3cpp.js", "./stock.js")
    .replace("./demo.js", "./reference.js")
    .replace("3cpp |", "Three.js |"),
);
