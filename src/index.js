import { NearestFilter, RepeatWrapping } from "./core.js";
import { drawFloats, mapSlots } from "./materials.js";
import createEngine from "../dist/engine.mjs";
import { makeRenderer } from "./renderer.js";
export * from "./core.js";
const wasm = await createEngine();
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
    textures = new Map(),
    programs = new Map();
  const uniform = wasm._malloc(drawFloats * 4);
  function copy(a) {
    const p = wasm._malloc(a.byteLength);
    wasm.HEAPU8.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), p);
    return p;
  }
  let sortBuffer = 0,
    capacity = 0;
  return {
    sortQueue(items) {
      const count = items.length;
      if (count < 2) return;
      if (count > capacity) {
        wasm._free(sortBuffer);
        capacity = count * 2;
        sortBuffer = wasm._malloc(capacity * 32);
      }
      const source = items.slice();
      const keys = new Float64Array(wasm.HEAPU8.buffer, sortBuffer, count * 4);
      for (let i = 0, j = 0; i < count; i++) {
        const { o, m, z } = source[i];
        keys[j++] = Number(!!m.transparent);
        keys[j++] = o.renderOrder;
        keys[j++] = z;
        keys[j++] = i;
      }
      wasm._sortQueue(sortBuffer, count);
      const sorted = new Float64Array(
        wasm.HEAPU8.buffer,
        sortBuffer,
        count * 4,
      );
      for (let i = 0; i < count; i++) items[i] = source[sorted[i * 4 + 3]];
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
    cubeAttachment(i, size, half) {
      wasm._activate(id);
      wasm._cubeAttachment(i, size, half);
      const handle = gl.getParameter(gl.TEXTURE_BINDING_CUBE_MAP);
      textures.set(i, handle);
      return handle;
    },
    attachment(i, w, h) {
      wasm._activate(id);
      wasm._texture(i, w, h, 0, false);
      const gl = canvas.getContext("webgl2");
      const handle = gl.getParameter(gl.TEXTURE_BINDING_2D);
      textures.set(i, handle);
      return handle;
    },
    begin(w, h, r, g, b, a, renderer) {
      wasm._activate(id);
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
      const gl = renderer.getContext();
      renderer._applyViewport();
      gl.clearColor(r, g, b, a);
      if (renderer.autoClear || renderer._background)
        renderer.clear(
          renderer.autoClearColor,
          renderer.autoClearDepth,
          renderer.autoClearStencil,
          true,
        );
    },
    upload(i, v, ix) {
      const va = copy(v),
        ib = copy(ix);
      wasm._upload(i, va, v.length / 11, ib, ix.length);
      wasm._free(va);
      wasm._free(ib);
    },
    texture(i, w, h, data, srgb, texture) {
      const p = copy(data);
      wasm._texture(i, w, h, p, srgb);
      wasm._free(p);
      textures.set(i, gl.getParameter(gl.TEXTURE_BINDING_2D));
      if (texture?.minFilter === NearestFilter)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      if (texture?.magFilter === NearestFilter)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      if (texture?.wrapS === RepeatWrapping)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      if (texture?.wrapT === RepeatWrapping)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    },
    bindSamplers(key, uniforms, resolve) {
      const record = programs.get(key);
      if (!record?.samplers) return;
      gl.useProgram(record.program);
      for (const [i, name] of record.samplers.entries()) {
        const value = uniforms[name]?.value;
        if (!value) throw Error("Unbound texture " + name);
        const handle = textures.get(resolve(value));
        gl.activeTexture(gl.TEXTURE1 + i);
        gl.bindTexture(gl.TEXTURE_2D, handle);
        gl.activeTexture(gl.TEXTURE0);
      }
    },
    maps(key, material, units, resolve) {
      const { program, transforms, strength } = programs.get(key);
      gl.useProgram(program);
      gl.uniform3f(
        strength,
        material.normalScale?.x ?? 1,
        material.normalScale?.y ?? 1,
        material.aoMapIntensity ?? 1,
      );
      for (let i = 0; i < units.length; i++) {
        if (units[i] !== i) continue;
        const texture = material[mapSlots[i]];
        if (texture.matrixAutoUpdate) texture.updateMatrix();
        gl.uniformMatrix3fv(transforms[i], false, texture.matrix.elements);
        if (i) {
          const handle = textures.get(resolve(texture));
          gl.activeTexture(gl.TEXTURE0 + i);
          gl.bindTexture(gl.TEXTURE_2D, handle);
          gl.activeTexture(gl.TEXTURE0);
        }
      }
    },
    compile(id, vs, fs) {
      const a = wasm.stringToNewUTF8(vs),
        b = wasm.stringToNewUTF8(fs);
      try {
        if (!wasm._compileProgram(id, a, b))
          throw Error("3cpp shader compilation failed");
        const samplers = Array.from(
          fs.matchAll(/uniform\s+sampler2D\s+(\w+)\s*;/g),
          (m) => m[1],
        ).filter((x) => x !== "baseMap");
        if (samplers.length) {
          const program = gl.getParameter(gl.CURRENT_PROGRAM);
          samplers.forEach((name, i) =>
            gl.uniform1i(gl.getUniformLocation(program, name), 1 + i),
          );
          programs.set(id, { program, samplers });
        }
        if (fs.includes("uniform highp vec3 mapStrength;")) {
          const program = gl.getParameter(gl.CURRENT_PROGRAM);
          const loc = (name) => gl.getUniformLocation(program, name);
          const transforms = mapSlots.map((_, i) => {
            if (i) gl.uniform1i(loc("detailMap" + i), i);
            return loc("uvTransform" + i);
          });
          programs.set(id, {
            program,
            transforms,
            strength: loc("mapStrength"),
          });
        }
      } finally {
        wasm._free(a);
        wasm._free(b);
      }
    },
    draw(program, i, t, d, state, mode, first, n) {
      wasm.HEAPU8.set(new Uint8Array(d.buffer), uniform);
      wasm._draw(program, i, t, uniform, state, mode, first, n);
    },
    end() {},
    release(i, texture) {
      wasm._activate(id);
      if (texture) textures.delete(i);
      wasm._release(i, texture);
    },
    dispose() {
      wasm._free(sortBuffer);
      wasm._free(uniform);
      wasm._destroy(id);
    },
  };
}
export const WebGLRenderer = makeRenderer(web);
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
