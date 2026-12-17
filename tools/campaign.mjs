import { build } from "./independent.mjs";
import { resolve } from "node:path";
import { mkdirSync, copyFileSync, existsSync } from "node:fs";

const renderer = resolve("src/index.js");
const plugin = {
  name: "3cpp-only",
  setup(b) {
    b.onResolve({ filter: /^three($|\/)/ }, () => ({ path: renderer }));
    b.onResolve({ filter: /\/three-[^/]+\.js$/ }, () => {
      throw Error("Unexpected bundled Three runtime");
    });
  },
};
try {
  await build({
    entryPoints: {
      entry: "../space/src/entry.js",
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
    "Space linked against 3cpp. Runtime checks still required.",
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
            next();
          });
        },
      },
    ],
  });
  await server.listen();
  server.printUrls();
}
