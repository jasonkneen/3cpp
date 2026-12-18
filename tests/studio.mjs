// Measures 3cpp against stock Three.js WebGPU on ThreeBrowser Studio's sample
// packs. Reports per-scene error; a scene passes only under the stated gate.
import { serve } from "../tools/serve.mjs";
import { chromium } from "playwright-core";
import { mkdirSync, readdirSync, writeFileSync, readFileSync } from "node:fs";
import { once } from "node:events";
const gate = { mean: 2, large: 3 };
const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const candidateOnly = process.argv.includes("--candidate");
// --evidence compares Studio's output-target capture path, not the canvas.
const evidence = process.argv.includes("--evidence");
// --aa creates both renderers antialiased, as Studio's viewport does.
const antialiased = process.argv.includes("--aa");
// --webgpu measures the WebGPU backend in place of the WebGL one.
const candidatePage = process.argv.includes("--webgpu")
  ? "webgpu.html"
  : "index.html";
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
  args: [
    "--enable-unsafe-webgpu",
    "--enable-features=Vulkan",
    "--use-angle=metal",
  ],
});
async function frame(name, stock) {
  const page = await browser.newPage({ viewport: { width: 960, height: 640 } });
  // Both renderers read the clock for time nodes. It is held still, then
  // stepped once before the captured frame, so both draw time = 0.4 s.
  await page.addInitScript(() => (performance.now = () => 1000));
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  try {
    await page.goto(
      base +
        (stock ? "stock.html" : candidatePage) +
        "?scene=" +
        name +
        (antialiased ? "&aa" : ""),
    );
    await page.waitForFunction(
      () => globalThis.demo?.ready || globalThis.demo?.error,
      null,
      { timeout: 120000 },
    );
    const state = await page.evaluate(() => ({
      error: demo.error,
      stats: demo.stats,
      diagnostics: demo.diagnostics,
    }));
    if (state.error) return { error: state.error.split("\n")[0], errors };
    // Stock advances its time node on the animation frame, not at the draw.
    await page.evaluate(() => {
      performance.now = () => 1400;
      return new Promise((r) => requestAnimationFrame(() => r()));
    });
    const shot = await page.evaluate(
      (evidence) => (evidence ? demo.evidence() : demo.capture()),
      evidence,
    );
    writeFileSync(
      out + name + (stock ? ".stock.png" : ".3cpp.png"),
      Buffer.from(shot.png, "base64"),
    );
    return { rgb: Buffer.from(shot.rgb, "base64"), ...state, errors };
  } catch (e) {
    return { error: String(e.message).split("\n")[0], errors };
  } finally {
    await page.close();
  }
}
// A catalogue pack is a grid of spheres, one shader node mode each (see
// tools/studio-catalog.mjs), so each sphere is judged on its own. A sphere
// stock does not draw is a material stock failed to compile: there is no
// reference for it.
function cells(name, ours, theirs) {
  const materials = JSON.parse(
    readFileSync("dist/studio/scenes/" + name + ".json", "utf8"),
  ).document.resources.materials;
  const scale = 640 / (2 * 20 * Math.tan((18.2 * Math.PI) / 360));
  const differing = [],
    unreferenced = [];
  let compared = 0;
  for (const [i, material] of Object.values(materials).entries()) {
    const cx = Math.round(480 + ((i % 8) - 3.5) * scale),
      cy = Math.round(320 - (2.5 - Math.floor(i / 8)) * scale);
    let error = 0,
      count = 0,
      drawn = false;
    for (let y = cy - 46; y < cy + 46; y++)
      for (let x = cx - 46; x < cx + 46; x++)
        for (let c = 0; c < 3; c++) {
          const at = (y * 960 + x) * 3 + c;
          error += Math.abs(ours[at] - theirs[at]);
          count++;
          if (Math.hypot(x - cx, y - cy) < 30) {
            drawn ||= theirs[at] !== theirs[c];
          }
        }
    if (!drawn) unreferenced.push(material.name);
    else {
      compared++;
      if (error / count > gate.mean)
        differing.push(material.name + " " + (error / count).toFixed(1));
    }
  }
  return { pass: !differing.length, compared, differing, unreferenced };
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
      const bad = [
        ...new Set(candidate.diagnostics.filter((d) => d.startsWith("error"))),
      ];
      if (bad.length)
        row.diagnostics = bad.slice(0, 6).join("; ").slice(0, 400);
    }
    if (candidate.errors?.length)
      row.consoleErrors = [...new Set(candidate.errors)]
        .slice(0, 3)
        .join(" | ")
        .slice(0, 300);
    if (!candidateOnly) {
      const stock = await frame(name, true);
      if (stock.error) row.stock = "ERROR " + stock.error;
      if (stock.errors?.length)
        row.stockErrors = [...new Set(stock.errors)]
          .slice(0, 2)
          .join(" | ")
          .slice(0, 300);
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
        if (name.startsWith("catalog-"))
          Object.assign(row, cells(name, candidate.rgb, stock.rgb));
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
console.log(
  rows.length -
    failed +
    " of " +
    rows.length +
    " scenes within gate (mean <= " +
    gate.mean +
    ", >12 on <= " +
    gate.large +
    "% of channels)",
);
if (!candidateOnly && failed) process.exitCode = 1;
