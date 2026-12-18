import factory from "../dist/treegen.mjs";
import {
  Group,
  Mesh,
  BufferGeometry,
  BufferAttribute,
  MeshStandardMaterial,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  DoubleSide,
  FrontSide,
  SRGBColorSpace,
} from "./core.js";

// The pinned wasm32 tg_part layout has four counters, five pointers and
// three tg_image records. Copy views before destroying their native owner.
const PART_BYTES = 84;
export async function createTreeGen(options = {}) {
  const m = await factory(options);
  m._tg_set_threads_per_plant(1);
  const check = (status) => {
    if (status) throw Error(m.UTF8ToString(m._tg_last_error()));
  };
  const species = Array.from({ length: m._tg_species_count() }, (_, i) => ({
    name: m.UTF8ToString(m._tg_species_name(i)),
    kind: m.UTF8ToString(m._tg_species_kind(i)),
  }));
  function texture([ptr, width, height, extra], color = false) {
    if (!ptr || !width) return null;
    const tex = new DataTexture(
      m.HEAPU8.slice(ptr, ptr + width * height * 4),
      width,
      height,
    );
    if (color) tex.colorSpace = SRGBColorSpace;
    tex.wrapS = tex.wrapT = RepeatWrapping;
    tex.magFilter = LinearFilter;
    tex.minFilter = LinearMipmapLinearFilter;
    tex.flipY = false;
    tex.generateMipmaps = !extra;
    tex.mipmaps = [];
    if (extra) {
      tex.mipmaps.push(tex.image);
      for (let level = 1; level <= extra; level++) {
        ptr += width * height * 4;
        width = Math.max(1, width >> 1);
        height = Math.max(1, height >> 1);
        tex.mipmaps.push({
          data: m.HEAPU8.slice(ptr, ptr + width * height * 4),
          width,
          height,
        });
      }
    }
    tex.needsUpdate = true;
    return tex;
  }
  function grow(name, settings = {}) {
    const strings = [];
    function str(s) {
      if (typeof s !== "string" || s.includes("\0"))
        throw TypeError("Expected a string without NUL");
      const ptr = m.stringToNewUTF8(s);
      strings.push(ptr);
      return ptr;
    }
    const ptr = m._malloc(PART_BYTES);
    const words = () => new Uint32Array(m.HEAPU8.buffer, ptr, PART_BYTES / 4);
    let recipe = 0,
      plant = 0;
    try {
      check(m._tg_recipe_create(str(name), ptr));
      recipe = words()[0];
      for (const [key, value] of Object.entries(settings)) {
        check(
          Number.isFinite(value)
            ? m._tg_recipe_set_number(recipe, str(key), value)
            : m._tg_recipe_set_text(recipe, str(key), str(value)),
        );
      }
      check(m._tg_grow(recipe, ptr));
      plant = words()[0];
      const group = new Group();
      group.name = name;
      for (let i = 0; i < m._tg_plant_part_count(plant); i++) {
        words()[0] = PART_BYTES;
        check(m._tg_plant_part(plant, i, ptr));
        const part = words(),
          [, leaf, n, count, pos, norm, rgb, uv, index] = part;
        const geo = new BufferGeometry();
        for (const [attr, addr, size] of [
          ["position", pos, 3],
          ["normal", norm, 3],
          ["color", rgb, 3],
          ["uv", uv, 2],
        ]) {
          if (addr)
            geo.setAttribute(
              attr,
              new BufferAttribute(
                new Float32Array(m.HEAPU8.buffer, addr, n * size).slice(),
                size,
              ),
            );
        }
        geo.setIndex(
          new BufferAttribute(
            new Uint32Array(m.HEAPU8.buffer, index, count).slice(),
            1,
          ),
        );
        const orm = texture(part.subarray(17));
        const mat = new MeshStandardMaterial({
          vertexColors: !!rgb,
          side: leaf ? DoubleSide : FrontSide,
          alphaTest: leaf ? 0.5 : 0,
          map: texture(part.subarray(9), true),
          normalMap: texture(part.subarray(13)),
          aoMap: orm,
          metalnessMap: orm,
          roughnessMap: orm,
          metalness: orm ? 1 : 0,
          roughness: 1,
        });
        const mesh = new Mesh(geo, mat);
        mesh.name = leaf ? "foliage" : "solid";
        group.add(mesh);
      }
      return group;
    } finally {
      if (plant) m._tg_plant_destroy(plant);
      if (recipe) m._tg_recipe_destroy(recipe);
      for (const address of strings) m._free(address);
      m._free(ptr);
    }
  }
  return { species, grow };
}
