import { wasm } from "./native.js";
import { makeRenderer } from "./renderer.js";
import { connect } from "./webgl.js";
export * from "./core.js";
export * as TSL from "./tsl.js";
export const WebGLRenderer = makeRenderer(connect);
export { WebGPURenderer } from "#webgpu";
export * from "./constants.js";
export * from "./math-extra.js";
export * from "./spatial.js";
export * from "./animation.js";
export * from "./objects.js";
export * from "./resources.js";
export { Controls } from "./controls.js";
export { OrbitControls } from "./orbit.js";
export { MapControls } from "./map-controls.js";
export { TrackballControls } from "./trackball-controls.js";
export { FlyControls } from "./fly-controls.js";
export { FirstPersonControls } from "./first-person-controls.js";
export { PointerLockControls } from "./pointer-lock-controls.js";
export { DragControls } from "./drag-controls.js";
export { GLTFLoader } from "./gltf.js";
export { DRACOLoader } from "./draco.js";
export * from "./textures.js";
export { HDRLoader, RGBELoader } from "./hdr.js";
export { EXRLoader } from "./exr.js";
export { STLLoader } from "./stl.js";
export { STLExporter } from "./stl-exporter.js";
// Named exports take precedence over core.js's own (older, narrower)
// ImageLoader/TextureLoader/LoadingManager/DefaultLoadingManager from its
// `export *` above, with no edit to core.js itself.
export {
  Cache,
  Loader,
  LoadingManager,
  DefaultLoadingManager,
  FileLoader,
  ImageLoader,
  ImageBitmapLoader,
  TextureLoader,
  AnimationLoader,
} from "./loaders.js";
import { mergeWith } from "./weld.js";
export const mergeVertices = (geometry, tolerance = 1e-4) =>
  mergeWith(wasm, geometry, Math.max(Number.EPSILON, tolerance));
export * from "./passes.js";
export const DataUtils = {
  toHalfFloat: wasm._toHalf,
  fromHalfFloat: wasm._fromHalf,
};
export * from "./skeleton.js";
export * from "./lines.js";
export * from "./environment.js";
export * from "./effects.js";
export * from "./legacy.js";
export { toCreasedNormals } from "./buffer-geometry-utils.js";
export * from "./transform.js";
export * from "./helpers.js";
export * from "./cameras.js";
export * from "./audio.js";
export { BezierInterpolant } from "./bezier-interpolant.js";
export { MaterialLoader } from "./material-loader.js";
export * from "./extra-textures.js";
