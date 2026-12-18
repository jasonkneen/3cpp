import { chromium } from "playwright-core";
const compare = process.env.BASELINE_ENTRY;
const retina = process.argv.includes("--retina");
for (const run of compare
  ? ["before", "after", "after", "before"]
  : retina
    ? process.argv.includes("--pilot")
      ? [5874]
      : [5874, 4774]
    : [4774, 5874, 5874, 4774]) {
  const port = compare ? 5874 : run;
  const browser = await chromium.launch({
    channel: "chrome",
    args: ["--enable-precise-memory-info"],
  });
  try {
    const page = await browser.newPage({
      viewport: retina
        ? { width: 1440, height: 900 }
        : { width: 960, height: 600 },
      deviceScaleFactor: retina ? 2 : 1,
    });
    const errors = [];
    if (compare)
      await page.route("**/assets/index-B3tbtvxh.js", (route) =>
        run === "before"
          ? route.fulfill({ path: compare, contentType: "text/javascript" })
          : route.continue(),
      );
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error" || m.text().includes("GL_INVALID"))
        errors.push(m.text().slice(0, 180));
    });
    await page.addInitScript(() => {
      let last = -1;
      window.framesRendered = [];
      const proto = WebGL2RenderingContext.prototype;
      for (const name of [
        "drawArrays",
        "drawElements",
        "drawArraysInstanced",
        "drawElementsInstanced",
      ]) {
        const fn = proto[name];
        proto[name] = function (...args) {
          if (
            this.canvas instanceof HTMLCanvasElement &&
            this.canvas.isConnected
          ) {
            const t = document.timeline.currentTime;
            if (t !== last) {
              last = t;
              window.framesRendered.push([
                t,
                this.drawingBufferWidth,
                this.drawingBufferHeight,
                this.canvas.dataset.scene,
              ]);
            }
            window.ctx = this;
          }
          return fn.apply(this, args);
        };
      }
    });
    await page.goto(
      "http://127.0.0.1:" +
        port +
        "/?backend=webgl" +
        (process.env.MAXPIXELS
          ? "&maxpixels=" + Number(process.env.MAXPIXELS)
          : ""),
      {
        waitUntil: "domcontentloaded",
      },
    );
    await page.waitForFunction(
      () =>
        document.querySelector("#take")?.offsetWidth ||
        document.body.innerText.includes("Try again"),
      null,
      { timeout: 60000 },
    );
    if (retina) await page.locator("#take").click();
    await page.waitForTimeout(3000);
    await page.evaluate(() => (window.framesRendered.length = 0));
    if (retina) {
      for (const key of ["a", "d", "w", "k"]) {
        await page.keyboard.down(key);
        await page.waitForTimeout(2000);
        await page.keyboard.up(key);
      }
    } else await page.waitForTimeout(12000);
    const metrics = await page.evaluate(() => {
      const a = window.framesRendered,
        gl = window.ctx;
      if (!gl || a.length < 2)
        throw Error("No WebGL frames " + document.body.innerText.slice(0, 200));
      const delta = a
        .slice(1)
        .map(([t], i) => t - a[i][0])
        .sort((a, b) => a - b);
      return {
        renderer: gl.getParameter(
          gl.getExtension("WEBGL_debug_renderer_info").UNMASKED_RENDERER_WEBGL,
        ),
        frames: a.length,
        fps: (1000 * delta.length) / (a.at(-1)[0] - a[0][0]),
        p95: delta[Math.floor(0.95 * delta.length)],
        over50: delta.filter((d) => d > 50.1).length,
        sizes: [...new Set(a.map((f) => f.slice(1).join("x")))],
        hud: document.body.innerText.slice(-115),
      };
    });
    const session = await page.context().newCDPSession(page);
    await session.send("HeapProfiler.collectGarbage");
    const mem = await session.send("Runtime.getHeapUsage");
    console.log(
      JSON.stringify({
        run,
        port,
        ...metrics,
        mem,
        errors: errors.slice(0, 3),
      }),
    );
  } finally {
    await browser.close();
  }
}
