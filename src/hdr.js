// Radiance (.hdr) texture loading. Three.js's old name for this, RGBELoader,
// is now a deprecated alias for HDRLoader (r180) - exported as both.
import { DataTextureLoader } from "./textures.js";
import { LinearFilter } from "./core.js";
import { HalfFloatType, LinearSRGBColorSpace } from "./constants.js";
import { native } from "./native.js";

function fail() {
  throw new Error("HDRLoader: bad or unsupported Radiance (.hdr) file");
}
// Finds one '\n'-terminated line starting at `at` in an ASCII header (no
// scanline bytes have reached here yet, and a header is always plain ASCII).
// Throws instead of returning past `limit` - a corrupt or missing header is
// not an open-ended file to keep scanning.
function readLine(bytes, at, limit) {
  const end = bytes.indexOf(10, at);
  if (end === -1 || end > limit) fail();
  let line = "";
  for (let i = at; i < end; i++) line += String.fromCharCode(bytes[i]);
  return [line, end + 1];
}

export class HDRLoader extends DataTextureLoader {
  type = HalfFloatType;
  setDataType(value) {
    this.type = value;
    return this;
  }
  parse(buffer) {
    const bytes = new Uint8Array(buffer),
      limit = Math.min(bytes.length, 1 << 16);
    let at, line;
    [line, at] = readLine(bytes, 0, limit);
    if (!/^#\?\S+/.test(line)) fail();
    let width = 0,
      height = 0,
      format = "",
      gamma = 1,
      exposure = 1;
    for (;;) {
      [line, at] = readLine(bytes, at, limit);
      if (line === "") break;
      if (line[0] === "#") continue;
      let m;
      if ((m = /^\s*GAMMA\s*=\s*([\d.]+)\s*$/.exec(line))) gamma = +m[1];
      else if ((m = /^\s*EXPOSURE\s*=\s*([\d.]+)\s*$/.exec(line)))
        exposure = +m[1];
      else if ((m = /^\s*FORMAT=(\S+)\s*$/.exec(line))) format = m[1];
    }
    // Only orientation real three's own HDRLoader accepts either.
    [line, at] = readLine(bytes, at, limit);
    const dims = /^\s*-Y\s+(\d+)\s+\+X\s+(\d+)\s*$/.exec(line);
    if (!dims) fail();
    height = +dims[1];
    width = +dims[2];
    if (format !== "32-bit_rle_rgbe") fail();
    if (width < 1 || height < 1 || width * height > 0x3ffffff) fail();
    const half = this.type === HalfFloatType,
      data = half
        ? new Uint16Array(width * height * 4)
        : new Float32Array(width * height * 4),
      pixels = bytes.subarray(at);
    if (
      !native.run(
        "hdrDecode",
        [pixels, pixels.length, width, height, half, data],
        1,
      )
    )
      fail();
    return {
      width,
      height,
      data,
      gamma,
      exposure,
      type: this.type,
      colorSpace: LinearSRGBColorSpace,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      generateMipmaps: false,
      flipY: true,
    };
  }
}
export class RGBELoader extends HDRLoader {}
