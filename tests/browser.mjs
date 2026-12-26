// Shared helpers: static server + headless Chromium with software WebGL 2.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
export async function serve(dir = "dist", port = 4173) {
  const server = createServer(async (req, res) => {
    const p = req.url.split("?")[0];
    try {
      const body = await readFile(dir + (p === "/" ? "/index.html" : p));
      res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : "text/html" });
      res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(port, r));
  return server;
}
export async function open(opts = {}) {
  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...opts });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => { if ((m.type() === "error" || m.type() === "warning") && !m.text().includes("ReadPixels")) errors.push(m.type() + ": " + m.text().slice(0, 300)); });
  return { browser, context, page, errors };
}
export async function boot(page, port = 4173) {
  await page.goto(`http://localhost:${port}/#test`);
  await page.waitForFunction(() => window.__dune && window.__dune.state !== "loading", null, { timeout: 180000 });
  return page.evaluate(() => { window.__dune.manual = true; return window.__dune.state; });
}
