// Native bundles resolve public subpaths to source, sharing the same heap
// as src/index.js. The browser exposes the same constructors via tsl-entry.
export * from "./tsl-scene.js";
export * as Three_TSL from "./tsl-scene.js";
export { NodeMaterial } from "./core.js";
export { QuadMesh } from "./render-pipeline.js";
export { PMREMGenerator, CubeRenderTarget } from "./resources.js";
