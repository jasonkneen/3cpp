// Generates the `turbopack.resolveAlias` object for a Next.js config, mapping
// "three" and every known addon path to 3cpp.
//
// Turbopack's resolveAlias (confirmed on Next.js 16.5.3, production builds)
// fails to resolve a target that is an absolute filesystem path - the build
// errors with "Module not found: ... aliased to server relative '<path>'
// inside of [project]/", even though the path is real and require.resolve(...)
// finds it fine everywhere else. And for a wildcard entry
// ("three/addons/*": "3cpp/addons/*"), Turbopack re-runs the *target*
// package's own exports resolution on the substituted value. Three.js addon
// imports are usually written with ".js", and 3cpp's own "./addons/*" export
// pattern appends another ".js" - so a wildcard alias on a ".js"-suffixed
// import doubles the extension and the file is never found. Working around
// both: this lists one exact entry per known addon instead of a wildcard,
// for both the ".js" and extensionless forms (unlike a real bundler resolving
// "three/addons/*" generically, Turbopack's resolveAlias has no concept of an
// unlisted addon - importing one not in this map, or not aliasing "three" at
// all and leaving a real `three` installed, builds silently against real
// three.js instead of failing loudly the way the Vite/esbuild plugins do).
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
    resolveAlias[`three/addons/${path}`] = `3cpp/addons/${path}`;
    resolveAlias[`three/examples/jsm/${path}.js`] = `3cpp/addons/${path}`;
    resolveAlias[`three/examples/jsm/${path}`] = `3cpp/addons/${path}`;
  }
  return resolveAlias;
}

export default turbopackResolveAlias;
