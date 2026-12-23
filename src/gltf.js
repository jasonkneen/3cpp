// Self-contained glTF 2 binary meshes. Unsupported features fail
// explicitly rather than displaying bind poses or missing primitives.
import {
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
  NoColorSpace,
  Color,
  Vector2,
  Matrix4,
} from "./core.js";
import { Bone, SkinnedMesh, Skeleton } from "./skeleton.js";
import { AnimationClip } from "./animation.js";
import { native, wasm } from "./native.js";
import { Loader, FileLoader } from "./loaders.js";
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
// The GLB container's framing: a 12-byte header then a JSON chunk and an
// optional BIN chunk. DataView throws (caught below) on anything running
// past the buffer, so this needs no extra bounds arithmetic of its own; a
// plain glTF file with no GLB header at all is the whole input as JSON.
function openGlb(data) {
  const length = data.byteLength,
    bare = { jsonOffset: 0, jsonLen: length, binOffset: 0, binLen: 0 };
  if (length < 4) return bare;
  const view = new DataView(data);
  if (view.getUint32(0, true) !== 0x46546c67) return bare;
  if (length < 20 || view.getUint32(4, true) !== 2 || view.getUint32(8, true) !== length)
    throw Error("Expected GLB 2");
  const chunkLen = view.getUint32(12, true);
  if (view.getUint32(16, true) !== 0x4e4f534a) throw Error("Expected GLB 2");
  const jsonEnd = 20 + chunkLen;
  if (jsonEnd > length) throw Error("Expected GLB 2");
  let binOffset = 0,
    binLen = 0;
  if (jsonEnd < length) {
    if (jsonEnd + 8 > length) throw Error("Expected one embedded binary buffer");
    binLen = view.getUint32(jsonEnd, true);
    if (view.getUint32(jsonEnd + 4, true) !== 0x004e4942)
      throw Error("Expected one embedded binary buffer");
    binOffset = jsonEnd + 8;
    if (binOffset + binLen > length)
      throw Error("Expected one embedded binary buffer");
  }
  return { jsonOffset: 20, jsonLen: chunkLen, binOffset, binLen };
}
// The container is framed above; accessor and buffer-view bounds are
// checked in C++. The document itself goes through the engine's own
// JSON.parse, which is native code already and faster than reimplementing
// it, and accepts every valid JSON value this needs to as well.
function unpack(data) {
  const { jsonOffset, jsonLen, binOffset, binLen } = openGlb(data);
  let json;
  try {
    json = JSON.parse(
      new TextDecoder().decode(new Uint8Array(data, jsonOffset, jsonLen)),
    );
  } catch {
    throw Error("Malformed glTF JSON");
  }
  if (json.buffers?.length !== 1 || json.buffers[0].uri || !binLen)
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

  // A bufferView is valid on its own account; an access into it also needs
  // its count and stride to fit. Both are checked against the binary chunk's
  // true size without reading any of it.
  function checkView(view) {
    if (!view || view.buffer !== 0) throw RangeError("Invalid GLB buffer view");
    const start = view.byteOffset ?? 0;
    if (start + view.byteLength > binLen)
      throw RangeError("Invalid GLB buffer view");
    return start;
  }
  function region(view, relOffset, width, size, count, strideBytes) {
    const start = checkView(view);
    if (
      !wasm._gltfBounds(
        width,
        size,
        count,
        relOffset,
        strideBytes,
        view.byteLength,
      )
    )
      throw RangeError("Invalid GLB accessor");
    return start + relOffset;
  }
  function bytes(i) {
    const b = json.bufferViews[i],
      start = checkView(b);
    return new Uint8Array(data, binOffset + start, b.byteLength);
  }
  // The whole binary chunk, copied into the engine once and kept for every
  // accessor on this file that cannot be served as a direct view of `data`.
  let binPtr = 0;
  function wasmBin() {
    if (!binPtr) binPtr = native.copy(new Uint8Array(data, binOffset, binLen));
    return binPtr;
  }
  function attribute(i) {
    const a = json.accessors[i],
      C = types[a.componentType],
      size = sizes[a.type];
    if (!C || !size) throw Error("Unsupported GLB accessor");
    const sparse = a.sparse;
    if (sparse && !(sparse.count > 0)) throw Error("Unsupported GLB accessor");
    // A dense accessor's count is bounded by its view fitting in the file;
    // a base-less (purely sparse) one has no such view, so nothing else
    // limits it before it drives an allocation.
    if (a.bufferView == null && a.count > 1 << 24)
      throw RangeError("Invalid GLB accessor");
    const width = C.BYTES_PER_ELEMENT,
      byteOffset = a.byteOffset ?? 0,
      view = a.bufferView != null ? json.bufferViews[a.bufferView] : null,
      strideBytes = view?.byteStride ?? 0;
    if (strideBytes && strideBytes % width)
      throw RangeError("Invalid GLB accessor");
    const start =
      view && region(view, byteOffset, width, size, a.count, strideBytes);
    const tight = !strideBytes || strideBytes === size * width;
    if (!a.normalized && !sparse && tight && view)
      return new BufferAttribute(
        new C(data, binOffset + start, size * a.count),
        size,
      );
    const out = new Float32Array(size * a.count),
      outPtr = native.allocate(out.byteLength);
    try {
      let idxOffset = 0,
        valOffset = 0,
        idxType = 0;
      if (sparse) {
        idxType = sparse.indices.componentType;
        const idxWidth = { 5121: 1, 5123: 2, 5125: 4 }[idxType];
        if (!idxWidth) throw Error("Unsupported GLB accessor");
        idxOffset = region(
          json.bufferViews[sparse.indices.bufferView],
          sparse.indices.byteOffset ?? 0,
          idxWidth,
          1,
          sparse.count,
          0,
        );
        valOffset = region(
          json.bufferViews[sparse.values.bufferView],
          sparse.values.byteOffset ?? 0,
          width,
          size,
          sparse.count,
          0,
        );
      }
      const ok = wasm._gltfAccessor(
        wasmBin(),
        binLen,
        a.componentType,
        size,
        a.count,
        view ? 1 : 0,
        view ? start : 0,
        strideBytes,
        a.normalized ? 1 : 0,
        sparse ? sparse.count : 0,
        idxType,
        idxOffset,
        valOffset,
        outPtr,
      );
      if (!ok) throw RangeError("Invalid GLB accessor");
      out.set(new Float32Array(wasm.HEAPU8.buffer, outPtr, out.length));
    } finally {
      wasm._free(outPtr);
    }
    return new BufferAttribute(out, size);
  }
  return {
    json,
    bytes,
    attribute,
    associations: new Map(),
    close() {
      if (binPtr) wasm._free(binPtr);
    },
  };
}
// A relative URL's own directory, and a URL resolved against a base path
// (absolute, data: and blob: URLs pass through), matching LoaderUtils.
const urlBase = (url) => url.slice(0, url.lastIndexOf("/") + 1) || "./";
const resolveURL = (url, path) =>
  /^(https?:)?\/\/|^data:.*,|^blob:/i.test(url) ? url : path + url;

export class GLTFLoader extends Loader {
  constructor(manager) {
    super(manager);
    this.dracoLoader = null;
    this.ktx2Loader = null;
    this.meshoptDecoder = null;
  }
  plugins = new Set();
  setDRACOLoader(loader) {
    this.dracoLoader = loader;
    return this;
  }
  setKTX2Loader(loader) {
    this.ktx2Loader = loader;
    return this;
  }
  setMeshoptDecoder(decoder) {
    this.meshoptDecoder = decoder;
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
  load(url, onLoad, onProgress, onError) {
    const resourcePath =
      this.resourcePath || resolveURL(urlBase(url), this.path);
    this.manager.itemStart(url);
    const fail = (e) => {
      onError ? onError(e) : console.error(e);
      this.manager.itemError(url);
      this.manager.itemEnd(url);
    };
    const loader = new FileLoader(this.manager);
    loader.setPath(this.path);
    loader.setResponseType("arraybuffer");
    loader.setRequestHeader(this.requestHeader);
    loader.setWithCredentials(this.withCredentials);
    loader.load(
      url,
      (data) => {
        this.parseAsync(data, resourcePath).then((gltf) => {
          onLoad(gltf);
          this.manager.itemEnd(url);
        }, fail);
      },
      onProgress,
      fail,
    );
  }
  loadAsync(url, onProgress) {
    return new Promise((resolve, reject) =>
      this.load(url, resolve, onProgress, reject),
    );
  }
  parse(data, path, done, fail) {
    this.parseAsync(data, path).then(done, fail);
  }
  async parseAsync(data, path = "") {
    const parser = unpack(data),
      { json, bytes, attribute, associations } = parser;
    try {
      parser.options = { path, manager: this.manager };
      parser.fileLoader = new FileLoader(this.manager).setPath(path);
      const plugins = Array.from(this.plugins, (fn) => fn(parser));
      const maps = new Map();
      // metallicRoughness, normal and occlusion carry numeric data, not
      // colour, so unlike baseColor/diffuse/emissive they must stay linear:
      // sRGB-decoding them would apply an unwanted gamma curve to raw values.
      async function texture(index, colorSpace = SRGBColorSpace) {
        const src = json.textures[index],
          image =
            json.images[src.extensions?.EXT_texture_webp?.source ?? src.source];
        if (image.bufferView == null) throw Error("External GLB image");
        const bitmap = await createImageBitmap(
          new Blob([bytes(image.bufferView)], { type: image.mimeType }),
        );
        const t = new Texture(bitmap);
        t.flipY = false;
        t.colorSpace = colorSpace;
        t.needsUpdate = true;
        return t;
      }
      function mapOf(index, colorSpace) {
        if (index == null) return undefined;
        const key = index + ":" + colorSpace;
        if (!maps.has(key)) maps.set(key, texture(index, colorSpace));
        return maps.get(key);
      }
      const materials = await Promise.all(
        (json.materials ?? []).map(async (m, i) => {
          const sg = m.extensions?.KHR_materials_pbrSpecularGlossiness;
          const specIndex = sg?.specularGlossinessTexture?.index;
          const p = sg
              ? {
                  baseColorFactor: sg.diffuseFactor,
                  baseColorTexture: sg.diffuseTexture,
                  metallicFactor: 0,
                  roughnessFactor: 1 - (sg.glossinessFactor ?? 1),
                }
              : (m.pbrMetallicRoughness ?? {}),
            rgba = p.baseColorFactor ?? [1, 1, 1, 1],
            index = p.baseColorTexture?.index,
            metallicRoughnessIndex = p.metallicRoughnessTexture?.index,
            normalDef = m.normalTexture,
            occlusionDef = m.occlusionTexture,
            emissiveIndex = m.emissiveTexture?.index;
          const M = m.extensions?.KHR_materials_unlit
            ? MeshBasicMaterial
            : MeshStandardMaterial;
          const mat = new M({
            name: m.name ?? "",
            color: new Color(...rgba),
            emissive: new Color(...(m.emissiveFactor ?? [0, 0, 0])),
            map: await mapOf(index, SRGBColorSpace),
            ...(sg
              ? {
                  specularGlossinessMap: await mapOf(specIndex, SRGBColorSpace),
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
            ...(M === MeshStandardMaterial
              ? {
                  roughnessMap: await mapOf(metallicRoughnessIndex, NoColorSpace),
                  metalnessMap: await mapOf(metallicRoughnessIndex, NoColorSpace),
                  normalMap: await mapOf(normalDef?.index, NoColorSpace),
                  normalScale: new Vector2(
                    normalDef?.scale ?? 1,
                    normalDef?.scale ?? 1,
                  ),
                  aoMap: await mapOf(occlusionDef?.index, NoColorSpace),
                  aoMapIntensity: occlusionDef?.strength ?? 1,
                  emissiveMap: await mapOf(emissiveIndex, SRGBColorSpace),
                }
              : {}),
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
          if (!this.dracoLoader)
            throw Error("A DRACOLoader is required for compressed geometry");
          compressed.set(
            p,
            await this.dracoLoader.decodePrimitive(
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
          if (
            data &&
            (data.count !== skin.joints.length || data.itemSize !== 16)
          )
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
                  !["LINEAR", "STEP"].includes(
                    sampler.interpolation ?? "LINEAR",
                  )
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
    } finally {
      parser.close();
    }
  }
}
