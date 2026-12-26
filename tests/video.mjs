// Frame-stepped gameplay capture: the simulation advances exactly 1/15 s per frame,
// so the video plays at true game speed even though software rendering is slow.
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import { serve, open, boot } from "./browser.mjs";
const server = await serve();
const { browser, page } = await open({ viewport: { width: 640, height: 360 } });
await boot(page);
await page.evaluate(() => { const g = window.__dune; g.applySettings({ quality: "medium", muted: true, laps: 1 }); g.start("quick"); g.skipIntro(); g.debugAdvance(2.2); });
const root = homedir() + "/.cache/ms-playwright";
const ff = root + "/" + readdirSync(root).find((d) => d.startsWith("ffmpeg")) + "/ffmpeg-linux";
const enc = spawn(ff, ["-y", "-f", "image2pipe", "-c:v", "mjpeg", "-r", "15", "-i", "pipe:0", "-c:v", "vp8", "-b:v", "1400k", "docs/gameplay.webm"], { stdio: ["pipe", "ignore", "ignore"] });
const frames = Number(process.argv[2] ?? 180);
for (let i = 0; i < frames; i++) {
  await page.evaluate(() => { const g = window.__dune; g.tick(1 / 30); g.debugAdvance(1 / 30 - 1e-4); g.renderFrame(); });
  enc.stdin.write(await page.screenshot({ type: "jpeg", quality: 85, timeout: 150000 }));
}
enc.stdin.end();
await new Promise((r) => enc.on("close", r));
console.log("frames", frames);
await browser.close(); server.close();
