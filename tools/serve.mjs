import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
const files = new Map([
  ["/", "text/html"],
  ["/demo.js", "text/javascript"],
  ["/three.js", "text/javascript"],
  ["/engine.wasm", "application/wasm"],
  ["/three.LICENSE", "text/plain"],
]);
export function serve(port = 0) {
  for (const file of [
    "index.html",
    "stock.html",
    "demo.js",
    "stock.js",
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
    if (path === "/space/three.js" || path === "/space/engine.wasm")
      path = path.slice(6);
    if (path === "/favicon.ico") return res.writeHead(204).end();
    if (!files.has(path)) return res.writeHead(404).end();
    try {
      const data = await readFile(
        "dist" + (path === "/" ? "/index.html" : path),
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
