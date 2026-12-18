import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const b = await chromium.launch({ channel: "chrome" });
try {
  const p = await b.newPage({ viewport: { width: 840, height: 514 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => {
    if (
      m.type() === "error" ||
      /GL_INVALID|WebGL: INVALID|Error:/.test(m.text())
    )
      errors.push(m.text().slice(0, 250));
  });
  await p.goto(process.argv.includes("--hosted")?"https://world-4774--battleworld-vault.netlify.app/":"http://127.0.0.1:5874/?maxpixels=180000", {
    waitUntil: "domcontentloaded",
  });
  let prev = -1,
    stale = 0,
    last = "";
  const visited = new Set();
  for (let i = 0; i < 155; i++) {
    await p.waitForTimeout(1000);
    const [text, stats] = await p.evaluate(() => [
      document.body.innerText,
      document.querySelector("[data-pipeline]")?.pipelineStats,
    ]);
    assert.deepEqual(errors, []);
    assert(!text.includes("Try again"), text);
    const leg = text.match(/0[1-5] \/ 05/)?.[0];
    if (leg && leg !== last) {
      visited.add(leg);
      last = leg;
      console.log(i, leg, stats);
    }
    if (stats?.draws === prev) stale++;
    else stale = 0;
    assert(stale < 7, "stalled");
    prev = stats?.draws;
    if (visited.size === 5 && leg === "01 / 05") {
      assert(stats.meshlets > 0 && stats.impostors > 0 && stats.fullRocks > 0);
      break;
    }
  }
  assert.equal(visited.size, 5);
  assert.equal(last, "01 / 05");
} finally {
  await b.close();
}
