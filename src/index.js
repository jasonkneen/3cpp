import { RepeatWrapping } from "./core.js";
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
  return {
    name: "WebAssembly / WebGL 2",
    activate() {
      wasm._activate(id);
    },
    // Use the engine texture registry so material draws can sample the attachment.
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
      if (texture?.wrapS === RepeatWrapping)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      if (texture?.wrapT === RepeatWrapping)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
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
