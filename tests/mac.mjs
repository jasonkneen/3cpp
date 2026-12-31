// Runs a script inside the native app without a window (Mac/Metal, or the
// GLES3 build on Linux and Windows: both answer to the "metal" condition,
// through src/mac.js), and returns what it gives to report(). Skips only
// when WEB_ONLY is set; off macOS, Linux and Windows this fails loudly if
// its own platform's binary is missing, instead of quietly doing nothing.
import { build } from "esbuild";
import { sceneImports } from "../tools/scene-aliases.mjs";
import { execFile } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { promisify } from "node:util";
export const bundling = {
  bundle: true,
  loader: {
    ".vert": "text",
    ".frag": "text",
    ".glsl": "text",
    ".ltc": "base64",
    ".png": "dataurl",
  },
  plugins: [sceneImports],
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
// Where this platform's native binary lives, once built: tools/metal.sh for
// macOS, cpp/desktop's CMake build for Linux and Windows. Both put it at the
// same dist/3cpp(.exe), so the rest of this file does not need to know which.
const binary = resolve(
  "dist/3cpp" + (process.platform === "win32" ? ".exe" : ""),
);
// `first` runs before the script's imports. `files` are put beside the app.
export async function onMac(name, contents, { first = "", files = {} } = {}) {
  if (process.env.WEB_ONLY) return;
  if (!existsSync(binary))
    throw Error(
      binary +
        " is missing: build it first (tools/metal.sh on macOS, cpp/desktop's " +
        "CMake elsewhere), or set WEB_ONLY=1 to skip native tests here.",
    );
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
  const appPath = dir + "/" + binary.slice(binary.lastIndexOf("/") + 1);
  mkdirSync(dir, { recursive: true });
  // macOS kills an app whose file was written over after it last ran.
  rmSync(appPath, { force: true });
  copyFileSync(binary, appPath);
  chmodSync(appPath, 0o755);
  copyFileSync("dist/host.js", dir + "/host.js");
  writeFileSync(dir + "/scene.js", outputFiles[0].contents);
  for (const [file, data] of Object.entries(files))
    writeFileSync(dir + "/" + file, data);
  const { stderr } = await promisify(execFile)(appPath, ["--headless"], {
    maxBuffer: 1 << 28,
    // The first launch after a shader changes waits for Apple's compiler, and
    // on a busy Mac that alone has taken over two minutes.
    timeout: 300000,
  });
  const line = stderr.split("\n").find((x) => x.startsWith("report "));
  if (!line) throw Error("The native app reported nothing\n" + stderr);
  return JSON.parse(line.slice(7));
}
