// Draws the same small scenes on WebGL 2 and WebGPU. Expected pixels are
// worked out by hand, so the backends cannot agree on a shared mistake.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { once } from "node:events";
import { serve } from "../tools/serve.mjs";

const SIZE = 128;
const srgb = (v) =>
  Math.round(
    255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055),
  );
const grey = (v) => [srgb(v), srgb(v), srgb(v)];
const black = [0, 0, 0],
  white = [255, 255, 255],
  red = [255, 0, 0],
  green = [0, 255, 0],
  blue = [0, 0, 255];

// Runs in the page. Each scene returns the frames to draw in order.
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
        const gl = r.getContext?.();
        if (!gl?.useProgram) return;
        const other = new T.Scene(),
          target = new T.WebGLRenderTarget(4, 4);
        other.add(plane(2, 2, basic(0x00ff00)));
        r.setRenderTarget(target);
        r.render(other, new T.OrthographicCamera(-1, 1, 1, -1, -1, 1));
        r.setRenderTarget(null);
        target.dispose();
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
const expected = {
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
  blend: {
    only: [
      [0, 0, [128, 0, 128]],
      [0.8, 0.8, black],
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

const server = serve();
await once(server, "listening");
let browser;
const failures = [];
try {
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
  });
  async function draw(backend) {
    const page = await browser.newPage();
    const errors = new Set();
    page.on("pageerror", (e) => errors.add(e.message));
    page.on("console", (m) => m.type() === "error" && errors.add(m.text()));
    await page.goto(
      "http://127.0.0.1:" + server.address().port + "/gl-matrix.LICENSE",
    );
    const frames = await page.evaluate(
      async ({ backend, source, size }) => {
        const T = await import("/3cpp.js");
        const out = {};
        const all = (0, eval)("(" + source + ")")(T);
        for (const [name, make] of Object.entries(all)) {
          out[name] = {};
          // A renderer each, so one failing scene cannot spoil the next.
          const r = new T[backend]({ antialias: false });
          try {
            await r.init?.();
            r.setSize(size, size);
            r.setClearColor(0, 1);
            r.shadowMap.enabled = true;
            const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
            camera.position.z = 5;
            const { scene, frames } = make();
            for (const [frame, change] of Object.entries(frames)) {
              change();
              r.render(scene, camera);
              const copy = document.createElement("canvas");
              copy.width = copy.height = size;
              const context = copy.getContext("2d");
              context.drawImage(r.domElement, 0, 0);
              out[name][frame] = Array.from(
                context.getImageData(0, 0, size, size).data,
              );
            }
          } catch (e) {
            out[name].error = String(e.message ?? e).slice(0, 300);
          }
          r.dispose();
        }
        return out;
      },
      { backend, source: scenes.toString(), size: SIZE },
    );
    await page.close();
    for (const error of errors)
      failures.push(backend + " console: " + error.slice(0, 400));
    return frames;
  }
  // Half-bright red fills the top left quarter, half of it behind clear glass.
  // An output target holds display-encoded bytes; any other holds linear ones.
  async function readback() {
    const page = await browser.newPage();
    await page.goto(
      "http://127.0.0.1:" + server.address().port + "/gl-matrix.LICENSE",
    );
    const got = await page.evaluate(async () => {
      const T = await import("/3cpp.js");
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
        const at = (x, y) =>
          all.slice(4 * (100 * y + x), 4 * (100 * y + x) + 3);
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
    });
    await page.close();
    for (const [kind, level] of [
      ["output", srgb(0.5)],
      ["linear", 128],
    ]) {
      const lit = [level, 0, 0];
      for (const [spot, want] of Object.entries({
        bytes: [40000],
        plain: lit,
        glass: lit,
        above: lit,
        right: black,
        below: black,
        under: black,
      })) {
        const have = [got[kind][spot]].flat();
        if (want.some((v, i) => Math.abs(have[i] - v) > 2))
          failures.push(
            `WebGPU ${kind} target ${spot}: got ${have}, expected ${want}`,
          );
      }
    }
  }
  // Post-processing renders into linear targets and encodes once at the end, so
  // a cleared pixel must come out the colour it was given, as a mesh does.
  async function composed(backend) {
    const page = await browser.newPage();
    await page.goto(
      "http://127.0.0.1:" + server.address().port + "/gl-matrix.LICENSE",
    );
    const got = await page.evaluate(async (backend) => {
      const T = await import("/3cpp.js");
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
        const copy = document.createElement("canvas");
        copy.width = copy.height = 16;
        const context = copy.getContext("2d");
        context.drawImage(r.domElement, 0, 0);
        out[source] = Array.from(context.getImageData(8, 8, 1, 1).data);
        r.dispose();
      }
      return out;
    }, backend);
    await page.close();
    for (const [source, have] of Object.entries(got))
      if ([128, 64, 32].some((v, i) => Math.abs(have[i] - v) > 2))
        failures.push(
          `${backend} composed ${source}: got ${have}, expected 128,64,32`,
        );
  }
  const [gl, gpu] = await Promise.all([
    draw("WebGLRenderer"),
    draw("WebGPURenderer"),
    readback(),
    composed("WebGLRenderer"),
    composed("WebGPURenderer"),
  ]);
  for (const [name, frames] of Object.entries(expected)) {
    for (const [label, got] of [
      ["WebGL", gl[name]],
      ["WebGPU", gpu[name]],
    ]) {
      if (got.error) failures.push(`${label} ${name}: ${got.error}`);
      for (const [frame, samples] of Object.entries(frames))
        for (const [x, y, want, slack = 2] of samples) {
          if (!got[frame]) continue;
          const px = Math.floor(((x + 1) / 2) * SIZE),
            py = Math.floor(((1 - y) / 2) * SIZE),
            at = 4 * (py * SIZE + px),
            have = got[frame].slice(at, at + 3);
          if (have.some((v, i) => Math.abs(v - want[i]) > slack))
            failures.push(
              `${label} ${name}/${frame} at (${x}, ${y}): got ${have}, expected ${want}`,
            );
        }
    }
    for (const frame of Object.keys(frames)) {
      const a = gl[name][frame],
        b = gpu[name][frame];
      if (!a || !b) continue;
      const mean = a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / a.length;
      console.log(
        `${name}/${frame} WebGL vs WebGPU mean error ${mean.toFixed(3)}`,
      );
      if (mean > 1)
        failures.push(
          `${name}/${frame}: backends differ by ${mean.toFixed(2)} of 255`,
        );
    }
  }
} finally {
  await browser?.close();
  server.close();
}
assert.deepEqual(failures, []);
