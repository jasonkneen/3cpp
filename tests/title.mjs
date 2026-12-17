import { build } from "../tools/independent.mjs";
import { serve } from "../tools/serve.mjs";
import { chromium } from "playwright-core";
import { once } from "node:events";
import { resolve } from "node:path";
import assert from "node:assert/strict";
await build({
  entryPoints: ["../space/src/titleScreen.js"],
  bundle: true,
  format: "esm",
  outfile: ".local/title.js",
  loader: { ".webp": "dataurl" },
  plugins: [
    {
      name: "3cpp",
      setup(b) {
        b.onResolve({ filter: /^three($|\/)/ }, () => ({
          path: "/3cpp.js",
          external: true,
        }));
      },
    },
  ],
});
const server = serve();
await once(server, "listening");
const b = await chromium.launch({ channel: "chrome" });
try {
  const p = await b.newPage({ viewport: { width: 1100, height: 720 } });
  const errors = [];
  p.on("response", (r) => {
    if (r.status() >= 400) console.log(r.url());
  });
  p.on("pageerror", (e) => {
    errors.push(e.message);
    console.log(e.stack.slice(0, 440));
  });
  p.on("console", (e) => {
    if (e.type() === "error") console.log(e.text().slice(0, 440));
  });
  await p.route("**/title.js", (route) =>
    route.fulfill({ path: resolve(".local/title.js") }),
  );
  await p.route("**/ui/styles/*.css", (route) =>
    route.fulfill({
      path: resolve(
        "../space/src/ui/styles/",
        new URL(route.request().url()).pathname.split("/").at(-1),
      ),
    }),
  );
  await p.route("**/styles.css", (route) =>
    route.fulfill({ path: resolve("../space/src/styles.css") }),
  );
  await p.route("**/probe", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<link rel="stylesheet" href="/styles.css"><body><div id="app"></div></body>',
    }),
  );
  await p.goto("http://127.0.0.1:" + server.address().port + "/probe");
  await p.evaluate(async () => {
    const { createTitleScreen } = await import("/title.js");
    window.titleTest = createTitleScreen({
      onStart: () => (window.started = true),
    });
  });
  await p.waitForTimeout(1800);
  if (process.env.CAPTURE) await p.screenshot({ path: ".local/title.jpg" });
  assert.deepEqual(errors, []);
  await p.locator('[data-action="new-game"]').click({ timeout: 3000 });
  await p.waitForFunction(() => window.started, null, { timeout: 3000 });
  assert.deepEqual(errors, []);
} finally {
  await b.close();
  server.close();
}
