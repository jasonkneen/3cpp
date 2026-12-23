// Every constant three exports must survive the built bundle with the same
// value. A `export *` collision between two source files makes esbuild drop
// a name silently (no build error, no runtime error until something reads
// THREE.WhateverFilter and gets undefined), so this compares the live bundle
// against a fixture captured from a real three.js install, not against the
// source files that produced it.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { serve } from "../tools/serve.mjs";

const cases = JSON.parse(
  readFileSync(new URL("./constants-cases.json", import.meta.url)),
);

const server = serve();
await once(server, "listening");
let browser;
try {
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
  });
  const page = await browser.newPage();
  await page.route("**/probe", (route) =>
    route.fulfill({ contentType: "text/html", body: "<body></body>" }),
  );
  await page.goto("http://127.0.0.1:" + server.address().port + "/probe");
  const bundle = await page.evaluate(async () => {
    const T = await import("/3cpp.js");
    const out = {};
    for (const key of Object.keys(T)) {
      const v = T[key];
      out[key] = typeof v === "function" ? undefined : v;
    }
    return out;
  });
  const missing = [],
    wrong = [];
  for (const [name, expected] of Object.entries(cases)) {
    if (!(name in bundle)) {
      missing.push(name);
      continue;
    }
    const actual = bundle[name];
    const ok =
      typeof expected === "object" && expected !== null
        ? JSON.stringify(actual) === JSON.stringify(expected)
        : actual === expected;
    if (!ok) wrong.push(`${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
  if (missing.length || wrong.length) {
    console.error("missing:", missing);
    console.error("wrong:", wrong);
  }
  assert.deepEqual(missing, [], "constants missing from the built bundle");
  assert.deepEqual(wrong, [], "constants with the wrong value in the built bundle");
  console.log(
    "constants-bundle: checked",
    Object.keys(cases).length,
    "constants from the built bundle, all present and correct",
  );
} finally {
  await browser?.close();
  server.close();
}
