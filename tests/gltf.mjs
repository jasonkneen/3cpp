// Builds small GLB files in memory and checks what the loader makes of them
// against hand-computed values.
import "./engine.mjs";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { dracoModel, glb, png } from "./glb.mjs";
import { GLTFLoader } from "../src/gltf.js";
import { DRACOLoader } from "../src/draco.js";
import { AnimationMixer } from "../src/animation.js";
import { clone } from "../src/skeleton.js";
import {
  BufferGeometry,
  BufferAttribute,
  Vector3,
  Matrix4,
  NoColorSpace,
  SRGBColorSpace,
  ClampToEdgeWrapping,
  NearestFilter,
} from "../src/core.js";
import { wasm } from "../src/native.js";

function near(got, want, label) {
  assert.equal(got.length, want.length, label);
  want.forEach((v, i) =>
    assert.ok(
      Math.abs(got[i] - v) < 1e-5,
      `${label}: got ${Array.from(got)}, expected ${want}`,
    ),
  );
}
const loader = new GLTFLoader();
const float = { componentType: 5126 };

// Interleaved vertices with normalized UVs and colours, under a matrix node.
{
  const stride = 20,
    data = new DataView(new ArrayBuffer(3 * stride));
  [
    [0, 0, 0, 0, 65535, 255, 0, 0, 255],
    [1, 0, 0, 65535, 0, 0, 255, 0, 255],
    [0, 1, 0, 32768, 0, 0, 0, 51, 255],
  ].forEach(([x, y, z, u, v, ...rgba], i) => {
    [x, y, z].forEach((n, k) => data.setFloat32(i * stride + 4 * k, n, true));
    data.setUint16(i * stride + 12, u, true);
    data.setUint16(i * stride + 14, v, true);
    rgba.forEach((n, k) => data.setUint8(i * stride + 16 + k, n));
  });
  const packed = { bufferView: 0, count: 3, normalized: true };
  const { scene } = await loader.parseAsync(
    glb(
      {
        accessors: [
          { bufferView: 0, type: "VEC3", count: 3, ...float },
          { ...packed, byteOffset: 12, type: "VEC2", componentType: 5123 },
          { ...packed, byteOffset: 16, type: "VEC4", componentType: 5121 },
        ],
        meshes: [
          {
            primitives: [
              { attributes: { POSITION: 0, TEXCOORD_0: 1, COLOR_0: 2 } },
            ],
          },
        ],
        // Column-major: a quarter turn about z, doubled, moved to (5, 6, 7).
        nodes: [
          {
            mesh: 0,
            matrix: [0, 2, 0, 0, -2, 0, 0, 0, 0, 0, 2, 0, 5, 6, 7, 1],
          },
        ],
        scenes: [{ nodes: [0] }],
      },
      [{ data, byteStride: stride }],
    ),
  );
  const mesh = scene.children[0],
    { position, uv, color } = mesh.geometry.attributes;
  near(position.array, [0, 0, 0, 1, 0, 0, 0, 1, 0], "interleaved position");
  near(uv.array, [0, 1, 1, 0, 32768 / 65535, 0], "normalized uv");
  near([color.getX(0), color.getY(1), color.getZ(2)], [1, 1, 0.2], "colour");
  assert.equal(mesh.material.vertexColors, true);
  near(
    new Vector3(1, 0, 0).applyMatrix4(mesh.matrixWorld).toArray(),
    [5, 8, 7],
    "matrix node",
  );
}

// Every PBR texture slot a material can carry, not just baseColor: a
// DamagedHelmet-style material with no map at all would fall back to flat
// metalness/roughness factors and render as a featureless blob under an
// environment, which is what motivated wiring these up in the first place.
{
  const image = (rgba) => ({ data: png(1, 1, rgba), mimeType: "image/png" });
  const images = [
      image([10, 20, 30, 255]), // base colour
      image([0, 128, 200, 255]), // metallic-roughness (g=rough, b=metal)
      image([128, 128, 255, 255]), // normal (flat, tangent-space up)
      image([255, 255, 255, 255]), // occlusion
      image([255, 80, 0, 255]), // emissive
    ],
    textures = images.map((_, source) => ({ source }));
  const points = [0, 0, 0, 1, 0, 0, 0, 1, 0],
    faces = [0, 1, 2];
  const { scene } = await loader.parseAsync(
    glb(
      {
        images: images.map((_, i) => ({ bufferView: i, mimeType: "image/png" })),
        textures,
        materials: [
          {
            pbrMetallicRoughness: {
              baseColorTexture: { index: 0 },
              metallicRoughnessTexture: { index: 1 },
            },
            normalTexture: { index: 2, scale: 2 },
            occlusionTexture: { index: 3, strength: 0.5 },
            emissiveTexture: { index: 4 },
            emissiveFactor: [1, 1, 1],
          },
        ],
        accessors: [
          { bufferView: 5, type: "VEC3", count: 3, ...float },
          { bufferView: 6, type: "SCALAR", count: 3, componentType: 5123 },
        ],
        meshes: [
          {
            primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }],
          },
        ],
        nodes: [{ mesh: 0 }],
        scenes: [{ nodes: [0] }],
      },
      [
        ...images,
        { data: new Float32Array(points) },
        { data: new Uint16Array(faces) },
      ],
    ),
  );
  const { material } = scene.children[0];
  assert.equal(material.map.colorSpace, SRGBColorSpace, "baseColor is sRGB");
  assert.equal(material.emissiveMap.colorSpace, SRGBColorSpace, "emissive is sRGB");
  for (const key of ["roughnessMap", "metalnessMap", "normalMap", "aoMap"])
    assert.equal(material[key].colorSpace, NoColorSpace, key + " is linear");
  assert.equal(
    material.roughnessMap,
    material.metalnessMap,
    "metallicRoughness aliases one texture into both slots",
  );
  assert.deepEqual(material.normalScale.toArray(), [2, 2], "normalTexture.scale");
  assert.equal(material.aoMapIntensity, 0.5, "occlusionTexture.strength");
}

// texCoord (non-zero UV set) and KHR_texture_transform: not yet drawn by
// the renderer, but set on the Texture exactly as three does, so two
// material slots sharing one texture index with different transforms or
// UV sets must not end up sharing one Texture object.
{
  const tex = png(1, 1, [1, 2, 3, 255]);
  const points = [0, 0, 0, 1, 0, 0, 0, 1, 0],
    faces = [0, 1, 2];
  const { scene } = await loader.parseAsync(
    glb(
      {
        images: [{ bufferView: 0, mimeType: "image/png" }],
        textures: [{ source: 0 }],
        materials: [
          {
            pbrMetallicRoughness: {
              baseColorTexture: {
                index: 0,
                texCoord: 1,
                extensions: {
                  KHR_texture_transform: {
                    offset: [0.25, 0.5],
                    scale: [2, 3],
                    rotation: 0.1,
                    texCoord: 2,
                  },
                },
              },
            },
            emissiveTexture: { index: 0 },
            emissiveFactor: [1, 1, 1],
          },
        ],
        accessors: [
          { bufferView: 1, type: "VEC3", count: 3, ...float },
          { bufferView: 2, type: "SCALAR", count: 3, componentType: 5123 },
        ],
        meshes: [
          {
            primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }],
          },
        ],
        nodes: [{ mesh: 0 }],
        scenes: [{ nodes: [0] }],
      },
      [{ data: tex }, { data: new Float32Array(points) }, { data: new Uint16Array(faces) }],
    ),
  );
  const { material } = scene.children[0];
  // KHR_texture_transform's own texCoord overrides the textureInfo's own.
  assert.equal(material.map.channel, 2, "transform.texCoord overrides texCoord");
  near(material.map.offset.toArray(), [0.25, 0.5], "transform offset");
  near(material.map.repeat.toArray(), [2, 3], "transform scale");
  assert.equal(material.map.rotation, 0.1, "transform rotation");
  assert.notEqual(
    material.map,
    material.emissiveMap,
    "same texture index, different textureInfo, must not share a Texture",
  );
  assert.equal(material.emissiveMap.channel, 0, "untransformed textureInfo keeps uv0");
}

// A plain (non-GLB) .gltf: JSON only, with its geometry in an external .bin
// file and its texture in an external .png, each resolved relative to the
// file's own path -- the two things a "normal glTF" needs that a single
// embedded .glb never exercises. The texture's sampler also picks nearest
// filtering and clamp-to-edge wrapping, translated from glTF's raw GL enums
// to this engine's own Texture constants.
{
  const dir = mkdtempSync(join(tmpdir(), "gltf-external-"));
  try {
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices = new Uint16Array([0, 1, 2]),
      posBytes = Buffer.from(
        positions.buffer,
        positions.byteOffset,
        positions.byteLength,
      ),
      idxBytes = Buffer.from(indices.buffer, indices.byteOffset, indices.byteLength);
    writeFileSync(join(dir, "model.bin"), Buffer.concat([posBytes, idxBytes]));
    writeFileSync(join(dir, "texture.png"), png(1, 1, [200, 100, 50, 255]));
    const json = {
      asset: { version: "2.0" },
      buffers: [
        { uri: "model.bin", byteLength: posBytes.length + idxBytes.length },
      ],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: posBytes.length },
        { buffer: 0, byteOffset: posBytes.length, byteLength: idxBytes.length },
      ],
      accessors: [
        { bufferView: 0, type: "VEC3", count: 3, ...float },
        { bufferView: 1, type: "SCALAR", count: 3, componentType: 5123 },
      ],
      images: [{ uri: "texture.png" }],
      samplers: [{ wrapS: 33071, wrapT: 33071, magFilter: 9728, minFilter: 9728 }],
      textures: [{ source: 0, sampler: 0 }],
      materials: [
        { pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
      ],
      meshes: [
        { primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] },
      ],
      nodes: [{ mesh: 0 }],
      scenes: [{ nodes: [0] }],
    };
    const data = new TextEncoder().encode(JSON.stringify(json)).buffer;
    const { scene } = await loader.parseAsync(
      data,
      pathToFileURL(dir + "/").href,
    );
    const mesh = scene.children[0];
    near(
      mesh.geometry.attributes.position.array,
      positions,
      "external .bin geometry",
    );
    assert.equal(
      [...mesh.geometry.index.array].join(","),
      "0,1,2",
      "external .bin indices",
    );
    assert.ok(mesh.material.map, "external .png texture loaded");
    assert.equal(mesh.material.map.wrapS, ClampToEdgeWrapping, "sampler wrapS");
    assert.equal(mesh.material.map.wrapT, ClampToEdgeWrapping, "sampler wrapT");
    assert.equal(mesh.material.map.magFilter, NearestFilter, "sampler magFilter");
    assert.equal(mesh.material.map.minFilter, NearestFilter, "sampler minFilter");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// A plain .gltf with its buffer as a data: URI instead of an external file --
// the other half of "normal (non-GLB) glTF" support.
{
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    posBytes = Buffer.from(
      positions.buffer,
      positions.byteOffset,
      positions.byteLength,
    ),
    base64 = posBytes.toString("base64");
  const json = {
    asset: { version: "2.0" },
    buffers: [
      {
        uri: "data:application/octet-stream;base64," + base64,
        byteLength: posBytes.length,
      },
    ],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: posBytes.length }],
    accessors: [{ bufferView: 0, type: "VEC3", count: 3, ...float }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
  };
  const data = new TextEncoder().encode(JSON.stringify(json)).buffer;
  const { scene } = await loader.parseAsync(data);
  near(
    scene.children[0].geometry.attributes.position.array,
    positions,
    "data: URI buffer",
  );
}

// A two-joint skin with inverse bind matrices, a LINEAR turn and a STEP hop.
{
  const { scene, animations } = await loader.parseAsync(
    glb(
      {
        accessors: [
          { bufferView: 0, type: "VEC3", count: 3, ...float },
          { bufferView: 1, type: "VEC4", count: 3, componentType: 5121 },
          { bufferView: 2, type: "VEC4", count: 3, ...float },
          { bufferView: 3, type: "MAT4", count: 2, ...float },
          { bufferView: 4, type: "SCALAR", count: 2, ...float },
          { bufferView: 5, type: "VEC4", count: 2, ...float },
          { bufferView: 6, type: "VEC3", count: 2, ...float },
        ],
        meshes: [
          {
            primitives: [
              { attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 } },
            ],
          },
        ],
        skins: [{ joints: [1, 2], inverseBindMatrices: 3 }],
        nodes: [
          { name: "body", mesh: 0, skin: 0 },
          { name: "hip", children: [2] },
          { name: "knee", translation: [0, 1, 0] },
        ],
        scenes: [{ nodes: [0, 1] }],
        animations: [
          {
            name: "bend",
            samplers: [
              { input: 4, output: 5 },
              { input: 4, output: 6, interpolation: "STEP" },
            ],
            channels: [
              { sampler: 0, target: { node: 2, path: "rotation" } },
              { sampler: 1, target: { node: 1, path: "translation" } },
            ],
          },
        ],
      },
      [
        { data: new Float32Array([0, 2, 0, 0, 0, 0, 0, 2, 0]) },
        { data: new Uint8Array([1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0]) },
        { data: new Float32Array([0.5, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0]) },
        {
          data: new Float32Array([
            ...new Matrix4().elements,
            ...new Matrix4().makeTranslation(0, -1, 0).elements,
          ]),
        },
        { data: new Float32Array([0, 1]) },
        { data: new Float32Array([0, 0, 0, 1, 0, 0, 1, 0]) },
        { data: new Float32Array([0, 0, 0, 3, 0, 0]) },
      ],
    ),
  );
  const copy = clone(scene);
  const skin = (root) => root.getObjectByName("body");
  assert.ok(
    skin(copy).skeleton.bones.every(
      (b, i) => b !== skin(scene).skeleton.bones[i],
    ),
    "cloned rigs must not share bones",
  );
  function vertex(root, i) {
    root.updateMatrixWorld(true);
    const mesh = skin(root),
      { position, skinIndex, skinWeight } = mesh.geometry.attributes,
      palette = mesh.palette(),
      out = new Vector3();
    for (let k = 0; k < 4; k++)
      out.addScaledVector(
        new Vector3(
          position.getX(i),
          position.getY(i),
          position.getZ(i),
        ).applyMatrix4(
          new Matrix4().fromArray(palette, 16 * skinIndex.getComponent(i, k)),
        ),
        skinWeight.getComponent(i, k),
      );
    return out.toArray();
  }
  // The file's weights add up to 0.5, 0 and 2.
  near(
    skin(scene).geometry.attributes.skinWeight.array,
    [1, 0, 0, 0, 1, 0, 0, 0, 0.5, 0.5, 0, 0],
    "weights add up to one",
  );
  const mixer = new AnimationMixer(copy);
  mixer.clipAction(animations[0]).play();
  near(vertex(copy, 0), [0, 2, 0], "bind pose");
  // Halfway to a half turn is a quarter turn about the knee at (0, 1).
  mixer.setTime(0.5);
  near(vertex(copy, 0), [-1, 1, 0], "quarter bend");
  near(vertex(copy, 1), [0, 0, 0], "STEP holds until the key");
  near(vertex(copy, 2), [-0.5, 1.5, 0], "blended joint");
  near(vertex(scene, 0), [0, 2, 0], "source rig is untouched");
}

// Draco: three faces of a cube corner.
{
  const points = [0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 3],
    faces = [0, 1, 2, 0, 2, 3, 0, 3, 1];
  const file = await dracoModel(points, faces);
  await assert.rejects(new GLTFLoader().parseAsync(file), /DRACOLoader/);
  const { scene } = await new GLTFLoader()
    .setDRACOLoader(new DRACOLoader().setDecoderPath("./"))
    .parseAsync(file);
  // Draco may reorder points and rotate a face, but not flip its winding.
  function triangles(index, positions) {
    const point = (i) =>
      [0, 1, 2].map((k) => Math.round(positions[3 * i + k] * 100) / 100).join();
    return [0, 3, 6]
      .map((at) => {
        const c = [0, 1, 2].map((k) => point(index[at + k]));
        return [
          c.join("|"),
          [c[1], c[2], c[0]].join("|"),
          [c[2], c[0], c[1]].join("|"),
        ].sort()[0];
      })
      .sort();
  }
  const { index, attributes } = scene.children[0].geometry;
  assert.deepEqual(
    triangles(index.array, attributes.position.array),
    triangles(faces, points),
  );
}

// setDRACOLoader also accepts the documented callback API. Simulate a
// decoder transferring just the compressed slice to another thread.
{
  const positions=[0,0,0,1,0,0,0,1,0],colors=[255,0,0,0,255,0,0,0,255];
  const file=await dracoModel(positions,[0,1,2],{
    COLOR_0:{data:colors,size:3,type:5121,normalized:true},
    _FRAME:{data:[2,4,8],size:1,type:5123},
  });
  const loader=new GLTFLoader().setDRACOLoader({
    decodeDracoFile(buffer,callback,ids,types,space) {
      assert.equal(new TextDecoder().decode(new Uint8Array(buffer,0,5)),"DRACO");
      assert.deepEqual({...ids},{position:0,color:1,_frame:2});
      assert.deepEqual({...types},{position:"Float32Array",color:"Uint8Array",_frame:"Uint16Array"});
      assert.equal(space,"srgb-linear");
      structuredClone(buffer,{transfer:[buffer]});
      const g=new BufferGeometry();
      g.setAttribute("position",new BufferAttribute(new Float32Array(positions),3));
      g.setAttribute("color",new BufferAttribute(new Uint8Array(colors),3));
      g.setAttribute("_frame",new BufferAttribute(new Uint16Array([2,4,8]),1));
      g.setIndex([0,1,2]);
      queueMicrotask(()=>callback(g));
    },
  });
  const {scene}=await loader.parseAsync(file);
  assert.ok(file.byteLength>0);
  const {attributes,index}=scene.children[0].geometry;
  assert.equal(attributes.color.normalized,true);
  assert.equal(attributes.color.getX(0),1);
  assert.equal(attributes._frame.getX(2),8);
  assert.equal(index.count,3);
  loader.setDRACOLoader({decodeDracoFile(_b,_cb,_i,_t,_s,fail){fail(Error("decoder rejected"));}});
  await assert.rejects(loader.parseAsync(file),/decoder rejected/);
  loader.setDRACOLoader({decodeDracoFile:async()=>{throw Error("decoder unavailable");}});
  await assert.rejects(loader.parseAsync(file),/decoder unavailable/);
  loader.setDRACOLoader(new DRACOLoader());
  const actual=await loader.parseAsync(file);
  assert.deepEqual([...actual.scene.children[0].geometry.attributes._frame.array].sort(),[2,4,8]);
}

// Counts on legacy exports can refer to the source mesh. Draco may weld
// duplicate positions, split a seam or discard a degenerate triangle.
{
  const draco = new DRACOLoader();
  const loader = new GLTFLoader().setDRACOLoader(draco);
  const triangle = [0, 0, 0, 1, 0, 0, 0, 1, 0];
  for (const [points, faces, vertices, indices] of [
    [[...triangle, 2, 1, 0], [0, 1, 2], 3, 3],
    [triangle, [0, 1, 2, 0, 1, 1], 3, 3],
    [[...triangle, 1, 1, 0], [0, 1, 2, 2, 3, 1], 6, 6],
    [[...triangle, 0, 1, 0, 1, 0, 0, 1, 1, 0], [0, 1, 2, 3, 4, 5], 4, 6],
  ]) {
    const file = await dracoModel(points, faces, {
      COLOR_0: {
        data: Array(points.length / 3).fill([200, 50, 25, 255]).flat(),
        size: 4, type: 5121, normalized: true,
      },
    });
    const { scene } = await loader.parseAsync(file);
    const { geometry, material } = scene.children[0];
    assert.equal(geometry.attributes.position.count, vertices);
    assert.equal(geometry.attributes.color.count, vertices);
    assert.equal(geometry.index.count, indices);
    assert.ok(geometry.index.array.every(i => i < vertices));
    assert.equal(material.vertexColors, true);
    near(geometry.attributes.color.array.slice(0, 4), [200 / 255, 50 / 255, 25 / 255, 1], "Draco color");
  }
}

// Draco with every other attribute glTF carries through it (normals, UVs,
// vertex colour, joints and weights), checked against draco3dgltf's own
// decoder on the same compressed bytes -- not just "loads", but bit-exact.
{
  const points = [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1],
    faces = [0, 1, 2, 1, 3, 2, 0, 2, 4];
  const extra = {
    NORMAL: { data: points.flatMap(() => [0, 0, 1]).slice(0, 15), size: 3 },
    TEXCOORD_0: { data: points.flatMap((_, i) => [i / 5, 1 - i / 5]).slice(0, 10), size: 2 },
    COLOR_0: {
      data: [1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1, 1, 1, 0, 1, 1, 0, 1, 1],
      size: 4,
    },
    JOINTS_0: { data: [0, 1, 0, 0, 1, 1, 0, 0, 2, 2, 0, 0, 3, 3, 0, 0, 0, 0, 0, 0], size: 4, type: 5121 },
    WEIGHTS_0: {
      data: [1, 0, 0, 0, 0.5, 0.5, 0, 0, 0.3, 0.7, 0, 0, 0.2, 0.8, 0, 0, 1, 0, 0, 0],
      size: 4,
    },
  };
  const file = await dracoModel(points, faces, extra);
  const { scene } = await new GLTFLoader()
    .setDRACOLoader(new DRACOLoader().setDecoderPath("./"))
    .parseAsync(file);
  const geometry = scene.children[0].geometry;

  // Decode the same compressed bytes with draco3dgltf itself, as the oracle.
  const view = new DataView(file),
    jsonLen = view.getUint32(12, true),
    binOffset = 20 + jsonLen + 8,
    doc = JSON.parse(
      new TextDecoder().decode(new Uint8Array(file, 20, jsonLen)),
    ),
    ext = doc.meshes[0].primitives[0].extensions.KHR_draco_mesh_compression;
  const d = await (
    await import("draco3dgltf/draco_decoder_gltf_nodejs.js")
  ).default();
  const decoder = new d.Decoder(),
    mesh = new d.Mesh(),
    compressed = new Uint8Array(file, binOffset, view.getUint32(binOffset - 8, true));
  assert.ok(decoder.DecodeArrayToMesh(compressed, compressed.length, mesh).ok());
  function oracleAttribute(key, size) {
    const a = decoder.GetAttributeByUniqueId(mesh, ext.attributes[key]),
      n = mesh.num_points() * size,
      ptr = d._malloc(4 * n);
    try {
      assert.ok(
        decoder.GetAttributeDataArrayForAllPoints(mesh, a, d.DT_FLOAT32, 4 * n, ptr),
      );
      return new Float32Array(d.HEAPU8.buffer, ptr, n).slice();
    } finally {
      d._free(ptr);
    }
  }
  const attrName = {
    NORMAL: "normal",
    TEXCOORD_0: "uv",
    COLOR_0: "color",
    JOINTS_0: "skinIndex",
    WEIGHTS_0: "skinWeight",
  };
  for (const [key, { size }] of Object.entries(extra)) {
    const ours = geometry.attributes[attrName[key]].array,
      theirs = oracleAttribute(key, size);
    // None of these attributes are glTF-normalized, so the raw Draco value
    // draco3dgltf's own decoder returns must match ours exactly.
    for (let i = 0; i < theirs.length; i++)
      assert.ok(
        Math.abs(ours[i] - theirs[i]) < 1e-5,
        key + "[" + i + "]: ours " + ours[i] + " draco3dgltf " + theirs[i],
      );
  }
  d.destroy(mesh);
  d.destroy(decoder);
}

// A truncated or otherwise damaged Draco buffer must be rejected, not
// crash or decode wrongly -- and a normal file right after must still work.
{
  const points = [0, 0, 0, 1, 0, 0, 0, 1, 0],
    faces = [0, 1, 2];
  const good = await dracoModel(points, faces),
    view = new DataView(good),
    jsonLen = view.getUint32(12, true),
    binStart = 20 + jsonLen + 8,
    binLen = view.getUint32(binStart - 8, true);
  // Each keeps the GLB container's own framing (lengths, chunk headers)
  // intact, so only Draco's own bitstream validation is exercised.
  for (const damaged of [
    (() => {
      const b = good.slice(0);
      new Uint8Array(b, binStart, 8).fill(0); // the Draco header itself
      return b;
    })(),
    (() => {
      const b = good.slice(0);
      new Uint8Array(b, binStart + 2, binLen - 2).fill(0); // everything past Draco's own header zeroed
      return b;
    })(),
    (() => {
      const b = good.slice(0);
      new Uint8Array(b, binStart, binLen).fill(0xff); // every compressed byte flipped
      return b;
    })(),
  ])
    await assert.rejects(
      new GLTFLoader().setDRACOLoader(new DRACOLoader().setDecoderPath("./")).parseAsync(damaged),
      /Draco/,
    );
  const { scene } = await new GLTFLoader()
    .setDRACOLoader(new DRACOLoader().setDecoderPath("./"))
    .parseAsync(good);
  assert.equal(scene.children[0].geometry.attributes.position.array.length, 9);
}

// Sparse accessors: one overlaying a dense base, one with no bufferView at
// all (the common morph-target-delta shape), with out-of-order indices.
{
  const { scene } = await loader.parseAsync(
    glb(
      {
        accessors: [
          {
            bufferView: 0,
            type: "VEC3",
            count: 3,
            ...float,
            sparse: {
              count: 1,
              indices: { bufferView: 1, componentType: 5121 },
              values: { bufferView: 2 },
            },
          },
          {
            type: "VEC3",
            count: 2,
            ...float,
            sparse: {
              count: 2,
              indices: { bufferView: 3, componentType: 5123 },
              values: { bufferView: 4 },
            },
          },
        ],
        meshes: [
          { primitives: [{ attributes: { POSITION: 0 } }] },
          { primitives: [{ attributes: { POSITION: 1 } }] },
        ],
        nodes: [{ mesh: 0 }, { mesh: 1 }],
        scenes: [{ nodes: [0, 1] }],
      },
      [
        { data: new Float32Array([1, 1, 1, 2, 2, 2, 3, 3, 3]) },
        { data: new Uint8Array([1]) },
        { data: new Float32Array([9, 9, 9]) },
        { data: new Uint16Array([1, 0]) },
        { data: new Float32Array([5, 5, 5, 7, 7, 7]) },
      ],
    ),
  );
  near(
    scene.children[0].geometry.attributes.position.array,
    [1, 1, 1, 9, 9, 9, 3, 3, 3],
    "sparse overlay on a dense base",
  );
  near(
    scene.children[1].geometry.attributes.position.array,
    [7, 7, 7, 5, 5, 5],
    "sparse accessor with no base, indices out of order",
  );
}

// Files the loader cannot honour must fail rather than load wrongly.
{
  const file = (accessor, more) =>
    glb(
      {
        accessors: [
          { bufferView: 0, type: "VEC3", count: 3, ...float, ...accessor },
        ],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        nodes: [{ mesh: 0 }],
        scenes: [{ nodes: [0] }],
        ...more,
      },
      [{ data: new Float32Array(9) }],
    );
  await loader.parseAsync(file());
  for (const [accessor, more, message] of [
    [{ count: 4 }, {}, /Invalid GLB accessor/],
    [{ sparse: {} }, {}, /Unsupported GLB accessor/],
    [{}, { extensionsRequired: ["KHR_unknown"] }, /KHR_unknown/],
  ])
    await assert.rejects(loader.parseAsync(file(accessor, more)), message);
}

// A plain file's JSON goes through the engine's own JSON.parse, which must
// accept everything real JSON.parse does, including values a hand-written
// parser is tempted to reject: a number far wider than any double needs,
// and a name with a lone UTF-16 surrogate (valid in a JS string, so valid
// once JSON.stringify has escaped it).
{
  const geometry = {
    accessors: [{ bufferView: 0, type: "VEC3", count: 3, ...float }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    scenes: [{ nodes: [0] }],
  };
  const longNumber = glb(
    { ...geometry, nodes: [{ mesh: 0, translation: [0, 0, 0] }] },
    [{ data: new Float32Array(9) }],
    (text) => text.replace('"translation":[0,', '"translation":[0.' + "1".repeat(70) + ","),
  );
  const { scene: a } = await loader.parseAsync(longNumber);
  assert.ok(Number.isFinite(a.children[0].position.x));

  const loneSurrogate = glb(
    { ...geometry, nodes: [{ mesh: 0, name: "placeholder" }] },
    [{ data: new Float32Array(9) }],
    (text) => text.replace('"placeholder"', '"a\\ud800b"'),
  );
  const { scene: b } = await loader.parseAsync(loneSurrogate);
  assert.equal(b.children[0].name.length, 3);
}

// A base-less accessor has no bufferView to bound its count against the
// file's own size, so an absurd one must be refused before anything tries
// to allocate room for it -- and the engine's allocator must still work
// normally right afterward, on a perfectly ordinary file.
{
  const sparseOnly = (count) =>
    glb(
      {
        accessors: [
          {
            type: "VEC3",
            count,
            ...float,
            sparse: {
              count: 1,
              indices: { bufferView: 1, componentType: 5121 },
              values: { bufferView: 0 },
            },
          },
        ],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        nodes: [{ mesh: 0 }],
        scenes: [{ nodes: [0] }],
      },
      [{ data: new Float32Array(9) }, { data: new Uint8Array([0]) }],
    );
  for (const count of [1 << 25, 1 << 27, 170_000_000])
    await assert.rejects(loader.parseAsync(sparseOnly(count)), /Invalid GLB accessor/);
  const plain = glb(
    {
      accessors: [{ bufferView: 0, type: "VEC3", count: 3, ...float }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      nodes: [{ mesh: 0 }],
      scenes: [{ nodes: [0] }],
    },
    [{ data: new Float32Array([1, 2, 3, 4, 5, 6, 7, 8, 9]) }],
  );
  const { scene } = await loader.parseAsync(plain);
  assert.equal(scene.children[0].geometry.attributes.position.array[0], 1);
  const p = wasm._malloc(64);
  assert.ok(p > 0, "the allocator must still work after a rejected file");
  wasm._free(p);
}
// Primitive modes beyond plain triangles/lines: POINTS becomes a Points
// object; TRIANGLE_FAN is converted to an ordinary triangle list, the way
// three.js's own toTrianglesDrawMode does.
{
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
  const points = glb(
    {
      accessors: [{ bufferView: 0, type: "VEC3", count: 4, ...float }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 0 }] }],
      nodes: [{ mesh: 0 }],
      scenes: [{ nodes: [0] }],
    },
    [{ data: pos }],
  );
  const { scene: a } = await loader.parseAsync(points);
  assert.equal(a.children[0].isPoints, true);
  near(a.children[0].geometry.attributes.position.array, pos, "points position");

  const indices = new Uint16Array([0, 1, 2, 3]);
  const fan = glb(
    {
      accessors: [
        { bufferView: 0, type: "VEC3", count: 4, ...float },
        { bufferView: 1, type: "SCALAR", count: 4, componentType: 5123 },
      ],
      meshes: [
        {
          primitives: [
            { attributes: { POSITION: 0 }, indices: 1, mode: 6 },
          ],
        },
      ],
      nodes: [{ mesh: 0 }],
      scenes: [{ nodes: [0] }],
    },
    [{ data: pos }, { data: indices }],
  );
  const { scene: b } = await loader.parseAsync(fan);
  assert.equal(b.children[0].isMesh, true);
  assert.deepEqual(
    Array.from(b.children[0].geometry.index.array),
    [0, 1, 2, 0, 2, 3],
    "TRIANGLE_FAN converted to a triangle list",
  );
}

// KHR_lights_punctual: a directional and a spot light, each on its own node.
{
  const lit = glb(
    {
      extensions: {
        KHR_lights_punctual: {
          lights: [
            { type: "directional", color: [1, 0, 0], intensity: 2 },
            {
              type: "spot",
              intensity: 3,
              range: 10,
              spot: { innerConeAngle: 0.1, outerConeAngle: 0.4 },
            },
          ],
        },
      },
      extensionsUsed: ["KHR_lights_punctual"],
      nodes: [
        { extensions: { KHR_lights_punctual: { light: 0 } } },
        { extensions: { KHR_lights_punctual: { light: 1 } } },
      ],
      scenes: [{ nodes: [0, 1] }],
    },
    [{ data: new Float32Array([0]) }],
  );
  const { scene } = await loader.parseAsync(lit);
  const sun = scene.children[0].children[0];
  assert.equal(sun.isDirectionalLight, true);
  assert.equal(sun.intensity, 2);
  near(sun.color.toArray(), [1, 0, 0], "directional light colour");
  const spot = scene.children[1].children[0];
  assert.equal(spot.isSpotLight, true);
  assert.equal(spot.intensity, 3);
  assert.equal(spot.distance, 10);
  near([spot.angle], [0.4], "spot outer cone angle");
  near([spot.penumbra], [1 - 0.1 / 0.4], "spot penumbra");
}
// Morph targets: a triangle with two position-only targets, named via
// mesh.extras.targetNames, a node-level default weight, and an animated
// "weights" channel that must split into one scalar track per target.
{
  const base = [0, 0, 0, 1, 0, 0, 0, 1, 0],
    targetA = [0, 0, 1, 0, 0, 1, 0, 0, 1],
    targetB = [1, 0, 0, 1, 0, 0, 1, 0, 0];
  const morphed = glb(
    {
      accessors: [
        { bufferView: 0, type: "VEC3", count: 3, ...float },
        { bufferView: 1, type: "VEC3", count: 3, ...float },
        { bufferView: 2, type: "VEC3", count: 3, ...float },
        { bufferView: 3, type: "SCALAR", count: 2, ...float },
        { bufferView: 4, type: "SCALAR", count: 4, ...float },
      ],
      meshes: [
        {
          extras: { targetNames: ["puff", "squash"] },
          primitives: [
            {
              attributes: { POSITION: 0 },
              targets: [{ POSITION: 1 }, { POSITION: 2 }],
            },
          ],
        },
      ],
      nodes: [{ mesh: 0, weights: [0.5, 0] }],
      scenes: [{ nodes: [0] }],
      animations: [
        {
          samplers: [{ input: 3, output: 4, interpolation: "STEP" }],
          channels: [{ sampler: 0, target: { node: 0, path: "weights" } }],
        },
      ],
    },
    [
      { data: new Float32Array(base) },
      { data: new Float32Array(targetA) },
      { data: new Float32Array(targetB) },
      { data: new Float32Array([0, 1]) },
      { data: new Float32Array([1, 0, 0, 1]) },
    ],
  );
  const { scene, animations } = await loader.parseAsync(morphed);
  const part = scene.children[0];
  assert.equal(part.geometry.morphTargetsRelative, true);
  assert.equal(part.geometry.morphAttributes.position.length, 2);
  assert.equal(part.geometry.morphAttributes.position[0].name, "puff");
  near(part.geometry.morphAttributes.position[0].array, targetA, "morph target 0");
  near(part.geometry.morphAttributes.position[1].array, targetB, "morph target 1");
  if (part.morphTargetInfluences) {
    // Only checked once Mesh.updateMorphTargets() has merged (animation's
    // own branch); this loader's data shape doesn't depend on it.
    assert.equal(part.morphTargetInfluences[0], 0.5, "node-level default weight");
  }
  assert.equal(animations.length, 1);
  const names = animations[0].tracks.map((t) => t.name);
  assert.ok(
    names.some((n) => n.endsWith(".morphTargetInfluences[puff]")),
    "animated weights split into one named track per target",
  );
  assert.ok(names.some((n) => n.endsWith(".morphTargetInfluences[squash]")));
  // A copy keeps its own morph state, and its animation still finds it.
  const twin = scene.clone(),
    mixer = new AnimationMixer(twin);
  mixer.clipAction(animations[0]).play();
  mixer.update(0);
  near(twin.children[0].morphTargetInfluences, [1, 0], "animated copy");
  near(part.morphTargetInfluences, [0.5, 0], "original of an animated copy");
}
console.log(
  "Interleaved, skinned, animated, Draco, primitive-mode, light and morph checks passed",
);
