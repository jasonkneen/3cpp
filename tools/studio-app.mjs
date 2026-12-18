// Stages ThreeBrowser Studio's own browser preview with its three imports
// resolved to 3cpp, so the application itself runs on this renderer. Studio's
// sources are copied into dist untouched; only the page's import map changes.
import { readFileSync, writeFileSync } from "node:fs";
import { preparePages } from "../../ThreeBrowserStudio/scripts/prepare-pages.mjs";
const out = "dist/studio/app/";
await preparePages({ outputDirectory: out });
const page = out + "index.html";
const html = readFileSync(page, "utf8");
const map = /<script type="importmap">[\s\S]*?<\/script>/;
if (!map.test(html)) throw Error("Studio's page no longer has an import map");
writeFileSync(
  page,
  html.replace(
    map,
    `<script type="importmap">${JSON.stringify({
      imports: {
        three: "../../3cpp.js",
        "three/webgpu": "../../3cpp.js",
        "three/tsl": "../../3cpp-tsl.js",
      },
    })}</script>`,
  ),
);
console.log("Studio preview on 3cpp: /studio/app/index.html");
