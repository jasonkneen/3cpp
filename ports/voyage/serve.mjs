import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { flight } from "./flight.mjs";
import { forestWorker } from "./worker.mjs";
const origin = "http://127.0.0.1:4774";
async function asset(path) {
  const response = await fetch(origin + path, { redirect: "error" });
  if (!response.ok) throw Error("Missing local capture " + path);
  return response.text();
}
const main = "/assets/index-B3tbtvxh.js",
  worker = "/assets/forest-worker-CXQOqSzC.js";
const files = new Map([
  [
    "/assets/programs.json",
    ["application/json", () => readFile(".local/voyage.json")],
  ],

  [worker, ["text/javascript", await forestWorker(await asset(worker))]],
  [
    "/assets/engine.wasm",
    [
      "application/wasm",
      () => readFile(new URL("../../dist/engine.wasm", import.meta.url)),
    ],
  ],
]);
createServer(async (req, res) => {
  const path = req.url.split("?")[0];
  res.setHeader("Cache-Control", "no-store");
  if (
    req.headers.host !== "127.0.0.1:5874" ||
    req.method !== "GET" ||
    !/^\/(?:index\.html|assets\/[\w.-]+)?$/.test(path)
  ) {
    res.writeHead(404).end();
    return;
  }
  try {
    if (path === main) {
      const js = await flight(await asset(main));
      res.writeHead(200, { "Content-Type": "text/javascript" }).end(js);
      return;
    }
    if (files.has(path)) {
      const [type, data] = files.get(path);
      res
        .writeHead(200, { "Content-Type": type })
        .end(typeof data === "function" ? await data() : data);
      return;
    }
    const response = await fetch(origin + path, { redirect: "error" });
    res.writeHead(response.status, {
      "Content-Type":
        response.headers.get("content-type") || "application/octet-stream",
    });
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(502).end();
  }
}).listen(5874, "127.0.0.1", () => console.log("http://127.0.0.1:5874/"));
