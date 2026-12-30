import * as C from "./constants.js";
import { RGBAFormat, UnsignedByteType } from "./render-target.js";

export const Compatibility = { TEXTURE_COMPARE:"depthTextureCompare" };
export const InterpolationSamplingMode = {
  NORMAL:"normal", CENTROID:"centroid", SAMPLE:"sample", FIRST:"first", EITHER:"either",
};
export const InterpolationSamplingType = { PERSPECTIVE:"perspective", LINEAR:"linear", FLAT:"flat" };
export const TimestampQuery = { COMPUTE:"compute", RENDER:"render" };
export const RenderObjectRefreshType = { NONE:0, SHARED:1, FULL:2 };

let consoleFunction = null;
const logged = new Set();
export const getConsoleFunction = () => consoleFunction;
export function setConsoleFunction(fn) { consoleFunction = fn; }
function send(level, message, ...args) {
  const text = "THREE." + message;
  if (consoleFunction) consoleFunction(level,text,...args);
  else console[level](text,...args);
}
export const log = (...args) => send("log",...args);
export const error = (...args) => send("error",...args);
export const warn = (...args) => send("warn",...args);
export function warnOnce(...args) {
  const key = args.join(" ");
  if (logged.has(key)) return;
  logged.add(key);
  warn(...args);
}

export { createCanvasElement, ImageUtils } from "./image-utils.js";

const astc = [[4,4],[5,4],[5,5],[6,5],[6,6],[8,5],[8,6],[8,8],[10,5],[10,6],
  [10,8],[10,10],[12,10],[12,12]];
const smallBlocks = new Set([
  C.RGB_S3TC_DXT1_Format,C.RGBA_S3TC_DXT1_Format,C.RGB_ETC1_Format,C.RGB_ETC2_Format,
  C.R11_EAC_Format,C.SIGNED_R11_EAC_Format,C.RED_RGTC1_Format,C.SIGNED_RED_RGTC1_Format,
]);
const largeBlocks = new Set([
  C.RGBA_S3TC_DXT3_Format,C.RGBA_S3TC_DXT5_Format,C.RGBA_ETC2_EAC_Format,
  C.RG11_EAC_Format,C.SIGNED_RG11_EAC_Format,C.RED_GREEN_RGTC2_Format,
  C.SIGNED_RED_GREEN_RGTC2_Format,C.RGBA_BPTC_Format,C.RGB_BPTC_SIGNED_Format,C.RGB_BPTC_UNSIGNED_Format,
]);
const channels = new Map([
  [C.AlphaFormat,1],[C.RedFormat,1],[C.RedIntegerFormat,1],[C.RGFormat,2],[C.RGIntegerFormat,2],
  [C.RGBFormat,3],[C.RGBIntegerFormat,3],[RGBAFormat,4],[C.RGBAIntegerFormat,4],
]);
function fit(texture, aspect, pick) {
  const {width,height} = texture.image;
  const scale = aspect*height/width;
  const x = pick(1,scale), y = pick(1,1/scale);
  texture.repeat.set(x,y);
  texture.offset.set((1-x)/2,(1-y)/2);
  return texture;
}
export class TextureUtils {
  static contain(texture, aspect) { return fit(texture,aspect,Math.max); }
  static cover(texture, aspect) { return fit(texture,aspect,Math.min); }
  static fill(texture) {
    texture.offset.set(0,0);
    texture.repeat.set(1,1);
    return texture;
  }
  static getByteLength(width,height,format,type) {
    const block = astc[format - C.RGBA_ASTC_4x4_Format];
    if (block) return 16 * Math.ceil(width/block[0]) * Math.ceil(height/block[1]);
    if (smallBlocks.has(format) || largeBlocks.has(format))
      return Math.ceil(width/4) * Math.ceil(height/4) * (smallBlocks.has(format) ? 8 : 16);
    if (format === C.RGBA_PVRTC_2BPPV1_Format || format === C.RGB_PVRTC_2BPPV1_Format)
      return Math.max(16,width)*Math.max(8,height)/4;
    if (format === C.RGBA_PVRTC_4BPPV1_Format || format === C.RGB_PVRTC_4BPPV1_Format)
      return Math.max(8,width)*Math.max(8,height)/2;
    const depth = channels.get(format);
    if (!depth) throw Error("Unsupported texture format " + format);
    const pixels = width*height;
    switch (type) {
      case C.UnsignedShort4444Type:
      case C.UnsignedShort5551Type: return pixels*2;
      case C.UnsignedInt101111Type:
      case C.UnsignedInt5999Type: return pixels*4;
      case C.ByteType:
      case UnsignedByteType: return pixels*depth;
      case C.ShortType:
      case C.UnsignedShortType:
      case C.HalfFloatType: return pixels*depth*2;
      case C.IntType:
      case C.UnsignedIntType:
      case C.FloatType: return pixels*depth*4;
      default: throw Error("Unsupported texture type " + type);
    }
  }
}
