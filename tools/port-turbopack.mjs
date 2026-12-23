// Generates the `turbopack.resolveAlias` object for a Next.js config, mapping
// "three" and every known addon path to 3cpp.
//
// Turbopack's resolveAlias (as of Next.js 16.5.3, production builds) only
// resolves a target that is itself a bare package specifier, not an absolute
// filesystem path - aliasing to one fails the build outright with "Module not
// found", even though the path is real and require.resolve(...) finds it fine.
// And for a wildcard entry ("three/addons/*": "3cpp/addons/*"), Turbopack
// re-runs the *target* package's own exports resolution on the substituted
// value. Every real three.js addon import already ends in ".js", and 3cpp's
// own "./addons/*" export pattern appends another ".js" - so a wildcard alias
// here doubles the extension and the file is never found. Working around both:
// this lists one exact entry per known addon instead of a wildcard, with the
// target's ".js" dropped (3cpp's own export pattern adds it back once).
import { addonMap, knownMissingAddons, vendorLibs } from "./port-notes.mjs";

export function turbopackResolveAlias() {
  const resolveAlias = {
    three: "3cpp",
    "three/webgpu": "3cpp",
    "three/tsl": "3cpp/tsl",
  };
  const paths = [...Object.keys(addonMap), ...Object.keys(vendorLibs), ...knownMissingAddons];
  for (const path of paths) {
    resolveAlias[`three/addons/${path}.js`] = `3cpp/addons/${path}`;
    resolveAlias[`three/examples/jsm/${path}.js`] = `3cpp/addons/${path}`;
  }
  return resolveAlias;
}

export default turbopackResolveAlias;
