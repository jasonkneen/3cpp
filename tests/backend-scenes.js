// Small scenes that every backend draws, with their pixels worked out by hand,
// so the backends cannot agree on a shared mistake. `T` is the 3cpp to test, and
// `grab` returns a renderer's canvas as bytes, top row first.
export const SIZE = 128;
export const srgb = (v) =>
  Math.round(
    255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055),
  );
const grey = (v) => [srgb(v), srgb(v), srgb(v)];
const black = [0, 0, 0],
  white = [255, 255, 255],
  red = [255, 0, 0],
  green = [0, 255, 0],
  blue = [0, 0, 255];

// Each scene returns the frames to draw in order.
function scenes(T) {
  const plane = (w, h, material) =>
    new T.Mesh(new T.PlaneGeometry(w, h), material);
  const basic = (color, more) => new T.MeshBasicMaterial({ color, ...more });
  const single = (scene) => ({ scene, frames: { only: () => {} } });
  // White paper at z = 0 with a box floating at (0.5, 0, 1), lit from +x +z.
  function shadow(light) {
    const scene = new T.Scene();
    const paper = plane(2, 2, new T.MeshLambertMaterial({ color: 0xffffff }));
    paper.receiveShadow = true;
    const box = new T.Mesh(
      new T.BoxGeometry(0.4, 0.4, 0.4),
      new T.MeshLambertMaterial({ color: 0xffffff }),
    );
    box.position.set(0.5, 0, 1);
    box.castShadow = true;
    light.position.set(3, 0, 3);
    light.castShadow = true;
    scene.add(paper, box, light);
    if (light.target) scene.add(light.target);
    return {
      scene,
      frames: { cast: () => {}, open: () => (box.castShadow = false) },
    };
  }
  // A quad spanning y 0.4..0.8 that hinges on a joint at y = 0.4.
  function skinned(weights) {
    const g = new T.PlaneGeometry(0.2, 0.4).translate(0, 0.6, 0);
    const fill = (v) =>
      Array.from({ length: g.attributes.position.count }, () => v).flat();
    g.setAttribute(
      "skinIndex",
      new T.BufferAttribute(new Uint16Array(fill([0, 1, 0, 0])), 4),
    );
    g.setAttribute(
      "skinWeight",
      new T.BufferAttribute(new Float32Array(fill([...weights, 0, 0])), 4),
    );
    const root = new T.Bone(),
      joint = new T.Bone();
    joint.position.y = 0.4;
    root.add(joint);
    const mesh = new T.SkinnedMesh(g, basic(0xffffff));
    mesh.add(root);
    const group = new T.Group();
    group.position.set(0.2, -0.3, 0);
    group.add(mesh);
    group.updateMatrixWorld(true);
    mesh.bind(new T.Skeleton([root, joint]));
    const scene = new T.Scene();
    scene.add(group);
    return {
      scene,
      frames: { rest: () => {}, bent: () => (joint.rotation.z = Math.PI / 2) },
    };
  }
  function furnace(material) {
    const scene = new T.Scene();
    const texture = new T.DataTexture(
      new Uint8Array(256 * 128 * 4).fill(128),
      256,
      128,
    );
    texture.mapping = T.EquirectangularReflectionMapping;
    texture.needsUpdate = true;
    scene.environment = texture;
    scene.add(new T.Mesh(new T.SphereGeometry(0.8, 48, 32), material));
    return single(scene);
  }
  // Lit from in front of the camera or from behind the surface, never both, so
  // a reflection looked up in the wrong place shows.
  function halfLit(material) {
    const scene = new T.Scene();
    scene.add(plane(2, 2, material));
    const lit = (front) => () => {
      const data = new Uint8Array(256 * 128 * 4);
      for (let i = 0; i < data.length; i += 4) {
        const ahead = (i / 4) % 256 >= 128;
        data.fill(ahead === front ? 128 : 0, i, i + 3);
        data[i + 3] = 255;
      }
      const texture = new T.DataTexture(data, 256, 128);
      texture.mapping = T.EquirectangularReflectionMapping;
      texture.needsUpdate = true;
      scene.environment = texture;
    };
    return { scene, frames: { front: lit(true), behind: lit(false) } };
  }
  return {
    roughReflection: () =>
      halfLit(new T.MeshStandardMaterial({ roughness: 0.4, metalness: 1 })),
    diffuseReflection: () =>
      halfLit(new T.MeshStandardMaterial({ roughness: 1, metalness: 0 })),
    sun: () => shadow(new T.DirectionalLight(0xffffff, Math.PI)),
    spot: () => shadow(new T.SpotLight(0xffffff, Math.PI, 0, 0.5, 0, 0)),
    point: () => shadow(new T.PointLight(0xffffff, Math.PI, 0, 0)),
    skinRigid: () => skinned([0, 1]),
    skinBlend: () => skinned([0.5, 0.5]),
    instances() {
      const mesh = new T.InstancedMesh(
        new T.PlaneGeometry(0.4, 0.4),
        basic(0xffffff),
        3,
      );
      const m = new T.Matrix4();
      [0xff0000, 0x00ff00, 0x0000ff].forEach((hex, i) => {
        mesh.setMatrixAt(i, m.makeTranslation(0.6 * (i - 1), 0, 0));
        mesh.setColorAt(i, new T.Color(hex));
      });
      mesh.position.y = 0.5;
      const scene = new T.Scene();
      scene.add(mesh);
      return {
        scene,
        frames: {
          row: () => {},
          moved() {
            mesh.setMatrixAt(1, m.makeTranslation(0, -1, 0));
            mesh.instanceMatrix.needsUpdate = true;
          },
          fewer: () => (mesh.count = 2),
        },
      };
    },
    // Hung by one end, turned a quarter and inside a turned group, a sprite
    // still faces the camera at its full size.
    sprite() {
      const sprite = new T.Sprite(
        new T.SpriteMaterial({ color: 0xffffff, rotation: Math.PI / 2 }),
      );
      sprite.scale.set(0.8, 0.4, 1);
      sprite.center.set(0, 0.5);
      const group = new T.Group();
      group.rotation.y = 1;
      group.add(sprite);
      const scene = new T.Scene();
      scene.add(group);
      return single(scene);
    },
    // A hook may move its object, draw another scene or use the context itself.
    hooks() {
      const quads = [-0.6, 0, 0.6].map((x) => {
        const mesh = plane(0.4, 0.4, basic(0xffffff));
        mesh.position.set(x, 0.5, 0);
        return mesh;
      });
      const meddle = (r) => {
        const other = new T.Scene(),
          target = new T.WebGLRenderTarget(4, 4);
        other.add(plane(2, 2, basic(0x00ff00)));
        r.setRenderTarget(target);
        r.render(other, new T.OrthographicCamera(-1, 1, 1, -1, -1, 1));
        r.setRenderTarget(null);
        target.dispose();
        const gl = r.getContext?.();
        if (!gl?.useProgram) return;
        gl.useProgram(null);
        gl.bindVertexArray(null);
        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.FRONT_AND_BACK);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindBuffer(gl.UNIFORM_BUFFER, null);
      };
      quads[0].onBeforeRender = function () {
        this.position.y = -0.5;
        this.updateMatrixWorld();
      };
      const scene = new T.Scene();
      scene.add(...quads);
      const both = (before, after) => () => {
        quads[1].onBeforeRender = before;
        quads[1].onAfterRender = after;
      };
      return {
        scene,
        frames: {
          before: both(meddle, () => {}),
          after: both(() => {}, meddle),
        },
      };
    },
    // Points a quarter of the canvas wide. The second shows where in the point
    // each pixel is, from its top left corner.
    points() {
      const at = (x, material) => {
        const g = new T.BufferGeometry();
        g.setAttribute(
          "position",
          new T.BufferAttribute(new Float32Array([x, 0.5, 0]), 3),
        );
        return new T.Points(g, material);
      };
      const scene = new T.Scene();
      scene.add(
        at(
          0.5,
          new T.PointsMaterial({
            color: 0xffffff,
            size: SIZE / 4,
            sizeAttenuation: false,
          }),
        ),
        at(
          -0.5,
          new T.ShaderMaterial({
            vertexShader: `void main(){gl_PointSize=${SIZE / 4}.;
gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
            fragmentShader:
              "void main(){gl_FragColor=vec4(gl_PointCoord,0.,1.);}",
          }),
        ),
      );
      return single(scene);
    },
    // Declarations and calls that need rewriting for some backends.
    shader() {
      const map = new T.DataTexture(new Uint8Array(4).fill(255), 1, 1);
      map.needsUpdate = true;
      const scene = new T.Scene();
      scene.add(
        plane(
          1,
          1,
          new T.ShaderMaterial({
            uniforms: {
              level: { value: 2.5 },
              hue: { value: new T.Vector3(1, 0.5, 0.25) },
              map: { value: map },
            },
            vertexShader: `uniform float level;uniform vec3 hue;varying highp vec2 at[2];varying mat3 turn;varying mediump vec3 paint;
void main(){at[0]=uv;at[1]=uv.yx;turn=mat3(1.);paint=hue*level;
gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
            fragmentShader: `uniform float level;uniform sampler2D map;varying highp vec2 at[2];varying mat3 turn;varying mediump vec3 paint;
vec3 look(const in sampler2D from,const in vec2 where){return texture2D(from,where).rgb;}
void main(){float whole;float part=modf(level,whole);
gl_FragColor=vec4(turn*look(map,at[1])*paint/level*part,1.);}`,
          }),
        ),
      );
      return single(scene);
    },
    blend() {
      const scene = new T.Scene();
      const front = plane(
        1,
        1,
        basic(0xff0000, { transparent: true, opacity: 0.5 }),
      );
      front.position.z = 1;
      // Added first: transparency must still draw after the opaque quad.
      scene.add(front, plane(1, 1, basic(0x0000ff)));
      return single(scene);
    },
    // Two by two texels over uv 0..2, so each axis reads forwards then back.
    // Repeating instead would swap the last two columns and rows.
    mirror() {
      const map = new T.DataTexture(
        new Uint8Array(
          [red, blue, green, white].flatMap((color) => [...color, 255]),
        ),
        2,
        2,
        T.RGBAFormat,
        T.UnsignedByteType,
        T.UVMapping,
        T.MirroredRepeatWrapping,
        T.MirroredRepeatWrapping,
      );
      map.needsUpdate = true;
      const quad = plane(1.6, 1.6, new T.MeshBasicMaterial({ map }));
      const { uv } = quad.geometry.attributes;
      for (let i = 0; i < uv.count; i++)
        uv.setXY(i, 2 * uv.getX(i), 2 * uv.getY(i));
      const scene = new T.Scene();
      scene.add(quad);
      return single(scene);
    },
    dielectric: () =>
      furnace(new T.MeshStandardMaterial({ roughness: 0.6, metalness: 0 })),
    metal: () =>
      furnace(new T.MeshStandardMaterial({ roughness: 0.4, metalness: 1 })),
    glass() {
      const scene = new T.Scene();
      const pane = plane(
        1,
        1,
        new T.MeshPhysicalMaterial({
          transmission: 1,
          roughness: 0,
          metalness: 0,
          ior: 1,
        }),
      );
      pane.position.z = 1;
      scene.add(plane(2, 2, basic(0xff0000)), pane);
      return single(scene);
    },
  };
}

// The sun's cosine at the paper is cos 45. The lamps sit at (3, 0, 3), so at
// (-0.5, 0.6, 0) theirs is 3 / |(3.5, -0.6, 3)|. Neither lamp decays.
const lamp = grey(3 / Math.hypot(3.5, 0.6, 3));
const shade = (at, lit, cleared) => ({
  cast: [
    [at, 0, black],
    [-0.5, 0.6, lit],
  ],
  open: [
    [at, 0, cleared],
    [-0.5, 0.6, lit],
  ],
});
const sun = grey(Math.SQRT1_2),
  under = grey(3 / Math.hypot(3.75, 3));
// Samples are x, y, colour and an optional tolerance out of 255.
export const expected = {
  sun: shade(-0.5, sun, sun),
  // The box centre projects from the lamp to x = 3 - 2.5 * 1.5.
  spot: shade(-0.75, lamp, under),
  point: shade(-0.75, lamp, under),
  skinRigid: {
    rest: [
      [0.2, 0.3, white],
      [0, 0.1, black],
    ],
    bent: [
      [0.2, 0.3, black],
      [0, 0.1, white],
    ],
  },
  // Half of each pose puts the quad's centre midway between the two.
  skinBlend: {
    rest: [[0.2, 0.3, white]],
    bent: [
      [0.1, 0.2, white],
      [0.2, 0.42, black],
      [-0.1, 0.1, black],
    ],
  },
  instances: {
    row: [
      [-0.6, 0.5, red],
      [0, 0.5, green],
      [0.6, 0.5, blue],
      [0, -0.5, black],
    ],
    moved: [
      [0, 0.5, black],
      [0, -0.5, green],
    ],
    fewer: [
      [-0.6, 0.5, red],
      [0.6, 0.5, black],
    ],
  },
  sprite: {
    only: [
      [0, 0.1, white],
      [0, 0.7, white],
      [0.15, 0.4, white],
      [0, -0.1, black],
      [0, 0.9, black],
      [0.3, 0.1, black],
    ],
  },
  hooks: Object.fromEntries(
    ["before", "after"].map((name) => [
      name,
      [
        [-0.6, 0.5, black],
        [-0.6, -0.5, white],
        [0, 0.5, white],
        [0.6, 0.5, white],
      ],
    ]),
  ),
  points: {
    only: [
      [0.7, 0.7, white],
      [0.3, 0.3, white],
      [0.8, 0.5, black],
      [0.5, 0.2, black],
      [-0.375, 0.625, [191, 64, 0], 6],
      [-0.625, 0.375, [64, 191, 0], 6],
      [-0.2, 0.5, black],
    ],
  },
  shader: {
    only: [
      [0, 0, [128, 64, 32]],
      [0.8, 0, black],
    ],
  },
  blend: {
    only: [
      [0, 0, [128, 0, 128]],
      [0.8, 0.8, black],
    ],
  },
  mirror: {
    only: [
      [-0.6, -0.6, red],
      [-0.2, -0.6, blue],
      [0.2, -0.6, blue],
      [0.6, -0.6, red],
      [-0.6, -0.2, green],
      [0.2, 0.2, white],
      [0.6, 0.2, green],
      [0.2, 0.6, blue],
      [0.6, 0.6, red],
    ],
  },
  // A white surface inside a uniform environment is as bright as it.
  dielectric: { only: [[0, 0, grey(128 / 255), 6]] },
  metal: { only: [[0, 0, grey(128 / 255), 6]] },
  roughReflection: {
    front: [[0, 0, grey(128 / 255), 8]],
    behind: [[0, 0, black, 8]],
  },
  diffuseReflection: {
    front: [[0, 0, grey(128 / 255), 24]],
    behind: [[0, 0, black, 60]],
  },
  // Nothing reflects or bends at an index of one.
  glass: { only: [[0, 0, red, 4]] },
};

export async function draw(T, backend, grab) {
  const out = {};
  for (const [name, make] of Object.entries(scenes(T))) {
    out[name] = {};
    // A renderer each, so one failing scene cannot spoil the next.
    const r = new T[backend]({ antialias: false });
    try {
      await r.init?.();
      r.setSize(SIZE, SIZE);
      r.setClearColor(0, 1);
      r.shadowMap.enabled = true;
      const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
      camera.position.z = 5;
      const { scene, frames } = make();
      for (const [frame, change] of Object.entries(frames)) {
        change();
        r.render(scene, camera);
        out[name][frame] = grab(r, SIZE);
      }
    } catch (e) {
      out[name].error = String(e.message ?? e).slice(0, 300);
    }
    // Browsers keep only sixteen contexts and wait for a collection to free one.
    r.forceContextLoss?.();
    r.dispose();
  }
  return out;
}

// Half-bright red fills the top left quarter, half of it behind clear glass.
// An output target holds display-encoded bytes; any other holds linear ones.
export async function readback(T) {
  const r = await new T.WebGPURenderer({ antialias: false }).init();
  r.setSize(100, 100);
  r.setClearColor(0, 1);
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.position.z = 5;
  const quad = (w, x, z, material) => {
    const mesh = new T.Mesh(new T.PlaneGeometry(w, 1), material);
    mesh.position.set(x, 0.5, z);
    return mesh;
  };
  const color = new T.Color();
  color.r = 0.5;
  color.g = color.b = 0;
  const scene = new T.Scene();
  scene.add(
    quad(1, -0.5, 0, new T.MeshBasicMaterial({ color })),
    quad(
      0.5,
      -0.25,
      1,
      new T.MeshPhysicalMaterial({ transmission: 1, roughness: 0, ior: 1 }),
    ),
  );
  const out = {};
  for (const output of [true, false]) {
    const target = new T.WebGLRenderTarget(100, 100);
    r.setOutputRenderTarget(output ? target : null);
    r.setRenderTarget(target);
    r.render(scene, camera);
    const read = async (...area) =>
      Array.from(await r.readRenderTargetPixelsAsync(target, ...area));
    const all = await read(0, 0, 100, 100);
    const at = (x, y) => all.slice(4 * (100 * y + x), 4 * (100 * y + x) + 3);
    out[output ? "output" : "linear"] = {
      bytes: all.length,
      plain: at(12, 25),
      glass: at(37, 25),
      right: at(75, 25),
      below: at(12, 75),
      // A one-pixel region either side of the quad's lower edge.
      above: (await read(12, 48, 1, 1)).slice(0, 3),
      under: (await read(12, 51, 1, 1)).slice(0, 3),
    };
    target.dispose();
  }
  r.dispose();
  return out;
}
export const wantedReadback = (kind) => {
  const lit = [kind === "output" ? srgb(0.5) : 128, 0, 0];
  return {
    bytes: [40000],
    plain: lit,
    glass: lit,
    above: lit,
    right: black,
    below: black,
    under: black,
  };
};
// Post-processing renders into linear targets and encodes once at the end, so
// a cleared pixel must come out the colour it was given, as a mesh does.
export async function composed(T, backend, grab) {
  const out = {};
  for (const source of ["mesh", "background", "clear colour"]) {
    const r = new T[backend]({ antialias: false });
    await r.init?.();
    r.setSize(16, 16);
    r.setClearColor(source === "clear colour" ? 0x804020 : 0, 1);
    const scene = new T.Scene(),
      camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 5;
    if (source === "background") scene.background = new T.Color(0x804020);
    if (source === "mesh")
      scene.add(
        new T.Mesh(
          new T.PlaneGeometry(2, 2),
          new T.MeshBasicMaterial({ color: 0x804020 }),
        ),
      );
    const composer = new T.EffectComposer(r);
    composer.addPass(new T.RenderPass(scene, camera));
    composer.addPass(new T.OutputPass());
    composer.render(0);
    const at = 4 * (16 * 8 + 8);
    out[source] = grab(r, 16).slice(at, at + 4);
    r.dispose();
  }
  return out;
}
