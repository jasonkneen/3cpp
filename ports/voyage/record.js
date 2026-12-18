function recordBW(e) {
  const mat = e.material,
    key = mat.bw || "present";
  if (seenBW.has(key)) return;
  seenBW.add(key);
  const o = e.object,
    g = o.geometry;
  const attrs = e
    .getAttributes()
    .map((a) => [
      Object.keys(g.attributes).find((k) => g.attributes[k] === a) ||
        (a === o.instanceMatrix
          ? "matrix"
          : a === o.instanceColor
            ? "colorInst"
            : "?"),
      a.itemSize,
      a.count,
      a.isInstancedBufferAttribute,
    ]);
  const bindings = e.getBindings().flatMap((group) =>
    group.bindings.map((b) => {
      if (b.isSampledTexture)
        return {
          name: b.name,
          tex: b.texture?.bw,
          ref:
            b.textureNode?.getBase?.()?.bw ||
            b.textureNode?.referenceNode?.bw ||
            b.textureNode?.bw ||
            b.node?.bw,
        };
      if (!b.uniforms)
        return {
          name: b.name,
          arr: b.nodeUniform?.node?.bw || b.node?.bw || b.bufferNode?.bw,
          n: b.buffer?.length,
        };
      return {
        name: b.name,
        size: b.buffer.byteLength,
        uniforms: b.uniforms.map((u) => {
          let node = u.nodeUniform.node,
            v = node.value;
          return [
            u.name,
            u.offset,
            node.bw,
            u.nodeUniform.type,
            node.bw ? null : (v?.toArray?.() ?? v),
            node.bw
              ? null
              : v === o.matrixWorld
                ? "world"
                : v === o.normalMatrix
                  ? "normal"
                  : node.constructor.name,
          ];
        }),
      };
    }),
  );
  const spec = {
    key,
    attrs,
    bindings,
    vs: e.pipeline.vertexProgram.code,
    fs: e.pipeline.fragmentProgram.code,
    ids: { ...idsBW },
    side: mat.side,
    blend: mat.blending,
  };
  window.captureBW[key] = spec;
}
