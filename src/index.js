import { NearestFilter, RepeatWrapping } from "./core.js";
import { drawFloats, mapSlots } from "./materials.js";
import createEngine from "../dist/engine.mjs";
import { makeRenderer } from "./renderer.js";
export * from "./core.js";
export * as TSL from "./tsl.js";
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
    rawTextures = new Set(),
    extras = new Map(),
    textures = new Map(),
    programs = new Map();
  const lightBuffer = gl.createBuffer();
  gl.bindBufferBase(gl.UNIFORM_BUFFER, 1, lightBuffer);
  gl.bufferData(gl.UNIFORM_BUFFER, 16384, gl.DYNAMIC_DRAW);
  const uniform = wasm._malloc(drawFloats * 4);
  function copy(a) {
    const p = wasm._malloc(a.byteLength);
    wasm.HEAPU8.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), p);
    return p;
  }
  let backdropTexture, backdropDecode;
  let sortBuffer = 0,
    capacity = 0;
  return {
    textureHandle: (id) => textures.get(id),
    programHandle: (id) => programs.get(id)?.program,
    lights(data) {
      if (!data.length) return;
      gl.bindBufferBase(gl.UNIFORM_BUFFER, 1, lightBuffer);
      gl.bufferSubData(gl.UNIFORM_BUFFER, 0, data);
    },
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
        keys[j++] = Number(
          !!m.transparent || m.transmission > 0 || !!m.transmissionNode,
        );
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
    compileProbe() {
      wasm._activate(id);
      if (!wasm._compileProbe()) throw Error("Probe shader compilation failed");
    },
    filterProbe(src, dst, size, levels) {
      wasm._activate(id);
      if (!wasm._filterProbe(src, dst, size, levels))
        throw Error("Probe filtering failed");
    },
    shadow(key, shadow, id, world) {
      const record = programs.get(key);
      if (!record.sunParams) return;
      gl.useProgram(record.program);
      gl.uniform4f(
        record.sunParams,
        id == null ? 0 : shadow.intensity,
        shadow?.bias ?? 0,
        shadow?.normalBias ?? 0,
        shadow?.radius ?? 1,
      );
      if (id != null)
        gl.uniformMatrix4fv(
          record.sunMatrix,
          false,
          shadow.matrix.clone().multiply(world).elements,
        );
      gl.activeTexture(gl.TEXTURE14);
      gl.bindTexture(gl.TEXTURE_2D, id == null ? null : textures.get(id));
      gl.activeTexture(gl.TEXTURE0);
    },
    // Shadow tables are uploaded once per program for each frame's atlas.
    // Copies the frame drawn so far, with mips, for transmissive surfaces.
    // A display-encoded frame is rewritten into an sRGB texture, so that
    // filtering and the mip chain average light rather than encoded values.
    backdrop() {
      const target = gl.getParameter(gl.FRAMEBUFFER_BINDING);
      const [x, y, width, height] = gl.getParameter(gl.VIEWPORT);
      backdropTexture ??= gl.createTexture();
      gl.activeTexture(gl.TEXTURE12);
      gl.bindTexture(gl.TEXTURE_2D, backdropTexture);
      gl.copyTexImage2D(
        gl.TEXTURE_2D,
        0,
        target
          ? gl.RGBA16F
          : gl.getContextAttributes().alpha
            ? gl.RGBA8
            : gl.RGB8,
        x,
        y,
        width,
        height,
        0,
      );
      const smooth = (min) => {
        for (const [name, value] of [
          [gl.TEXTURE_MIN_FILTER, min],
          [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
          [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
          [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
        ])
          gl.texParameteri(gl.TEXTURE_2D, name, value);
      };
      if (!target) {
        smooth(gl.NEAREST);
        if (!backdropDecode) {
          const program = gl.createProgram();
          for (const [type, source] of [
            [
              gl.VERTEX_SHADER,
              "#version 300 es\nvoid main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);}",
            ],
            [
              gl.FRAGMENT_SHADER,
              "#version 300 es\nprecision highp float;uniform sampler2D frame;out vec4 o;void main(){vec4 c=texelFetch(frame,ivec2(gl_FragCoord.xy),0);o=vec4(mix(pow(c.rgb*.9478672986+.0521327014,vec3(2.4)),c.rgb*.0773993808,vec3(lessThanEqual(c.rgb,vec3(.04045)))),1.);}",
            ],
          ]) {
            const shader = gl.createShader(type);
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            gl.attachShader(program, shader);
          }
          gl.linkProgram(program);
          gl.useProgram(program);
          gl.uniform1i(gl.getUniformLocation(program, "frame"), 12);
          backdropDecode = {
            program,
            texture: gl.createTexture(),
            fbo: gl.createFramebuffer(),
            vao: gl.createVertexArray(),
          };
        }
        const saved = {
          program: gl.getParameter(gl.CURRENT_PROGRAM),
          vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
          flags: [gl.DEPTH_TEST, gl.BLEND, gl.CULL_FACE, gl.SCISSOR_TEST].map(
            (flag) => [flag, gl.isEnabled(flag)],
          ),
        };
        for (const [flag] of saved.flags) gl.disable(flag);
        gl.activeTexture(gl.TEXTURE11);
        gl.bindTexture(gl.TEXTURE_2D, backdropDecode.texture);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.SRGB8_ALPHA8,
          width,
          height,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          null,
        );
        gl.bindFramebuffer(gl.FRAMEBUFFER, backdropDecode.fbo);
        gl.framebufferTexture2D(
          gl.FRAMEBUFFER,
          gl.COLOR_ATTACHMENT0,
          gl.TEXTURE_2D,
          backdropDecode.texture,
          0,
        );
        gl.viewport(0, 0, width, height);
        gl.useProgram(backdropDecode.program);
        gl.bindVertexArray(backdropDecode.vao);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(x, y, width, height);
        gl.useProgram(saved.program);
        gl.bindVertexArray(saved.vao);
        for (const [flag, on] of saved.flags) if (on) gl.enable(flag);
        gl.activeTexture(gl.TEXTURE12);
        gl.bindTexture(gl.TEXTURE_2D, backdropDecode.texture);
      }
      gl.generateMipmap(gl.TEXTURE_2D);
      smooth(gl.LINEAR_MIPMAP_LINEAR);
      gl.activeTexture(gl.TEXTURE0);
    },
    localShadows(key, state, receive, resolve) {
      const record = programs.get(key);
      if (!record?.localShadow) return;
      const loc = record.localShadow;
      gl.useProgram(record.program);
      gl.uniform1f(loc.on, state && receive ? 1 : 0);
      if (!state) return;
      gl.activeTexture(gl.TEXTURE13);
      gl.bindTexture(gl.TEXTURE_2D, textures.get(resolve(state.texture)));
      if (state.bound !== true) {
        for (const [name, value] of [
          [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
          [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
          [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE],
          [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL],
        ])
          gl.texParameteri(gl.TEXTURE_2D, name, value);
        state.bound = true;
      }
      gl.activeTexture(gl.TEXTURE0);
      if (record.localShadowState === state) return;
      record.localShadowState = state;
      gl.uniform4fv(loc.tile, state.tile);
      gl.uniform4fv(loc.range, state.range);
      gl.uniform4fv(loc.filter, state.filter);
      gl.uniformMatrix4fv(loc.matrix, false, state.matrix);
      gl.uniform3fv(loc.axes, state.axes);
    },
    // Binds the filtered environment atlas a physical material is lit by.
    radiance(key, tex, info) {
      const record = programs.get(key);
      if (!record?.radianceInfo) return;
      gl.useProgram(record.program);
      gl.activeTexture(gl.TEXTURE0 + 11);
      gl.bindTexture(gl.TEXTURE_2D, textures.get(tex));
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform4fv(record.radianceInfo, info);
    },
    environment(key, tex, levels, intensity, view) {
      const { program, envParams, envView } = programs.get(key);
      gl.useProgram(program);
      gl.activeTexture(gl.TEXTURE0 + 15);
      gl.bindTexture(
        gl.TEXTURE_CUBE_MAP,
        tex == null ? null : textures.get(tex),
      );
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform2f(envParams, levels, intensity);
      gl.uniformMatrix4fv(envView, false, view);
    },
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
    dataTexture(i, t) {
      const { data, width: w, height: h, depth: d = 1 } = t.image;
      const channels = data.length / (w * h * d);
      const target = t.isData3DTexture ? gl.TEXTURE_3D : gl.TEXTURE_2D;
      const format = [0, gl.RED, gl.RG, gl.RGB, gl.RGBA][channels];
      if (!format) throw Error("Unsupported channel count " + channels);
      const half = data instanceof Uint16Array,
        full = data instanceof Float32Array;
      const type = half ? gl.HALF_FLOAT : full ? gl.FLOAT : gl.UNSIGNED_BYTE;
      const internal = (
        half
          ? [0, gl.R16F, gl.RG16F, gl.RGB16F, gl.RGBA16F]
          : full
            ? [0, gl.R32F, gl.RG32F, gl.RGB32F, gl.RGBA32F]
            : [0, gl.R8, gl.RG8, gl.RGB8, gl.RGBA8]
      )[channels];
      if (full) gl.getExtension("OES_texture_float_linear");
      const handle = textures.get(i) ?? gl.createTexture();
      textures.set(i, handle);
      rawTextures.add(i);
      gl.bindTexture(target, handle);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      if (t.isData3DTexture)
        gl.texImage3D(target, 0, internal, w, h, d, 0, format, type, data);
      else gl.texImage2D(target, 0, internal, w, h, 0, format, type, data);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texParameteri(
        target,
        gl.TEXTURE_MIN_FILTER,
        t.minFilter === NearestFilter ? gl.NEAREST : gl.LINEAR,
      );
      gl.texParameteri(
        target,
        gl.TEXTURE_MAG_FILTER,
        t.magFilter === NearestFilter ? gl.NEAREST : gl.LINEAR,
      );
      for (const [axis, key] of [
        [gl.TEXTURE_WRAP_S, "wrapS"],
        [gl.TEXTURE_WRAP_T, "wrapT"],
        [gl.TEXTURE_WRAP_R, "wrapR"],
      ])
        if (t.isData3DTexture || key !== "wrapR")
          gl.texParameteri(
            target,
            axis,
            t[key] === RepeatWrapping ? gl.REPEAT : gl.CLAMP_TO_EDGE,
          );
    },
    texture(i, w, h, data, srgb, texture) {
      const p = copy(data);
      wasm._texture(i, w, h, p, srgb);
      wasm._free(p);
      textures.set(i, gl.getParameter(gl.TEXTURE_BINDING_2D));
      // Preserve authored coverage masks for cutout foliage at distance.
      if (texture?.image && texture.mipmaps?.[0] === texture.image)
        texture.mipmaps.slice(1).forEach(({ width, height, data }, i) => {
          gl.texImage2D(
            gl.TEXTURE_2D,
            i + 1,
            srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8,
            width,
            height,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            data,
          );
        });
      if (texture?.minFilter === NearestFilter)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      if (texture?.magFilter === NearestFilter)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      if (texture?.wrapS === RepeatWrapping)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      if (texture?.wrapT === RepeatWrapping)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    },
    uniforms(key, values, camera, renderer) {
      const record = programs.get(key);
      if (!record?.params?.length) return;
      gl.useProgram(record.program);
      for (const { location, name, type } of record.params) {
        let v =
          name === "toneMappingExposure"
            ? (renderer.toneMappingExposure ?? 1)
            : name === "logDepthBufFC"
              ? 2 / Math.log2(camera.far + 1)
              : name === "cameraPosition"
                ? camera.matrixWorld.elements.slice(12, 15)
                : name === "viewMatrix"
                  ? camera.matrixWorldInverse
                  : name === "isOrthographic"
                    ? !!camera.isOrthographicCamera
                    : values[name]?.value;
        if (v == null) continue;
        v = v.elements ?? v.toArray?.() ?? v;
        if (Array.isArray(v) && typeof v[0] === "object")
          v = v.flatMap((item) => item.elements ?? item.toArray());
        switch (type) {
          case gl.FLOAT:
            typeof v === "number"
              ? gl.uniform1f(location, v)
              : gl.uniform1fv(location, v);
            break;
          case gl.BOOL:
          case gl.INT:
            gl.uniform1i(location, v);
            break;
          case gl.FLOAT_VEC2:
            gl.uniform2fv(location, v);
            break;
          case gl.FLOAT_VEC3:
            gl.uniform3fv(location, v);
            break;
          case gl.FLOAT_VEC4:
            gl.uniform4fv(location, v);
            break;
          case gl.FLOAT_MAT3:
            gl.uniformMatrix3fv(location, false, v);
            break;
          case gl.FLOAT_MAT4:
            gl.uniformMatrix4fv(location, false, v);
            break;
        }
      }
    },
    bindSamplers(key, uniforms, resolve) {
      const record = programs.get(key);
      if (!record?.samplers) return;
      gl.useProgram(record.program);
      for (const [i, name] of record.samplers.entries()) {
        const value = uniforms[name]?.value;
        if (!value) throw Error("Unbound texture " + name);
        const handle = value.isExternalTexture
          ? value.sourceTexture
          : textures.get(resolve(value));
        gl.activeTexture(gl.TEXTURE1 + i);
        gl.bindTexture(
          value.isData3DTexture ? gl.TEXTURE_3D : gl.TEXTURE_2D,
          handle,
        );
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
          const handle = texture.isExternalTexture
            ? texture.sourceTexture
            : textures.get(resolve(texture));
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
          (vs + "\n" + fs).matchAll(/uniform\s+sampler[23]D\s+(\w+)\s*;/g),
          (m) => m[1],
        ).filter((x, i, a) => x !== "baseMap" && a.indexOf(x) === i);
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
        if (fs.includes("uniform highp samplerCube probeMap;")) {
          const program = gl.getParameter(gl.CURRENT_PROGRAM);
          const loc = (name) => gl.getUniformLocation(program, name);
          gl.uniform1i(loc("probeMap"), 15);
          programs.set(id, {
            ...programs.get(id),
            program,
            envParams: loc("probeParams"),
            envView: loc("probeView"),
          });
        }
        const program = gl.getParameter(gl.CURRENT_PROGRAM),
          params = [];
        if (fs.includes("uniform highp sampler2D sunDepth;")) {
          const loc = (name) => gl.getUniformLocation(program, name);
          gl.uniform1i(loc("sunDepth"), 14);
          programs.set(id, {
            ...programs.get(id),
            sunMatrix: loc("sunMatrix"),
            sunParams: loc("sunParams"),
          });
        }
        if (fs.includes("sampler2DShadow localShadowMap;")) {
          const loc = (name) => gl.getUniformLocation(program, name);
          gl.uniform1i(loc("localShadowMap"), 13);
          programs.set(id, {
            ...programs.get(id),
            localShadow: {
              on: loc("localShadowOn"),
              tile: loc("localShadowTile"),
              range: loc("localShadowRange"),
              filter: loc("localShadowFilter"),
              matrix: loc("localShadowMatrix"),
              axes: loc("localShadowAxes"),
            },
          });
        }
        if (fs.includes("highp sampler2D radianceMap;")) {
          gl.uniform1i(gl.getUniformLocation(program, "radianceMap"), 11);
          programs.set(id, {
            ...programs.get(id),
            radianceInfo: gl.getUniformLocation(program, "radianceInfo"),
          });
        }
        if (fs.includes("sampler2D transmissionMap;"))
          gl.uniform1i(gl.getUniformLocation(program, "transmissionMap"), 12);
        const block = gl.getUniformBlockIndex(program, "LocalLights");
        if (block !== gl.INVALID_INDEX)
          gl.uniformBlockBinding(program, block, 1);
        for (
          let i = 0, n = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
          i < n;
          i++
        ) {
          const { name, type } = gl.getActiveUniform(program, i);
          const location = gl.getUniformLocation(program, name);
          if (
            location !== null &&
            type !== gl.SAMPLER_2D &&
            type !== gl.SAMPLER_CUBE
          )
            params.push({ name: name.replace(/\[0\]$/, ""), type, location });
        }
        programs.set(id, { ...programs.get(id), program, params });
      } finally {
        wasm._free(a);
        wasm._free(b);
      }
    },
    draw(program, i, t, d, state, mode, first, n) {
      wasm.HEAPU8.set(new Uint8Array(d.buffer, 0, drawFloats * 4), uniform);
      if (typeof t === "object" || rawTextures.has(t)) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(
          gl.TEXTURE_2D,
          typeof t === "object" ? t : textures.get(t),
        );
        t = 0xffffffff;
      }
      wasm._draw(program, i, t, uniform, state, mode, first, n);
    },
    end() {},
    attribute(mesh, slot, a) {
      const list = extras.get(mesh) ?? [];
      const version = a.data?.version ?? a.version;
      if (list[slot]?.a === a && list[slot].version === version) return;
      const array = a.isInstancedBufferAttribute
        ? null
        : a.array instanceof Float32Array && !a.data
          ? a.array
          : Float32Array.from({ length: a.count * a.itemSize }, (_, i) =>
              a.getComponent(Math.floor(i / a.itemSize), i % a.itemSize),
            );
      const ptr = array ? copy(array) : 0;
      try {
        if (!wasm._attribute(mesh, slot, a.itemSize, ptr, a.count))
          throw Error("Invalid shader attribute slot " + slot);
      } finally {
        if (ptr) wasm._free(ptr);
      }
      list[slot] = { a, version };
      extras.set(mesh, list);
    },
    instanceValue(slot, a, i) {
      const idx = Math.floor(i / (a.meshPerAttribute ?? 1));
      gl.vertexAttrib4f(
        slot + 4,
        a.getX(idx),
        a.itemSize > 1 ? a.getY(idx) : 0,
        a.itemSize > 2 ? a.getZ(idx) : 0,
        a.itemSize > 3 ? a.getW(idx) : 1,
      );
    },
    release(i, texture) {
      if (!texture) extras.delete(i);
      wasm._activate(id);
      if (texture && rawTextures.delete(i)) {
        gl.deleteTexture(textures.get(i));
        textures.delete(i);
        return;
      }
      if (texture) textures.delete(i);
      wasm._release(i, texture);
    },
    dispose() {
      gl.deleteBuffer(lightBuffer);
      wasm._free(sortBuffer);
      wasm._free(uniform);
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
