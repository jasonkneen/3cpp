// Builds the ThreeBrowser Studio parity fixture from the sibling checkout.
// Only the optional stock page uses the sibling Three.js build as ground truth.
import { build } from "./independent.mjs";
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
const studio = "../ThreeBrowserStudio/";
const scenes = studio + "templates/starter-project/scenes/";
const out = "dist/studio/";
mkdirSync(out + "scenes", { recursive: true });
await build({
  entryPoints: ["examples/studio.js"],
  bundle: true,
  target: "es2022",
  format: "esm",
  external: ["studio-backend"],
  outfile: out + "fixture.js",
});
export const packs = readdirSync(scenes)
  .filter((f) => f.startsWith("three-studio-") && f.endsWith(".json"))
  .map((f) => f.slice(13, -5));
for (const name of packs)
  copyFileSync(scenes + "three-studio-" + name + ".json", out + "scenes/" + name + ".json");
const page = (title, imports) => `<!doctype html>
<meta charset="utf-8" />
<title>${title} | Studio fixture</title>
<style>
  body { margin: 0; background: #000; }
  canvas { display: block; width: 960px; height: 640px; }
</style>
<script type="importmap">
  ${JSON.stringify({ imports })}
</script>
<script type="module" src="./fixture.js"></script>
`;
writeFileSync(
  out + "backend-3cpp.js",
  `import * as THREE from "three";
import * as TSL from "three/tsl";
export { THREE, TSL };
export const label = "3cpp";
export const createRenderer = async () => new THREE.WebGLRenderer({ antialias: false });
`,
);
writeFileSync(
  out + "index.html",
  page("3cpp", {
    three: "../3cpp.js",
    "three/tsl": "../3cpp-tsl.js",
    "studio-backend": "./backend-3cpp.js",
  }),
);
const reference = "../three.js/build/";
if (existsSync(reference + "three.webgpu.js")) {
  const ref = ".local/reference/studio/";
  mkdirSync(ref, { recursive: true });
  for (const file of ["three.core.js", "three.webgpu.js", "three.tsl.js"])
    copyFileSync(reference + file, ref + file);
  copyFileSync("../three.js/LICENSE", ref + "three.LICENSE");
  writeFileSync(
    ref + "backend-stock.js",
    `import * as THREE from "three/webgpu";
import * as TSL from "three/tsl";
export { THREE, TSL };
export const label = "Three.js";
export const createRenderer = async () => {
  const renderer = new THREE.WebGPURenderer({ antialias: false });
  await renderer.init();
  return renderer;
};
`,
  );
  writeFileSync(
    ref + "stock.html",
    page("Three.js", {
      three: "./stock/three.webgpu.js",
      "three/webgpu": "./stock/three.webgpu.js",
      "three/tsl": "./stock/three.tsl.js",
      "studio-backend": "./stock/backend-stock.js",
    }),
  );
}
