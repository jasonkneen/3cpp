import { RGBAFormat, UnsignedByteType } from "./render-target.js";
import { HalfFloatType, FloatType, RedFormat } from "./constants.js";

// Keep the GLSL image qualifier and WebGPU storageImage format in lockstep.
export const storageFormats = ["rgba8", "rgba16f", "rgba32f", "r32f"];
export function storageFormat(t) {
  if (t.type === FloatType && t.format === RedFormat) return 3;
  if (t.format === RGBAFormat) {
    if (t.type === UnsignedByteType) return 0;
    if (t.type === HalfFloatType) return 1;
    if (t.type === FloatType) return 2;
  }
  throw Error("Unsupported storage image format " + t.format + ", type " + t.type);
}
