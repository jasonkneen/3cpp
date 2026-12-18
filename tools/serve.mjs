import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
const files = new Map([
  ["/", "text/html"],
  ["/demo.js", "text/javascript"],
  ["/3cpp.js", "text/javascript"],
  ["/3cpp-tsl.js", "text/javascript"],
  ["/draco_decoder_gltf.wasm", "application/wasm"],
  ["/engine.wasm", "application/wasm"],
  ["/naga.wasm", "application/wasm"],
  ["/gl-matrix.LICENSE", "text/plain"],
  ["/earcut.LICENSE", "text/plain"],
]);
export function serve(port = 0) {
  for (const set of [
    "ship_hull_used",
    "used_universe",
    "structure_metal_gritty",
    "painted_metal_light",
    "painted_metal_dark",
  ])
    for (const map of ["albedo", "normal", "orm"])
      files.set("/assets/textures/" + set + "/" + map + ".webp", "image/webp");
  for (const file of [
    "index.html",
    "play.html",
    "play.js",
    "stock.html",
    "demo.js",
    "stock.js",
    "reference.js",
    "stock.LICENSE",
  ])
    files.set(
      "/space/" + file,
      file.endsWith(".html")
        ? "text/html"
        : file.endsWith(".js")
          ? "text/javascript"
          : "text/plain",
    );
  const server = createServer(async (req, res) => {
    let path = req.url.split("?")[0];
    if (path === "/space/") path = "/space/index.html";
    if (
      path === "/space/draco_decoder_gltf.wasm" ||
      path === "/space/3cpp.js" ||
      path === "/space/engine.wasm"
    )
      path = path.slice(6);
    if (path === "/favicon.ico") return res.writeHead(204).end();
    // Studio parity fixture. Stock reference files live outside dist.
    if (path.startsWith("/studio/")) {
      let rest = path.slice(8) || "index.html";
      if (!/^[\w.\-/]+$/.test(rest) || rest.includes(".."))
        return res.writeHead(404).end();
      const file =
        rest === "stock.html"
          ? ".local/reference/studio/stock.html"
          : rest.startsWith("stock/")
            ? ".local/reference/studio/" + rest.slice(6)
            : "dist/studio/" + rest;
      try {
        const data = await readFile(file);
        const type = file.endsWith(".html")
          ? "text/html"
          : /\.m?js$/.test(file)
            ? "text/javascript"
            : file.endsWith(".json")
              ? "application/json"
              : file.endsWith(".css")
                ? "text/css"
                : file.endsWith(".svg")
                  ? "image/svg+xml"
                  : file.endsWith(".png")
                    ? "image/png"
                    : "text/plain";
        return res
          .writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" })
          .end(data);
      } catch {
        return res.writeHead(404).end("Run npm run build:studio first");
      }
    }
    if (!files.has(path)) return res.writeHead(404).end();
    try {
      const data = await readFile(
        /^\/space\/(stock\.|reference\.)/.test(path)
          ? ".local/reference/" + path.slice(7)
          : "dist" + (path === "/" ? "/index.html" : path),
      );
      res
        .writeHead(200, {
          "Content-Type": files.get(path),
          "Cache-Control": "no-store",
        })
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
