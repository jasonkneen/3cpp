// Self-contained glTF 2 binary meshes. Unsupported features fail
// explicitly rather than displaying bind poses or missing primitives.
import {
  DefaultLoadingManager,
  BufferAttribute,
  BufferGeometry,
  Mesh,
  LineSegments,
  LineBasicMaterial,
  MeshStandardMaterial,
  MeshBasicMaterial,
  Group,
  Texture,
  DoubleSide,
  SRGBColorSpace,
  Color,
  Matrix4,
} from "./core.js";
import { Bone, SkinnedMesh, Skeleton } from "./skeleton.js";
import { AnimationClip } from "./animation.js";
const types = {
  5120: Int8Array,
  5121: Uint8Array,
  5122: Int16Array,
  5123: Uint16Array,
  5125: Uint32Array,
  5126: Float32Array,
};
const sizes = { MAT4: 16, SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const names = {
  JOINTS_0: "skinIndex",
  WEIGHTS_0: "skinWeight",
  POSITION: "position",
  NORMAL: "normal",
  TANGENT: "tangent",
  TEXCOORD_0: "uv",
  TEXCOORD_1: "uv1",
  COLOR_0: "color",
};
function unpack(data) {
  const view = new DataView(data);
  const u = (i) => view.getUint32(i, true);
  if (
    u(0) !== 0x46546c67 ||
    u(4) !== 2 ||
    u(8) !== data.byteLength ||
    u(16) !== 0x4e4f534a
  )
    throw Error("Expected GLB 2");
  const json = JSON.parse(
    new TextDecoder().decode(new Uint8Array(data, 20, u(12))),
  );
  const offset = 20 + u(12);
  if (
    u(offset + 4) !== 0x004e4942 ||
    u(offset) + offset + 8 > data.byteLength ||
    json.buffers?.length !== 1 ||
    json.buffers[0].uri
  )
    throw Error("Expected one embedded binary buffer");
  for (const ext of json.extensionsRequired ?? [])
    if (
      ![
        "EXT_texture_webp",
        "KHR_draco_mesh_compression",
        "KHR_mesh_quantization",
        "KHR_materials_unlit",
        "KHR_materials_pbrSpecularGlossiness",
      ].includes(ext)
    )
      throw Error("Unsupported GLB extension " + ext);

  function bytes(i) {
    const b = json.bufferViews[i],
      start = b.byteOffset ?? 0;
    if (b.buffer !== 0 || start < 0 || start + b.byteLength > u(offset))
      throw RangeError("Invalid GLB buffer view");
    return new Uint8Array(data, offset + 8 + start, b.byteLength);
  }
  function attribute(i) {
    const a = json.accessors[i],
      C = types[a.componentType],
      size = sizes[a.type];
    if (!C || !size || a.sparse) throw Error("Unsupported GLB accessor");
    const v = bytes(a.bufferView),
      width = C.BYTES_PER_ELEMENT;
    const stride =
      (json.bufferViews[a.bufferView].byteStride ?? size * width) / width;
    const start = a.byteOffset ?? 0;
    if (
      !Number.isInteger(stride) ||
      stride < size ||
      start < 0 ||
      start + ((a.count - 1) * stride + size) * width > v.length
    )
      throw RangeError("Invalid GLB accessor");
    const raw = new C(
      data,
      v.byteOffset + start,
      (a.count - 1) * stride + size,
    );
    if (!a.normalized && stride === size) return new BufferAttribute(raw, size);
    const max = a.normalized
      ? 2 ** (width * 8 - (C === Int8Array || C === Int16Array ? 1 : 0)) - 1
      : 1;
    const out = new Float32Array(size * a.count);
    for (let r = 0; r < a.count; r++)
      for (let k = 0; k < size; k++) {
        const n = raw[r * stride + k];
        out[r * size + k] = a.normalized ? Math.max(-1, n / max) : n;
      }
    return new BufferAttribute(out, size);
  }
  return { json, bytes, attribute, associations: new Map() };
}
export class GLTFLoader {
  constructor(manager = DefaultLoadingManager) {
    this.manager = manager;
  }
  plugins = new Set();
  setDRACOLoader(loader) {
    this.draco = loader;
    return this;
  }
  register(fn) {
    this.plugins.add(fn);
    return this;
  }
  unregister(fn) {
    this.plugins.delete(fn);
    return this;
  }
  load(url, done, progress, fail) {
    this.loadAsync(url).then(done, fail);
  }
  async loadAsync(url) {
    const res = await fetch(url);
    if (!res.ok) throw Error("GLB HTTP " + res.status);
    return this.parseAsync(await res.arrayBuffer());
  }
  parse(data, path, done, fail) {
    this.parseAsync(data, path).then(done, fail);
  }
  async parseAsync(data, path = "") {
    const parser = unpack(data),
      { json, bytes, attribute, associations } = parser;
    parser.options = { path, manager: this.manager };
    parser.fileLoader = { manager: this.manager };
    const plugins = Array.from(this.plugins, (fn) => fn(parser));
    const maps = new Map();
    async function texture(index) {
      const src = json.textures[index],
        image =
          json.images[src.extensions?.EXT_texture_webp?.source ?? src.source];
      if (image.bufferView == null) throw Error("External GLB image");
      const bitmap = await createImageBitmap(
        new Blob([bytes(image.bufferView)], { type: image.mimeType }),
      );
      const t = new Texture(bitmap);
      t.flipY = false;
      t.colorSpace = SRGBColorSpace;
      t.needsUpdate = true;
      return t;
    }
    const materials = await Promise.all(
      (json.materials ?? []).map(async (m, i) => {
        const sg = m.extensions?.KHR_materials_pbrSpecularGlossiness;
        const specIndex = sg?.specularGlossinessTexture?.index;
        if (specIndex != null && !maps.has(specIndex))
          maps.set(specIndex, texture(specIndex));
        const p = sg
            ? {
                baseColorFactor: sg.diffuseFactor,
                baseColorTexture: sg.diffuseTexture,
                metallicFactor: 0,
                roughnessFactor: 1 - (sg.glossinessFactor ?? 1),
              }
            : (m.pbrMetallicRoughness ?? {}),
          rgba = p.baseColorFactor ?? [1, 1, 1, 1],
          index = p.baseColorTexture?.index;
        if (index != null && !maps.has(index)) maps.set(index, texture(index));
        const M = m.extensions?.KHR_materials_unlit
          ? MeshBasicMaterial
          : MeshStandardMaterial;
        const mat = new M({
          name: m.name ?? "",
          color: new Color(...rgba),
          emissive: new Color(...(m.emissiveFactor ?? [0, 0, 0])),
          map: await maps.get(index),
          ...(sg
            ? {
                specularGlossinessMap: await maps.get(specIndex),
                specularColor: new Color(...(sg.specularFactor ?? [1, 1, 1])),
                isSpecularGlossiness: true,
              }
            : {}),
          metalness: p.metallicFactor ?? 1,
          roughness: p.roughnessFactor ?? 1,
          opacity:
            m.alphaMode === "BLEND" || m.alphaMode === "MASK" ? rgba[3] : 1,
          transparent: m.alphaMode === "BLEND",
          alphaTest: m.alphaMode === "MASK" ? (m.alphaCutoff ?? 0.5) : 0,
          side: m.doubleSided ? DoubleSide : 0,
        });
        associations.set(mat, { materials: i });
        return mat;
      }),
    );
    const compressed = new Map();
    for (const mesh of json.meshes ?? [])
      for (const p of mesh.primitives) {
        const ext = p.extensions?.KHR_draco_mesh_compression;
        if (!ext) continue;
        if (!this.draco)
          throw Error("A DRACOLoader is required for compressed geometry");
        compressed.set(
          p,
          await this.draco.decodePrimitive(
            bytes(ext.bufferView),
            ext,
            p,
            json.accessors,
          ),
        );
      }
    const meshes = (json.meshes ?? []).map((m) =>
      m.primitives.map((p) => {
        if (
          ![1, 4].includes(p.mode ?? 4) ||
          p.targets ||
          p.attributes.POSITION == null
        )
          throw Error("Expected static GLB triangles");
        const g = new BufferGeometry();
        for (const [key, index] of Object.entries(p.attributes))
          if (names[key])
            g.setAttribute(
              names[key],
              compressed.get(p)?.[key] ?? attribute(index),
            );
        if (compressed.has(p)) g.setIndex(compressed.get(p).index);
        else if (p.indices != null) g.setIndex(attribute(p.indices));
        if (p.mode !== 1 && !g.attributes.normal) g.computeVertexNormals();
        const mat = materials[p.material] ?? new MeshStandardMaterial();
        if (p.mode === 1)
          return [
            g,
            new LineBasicMaterial({
              ...mat,
              vertexColors: !!g.attributes.color,
            }),
            1,
          ];
        if (g.attributes.color) {
          const copy = mat.clone();
          copy.vertexColors = true;
          return [g, copy];
        }
        return [g, mat];
      }),
    );
    const seen = new Set(),
      nodes = new Map(),
      bindings = [];
    const joints = new Set(json.skins?.flatMap((s) => s.joints));
    const targets = new Set(
      json.animations?.flatMap((a) => a.channels.map((c) => c.target.node)),
    );
    const nodeName = (i) =>
      json.nodes[i].name || (targets.has(i) ? "node_" + i : "");

    function node(i) {
      if (seen.has(i)) throw Error("Repeated GLB child");
      seen.add(i);
      const n = json.nodes[i],
        parts =
          meshes[n.mesh]?.map(([geometry, material, mode], j) => {
            const part =
              mode === 1
                ? new LineSegments(geometry, material)
                : n.skin == null
                  ? new Mesh(geometry, material)
                  : new SkinnedMesh(geometry, material);
            if (n.skin != null) bindings.push([part, json.skins[n.skin]]);
            associations.set(part, { meshes: n.mesh, primitives: j });
            return part;
          }) ?? [];
      const obj = joints.has(i)
        ? new Bone().add(...parts)
        : parts.length === 1
          ? parts[0]
          : new Group().add(...parts);
      nodes.set(i, obj);
      associations.set(obj, { ...associations.get(obj), nodes: i });
      obj.name = nodeName(i) || json.meshes?.[n.mesh]?.name || "";
      if (n.matrix)
        new Matrix4()
          .fromArray(n.matrix)
          .decompose(obj.position, obj.quaternion, obj.scale);
      else {
        if (n.translation) obj.position.fromArray(n.translation);
        if (n.rotation) obj.quaternion.set(...n.rotation);
        if (n.scale) obj.scale.fromArray(n.scale);
      }
      for (const id of n.children ?? []) obj.add(node(id));
      return obj;
    }
    const scenes = json.scenes.map((s) => {
      seen.clear();
      nodes.clear();
      bindings.length = 0;
      const group = new Group();
      group.name = s.name ?? "";
      group.add(...(s.nodes ?? []).map(node));
      group.updateMatrixWorld();
      for (const [part, skin] of bindings) {
        const data =
          skin.inverseBindMatrices == null
            ? null
            : attribute(skin.inverseBindMatrices);
        if (data && (data.count !== skin.joints.length || data.itemSize !== 16))
          throw Error("Invalid inverse bind matrices");
        const bones = skin.joints.map((i) => nodes.get(i));
        if (bones.some((b) => !b)) throw Error("Missing GLB joint");
        const inverses = bones.map((_, j) =>
          data ? new Matrix4().fromArray(data.array, 16 * j) : new Matrix4(),
        );
        part.bind(new Skeleton(bones, inverses), new Matrix4());
      }
      return group;
    });
    const result = {
      scene: scenes[json.scene ?? 0],
      scenes,
      animations: (json.animations ?? []).map(
        (a, i) =>
          new AnimationClip(
            a.name ?? "clip_" + i,
            -1,
            a.channels.map((channel) => {
              const sampler = a.samplers[channel.sampler];
              const property = {
                translation: "position",
                rotation: "quaternion",
                scale: "scale",
              }[channel.target.path];
              if (
                !property ||
                !["LINEAR", "STEP"].includes(sampler.interpolation ?? "LINEAR")
              )
                throw Error("Unsupported GLB animation channel");
              return {
                name: nodeName(channel.target.node) + "." + property,
                times: attribute(sampler.input).array,
                values: attribute(sampler.output).array,
                interpolation: sampler.interpolation,
              };
            }),
          ),
      ),
      cameras: [],
      asset: json.asset,
      parser,
    };
    for (const plugin of plugins) await plugin?.afterRoot?.(result);
    return result;
  }
}
