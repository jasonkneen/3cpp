import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

export async function forestWorker(source) {
  const digest = createHash("sha256").update(source).digest("hex");
  if (
    digest !==
    "1618bd61200b63679461a73797c3a8981f7f8408c17f036e4281de2118b6c5b8"
  )
    throw Error("Voyage forest bundle changed. Review boundaries and aliases.");
  const marker = "let Ze=Math.PI/180;";
  const start = source.indexOf(marker);
  if (
    start < 0 ||
    source.lastIndexOf(marker) !== start ||
    !source.endsWith("})();")
  )
    throw Error("Unexpected worker wrapper");
  const code = source.slice(start, -5);
  const result = await build({
    stdin: {
      contents:
        `import {Color as Ne, Vector3 as k, Vector2 as D, Matrix4 as H, Quaternion as O} from "../../src/math.js";\n` +
        code,
      resolveDir: fileURLToPath(new URL(".", import.meta.url)),
    },
    format: "iife",
    bundle: true,
    write: false,
    minify: true,
    metafile: true,
    target: "es2022",
  });
  if (
    Object.keys(result.metafile.inputs).some((x) =>
      x.includes("node_modules/three/"),
    )
  )
    throw Error("Unexpected Three.js dependency");
  return result.outputFiles[0].text;
}
