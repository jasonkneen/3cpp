import { build } from "./independent.mjs";
import { resolve } from "node:path";
import { mkdirSync, copyFileSync, existsSync, readFileSync } from "node:fs";

// Sky Reach is loaded by a script element, outside the Space module graph.
// Resolve the exact vendor chunk's public aliases without evaluating it.
const sky = resolve("../space/public/sky-reach/_app");
const aliases = {
  V: "Vector3",
  C: "Color",
  D: "DataUtils",
  a: "DataTexture",
  R: "RGBAFormat",
  H: "HalfFloatType",
  L: "LinearFilter",
  b: "ClampToEdgeWrapping",
  c: "Data3DTexture",
  d: "RGFormat",
  U: "UnsignedByteType",
  e: "RepeatWrapping",
  M: "Matrix3",
  f: "Vector4",
  S: "ShaderMaterial",
  A: "AlwaysDepth",
  F: "FullScreenQuad",
  G: "Group",
  g: "Mesh",
  h: "SphereGeometry",
  i: "DoubleSide",
  j: "RingGeometry",
  k: "SRGBColorSpace",
  l: "AdditiveBlending",
  P: "Points",
  B: "BufferGeometry",
  m: "BufferAttribute",
  n: "Sphere",
  T: "TextureLoader",
  E: "EquirectangularReflectionMapping",
  o: "Scene",
  p: "HemisphereLight",
  q: "BackSide",
  r: "BoxGeometry",
  W: "WebGLCubeRenderTarget",
  s: "CubeCamera",
  t: "PMREMGenerator",
  u: "FXAAShader",
  v: "UniformsUtils",
  w: "Matrix4",
  x: "Vector2",
  y: "WebGLRenderer",
  N: "NoToneMapping",
  z: "PCFShadowMap",
  I: "PerspectiveCamera",
  J: "DirectionalLight",
  K: "WebGLRenderTarget",
  O: "DepthTexture",
  Q: "FloatType",
  X: "UnrealBloomPass",
  Y: "MathUtils",
  Z: "GLTFLoader",
  _: "DRACOLoader",
  $: "Box3",
  a0: "ImageLoader",
  a1: "MeshStandardMaterial",
  a2: "Texture",
  a3: "LinearMipmapLinearFilter",
  a4: "Quaternion",
  a5: "InstancedMesh",
  a6: "DynamicDrawUsage",
  a7: "Frustum",
  a8: "FrontSide",
  a9: "MeshBasicMaterial",
  aa: "SpriteMaterial",
  ab: "Sprite",
  ac: "LineBasicMaterial",
  ad: "LineSegments",
  ae: "ConeGeometry",
  af: "PlaneGeometry",
  ag: "CapsuleGeometry",
  ah: "Shape",
  ai: "ExtrudeGeometry",
  aj: "CylinderGeometry",
  ak: "clone",
  al: "AnimationMixer",
  am: "AnimationClip",
  an: "LoopOnce",
  ao: "PropertyBinding",
  ap: "Euler",
  aq: "Ray",
  ar: "OctahedronGeometry",
  as: "PointLight",
  at: "CanvasTexture",
  au: "PointsMaterial",
  av: "Clock",
};
function skySource(path, spec) {
  const source = readFileSync(path, "utf8");
  const pattern = /^import\{([^}]+)\}from"\.\/three-mJJH94rM\.js";/;
  if (!pattern.test(source)) throw Error("Sky Reach vendor bindings changed");
  return source.replace(pattern, (_, keys) => {
    const imports = keys.split(",").map((pair) => {
      const [key, local] = pair.split(" as ");
      if (!Object.hasOwn(aliases, key))
        throw Error("Unknown Sky Reach binding " + key);
      return aliases[key] + " as " + local;
    });
    return (
      "import {" + imports.join(",") + "} from " + JSON.stringify(spec) + ";"
    );
  });
}
const renderer = resolve("src/index.js");
const plugin = {
  name: "3cpp-only",
  setup(b) {
    b.onResolve({ filter: /^three($|\/)/ }, () => ({ path: renderer }));
    b.onLoad({ filter: /\/sky-reach\/_app\/system\.js$/ }, ({ path }) => {
      return { contents: skySource(path, "three") };
    });
    b.onResolve({ filter: /\/three-[^/]+\.js$/ }, () => {
      throw Error("Unexpected bundled Three runtime");
    });
  },
};
try {
  await build({
    entryPoints: {
      entry: "../space/src/entry.js",
      "sky-reach/_app/host": resolve(sky, "host.js"),
    },
    bundle: true,
    splitting: true,
    format: "esm",
    target: "es2022",
    outdir: "dist/campaign",
    loader: {
      ".webp": "file",
      ".png": "dataurl",
      ".vert": "text",
      ".frag": "text",
      ".glsl": "text",
    },
    external: ["node:fs"],
    plugins: [plugin],
    logLevel: "silent",
    logLimit: 0,
    write: false,
  });
  console.log(
    "Both original entries linked against 3cpp. Runtime checks still required.",
  );
} catch (e) {
  if (!e.errors) throw e;
  for (const message of new Set(e.errors.map((item) => item.text)))
    console.error(message);
  process.exitCode = 1;
}

if (!process.exitCode && process.argv.includes("--serve")) {
  const { createServer } = await import(
    "../../space/node_modules/vite/dist/node/index.js"
  );
  const root = resolve("../space"),
    dist = resolve(process.env.CAMPAIGN_DIST || "dist"),
    base = resolve(process.env.CAMPAIGN_DATA || ".local/campaign");
  mkdirSync(base, { recursive: true });
  for (const name of ["campaign", "settings", "habitats", "curation"]) {
    const path = resolve(base, name + ".json");
    if (!existsSync(path))
      copyFileSync(
        resolve(
          root,
          "assets",
          name === "curation" ? "ships/curation.json" : name + ".json",
        ),
        path,
      );
    process.env["VERSE_" + name.toUpperCase() + "_STORE"] = path;
  }
  const path = resolve(dist, "3cpp.js");
  const rendererURL = "/@fs/" + path.slice(1);
  process.chdir(root);
  const server = await createServer({
    root,
    cacheDir: resolve(base, "independent-vite"),
    optimizeDeps: { exclude: ["three", "@ludicon/spark.js"] },
    resolve: { alias: [{ find: /^three(?:\/.*)?$/, replacement: path }] },
    server: {
      host: "127.0.0.1",
      port: Number(process.env.PORT || 5831),
      strictPort: true,
      fs: { allow: [root, dist] },
    },
    plugins: [
      {
        name: "3cpp-only",
        enforce: "pre",
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            const name = req.url.split("?")[0];
            if (
              /\/three-[^/]+\.js$|\/node_modules\/three\//.test(name) &&
              !name.startsWith("/node_modules/@ludicon/")
            )
              return res.writeHead(403).end();
            if (name !== "/sky-reach/_app/system.js") return next();
            res.setHeader("Content-Type", "text/javascript");
            // Match Vite's import URL after a rebuild so both entries share one WASM instance.
            const stamp =
              server.moduleGraph.getModuleById(path)?.lastHMRTimestamp;
            res.end(
              skySource(
                resolve(sky, "system.js"),
                rendererURL + (stamp ? "?t=" + stamp : ""),
              ),
            );
          });
        },
      },
    ],
  });
  await server.listen();
  server.printUrls();
}
