import { chromium } from "playwright-core";
import assert from "node:assert/strict";

const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    viewport: { width: 1152, height: 750 },
  });
  const errors = [];
  page.on("console", (m) => {
    if (/failed|ERROR:|torus:|Error:/.test(m.text()))
      console.log(m.text().slice(0, 350));
  });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (
      /frame failed|ERROR: 0:|GL_INVALID|landscape .*failed|warm-up skipped/.test(
        m.text(),
      )
    )
      errors.push(m.text().slice(0, 320));
  });
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "getGamepads", { value: () => [] }),
  );
  await page.goto(
    `http://127.0.0.1:${process.env.PORT || 5831}/?landscape=torus`,
    { waitUntil: "domcontentloaded" },
  );
  await page.waitForFunction(() => window.__game?.gameShipState, null, {
    timeout: 60000,
  });
  console.log(
    "Approach",
    await page.evaluate(() => window.__game.gameShipState.position),
  );
  await page.waitForFunction(
    () =>
      /FPS [1-9]/.test(document.body.innerText) &&
      window.__game?.paleglassTorusWorld?.terrainLod &&
      window.__game.gameShipState.position.distanceTo(
        window.__game.paleglassTorus.group.position,
      ) < 150,
    null,
    { timeout: 120000 },
  );
  const frames = await page.evaluate(async () => {
    const g = window.__game,
      lod = g.paleglassTorusWorld.terrainLod;
    let draws = 0;
    for (const child of lod.group.children) {
      const before = child.onAfterRender;
      child.onAfterRender = function (...args) {
        before?.apply(this, args);
        if (this.geometry?.drawRange.count > 0) draws++;
      };
    }
    for (let i = 0; i < 10; i++) await new Promise(requestAnimationFrame);
    return { draws, halo: !!g.khepriHalo, tiles: lod.active.size };
  });
  if (process.env.CAPTURE) await page.screenshot({ path: ".local/torus.jpg" });
  assert.deepEqual(errors, []);
  assert(
    !frames.halo && frames.tiles > 0 && frames.draws >= 10,
    JSON.stringify(frames),
  );
  console.log("Paleglass ground", frames);
} finally {
  await browser.close();
}
