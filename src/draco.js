import { BufferAttribute } from "./core.js";

// The decoder is Google's C++ glTF build. Keep it out of the startup path.
export class DRACOLoader {
  setDecoderPath(path) {
    this.path = path;
    return this;
  }
  async module() {
    if (!this.pending) {
      this.pending = (async () => {
        const { default: create } = await import(
          "draco3dgltf/draco_decoder_gltf_nodejs.js"
        );
        if (typeof window === "undefined") return create();
        const url = this.path
          ? new URL(this.path + "draco_decoder.wasm", document.baseURI)
          : new URL("./draco_decoder_gltf.wasm", import.meta.url);
        const response = await fetch(url);
        if (!response.ok) throw Error("Draco decoder HTTP " + response.status);
        return create({ wasmBinary: await response.arrayBuffer() });
      })();
    }
    return this.pending;
  }
  dispose() {
    this.pending = null;
    return this;
  }
  async decodePrimitive(data, extension, primitive, accessors) {
    const d = await this.module(),
      decoder = new d.Decoder(),
      mesh = new d.Mesh();
    const decoded = {};
    function extract(Type, count, read) {
      const bytes = count * Type.BYTES_PER_ELEMENT;
      const ptr = d._malloc(bytes);
      try {
        if (!read(bytes, ptr)) throw Error("Failed to extract Draco data");
        return new Type(d.HEAPU8.buffer, ptr, count).slice();
      } finally {
        d._free(ptr);
      }
    }
    try {
      const status = decoder.DecodeArrayToMesh(
        new Int8Array(data.buffer, data.byteOffset, data.byteLength),
        data.byteLength,
        mesh,
      );
      if (!status.ok()) throw Error(status.error_msg());
      for (const [key, id] of Object.entries(extension.attributes)) {
        const a = decoder.GetAttributeByUniqueId(mesh, id);
        const spec = accessors[primitive.attributes[key]];
        if (!a?.ptr || mesh.num_points() !== spec.count)
          throw Error("Invalid Draco attribute " + key);
        const size = a.num_components();
        const values = extract(Float32Array, spec.count * size, (n, p) =>
          decoder.GetAttributeDataArrayForAllPoints(
            mesh,
            a,
            d.DT_FLOAT32,
            n,
            p,
          ),
        );
        if (spec.normalized) {
          const max = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[
            spec.componentType
          ];
          if (!max) throw Error("Invalid normalized Draco component");
          for (let i = 0; i < values.length; i++)
            values[i] = Math.max(-1, values[i] / max);
        }
        decoded[key] = new BufferAttribute(values, size);
      }
      const count = mesh.num_faces() * 3;
      if (
        primitive.indices != null &&
        count !== accessors[primitive.indices].count
      )
        throw Error("Invalid Draco index count");
      decoded.index = new BufferAttribute(
        extract(Uint32Array, count, (n, p) =>
          decoder.GetTrianglesUInt32Array(mesh, n, p),
        ),
        1,
      );
      return decoded;
    } finally {
      d.destroy(mesh);
      d.destroy(decoder);
    }
  }
}
