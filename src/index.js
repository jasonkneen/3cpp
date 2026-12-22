import { NearestFilter, RepeatWrapping } from "./core.js";
import { drawFloats, mapSlots } from "./materials.js";
import { copy, heap, scene, scratch, wasm } from "./native.js";
import { makeRenderer } from "./renderer.js";
export * from "./core.js";
export * as TSL from "./tsl.js";
// Where each part of a draw sits, in words. It matches Call in cpp/web.cpp.
const at = {
  program: 256,
  sun: 266,
  local: 267,
  probe: 268,
  radiance: 270,
  textures: 274,
  values: 292,
};
const KEEP = 0xffffffff,
  NOTHING = 0xfffffffe;
const sampling = (t) =>
  (t?.minFilter === NearestFilter ? 1 : 0) |
  (t?.magFilter === NearestFilter ? 2 : 0) |
  (t?.wrapS === RepeatWrapping ? 4 : 0) |
  (t?.wrapT === RepeatWrapping ? 8 : 0) |
  (t?.wrapR === RepeatWrapping ? 16 : 0);
// Writes a uniform's value as floats, whatever kind of object holds it.
function flatten(v, out, offset, size) {
  if (typeof v === "number" || typeof v === "boolean") {
    out[offset] = v;
    return;
  }
  v = v.elements ?? v.toArray?.() ?? v;
  if (typeof v[0] === "object")
    v = Array.from(v).flatMap((x) => x.elements ?? x.toArray());
  for (let i = 0, n = Math.min(size, v.length); i < n; i++)
    out[offset + i] = v[i];
}
function web(canvas, opts) {
  const key = "!3cpp",
    ptr = wasm.stringToNewUTF8(key);
  wasm.specialHTMLTargets[key] = canvas;
  const id = wasm._create(
    ptr,
    !!opts.antialias,
    !!opts.alpha,
    !!opts.preserveDrawingBuffer,
  );
  delete wasm.specialHTMLTargets[key];
  wasm._free(ptr);
  if (!id) throw Error("3cpp needs a WebGL 2 context");
  const gl = canvas.getContext("webgl2"),
    extras = new Map(),
    programs = new Map(),
    adopted = new WeakMap(),
    call = scratch(),
    pass = scratch();
  let adoptedSerial = 0x80000000,
    widest = 0,
    block = {},
    // What the engine has been told about this pass.
    eye = false,
    sun = null,
    local = null;
  const clearPass = () => {
    eye = false;
    sun = local = null;
  };
  // The next draw, built up in the engine's memory.
  function next() {
    const p = call.reserve((at.values + widest) * 4) >> 2;
    return { p, ...heap() };
  }
  const clearCall = () => {
    const { p, u32, f32 } = next();
    u32[p + at.sun] = u32[p + at.local] = 0;
    f32.fill(0, p + at.probe, p + at.textures);
    u32.fill(KEEP, p + at.textures, p + at.values);
  };
  clearCall();
  const setTexture = (unit, texture) => {
    const { p, u32 } = next();
    u32[p + at.textures + unit] = texture ?? NOTHING;
  };
  // Engine textures go by number. A foreign one is given a number of its own.
  function textureId(t) {
    if (typeof t !== "object") return t;
    let known = adopted.get(t);
    if (known === undefined) {
      known = adoptedSerial++;
      adopted.set(t, known);
      const name = wasm.GL.getNewId(wasm.GL.textures);
      wasm.GL.textures[name] = t;
      wasm._adoptTexture(known, name, false);
    }
    return known;
  }
  const handle = (id) => wasm.GL.textures[wasm._textureName(id)];
  const batches = new WeakMap();
  let batchSerial = 0,
    disposed = false;
  const dropCopies = (batch) => {
    if (disposed) return;
    wasm._activate(id);
    wasm._dropCopies(batch);
  };
  // Many games drop an InstancedMesh without disposing it.
  const lost = new FinalizationRegistry(dropCopies);
  return {
    ...scene,
    textureHandle: handle,
    programHandle: (id) => wasm.GL.programs[wasm._programName(id)],
    forget() {
      wasm._forget();
      clearPass();
    },
    lights(data) {
      if (!data.length) return;
      wasm._activate(id);
      wasm._lights(pass.put(data), data.byteLength);
    },
    uploadPlanes(id, g, wire, loop, skin) {
      const { position, normal, color, uv, lineDistance } = g.attributes;
      const planes = [position, normal, color, uv, lineDistance];
      const sizes = [3, 3, 3, 2, 1];
      if (
        !position ||
        !Number.isInteger(position.count) ||
        planes.some(
          (a, i) =>
            a &&
            (a.itemSize !== sizes[i] ||
              a.count !== position.count ||
              a.data ||
              !(a.array instanceof Float32Array) ||
              a.array.length !== a.count * a.itemSize),
        )
      )
        return;
      const indices = g.index ? Uint32Array.from(g.index.array) : null;
      const pointers = [];
      try {
        for (const a of planes) pointers.push(a ? copy(a.array) : 0);
        pointers.push(indices ? copy(indices) : 0);
        let bones = 0;
        if (skin) {
          const { skinIndex, skinWeight } = g.attributes;
          for (const a of [skinIndex, skinWeight])
            if (
              a?.itemSize !== 4 ||
              a.count !== position.count ||
              a.data ||
              a.array.length !== position.count * 4
            )
              throw Error("Invalid joint data");
          const matrices = skin.palette();
          bones = matrices.length / 16;
          if (!bones) throw Error("Skeleton has no bones");
          pointers.push(copy(Uint32Array.from(skinIndex.array)));
          pointers.push(copy(Float32Array.from(skinWeight.array)));
          pointers.push(copy(matrices));
        }
        const count = wasm._uploadPlanes(
          id,
          position.count,
          ...pointers.slice(0, 6),
          indices?.length ?? position.count,
          !!wire,
          !!loop,
          pointers[6] ?? 0,
          pointers[7] ?? 0,
          pointers[8] ?? 0,
          bones,
        );
        if (count === -2) throw RangeError("Invalid joint index");
        if (count < 0) throw RangeError("Index outside vertex array");
        return count;
      } finally {
        for (const ptr of pointers) wasm._free(ptr);
      }
    },
    name: "WebAssembly / WebGL 2",
    activate() {
      wasm._activate(id);
    },
    // Use the engine texture registry so material draws can sample the attachment.
    compileProbe() {
      wasm._activate(id);
      if (!wasm._compileProbe()) throw Error("Probe shader compilation failed");
    },
    filterProbe(src, dst, size, levels) {
      wasm._activate(id);
      if (!wasm._filterProbe(src, dst, size, levels))
        throw Error("Probe filtering failed");
    },
    shadow(key, shadow, texture, world) {
      if (texture == null) return;
      const { p, u32 } = next();
      u32[p + at.sun] = 1;
      if (sun === shadow) return;
      sun = shadow;
      const data = new Float32Array(20);
      data.set([
        shadow.intensity,
        shadow.bias ?? 0,
        shadow.normalBias ?? 0,
        shadow.radius ?? 1,
      ]);
      data.set(shadow.matrix.clone().multiply(world).elements, 4);
      wasm._setSun(pass.put(data), texture);
    },
    backdrop(renderer) {
      wasm._backdrop(!!renderer.target, gl.getContextAttributes().alpha);
    },
    // Shadow tables are sent once for each frame's atlas.
    localShadows(key, state, receive, resolve) {
      if (!state || !receive) return;
      const { p, u32 } = next();
      u32[p + at.local] = 1;
      if (local === state) return;
      local = state;
      const { tile, range, filter, matrix, axes } = state;
      const data = new Float32Array(278);
      data.set(tile);
      data.set(range, 32);
      data.set(filter, 64);
      data.set(matrix, 96);
      data.set(axes, 224);
      wasm._setLocal(pass.put(data), resolve(state.texture));
    },
    // The filtered environment atlas a physical material is lit by.
    radiance(key, texture, info) {
      const { p, f32 } = next();
      f32.set(info, p + at.radiance);
      setTexture(11, texture);
    },
    environment(key, texture, levels, intensity) {
      const { p, f32 } = next();
      f32[p + at.probe] = levels;
      f32[p + at.probe + 1] = intensity;
      setTexture(15, texture);
    },
    cubeAttachment(i, size, half) {
      wasm._activate(id);
      wasm._cubeAttachment(i, size, half);
      return handle(i);
    },
    attachment(i, w, h) {
      wasm._activate(id);
      wasm._texture(i, w, h, 0, false, 0);
      return handle(i);
    },
    begin(w, h, r, g, b, a, renderer) {
      wasm._activate(id);
      clearPass();
      clearCall();
      if (
        !renderer.target &&
        renderer.autoClear &&
        renderer.autoClearDepth &&
        renderer.autoClearColor &&
        !renderer.scissorTest
      ) {
        wasm._begin(w, h, r, g, b, a);
        renderer._applyViewport();
        return;
      }
      renderer._applyViewport();
      gl.clearColor(r, g, b, a);
      if (renderer.autoClear || renderer._background)
        renderer.clear(
          renderer.autoClearColor,
          renderer.autoClearDepth,
          renderer.autoClearStencil,
          true,
        );
      wasm._forget();
    },
    upload(i, v, ix) {
      const va = copy(v),
        ib = copy(ix);
      wasm._upload(i, va, v.length / 11, ib, ix.length);
      wasm._free(va);
      wasm._free(ib);
    },
    dataTexture(i, t) {
      const { data, width: w, height: h, depth: d = 1 } = t.image;
      const layers = t.isData3DTexture ? d : 0;
      const channels = data.length / (w * h * d);
      if (![1, 2, 3, 4].includes(channels))
        throw Error("Unsupported channel count " + channels);
      const kind =
        data instanceof Uint16Array ? 1 : data instanceof Float32Array ? 2 : 0;
      const p = copy(data);
      wasm._dataTexture(i, w, h, layers, channels, kind, p, sampling(t));
      wasm._free(p);
    },
    texture(i, w, h, data, srgb, texture) {
      const p = copy(data);
      wasm._texture(i, w, h, p, srgb, sampling(texture));
      wasm._free(p);
      // Preserve authored coverage masks for cutout foliage at distance.
      if (texture?.image && texture.mipmaps?.[0] === texture.image)
        texture.mipmaps.slice(1).forEach(({ width, height, data }, level) => {
          const p = copy(data);
          wasm._textureLevel(i, level + 1, width, height, p, srgb);
          wasm._free(p);
        });
    },
    uniforms(key, values, camera, renderer) {
      if (!eye) {
        eye = true;
        const world = camera.matrixWorld.elements;
        wasm._setEye(
          pass.put(
            Float32Array.of(
              ...camera.matrixWorldInverse.elements,
              world[12],
              world[13],
              world[14],
              +!!camera.isOrthographicCamera,
              renderer.toneMappingExposure ?? 1,
              2 / Math.log2(camera.far + 1),
            ),
          ),
        );
      }
      const { params, data } = programs.get(key);
      for (const { name, offset, size } of params) {
        const v = values[name]?.value;
        if (v != null) flatten(v, data, offset, size);
      }
    },
    bindSamplers(key, uniforms, resolve) {
      programs.get(key).samplers.forEach((name, i) => {
        const value = uniforms[name]?.value;
        if (!value) throw Error("Unbound texture " + name);
        setTexture(
          1 + i,
          textureId(
            value.isExternalTexture ? value.sourceTexture : resolve(value),
          ),
        );
      });
    },
    maps(key, material, units, resolve) {
      const { data, named } = programs.get(key);
      const put = (name, v) => {
        const param = named.get(name);
        if (param) flatten(v, data, param.offset, param.size);
      };
      put("mapStrength", [
        material.normalScale?.x ?? 1,
        material.normalScale?.y ?? 1,
        material.aoMapIntensity ?? 1,
      ]);
      for (let i = 0; i < units.length; i++) {
        if (units[i] !== i) continue;
        const texture = material[mapSlots[i]];
        if (texture.matrixAutoUpdate) texture.updateMatrix();
        put("uvTransform" + i, texture.matrix);
        if (i)
          setTexture(
            i,
            textureId(
              texture.isExternalTexture
                ? texture.sourceTexture
                : resolve(texture),
            ),
          );
      }
    },
    compile(id, vs, fs) {
      const a = wasm.stringToNewUTF8(vs),
        b = wasm.stringToNewUTF8(fs);
      try {
        if (!wasm._compileProgram(id, a, b))
          throw Error("3cpp shader compilation failed");
      } finally {
        wasm._free(a);
        wasm._free(b);
      }
      const samplers = [],
        params = [];
      for (const line of wasm
        .UTF8ToString(wasm._programInputs(id))
        .split("\n")) {
        const [name, offset, size] = line.split(" ");
        if (size) params.push({ name, offset: +offset, size: +size });
        else if (name) samplers.push(name);
      }
      const length = params.reduce((n, p) => Math.max(n, p.offset + p.size), 0);
      programs.set(id, {
        samplers,
        params,
        named: new Map(params.map((p) => [p.name, p])),
        data: new Float32Array(length),
      });
      if (length > widest) {
        widest = length;
        // Growing the buffer loses what it held.
        clearCall();
      }
    },
    // Uploads every copy's matrix and colour when they change. Returns nothing
    // if this mesh's copies have to be drawn one at a time.
    copies(o, mesh) {
      const { instanceMatrix: m, instanceColor: c } = o;
      const packed = (a, size) =>
        a.itemSize === size && !a.data && a.array instanceof Float32Array;
      // Copies use the last five of the sixteen attribute locations.
      if (
        !packed(m, 16) ||
        (c && !packed(c, 3)) ||
        extras.get(mesh)?.some((_, slot) => slot >= 7)
      )
        return;
      let batch = batches.get(o);
      if (!batch) {
        const made = (batch = { id: ++batchSerial });
        batches.set(o, made);
        lost.register(o, made.id, made);
        const free = () => {
          o.removeEventListener("dispose", free);
          batches.delete(o);
          lost.unregister(made);
          dropCopies(made.id);
        };
        o.addEventListener("dispose", free);
      }
      const state = [m.array, m.version, c?.array, c?.version];
      if (!batch.state || state.some((x, i) => x !== batch.state[i])) {
        const matrices = copy(m.array),
          colors = c ? copy(c.array) : 0;
        batch.mirrored = wasm._uploadCopies(
          batch.id,
          matrices,
          m.count,
          colors,
          c?.count ?? 0,
        );
        wasm._free(matrices);
        wasm._free(colors);
        batch.state = state;
        batch.count = Math.min(m.count, c?.count ?? Infinity);
      }
      return batch.mirrored === 2 ? undefined : batch;
    },
    draw(program, i, t, d, flags, mode, first, n, copies, batch, depth, item) {
      const { p, u32, f32 } = next(),
        { data } = programs.get(program);
      if (d !== block.whole)
        block = { whole: d, head: d.subarray(0, drawFloats) };
      f32.set(block.head, p);
      const a = p + at.program;
      u32[a] = program;
      u32[a + 1] = i;
      u32[a + 2] = flags;
      u32[a + 3] = mode;
      u32[a + 4] = first;
      u32[a + 5] = n;
      u32[a + 6] = copies;
      u32[a + 7] = batch;
      u32[a + 8] = depth;
      u32[a + 9] = item;
      u32[p + at.textures] = textureId(t);
      f32.set(data, p + at.values);
      wasm._draw(p << 2);
    },
    // Clears what the last object asked for, ready for the next one.
    drawn: clearCall,
    end() {
      wasm._finish();
      clearPass();
    },
    // Instanced values step once per copy, or are set by instanceValue when
    // the copies are drawn one at a time.
    attribute(mesh, slot, a, together) {
      const list = extras.get(mesh) ?? [];
      const version = a.data?.version ?? a.version;
      const single = !!a.isInstancedBufferAttribute && !together;
      if (
        list[slot]?.a === a &&
        list[slot].version === version &&
        list[slot].single === single
      )
        return;
      const array = single
        ? null
        : a.array instanceof Float32Array && !a.data
          ? a.array
          : Float32Array.from({ length: a.count * a.itemSize }, (_, i) =>
              a.getComponent(Math.floor(i / a.itemSize), i % a.itemSize),
            );
      const ptr = array ? copy(array) : 0;
      try {
        const divisor = a.isInstancedBufferAttribute
          ? (a.meshPerAttribute ?? 1)
          : 0;
        if (!wasm._attribute(mesh, slot, a.itemSize, ptr, a.count, divisor))
          throw Error("Invalid shader attribute slot " + slot);
      } finally {
        if (ptr) wasm._free(ptr);
      }
      list[slot] = { a, version, single };
      extras.set(mesh, list);
    },
    instanceValue(slot, a, i) {
      const idx = Math.floor(i / (a.meshPerAttribute ?? 1));
      wasm._constant(
        slot,
        a.getX(idx),
        a.itemSize > 1 ? a.getY(idx) : 0,
        a.itemSize > 2 ? a.getZ(idx) : 0,
        a.itemSize > 3 ? a.getW(idx) : 1,
      );
    },
    release(i, texture) {
      if (!texture) extras.delete(i);
      wasm._activate(id);
      wasm._release(i, texture);
    },
    dispose() {
      disposed = true;
      call.free();
      pass.free();
      wasm._destroy(id);
    },
  };
}
export const WebGLRenderer = makeRenderer(web);
export { WebGPURenderer } from "./webgpu.js";
export * from "./constants.js";
export * from "./spatial.js";
export * from "./animation.js";
export * from "./objects.js";
export * from "./resources.js";
export { OrbitControls } from "./orbit.js";
export { GLTFLoader } from "./gltf.js";
export { DRACOLoader } from "./draco.js";
import { mergeWith } from "./weld.js";
export const mergeVertices = (geometry, tolerance = 1e-4) =>
  mergeWith(wasm, geometry, Math.max(Number.EPSILON, tolerance));
export * from "./passes.js";
export const DataUtils = {
  toHalfFloat: wasm._toHalf,
  fromHalfFloat: wasm._fromHalf,
};
export * from "./skeleton.js";
export * from "./lines.js";
export * from "./environment.js";
export * from "./effects.js";
export * from "./transform.js";
