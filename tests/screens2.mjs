import { serve, open, boot } from "./browser.mjs";
const server = await serve();
const { browser, page, errors } = await open();
await boot(page);
const g = (fn, a) => page.evaluate(fn, a);
const shot = async (n) => { await g(() => { window.__dune.debugFrame(); window.__dune.debugFrame(); }); await page.screenshot({ path: `docs/screenshots/${n}.jpg`, type: "jpeg", quality: 80, timeout: 150000 }); };
await g(() => window.__dune.applySettings({ quality: "high", muted: true, laps: 1 }));
await page.click('[data-testid="menu-garage"]', { force: true, timeout: 90000 });
await shot("garage");
await page.click("text=← Back", { force: true, timeout: 90000 });
await g(() => window.__dune.start("quick"));
for (const [t, n] of [[4.6, "intro-canyon"], [8.6, "intro-engine"], [10.4, "intro-grid"]]) {
  await g((t) => { const d = window.__dune; d.debugAdvance(t - d.stateTime, false); }, t);
  await shot(n);
}
await g(() => { window.__dune.skipIntro(); window.__dune.debugAdvance(5, false); });
const info = await g(() => { const t = window.__dune.sim.track; const ids = t.samples.map((m, i) => (m.sector === 6 ? i : -1)).filter((i) => i >= 0); return { dust: ids[Math.floor(ids.length * 0.4)] * 2, len: t.length }; });
await g((s) => { window.__dune.debugTeleport(s, 34); window.__dune.debugAdvance(2.5); }, info.dust);
await shot("dust-valley");
await g((s) => { const d = window.__dune; d.debugTeleport(s, 40); d.sim.racers.forEach((r, i) => { r.checkpoints = 23; }); d.debugAdvance(2.2); }, info.len - 60);
await g(() => window.__dune.debugAdvance(1));
await shot("finish");
await g(() => window.__dune.debugAdvance(14));
await shot("results");
console.log(errors.slice(0, 5));
await browser.close(); server.close();
