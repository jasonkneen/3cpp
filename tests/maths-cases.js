import earcut from "earcut";
// Outlines that are hard to fill: crossing themselves, with points repeated or
// in line, and with holes that touch or stick out. The same ones every time.
export function* outlines(count, seed = 1) {
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < count; i++) {
    const grid = random() < 0.6 ? 1 + Math.floor(random() * 12) : 0,
      tidy = random() < 0.6;
    const ring = (n, x, y, r) =>
      Array.from({ length: n }, (_, j) => {
        const a = ((tidy ? j : random() * n) / n) * 2 * Math.PI,
          d = r * (0.3 + 0.7 * random());
        return [x + d * Math.cos(a), y + d * Math.sin(a)].map((v) =>
          grid ? Math.round(v * grid) / grid : v,
        );
      });
    const holes = Math.floor(random() * 6);
    yield [
      ring(3 + Math.floor(random() ** 3 * 200), 0, 0, 10),
      ...Array.from({ length: holes }, () =>
        ring(
          1 + Math.floor(random() ** 2 * 30),
          random() * 12 - 6,
          random() * 12 - 6,
          3 * random(),
        ),
      ),
    ];
  }
}
// How many of them C++ fills with other triangles than earcut does.
export function misfilled(T, count, seed) {
  let wrong = 0;
  const path = (Kind, ring) =>
    new Kind(ring.map(([x, y]) => new T.Vector2(x, y)));
  for (const [outline, ...holes] of outlines(count, seed)) {
    const shape = path(T.Shape, outline);
    shape.holes = holes.map((ring) => path(T.Path, ring));
    // Triangulate the exact points ShapeGeometry itself samples, not the raw
    // generated rings: three.js's own Path/Curve resampling can legitimately
    // drop a repeated or collinear point before it ever reaches earcut (a
    // LineCurve's two endpoints collapse to one where consecutive points are
    // equal), so this checks the C++ earcut port against the reference on
    // the same input the geometry actually builds from.
    const { shape: outPts, holes: allHolePts } = shape.extractPoints(12),
      // A single-point ring (no lineTo segments for a curve-based Path to
      // build) samples to zero points. ShapeGeometry still lists it as an
      // empty contour -- harmless there -- but the reference earcut library
      // throws walking an empty hole, so only the truly-empty ones are
      // dropped here; anything earcut can actually accept is kept, to match
      // exactly what ShapeGeometry itself feeds the C++ port.
      holePts = allHolePts.filter((ring) => ring.length > 0),
      flat = (pts) => pts.flatMap((p) => [p.x, p.y]),
      starts = [];
    let n = outPts.length;
    for (const ring of holePts) {
      starts.push(n);
      n += ring.length;
    }
    const want = earcut([...flat(outPts), ...holePts.flatMap(flat)], starts),
      { index } = new T.ShapeGeometry(shape);
    wrong +=
      index.count !== want.length || want.some((v, i) => v !== index.array[i]);
  }
  return wrong;
}
// Results the C++ maths must give on every backend: each case's name, what it
// got and what is right.
export function cases(T) {
  const out = {};
  const is = (name, got, want) => (out[name] = { got: got.map(Number), want });
  const v = (...args) => new T.Vector3(...args);
  const triangle = (more) =>
    new T.BufferGeometry().setAttribute(
      "position",
      new T.BufferAttribute(
        new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 0, ...(more ?? [])]),
        3,
      ),
    );

  is("filled outlines", [misfilled(T, 400)], [0]);

  const packed = new T.BufferGeometry().setAttribute(
    "position",
    new T.InterleavedBufferAttribute(
      new T.InterleavedBuffer(
        new Float32Array([9, -1, 0, 0, 9, 3, 4, 0, 9, 1, 2, 6]),
        4,
      ),
      3,
      1,
    ),
  );
  packed.computeBoundingSphere();
  const { min, max } = packed.boundingBox,
    { center, radius } = packed.boundingSphere;
  is("box", [...min.toArray(), ...max.toArray()], [-1, 0, 0, 3, 4, 6]);
  is("sphere", [...center.toArray(), radius], [1, 2, 3, Math.sqrt(17)]);

  // The fourth vertex belongs to no triangle.
  const loose = triangle([5, 5, 5]);
  loose.computeVertexNormals();
  is(
    "normals",
    Array.from(loose.attributes.normal.array),
    [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0],
  );
  let refused = false;
  try {
    triangle().setIndex([0, 1, 7]).computeVertexNormals();
  } catch (e) {
    refused = e instanceof RangeError;
  }
  is("bad index", [refused], [1]);

  // Squashing a slope turns its normal towards the squashed axis.
  const slope = triangle();
  const half = Math.SQRT1_2;
  slope.setAttribute(
    "normal",
    new T.BufferAttribute(
      new Float32Array([half, half, 0, 0, 0, 1, 1, 0, 0]),
      3,
    ),
  );
  slope.applyMatrix4(new T.Matrix4().makeScale(1, 0.5, 1));
  slope.translate(1, 0, 0);
  is(
    "moved",
    Array.from(slope.attributes.position.array),
    [1, 0, 0, 3, 0, 0, 1, 1, 0],
  );
  is("turned", Array.from(slope.attributes.normal.array), [
    1 / Math.sqrt(5),
    2 / Math.sqrt(5),
    0,
    0,
    0,
    1,
    1,
    0,
    0,
  ]);

  const pick = (object, z = 5, far = Infinity) => {
    object.updateMatrixWorld(true);
    const from = v(0.5, 0.5, z),
      ray = new T.Raycaster(from, v(0, 0, -Math.sign(z)), 0, far);
    return ray
      .intersectObject(object)
      .flatMap((h) => [
        h.distance,
        ...h.point.toArray(),
        ...h.face.normal.toArray(),
        h.instanceId ?? -1,
      ]);
  };
  const hit = [5, 0.5, 0.5, 0, 0, 0, 1, -1],
    behind = [5, 0.5, 0.5, 0, 0, 0, 1, -1];
  for (const [side, front, back] of [
    [0, hit, []],
    [1, [], behind],
    [2, hit, behind],
  ]) {
    const mesh = new T.Mesh(triangle(), new T.MeshBasicMaterial({ side }));
    is("front of side " + side, pick(mesh), front);
    is("back of side " + side, pick(mesh, -5), back);
  }
  const indexed = triangle().setIndex([0, 1, 2, 0, 2, 1]);
  indexed.setDrawRange(3, 3);
  const mesh = new T.Mesh(indexed, new T.MeshBasicMaterial());
  is("draw range", pick(mesh), []);
  is("draw range back", pick(mesh, -5), [5, 0.5, 0.5, 0, 0, 0, -1, -1]);
  const many = new T.InstancedMesh(triangle(), new T.MeshBasicMaterial(), 3);
  [-1, 9, 2].forEach((z, i) =>
    many.setMatrixAt(i, new T.Matrix4().makeTranslation(0, 0, z)),
  );
  is("copies", pick(many), [
    ...[3, 0.5, 0.5, 2, 0, 0, 1, 2],
    ...[6, 0.5, 0.5, -1, 0, 0, 1, 0],
  ]);
  is("too far", pick(many, 5, 4), [3, 0.5, 0.5, 2, 0, 0, 1, 2]);

  const node = new T.Object3D();
  node.name = "node";
  const track = (key, times, values, interpolation) => ({
    name: "node." + key,
    times,
    values,
    interpolation,
  });
  const clip = new T.AnimationClip("all", 4, [
    track("position", [0, 2, 4], [0, 0, 0, 4, 2, 0, 0, 0, 8]),
    track("quaternion", [0, 2], [0, 0, 0, 1, 0, 0, -1, 0]),
    track("scale", [0, 2], [1, 1, 1, 3, 3, 3], "STEP"),
    track("visible", [0, 2], [true, false], "STEP"),
    track("renderOrder", [1], [7]),
  ]);
  const mixer = new T.AnimationMixer(node);
  mixer.clipAction(clip).play();
  const state = () => [
    ...node.position.toArray(),
    ...node.quaternion.toArray(),
    ...node.scale.toArray(),
    node.visible === true,
    node.renderOrder,
  ];
  mixer.update(1);
  is("early", state(), [2, 1, 0, 0, 0, -half, half, 1, 1, 1, 1, 7]);
  mixer.update(2);
  is("late", state(), [2, 1, 4, 0, 0, -1, 0, 3, 3, 3, 0, 7]);

  // One clip played on two objects, one of them stopped and started again.
  const pair = [new T.Object3D(), new T.Object3D()],
    slide = new T.AnimationClip("slide", 4, [
      track("position", [0, 4], [0, 0, 0, 4, 0, 0]),
    ]);
  for (const o of pair) o.name = "node";
  const both = new T.AnimationMixer(pair[0]),
    [one, two] = pair.map((o) => both.clipAction(slide, o));
  const at = () => pair.map((o) => o.position.x);
  one.play().play();
  two.play();
  both.update(1);
  is("both", at(), [1, 1]);
  one.stop();
  both.update(1);
  is("one stopped", at(), [0, 2]);
  one.stop().play();
  both.update(1);
  is("one again", at(), [1, 3]);

  const bone = new T.Bone(),
    skin = new T.SkinnedMesh(triangle(), new T.MeshBasicMaterial());
  bone.position.x = 1;
  skin.add(bone);
  skin.updateMatrixWorld(true);
  skin.bind(new T.Skeleton([bone]));
  bone.rotation.z = Math.PI / 2;
  skin.position.set(3, 4, 5);
  skin.updateMatrixWorld(true);
  // Turning about x = 1 takes the origin to (1, -1).
  is(
    "palette",
    Array.from(skin.palette()),
    [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 1, -1, 0, 1],
  );
  for (const [name, got] of shapes(T)) is(name, got, SHAPES[name]);
  return out;
}
// Taken from the JavaScript builders that the C++ ones replaced.
const SHAPES = {
  plane: [30, 120, 0, 88.175, 0.12111111, 1.93333333, 2.77750002],
  box: [
    94, 312, 6, 276, 36, 5, 266.29166667, 0.0035461, -0.02836879, 2.9011525,
  ],
  rounded: [900, 0, 6, 750, 150, 5, 0.01753966, 0.00140203, 2.99233339],
  // Cylinder/cone now match three's own one-centre-vertex-per-face caps and
  // x-outer/y-inner torso face order (count moved 42->54, 19->23); sphere,
  // torus and circle now honour phi/theta start/length and three's exact
  // index winding. All five checked against real three r185 directly, not
  // regenerated blind.
  cylinder: [
    54, 126, 3, 105, 21, 2, 122.5952380952381, 0.30940062525095763,
    0.4398518184452881, 3.0247614422157683,
  ],
  cone: [
    23, 30, 2, 15, 15, 2, 71.56666666666666, -0.7351084826649099,
    -0.363120976133623, 3.0530642380371042,
  ],
  // Checked against real three r185 directly before writing these; lathe
  // now carries phiStart/phiLength and a literal face-index order matching
  // three's, and capsule is a direct port of three's own CapsuleGeometry
  // (it used to go through lathe(), with a different vertex/UV scheme).
  lathe: [
    40, 162, 0, 116.5679012345679, 1.3375242151319982, 0.08601266474773483,
    2.9291667129844425,
  ],
  capsule: [
    80, 378, 0, 235.9973544973545, -0.09087472856044769,
    -0.1234161247809728, 2.996723980247043,
  ],
  sphere: [
    48, 168, 0, 140.41071428571428, -0.3356966839896308, -0.1678483419948154,
    2.895535748374338,
  ],
  torus: [
    48, 210, 0, 141.62857142857143, 4.5130694527179, 0.34484514014588463,
    2.9720238586887717,
  ],
  knot: [147, 720, 0, 436.95972222, 0.10631873, -0.03523144, 2.97029479],
  circle: [
    7, 15, 0, 13.6, 1.6466120268617357, 1.9047619047619047,
    2.938258718898786,
  ],
  ring: [28, 108, 0, 81.22222222, 3.4500319, 1.92857143, 3.7433187],
  // The four PolyhedronGeometry types are now three's own vertex/index
  // tables and subdivision/UV algorithm (cpp/shapes.hpp `solid`), not a
  // from-scratch convex-hull construction; checked against real three r185
  // directly, not regenerated blind.
  tetrahedron: [
    48, 0, 0, -0.004718696077664693, -0.004718696077664693,
    2.731485704968994,
  ],
  octahedron: [
    216, 0, 0, -0.02018090236334153, -0.02018090236334153,
    2.987861937170641,
  ],
  dodecahedron: [
    108, 0, 0, -0.07605125782666383, -0.018231944404210186,
    3.170884325289754,
  ],
  icosahedron: [
    240, 0, 0, 0.0019419206513298882, 0.0019419206513298882,
    3.037117245948563,
  ],
  extrude: [48, 0, 2, 18, 30, 1, 5.35416667, 0.24271905, 3.80729167],
  bevel: [108, 0, 2, 18, 90, 1, 4.36269787, 0.26702693, 4.79629624],
  // Checked against real three r185 directly before writing these; tube()
  // now takes the Frenet frame (normal/binormal) computeFrenetFrames
  // already gives JS, instead of deriving its own frame. loop's normal/
  // position differ from three by ~1e-5 (float32 round-off on a closed
  // curve's accumulated rotation), inside curves.mjs's own tolerance.
  tube: [
    70, 324, 0, 205.87654320987653, 6.44250103653595, -0.2640348581077498,
    2.9384920957365206,
  ],
  loop: [
    54, 240, 0, 159.20416666666668, 4.096528110594523, 0.3553332197505055,
    2.9143518737896725,
  ],
  // Was 0.02653727 before EdgesGeometry matched three's own edge-matching
  // and emission order exactly (cpp/shapes.hpp `edges`); checked against
  // real three r185 (-0.05125831895404392), not regenerated blind.
  edges: [72, 0, 0, -0.05125831895404392],
};
// What each shape comes to: its vertices, indices and groups counted, then a
// weighted mean of every attribute, which moves if any value or its place does.
export function shapes(T) {
  const flat = (...pairs) => pairs.map((p) => new T.Vector2(...p)),
    outline = new T.Shape(flat([0, 0], [2, 0], [2, 1], [1, 1.5], [0, 1])),
    path = (closed, ...points) =>
      new T.CatmullRomCurve3(
        points.map((p) => new T.Vector3(...p)),
        closed,
      ),
    bevel = { bevelEnabled: true, bevelSize: 0.1, bevelThickness: 0.2 };
  const made = {
    plane: new T.PlaneGeometry(2, 3, 4, 5),
    box: new T.BoxGeometry(1, 2, 3, 2, 3, 4),
    rounded: new T.RoundedBoxGeometry(1, 2, 3, 2, 0.2),
    cylinder: new T.CylinderGeometry(1, 2, 3, 7, 2),
    cone: new T.ConeGeometry(1, 2, 5),
    lathe: new T.LatheGeometry(flat([0, 0], [1, 0.2], [0.5, 1], [0, 1.4]), 9),
    capsule: new T.CapsuleGeometry(0.5, 2, 3, 9),
    sphere: new T.SphereGeometry(2, 7, 5),
    torus: new T.TorusGeometry(2, 0.3, 5, 7, 2),
    knot: new T.TorusKnotGeometry(1, 0.2, 20, 6, 3, 4),
    circle: new T.CircleGeometry(2, 5, 1, 2),
    ring: new T.RingGeometry(1, 3, 6, 3, 0.5, 2),
    tetrahedron: new T.TetrahedronGeometry(1, 1),
    octahedron: new T.OctahedronGeometry(1, 2),
    dodecahedron: new T.DodecahedronGeometry(2),
    icosahedron: new T.IcosahedronGeometry(1, 1),
    extrude: new T.ExtrudeGeometry(outline, { depth: 2 }),
    bevel: new T.ExtrudeGeometry(outline, { depth: 1, ...bevel }),
    tube: new T.TubeGeometry(
      path(false, [0, 0, 0], [0, 1, 1], [1, 2, 1], [2, 0, 3]),
      ...[9, 0.3, 6],
    ),
    loop: new T.TubeGeometry(
      path(true, [0, 0, 0], [2, 0, 0], [2, 0, 2], [0, 1, 2]),
      ...[8, 0.2, 5, true],
    ),
    edges: new T.EdgesGeometry(new T.CylinderGeometry(1, 1, 1, 12), 20),
  };
  const mean = (values) =>
    Array.from(values).reduce((a, x, i) => a + x * (1 + (i % 11)), 0) /
    values.length;
  return Object.entries(made).map(
    ([name, { attributes: a, index, groups }]) => [
      name,
      [
        a.position.count,
        index?.count ?? 0,
        groups.length,
        ...groups.slice(-1).flatMap((g) => [g.start, g.count, g.materialIndex]),
        ...(index ? [mean(index.array)] : []),
        ...["position", "normal", "uv"].flatMap((k) =>
          a[k] ? [mean(a[k].array)] : [],
        ),
      ],
    ],
  );
}
// The names of the cases that went wrong, with both values.
export const wrong = (T) =>
  Object.entries(cases(T))
    .filter(
      ([, { got, want }]) =>
        got.length !== want.length ||
        got.some((x, i) => !(Math.abs(x - want[i]) < 1e-6)),
    )
    .map(([name, { got, want }]) => `${name}: got ${got}, expected ${want}`);
// A known answer for cpp/environment.hpp's prefilterEquirect: the output
// level 0 (no blur) is a fixed, hand-checkable 8x4 source with the source
// width equal to the output width, so the exact texel mapping
// floor((2i+1)*W/(2w)) is the identity and the answer is the source itself.
export function prefilterCase() {
  const w = 8,
    h = 4,
    data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      data.set([x * 30, y * 60 + 10, (x + y) * 5, 255], 4 * (y * w + x));
  return { w, h, data, level0: data.slice() };
}
