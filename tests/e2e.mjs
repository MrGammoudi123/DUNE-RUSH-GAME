// End-to-end checks against the production build, driving the real UI.
import { writeFileSync } from "node:fs";
import { serve, open, boot } from "./browser.mjs";
const server = await serve();
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail: String(detail) }); console.log(ok ? "PASS" : "FAIL", name, detail); };
const state = (p) => p.evaluate(() => window.__dune.state);
const run = (p, secs, auto = true) => p.evaluate(([s, a]) => window.__dune.debugAdvance(s, a), [secs, auto]);
const frame = (p) => p.evaluate(() => window.__dune.debugFrame());
const snap = (p) => p.evaluate(() => window.__dune.snapshot());
const shot = async (p, n) => { await frame(p); await frame(p); await p.waitForTimeout(150); await p.screenshot({ path: `docs/screenshots/${n}.jpg`, type: "jpeg", quality: 80, timeout: 150000 }); console.log("  shot", n); };
const click = async (p, sel) => { await p.click(sel, { timeout: 20000, force: true }); await p.waitForTimeout(60); };

const { browser, context, page, errors } = await open();
check("boot reaches main menu", (await boot(page)) === "menu");
await page.evaluate(() => window.__dune.applySettings({ quality: "medium" }));

// menus
await click(page, '[data-testid="menu-garage"]');
await click(page, 'button[aria-label="Oasis Teal"]');
await click(page, 'button[aria-label="next number"]');
await click(page, 'button[aria-label="rotate right"]');
await shot(page, "garage");
await click(page, 'text=← Back');
await click(page, '[data-testid="menu-settings"]');
await click(page, 'button:has-text("Reduced")');
check("settings: reduced motion applies", await page.evaluate(() => window.__dune.settings.reducedMotion));
await click(page, 'button:has-text("Full")');
await click(page, 'text=← Back');
await click(page, '[data-testid="menu-controls"]');
await click(page, 'button:has-text("Reset vehicle")');
await page.keyboard.press("KeyT");
check("controls: rebinding a key", await page.evaluate(() => window.__dune.settings.bindings.reset[0] === "KeyT"));
await click(page, 'text=Restore default keys');
await click(page, 'text=← Back');
await click(page, '[data-testid="menu-credits"]');
await click(page, 'text=← Back');
const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("dune-rush:v1:settings")));
check("garage choices persisted", saved.livery === 3 && saved.number === 22, `livery ${saved.livery} number ${saved.number}`);

// quick race via UI
await click(page, '[data-testid="menu-quick"]');
await click(page, 'button:has-text("Rookie")');
await click(page, 'button:text-is("1")');
await click(page, '[data-testid="start"]');
check("start shows intro", (await state(page)) === "intro");
await click(page, '[data-testid="skip"]');
check("intro can be skipped", (await state(page)) === "countdown");
const audio = await page.evaluate(() => window.__dune.audio.ctx?.state);
check("audio context running after user gesture", audio === "running", audio);
const sources = await page.evaluate(() => window.__dune.audio.sources);
const before = await page.evaluate(() => window.__dune.sim.player.v.pos.toArray());
await page.keyboard.down("KeyW"); await run(page, 2, false);
const during = await page.evaluate(() => window.__dune.sim.player.v.pos.toArray());
check("no movement during countdown", Math.hypot(during[0] - before[0], during[2] - before[2]) < 0.01);
await run(page, 4, false);
const v1 = await page.evaluate(() => window.__dune.playerState.speed);
check("keyboard throttle accelerates", v1 > 50, v1.toFixed(0) + " km/h");
await page.keyboard.down("KeyA"); await run(page, 0.5, false); await page.keyboard.up("KeyA");
const steer = await page.evaluate(() => window.__dune.sim.player.v.angVel.y);
check("keyboard steers left (positive yaw)", steer > 0.05, steer.toFixed(2));
await page.keyboard.up("KeyW");
await page.keyboard.press("Escape");
check("escape pauses", (await state(page)) === "paused");
const t0 = await page.evaluate(() => window.__dune.sim.time);
await run(page, 2, false);
check("race clock frozen while paused", t0 === (await page.evaluate(() => window.__dune.sim.time)));
await shot(page, "pause");
await click(page, '[data-testid="resume"]');
check("resume returns to racing", (await state(page)) === "racing");
await page.keyboard.press("KeyC");
check("camera cycles", (await page.evaluate(() => window.__dune.settings.camera)) === 1);
await run(page, 1, false); await shot(page, "camera-close");
await page.keyboard.press("KeyC"); await page.keyboard.press("KeyC"); await run(page, 0.5, false); await shot(page, "camera-cockpit");
await page.keyboard.press("KeyC");
await page.keyboard.press("KeyR"); await run(page, 0.1, false);
check("reset counted with penalty", (await page.evaluate(() => window.__dune.sim.player.resets)) === 1);
await page.keyboard.press("KeyR"); await run(page, 0.1, false);
check("reset cannot be spammed", (await page.evaluate(() => window.__dune.sim.player.resets)) === 1);
for (let i = 0; i < 30 && !["finished", "results"].includes(await state(page)); i++) await run(page, 5);
check("quick race finishes", (await state(page)) !== "racing", await state(page));
if ((await state(page)) === "finished") await shot(page, "finish");
await run(page, 30);
check("results screen appears", (await state(page)) === "results");
const s1 = await snap(page);
check("classification lists six unique positions", s1.results.length === 6 && new Set(s1.results.map((r) => r.position)).size === 6);
await shot(page, "results");
await click(page, '[data-testid="replay"]');
check("replay starts", (await state(page)) === "replay");
await run(page, 5, false); await shot(page, "replay");
await click(page, '[data-testid="end-replay"]');
check("replay returns to results", (await state(page)) === "results");
await click(page, '[data-testid="restart"]');
check("race again restarts", ["intro", "countdown"].includes(await state(page)));
check("no duplicate audio loops after restart", sources === (await page.evaluate(() => window.__dune.audio.sources)));
await page.evaluate(() => window.__dune.toMenu());
const census0 = await page.evaluate(() => window.__dune.sceneCensus);
for (let i = 0; i < 5; i++) { await page.evaluate(() => { window.__dune.start("quick"); window.__dune.skipIntro(); window.__dune.debugAdvance(5); window.__dune.debugFrame(); window.__dune.toMenu(); window.__dune.debugFrame(); }); }
const census1 = await page.evaluate(() => window.__dune.sceneCensus);
check("repeated restarts do not grow the scene graph or its geometries", census1.objects === census0.objects && census1.geometries === census0.geometries, `objects ${census0.objects}->${census1.objects}, geometries ${census0.geometries}->${census1.geometries}`);

// elimination
await page.evaluate(() => { window.__dune.applySettings({ difficulty: "expert" }); window.__dune.start("elimination"); window.__dune.skipIntro(); });
await run(page, 30, false);
await shot(page, "elimination");
for (let i = 0; i < 40 && (await state(page)) === "racing"; i++) await run(page, 5, false);
const el = await snap(page);
check("idle player is eliminated first", el.eliminated && el.state === "finished", el.state);
await click(page, '[data-testid="spectate"]');
for (let i = 0; i < 40 && (await state(page)) === "racing"; i++) await run(page, 5, false);
await run(page, 8, false);
const el2 = await snap(page);
check("elimination produces a single winner", el2.state === "results" && el2.results.filter((r) => !r.eliminated).length === 1, el2.state);

// time trial: two laps record a ghost
await page.evaluate(() => { window.__dune.toMenu(); window.__dune.applySettings({ laps: 2 }); window.__dune.start("timetrial"); window.__dune.skipIntro(); });
for (let i = 0; i < 24 && (await page.evaluate(() => window.__dune.sim.player.lap)) < 1; i++) await run(page, 5);
const ghost = await page.evaluate(() => JSON.parse(localStorage.getItem("dune-rush:v1:ghost") || "null"));
check("time trial saves ghost after first lap", ghost && ghost.frames.length > 300, ghost ? `${ghost.lapTime.toFixed(2)}s, ${ghost.frames.length / 7} frames` : "none");
await run(page, 12);
const tt = await snap(page);
check("ghost visible and delta shown on lap 2", (await page.evaluate(() => window.__dune.ghostCar?.root.visible)) && tt.delta !== null, "delta " + tt.delta);
await shot(page, "time-trial");

// free drive
await page.evaluate(() => { window.__dune.toMenu(); window.__dune.start("free"); });
await page.keyboard.down("KeyW"); await run(page, 4, false); await page.keyboard.up("KeyW");
const fd = await snap(page);
check("free drive: immediate control, no timer HUD, one car", fd.state === "racing" && fd.speed > 40 && fd.total === 1, fd.speed + " km/h");
check("no console errors on desktop", errors.length === 0, errors.slice(0, 4).join(" | "));
await context.close();

// offline reload through the service worker
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const p = await ctx.newPage();
  await boot(p);
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await p.evaluate(() => window.__dune.applySettings({ number: 55 }));
  await p.waitForTimeout(800);
  await ctx.setOffline(true);
  await p.reload();
  await p.waitForFunction(() => window.__dune && window.__dune.state === "menu", null, { timeout: 120000 });
  const ok = await p.evaluate(() => { const g = window.__dune; g.manual = true; g.audio.unlock(); return g.settings.number === 55; });
  check("offline reload reaches menu with saved preferences", ok);
  await p.evaluate(() => { window.__dune.applySettings({ laps: 1, quality: "low" }); window.__dune.start("quick"); window.__dune.skipIntro(); });
  for (let i = 0; i < 30 && (await state(p)) !== "results"; i++) await run(p, 6);
  check("offline race completes", (await state(p)) === "results");
  await ctx.close();
}

// mobile: real multitouch through CDP
for (const [w, h] of [[844, 390], [800, 360], [915, 412]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await boot(p);
  await shot(p, `mobile-menu-${w}x${h}`);
  const fits = await p.evaluate(() => [...document.querySelectorAll('[data-testid^="menu-"]')].every((b) => { const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth; }));
  check(`${w}x${h} main menu buttons fit`, fits);
  await p.evaluate(() => { window.__dune.start("quick"); window.__dune.skipIntro(); window.__dune.debugAdvance(5, false); });
  const cdp = await ctx.newCDPSession(p);
  const center = async (id) => { const b = await p.locator(`[data-testid="${id}"]`).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  const gas = await center("touch-throttle"), nitro = await center("touch-nitro"), pad = await center("touch-steer");
  const pts = [{ x: pad.x, y: pad.y, id: 1 }, { x: gas.x, y: gas.y, id: 2 }, { x: nitro.x, y: nitro.y, id: 3 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pts[0]] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pts.slice(0, 2) });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pts });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...pts[0], x: pad.x + 50 }, pts[1], pts[2]] });
  await p.waitForTimeout(100);
  await run(p, 0.6, false);
  const c = await p.evaluate(() => ({ ...window.__dune.sim.player.v.controls }));
  check(`${w}x${h} multitouch steer + gas + nitro together`, c.steer > 0.4 && c.throttle === 1 && c.nitro, JSON.stringify(c));
  await shot(p, `mobile-race-${w}x${h}`);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await p.waitForTimeout(100); await run(p, 0.2, false);
  const c2 = await p.evaluate(() => ({ ...window.__dune.sim.player.v.controls }));
  check(`${w}x${h} controls release cleanly`, c2.throttle === 0 && !c2.nitro && Math.abs(c2.steer) < 0.3, JSON.stringify(c2));
  if (w === 844) {
    await p.setViewportSize({ width: 390, height: 844 });
    await p.waitForTimeout(500);
    check("portrait pauses and prompts to rotate", (await state(p)) === "paused" && (await p.locator("text=ROTATE TO LANDSCAPE").isVisible()));
    await shot(p, "mobile-portrait-prompt");
    await p.evaluate(() => window.__dune.toMenu());
    await shot(p, "mobile-portrait-menu");
  }
  check(`${w}x${h} no page errors`, errs.length === 0, errs.join("|"));
  await ctx.close();
}
for (const [w, h] of [[1920, 1080], [1366, 768]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  const p = await ctx.newPage();
  await boot(p);
  await p.evaluate(() => { window.__dune.applySettings({ quality: "ultra", laps: 3 }); window.__dune.start("quick"); window.__dune.skipIntro(); window.__dune.debugAdvance(9); });
  await shot(p, `desktop-${w}x${h}-ultra`);
  check(`${w}x${h} ultra renders`, (await state(p)) === "racing");
  await ctx.close();
}
writeFileSync("docs/e2e-results.json", JSON.stringify(results, null, 1));
console.log(results.filter((r) => r.ok).length, "/", results.length, "passed");
await browser.close(); server.close();
