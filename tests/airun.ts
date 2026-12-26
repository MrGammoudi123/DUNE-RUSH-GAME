import { RaceSim } from "../src/race/sim";
import { getTrack } from "../src/track/track";
const t0 = Date.now();
const tr = getTrack();
console.log("track len", tr.length, "grid", tr.nx, tr.nz, "build ms", Date.now() - t0, "ramps", tr.ramps.map(r=>r.s|0), "water", tr.waterStart, tr.waterEnd);
const diff = (process.argv[2] ?? "pro") as any;
const sim = new RaceSim({ mode: "quick", laps: 1, difficulty: diff, seed: 1, autopilot: true });
let top = 0; let i = 0;
const stats: Record<string, number> = {};
while (sim.racers.some(r => !r.finished) && sim.time < 200) {
  sim.step(1 / 120); i++;
  for (const e of sim.events) { stats[e.type] = (stats[e.type] ?? 0) + 1; if (e.type==="reset") console.log("reset", sim.racers[e.car].name, (sim.racers[e.car].v.near.s)|0, sim.time.toFixed(1)); }
  sim.events.length = 0;
  for (const r of sim.racers) top = Math.max(top, r.v.speed * 3.6);
  if (i % 1200 === 0) console.log(sim.time.toFixed(0), sim.racers.map(r => `${r.name}:${r.dist|0}/${(r.v.speed*3.6)|0}/${r.v.near.lat.toFixed(0)}`).join(" "));
}
console.log(sim.classification().map(r => `${r.position} ${r.name} ${r.lapTimes.map(x=>x.toFixed(1))} res${r.resets} col${r.collisions} ov${r.overtakes}`));
console.log("top", top|0, stats, "wall ms", Date.now() - t0);
