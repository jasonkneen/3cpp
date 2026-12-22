// The C++ maths, from cpp/maths.hpp. native.js fills this in for browsers and
// metal.js for the Mac app, before anything here is called.
export const engine = {};
// An attribute's values as one plain array for the engine, `size` to a vertex.
// Whatever the attribute lacks comes from `fill`.
export function values(a, size, Type, count = a.count, fill = []) {
  const { array } = a;
  if (
    !a.data &&
    !a.normalized &&
    a.itemSize === size &&
    array.length === count * size
  )
    return array instanceof Type && !array.byteOffset ? array : new Type(array);
  const out = new Type(count * size);
  for (let i = 0; i < count; i++)
    for (let j = 0; j < size; j++)
      out[i * size + j] =
        i < a.count && j < a.itemSize ? a.getComponent(i, j) : (fill[j] ?? 0);
  return out;
}
export const indices = (g) =>
  g.index ? Uint32Array.from(g.index.array) : null;
// The corners of a geometry's box, then the centre and radius of its sphere.
export function bounds(position) {
  const out = new Float64Array(10);
  engine.bounds(values(position, 3, Float64Array), position.count, out);
  return out;
}
