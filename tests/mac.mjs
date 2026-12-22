// Runs a script inside the Mac app without a window, and returns what it gives
// to report(). Returns nothing where there is no Mac app to run.
import { build } from "esbuild";
import { execFile } from "node:child_process";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { promisify } from "node:util";
export const bundling = {
  bundle: true,
  loader: {
    ".vert": "text",
    ".frag": "text",
    ".glsl": "text",
    ".png": "dataurl",
  },
  alias: { three: resolve("src/index.js") },
  conditions: ["metal"],
  define: { "import.meta.url": "document.baseURI" },
  external: ["node:fs"],
  logLevel: "error",
};
// The canvas as bytes, top row first, for a script to include.
export const grab = `const grab = (r, w, h = w) => {
  const up = r.backend.read(0, 0, w, h), row = 4 * w, out = [];
  for (let y = h; y--;) out.push(...up.subarray(y * row, (y + 1) * row));
  return out;
};`;
// `first` runs before the script's imports. `files` are put beside the app.
export async function onMac(name, contents, { first = "", files = {} } = {}) {
  if (process.platform !== "darwin" || process.env.WEB_ONLY) return;
  const { outputFiles } = await build({
    ...bundling,
    stdin: {
      resolveDir: process.cwd(),
      contents:
        contents +
        '\nfunction report(value){print("report "+JSON.stringify(value));close();}',
    },
    write: false,
    target: "es2022",
    format: "iife",
    banner: { js: first },
  });
  // The app reads its scripts from the folder it is in.
  const dir = resolve("dist/test/mac-" + name);
  mkdirSync(dir, { recursive: true });
  copyFileSync("dist/3cpp", dir + "/3cpp");
  copyFileSync("dist/host.js", dir + "/host.js");
  writeFileSync(dir + "/scene.js", outputFiles[0].contents);
  for (const [file, data] of Object.entries(files))
    writeFileSync(dir + "/" + file, data);
  const { stderr } = await promisify(execFile)(dir + "/3cpp", ["--headless"], {
    maxBuffer: 1 << 28,
    // The first launch after a shader changes waits for Apple's compiler.
    timeout: 120000,
  });
  const line = stderr.split("\n").find((x) => x.startsWith("report "));
  if (!line) throw Error("The Mac app reported nothing\n" + stderr);
  return JSON.parse(line.slice(7));
}
