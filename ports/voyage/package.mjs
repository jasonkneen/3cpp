import { flight } from "./flight.mjs";
import { forestWorker } from "./worker.mjs";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
const root = ".local/voyage-release/",
  sha = (b) => createHash("sha256").update(b).digest("hex");
const inputs = {},
  outputs = {};
await mkdir(root + "assets", { recursive: true });
async function emit(file, bytes) {
  outputs[file] = sha(bytes);
  await writeFile(root + file, bytes);
}
for (const [file, patch] of [
  ["assets/index-B3tbtvxh.js", flight],
  ["assets/forest-worker-CXQOqSzC.js", forestWorker],
]) {
  const res = await fetch("http://127.0.0.1:4774/" + file, {
    redirect: "error",
  });
  if (!res.ok) throw Error(file);
  const source = await res.text();
  inputs[file] = sha(source);
  const out = await patch(source);
  if (
    /sourceMappingURL|__THREE__|THREE_DEVTOOLS|node_modules\/three\//.test(out)
  )
    throw Error("Unapproved runtime");
  await emit(file, out);
}
const programs = JSON.parse(await readFile(".local/voyage.json"));
for (const k of [
  "kernel326852",
  "kernel226986",
  "present",
  ...Array.from({ length: 39 }, (_, i) => "Gy" + (i + 1)),
])
  if (!programs[k]?.vs) throw Error("Missing " + k);
await emit("assets/programs.json", JSON.stringify(programs));
await emit("assets/engine.wasm", await readFile("dist/engine.wasm"));
await writeFile(
  root + "receipt.json",
  JSON.stringify({ recipe: "voyage-3cpp@1", inputs, outputs }, null, 2),
);
