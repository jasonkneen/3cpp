// HDRLoader (Radiance .hdr) decoding: the RLE scanline path, the old-style
// flat fallback, and that malformed/hostile input is rejected rather than
// read out of bounds.
import "./engine.mjs";
import assert from "node:assert/strict";
import { HDRLoader, RGBELoader } from "../src/hdr.js";
import { FloatType, HalfFloatType } from "../src/constants.js";
import { wasm } from "../src/native.js";

// One literal-run RLE scanline: [2,2,hi,lo, count,bytes..., ...] x4 channels.
function scanline(w, r, g, b, e) {
  const bytes = [2, 2, w >> 8, w & 0xff];
  for (const channel of [r, g, b, e]) {
    bytes.push(w);
    for (let i = 0; i < w; i++) bytes.push(channel);
  }
  return bytes;
}
function hdrFile(w, h, rows, extra = "") {
  const header =
    `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n${extra}\n-Y ${h} +X ${w}\n`;
  const bytes = [...header].map((c) => c.charCodeAt(0));
  for (const row of rows) bytes.push(...row);
  return new Uint8Array(bytes).buffer;
}

// Two-row, ten-wide file: row 0 solid red (scaled by exponent 128 to exactly
// 1.0), row 1 solid green - exercises the RLE literal-run path.
{
  const w = 10,
    h = 2,
    buffer = hdrFile(w, h, [
      scanline(w, 255, 0, 0, 128),
      scanline(w, 0, 255, 0, 128),
    ]),
    loader = new HDRLoader().setDataType(FloatType),
    { width, height, data, flipY, colorSpace } = loader.parse(buffer);
  assert.equal(width, w);
  assert.equal(height, h);
  assert.equal(flipY, true);
  assert.equal(colorSpace, "srgb-linear");
  assert.equal(data.length, w * h * 4);
  // Row 0 (file order, before any flipY applied at upload time) is red.
  assert.deepEqual([...data.slice(0, 4)], [1, 0, 0, 1]);
  // Row 1 is green.
  assert.deepEqual([...data.slice(w * 4, w * 4 + 4)], [0, 1, 0, 1]);
  // RGBELoader is HDRLoader's old name, same decode.
  const again = new RGBELoader().setDataType(FloatType).parse(buffer);
  assert.deepEqual([...again.data], [...data]);
}

// Default type is HalfFloatType; GAMMA/EXPOSURE header fields and comments
// are parsed, and the half-float output round-trips through DataUtils.
{
  const w = 8,
    h = 1,
    buffer = hdrFile(
      w,
      h,
      [scanline(w, 128, 64, 32, 129)],
      "#a comment\nGAMMA=2.2\nEXPOSURE=0.5\n",
    ),
    { data, gamma, exposure, type } = new HDRLoader().parse(buffer);
  assert.equal(gamma, 2.2);
  assert.equal(exposure, 0.5);
  assert.equal(type, HalfFloatType);
  const scale = 2 ** (129 - 128) / 255,
    r = wasm._fromHalf(data[0]);
  assert.ok(Math.abs(r - 128 * scale) < 1e-3);
}

// Old-style (non-RLE) flat file: exactly w*h RGBE quads with no scanline
// framing. width=4 is under the RLE minimum of 8, so the flat path is the
// only one a decoder for it can take.
{
  const w = 4,
    h = 1,
    quad = [10, 20, 30, 128],
    buffer = hdrFile(w, h, [Array(w * h).fill(quad).flat()]),
    { data } = new HDRLoader().setDataType(FloatType).parse(buffer);
  const scale = 2 ** (128 - 128) / 255,
    got = [...data.slice(0, 4)],
    want = [10 * scale, 20 * scale, 30 * scale, 1];
  got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 1e-6));
}

// Hostile/malformed input: every one of these must throw, never read past
// the buffer or silently produce wrong output.
{
  const w = 10,
    h = 2,
    good = () => hdrFile(w, h, [scanline(w, 1, 2, 3, 128), scanline(w, 1, 2, 3, 128)]);
  const throws = (mutate, why) => {
    const bytes = new Uint8Array(good());
    mutate(bytes);
    assert.throws(() => new HDRLoader().parse(bytes.buffer), why);
  };
  // No magic token.
  throws((b) => (b[0] = 88), "missing #? magic");
  // Missing FORMAT line: drop everything after the second newline.
  {
    const bytes = new Uint8Array(good());
    const text = Buffer.from(bytes).toString("latin1");
    const headerEnd = text.indexOf("\n\n");
    const truncated = Buffer.from(
      text.slice(0, headerEnd + 1) + text.slice(headerEnd + 2),
      "latin1",
    );
    assert.throws(() => new HDRLoader().parse(truncated.buffer.slice(0, truncated.length)));
  }
  // Truncated mid-scanline (cuts off before the second scanline finishes).
  {
    const bytes = new Uint8Array(good());
    const short = bytes.slice(0, bytes.length - 5);
    assert.throws(() => new HDRLoader().parse(short.buffer));
  }
  // Corrupt scanline width marker (says width 9999, doesn't match header's 10).
  throws((b) => {
    const text = Buffer.from(b).toString("latin1"),
      at = text.indexOf("\n\n") + 2 + `-Y ${h} +X ${w}\n`.length;
    b[at + 2] = 9999 >> 8;
    b[at + 3] = 9999 & 0xff;
  }, "scanline width mismatch");
  // A run/literal count of 0, which three's own decoder also rejects.
  throws((b) => {
    const text = Buffer.from(b).toString("latin1"),
      at = text.indexOf("\n\n") + 2 + `-Y ${h} +X ${w}\n`.length;
    b[at + 4] = 0;
  }, "zero-length run");
}
console.log("hdr: ok");
