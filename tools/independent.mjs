import { build as bundle } from "esbuild";
import { readFileSync } from "node:fs";

// A bare "three" is the public import-map key. Resolving it to the upstream
// package, directly or via an addon, would defeat this project's purpose.
export async function build(options) {
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
  for (const [name, pkg] of Object.entries(lock.packages)) {
    if (name.endsWith("/three") || pkg.name === "three")
      throw Error("Unexpected Three.js installation: " + name);
  }
  const { metafile, outputFiles } = await bundle({ ...options, metafile: true });
  for (const input of Object.keys(metafile.inputs)) {
    if (/node_modules\/(three|three-core)\//.test(input))
      throw Error("Unexpected Three.js input: " + input);
  }
  return outputFiles;
}
