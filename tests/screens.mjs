// Captures real rendered frames from the production build for visual review.
import { serve, open, boot } from "./browser.mjs";
const only = process.argv.slice(2);
const server = await serve();
const { browser, page, errors } = await open();
await boot(page);
await page.evaluate(() => window.__dune.applySettings({ quality: "high", muted: true, laps: 1 }));
const stats = {};
async function shot(name) {
  await page.evaluate(() => { window.__dune.debugFrame(); window.__dune.debugFrame(); });
  await page.waitForTimeout(150);
  await page.screenshot({ path: `docs/screenshots/${name}.jpg`, type: "jpeg", quality: 82 });
  stats[name] = await page.evaluate(() => window.__dune.rendererInfo);
}
const want = (n) => !only.length || only.includes(n);
await page.evaluate(() => window.__dune.start("quick"));
await page.evaluate(() => window.__dune.debugAdvance(1.5, false));
if (want("intro")) await shot("intro");
await page.evaluate(() => { window.__dune.skipIntro(); window.__dune.debugAdvance(2.4, false); });
if (want("grid")) await shot("grid");
await page.evaluate(() => window.__dune.debugAdvance(6));
if (want("start")) await shot("start-competition");
const at = (s, v, secs) => page.evaluate(([s, v, secs]) => { const g = window.__dune; g.debugTeleport(s, v); g.debugAdvance(secs); }, [s, v, secs]);
const info = await page.evaluate(() => { const t = window.__dune.sim.track; const sec = (n, f) => { const ids = t.samples.map((m, i) => (m.sector === n ? i : -1)).filter((i) => i >= 0); return ids[Math.floor(ids.length * f)] * 2; }; return { dunes: sec(2, 0.3), canyon: sec(3, 0.2), oasis: (t.waterStart + t.waterEnd) / 2, ramp: t.ramps[0].s, dust: sec(6, 0.4) }; });
if (want("dunes")) { await at(info.dunes, 30, 1.6); await shot("dunes"); }
if (want("canyon")) { await at(info.canyon, 22, 1.4); await shot("canyon"); }
if (want("oasis")) { await at(info.oasis - 45, 24, 1.5); await shot("oasis-water"); }
if (want("jump")) { await at(info.ramp - 45, 36, 1.5); await shot("jump"); }
if (want("dust")) { await at(info.dust, 34, 2.5); await shot("dust-valley"); }
if (want("drift")) {
  await page.evaluate((s) => { const g = window.__dune; const p = g.sim.player; const ai = p.ai; g.debugTeleport(s, 30); p.ai = null; p.v.nitro = 1;
    g.input.read = (c) => { Object.assign(c, { steer: 0.8, throttle: 1, brake: 0, handbrake: g.__hb, nitro: false }); };
    g.__hb = true; g.debugAdvance(0.55, false); g.__hb = false; g.debugAdvance(0.35, false); p.__ai = ai; }, info.dunes - 30);
  await shot("drift");
}
if (want("nitro")) {
  await page.evaluate(() => { const g = window.__dune; const p = g.sim.player; g.debugTeleport(40, 35); p.ai = null; p.v.nitro = 1;
    g.input.read = (c) => { Object.assign(c, { steer: 0, throttle: 1, brake: 0, handbrake: false, nitro: true }); }; g.debugAdvance(1.3, false); });
  await shot("nitro");
}
if (want("diag")) { await page.evaluate(() => { window.__dune.diagnostics = true; }); await shot("diagnostics"); await page.evaluate(() => { window.__dune.diagnostics = false; }); }
console.log(JSON.stringify(stats));
console.log(errors.slice(0, 8));
await browser.close(); server.close();
