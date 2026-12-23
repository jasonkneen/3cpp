// Replaces the base64 text of the engine inside dist/engine.mjs with one that
// compresses better. Base64 splits bytes across characters, which hides
// repeats from gzip and Brotli. Here every byte has its own text: one
// character for the commonest, two for the rest. Plain ASCII, so it survives
// any bundler and any page encoding.
import { readFileSync, writeFileSync } from "node:fs";
const file = process.argv[2];
const code = readFileSync(file, "utf8");
const call = code.match(/base64Decode\("([A-Za-z0-9+/=]{1000,})"\)/);
if (!call) throw Error(`${file}: the embedded engine was not found`);
const wasm = Buffer.from(call[1], "base64");
// No quotes, backslash, $ or <: nothing in any kind of string needs escaping.
const letters = Array.from({ length: 94 }, (_, i) =>
  String.fromCharCode(33 + i),
)
  .filter((c) => !"\"'`\\$<".includes(c))
  .join("");
const single = letters.length - 2; // the last two start a pair
const count = new Array(256).fill(0);
for (const byte of wasm) count[byte]++;
const order = [...count.keys()].sort((a, b) => count[b] - count[a] || a - b);
const text = new Array(256);
order.forEach((byte, i) => {
  const pair = i - single;
  text[byte] =
    pair < 0
      ? letters[i]
      : letters[single + Math.floor(pair / letters.length)] +
        letters[pair % letters.length];
});
const packed = Array.from(wasm, (byte) => text[byte]).join("");
function unpack(letters, order, size, text) {
  const at = new Uint8Array(128),
    out = new Uint8Array(size),
    single = letters.length - 2;
  for (let i = 0; i < letters.length; i++) at[letters.charCodeAt(i)] = i;
  for (let i = 0, j = 0; j < size; j++) {
    let k = at[text.charCodeAt(i++)];
    if (k >= single)
      k = single + (k - single) * letters.length + at[text.charCodeAt(i++)];
    out[j] = order[k];
  }
  return out;
}
if (!wasm.equals(unpack(letters, order, wasm.length, packed)))
  throw Error("the packed engine does not unpack to the same bytes");
writeFileSync(
  file,
  code.replace(
    call[0],
    () => `(${unpack})("${letters}",[${order}],${wasm.length},"${packed}")`,
  ),
);
