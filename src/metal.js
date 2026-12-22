import { engine } from "./engine.js";
import { makeRenderer } from "./renderer.js";
export * from "./core.js";
Object.assign(engine, globalThis.__metal?.maths);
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
export * from "./constants.js";
export * from "./spatial.js";
export * from "./animation.js";
export * from "./objects.js";
export * from "./resources.js";
export * from "./skeleton.js";
