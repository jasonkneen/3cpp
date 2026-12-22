// The Mac app draws everything with Metal, whichever renderer a scene asks for.
import { HalfFloatType } from "./constants.js";
import { makeRenderer, webgpu } from "./renderer.js";
import { connect } from "./webgl.js";
export class WebGPURenderer extends webgpu(makeRenderer(connect)) {
  async readRenderTargetPixelsAsync(target, x, y, width, height) {
    const half = target.texture.type === HalfFloatType,
      row = 4 * width,
      up = new (half ? Uint16Array : Uint8Array)(row * height),
      out = up.slice();
    this.readRenderTargetPixels(
      target,
      x,
      target.height - y - height,
      width,
      height,
      up,
    );
    for (let i = 0; i < height; i++)
      out.set(up.subarray(row * i, row * (i + 1)), row * (height - 1 - i));
    return out;
  }
}
