import { makeRenderer } from "./renderer.js";
export * from "three-core/src/Three.Core.js";
let active = false;
export const WebGLRenderer = makeRenderer(() => {
  if (active) throw Error("The native host supports one renderer at a time");
  active = true;
  const backend = globalThis.__metal;
  return {
    ...backend,
    dispose() {
      backend.dispose();
      active = false;
    },
  };
});
export { ShaderChunk } from "three-core/src/renderers/shaders/ShaderChunk.js";
