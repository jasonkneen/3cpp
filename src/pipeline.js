import createEngine from "../dist/engine.mjs";
const wasm = await createEngine();

// Host supplies the scene graph and resource bindings. 3cpp owns shader
// compilation, linking, feedback dispatch and submission on the same surface.
export function boundPipeline(gl) {
  const key = "!3cpp-pipeline";
  const ptr = wasm.stringToNewUTF8(key);
  wasm.specialHTMLTargets[key] = gl.canvas;
  let id;
  try {
    id = wasm._attachSurface(ptr, false, true, false);
  } finally {
    delete wasm.specialHTMLTargets[key];
    wasm._free(ptr);
  }
  if (!id) throw Error("3cpp could not attach to WebGL2");
  const programs = new Set(),
    shaders = new Map();
  const clusters = new Map();
  const scratch = wasm._malloc(72);
  const stats = { meshlets: 0, culled: 0, draws: 0, feedback: 0, programs: 0 };
  const activate = () => {
    if (!wasm._activate(id)) throw Error("3cpp context disposed");
  };
  return {
    stats,
    stage(type, source) {
      activate();
      const p = wasm.stringToNewUTF8(source);
      try {
        const handle = wasm._stageSource(type, p);
        const shader = wasm.GL.shaders[handle];
        if (!shader) throw Error("3cpp shader allocation failed");
        shaders.set(shader, handle);
        return shader;
      } finally {
        wasm._free(p);
      }
    },
    link(vertex, fragment, outputs = []) {
      activate();
      if (!shaders.has(vertex) || !shaders.has(fragment))
        throw Error("Foreign shader");
      const names = outputs.map((name) => wasm.stringToNewUTF8(name));
      const table = names.length ? wasm._malloc(4 * names.length) : 0;
      try {
        if (table)
          new Uint32Array(wasm.HEAPU8.buffer, table, names.length).set(names);
        const handle = wasm._linkStages(
          shaders.get(vertex),
          shaders.get(fragment),
          names.length,
          table,
        );
        programs.add(handle);
        stats.programs++;
        return wasm.GL.programs[handle];
      } finally {
        for (const p of names) wasm._free(p);
        wasm._free(table);
      }
    },
    draw(mode, first, count, type, instances = 0) {
      activate();
      wasm._submitBound(mode, first, count, type, instances);
      stats.draws++;
    },
    drawMeshlets(position, clip, index) {
      activate();
      if (
        position.itemSize !== 3 ||
        (index || position).count % 3 ||
        !(position.array instanceof Float32Array)
      )
        throw Error("Expected packed float triangles");
      let item = clusters.get(position);
      if (
        !item ||
        item.index !== index ||
        item.iv !== index?.version ||
        item.version !== position.version ||
        item.array !== position.array
      ) {
        if (item) wasm._dropClusters(item.ptr);
        const count = (index || position).count;
        const p = wasm._malloc(count * 12);
        try {
          const points = new Float32Array(wasm.HEAPU8.buffer, p, count * 3);
          if (index)
            for (let i = 0; i < count; i++) {
              const j = index.array[i] * 3;
              for (let a = 0; a < 3; a++)
                points[i * 3 + a] = position.array[j + a];
            }
          else points.set(position.array);
          item = {
            index,
            iv: index?.version,
            version: position.version,
            array: position.array,
            ptr: wasm._clusterTriangles(p, count),
          };
          clusters.set(position, item);
        } finally {
          wasm._free(p);
        }
      }
      new Float32Array(wasm.HEAPU8.buffer, scratch, 16).set(clip.elements);
      stats.draws += wasm._drawClusters(
        item.ptr,
        scratch,
        scratch + 64,
        index?.array.BYTES_PER_ELEMENT || 0,
      );
      const counts = new Int32Array(wasm.HEAPU8.buffer, scratch + 64, 2);
      stats.meshlets += counts[0];
      stats.culled += counts[1];
    },
    compute(count, instanced) {
      activate();
      wasm._runFeedback(count, !!instanced);
      stats.feedback++;
    },
    dispose() {
      if (!id) return;
      activate();
      for (const handle of programs) {
        gl.deleteProgram(wasm.GL.programs[handle]);
        wasm.GL.programs[handle] = null;
      }
      for (const [shader, handle] of shaders) {
        gl.deleteShader(shader);
        wasm.GL.shaders[handle] = null;
      }
      shaders.clear();
      for (const item of clusters.values()) wasm._dropClusters(item.ptr);
      clusters.clear();
      wasm._free(scratch);
      programs.clear();
      wasm._destroy(id);
      id = 0;
    },
  };
}
