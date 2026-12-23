// For tests/datatexture.mjs: a 64x64 DataTexture whose four mip levels are
// flat, distinct colours (level 0 red, 1 green, 2 blue, 3 yellow), on a
// plane that exactly fills an orthographic camera's view. Drawing it at
// 64, 32, 16 and 8 pixels makes the GPU's own mip selection pick levels 0
// to 3 in turn (texel:pixel is exactly 1, 2, 4, 8 - an exact power of two,
// so even a blending (...MipmapLinear) filter has nothing to blend between
// levels for), so minFilter alone decides whether the levels are read at
// all, and if so with which of the two mipmap filters.
const colors = [
  [255, 0, 0, 255],
  [0, 255, 0, 255],
  [0, 0, 255, 255],
  [255, 255, 0, 255],
];
const sizes = [64, 32, 16, 8];
export const filters = [
  "NearestFilter",
  "LinearFilter",
  "NearestMipmapNearestFilter",
  "NearestMipmapLinearFilter",
  "LinearMipmapNearestFilter",
  "LinearMipmapLinearFilter",
];
// What each filter should read at each size: the flat colour of its own
// mip level when the filter uses mips, or level 0's colour (red) always,
// when it does not.
export const expected = {
  NearestFilter: [colors[0], colors[0], colors[0], colors[0]],
  LinearFilter: [colors[0], colors[0], colors[0], colors[0]],
  NearestMipmapNearestFilter: colors,
  NearestMipmapLinearFilter: colors,
  LinearMipmapNearestFilter: colors,
  LinearMipmapLinearFilter: colors,
};
export async function mips(T, backend, grab) {
  const level0 = new Uint8Array(64 * 64 * 4);
  for (let i = 0; i < 64 * 64; i++) level0.set(colors[0], i * 4);
  const tex = new T.DataTexture(level0, 64, 64);
  tex.mipmaps = [0, 1, 2, 3].map((level) => {
    const size = 64 >> level;
    const data = new Uint8Array(size * size * 4);
    for (let i = 0; i < size * size; i++) data.set(colors[level], i * 4);
    return { data, width: size, height: size };
  });
  tex.needsUpdate = true;
  const scene = new T.Scene();
  const mat = new T.MeshBasicMaterial({ map: tex });
  const plane = new T.Mesh(new T.PlaneGeometry(2, 2), mat);
  scene.add(plane);
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.position.z = 1;
  const renderer = new T[backend]();
  await renderer.init?.();
  const out = {};
  for (const name of filters) {
    tex.minFilter = T[name];
    tex.magFilter = name.startsWith("Nearest") ? T.NearestFilter : T.LinearFilter;
    tex.needsUpdate = true;
    out[name] = [];
    for (const size of sizes) {
      renderer.setSize(size, size, false);
      renderer.render(scene, camera);
      const pixels = await grab(renderer, size);
      const middle = (((size >> 1) * size + (size >> 1)) * 4) | 0;
      out[name].push(Array.from(pixels).slice(middle, middle + 4));
    }
  }
  return out;
}
