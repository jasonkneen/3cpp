// Stages ThreeBrowser Studio's own browser preview twice: once with its three
// imports resolved to 3cpp, and once resolved to the local stock build, so the
// application itself can be compared frame for frame. Studio's sources are
// copied into dist untouched; only the page's import map changes.
import { readFileSync, writeFileSync } from "node:fs";
import { preparePages } from "../../ThreeBrowserStudio/scripts/prepare-pages.mjs";
const map = /<script type="importmap">[\s\S]*?<\/script>/;
for (const [out, imports] of [
  [
    "dist/studio/app/",
    {
      three: "../../3cpp.js",
      "three/webgpu": "../../3cpp.js",
      "three/tsl": "../../3cpp-tsl.js",
    },
  ],
  [
    "dist/studio/app-stock/",
    {
      three: "../stock/three.webgpu.js",
      "three/webgpu": "../stock/three.webgpu.js",
      "three/tsl": "../stock/three.tsl.js",
    },
  ],
]) {
  await preparePages({ outputDirectory: out, stamp: "local" });
  const page = out + "index.html";
  const html = readFileSync(page, "utf8");
  if (!map.test(html)) throw Error("Studio's page no longer has an import map");
  writeFileSync(
    page,
    html.replace(
      map,
      `<script type="importmap">${JSON.stringify({ imports })}</script>`,
    ),
  );
}
console.log(
  "Studio preview: /studio/app/ on 3cpp, /studio/app-stock/ on stock",
);
