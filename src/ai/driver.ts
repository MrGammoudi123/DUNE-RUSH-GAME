import { Vector3 } from "three";
import { DIFFICULTY, PHYSICS as P, type Difficulty, type DriverProfile } from "../config";
import type { Vehicle } from "../physics/vehicle";
import { SPACING } from "../track/track";
import { clamp, damp, lerp, mod, rng } from "../utils/math";

export interface Rival { v: Vehicle; dist: number; active: boolean }

const fwd = new Vector3(), left = new Vector3(), to = new Vector3();

/** Pure-pursuit steering + curvature speed plan + candidate passing lines. */
export class AIDriver {
  offset = 0;
  target = { x: 0, z: 0 };
  private random: () => number;
  private mistakeTimer = 0;
  private mistakeKind = 0;
  stuck = 0;
  private reverse = 0;
  private nitroHold = 0;
  private think = 0;
  private wantOffset = 0;
  private speedCap = 999;
  needsReset = false;
  recoveries = 0;

  constructor(public profile: DriverProfile, public difficulty: Difficulty, seed: number) {
    this.random = rng(seed);
  }

  update(dt: number, v: Vehicle, dist: number, rivals: Rival[]) {
    const track = v.track;
    const d = DIFFICULTY[this.difficulty];
    const p = this.profile;
    const c = v.controls;
    const s = v.near.s;
    const speed = v.speed;
    const smp = track.sampleAt(s);

    this.mistakeTimer -= dt;
    if (this.mistakeTimer < 0 && this.random() < p.mistake * d.mistake * dt) {
      this.mistakeTimer = 0.8 + this.random() * 0.9;
      this.mistakeKind = this.random() < 0.55 ? 1 : 2; // 1 late braking, 2 wide line
    }
    const mistake = this.mistakeTimer > 0 ? this.mistakeKind : 0;

    // tactical decisions at a human reaction cadence
    this.think -= dt;
    if (this.think <= 0) {
      this.think = d.reaction + 0.05;
      this.plan(v, dist, rivals);
    }
    this.offset += (this.wantOffset - this.offset) * damp(2.4, dt);

    const look = 7 + speed * 0.4;
    const ahead = track.sampleAt(s + look);
    let lat = ahead.line * lerp(0.75, 1, d.pace - 0.02) + this.offset + (mistake === 2 ? Math.sign(ahead.curv || 1) * -2.6 : 0);
    const room = ahead.hw - 1.6;
    lat = clamp(lat, -room, room);
    // the big jump has a bypass; cautious drivers take it
    const ramp = track.ramps[0];
    const toRamp = mod(ramp.s - s, track.length);
    if (toRamp < 70 && (p.aggression < 0.55 || d.pace < 0.9)) lat = Math.max(lat, 5.4);
    else if (toRamp < 60) lat = Math.min(lat, -0.5);
    track.point(s + look, lat, this.target);

    fwd.set(0, 0, 1).applyQuaternion(v.quat);
    left.set(1, 0, 0).applyQuaternion(v.quat);
    to.set(this.target.x - v.pos.x, 0, this.target.z - v.pos.z);
    const dl = to.dot(left), df = to.dot(fwd);
    const angle = Math.atan2(dl, df);
    const steerAngle = Math.atan((2 * P.wheelBase * Math.sin(angle)) / Math.max(6, to.length()));
    const maxSteer = lerp(P.maxSteerLow, P.maxSteerHigh, clamp(Math.abs(v.forwardSpeed) / 48, 0, 1) ** 0.75);
    let steer = clamp((-steerAngle / maxSteer) * 1.15, -1, 1);
    steer = clamp(steer + v.slipAngle * -0.7 + v.angVel.y * 0.05, -1, 1);

    // speed planning: the profile already contains braking distances
    let target = 999;
    const horizon = speed * (0.18 + d.reaction * 0.5) * (mistake === 1 ? 0.1 : 1) / (mistake === 1 ? 1 : p.late);
    for (let x = 0; x <= horizon + 4; x += SPACING * 2) target = Math.min(target, track.sampleAt(s + x).speed);
    target = target * p.pace * d.pace * (mistake === 1 ? 1.12 : 1);
    if (Math.abs(v.near.lat) > smp.hw + 1) target = Math.min(target, 30);
    target = Math.min(target, this.speedCap);
    const err = target - v.forwardSpeed;
    c.throttle = clamp(err * 0.5 + 0.35, 0, 1);
    c.brake = err < -2.5 ? clamp((-err - 2) * 0.18, 0, 1) : 0;
    if (c.brake > 0) c.throttle = 0;
    if (target > 60) c.throttle = err > -1 ? 1 : c.throttle;
    c.handbrake = Math.abs(angle) > 0.75 && speed > 17;
    c.steer = steer;

    // nitro strategy: only on straight road with a full enough bottle
    let straight = true;
    for (let x = 15; x < 130; x += 14) if (track.sampleAt(s + x).speed < speed + 8) straight = false;
    this.nitroHold -= dt;
    const lapEnd = mod(-s, track.length) < 220;
    if (straight && Math.abs(steer) < 0.25 && v.grounded >= 3 && this.random() < d.nitro * dt * 4 && (v.nitro > p.nitroAt || (lapEnd && v.nitro > 0.2)))
      this.nitroHold = 0.7 + this.random() * 1.4;
    if (!straight) this.nitroHold = 0;
    c.nitro = this.nitroHold > 0 && c.brake === 0;

    // stuck / wrong way recovery using normal controls first
    const along = fwd.x * smp.tx + fwd.z * smp.tz;
    if (this.reverse > 0) {
      this.reverse -= dt;
      c.throttle = 0;
      c.nitro = false;
      c.handbrake = false;
      c.brake = 1;
      c.steer = -steer;
    } else if (speed < 2.2) {
      this.stuck += dt;
      if (this.stuck > 2 && this.stuck - dt <= 2) { this.reverse = 1.3; this.recoveries++; }
      if (this.stuck > 6) { this.needsReset = true; this.stuck = 0; }
    } else if (along < -0.3) {
      this.stuck += dt;
      c.throttle = 0.6;
      if (this.stuck > 4) { this.needsReset = true; this.stuck = 0; }
    } else this.stuck = Math.max(0, this.stuck - dt * 0.5);
    if (v.pos.y < -30) this.needsReset = true;
  }

  private plan(v: Vehicle, dist: number, rivals: Rival[]) {
    const track = v.track;
    const p = this.profile;
    const lat = v.near.lat;
    const speed = v.speed;
    let want = p.lineBias;
    this.speedCap = 999;
    let ahead: Rival | null = null, aheadGap = 1e9, behind: Rival | null = null, behindGap = 1e9;
    for (const r of rivals) {
      if (r.v === v || !r.active) continue;
      const gap = r.dist - dist;
      // lapped cars still occupy road: use physical distance along track
      let g = mod(gap, track.length);
      if (g > track.length / 2) g -= track.length;
      // short-horizon prediction
      const predicted = g + (r.v.speed - speed) * 0.7;
      if (g > -2 && g < 36 && g < aheadGap) { ahead = r; aheadGap = Math.min(g, Math.max(predicted, 0)); }
      if (g < 0 && g > -16 && -g < behindGap) { behind = r; behindGap = -g; }
      if (Math.abs(g) < 5.5) {
        const side = lat - r.v.near.lat;
        if (Math.abs(side) < 3.6) want += Math.sign(side || 1) * (3.6 - Math.abs(side)) * 1.3;
      }
    }
    const smp = track.sampleAt(v.near.s + 14);
    if (ahead) {
      const theirs = ahead.v.near.lat;
      const myLat = smp.line + this.offset;
      const closing = speed - ahead.v.speed;
      if (Math.abs(theirs - myLat) < 3.4 && (closing > -2 || aheadGap < 9)) {
        const roomLeft = theirs + smp.hw, roomRight = smp.hw - theirs;
        const side = roomRight > roomLeft ? 1 : -1;
        const pass = theirs + side * (3.4 + (1 - p.aggression) * 0.8);
        if (Math.max(roomLeft, roomRight) > 4) want = pass - smp.line;
        else if (aheadGap < 7) this.speedCap = ahead.v.speed + p.aggression * 2.5;
        if (aheadGap < 5 && closing > 3 && Math.abs(theirs - lat) < 2.2) this.speedCap = ahead.v.speed + 1;
      }
    } else if (behind && p.defend > 0.3 && behindGap < 14) {
      want += clamp(behind.v.near.lat - (smp.line + want), -3, 3) * p.defend * 0.6;
    }
    this.wantOffset = clamp(want, -9, 9);
  }
}
