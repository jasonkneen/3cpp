// Three's public type/format codes are independent of the GL enum values.
// Compressed formats use the extension's own numeric constants.
import * as C from "./constants.js";
import { RGBAFormat, UnsignedByteType } from "./core.js";

const formats = new Map([
  [C.ByteType, "BYTE"], [UnsignedByteType, "UNSIGNED_BYTE"],
  [C.ShortType, "SHORT"], [C.UnsignedShortType, "UNSIGNED_SHORT"],
  [C.IntType, "INT"], [C.UnsignedIntType, "UNSIGNED_INT"],
  [C.FloatType, "FLOAT"], [C.HalfFloatType, "HALF_FLOAT"],
  [C.UnsignedShort4444Type, "UNSIGNED_SHORT_4_4_4_4"],
  [C.UnsignedShort5551Type, "UNSIGNED_SHORT_5_5_5_1"],
  [C.UnsignedInt248Type, "UNSIGNED_INT_24_8"],
  [C.UnsignedInt5999Type, "UNSIGNED_INT_5_9_9_9_REV"],
  [C.UnsignedInt101111Type, "UNSIGNED_INT_10F_11F_11F_REV"],
  [C.AlphaFormat, "ALPHA"], [C.RedFormat, "RED"], [C.RGFormat, "RG"],
  [C.RGBFormat, "RGB"], [RGBAFormat, "RGBA"], [C.DepthFormat, "DEPTH_COMPONENT"],
  [C.DepthStencilFormat, "DEPTH_STENCIL"], [C.RedIntegerFormat, "RED_INTEGER"],
  [C.RGIntegerFormat, "RG_INTEGER"], [C.RGBIntegerFormat, "RGB_INTEGER"],
  [C.RGBAIntegerFormat, "RGBA_INTEGER"],
]);

export class WebGLUtils {
  constructor(gl, extensions) {
    this.gl = gl;
    this.extensions = extensions;
  }
  convert(code, colorSpace) {
    const name = formats.get(code);
    if (name) return this.gl[name] ?? null;
    const srgb = colorSpace === "srgb";
    const has = name => !!this.extensions?.get(name);
    if (code >= 33776 && code <= 33779)
      return has("WEBGL_compressed_texture_s3tc" + (srgb ? "_srgb" : ""))
        ? code + (srgb ? 2172 : 0) : null;
    if (code >= 37808 && code <= 37821)
      return has("WEBGL_compressed_texture_astc") ? code + (srgb ? 32 : 0) : null;
    if (code >= 37488 && code <= 37497)
      return has("WEBGL_compressed_texture_etc")
        ? code + (srgb && (code === 37492 || code === 37496) ? 1 : 0) : null;
    if (code >= 35840 && code <= 35843)
      return has("WEBGL_compressed_texture_pvrtc") ? code : null;
    if (code >= 36283 && code <= 36286)
      return has("EXT_texture_compression_rgtc") ? code : null;
    if (code >= 36492 && code <= 36495)
      return has("EXT_texture_compression_bptc") ? code + (srgb && code === 36492 ? 1 : 0) : null;
    if (code === C.RGB_ETC1_Format)
      return has("WEBGL_compressed_texture_etc1") ? code : null;
    return null;
  }
}
