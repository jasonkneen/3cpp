// Measures 3cpp against stock Three.js WebGPU on ThreeBrowser Studio's sample
// packs. Reports per-scene error; a scene passes only under the stated gate.
import { serve } from "../tools/serve.mjs";
import { chromium } from "playwright-core";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { once } from "node:events";
const gate = { mean: 2, large: 3 };
const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const candidateOnly = process.argv.includes("--candidate");
const packs = readdirSync("dist/studio/scenes")
  .map((f) => f.slice(0, -5))
  .filter((n) => !only.length || only.some((o) => n.includes(o)));
const out = "dist/studio/frames/";
mkdirSync(out, { recursive: true });
const server = serve();
await once(server, "listening");
const base = "http://127.0.0.1:" + server.address().port + "/studio/";
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || "chrome",
  headless: !process.env.HEADED,
  args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-angle=metal"],
});
async function frame(name, stock) {
  const page = await browser.newPage({ viewport: { width: 960, height: 640 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  try {
    await page.goto(base + (stock ? "stock.html" : "index.html") + "?scene=" + name);
    await page.waitForFunction(() => globalThis.demo?.ready || globalThis.demo?.error, null, { timeout: 120000 });
    const state = await page.evaluate(() => ({ error: demo.error, stats: demo.stats, diagnostics: demo.diagnostics }));
    if (state.error) return { error: state.error.split("\n")[0], errors };
    const shot = await page.evaluate(() => demo.capture());
    writeFileSync(out + name + (stock ? ".stock.png" : ".3cpp.png"), Buffer.from(shot.png, "base64"));
    return { rgb: Buffer.from(shot.rgb, "base64"), ...state, errors };
  } catch (e) {
    return { error: String(e.message).split("\n")[0], errors };
  } finally {
    await page.close();
  }
}
const rows = [];
let failed = 0;
try {
  for (const name of packs) {
    const candidate = await frame(name, false);
    const row = { scene: name };
    if (candidate.error) row.candidate = "ERROR " + candidate.error;
    else {
      row.draws = candidate.stats.calls;
      const bad = [...new Set(candidate.diagnostics.filter((d) => d.startsWith("error")))];
      if (bad.length) row.diagnostics = bad.slice(0, 6).join("; ").slice(0, 400);
    }
    if (candidate.errors?.length) row.consoleErrors = [...new Set(candidate.errors)].slice(0, 3).join(" | ").slice(0, 300);
    if (!candidateOnly) {
      const stock = await frame(name, true);
      if (stock.error) row.stock = "ERROR " + stock.error;
      if (candidate.rgb && stock.rgb) {
        let error = 0,
          large = 0;
        for (let i = 0; i < stock.rgb.length; i++) {
          const d = Math.abs(stock.rgb[i] - candidate.rgb[i]);
          error += d;
          if (d > 12) large++;
        }
        row.mean = +(error / stock.rgb.length).toFixed(3);
        row.large = +((100 * large) / stock.rgb.length).toFixed(2);
        row.pass = row.mean <= gate.mean && row.large <= gate.large;
      }
    }
    if (!row.pass) failed++;
    rows.push(row);
    console.log(JSON.stringify(row));
  }
} finally {
  await browser.close();
  server.close();
}
writeFileSync(out + "report.json", JSON.stringify({ gate, rows }, null, 1));
console.log(rows.length - failed + " of " + rows.length + " scenes within gate (mean <= " + gate.mean + ", >12 on <= " + gate.large + "% of channels)");
if (!candidateOnly && failed) process.exitCode = 1;
