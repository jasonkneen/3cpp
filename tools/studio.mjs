// Builds the ThreeBrowser Studio parity fixture from the sibling checkout.
// Only the optional stock page uses the sibling Three.js build as ground truth.
import { build } from "./independent.mjs";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { catalogPacks, featurePacks } from "./studio-catalog.mjs";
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
  copyFileSync(
    scenes + "three-studio-" + name + ".json",
    out + "scenes/" + name + ".json",
  );
const template = JSON.parse(
  readFileSync(scenes + "three-studio-" + packs[0] + ".json", "utf8"),
);
for (const [name, pack] of Object.entries(featurePacks(template))) {
  packs.push(name);
  writeFileSync(out + "scenes/" + name + ".json", JSON.stringify(pack));
}
const catalog = catalogPacks(template);
catalog.packs.forEach((pack, i) => {
  const name = "catalog-" + String(i).padStart(2, "0");
  packs.push(name);
  writeFileSync(out + "scenes/" + name + ".json", JSON.stringify(pack));
});
writeFileSync(out + "catalog-skipped.txt", catalog.skipped.join("\n") + "\n");
console.log(
  "Shader catalogue:",
  catalog.count,
  "node modes in",
  catalog.packs.length,
  "packs,",
  catalog.skipped.length,
  "not compiled by Studio",
);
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
// ?aa draws antialiased, as Studio's own viewport does.
const antialias = new URLSearchParams(location.search).has("aa");
export const createRenderer = async () => new THREE.WebGLRenderer({ antialias });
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
writeFileSync(
  out + "backend-3cpp-webgpu.js",
  `import * as THREE from "three";
import * as TSL from "three/tsl";
export { THREE, TSL };
export const label = "3cpp WebGPU";
const antialias = new URLSearchParams(location.search).has("aa");
export const createRenderer = async () => {
  const renderer = new THREE.WebGPURenderer({ antialias });
  await renderer.init();
  return renderer;
};
`,
);
writeFileSync(
  out + "webgpu.html",
  page("3cpp WebGPU", {
    three: "../3cpp.js",
    "three/tsl": "../3cpp-tsl.js",
    "studio-backend": "./backend-3cpp-webgpu.js",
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
const antialias = new URLSearchParams(location.search).has("aa");
export const createRenderer = async () => {
  const renderer = new THREE.WebGPURenderer({ antialias });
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
