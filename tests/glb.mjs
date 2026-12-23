// Builds small GLB files in memory.
import assert from "node:assert/strict";
import draco from "draco3dgltf";
const float = { componentType: 5126 };
export function glb(json, views, editText) {
  let length = 0;
  const bufferViews = views.map(({ data, byteStride }) => {
    const view = { buffer: 0, byteOffset: length, byteLength: data.byteLength };
    if (byteStride) view.byteStride = byteStride;
    length += Math.ceil(data.byteLength / 4) * 4;
    return view;
  });
  // editText lets a test put something JSON.stringify cannot itself produce
  // (a number wider than any JS double, say) straight into the JSON text.
  let jsonText = JSON.stringify({
    asset: { version: "2.0" },
    buffers: [{ byteLength: length }],
    bufferViews,
    ...json,
  });
  if (editText) jsonText = editText(jsonText);
  const text = Buffer.from(jsonText);
  const size = Math.ceil(text.length / 4) * 4;
  const out = new Uint8Array(28 + size + length);
  const words = new DataView(out.buffer);
  [0x46546c67, 2, out.length, size, 0x4e4f534a].forEach((v, i) =>
    words.setUint32(4 * i, v, true),
  );
  out.fill(32, 20, 20 + size);
  out.set(text, 20);
  words.setUint32(20 + size, length, true);
  words.setUint32(24 + size, 0x004e4942, true);
  views.forEach(({ data }, i) =>
    out.set(
      new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
      28 + size + bufferViews[i].byteOffset,
    ),
  );
  return out.buffer;
}
// Triangles encoded with Google's Draco encoder. `extra` adds more
// attributes beyond POSITION, each { data, size, type? }: NORMAL, COLOR_0
// and TEXCOORD_0 use Draco's own named types (so a decoder without the
// accessor's glTF type can still make sense of them); JOINTS_0 and
// WEIGHTS_0, like any other app-specific attribute, use GENERIC.
export async function dracoModel(points, faces, extra = {}) {
  const e = await draco.createEncoderModule({});
  const encoder = new e.Encoder(),
    builder = new e.MeshBuilder(),
    mesh = new e.Mesh(),
    bytes = new e.DracoInt8Array(),
    count = points.length / 3;
  builder.AddFacesToMesh(mesh, faces.length / 3, new Uint32Array(faces));
  const ids = {
    POSITION: builder.AddFloatAttributeToMesh(
      mesh,
      e.POSITION,
      count,
      3,
      new Float32Array(points),
    ),
  };
  const dracoType = { NORMAL: e.NORMAL, COLOR_0: e.COLOR, TEXCOORD_0: e.TEX_COORD };
  // One accessor per attribute, built up alongside it; the index accessor
  // is appended last once every attribute has its slot.
  const accessors = [{ type: "VEC3", count, ...float }];
  const attributes = { POSITION: 0 };
  for (const [key, { data, size, type = 5126, normalized }] of Object.entries(
    extra,
  )) {
    ids[key] =
      type === 5126
        ? builder.AddFloatAttributeToMesh(
            mesh,
            dracoType[key] ?? e.GENERIC,
            count,
            size,
            new Float32Array(data),
          )
        : builder.AddInt32AttributeToMesh(
            mesh,
            dracoType[key] ?? e.GENERIC,
            count,
            size,
            new Int32Array(data),
          );
    attributes[key] = accessors.length;
    accessors.push({
      type: size === 1 ? "SCALAR" : "VEC" + size,
      count,
      componentType: type,
      normalized,
    });
  }
  const indices = accessors.length;
  accessors.push({ type: "SCALAR", count: faces.length, componentType: 5125 });
  const length = encoder.EncodeMeshToDracoBuffer(mesh, bytes);
  assert.ok(length > 0, "Draco encoding failed");
  const extension = { bufferView: 0, attributes: ids };
  return glb(
    {
      extensionsRequired: ["KHR_draco_mesh_compression"],
      accessors,
      meshes: [
        {
          primitives: [
            {
              attributes,
              indices,
              extensions: { KHR_draco_mesh_compression: extension },
            },
          ],
        },
      ],
      nodes: [{ mesh: 0 }],
      scenes: [{ nodes: [0] }],
    },
    [{ data: Uint8Array.from({ length }, (_, i) => bytes.GetValue(i)) }],
  );
}
