import { createHash } from "node:crypto";
import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
export function check(source) {
  if (
    createHash("sha256").update(source).digest("hex") !==
    "b947f8ce0f362cd519acd2b549d32486eabc69c056b6db7266b5e2db75fa6443"
  )
    throw Error("Voyage changed. Review boundaries and regenerate programs.");
}
export async function flight(source) {
  check(source);
  const aliases = await readFile(
    new URL("aliases.txt", import.meta.url),
    "utf8",
  );
  const adapter = await readFile(
    new URL("adapter.txt", import.meta.url),
    "utf8",
  );
  const body =
    source.slice(
      0,
      source.indexOf("function He(e){let t=e,n=t.createNodeBuilder"),
    ) +
    adapter +
    ";var " +
    aliases +
    ";" +
    source
      .slice(1407886)
      .replace(
        "h.backend===`webgpu`&&n(navigator.userAgent)&&He(m.backend),",
        "",
      );
  const result = await build({
    stdin: {
      contents: body,
      resolveDir: fileURLToPath(new URL(".", import.meta.url)),
    },
    metafile: true,
    bundle: true,
    format: "esm",
    external: ["node:fs"],
    target: "es2022",
    write: false,
    minify: true,
  });
  if (
    Object.keys(result.metafile.inputs).some((k) =>
      /node_modules\/three/.test(k),
    ) ||
    /THREE_DEVTOOLS|THREE__|WebGPURenderer|NodeBuilder|WebGLBackend\.|THREE\.WebGLRenderer/.test(
      result.outputFiles[0].text,
    )
  )
    throw Error("Three runtime found");
  return result.outputFiles[0].text;
}
