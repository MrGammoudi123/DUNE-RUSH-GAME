import { Quaternion, Vector3 } from "three";
import { AIDriver } from "../ai/driver";
import { LIVERIES, PHYSICS, RIVALS, type Difficulty, type DriverProfile } from "../config";
import { collideCars, noControls, Vehicle, type Controls } from "../physics/vehicle";
import { CHECKPOINTS, getTrack, Track } from "../track/track";
import { clamp, mod, rng } from "../utils/math";

export type Mode = "quick" | "timetrial" | "elimination" | "free";
export interface RaceOptions {
  mode: Mode;
  laps: number;
  difficulty: Difficulty;
  seed: number;
  playerColor?: number;
  playerAccent?: number;
  playerNumber?: number;
  autopilot?: boolean; // AI drives the player (tests, menu demo)
}

export interface Racer {
  id: number;
  name: string;
  isPlayer: boolean;
  color: number;
  accent: number;
  number: number;
  v: Vehicle;
  ai: AIDriver | null;
  dist: number; // cumulative signed distance from the start line
  checkpoints: number;
  lap: number; // laps completed
  lapStart: number;
  lapTimes: number[];
  bestLap: number;
  lapValid: boolean;
  finished: boolean;
  finishTime: number;
  eliminated: boolean;
  eliminatedAt: number;
  position: number;
  overtakes: number;
  resets: number;
  resetCooldown: number;
  freeze: number;
  slipstream: number;
  collisions: number;
  offTrack: number;
  wrongWay: number;
}

export interface RaceEvent { type: string; car: number; value: number; point?: Vector3 }
export interface Ghost { lapTime: number; frames: number[]; splits: number[]; number: number }

export const COUNTDOWN = 4;
const SPLIT = 20;
const ELIM_FIRST = 48, ELIM_EVERY = 28;

export class RaceSim {
  track: Track;
  racers: Racer[] = [];
  time = 0; // race clock, negative during countdown
  state: "countdown" | "racing" | "finished" = "countdown";
  events: RaceEvent[] = [];
  nextElimination = ELIM_FIRST;
  playerControls: Controls = noControls();
  bestGhost: Ghost | null = null;
  ghostFrames: number[] = [];
  private splits: number[] = [];
  private ghostClock = 0;
  delta = NaN;
  sectorTimes: number[] = [];
  private sectorMark = 0;
  private order: number[] = [];
  private passClock = 0;

  constructor(public options: RaceOptions) {
    this.track = getTrack();
    const random = rng(options.seed * 7919 + 17);
    const solo = options.mode === "timetrial" || options.mode === "free";
    const color = options.playerColor ?? LIVERIES[0].color;
    const roster: (DriverProfile | null)[] = solo ? [null] : [...RIVALS];
    if (!solo) {
      // shuffle grid slots, player starts fifth
      for (let i = roster.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [roster[i], roster[j]] = [roster[j], roster[i]];
      }
      roster.splice(4, 0, null);
    }
    roster.forEach((profile, slot) => {
      const id = this.racers.length;
      const isPlayer = !profile;
      const v = new Vehicle(this.track);
      const s = this.track.length - 9 - slot * 6.5 + (solo ? 3 : 0);
      v.place(s, solo ? 0 : slot % 2 ? 3.6 : -3.6);
      const ai = profile
        ? new AIDriver(profile, options.difficulty, options.seed * 31 + slot)
        : options.autopilot
          ? new AIDriver(RIVALS[1], options.difficulty, options.seed * 31 + 99)
          : null;
      const dist = s - this.track.length;
      this.racers.push({
        id, name: profile?.name ?? "YOU", isPlayer, color: profile?.color ?? color, accent: profile?.accent ?? options.playerAccent ?? LIVERIES[0].accent,
        number: profile?.number ?? options.playerNumber ?? 21, v, ai, dist, checkpoints: 0, lap: 0, lapStart: 0, lapTimes: [], bestLap: Infinity,
        lapValid: true, finished: false, finishTime: 0, eliminated: false, eliminatedAt: 0, position: slot + 1, overtakes: 0, resets: 0,
        resetCooldown: 0, freeze: 0, slipstream: 0, collisions: 0, offTrack: 0, wrongWay: 0,
      });
    });
    this.time = options.mode === "free" ? 0 : -COUNTDOWN;
    if (options.mode === "free") this.state = "racing";
    this.order = this.racers.map((r) => r.id);
  }

  get player() { return this.racers.find((r) => r.isPlayer)!; }
  get laps() { return this.options.mode === "elimination" || this.options.mode === "free" ? 99 : this.options.laps; }

  step(dt: number) {
    const track = this.track;
    const L = track.length;
    const prevTime = this.time;
    this.time += dt;
    if (this.state === "countdown") {
      const before = Math.ceil(-prevTime), now = Math.ceil(-this.time);
      if (before !== now && now <= 3 && now > 0) this.events.push({ type: "beep", car: 0, value: now });
      if (this.time >= 0) {
        this.state = "racing";
        this.events.push({ type: "go", car: 0, value: 0 });
        for (const r of this.racers) r.lapStart = 0;
      }
    }
    const holding = this.state === "countdown";
    const active = this.racers.map((r) => ({ v: r.v, dist: r.dist, active: !r.eliminated && !r.finished }));

    for (const r of this.racers) {
      const v = r.v;
      if (r.eliminated) continue;
      r.resetCooldown = Math.max(0, r.resetCooldown - dt);
      r.freeze = Math.max(0, r.freeze - dt);
      if (r.isPlayer && !r.ai) Object.assign(v.controls, this.playerControls);
      else if (r.ai) {
        r.ai.update(dt, v, r.dist, active);
        if (r.ai.needsReset && !holding) {
          r.ai.needsReset = false;
          r.resetCooldown = 0;
          this.reset(r.id);
        }
      }
      if (r.finished) {
        if (!r.ai) r.ai = new AIDriver(RIVALS[1], "rookie", 5);
        v.controls.throttle = Math.min(v.controls.throttle, v.forwardSpeed > 22 ? 0 : 0.5);
        v.controls.nitro = false;
      }
      if (holding) {
        if (r.ai) r.ai.stuck = 0;
        // revving is allowed, movement is not
        const throttle = v.controls.throttle;
        v.rpm += (1100 + (r.isPlayer ? throttle : 0.3 + 0.3 * Math.sin(this.time * 9 + r.id)) * 5000 - v.rpm) * dt * 8;
        v.prevPos.copy(v.pos);
        v.prevQuat.copy(v.quat);
        continue;
      }
      if (r.freeze > 0) {
        v.controls.throttle = 0;
        v.controls.nitro = false;
        v.controls.brake = 0;
        v.vel.x *= 0.9;
        v.vel.z *= 0.9;
      }
      // slipstream
      let tow = false;
      for (const o of this.racers) {
        if (o === r || o.eliminated || v.speed < 24) continue;
        const dx = o.v.pos.x - v.pos.x, dz = o.v.pos.z - v.pos.z;
        const d = Math.hypot(dx, dz);
        if (d > 4 && d < 24 && (dx * v.vel.x + dz * v.vel.z) / (d * v.speed) > 0.965) tow = true;
      }
      r.slipstream = tow ? Math.min(1, r.slipstream + dt * 1.5) : Math.max(0, r.slipstream - dt * 2);
      v.drag = 1 - r.slipstream * 0.42;
      if (r.slipstream > 0.6) v.nitro = Math.min(1, v.nitro + dt * 0.06);
      v.step(dt);
    }

    if (!holding)
      for (let i = 0; i < this.racers.length; i++)
        for (let j = i + 1; j < this.racers.length; j++) {
          const a = this.racers[i], b = this.racers[j];
          if (a.eliminated || b.eliminated || a.finished || b.finished) continue;
          const hit = collideCars(a.v, b.v);
          if (hit > 2.5 && a.v.impactTimer <= 0) {
            a.v.impactTimer = b.v.impactTimer = 0.35;
            a.collisions++;
            b.collisions++;
            const point = a.v.pos.clone().lerp(b.v.pos, 0.5);
            this.events.push({ type: "impact", car: a.id, value: hit / 12, point });
            this.events.push({ type: "impact", car: b.id, value: hit / 12, point });
          }
        }

    for (const r of this.racers) this.progress(r, dt, L);
    this.rank(dt);
    if (this.options.mode === "elimination" && this.state === "racing") this.eliminate();
    if (this.options.mode === "timetrial" && this.state === "racing") this.ghost(dt);
  }

  private progress(r: Racer, dt: number, L: number) {
    const v = r.v;
    for (const e of v.events) {
      this.events.push({ type: e.type, car: r.id, value: e.value, point: e.point });
      if (e.type === "land" && e.value > 0.5) {
        const up = new Vector3(0, 1, 0).applyQuaternion(v.quat);
        if (up.y > 0.93 && Math.abs(v.slipAngle) < 0.2) {
          v.nitro = Math.min(1, v.nitro + 0.15);
          this.events.push({ type: "cleanland", car: r.id, value: e.value });
        }
      }
    }
    v.events.length = 0;
    if (r.eliminated) return;
    const s = v.near.s;
    const prev = r.dist;
    let ds = s - mod(prev, L);
    if (ds > L / 2) ds -= L;
    if (ds < -L / 2) ds += L;
    if (Math.abs(ds) < 25) r.dist += ds;
    const smp = this.track.samples[v.near.i];
    const fx = 2 * (v.quat.x * v.quat.z + v.quat.w * v.quat.y), fz = 1 - 2 * (v.quat.x ** 2 + v.quat.y ** 2);
    r.wrongWay = fx * smp.tx + fz * smp.tz < -0.25 && v.speed > 4 ? r.wrongWay + dt : 0;
    if (Math.abs(v.near.lat) > smp.hw + 3.5) {
      r.offTrack += dt;
      if (r.offTrack > 1.2) r.lapValid = false;
    } else r.offTrack = 0;
    if (this.state === "countdown" || r.finished || this.options.mode === "free") return;

    const step = L / CHECKPOINTS;
    const next = (r.checkpoints + 1) * step;
    if (prev < next && r.dist >= next) {
      r.checkpoints++;
      const at = this.time - dt * clamp((r.dist - next) / Math.max(1e-6, r.dist - prev), 0, 1);
      if (r.checkpoints % CHECKPOINTS === 0) {
        r.lap++;
        const t = at - r.lapStart;
        r.lapStart = at;
        r.lapTimes.push(t);
        const valid = r.lapValid;
        if (valid) r.bestLap = Math.min(r.bestLap, t);
        this.events.push({ type: "lap", car: r.id, value: t });
        if (r.isPlayer && this.options.mode === "timetrial") this.finishGhostLap(t, valid);
        r.lapValid = true;
        if (r.lap >= this.laps) {
          r.finished = true;
          r.finishTime = at;
          this.events.push({ type: "finish", car: r.id, value: at });
          if (r.isPlayer) this.state = "finished";
        }
      } else if (r.isPlayer) this.events.push({ type: "checkpoint", car: r.id, value: r.checkpoints % CHECKPOINTS });
      if (r.isPlayer && r.checkpoints % (CHECKPOINTS / 3) === 0) {
        if (this.sectorTimes.length === 3) this.sectorTimes = [];
        this.sectorTimes.push(at - this.sectorMark);
        this.sectorMark = at;
      }
    }
  }

  /** Progress-based classification; validated distance cannot exceed the next checkpoint. */
  progressOf(r: Racer) {
    if (this.options.mode === "free") return r.dist;
    const step = this.track.length / CHECKPOINTS;
    return Math.min(r.dist, (r.checkpoints + 1) * step);
  }

  private rank(dt: number) {
    const sorted = [...this.racers].sort((a, b) => {
      if (a.eliminated !== b.eliminated) return a.eliminated ? 1 : -1;
      if (a.eliminated) return b.eliminatedAt - a.eliminatedAt;
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      if (a.finished) return a.finishTime - b.finishTime;
      return this.progressOf(b) - this.progressOf(a);
    });
    sorted.forEach((r, i) => (r.position = i + 1));
    // overtakes are only counted once an order change has settled
    this.passClock += dt;
    if (this.passClock < 0.5 || this.time < 3) {
      if (this.time < 3) this.order = sorted.map((r) => r.id);
      return;
    }
    this.passClock = 0;
    for (const r of sorted) {
      const was = this.order.indexOf(r.id) + 1;
      if (was > r.position && !r.finished && !r.eliminated) {
        const passed = this.racers[this.order[r.position - 1]];
        const gap = Math.abs(r.dist - passed.dist);
        if (passed !== r && gap < 30 && !passed.finished && !passed.eliminated) {
          r.overtakes++;
          const clean = r.v.impactTimer <= 0;
          if (clean) r.v.nitro = Math.min(1, r.v.nitro + 0.12);
          this.events.push({ type: "overtake", car: r.id, value: r.position });
        }
      }
    }
    this.order = sorted.map((r) => r.id);
  }

  private eliminate() {
    if (this.time < this.nextElimination) return;
    const alive = this.racers.filter((r) => !r.eliminated);
    if (alive.length <= 1) return;
    const last = alive.reduce((a, b) => (a.position > b.position ? a : b));
    last.eliminated = true;
    last.eliminatedAt = this.time;
    this.events.push({ type: "eliminated", car: last.id, value: alive.length });
    this.nextElimination += ELIM_EVERY;
    if (alive.length === 2) {
      const winner = alive.find((r) => r !== last)!;
      winner.finished = true;
      winner.finishTime = this.time;
      this.state = "finished";
      this.events.push({ type: "finish", car: winner.id, value: this.time });
    }
  }

  private ghost(dt: number) {
    const r = this.player;
    this.ghostClock += dt;
    if (this.ghostClock >= 0.1) {
      this.ghostClock -= 0.1;
      const v = r.v;
      const q = (n: number) => Math.round(n * 1000) / 1000;
      this.ghostFrames.push(q(v.pos.x), q(v.pos.y), q(v.pos.z), q(v.quat.x), q(v.quat.y), q(v.quat.z), q(v.quat.w));
    }
    const into = r.dist - r.lap * this.track.length;
    if (into >= 0) {
      const b = Math.floor(into / SPLIT);
      if (this.splits[b] === undefined) {
        this.splits[b] = this.time - r.lapStart;
        if (this.bestGhost?.splits[b] !== undefined) this.delta = this.splits[b] - this.bestGhost.splits[b];
      }
    }
  }

  private finishGhostLap(time: number, valid: boolean) {
    if (valid && (!this.bestGhost || time < this.bestGhost.lapTime)) {
      this.bestGhost = { lapTime: time, frames: this.ghostFrames, splits: this.splits, number: this.player.number };
      this.events.push({ type: "record", car: 0, value: time });
    }
    this.ghostFrames = [];
    this.splits = [];
  }

  ghostPose(t: number, pos: Vector3, quat: Quaternion) {
    const f = this.bestGhost?.frames;
    if (!f || t < 0) return false;
    const i = Math.floor(t * 10);
    const n = f.length / 7;
    if (i >= n - 1) return false;
    const k = t * 10 - i, a = i * 7, b = a + 7;
    pos.set(f[a], f[a + 1], f[a + 2]).lerp(new Vector3(f[b], f[b + 1], f[b + 2]), k);
    quat.set(f[a + 3], f[a + 4], f[a + 5], f[a + 6]).slerp(new Quaternion(f[b + 3], f[b + 4], f[b + 5], f[b + 6]), k);
    return true;
  }

  /** Restore to a safe recent position. Costs time and nitro; cannot be spammed. */
  reset(id: number) {
    const r = this.racers[id];
    if (r.resetCooldown > 0 || r.eliminated || this.state === "countdown") return false;
    const L = this.track.length;
    // never reset ahead of validated progress
    const step = L / CHECKPOINTS;
    let dist = r.dist;
    if (this.options.mode !== "free") dist = clamp(r.dist, r.checkpoints * step - 4, (r.checkpoints + 1) * step - 2);
    if (r.checkpoints === 0 && r.dist < 0) dist = r.dist;
    let s = mod(dist, L);
    // never respawn inside the ramp run-up with no speed
    const ramp = this.track.ramps[0];
    let dr = s - ramp.s;
    if (dr > -35 && dr < 12) { dist -= dr + 35; s = mod(dist, L); }
    let lat = 0;
    for (const cand of [0, -4, 4]) {
      const p = this.track.point(s, cand, { x: 0, z: 0 });
      if (this.racers.every((o) => o === r || Math.hypot(o.v.pos.x - p.x, o.v.pos.z - p.z) > 4.5)) { lat = cand; break; }
    }
    r.v.place(s, lat);
    r.dist = dist;
    r.v.nitro *= 0.5;
    r.freeze = 1.5;
    r.resetCooldown = 4;
    r.resets++;
    r.lapValid = false;
    this.events.push({ type: "reset", car: id, value: 0 });
    return true;
  }

  classification() {
    return [...this.racers].sort((a, b) => a.position - b.position);
  }

  static readonly maxSpeed = Math.round(Math.sqrt(PHYSICS.enginePower / PHYSICS.drag));
}
