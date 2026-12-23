// OpenEXR texture loading. Only NO_COMPRESSION scanline files decode today -
// RLE/ZIP/ZIPS/PIZ/PXR24/B44/B44A/DWAA/DWAB are each a separate, much larger
// decompressor (real three's own EXRLoader.js is ~3400 lines covering all of
// them) and aren't implemented; a file using one of those fails with a clear
// message naming it, via the compression code cpp/exr.hpp's header parse
// already reports, rather than silently producing wrong pixels.
import { DataTextureLoader } from "./textures.js";
import { LinearFilter } from "./core.js";
import { HalfFloatType, LinearSRGBColorSpace } from "./constants.js";
import { native } from "./native.js";

const compressionNames = [
  "NO_COMPRESSION",
  "RLE_COMPRESSION",
  "ZIPS_COMPRESSION",
  "ZIP_COMPRESSION",
  "PIZ_COMPRESSION",
  "PXR24_COMPRESSION",
  "B44_COMPRESSION",
  "B44A_COMPRESSION",
  "DWAA_COMPRESSION",
  "DWAB_COMPRESSION",
];

export class EXRLoader extends DataTextureLoader {
  type = HalfFloatType;
  setDataType(value) {
    this.type = value;
    return this;
  }
  parse(buffer) {
    const bytes = new Uint8Array(buffer),
      dims = new Int32Array(3);
    if (!native.run("exrHeader", [bytes, bytes.length, dims], 1))
      throw new Error("EXRLoader: not a valid OpenEXR scanline file");
    const [width, height, compression] = dims;
    if (compression !== 0)
      throw new Error(
        "EXRLoader: " +
          (compressionNames[compression] ?? `compression code ${compression}`) +
          " is not supported yet (only uncompressed EXR files decode)",
      );
    const half = this.type === HalfFloatType,
      data = half
        ? new Uint16Array(width * height * 4)
        : new Float32Array(width * height * 4);
    if (!native.run("exrDecode", [bytes, bytes.length, half, data], 1))
      throw new Error("EXRLoader: corrupt scanline data");
    return {
      width,
      height,
      data,
      type: this.type,
      colorSpace: LinearSRGBColorSpace,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      generateMipmaps: false,
      flipY: true,
    };
  }
}
