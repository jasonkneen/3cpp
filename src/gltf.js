import { decodeBase64 } from "./base64.js";
// Self-contained glTF 2 binary meshes. Unsupported features fail
// explicitly rather than displaying bind poses or missing primitives.
import {
  BufferAttribute,
  BufferGeometry,
  Mesh,
  LineSegments,
  LineLoop,
  Line,
  Points,
  LineBasicMaterial,
  PointsMaterial,
  MeshStandardMaterial,
  MeshBasicMaterial,
  Group,
  Texture,
  DirectionalLight,
  PointLight,
  SpotLight,
  DoubleSide,
  SRGBColorSpace,
  NoColorSpace,
  Color,
  Vector2,
  Matrix4,
  RepeatWrapping,
  ClampToEdgeWrapping,
  MirroredRepeatWrapping,
  NearestFilter,
  NearestMipmapNearestFilter,
  NearestMipmapLinearFilter,
  LinearFilter,
  LinearMipmapNearestFilter,
  LinearMipmapLinearFilter,
} from "./core.js";
import { Bone, SkinnedMesh, Skeleton } from "./skeleton.js";
import { AnimationClip, PropertyBinding } from "./animation.js";
import { native, wasm } from "./native.js";
import { Loader, FileLoader } from "./loaders.js";
import { LinearSRGBColorSpace } from "./constants.js";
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
  TEXCOORD_2: "uv2",
  TEXCOORD_3: "uv3",
  COLOR_0: "color",
};
function semantic(key) {
  return Object.hasOwn(names,key) ? names[key] : key.toLowerCase();
}

// Our built-in decoder can read directly from a view into the GLB. A
// decoder exposing only the public callback API may transfer its input to
// a worker, so pass a private ArrayBuffer containing just that bufferView.
async function decodeCompressed(loader, data, ext, primitive, accessors) {
  if (typeof loader.decodePrimitive === "function")
    return loader.decodePrimitive(data,ext,primitive,accessors);
  if (typeof loader.decodeDracoFile !== "function")
    throw Error("A DRACOLoader with decodeDracoFile is required for compressed geometry");
  const ids=Object.create(null), formats=Object.create(null), normalized=Object.create(null);
  for (const [key,id] of Object.entries(ext.attributes)) {
    const name=semantic(key), spec=accessors[primitive.attributes[key]];
    const type=types[spec?.componentType];
    if (!type || !Number.isInteger(id) || id<0 || id>0xffffffff)
      throw Error("Invalid Draco attribute "+key);
    ids[name]=id;
    formats[name]=type.name;
    normalized[name]=!!spec.normalized;
  }
  const g=await new Promise((resolve,reject)=>{
    const result=loader.decodeDracoFile(data.slice().buffer,resolve,ids,formats,
      LinearSRGBColorSpace,reject);
    // Some decoders report failures only through the returned promise.
    if (typeof result?.then==="function")
      result.then(value=>{ if (value?.attributes) resolve(value); },reject);
  });
  const decoded=Object.create(null);
  for (const key of Object.keys(ext.attributes)) {
    const name=semantic(key), attr=g?.attributes?.[name];
    if (!attr?.array) throw Error("Invalid Draco attribute "+key);
    decoded[key]=new BufferAttribute(attr.array,attr.itemSize,normalized[name]);
  }
  if (g.index) decoded.index=new BufferAttribute(g.index.array,1);
  return decoded;
}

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
// A buffer or image's uri: a data: URI decodes inline, anything else is
// fetched relative to the glTF file's own path (matching LoaderUtils).
async function resolveURI(uri, fileLoader) {
  if (/^data:/i.test(uri)) {
    const comma = uri.indexOf(",");
    if (comma < 0) throw Error("Malformed data URI");
    return decodeBase64(uri.slice(comma + 1)).buffer;
  }
  return fileLoader.loadAsync(uri);
}
// An image with a uri (as opposed to a bufferView) can omit mimeType -- the
// file extension already says what it is -- so fall back to guessing it.
const imageMimeTypes = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  ktx2: "image/ktx2",
};
function guessMime(uri) {
  const ext = /\.([a-z0-9]+)(?:[?#]|$)/i.exec(uri)?.[1]?.toLowerCase();
  return imageMimeTypes[ext] ?? "";
}
// glTF samplers carry raw GL enums; this engine's Texture, like real
// three's, has its own numbering instead, so translate rather than pass
// the GL values straight through. glTF's own defaults (no sampler, or a
// sampler missing one of these) are repeat wrapping and trilinear/linear
// filtering, matching Texture's own class defaults.
const wrapFromGL = {
  33071: ClampToEdgeWrapping,
  33648: MirroredRepeatWrapping,
  10497: RepeatWrapping,
};
const filterFromGL = {
  9728: NearestFilter,
  9729: LinearFilter,
  9984: NearestMipmapNearestFilter,
  9985: LinearMipmapNearestFilter,
  9986: NearestMipmapLinearFilter,
  9987: LinearMipmapLinearFilter,
};
// The container is framed above; accessor and buffer-view bounds are
// checked in C++. The document itself goes through the engine's own
// JSON.parse, which is native code already and faster than reimplementing
// it, and accepts every valid JSON value this needs to as well. A buffer
// with no uri is the GLB's own BIN chunk; one with a uri is either a
// data: URI or a separate .bin file next to a plain (non-GLB) .gltf.
// A meshopt file can declare a second, virtual buffer for the uncompressed
// bytes. Decode views before creating any accessors, so normalized, sparse,
// interleaved and animated data keep exactly the usual bounds checks.
async function expandMeshopt(json, data, offset, length, decoder) {
  const views = json.bufferViews ?? [];
  const jobs = [];
  const required = json.extensionsRequired?.includes("EXT_meshopt_compression");
  let total = length;
  for (const view of views) {
    const ext = view.extensions?.EXT_meshopt_compression;
    if (!ext) continue;
    if (!decoder || decoder.supported === false) {
      if (required || json.buffers[view.buffer]?.extensions?.EXT_meshopt_compression?.fallback)
        throw Error("EXT_meshopt_compression requires setMeshoptDecoder()");
      continue;
    }
    const { count, byteStride, byteLength, byteOffset = 0, buffer, mode, filter = "NONE" } = ext;
    if (buffer !== 0 || ![count, byteStride, byteLength, byteOffset].every(Number.isSafeInteger) ||
        count < 1 || byteStride < 1 || byteStride > 256 || byteLength < 1 ||
        byteOffset < 0 || byteOffset + byteLength > length ||
        count * byteStride !== view.byteLength ||
        (view.byteStride != null && view.byteStride !== byteStride) ||
        !["ATTRIBUTES", "TRIANGLES", "INDICES"].includes(mode) ||
        (mode === "ATTRIBUTES" ? byteStride % 4 : ![2, 4].includes(byteStride)) ||
        (mode === "TRIANGLES" && count % 3) ||
        !["NONE", "OCTAHEDRAL", "QUATERNION", "EXPONENTIAL"].includes(filter))
      throw RangeError("Invalid EXT_meshopt_compression buffer view");
    total = Math.ceil(total / 4) * 4;
    jobs.push({ view, at: total, ext });
    total += view.byteLength;
    if (total > 0x7fffffff) throw RangeError("Decoded glTF exceeds the engine buffer limit");
  }
  if (!jobs.length) return null;
  await decoder.ready;
  const expanded = new Uint8Array(total);
  expanded.set(new Uint8Array(data, offset, length));
  for (const { view, at, ext } of jobs) {
    const bytes = new Uint8Array(data, offset + (ext.byteOffset ?? 0), ext.byteLength);
    const target = expanded.subarray(at, at + view.byteLength);
    const args = [ext.count, ext.byteStride, bytes, ext.mode, ext.filter ?? "NONE"];
    if (decoder.decodeGltfBufferAsync) target.set(await decoder.decodeGltfBufferAsync(...args));
    else decoder.decodeGltfBuffer(target, ...args);
    view.buffer = 0;
    view.byteOffset = at;
  }
  return expanded.buffer;
}
async function unpack(data, fileLoader, decoder) {
  const { jsonOffset, jsonLen, binOffset, binLen } = openGlb(data);
  let json;
  try {
    json = JSON.parse(
      new TextDecoder().decode(new Uint8Array(data, jsonOffset, jsonLen)),
    );
  } catch {
    throw Error("Malformed glTF JSON");
  }
  if (json.buffers?.slice(1).some(b => !b.extensions?.EXT_meshopt_compression?.fallback))
    throw Error("Expected at most one glTF buffer");
  const bufferDef = json.buffers?.[0];
  let bufData = data,
    bufOffset = binOffset,
    bufLen = binLen;
  if (bufferDef?.uri == null) {
    if (bufferDef && !binLen)
      throw Error("Expected an embedded binary buffer");
  } else {
    bufData = await resolveURI(bufferDef.uri, fileLoader);
    bufOffset = 0;
    bufLen = bufData.byteLength;
  }
  if (bufferDef && bufLen < bufferDef.byteLength)
    throw RangeError("glTF buffer shorter than its declared byteLength");
  const rawBuffer = bufData, rawOffset = bufOffset, rawLength = bufLen;
  const expanded = await expandMeshopt(json, bufData, bufOffset, bufLen, decoder);
  if (expanded) {
    bufData = expanded;
    bufOffset = 0;
    bufLen = expanded.byteLength;
  }
  for (const ext of json.extensionsRequired ?? [])
    if (
      ![
        "EXT_texture_webp",
        "EXT_meshopt_compression",
        "KHR_draco_mesh_compression",
        "KHR_mesh_quantization",
        "KHR_materials_unlit",
        "KHR_materials_pbrSpecularGlossiness",
        "KHR_texture_transform",
        "KHR_lights_punctual",
      ].includes(ext)
    )
      throw Error("Unsupported GLB extension " + ext);

  // A bufferView is valid on its own account; an access into it also needs
  // its count and stride to fit. Both are checked against the binary chunk's
  // true size without reading any of it.
  function checkView(view) {
    if (!view || view.buffer !== 0) throw RangeError("Invalid GLB buffer view");
    const start = view.byteOffset ?? 0;
    if (start + view.byteLength > bufLen)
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
    return new Uint8Array(bufData, bufOffset + start, b.byteLength);
  }
  // The whole binary chunk, copied into the engine once and kept for every
  // accessor on this file that cannot be served as a direct view of `bufData`.
  let binPtr = 0;
  function wasmBin() {
    if (!binPtr) binPtr = native.copy(new Uint8Array(bufData, bufOffset, bufLen));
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
        new C(bufData, bufOffset + start, size * a.count),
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
        bufLen,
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
    buffer: () => rawBuffer.slice(rawOffset, rawOffset + rawLength),
    associations: new Map(),
    close() {
      if (binPtr) wasm._free(binPtr);
      binPtr = 0;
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
    const fileLoader = new FileLoader(this.manager)
      .setPath(path)
      .setResponseType("arraybuffer");
    const parser = await unpack(data, fileLoader, this.meshoptDecoder),
      { json, bytes, attribute, associations } = parser;
    try {
      parser.options = { path, manager: this.manager };
      parser.fileLoader = fileLoader;
      const maps = new Map();
      const dependencies = new Map();
      const materials = [], sceneNodes = new Map();
      // Register extension points before invoking plugins. Keep the public
      // dependency cache live after parseAsync, including source buffer views.
      parser.getDependency = async (type, index) => {
        const key = type + ":" + index;
        if (!dependencies.has(key)) {
          let value;
          if (type === "buffer" && index === 0) value = parser.buffer();
          else if (type === "bufferView") value = bytes(index).slice().buffer;
          else if (type === "accessor") {
            try { value = attribute(index); } finally { parser.close(); }
          } else if (type === "texture") value = mapOf({ index }, NoColorSpace);
          else if (type === "material") value = materials[index];
          else if (type === "node") value = sceneNodes.get(index);
          if (value == null) throw Error("Unknown glTF dependency " + key);
          dependencies.set(key, value);
        }
        return dependencies.get(key);
      };
      parser.loadTextureImage = async (textureIndex, sourceIndex) => {
        const { data: imageBytes, mimeType } = await imageSource(json.images[sourceIndex]);
        const bitmap = await createImageBitmap(new Blob([imageBytes], { type: mimeType ?? "" }));
        const t = new Texture(bitmap);
        t.flipY = false;
        associations.set(t, { textures: textureIndex });
        return t;
      };
      const plugins = Array.from(this.plugins, (fn) => fn(parser));
      // metallicRoughness, normal and occlusion carry numeric data, not
      // colour, so unlike baseColor/diffuse/emissive they must stay linear:
      // sRGB-decoding them would apply an unwanted gamma curve to raw values.
      // A bufferView image comes straight out of the GLB binary chunk; one
      // with a uri is either a data: URI or a file alongside this one.
      async function imageSource(image) {
        if (image.bufferView != null)
          return { data: bytes(image.bufferView), mimeType: image.mimeType };
        if (image.uri == null) throw Error("Image has neither bufferView nor uri");
        const buf = await resolveURI(image.uri, parser.fileLoader);
        return {
          data: new Uint8Array(buf),
          mimeType: image.mimeType ?? guessMime(image.uri),
        };
      }
      // def is the textureInfo object itself (baseColorTexture etc, not just
      // its .index), since KHR_texture_transform and texCoord are declared
      // per texture *reference*, not on the shared texture it points to -
      // two material slots can point at the same texture index with
      // different transforms or UV sets, so both must be in the cache key.
      async function texture(def, colorSpace = SRGBColorSpace) {
        const src = json.textures[def.index];
        const t = await parser.loadTextureImage(
          def.index, src.extensions?.EXT_texture_webp?.source ?? src.source,
        );
        t.colorSpace = colorSpace;
        const sampler = json.samplers?.[src.sampler];
        if (sampler) {
          if (sampler.wrapS != null) t.wrapS = wrapFromGL[sampler.wrapS] ?? RepeatWrapping;
          if (sampler.wrapT != null) t.wrapT = wrapFromGL[sampler.wrapT] ?? RepeatWrapping;
          if (sampler.magFilter != null)
            t.magFilter = filterFromGL[sampler.magFilter] ?? LinearFilter;
          if (sampler.minFilter != null)
            t.minFilter = filterFromGL[sampler.minFilter] ?? LinearMipmapLinearFilter;
        }
        // Not yet drawn: the fragment shader always samples uv (TEXCOORD_0).
        // Set it anyway, as three does, so shaders can wire channel
        // selection up without this loader changing again - told to shaders.
        if (def.texCoord) t.channel = def.texCoord;
        const transform = def.extensions?.KHR_texture_transform;
        if (transform) {
          if (transform.texCoord != null) t.channel = transform.texCoord;
          if (transform.offset) t.offset.fromArray(transform.offset);
          if (transform.scale) t.repeat.fromArray(transform.scale);
          if (transform.rotation) t.rotation = transform.rotation;
          t.updateMatrix();
        }
        t.needsUpdate = true;
        return t;
      }
      function mapOf(def, colorSpace) {
        if (def?.index == null) return undefined;
        const transform = def.extensions?.KHR_texture_transform;
        const key = [
          def.index,
          colorSpace,
          def.texCoord ?? "",
          transform ? JSON.stringify(transform) : "",
        ].join(":");
        if (!maps.has(key)) maps.set(key, texture(def, colorSpace));
        return maps.get(key);
      }
      const ready = (json.materials ?? []).map(async (m, i) => {
          const sg = m.extensions?.KHR_materials_pbrSpecularGlossiness;
          const specDef = sg?.specularGlossinessTexture;
          const p = sg
              ? {
                  baseColorFactor: sg.diffuseFactor,
                  baseColorTexture: sg.diffuseTexture,
                  metallicFactor: 0,
                  roughnessFactor: 1 - (sg.glossinessFactor ?? 1),
                }
              : (m.pbrMetallicRoughness ?? {}),
            rgba = p.baseColorFactor ?? [1, 1, 1, 1],
            baseColorDef = p.baseColorTexture,
            metallicRoughnessDef = p.metallicRoughnessTexture,
            normalDef = m.normalTexture,
            occlusionDef = m.occlusionTexture,
            emissiveDef = m.emissiveTexture;
          const M = m.extensions?.KHR_materials_unlit
            ? MeshBasicMaterial
            : MeshStandardMaterial;
          const mat = new M({
            name: m.name ?? "",
            color: new Color(...rgba),
            emissive: new Color(...(m.emissiveFactor ?? [0, 0, 0])),
            map: await mapOf(baseColorDef, SRGBColorSpace),
            ...(sg
              ? {
                  specularGlossinessMap: await mapOf(specDef, SRGBColorSpace),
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
                  roughnessMap: await mapOf(metallicRoughnessDef, NoColorSpace),
                  metalnessMap: await mapOf(metallicRoughnessDef, NoColorSpace),
                  normalMap: await mapOf(normalDef, NoColorSpace),
                  normalScale: new Vector2(
                    normalDef?.scale ?? 1,
                    normalDef?.scale ?? 1,
                  ),
                  aoMap: await mapOf(occlusionDef, NoColorSpace),
                  aoMapIntensity: occlusionDef?.strength ?? 1,
                  emissiveMap: await mapOf(emissiveDef, SRGBColorSpace),
                }
              : {}),
          });
          if (m.extras) mat.userData = { ...mat.userData, ...m.extras };
          associations.set(mat, { materials: i });
          return mat;
        });
      materials.push(...ready);
      const resolvedMaterials = await Promise.all(ready.map((_, i) => parser.getDependency("material", i)));
      const compressed = new Map();
      const primitives=(json.meshes ?? []).flatMap(mesh=>mesh.primitives)
        .filter(p=>p.extensions?.KHR_draco_mesh_compression);
      if (primitives.length && !this.dracoLoader)
        throw Error("A DRACOLoader is required for compressed geometry");
      // Include view validation in each task so all rejections are observed
      // even when a later bufferView is malformed.
      await Promise.all(primitives.map(async p=>{
        const ext=p.extensions.KHR_draco_mesh_compression;
        compressed.set(p,await decodeCompressed(this.dracoLoader,bytes(ext.bufferView),ext,p,json.accessors));
      }));
      const meshes = (json.meshes ?? []).map((m) =>
        m.primitives.map((p) => {
          const mode = p.mode ?? 4;
          // kind: this engine's own draw-mode selector (see node() below),
          // not glTF's mode number. 5 (TRIANGLE_STRIP) and 6 (TRIANGLE_FAN)
          // have no three-style class of their own - three converts both to
          // a plain triangle list (toTrianglesDrawMode), which this engine's
          // draw path already handles as any other indexed mesh.
          const kind = { 0: "points", 1: "lines", 2: "lineloop", 3: "linestrip" }[
            mode
          ] ?? "triangles";
          if (
            ![0, 1, 2, 3, 4, 5, 6].includes(mode) ||
            p.attributes.POSITION == null
          )
            throw Error("Expected static GLB triangles");
          const g = new BufferGeometry();
          if (p.extras) g.userData = { ...p.extras };
          for (const [key, index] of Object.entries(p.attributes))
            g.setAttribute(semantic(key),compressed.get(p)?.[key] ?? attribute(index));
          if (compressed.get(p)?.index) g.setIndex(compressed.get(p).index);
          else if (p.indices != null) g.setIndex(attribute(p.indices));
          // Morph targets are always displacements in glTF, never absolute
          // positions - three's GLTFLoader hardcodes morphTargetsRelative
          // for exactly this reason, so this does too.
          if (p.targets) {
            const targetNames = m.extras?.targetNames;
            g.morphTargetsRelative = true;
            for (const key of ["POSITION", "NORMAL", "COLOR_0"]) {
              if (
                !p.targets.some((t) => t[key] != null) ||
                !g.attributes[names[key]]
              )
                continue;
              const attrName = names[key];
              g.morphAttributes[attrName] = p.targets.map((t, ti) => {
                const base = g.attributes[attrName],
                  a =
                    t[key] != null
                      ? attribute(t[key])
                      : new BufferAttribute(
                          new Float32Array(base.array.length),
                          base.itemSize,
                        );
                a.name = targetNames?.[ti] ?? String(ti);
                return a;
              });
            }
          }
          if (mode === 5 || mode === 6) {
            const count = g.index ? g.index.count : g.attributes.position.count,
              src = (i) => (g.index ? g.index.array[i] : i),
              out = [];
            for (let i = 0; i + 2 < count; i++)
              if (mode === 5)
                out.push(
                  ...(i % 2 ? [src(i + 1), src(i), src(i + 2)] : [src(i), src(i + 1), src(i + 2)]),
                );
              else out.push(src(0), src(i + 1), src(i + 2));
            g.setIndex(out);
          }
          if (kind === "triangles" && !g.attributes.normal)
            g.computeVertexNormals();
          const acc = json.accessors[p.attributes.POSITION];
          if (acc.min && acc.max) {
            g.computeBoundingBox();
            g.computeBoundingSphere();
          }
          const mat = resolvedMaterials[p.material] ?? new MeshStandardMaterial();
          if (kind === "points")
            return [
              g,
              new PointsMaterial({ ...mat, vertexColors: !!g.attributes.color }),
              kind,
            ];
          if (kind !== "triangles")
            return [
              g,
              new LineBasicMaterial({
                ...mat,
                vertexColors: !!g.attributes.color,
              }),
              kind,
            ];
          if (g.attributes.color) {
            const copy = mat.clone();
            copy.vertexColors = true;
            return [g, copy, kind];
          }
          return [g, mat, kind];
        }),
      );
      const seen = new Set(),
        nodes = new Map(),
        bindings = [];
      const joints = new Set(json.skins?.flatMap((s) => s.joints));
      const targets = new Set(
        json.animations?.flatMap((a) => a.channels.map((c) => c.target.node)),
      );
      const usedNames = new Set();
      const namesByIndex = (json.nodes ?? []).map((n, i) => {
        const base = PropertyBinding.sanitizeNodeName(n.name || (targets.has(i) ? "node_" + i : ""));
        if (!base) return "";
        let value = base, suffix = 0;
        while (usedNames.has(value)) value = base + "_" + ++suffix;
        usedNames.add(value);
        return value;
      });
      const nodeName = (i) => namesByIndex[i];
      // KHR_lights_punctual: colour is linear (not sRGB, unlike every map
      // above), and a light's own position/rotation come from its node, so
      // the Light itself stays at the origin and is just added as a child.
      const lightDefs = json.extensions?.KHR_lights_punctual?.lights ?? [];
      function light(index) {
        const def = lightDefs[index],
          color = new Color(1, 1, 1);
        if (def.color) color.setRGB(...def.color);
        const intensity = def.intensity ?? 1,
          distance = def.range ?? 0;
        let l;
        if (def.type === "directional") {
          l = new DirectionalLight(color, intensity);
          l.target.position.set(0, 0, -1);
          l.add(l.target);
        } else if (def.type === "point") {
          l = new PointLight(color, intensity, distance);
        } else if (def.type === "spot") {
          const inner = def.spot?.innerConeAngle ?? 0,
            outer = def.spot?.outerConeAngle ?? Math.PI / 4;
          l = new SpotLight(color, intensity, distance, outer, 1 - inner / outer);
          l.target.position.set(0, 0, -1);
          l.add(l.target);
        } else throw Error("Unknown KHR_lights_punctual type: " + def.type);
        l.position.set(0, 0, 0);
        l.name = def.name ?? "";
        return l;
      }

      function node(i) {
        if (seen.has(i)) throw Error("Repeated GLB child");
        seen.add(i);
        const n = json.nodes[i],
          parts =
            meshes[n.mesh]?.map(([geometry, material, kind], j) => {
              const part =
                kind === "points"
                  ? new Points(geometry, material)
                  : kind === "lines"
                    ? new LineSegments(geometry, material)
                    : kind === "lineloop"
                      ? new LineLoop(geometry, material)
                      : kind === "linestrip"
                        ? new Line(geometry, material)
                        : n.skin == null
                          ? new Mesh(geometry, material)
                          : new SkinnedMesh(geometry, material);
              if (kind === "triangles" && n.skin != null) {
                // Exporters leave weights that don't add up to one.
                part.normalizeSkinWeights();
                bindings.push([part, json.skins[n.skin]]);
              }
              associations.set(part, { meshes: n.mesh, primitives: j });
              const mesh = json.meshes[n.mesh];
              part.name = (mesh.name || "mesh_" + n.mesh) + (j ? "_" + j : "");
              if (mesh.extras) part.userData = { ...mesh.extras };
              // Node-level weights override the mesh's own defaults (glTF
              // 2.0, "weights" §5.26.2); updateMorphTargets builds
              // morphTargetDictionary/Influences from morphAttributes, same
              // as three's GLTFLoader - a no-op until that method lands.
              const weights = n.weights ?? json.meshes[n.mesh].weights;
              part.updateMorphTargets?.();
              weights?.forEach((w, wi) => {
                if (part.morphTargetInfluences) part.morphTargetInfluences[wi] = w;
              });
              return part;
            }) ?? [];
        const obj = joints.has(i)
          ? new Bone().add(...parts)
          : parts.length === 1
            ? parts[0]
            : new Group().add(...parts);
        nodes.set(i, obj);
        sceneNodes.set(i, obj);
        associations.set(obj, { ...associations.get(obj), nodes: i });
        obj.name = nodeName(i) || json.meshes?.[n.mesh]?.name || "";
        if (n.name) obj.userData.name = n.name;
        if (n.extras) obj.userData = { ...obj.userData, ...n.extras };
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
        const lightIndex = n.extensions?.KHR_lights_punctual?.light;
        if (lightIndex != null) obj.add(light(lightIndex));
        return obj;
      }
      const scenes = json.scenes.map((s) => {
        seen.clear();
        nodes.clear();
        bindings.length = 0;
        const group = new Group();
        group.name = s.name ?? "";
        if (s.extras) group.userData = { ...s.extras };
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
              a.channels.flatMap((channel) => {
                const sampler = a.samplers[channel.sampler];
                if (
                  !["LINEAR", "STEP"].includes(sampler.interpolation ?? "LINEAR")
                )
                  throw Error("Unsupported GLB animation channel");
                const times = attribute(sampler.input).array;
                // "weights" interleaves every morph target's weight per
                // keyframe in one accessor - three's GLTFLoader splits that
                // into one scalar track per target, named the same way
                // updateMorphTargets() names morphTargetDictionary's own
                // entries, so PropertyBinding resolves either by name or by
                // index the same way for both the static and animated case.
                if (channel.target.path === "weights") {
                  const meshDef = json.meshes[json.nodes[channel.target.node].mesh],
                    targetNames = meshDef.extras?.targetNames,
                    count = meshDef.primitives[0].targets.length,
                    values = attribute(sampler.output).array;
                  // A mesh of several parts is a group, and each part morphs.
                  const morphing = [];
                  nodes.get(channel.target.node)?.traverse((o) => {
                    if (o.morphTargetInfluences) morphing.push(o.name || o.uuid);
                  });
                  return morphing.flatMap((name) =>
                    Array.from({ length: count }, (_, ti) => ({
                      name:
                        name +
                        ".morphTargetInfluences[" +
                        (targetNames?.[ti] ?? ti) +
                        "]",
                      times,
                      values: values.filter((_, k) => k % count === ti),
                      interpolation: sampler.interpolation,
                    })),
                  );
                }
                const property = {
                  translation: "position",
                  rotation: "quaternion",
                  scale: "scale",
                }[channel.target.path];
                if (!property) throw Error("Unsupported GLB animation channel");
                return [
                  {
                    name: nodeName(channel.target.node) + "." + property,
                    times,
                    values: attribute(sampler.output).array,
                    interpolation: sampler.interpolation,
                  },
                ];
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
