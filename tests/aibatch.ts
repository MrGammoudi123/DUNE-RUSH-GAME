import { writeFileSync } from "node:fs";
import { RaceSim } from "../src/race/sim";
import type { Difficulty } from "../src/config";
const rows: any[] = [];
const N = Number(process.argv[2] ?? 8);
for (const diff of ["rookie", "pro", "expert"] as Difficulty[]) {
  for (let seed = 1; seed <= N; seed++) {
    const sim = new RaceSim({ mode: "quick", laps: 3, difficulty: diff, seed, autopilot: true });
    let departures = 0, posChanges = 0, i = 0;
    const off = sim.racers.map(() => false), pos = sim.racers.map(r => r.position);
    const resetsAt: number[] = [];
    while (sim.racers.some(r => !r.finished) && sim.time < 420) {
      sim.step(1 / 120); i++;
      for (const e of sim.events) if (e.type === "reset") resetsAt.push(sim.racers[e.car].v.near.s | 0);
      sim.events.length = 0;
      if (i % 30 === 0) sim.racers.forEach((r, k) => {
        const o = Math.abs(r.v.near.lat) > sim.track.sampleAt(r.v.near.s).hw + 1.5;
        if (o && !off[k]) departures++;
        off[k] = o;
        if (sim.time > 5 && r.position !== pos[k]) posChanges++;
        pos[k] = r.position;
      });
    }
    const laps = sim.racers.flatMap(r => r.lapTimes);
    rows.push({
      diff, seed, finished: sim.racers.filter(r => r.finished).length,
      best: Math.min(...laps), avg: laps.reduce((a, b) => a + b, 0) / laps.length,
      winner: sim.classification()[0].name,
      spread: Math.max(...sim.racers.map(r => r.finishTime)) - Math.min(...sim.racers.map(r => r.finishTime)),
      overtakes: sim.racers.reduce((a, r) => a + r.overtakes, 0),
      aiOvertakes: sim.racers.filter(r => !r.isPlayer).reduce((a, r) => a + r.overtakes, 0),
      collisions: sim.racers.reduce((a, r) => a + r.collisions, 0) / 2,
      resets: sim.racers.reduce((a, r) => a + r.resets, 0),
      reverses: sim.racers.reduce((a, r) => a + (r.ai?.recoveries ?? 0), 0),
      departures, posChanges, resetsAt,
    });
    const r = rows[rows.length - 1];
    console.log(diff, seed, "fin", r.finished, "best", r.best.toFixed(1), "avg", r.avg.toFixed(1), r.winner, "spread", r.spread.toFixed(1), "ov", r.overtakes, "col", r.collisions, "res", r.resets, "rev", r.reverses, "off", r.departures, resetsAt.join(","));
  }
}
writeFileSync("docs/ai-race-results.json", JSON.stringify(rows, null, 1));
