// EXRLoader (OpenEXR): header/attribute-list parsing, the uncompressed
// scanline path, alphabetical channel ordering, both line orders, and that
// malformed or unsupported (compressed) input is rejected cleanly.
import "./engine.mjs";
import assert from "node:assert/strict";
import { EXRLoader } from "../src/exr.js";
import { FloatType, HalfFloatType } from "../src/constants.js";

function cstr(s) {
  return [...s].map((c) => c.charCodeAt(0)).concat(0);
}
function i32(n) {
  const b = Buffer.alloc(4);
  b.writeInt32LE(n);
  return [...b];
}
function f32(n) {
  const b = Buffer.alloc(4);
  b.writeFloatLE(n);
  return [...b];
}
function f16(n) {
  // Exact half-float encoding for the small integer/fraction values the
  // tests use (no rounding needed at this precision).
  if (n === 0) return [0, 0];
  const sign = n < 0 ? 0x8000 : 0,
    a = Math.abs(n);
  let exp = Math.floor(Math.log2(a)),
    mant = Math.round((a / 2 ** exp - 1) * 1024);
  if (mant === 1024) {
    mant = 0;
    exp++;
  }
  const bits = sign | ((exp + 15) << 10) | mant,
    b = Buffer.alloc(2);
  b.writeUInt16LE(bits);
  return [...b];
}
function channel(name, pixelType) {
  return [...cstr(name), ...i32(pixelType), 0, 0, 0, 0, ...i32(1), ...i32(1)];
}
function attr(name, type, valueBytes) {
  return [...cstr(name), ...cstr(type), ...i32(valueBytes.length), ...valueBytes];
}
// Builds a minimal uncompressed scanline EXR: channels (alphabetical order
// forced to match real files), compression=0, a dataWindow of w x h, and
// scanline chunks in whatever `rows` gives (each entry is {y, perChannel}
// where perChannel maps each channel name to an array of `w` values).
function exrFile(w, h, channels, rows, lineOrder = 0) {
  const chlist = [];
  // Real OpenEXR channel lists are alphabetical in the file too.
  for (const [name, type] of [...channels].sort(([a], [b]) => (a < b ? -1 : 1)))
    chlist.push(...channel(name, type));
  chlist.push(0);
  const bytes = [
    ...i32(20000630),
    ...i32(2),
    ...attr("channels", "chlist", chlist),
    ...attr("compression", "compression", [0]),
    ...attr("dataWindow", "box2i", [...i32(0), ...i32(0), ...i32(w - 1), ...i32(h - 1)]),
    ...attr("lineOrder", "lineOrder", [lineOrder]),
    0, // end of header
  ];
  const sorted = [...channels].sort(([a], [b]) => (a < b ? -1 : 1));
  for (const row of rows) {
    const chunk = [];
    for (const [name, type] of sorted)
      for (const v of row.perChannel[name])
        chunk.push(...(type === 1 ? f16(v) : f32(v)));
    bytes.push(...i32(row.y), ...i32(chunk.length), ...chunk);
  }
  return new Uint8Array(bytes).buffer;
}

// 3-wide, 2-tall, R and G as HALF, increasing line order.
{
  const w = 3,
    h = 2,
    buffer = exrFile(
      w,
      h,
      [
        ["R", 1],
        ["G", 1],
      ],
      [
        { y: 0, perChannel: { R: [1, 0.5, 0.25], G: [0, 0, 0] } },
        { y: 1, perChannel: { R: [0, 0, 0], G: [1, 1, 1] } },
      ],
    ),
    { width, height, data, flipY, colorSpace, type } = new EXRLoader()
      .setDataType(FloatType)
      .parse(buffer);
  assert.equal(width, w);
  assert.equal(height, h);
  assert.equal(flipY, true);
  assert.equal(colorSpace, "srgb-linear");
  assert.equal(type, FloatType);
  // Row 0: R channel, B defaults to 0, A defaults to 1.
  const close = (a, b) => Math.abs(a - b) < 1e-3;
  assert.ok(close(data[0], 1) && close(data[1], 0) && close(data[2], 0) && close(data[3], 1));
  assert.ok(close(data[4], 0.5));
  // Row 1: G channel is 1.
  assert.ok(close(data[w * 4 + 1], 1));
}

// Same file but with decreasing line order (chunk 0 is the bottom row) -
// each chunk names its own y, so the decoded row order must still come out
// top-first regardless.
{
  const w = 2,
    h = 2,
    buffer = exrFile(
      w,
      h,
      [["R", 2]],
      [
        { y: 1, perChannel: { R: [9, 9] } },
        { y: 0, perChannel: { R: [3, 3] } },
      ],
      1,
    ),
    { data } = new EXRLoader().setDataType(FloatType).parse(buffer);
  assert.equal(data[0], 3);
  assert.equal(data[w * 4], 9);
}

// Default type is HalfFloatType.
{
  const buffer = exrFile(2, 1, [["R", 1]], [{ y: 0, perChannel: { R: [1, 1] } }]);
  assert.equal(new EXRLoader().parse(buffer).type, HalfFloatType);
}

// A compressed (here: ZIP, code 3) file is rejected with a message naming
// the compression, not silently decoded wrong.
{
  const bytes = new Uint8Array(
    exrFile(2, 1, [["R", 1]], [{ y: 0, perChannel: { R: [1, 1] } }]),
  );
  // Patch the compression byte (the attribute value right after its
  // "compression\0compression\0" + 4-byte size header).
  const text = Buffer.from(bytes).toString("latin1"),
    at = text.indexOf("compression\0compression\0") + "compression\0compression\0".length + 4;
  bytes[at] = 3;
  assert.throws(
    () => new EXRLoader().parse(bytes.buffer),
    /ZIP_COMPRESSION/,
  );
}

// Hostile input: bad magic, tiled flag set, and a chunk claiming a dataSize
// that doesn't match its channels must all throw rather than read oob.
{
  const good = () => new Uint8Array(exrFile(4, 2, [["R", 2]], [
    { y: 0, perChannel: { R: [1, 1, 1, 1] } },
    { y: 1, perChannel: { R: [1, 1, 1, 1] } },
  ]));
  assert.throws(() => {
    const b = good();
    b[0] = 0;
    new EXRLoader().parse(b.buffer);
  });
  assert.throws(() => {
    const b = good();
    // version field is right after the 4-byte magic; set the tiled bit (0x200).
    b[4] |= 0x00;
    b[5] |= 0x02;
    new EXRLoader().parse(b.buffer);
  });
  assert.throws(() => {
    const b = good();
    const short = b.slice(0, b.length - 3);
    new EXRLoader().parse(short.buffer);
  });
}
console.log("exr: ok");
