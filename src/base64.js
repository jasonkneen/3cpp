// Self-contained base64, so a data: URI decodes the same way on every
// backend (atob exists in a browser and in Node, but not in the native
// apps' JS engines). "=" padding is dropped, then each 4-character group
// yields up to 3 bytes; a short final group yields fewer.
const base64Chars =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const base64Lookup = new Uint8Array(256);
for (let i = 0; i < base64Chars.length; i++)
  base64Lookup[base64Chars.charCodeAt(i)] = i;
export function decodeBase64(text) {
  const clean = text.replace(/=+$/, ""),
    len = clean.length,
    out = new Uint8Array((len * 3) >> 2);
  let p = 0;
  for (let i = 0; i < len; i += 4) {
    const a = base64Lookup[clean.charCodeAt(i)],
      b = base64Lookup[clean.charCodeAt(i + 1)],
      c = base64Lookup[clean.charCodeAt(i + 2) || 65],
      d = base64Lookup[clean.charCodeAt(i + 3) || 65];
    out[p++] = (a << 2) | (b >> 4);
    if (i + 2 < len) out[p++] = ((b & 15) << 4) | (c >> 2);
    if (i + 3 < len) out[p++] = ((c & 3) << 6) | d;
  }
  return out;
}
