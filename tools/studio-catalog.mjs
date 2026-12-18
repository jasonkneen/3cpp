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
const required = { name: "p", stops };
// Varying sources by socket type, so a node is not measured on one constant.
const world = { id: "world", type: "input.worldPosition", params: {} };
const normal = { id: "normal", type: "input.normal", params: {} };
const view = { id: "view", type: "input.viewDirection", params: {} };
const split = { id: "split", type: "blender.separateXYZ", params: {} };
const uv = { id: "uv", type: "input.uv", params: {} };
const size = { id: "size", type: "math.abs", params: {} };
// |normal.x| stays in 0..1, where every scalar socket is defined.
const unitEdges = [
  {
    from: { nodeId: "normal", port: "normal" },
    to: { nodeId: "split", port: "vector" },
  },
  {
    from: { nodeId: "split", port: "x" },
    to: { nodeId: "size", port: "value" },
  },
];
// Successive sockets of one type take successive sources.
const sources = {
  vec3: [
    [[world], { nodeId: "world", port: "position" }],
    [[normal], { nodeId: "normal", port: "normal" }],
    [[view], { nodeId: "view", port: "direction" }],
  ],
  // One float only: a varying octave count unrolls beyond what WGSL parses.
  float: [
    [[normal, split, size], { nodeId: "size", port: "value" }, unitEdges],
  ],
  vec2: [[[uv], { nodeId: "uv", port: "uv" }]],
};
const fixed = {
  color: {
    id: "tint",
    type: "constant.color",
    params: { value: [0.2, 0.6, 0.9, 1] },
  },
};

function modes(entry) {
  const base = {};
  const enums = [];
  for (const [key, p] of Object.entries(entry.params ?? {})) {
    if (key in required && p.required) base[key] = required[key];
    else if (p.default !== undefined) base[key] = p.default;
    if (p.type === "enum") enums.push([key, p.values]);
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

function graphFor(entry, params, port, key, driven) {
  const nodes = [{ id: "n", type: entry.type, params }];
  const edges = [];
  const used = {};
  for (const [name, socket] of Object.entries(entry.inputs ?? {})) {
    // A shading frame is not a free vector: normals and tangents keep defaults.
    const source =
      driven &&
      !/normal|tangent/i.test(name) &&
      sources[socket.type]?.[used[socket.type] ?? 0];
    if (source) {
      used[socket.type] = (used[socket.type] ?? 0) + 1;
      for (const node of source[0]) if (!nodes.includes(node)) nodes.push(node);
      for (const edge of source[2] ?? [])
        if (!edges.includes(edge)) edges.push(edge);
      edges.push({ from: source[1], to: { nodeId: "n", port: name } });
    } else if (socket.required && fixed[socket.type]) {
      if (!nodes.includes(fixed[socket.type])) nodes.push(fixed[socket.type]);
      edges.push({
        from: { nodeId: fixed[socket.type].id, port: "value" },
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
    outputs: { [key]: { nodeId: "n", port } },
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
        const key = Object.entries(catalog.outputs).find(([, o]) =>
          o.types.includes(socket.type),
        )?.[0];
        if (!key) {
          skipped.push(name + ": no material output takes " + socket.type);
          continue;
        }
        let reason;
        for (const driven of [true, false]) {
          const graph = graphFor(entry, params, port, key, driven);
          try {
            const compiled = compileShaderGraph({ TSL, graph });
            const outputs = {};
            for (const [k, node] of Object.entries(compiled.outputs ?? {}))
              if (node?.isNode) outputs[k] = { node, type: node.nodeType };
            TSL.compileNodes(outputs);
            list.push({ name, graph });
            reason = null;
            break;
          } catch (error) {
            if (!error.code)
              throw Error(name + ": " + error.message, { cause: error });
            reason = error.code + " " + error.message;
          }
        }
        if (reason) skipped.push(name + ": " + reason);
      }
  }
  return { list, skipped };
}

// One pack per grid of spheres, in the Studio project-pack format.
export function catalogPacks(template) {
  const { list, skipped } = variants();
  const packs = [];
  for (let start = 0; start < list.length; start += columns * rows) {
    const pack = structuredClone(template);
    const doc = pack.document;
    const scene = doc.scenes[doc.activeSceneId];
    const entity = (id, kind, position, components) => ({
      id,
      kind,
      name: id,
      parentId: null,
      children: [],
      visible: true,
      transform: { position, rotation: [0, 0, 0], scale: [1, 1, 1] },
      components,
      tags: [],
      scriptIds: [],
      metadata: {},
    });
    const light = (intensity) => ({
      light: { color: [1, 1, 1], intensity, castShadow: false },
    });
    const entities = {
      "entity/camera": entity(
        "entity/camera",
        "perspectiveCamera",
        [0, 0, 20],
        {
          camera: { fov: 18.2, near: 1, far: 60 },
        },
      ),
      "entity/sun": entity(
        "entity/sun",
        "directionalLight",
        [3, 5, 8],
        light(3),
      ),
      "entity/fill": entity(
        "entity/fill",
        "ambientLight",
        [0, 0, 0],
        light(0.4),
      ),
    };
    const resources = {
      geometries: {
        "geometry/ball": {
          id: "geometry/ball",
          kind: "sphere",
          name: "Ball",
          radius: 0.44,
          widthSegments: 32,
          heightSegments: 20,
          metadata: {},
        },
      },
      materials: {},
      graphs: {},
    };
    list.slice(start, start + columns * rows).forEach(({ name, graph }, i) => {
      const graphId = "graph/catalog/" + i,
        materialId = "material/catalog/" + i,
        id = "entity/ball/" + i;
      resources.graphs[graphId] = {
        id: graphId,
        kind: "graph",
        name,
        metadata: {},
        graph: { ...graph, id: graphId },
      };
      resources.materials[materialId] = {
        id: materialId,
        kind: "physical",
        name,
        baseColor: [0.8, 0.8, 0.8],
        roughness: 0.5,
        metalness: 0,
        metadata: {},
        graphId,
      };
      entities[id] = entity(
        id,
        "mesh",
        [
          (i % columns) - (columns - 1) / 2,
          (rows - 1) / 2 - Math.floor(i / columns),
          0,
        ],
        {
          mesh: {
            geometryId: "geometry/ball",
            materialIds: [materialId],
            castShadow: false,
            receiveShadow: false,
          },
        },
      );
    });
    for (const key of Object.keys(doc.resources))
      doc.resources[key] = resources[key] ?? {};
    doc.scripts = Array.isArray(doc.scripts) ? [] : {};
    Object.assign(scene, {
      rootEntityIds: Object.keys(entities),
      entities,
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
    });
    packs.push(pack);
  }
  return { packs, count: list.length, skipped };
}
