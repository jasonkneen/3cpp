// Four stable byte passes sort unsigned 32-bit keys. Complementing the
// keys for descending order keeps the original order for equal depths.
export function radixSort(values, { get = x => x, reversed = false, aux } = {}) {
  const n = values.length;
  if (n < 2) return values;
  const mask = reversed ? -1 : 0;
  const counts = new Uint32Array(256);
  let from = values, to = aux && aux !== values && aux.length >= n ? aux : new Array(n);
  for (let bits = 0; bits < 32; bits += 8) {
    counts.fill(0);
    for (let i = 0; i < n; i++) counts[((get(from[i]) ^ mask) >>> bits) & 255]++;
    for (let k = 0, offset = 0; k < 256; k++) {
      const count = counts[k];
      counts[k] = offset;
      offset += count;
    }
    for (let i = 0; i < n; i++) {
      const v = from[i];
      to[counts[((get(v) ^ mask) >>> bits) & 255]++] = v;
    }
    [from, to] = [to, from];
  }
  return values;
}
