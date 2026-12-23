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
        // Math.cos/Math.sin aren't required to round the same way on every
        // JS engine, unlike +, -, * and /: without this, one point in 400
        // outlines could come out a ULP apart on web (V8) versus native
        // (JavaScriptCore), which was once enough to earcut it differently.
        // Quantizing always, not just when grid snapping already would, kills
        // that ULP before it reaches Earcut::cut, on every platform.
        const q = grid || 1e9;
        return [x + d * Math.cos(a), y + d * Math.sin(a)].map(
          (v) => Math.round(v * q) / q,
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
// A simple FNV-1a fold, used only to compare a triangulation against a
// stored checksum below, not for anything security-sensitive.
function hash(values) {
  let h = 2166136261;
  for (const v of values) {
    h ^= v;
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
// Three.js's own ShapeUtils.triangulateShape (reading the version of earcut
// it bundles), run once against outlines(400) with the default seed, on the
// exact points ShapeGeometry itself would sample and reverse/trim per
// contour (see misfilled below) -- a checksum of each outline's
// triangle-index array, so this file never has to depend on three.js as a
// package. Real ShapeGeometry itself cannot build 141 of these 400 at all
// (it throws walking a hole that samples to no points -- a bug in three,
// not something to match), so misfilled below builds each outline's own
// holes afresh and only checks that the C++ port does not crash on those.
const FILLED_OUTLINES = [
  3016488441, 231360402, 1711235393, 4203512278, 1644111329, 3211217248,
  44299525, 1010904841, 1806037057, 2566291827, 3502492148, 2341502123,
  4203917422, 3390562746, 1732515767, 1316707184, 455611422, 3427340260,
  2533956966, 1385949140, 1912686485, 889012344, 118181422, 2975698701,
  3819313963, 486782604, 3007384370, 143185459, 3662511325, 3273238749,
  1460453682, 3657323186, 2785026081, 4016093624, 1628922835, 2794449428,
  29676573, 3757773402, 1273978958, 1049802691, 2880432042, 1755595726,
  3902738468, 115281617, 4116222067, 3391766322, 51358504, 3076496311,
  2452264068, 231360402, 3337878516, 521284428, 3914657133, 68600801,
  793832345, 3613094019, 2004657072, 260095290, 2512395350, 2710153440,
  3642215445, 3157048113, 1142658837, 231360402, 3472298618, 2123288460,
  1794663374, 2033842867, 3897161645, 231360402, 3651788949, 3153531686,
  2785552592, 2389731634, 1945587821, 510317686, 890722497, 231360402,
  3467362828, 3780011633, 3988465973, 2655768676, 1027687355, 2636335221,
  414212599, 2781860711, 2343648035, 330459018, 3419132218, 2935011224,
  1152222878, 1096504152, 2536431316, 2383353500, 722278232, 351554198,
  668129526, 3202793800, 1883650306, 3137136909, 131445371, 3894126944,
  4009961716, 2635003708, 1413110364, 1133178811, 214893828, 1820305815,
  231360402, 3019833923, 1039858726, 231360402, 231360402, 2237388264,
  478583326, 2754878905, 2884112300, 888730627, 3419889727, 3845473294,
  190327518, 2949081036, 2108715370, 1070686445, 2866797188, 1063859598,
  2342398346, 1540198904, 231360402, 2846853375, 1862099541, 4091668372,
  1062309459, 4228707235, 1177517568, 4110566520, 2920366979, 257646060,
  3404073071, 3928245098, 2137311197, 396070165, 231360402, 666166777,
  1906241360, 2756364791, 845095264, 648579695, 4094585052, 1510073947,
  1203390286, 1402432707, 992371318, 2218165483, 3499656250, 231360402,
  1183866700, 1933171318, 828154219, 1667942541, 4021440993, 1214887471,
  3687270785, 2152835316, 3476515533, 1736969443, 1516260997, 1724481530,
  878878732, 3063591531, 1664898890, 4264022674, 4156407588, 231360402,
  2296294334, 1138483160, 1103945450, 3430871669, 1116774077, 3926297819,
  4202578614, 231360402, 3735935160, 1292306953, 1289218056, 2350140467,
  466981385, 2959843830, 2090806660, 3258354669, 248138021, 2563558106,
  4145270188, 146050392, 1658601371, 2475504720, 1810718062, 1035307055,
  1817870190, 4029700127, 1695898259, 3595768034, 4255908178, 2807495647,
  231360402, 377969376, 3307140710, 3908627800, 2958228709, 3842826667,
  1776766309, 2782916292, 2708263356, 3671925138, 3777943030, 2618994021,
  1917795466, 3198742915, 3244993936, 231360402, 1527854953, 2576428885,
  3687270785, 910775756, 3735935160, 814030943, 281372165, 3914094487,
  884571230, 231360402, 2730084547, 2158457638, 4187628281, 4213391773,
  231360402, 2906488670, 266138955, 248138021, 25739231, 3709751615,
  1016614205, 266138224, 2736123911, 4222241322, 2961558239, 1747904690,
  3582171296, 1736969443, 4252581869, 137965281, 314162497, 1467275273,
  3143082667, 3880345121, 4268704551, 408914656, 3951925410, 1120923505,
  231360402, 109232593, 1820675260, 3824975806, 1485189090, 3140234302,
  2704644660, 1772817786, 2668419898, 364070880, 2246967873, 1827229997,
  3650844221, 3162510634, 3730068440, 2134822762, 1108988700, 231360402,
  982795859, 1548184294, 248138021, 3106390831, 2787021123, 982383910,
  1821102499, 2133991625, 4165903370, 4231022383, 2640744579, 3582227922,
  1769556373, 3771519191, 231360402, 4216483631, 419158446, 2862555963,
  3230440346, 557220925, 3201999816, 1219445872, 2977169594, 3256648070,
  4052095733, 402663142, 1415271626, 1938199230, 302176521, 1527468085,
  1222640720, 321409073, 231360402, 1809093924, 231360402, 3391872136,
  299497367, 1367724762, 2761673862, 3663151541, 2242128009, 496201444,
  742868687, 3528318365, 2031511407, 447418250, 1135080951, 2382999266,
  2232032552, 1962271374, 1049802691, 3566799004, 2429373451, 2596511811,
  3345384097, 2899518320, 1770111898, 2019979563, 248862961, 4250649372,
  1287356482, 4114709341, 4278420380, 3747367572, 3303477339, 4216318593,
  1860797806, 3179179159, 2554322827, 3544111610, 2457683283, 2107177476,
  3158844738, 2218426393, 260305104, 236751113, 1346040632, 921802395,
  231360402, 1052695775, 2651248895, 2701889943, 238206684, 3133314467,
  659370519, 4234255256, 2263331083, 1113420092, 1954350216, 3703815738,
  231360402, 2975056927, 231360402, 231360402, 3278467961, 1101177655,
  2905589493, 1992463334, 2360569669, 231360402, 3524614160, 3589800419,
  2324228223, 66888080, 3868590627, 689634802, 231360402, 2370281245,
  231360402, 809431259, 1786047504, 1579164672, 2497204191, 975981456,
  1520128798, 3175707795, 1057416116, 1274315664, 451120322, 3465279256,
  850814177, 1724765528, 2981545841, 3735935160
];
// Real three's own ShapeUtils.triangulateShape (never reversing, unlike
// ShapeGeometry's addShape) run on the same points, a checksum of its flat
// triangle-index array. Null where that call itself throws -- the same
// pre-existing eliminateHoles/linkedList bug noted above, walking a hole
// that samples to too few points; our own port tolerates those (see
// earcut.hpp's eliminateHoles guard), so misfilled only checks it doesn't
// crash on those cases, not that it has the same result as a function that
// never produced one.
const TRIANGULATE_OUTLINES = [
  null, null, 3926920432, null, null, 2457078402, null, 1609530167, null,
  null, 3240886156, null, null, 155340159, 2602330560, 2626994338,
  3174373786, 893759287, 2731422036, null, null, 1670322047, null,
  4274067279, 1692793203, 3167204729, null, 2492477575, 3662511325,
  2474722617, null, null, null, 1789773570, null, 1757740642, null, null,
  3691672173, 1049802691, null, 2091238056, 2446297194, 1910171783, null,
  446810096, 2306565948, 3076496311, null, 231360402, 3606965119, null, null,
  null, null, 3613094019, 4212405422, null, 485640334, null, 2869433442,
  null, 933318316, 231360402, 4013060076, 1350341400, 353046000, 1379283886,
  null, 231360402, 3853805709, 793836710, 3243259310, 258993654, 3859927587,
  4219748056, null, 1473198398, 1437381338, 1590903688, null, null,
  629671938, 453846688, null, null, 3200321, 4274678484, 2391323553, null,
  null, null, 2536431316, null, 705628857, 1832620908, 3034465725, null,
  899683394, 802553465, 391659691, 2636136840, null, 3588273406, 3189932614,
  3554875685, 950895212, 3823865215, null, 2598951372, null, 1473198398,
  null, 1749943134, 1722745772, null, null, 888730627, 2988555547, null,
  null, 3764954800, 1832429230, null, 1109076826, null, 3974804395, null,
  1473198398, null, 632598707, null, 807515107, null, 2225316358, null, null,
  2606490308, 3001583092, null, 3378451781, 1359157077, 1473198398,
  3401085709, null, 2295028360, 1272853913, null, 104427786, 1510073947,
  1253016938, 1376273201, 992371318, null, null, 231360402, 1183866700, null,
  null, 2371853628, null, 2079488319, 3994778975, null, null, 3872210145,
  1516260997, null, null, null, null, 3646847273, null, 1473198398,
  1847719407, 2360673420, 1075717777, null, 2832625017, null, 852785488,
  1473198398, 254868264, null, 3894995500, null, 3645156267, 1237747692,
  1968672758, null, 4001421494, 2563558106, null, 1507803031, 4086983073,
  2498676788, 562913834, 3570307519, null, null, 3244584334, 2710731164,
  3346947258, 2410195243, 1473198398, 4109830417, null, null, 47393293, null,
  null, 1055514228, null, 3671925138, null, 3265429041, null, null,
  1217634846, 231360402, null, 947159119, 3994778975, 3151771544, 254868264,
  814030943, 2299787305, 531450121, 3022478788, 1473198398, 968012484, null,
  2976397845, 3322914514, null, 2343395756, 1295581819, 248138021,
  2473149739, null, 1016614205, null, 3545875307, 800477372, 3353672015,
  null, 1804761938, null, 2461424605, null, null, null, 1072875405,
  2698284289, 4268704551, null, 3079656826, 2192352554, 1473198398, null,
  2962306840, null, 3819395816, null, 3481299182, 2711346683, 1979168362,
  3986734248, 1118292957, 6291402, 2479709765, 2941671142, 112710409, null,
  1668262704, 1473198398, null, 1548184294, null, 2867292182, null, null,
  null, 361823213, 1948582796, 556799177, null, 2192389232, 2955222352,
  1825553878, 1473198398, 4216483631, 3577490751, null, 4000653968,
  2848771266, 770533590, null, 528083366, 2180426592, 1424906159, 752379244,
  3669062360, 678576799, 159057519, 3656105461, 1100355508, null, null, null,
  1473198398, 3853669410, 781540169, 4117850173, null, 1192934613, null,
  2225430512, 2214181917, 3528318365, 728638811, 1050286189, 88890832,
  945199444, 575545192, null, null, null, null, 2279504735, 775944037,
  2899626616, 2113482411, 1255620563, 3718591476, null, 1729396669, null,
  3423966344, 614581846, null, 473083809, 1860797806, 3884804869, 2554322827,
  192283854, null, 2951993538, null, 3439446971, 1214426984, 492757183,
  2216598876, null, null, null, null, null, 822658804, null, 1222142971,
  1751555434, null, null, 2461278328, 3495216504, 1473198398, 2975056927,
  1473198398, 1473198398, 3552911031, 2699323405, 2301223839, 1992463334,
  null, null, null, 976263683, 2324228223, null, 2656094681, 689634802,
  231360402, 1428605821, null, 264639583, null, 2168909858, null, null,
  3817830292, 1029151789, null, 1274315664, 972124544, 3044828392,
  2354642173, 544802875, 2151869897, 254868264
];
// How many of the above outlines C++ fills with a different triangulation
// than three itself does (or, for the few three cannot triangulate at all,
// how many crash rather than producing some triangulation); plus, for every
// outline, whether ShapeUtils.triangulateShape (never reversing, unlike
// ShapeGeometry's own addShape) still matches TRIANGULATE_OUTLINES above, or
// at least does not crash where three itself cannot build one.
export function misfilled(T, count, seed) {
  let wrong = 0;
  const path = (Kind, ring) =>
    new Kind(ring.map(([x, y]) => new T.Vector2(x, y)));
  let i = -1;
  for (const rings of outlines(count, seed)) {
    i++;
    const [outline, ...holes] = rings;
    const shape = path(T.Shape, outline);
    shape.holes = holes.map((ring) => path(T.Path, ring));
    // ShapeGeometry below samples at its own default of 12 segments per
    // curve; match that exactly, or a difference here would only be a
    // difference in sampling, not in triangulation.
    try {
      const given = T.ShapeUtils.triangulateShape(
        shape.getPoints(12),
        shape.holes.map((h) => h.getPoints(12)),
      ).flat();
      // Null means three itself could not build this one; succeeding where
      // three crashes is the port doing more than three can, not a wrong
      // answer, so only compare when three actually produced one.
      if (TRIANGULATE_OUTLINES[i] !== null)
        wrong += hash(given) !== TRIANGULATE_OUTLINES[i];
    } catch (e) {
      wrong += TRIANGULATE_OUTLINES[i] !== null;
    }
    let index;
    try {
      index = new T.ShapeGeometry(shape).index;
    } catch (e) {
      wrong += FILLED_OUTLINES[i] !== null;
      continue;
    }
    wrong += hash(index.array) !== FILLED_OUTLINES[i];
  }
  return wrong;
}
// Results the C++ maths must give on every backend: each case's name, what it
// got and what is right.
export function cases(T) {
  const out = {};
  const is = (name, got, want) => (out[name] = { got: got.map(Number), want });

  // fromEquirectangular's unblurred top level needs no trigonometry: at
  // 256x128 the output is exactly half the source in each direction, so
  // output pixel (i, j) must read source texel (2i+1, 2j+1) exactly - the
  // old atan2/asin path put every sample exactly on that boundary, and
  // depending on the platform could floor to 2i or 2i+1 instead.
  {
    const w = 256,
      h = 128,
      data = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        data.set([x & 255, 0, y & 255, 255], 4 * (y * w + x));
    const level0 = new T.PMREMGenerator(null).fromEquirectangular({
      image: { data, width: w, height: h },
      colorSpace: "",
    }).texture.mipmaps[0].data;
    let wrong = 0;
    for (let j = 0; j < h / 2; j++)
      for (let i = 0; i < w / 2; i++) {
        const at = 4 * (j * (w / 2) + i);
        if (level0[at] !== 2 * i + 1 || level0[at + 2] !== 2 * j + 1) wrong++;
      }
    is("prefilter top level exact texel", [wrong], [0]);
  }
  const v = (...args) => new T.Vector3(...args);
  // Shapes make one as they are built, which has to work without a browser.
  const id = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;
  is("ids", [id.test(new T.Shape().uuid)], [1]);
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
  // Checked against real three 0.188's own examples/jsm RoundedBoxGeometry.
  rounded: [
    900, 0, 6, 750, 150, 5, 0.00790430908953702, 0.005077101468579068,
    2.996630349278243,
  ],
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
    80, 378, 0, 235.9973544973545, -0.09087472856044769, -0.1234161247809728,
    2.996723980247043,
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
    7, 15, 0, 13.6, 1.6466120268617357, 1.9047619047619047, 2.938258718898786,
  ],
  ring: [28, 108, 0, 81.22222222, 3.4500319, 1.92857143, 3.7433187],
  // The four PolyhedronGeometry types are now three's own vertex/index
  // tables and subdivision/UV algorithm (cpp/shapes.hpp `solid`), not a
  // from-scratch convex-hull construction; checked against real three r185
  // directly, not regenerated blind.
  tetrahedron: [
    48, 0, 0, -0.004718696077664693, -0.004718696077664693, 2.731485704968994,
  ],
  octahedron: [
    216, 0, 0, -0.02018090236334153, -0.02018090236334153, 2.987861937170641,
  ],
  dodecahedron: [
    108, 0, 0, -0.07605125782666383, -0.018231944404210186, 3.170884325289754,
  ],
  icosahedron: [
    240, 0, 0, 0.0019419206513298882, 0.0019419206513298882, 3.037117245948563,
  ],
  // Checked against real three 0.188 directly (its own ExtrudeGeometry,
  // defaults: bevelEnabled true, bevelThickness 0.2, bevelSize
  // bevelThickness-0.1, bevelOffset 0, bevelSegments 3, steps 1).
  extrude: [228, 0, 2, 18, 210, 1, 5.38914347213437, 0.2574231576239854, 2.5840902243936923],
  bevel: [228, 0, 2, 18, 210, 1, 4.387681512761186, 0.25742325099588137, 3.965669212266476],
  // Checked against real three r185 directly before writing these; tube()
  // now takes the Frenet frame (normal/binormal) computeFrenetFrames
  // already gives JS, instead of deriving its own frame.
  tube: [
    70, 324, 0, 205.87654320987653, 6.44250103653595, -0.2640348581077498,
    2.9384920957365206,
  ],
  loop: [
    54, 240, 0, 159.20416666666668, 4.0965251031354715, 0.3553181801556845,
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
    path = (closed, ...points) =>
      new T.CatmullRomCurve3(
        points.map((p) => new T.Vector3(...p)),
        closed,
      );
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
