import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { addonMap, knownMissingAddons, vendorLibs } from "./port-notes.mjs";
const js = "text/javascript",
  html = "text/html",
  wasm = "application/wasm",
  text = "text/plain";
const files = new Map([
  ["/index.html", html],
  ["/scene.html", html],
  ["/demo.js", js],
  ["/3cpp.js", js],
  ["/3cpp-tsl.js", js],
  ["/3cpp-tsl-graph.js", js],
  ["/draco_decoder_gltf.wasm", wasm],
  ["/webgpu.wasm", wasm],
  ["/naga.wasm", wasm],
  ["/gl-matrix.LICENSE", text],
  ["/earcut.LICENSE", text],
]);
for (const name of [...Object.keys(addonMap),...Object.keys(vendorLibs),...knownMissingAddons])
  files.set("/addons/"+name+".js",js);
const types = { html, js, jpg: "image/jpeg" };
export function serve(port = 0) {
  const server = createServer(async (req, res) => {
    let path = req.url.split("?")[0];
    if (path === "/") path = "/index.html";
    if (path === "/favicon.ico") return res.writeHead(204).end();
    // Flat names only, so a request cannot leave dist/demos.
    const demo = path.match(/^\/demos\/[\w-]+\.(html|js|jpg)$/);
    const type = files.get(path) ?? (demo && types[demo[1]]);
    if (!type) return res.writeHead(404).end();
    try {
      const data = await readFile("dist" + path);
      res
        .writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" })
        .end(data);
    } catch {
      res.writeHead(500).end("Run npm run build first");
    }
  });
  return server.listen(port, "127.0.0.1", () =>
    console.log("http://127.0.0.1:" + server.address().port + "/"),
  );
}
if (import.meta.url === pathToFileURL(process.argv[1]).href)
  serve(Number(process.env.PORT || 5830));
