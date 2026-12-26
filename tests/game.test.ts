import { describe, expect, it } from "vitest";
import { PHYSICS } from "../src/config";
import { FixedStepper } from "../src/core/stepper";
import { collideCars, Vehicle } from "../src/physics/vehicle";
import { COUNTDOWN, RaceSim } from "../src/race/sim";
import { CHECKPOINTS, getTrack, Track } from "../src/track/track";

const DT = PHYSICS.step;
/** Infinite flat proving ground with the real surface model, for controlled measurements. */
function flat(surface: "compact" | "loose" | "water" = "compact"): Track {
  const sample = { x: 0, z: 0, y: 0, tx: 0, tz: 1, hw: 1e6, sector: 1, curv: 0, bank: 0, run: 1e6, line: 0, speed: 60 };
  return {
    samples: [sample], length: 1e6, height: () => 0,
    normal: (_x: number, _z: number, o: { x: number; y: number; z: number }) => Object.assign(o, { x: 0, y: 1, z: 0 }),
    nearest: (_x: number, z: number, _h: number, o: { i: number; s: number; lat: number }) => Object.assign(o, { i: 0, s: z, lat: 0 }),
    surface: () => surface, sampleAt: () => sample, point: (s: number, lat: number, o: { x: number; z: number }) => Object.assign(o, { x: -lat, z: s }),
  } as unknown as Track;
}
function car(surface?: "compact" | "loose" | "water") {
  const v = new Vehicle(flat(surface));
  v.place(0, 0);
  v.nitro = 0;
  return v;
}
function run(v: Vehicle, seconds: number, c: Partial<Vehicle["controls"]> = {}, each?: () => void) {
  Object.assign(v.controls, { steer: 0, throttle: 0, brake: 0, handbrake: false, nitro: false }, c);
  for (let i = 0; i < seconds / DT; i++) { v.step(DT); each?.(); }
}
const kmh = (v: Vehicle) => v.speed * 3.6;

describe("vehicle physics", () => {
  it("rests without drifting or jittering", () => {
    const v = car();
    run(v, 6);
    expect(v.speed).toBeLessThan(0.05);
    expect(Math.hypot(v.pos.x, v.pos.z)).toBeLessThan(0.2);
    expect(v.grounded).toBe(4);
  });
  it("accelerates, reaches a believable top speed and nitro goes faster", () => {
    const v = car();
    let t = 0, to100 = 0;
    run(v, 30, { throttle: 1 }, () => { t += DT; if (!to100 && kmh(v) >= 100) to100 = t; });
    const top = kmh(v);
    v.nitro = 1;
    run(v, 4, { throttle: 1, nitro: true });
    console.log(`0-100 ${to100.toFixed(2)}s, top ${top.toFixed(0)} km/h, nitro ${kmh(v).toFixed(0)} km/h`);
    expect(to100).toBeGreaterThan(2);
    expect(to100).toBeLessThan(6);
    expect(top).toBeGreaterThan(165);
    expect(top).toBeLessThan(215);
    expect(kmh(v)).toBeGreaterThan(top + 8);
  });
  it("brakes from 100 km/h in a short distance, then reverses", () => {
    const v = car();
    run(v, 12, { throttle: 1 }, () => { if (kmh(v) >= 100) v.controls.throttle = 0; });
    v.vel.set(0, v.vel.y, 100 / 3.6);
    const z = v.pos.z;
    let dist = 0;
    run(v, 4, { brake: 1 }, () => { if (!dist && v.forwardSpeed < 0.5) dist = v.pos.z - z; });
    console.log(`100-0 braking ${dist.toFixed(1)} m`);
    expect(dist).toBeGreaterThan(20);
    expect(dist).toBeLessThan(60);
    run(v, 3, { brake: 1 });
    expect(v.forwardSpeed).toBeLessThan(-3);
    expect(v.gear).toBe(-1);
  });
  it("steers both ways and stays upright", () => {
    for (const steer of [1, -1]) {
      const v = car();
      run(v, 4, { throttle: 1 });
      run(v, 3, { throttle: 0.6, steer });
      expect(Math.sign(v.angVel.y)).toBe(-steer);
      expect(1 - 2 * (v.quat.x ** 2 + v.quat.z ** 2)).toBeGreaterThan(0.93);
    }
  });
  it("drifts on the handbrake, earns nitro and recovers", () => {
    const v = car();
    run(v, 6, { throttle: 1 });
    let max = 0, drifted = false;
    run(v, 1.2, { throttle: 0.8, steer: 0.8, handbrake: true }, () => { max = Math.max(max, Math.abs(v.slipAngle)); drifted ||= v.drifting; });
    expect(drifted).toBe(true);
    expect(max).toBeGreaterThan(0.17);
    expect(max).toBeLessThan(1.25);
    expect(v.nitro).toBeGreaterThan(0.03);
    run(v, 3, { throttle: 0.5 });
    expect(Math.abs(v.slipAngle)).toBeLessThan(0.08);
  });
  it("awards no drift for stationary spinning", () => {
    const v = car();
    run(v, 3, { throttle: 1, steer: 1, brake: 1, handbrake: true });
    expect(v.totalDrift).toBe(0);
  });
  it("lands a fall without bouncing away or flipping", () => {
    const v = car();
    v.pos.y += 4;
    v.vel.z = 30;
    let maxUp = 0, landed = false;
    run(v, 3, {}, () => { if (v.grounded === 4) landed = true; if (landed) maxUp = Math.max(maxUp, v.vel.y); });
    expect(landed).toBe(true);
    expect(maxUp).toBeLessThan(3);
    expect(v.pos.y).toBeLessThan(1.4);
    expect(v.events.some((e) => e.type === "land")).toBe(true);
  });
  it("sand and water resist more than compact ground", () => {
    const speeds = (["compact", "loose", "water"] as const).map((s) => { const v = car(s); run(v, 8, { throttle: 1 }); return kmh(v); });
    expect(speeds[0]).toBeGreaterThan(speeds[1]);
    expect(speeds[1]).toBeGreaterThan(speeds[2]);
  });
  it("cars collide without tunnelling or launching", () => {
    const a = car(), b = car();
    b.pos.z = 14;
    a.vel.z = 40;
    let min = 1e9, hit = 0;
    for (let i = 0; i < 2 / DT; i++) {
      a.step(DT); b.step(DT);
      hit = Math.max(hit, collideCars(a, b));
      min = Math.min(min, b.pos.z - a.pos.z);
    }
    expect(hit).toBeGreaterThan(5);
    expect(min).toBeGreaterThan(2);
    expect(b.pos.z).toBeGreaterThan(a.pos.z);
    expect(Math.max(a.pos.y, b.pos.y)).toBeLessThan(2.5);
  });
  it("gives the same result at 30, 60 and 144 fps", () => {
    const at = (fps: number) => {
      const v = car(), stepper = new FixedStepper(DT);
      let steps = 0;
      for (let i = 0; i < fps * 5; i++)
        stepper.advance(1 / fps, (h) => { if (steps < 600) { Object.assign(v.controls, { throttle: 1, steer: steps > 300 ? 0.5 : 0 }); v.step(h); } steps++; });
      return { steps, p: v.pos.toArray() };
    };
    const [a, b, c] = [at(30), at(60), at(144)];
    expect(Math.abs(a.steps - c.steps)).toBeLessThanOrEqual(1);
    expect(b.p).toEqual(a.p);
    expect(c.p).toEqual(a.p);
  });
});

const race = (mode: "quick" | "elimination" | "timetrial" = "quick", laps = 1) => new RaceSim({ mode, laps, difficulty: "pro", seed: 5 });
const step = (s: RaceSim, seconds: number) => { for (let i = 0; i < seconds / DT; i++) s.step(DT); };
/** Moves a car along the circuit in small increments, as real driving would. */
function slide(sim: RaceSim, metres: number, inc = 4) {
  const r = sim.player;
  for (let moved = 0; moved < Math.abs(metres); moved += inc) {
    const s = r.v.near.s + Math.sign(metres) * inc;
    r.v.place(((s % sim.track.length) + sim.track.length) % sim.track.length, 0);
    sim.step(DT);
  }
}

describe("circuit", () => {
  const t = getTrack();
  it("is 2.5–4 km, closed and free of vertical steps on the road", () => {
    expect(t.length).toBeGreaterThan(2500);
    expect(t.length).toBeLessThan(4000);
    for (let s = 0; s < t.length; s += 1) {
      const a = t.point(s, 0, { x: 0, z: 0 }), b = t.point(s + 1, 0, { x: 0, z: 0 });
      expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(1.3);
      expect(Math.abs(t.height(a.x, a.z) - t.height(b.x, b.z))).toBeLessThan(0.75);
    }
  });
  it("has seven sectors, a water crossing and three jumps", () => {
    expect(new Set(t.samples.map((s) => s.sector)).size).toBe(7);
    expect(t.waterEnd - t.waterStart).toBeGreaterThan(80);
    expect(t.ramps.length).toBe(3);
  });
});

describe("race rules", () => {
  it("holds the field during the countdown", () => {
    const s = race();
    s.playerControls = { steer: 1, throttle: 1, brake: 0, handbrake: false, nitro: true };
    const start = s.racers.map((r) => r.v.pos.clone());
    step(s, COUNTDOWN - 0.1);
    s.racers.forEach((r, i) => expect(r.v.pos.distanceTo(start[i])).toBeLessThan(0.001));
    step(s, 2);
    expect(s.state).toBe("racing");
    expect(s.player.v.speed).toBeGreaterThan(3);
  });
  it("counts checkpoints and laps only in order; reversing earns nothing", () => {
    const s = race("timetrial", 2);
    step(s, COUNTDOWN + 0.1);
    slide(s, -120);
    expect(s.player.checkpoints).toBe(0);
    slide(s, 120);
    expect(s.player.lap).toBe(0);
    slide(s, s.track.length + 30);
    expect(s.player.lap).toBe(1);
    const cp = s.player.checkpoints;
    slide(s, -200);
    slide(s, 200);
    expect(s.player.checkpoints).toBe(cp);
    slide(s, s.track.length);
    expect(s.player.finished).toBe(true);
    expect(s.state).toBe("finished");
    expect(s.player.lapTimes.length).toBe(2);
  });
  it("ignores teleport shortcuts", () => {
    const s = race("timetrial");
    step(s, COUNTDOWN + 0.1);
    s.player.v.place(s.track.length * 0.9, 0);
    step(s, 0.2);
    slide(s, s.track.length * 0.12);
    expect(s.player.lap).toBe(0);
    expect(s.player.checkpoints).toBeLessThan(CHECKPOINTS / 4);
  });
  it("interpolates close finishes and ranks by time", () => {
    const s = race();
    step(s, COUNTDOWN + 0.1);
    const [a, b] = s.racers;
    for (const [r, over] of [[a, 0.2], [b, 0.9]] as const) {
      r.ai = null;
      r.checkpoints = CHECKPOINTS - 1;
      r.v.place(s.track.length - 0.5, r === a ? -4 : 4);
      r.dist = s.track.length - 0.5;
      r.v.vel.set(s.track.samples[0].tx * (30 + over * 10), 0, s.track.samples[0].tz * (30 + over * 10));
    }
    step(s, 0.1);
    expect(a.finished && b.finished).toBe(true);
    expect(a.finishTime).not.toBe(b.finishTime);
    expect(b.finishTime).toBeLessThan(a.finishTime);
    expect(b.position).toBeLessThan(a.position);
  });
  it("eliminates the last-placed car on schedule until one remains", () => {
    const s = race("elimination");
    s.racers.forEach((r) => (r.ai = r.ai ?? null));
    step(s, COUNTDOWN + 47);
    expect(s.racers.filter((r) => r.eliminated).length).toBe(0);
    step(s, 2);
    const out = s.racers.filter((r) => r.eliminated);
    expect(out.length).toBe(1);
    expect(out[0].position).toBe(6);
    step(s, 120);
    expect(s.racers.filter((r) => !r.eliminated).length).toBe(1);
    expect(s.state).toBe("finished");
  });
  it("records a ghost that plays back", () => {
    const s = race("timetrial", 2);
    step(s, COUNTDOWN + 0.1);
    for (let k = 0; k < 40; k++) { slide(s, s.track.length / 39); step(s, 0.1); }
    expect(s.bestGhost).not.toBeNull();
    const pos = s.player.v.pos.clone(), quat = s.player.v.quat.clone();
    expect(s.ghostPose(1, pos, quat)).toBe(true);
  });
  it("reset costs time, cannot be spammed and never advances progress", () => {
    const s = race();
    expect(s.reset(s.player.id)).toBe(false);
    step(s, COUNTDOWN + 3);
    const before = s.player.dist;
    expect(s.reset(s.player.id)).toBe(true);
    expect(s.reset(s.player.id)).toBe(false);
    expect(s.player.dist).toBeLessThanOrEqual(before + 1e-6);
    expect(s.player.freeze).toBeGreaterThan(1);
  });
});
