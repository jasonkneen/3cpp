// Checks what the Mac app offers in place of a browser: loading pictures and
// models, timers, and input reaching the controls.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { deflateSync, crc32 } from "node:zlib";
import { dracoModel, glb } from "./glb.mjs";
import { onMac } from "./mac.mjs";

// Linux and Windows resolve the GLES entry points through this table.
{
  const source = readFileSync("cpp/web.cpp","utf8");
  const loader = readFileSync("cpp/desktop/compat/gl_loader.hpp","utf8");
  const calls = new Set([...source.matchAll(/\b(gl[A-Z]\w+)\s*\(/g)].map(m=>m[1]));
  assert.deepEqual([...calls].filter(name=>!loader.includes("F("+name+",")),[],
    "GLES function missing from desktop loader");
}

// Every function that the engines share and JavaScript names must be in the
// list that the native apps bind, or it only works in a browser.
{
  const read = (dir) =>
    readdirSync(dir)
      .filter((f) => /\.(js|hpp)$/.test(f) && f !== "metal.hpp")
      .map((f) => readFileSync(dir + "/" + f, "utf8"))
      .join("\n");
  const cpp = read("cpp"),
    js = read("src"),
    list = readFileSync("cpp/bindings.hpp", "utf8");
  const missing = [...cpp.matchAll(/^API [^\n(]*?(\w+)\(/gm)]
    .map(([, name]) => name)
    .filter((name) => RegExp(`\\b_${name}\\b|"${name}"`).test(js))
    .filter((name) => !list.includes(`BIND(${name})`));
  assert.deepEqual(missing, [], "not bound in cpp/bindings.hpp");
}

function png(width, height, rgba) {
  const chunk = (name, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length);
    out.write(name, 4);
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const header = Buffer.from([0, 0, 0, width, 0, 0, 0, height, 8, 6, 0, 0, 0]);
  const rows = Array.from({ length: height }, (_, y) =>
    Buffer.from([0, ...rgba.slice(4 * width * y, 4 * width * (y + 1))]),
  );
  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
// Red and see-through green above blue and grey.
const paint = [
  255, 0, 0, 255, 10, 200, 30, 64, 0, 0, 255, 255, 90, 90, 90, 255,
];
const picture = png(2, 2, paint);
const quad = glb(
  {
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: "VEC3" },
      { bufferView: 1, componentType: 5126, count: 4, type: "VEC2" },
      { bufferView: 2, componentType: 5123, count: 6, type: "SCALAR" },
    ],
    images: [{ bufferView: 3, mimeType: "image/png" }],
    textures: [{ source: 0 }],
    materials: [
      {
        name: "caf\u00e9",
        extensions: { KHR_materials_unlit: {} },
        pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
      },
    ],
    meshes: [
      {
        primitives: [
          {
            attributes: { POSITION: 0, TEXCOORD_0: 1 },
            indices: 2,
            material: 0,
          },
        ],
      },
    ],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
  },
  [
    { data: new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]) },
    // glTF counts down from the top of the picture.
    { data: new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]) },
    { data: new Uint16Array([0, 1, 2, 0, 2, 3]) },
    { data: picture },
  ],
);
const got = await onMac(
  "host",
  `import * as T from "three";
const run = async () => {
  const out = {};
  const image = await new T.ImageLoader().loadAsync("picture.png");
  out.image = [image.width, image.height, ...image.data];
  const inline = await new T.ImageLoader().loadAsync(${JSON.stringify("data:image/png;base64," + picture.toString("base64"))});
  out.inline = Array.from(inline.data);
  out.missing = await new T.ImageLoader().loadAsync("nothing.png").then(() => "loaded", () => "failed");
  const { scene } = await new T.GLTFLoader().loadAsync("quad.glb");
  const mesh = scene.children[0];
  out.name = mesh.material.name;
  mesh.material = new T.MeshBasicMaterial({ map: mesh.material.map });
  const r = new T.WebGLRenderer();
  r.setSize(16, 16);
  const flat = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  flat.position.z = 5;
  r.render(scene, flat);
  out.corners = [[3, 12], [3, 3], [12, 3]].map(([x, y]) => Array.from(r.backend.read(x, y, 1, 1)));
  const model = await new T.GLTFLoader().setDRACOLoader(new T.DRACOLoader()).loadAsync("corner.glb");
  out.draco = model.scene.children[0].geometry.index.count;
  // A drag of the full height is one whole turn, so a quarter faces along x.
  const camera = new T.PerspectiveCamera(90, 1, 0.1, 100);
  camera.position.z = 5;
  const canvas = r.domElement;
  r.setSize(200, 200);
  const events = [];
  const controls = new T.OrbitControls(camera, canvas);
  for (const type of ["start", "end"]) controls.addEventListener(type, () => events.push(type));
  addEventListener("keydown", (e) => events.push(e.code));
  addEventListener("resize", () => events.push(innerWidth));
  const at = (clientX, clientY, button = 0) => ({ clientX, clientY, button });
  __input("pointerdown", at(100, 100));
  __input("pointermove", at(50, 100, -1));
  __input("pointerup", at(50, 100));
  __input("pointermove", at(0, 100, -1));
  out.orbit = camera.position.toArray();
  __input("wheel", { deltaY: 100, deltaMode: 0 });
  out.zoom = camera.position.length();
  controls.dispose();
  __input("pointerdown", at(100, 100));
  __input("keydown", { code: "KeyW", key: "w" });
  __resized(500, 400, 2);
  out.events = events;
  await new Promise((ok) => setTimeout(ok, 5));
  report(out);
};
run().catch((e) => report({ error: e + "\\n" + e.stack }));`,
  {
    files: {
      "picture.png": picture,
      "quad.glb": Buffer.from(quad),
      "corner.glb": Buffer.from(
        await dracoModel(
          [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1],
          [0, 1, 2, 0, 2, 3, 0, 3, 1],
        ),
      ),
    },
  },
);
if (got) {
  assert.equal(got.error, undefined);
  assert.deepEqual(got.image, [2, 2, ...paint]);
  assert.deepEqual(got.inline, paint);
  assert.equal(got.missing, "failed");
  assert.equal(got.name, "caf\u00e9");
  [
    [255, 0, 0],
    [0, 0, 255],
    [90, 90, 90],
  ].forEach((want, i) =>
    assert.ok(
      want.every((v, k) => Math.abs(v - got.corners[i][k]) <= 1),
      `corner ${i}: ${got.corners[i]}, expected ${want}`,
    ),
  );
  assert.equal(got.draco, 9);
  [5, 0, 0].forEach((v, i) =>
    assert.ok(Math.abs(got.orbit[i] - v) < 0.01, "orbit " + got.orbit),
  );
  // Three's zoom scale is 0.95^(zoomSpeed*|delta*0.01|), not the old
  // exp(delta*0.0015) guess.
  assert.ok(Math.abs(got.zoom - 5 / 0.95) < 0.01, "zoom " + got.zoom);
  // Three's wheel handler dispatches its own start/end pair around the
  // zoom, same as a drag does.
  assert.deepEqual(got.events, ["start", "end", "start", "end", "KeyW", 500]);
  console.log("Mac app loading and input checks passed");
}
