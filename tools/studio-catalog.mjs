// Synthetic Studio packs that place every catalogued shader node, across its
// enum modes, on a grid of spheres. The sample packs use a fraction of the
// catalogue; these make the rest measurable against stock.
import { GRAPH_CATALOGS } from "../../ThreeBrowserStudio/src/graphs/catalogs.mjs";
import { compileShaderGraph } from "../../ThreeBrowserStudio/src/runtime/shader-graph-compiler.mjs";
import * as TSL from "../dist/3cpp-tsl.js";

const catalog = GRAPH_CATALOGS.shader;
const columns = 8,
  rows = 6;
const stops = [
  { color: [0.05, 0.1, 0.6, 1], position: 0 },
  { color: [0.9, 0.2, 0.1, 1], position: 0.5 },
  { color: [1, 0.9, 0.3, 1], position: 1 },
];
export const textureId = "texture/catalog";
// The swatch is one sRGB texture, so texture nodes are held to that space.
const required = { name: "p", stops, textureId, colorSpace: "srgb" };
// Where an output of each type is shown. Scalars become a grey base colour,
// which the lit sphere shows far more plainly than a roughness would.
const routes = {
  surface: [["surface", false]],
  color: [["baseColor", false]],
  vec3: [["baseColor", false]],
  float: [["baseColor", true]],
  sameNumeric: [
    ["baseColor", false],
    ["baseColor", true],
  ],
};
// Varying sources by socket type, so a node is not measured on one constant.
const world = { id: "world", type: "input.worldPosition", params: {} };
const view = { id: "view", type: "input.viewDirection", params: {} };
const split = { id: "split", type: "blender.separateXYZ", params: {} };
const uv = { id: "uv", type: "input.uv", params: {} };
// fract() of a world coordinate stays in 0..1, where scalar sockets are defined.
const splitEdge = {
  from: { nodeId: "world", port: "position" },
  to: { nodeId: "split", port: "vector" },
};
const saws = ["x", "y", "z"].map((axis) => {
  const saw = {
    id: "saw" + axis,
    type: "blender.math",
    params: { operation: "FRACT" },
  };
  return [
    [world, split, saw],
    { nodeId: saw.id, port: "value" },
    [
      splitEdge,
      {
        from: { nodeId: "split", port: axis },
        to: { nodeId: saw.id, port: "value" },
      },
    ],
  ];
});
const mixed = { id: "mixed", type: "blender.combineXYZ", params: {} };
// Successive sockets of one type take successive sources.
const sources = {
  vec3: [
    [[world], { nodeId: "world", port: "position" }],
    // The second vector is built from position too: stock miscompiles a
    // conditional whose branches both read the surface normal.
    [
      [world, split, ...saws.map((saw) => saw[0][2]), mixed],
      { nodeId: "mixed", port: "vector" },
      [
        ...saws.flatMap((saw) => saw[2]),
        ...["z", "x", "y"].map((axis, i) => ({
          from: { nodeId: "saw" + axis, port: "value" },
          to: { nodeId: "mixed", port: "xyz"[i] },
        })),
      ],
    ],
    [[view], { nodeId: "view", port: "direction" }],
  ],
  float: saws,
  vec2: [[[uv], { nodeId: "uv", port: "uv" }]],
};
// A generic socket takes the type its node is switched to.
const generic = {
  float: "float",
  integer: "float",
  vec2: "vec2",
  vec3: "vec3",
  color: "color",
};
const fixed = {
  color: {
    id: "tint",
    type: "constant.color",
    params: { value: [0.2, 0.6, 0.9, 1] },
  },
};

// A 4x4 texture of distinct opaque colours.
const swatch = Buffer.from(
  Array.from({ length: 16 }, (_, i) => [
    (i % 4) * 85,
    (i >> 2) * 85,
    255 - i * 15,
    255,
  ]).flat(),
).toString("base64");

// Stands in for the pack texture while checking that a graph compiles.
const swatchTexture = {
  isTexture: true,
  userData: {
    studioMinFilter: "linear",
    studioMagFilter: "linear",
    studioWrapS: "repeat",
    studioWrapT: "repeat",
  },
};

function modes(entry) {
  const base = {};
  const enums = [];
  for (const [key, p] of Object.entries(entry.params ?? {})) {
    if (key in required && p.required) base[key] = required[key];
    else if (p.default !== undefined) base[key] = p.default;
    else if (p.required && p.type === "enum") base[key] = p.values[0];
    if (p.type === "enum" && !(key in required)) enums.push([key, p.values]);
  }
  let sets = [["", base]];
  const product = enums.reduce((n, [, values]) => n * values.length, 1);
  if (product <= 64)
    for (const [key, values] of enums)
      sets = sets.flatMap(([label, params]) =>
        values.map((v) => [
          label + " " + key + "=" + v,
          { ...params, [key]: v },
        ]),
      );
  else
    for (const [key, values] of enums)
      for (const v of values)
        sets.push([" " + key + "=" + v, { ...base, [key]: v }]);
  return sets;
}

function graphFor(entry, params, port, [key, grey], driven) {
  const nodes = [{ id: "n", type: entry.type, params }];
  const edges = [];
  let shown = { nodeId: "n", port };
  if (grey) {
    nodes.push({ id: "show", type: "blender.combineXYZ", params: {} });
    for (const axis of ["x", "y", "z"])
      edges.push({ from: shown, to: { nodeId: "show", port: axis } });
    shown = { nodeId: "show", port: "vector" };
  }
  const used = {};
  for (const [name, socket] of Object.entries(entry.inputs ?? {})) {
    const type = /^(sameNumeric|numeric)$/.test(socket.type)
      ? (generic[params.valueType] ?? "vec3")
      : socket.type;
    // A shading frame is not a free vector, and a varying octave count
    // unrolls beyond what WGSL parses: those keep their defaults.
    const free = socket.required || !/normal|tangent|detail/i.test(name);
    // Some nodes take a scalar only as a constant; those keep it and are
    // still driven through their vectors.
    const source =
      driven &&
      free &&
      (driven === "all" || type !== "float") &&
      sources[type]?.[used[type] ?? 0];
    if (source) {
      used[type] = (used[type] ?? 0) + 1;
      for (const node of source[0]) if (!nodes.includes(node)) nodes.push(node);
      for (const edge of source[2] ?? [])
        if (!edges.includes(edge)) edges.push(edge);
      edges.push({ from: source[1], to: { nodeId: "n", port: name } });
    } else if ((socket.required || type !== socket.type) && fixed[type]) {
      if (!nodes.includes(fixed[type])) nodes.push(fixed[type]);
      edges.push({
        from: { nodeId: fixed[type].id, port: "value" },
        to: { nodeId: "n", port: name },
      });
    }
  }
  return {
    formatVersion: 1,
    id: "graph/catalog",
    domain: "shader",
    nodes,
    edges,
    outputs: { [key]: shown },
  };
}

// Every variant Studio itself accepts. Modes Studio rejects are not ours to
// render; anything that fails for another reason is a gap and stops the build.
export function variants() {
  const list = [],
    skipped = [];
  for (const entry of Object.values(catalog.nodes)) {
    if (entry.blenderId === entry.type || entry.type === "blender.reroute")
      continue;
    for (const [label, params] of modes(entry))
      for (const [port, socket] of Object.entries(entry.outputs ?? {})) {
        const name = entry.type + label + " ." + port;
        if (!routes[socket.type]) {
          skipped.push(name + ": unmeasured, no route for " + socket.type);
          continue;
        }
        let reason;
        attempts: for (const route of routes[socket.type])
          for (const driven of ["all", "vectors", false]) {
            const graph = graphFor(entry, params, port, route, driven);
            try {
              const compiled = compileShaderGraph({
                TSL,
                graph,
                textureResolver: () => swatchTexture,
              });
              const outputs = {};
              for (const [k, node] of Object.entries(compiled.outputs ?? {}))
                if (node?.isNode) outputs[k] = { node, type: node.nodeType };
              TSL.compileNodes(outputs);
              list.push({ name, graph });
              reason = null;
              break attempts;
            } catch (error) {
              if (!error.code)
                throw Error(name + ": " + error.message, { cause: error });
              reason ??= error.code + " " + error.message;
            }
          }
        if (reason) skipped.push(name + ": " + reason);
      }
  }
  return { list, skipped };
}

const entity = (id, kind, position, components, rotation = [0, 0, 0]) => ({
  id,
  kind,
  name: id,
  parentId: null,
  children: [],
  visible: true,
  transform: { position, rotation, scale: [1, 1, 1] },
  components,
  tags: [],
  scriptIds: [],
  metadata: {},
});
const mesh = (id, position, geometryId, materialId, shadows = false) =>
  entity(id, "mesh", position, {
    mesh: {
      geometryId,
      materialIds: [materialId],
      castShadow: shadows,
      receiveShadow: shadows,
    },
  });
const light = (intensity, more = {}) => ({
  light: { color: [1, 1, 1], intensity, castShadow: false, ...more },
});
const named = (items) =>
  Object.fromEntries(items.map((item) => [item.id, item]));
const physical = (id, baseColor, more = {}) => ({
  id,
  kind: "physical",
  name: id,
  baseColor,
  roughness: 0.5,
  metalness: 0,
  metadata: {},
  ...more,
});
const box = (id, width, height, depth) => ({
  id,
  kind: "box",
  name: id,
  width,
  height,
  depth,
  metadata: {},
});
const ball = (id, radius) => ({
  id,
  kind: "sphere",
  name: id,
  radius,
  widthSegments: 32,
  heightSegments: 20,
  metadata: {},
});

// A Studio project pack holding one scene, built on a sample pack's envelope.
function scenePack(template, entities, resources, settings = {}) {
  const pack = structuredClone(template);
  const doc = pack.document;
  const scene = doc.scenes[doc.activeSceneId];
  for (const key of Object.keys(doc.resources))
    doc.resources[key] = resources[key] ?? {};
  doc.scripts = Array.isArray(doc.scripts) ? [] : {};
  Object.assign(scene, {
    rootEntityIds: entities.map((e) => e.id),
    entities: named(entities),
    rootCollectionIds: [],
    collections: {},
    scriptIds: [],
  });
  Object.assign(scene.settings, {
    background: {
      mode: "color",
      color: [0.02, 0.02, 0.03],
      colorSpace: "linear-srgb",
    },
    environment: null,
    fog: null,
    activeCameraId: "entity/camera",
    ...settings,
  });
  return pack;
}

// One pack per grid of spheres, in the Studio project-pack format.
export function catalogPacks(template) {
  const { list, skipped } = variants();
  const packs = [];
  for (let start = 0; start < list.length; start += columns * rows) {
    const entities = [
      entity("entity/camera", "perspectiveCamera", [0, 0, 20], {
        camera: { fov: 18.2, near: 1, far: 60 },
      }),
      entity("entity/sun", "directionalLight", [3, 5, 8], light(3)),
      entity("entity/fill", "ambientLight", [0, 0, 0], light(0.4)),
    ];
    const resources = {
      geometries: named([ball("geometry/ball", 0.44)]),
      materials: {},
      graphs: {},
      textures: {
        [textureId]: {
          id: textureId,
          name: "Catalogue swatch",
          recipe: {
            kind: "dataTexture",
            width: 4,
            height: 4,
            channels: 4,
            data: swatch,
            wrapS: "repeat",
            wrapT: "repeat",
            minFilter: "linear",
            magFilter: "linear",
          },
        },
      },
    };
    list.slice(start, start + columns * rows).forEach(({ name, graph }, i) => {
      const graphId = "graph/catalog/" + i,
        materialId = "material/catalog/" + i;
      resources.graphs[graphId] = {
        id: graphId,
        kind: "graph",
        name,
        metadata: {},
        graph: { ...graph, id: graphId },
      };
      resources.materials[materialId] = {
        ...physical(materialId, [0.8, 0.8, 0.8], { graphId }),
        name,
      };
      entities.push(
        mesh(
          "entity/ball/" + i,
          [
            (i % columns) - (columns - 1) / 2,
            (rows - 1) / 2 - Math.floor(i / columns),
            0,
          ],
          "geometry/ball",
          materialId,
        ),
      );
    });
    packs.push(scenePack(template, entities, resources));
  }
  return { packs, count: list.length, skipped };
}

// Scenes for renderer features no sample pack isolates.
export function featurePacks(template) {
  const stripes = [
    [1, 0.1, 0.1],
    [1, 1, 1],
    [0.1, 0.3, 1],
    [1, 0.8, 0.1],
    [0.1, 0.8, 0.3],
    [0.05, 0.05, 0.05],
    [1, 0.3, 0.8],
    [0.2, 0.9, 0.9],
  ];
  const glasses = [
    { roughness: 0, thickness: 1.2, ior: 1.5 },
    { roughness: 0.35, thickness: 1.2, ior: 1.5 },
    {
      roughness: 0.1,
      thickness: 0.4,
      ior: 1.33,
      transmission: 0.6,
      tint: [0.6, 0.9, 1],
    },
    { roughness: 0.7, thickness: 2, ior: 1.8 },
  ];
  const glass = scenePack(
    template,
    [
      entity("entity/camera", "perspectiveCamera", [0, 1.6, 9], {
        camera: { fov: 34, near: 0.5, far: 60 },
      }),
      entity("entity/sun", "directionalLight", [3, 6, 8], light(3)),
      entity("entity/fill", "ambientLight", [0, 0, 0], light(0.5)),
      mesh("entity/floor", [0, -0.1, 0], "geometry/floor", "material/floor"),
      ...stripes.map((_, i) =>
        mesh(
          "entity/stripe/" + i,
          [i - 3.5, 2, -2],
          "geometry/stripe",
          "material/stripe/" + i,
        ),
      ),
      ...glasses.map((_, i) =>
        mesh(
          "entity/glass/" + i,
          [i * 2 - 3, 1.1, 1.5],
          "geometry/ball",
          "material/glass/" + i,
        ),
      ),
      mesh("entity/pane", [0, 2.9, 1.5], "geometry/pane", "material/glass/0"),
    ],
    {
      geometries: named([
        box("geometry/floor", 14, 0.2, 12),
        box("geometry/stripe", 1, 4, 0.2),
        box("geometry/pane", 3, 0.9, 0.1),
        ball("geometry/ball", 0.8),
      ]),
      materials: named([
        physical("material/floor", [0.4, 0.4, 0.42], { roughness: 0.8 }),
        ...stripes.map((color, i) =>
          physical("material/stripe/" + i, color, { roughness: 0.9 }),
        ),
        ...glasses.map(({ tint, ...more }, i) =>
          physical("material/glass/" + i, tint ?? [1, 1, 1], {
            transmission: 1,
            ...more,
          }),
        ),
      ]),
    },
  );
  const cone = {
    castShadow: true,
    shadowMapSize: 1024,
    distance: 30,
    decay: 2,
  };
  const spot = scenePack(
    template,
    [
      entity(
        "entity/camera",
        "perspectiveCamera",
        [0, 4.5, 9],
        { camera: { fov: 34, near: 0.5, far: 60 } },
        [-0.42, 0, 0],
      ),
      entity("entity/fill", "ambientLight", [0, 0, 0], light(0.15)),
      entity(
        "entity/spot/soft",
        "spotLight",
        [-3, 6, 3],
        light(160, { ...cone, angle: 0.45, penumbra: 0.5 }),
      ),
      entity(
        "entity/spot/hard",
        "spotLight",
        [4, 5, 2],
        light(120, { ...cone, color: [1, 0.6, 0.3], angle: 0.3, penumbra: 0 }),
      ),
      mesh(
        "entity/floor",
        [0, -0.1, 0],
        "geometry/floor",
        "material/floor",
        true,
      ),
      mesh(
        "entity/ball",
        [-1, 0.8, 0.5],
        "geometry/ball",
        "material/prop",
        true,
      ),
      mesh(
        "entity/block",
        [1.6, 0.75, -0.4],
        "geometry/block",
        "material/prop",
        true,
      ),
    ],
    {
      geometries: named([
        box("geometry/floor", 14, 0.2, 12),
        box("geometry/block", 1, 1.5, 1),
        ball("geometry/ball", 0.8),
      ]),
      materials: named([
        physical("material/floor", [0.6, 0.6, 0.62], { roughness: 0.7 }),
        physical("material/prop", [0.8, 0.3, 0.2], { roughness: 0.4 }),
      ]),
    },
  );
  // Image-based lighting alone: a mirror shows the orientation of the
  // environment, and the ramps its filtering by roughness.
  const ramp = [0, 0.15, 0.3, 0.5, 0.75, 1];
  const lit = (mode, more) =>
    scenePack(
      template,
      [
        entity("entity/camera", "perspectiveCamera", [0, 1.2, 11], {
          camera: { fov: 34, near: 0.5, far: 60 },
        }),
        mesh("entity/floor", [0, -1.1, 0], "geometry/floor", "material/floor"),
        ...ramp.flatMap((_, i) => [
          mesh(
            "entity/metal/" + i,
            [i * 1.9 - 4.75, 2.2, 0],
            "geometry/ball",
            "material/metal/" + i,
          ),
          mesh(
            "entity/plastic/" + i,
            [i * 1.9 - 4.75, 0.1, 0],
            "geometry/ball",
            "material/plastic/" + i,
          ),
        ]),
      ],
      {
        geometries: named([
          box("geometry/floor", 14, 0.2, 8),
          ball("geometry/ball", 0.8),
        ]),
        materials: named([
          physical("material/floor", [0.5, 0.5, 0.5], { roughness: 0.6 }),
          ...ramp.flatMap((roughness, i) => [
            physical("material/metal/" + i, [0.95, 0.93, 0.88], {
              roughness,
              metalness: 1,
            }),
            physical("material/plastic/" + i, [0.8, 0.25, 0.15], {
              roughness,
            }),
          ]),
        ]),
      },
      { environment: { mode, ...more } },
    );
  // One instanced entity: rotated and scaled copies that cast and take the
  // sun's shadow.
  const copies = Array.from({ length: 24 }, (_, i) => ({
    position: [
      (i % 6) * 1.6 - 4,
      0.5 + (i % 3) * 0.2,
      2 - Math.floor(i / 6) * 1.8,
    ],
    rotation: [i * 0.3, i * 0.5, 0],
    scale: [0.5 + (i % 4) * 0.15, 0.7, 0.5],
  }));
  const instances = scenePack(
    template,
    [
      entity(
        "entity/camera",
        "perspectiveCamera",
        [0, 5, 10],
        { camera: { fov: 34, near: 0.5, far: 60 } },
        [-0.45, 0, 0],
      ),
      entity(
        "entity/sun",
        "directionalLight",
        [4, 8, 5],
        light(3, { castShadow: true, shadowMapSize: 2048 }),
      ),
      entity("entity/fill", "ambientLight", [0, 0, 0], light(0.4)),
      mesh(
        "entity/floor",
        [0, -0.1, 0],
        "geometry/floor",
        "material/floor",
        true,
      ),
      entity("entity/copies", "instancedMesh", [0, 0, 0], {
        mesh: {
          geometryId: "geometry/block",
          materialIds: ["material/prop"],
          castShadow: true,
          receiveShadow: true,
          count: copies.length,
          instances: copies,
        },
      }),
    ],
    {
      geometries: named([
        box("geometry/floor", 14, 0.2, 12),
        box("geometry/block", 1, 1, 1),
      ]),
      materials: named([
        physical("material/floor", [0.6, 0.6, 0.62], { roughness: 0.7 }),
        physical("material/prop", [0.2, 0.5, 0.8], { roughness: 0.35 }),
      ]),
    },
  );
  // Every optional lobe under an environment and a shadowed sun, which is
  // also the largest mix of textures one program is handed.
  const lobes = [
    { clearcoat: 1, clearcoatRoughness: 0.1, roughness: 0.6 },
    {
      sheen: 1,
      sheenColor: [0.9, 0.6, 0.2],
      sheenRoughness: 0.4,
      roughness: 0.9,
    },
    { iridescence: 1, roughness: 0.2, metalness: 1 },
    { anisotropy: 0.8, roughness: 0.35, metalness: 1 },
    { transmission: 1, thickness: 1, ior: 1.5, roughness: 0.1 },
    { specularIntensity: 0.3, roughness: 0.2 },
  ];
  const layered = scenePack(
    template,
    [
      entity("entity/camera", "perspectiveCamera", [0, 1.4, 11], {
        camera: { fov: 34, near: 0.5, far: 60 },
      }),
      entity(
        "entity/sun",
        "directionalLight",
        [3, 7, 6],
        light(2, { castShadow: true, shadowMapSize: 2048 }),
      ),
      mesh(
        "entity/floor",
        [0, -0.1, 0],
        "geometry/floor",
        "material/floor",
        true,
      ),
      ...lobes.map((_, i) =>
        mesh(
          "entity/lobe/" + i,
          [i * 1.9 - 4.75, 1, 0],
          "geometry/ball",
          "material/lobe/" + i,
          true,
        ),
      ),
    ],
    {
      geometries: named([
        box("geometry/floor", 14, 0.2, 8),
        ball("geometry/ball", 0.8),
      ]),
      materials: named([
        physical("material/floor", [0.5, 0.5, 0.5], { roughness: 0.6 }),
        ...lobes.map((more, i) =>
          physical("material/lobe/" + i, [0.7, 0.2, 0.25], more),
        ),
      ]),
    },
    { environment: { mode: "studio" } },
  );
  return {
    "feature-lobes": layered,
    "feature-glass": glass,
    "feature-spot": spot,
    "feature-instances": instances,
    "feature-environment-studio": lit("studio", {}),
    "feature-environment-sky": lit("sky", { intensity: 1.5, rotation: 0.7 }),
  };
}
