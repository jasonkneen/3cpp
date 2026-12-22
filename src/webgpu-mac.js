// The Mac app draws everything with Metal, whichever renderer a scene asks for.
import { makeRenderer, webgpu } from "./renderer.js";
import { connect } from "./webgl.js";
export const WebGPURenderer = webgpu(makeRenderer(connect));
