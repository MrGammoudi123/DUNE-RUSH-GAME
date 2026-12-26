// Gamepad, focus/visibility, context loss, low tier, leak/soak and CPU cost checks.
import { writeFileSync } from "node:fs";
import { serve, open, boot } from "./browser.mjs";
const server = await serve();
const { browser, page, errors } = await open();
await page.addInitScript(() => {
  window.__pad = null;
  navigator.getGamepads = () => [window.__pad];
});
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail: String(detail) }); console.log(ok ? "PASS" : "FAIL", name, detail); };
const g = (fn, a) => page.evaluate(fn, a);
const shot = async (n) => { await g(() => { window.__dune.debugFrame(); window.__dune.debugFrame(); }); await page.screenshot({ path: `docs/screenshots/${n}.jpg`, type: "jpeg", quality: 80, timeout: 150000 }); };
await boot(page);
await g(() => window.__dune.applySettings({ quality: "low", muted: false }));
await g(() => { window.__dune.start("quick"); window.__dune.skipIntro(); window.__dune.debugAdvance(5, false); });
await g(() => { const b = () => ({ pressed: false, value: 0 }); window.__pad = { connected: true, axes: [-0.6, 0], buttons: Array.from({ length: 17 }, b) }; window.__pad.buttons[7] = { pressed: true, value: 0.8 }; window.__dune.debugAdvance(0.5, false); });
const c = await g(() => ({ ...window.__dune.sim.player.v.controls }));
check("gamepad (simulated): analog steer and throttle with dead zone", c.steer < -0.35 && c.steer > -0.7 && Math.abs(c.throttle - 0.8) < 0.01, `steer ${c.steer.toFixed(2)} throttle ${c.throttle}`);
await g(() => { window.__pad.buttons[9] = { pressed: true, value: 1 }; window.__dune.debugAdvance(0.1, false); });
check("gamepad (simulated): start button pauses", (await g(() => window.__dune.state)) === "paused");
await g(() => { window.__pad = null; window.__dune.resume(); });
await g(() => { window.__dune.debugAdvance(5); });
await page.keyboard.down("KeyV");
await g(() => window.__dune.debugAdvance(0.3, false));
await shot("rear-view");
check("rear view held", await g(() => window.__dune.input.rearHeld));
await page.keyboard.up("KeyV");
await g(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); document.dispatchEvent(new Event("visibilitychange")); });
check("hidden tab pauses the race", (await g(() => window.__dune.state)) === "paused");
await g(() => { delete document.hidden; document.dispatchEvent(new Event("visibilitychange")); window.__dune.resume(); });
await shot("low-tier");
const low = await g(() => window.__dune.rendererInfo);
check("low tier renders with fewer draw calls", low.calls < 450, JSON.stringify(low));
await g(() => { window.__ext = document.querySelector("canvas").getContext("webgl2").getExtension("WEBGL_lose_context"); window.__ext.loseContext(); });
await page.waitForTimeout(600);
const lost = await g(() => window.__dune.snapshot().contextLost);
await g(() => window.__ext.restoreContext());
await page.waitForTimeout(1500);
const back = await g(() => { const d = window.__dune; d.resume(); d.debugFrame(); return { lost: d.snapshot().contextLost, calls: d.rendererInfo.calls }; });
check("WebGL context loss pauses and recovers", lost && !back.lost && back.calls > 50, JSON.stringify(back));
await shot("context-restored");
await page.keyboard.press("F3");
await g(() => window.__dune.debugAdvance(1));
check("diagnostics overlay toggles", (await g(() => !!window.__dune.snapshot().diag)));
await page.keyboard.press("F3");

// soak: many simulated minutes and restarts, heap and GPU object counts
const cdp = await page.context().newCDPSession(page);
const heap = async () => { await cdp.send("HeapProfiler.collectGarbage"); return (await cdp.send("Runtime.getHeapUsage")).usedSize / 1e6; };
const cycle = () => g(() => { const d = window.__dune; d.start("quick"); d.skipIntro(); d.debugAdvance(100); d.debugFrame(); d.toMenu(); d.debugUploadAll(); });
await g(() => window.__dune.applySettings({ laps: 1 }));
for (let i = 0; i < 2; i++) await cycle();
const h0 = await heap(), i0 = await g(() => window.__dune.rendererInfo), c0 = await g(() => window.__dune.sceneCensus);
for (let i = 0; i < 6; i++) await cycle();
const h1 = await heap(), i1 = await g(() => window.__dune.rendererInfo), c1 = await g(() => window.__dune.sceneCensus);
check("six more full races: no heap growth beyond 15 MB", h1 - h0 < 15, `${h0.toFixed(1)} -> ${h1.toFixed(1)} MB`);
check("six more full races: stable scene graph, GPU geometries and textures (all uploaded)", c1.objects === c0.objects && c1.geometries === c0.geometries && i1.textures === i0.textures && i1.geometries === i0.geometries, `objects ${c0.objects}->${c1.objects}, scene geometries ${c0.geometries}->${c1.geometries}, uploaded ${i0.geometries}->${i1.geometries}, textures ${i0.textures}->${i1.textures}`);
const perf = await g(() => {
  const d = window.__dune; d.start("quick"); d.skipIntro(); d.debugAdvance(8);
  let t = performance.now(); for (let i = 0; i < 1200; i++) d.sim.step(1 / 120); const physics = (performance.now() - t) / 600;
  t = performance.now(); for (let i = 0; i < 300; i++) d.tick(1 / 60); const logic = (performance.now() - t) / 300;
  const tiers = {};
  for (const q of ["low", "medium", "high", "ultra"]) {
    d.applySettings({ quality: q }); d.debugFrame(); d.debugFrame();
    const times = []; for (let i = 0; i < 8; i++) times.push(d.debugFrame()); times.sort((a, b) => a - b);
    tiers[q] = { ...d.rendererInfo, softwareFrameMsMedian: Math.round(times[4]) };
  }
  return { physicsMsPerFrameAt60: physics, logicMsPerFrameAt60: logic, tiers };
});
console.log(JSON.stringify(perf));
check("no page errors", errors.filter((e) => e.startsWith("pageerror") || e.startsWith("error")).length === 0, errors.slice(0, 3).join(" | "));
writeFileSync("docs/robustness-results.json", JSON.stringify({ results, perf, warnings: errors.slice(0, 10) }, null, 1));
await browser.close(); server.close();
