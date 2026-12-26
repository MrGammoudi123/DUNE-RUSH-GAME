import { Quaternion, Vector3 } from "three";
import { PHYSICS as P, SURFACES, type SurfaceId } from "../config";
import { Track, WATER_LEVEL, type Nearest } from "../track/track";
import { clamp, lerp } from "../utils/math";

export interface Controls { steer: number; throttle: number; brake: number; handbrake: boolean; nitro: boolean }
export const noControls = (): Controls => ({ steer: 0, throttle: 0, brake: 0, handbrake: false, nitro: false });

export interface Wheel {
  local: Vector3;
  front: boolean;
  left: boolean;
  compression: number;
  grounded: boolean;
  contact: Vector3;
  surface: SurfaceId;
  slip: number; // 0..1 visual slip intensity
  spin: number; // accumulated rotation (rad)
  omega: number;
}

export interface PhysicsEvent { type: "impact" | "land" | "shift"; value: number; point?: Vector3 }

const GEARS = [0, 11, 19, 27.5, 36.5, 46, 72];
const UP = new Vector3(0, 1, 0);
const size = { w: 2.1, h: 1.2, l: 4.1 };
const INERTIA = new Vector3(
  (P.mass / 12) * (size.h ** 2 + size.l ** 2) * 1.25,
  (P.mass / 12) * (size.w ** 2 + size.l ** 2) * 1.05,
  (P.mass / 12) * (size.w ** 2 + size.h ** 2) * 1.6,
);

const tmp = {
  up: new Vector3(), fwd: new Vector3(), side: new Vector3(), n: new Vector3(), hp: new Vector3(), r: new Vector3(),
  v: new Vector3(), f: new Vector3(), a: new Vector3(), b: new Vector3(), q: new Quaternion(),
};

export class Vehicle {
  pos = new Vector3();
  quat = new Quaternion();
  vel = new Vector3();
  angVel = new Vector3();
  prevPos = new Vector3();
  prevQuat = new Quaternion();
  controls = noControls();
  wheels: Wheel[] = [];
  steerAngle = 0;
  nitro = 0.35;
  boosting = false;
  gear = 1;
  rpm = 1000;
  shiftTimer = 0;
  grounded = 0;
  airTime = 0;
  slipAngle = 0;
  drifting = false;
  driftTime = 0;
  driftScore = 0;
  totalDrift = 0;
  bestDrift = 0;
  drag = 1; // slipstream multiplier
  forwardSpeed = 0;
  dust = 0;
  wetness = 0;
  impactTimer = 0;
  events: PhysicsEvent[] = [];
  near: Nearest = { i: 0, s: 0, lat: 0 };
  private force = new Vector3();
  private torque = new Vector3();

  constructor(public track: Track) {
    for (const front of [true, false])
      for (const left of [true, false])
        this.wheels.push({
          local: new Vector3((left ? 1 : -1) * P.halfTrack, P.hardpointY, (front ? 1 : -1) * P.wheelBase / 2),
          front, left, compression: 0, grounded: false, contact: new Vector3(), surface: "compact", slip: 0, spin: 0, omega: 0,
        });
  }

  get speed() { return this.vel.length(); }

  place(s: number, lat: number) {
    const p = { x: 0, z: 0 };
    this.track.point(s, lat, p);
    const smp = this.track.sampleAt(s);
    this.pos.set(p.x, this.track.height(p.x, p.z) + 0.95, p.z);
    this.quat.setFromAxisAngle(UP, Math.atan2(smp.tx, smp.tz));
    this.vel.set(0, 0, 0);
    this.angVel.set(0, 0, 0);
    this.prevPos.copy(this.pos);
    this.prevQuat.copy(this.quat);
    this.near.i = Math.floor(s / 2) % this.track.samples.length;
    this.track.nearest(p.x, p.z, this.near.i, this.near);
    this.driftTime = 0;
    this.drifting = false;
    this.airTime = 0;
    for (const w of this.wheels) { w.compression = 0.12; w.grounded = true; w.slip = 0; }
  }

  private addForce(f: Vector3, at: Vector3) {
    this.force.add(f);
    this.torque.add(tmp.a.copy(at).sub(this.pos).cross(f));
  }

  pointVelocity(point: Vector3, out: Vector3) {
    return out.copy(point).sub(this.pos).crossVectors(this.angVel, out).add(this.vel);
  }

  applyImpulse(j: Vector3, at: Vector3, angularScale = 1) {
    this.vel.addScaledVector(j, 1 / P.mass);
    const t = tmp.b.copy(at).sub(this.pos).cross(j);
    t.applyQuaternion(tmp.q.copy(this.quat).invert()).divide(INERTIA).applyQuaternion(this.quat);
    this.angVel.addScaledVector(t, angularScale);
  }

  step(dt: number) {
    const c = this.controls;
    const track = this.track;
    this.prevPos.copy(this.pos);
    this.prevQuat.copy(this.quat);
    this.force.set(0, -P.mass * P.gravity, 0);
    this.torque.set(0, 0, 0);
    const up = tmp.up.set(0, 1, 0).applyQuaternion(this.quat);
    const bodyFwd = tmp.fwd.set(0, 0, 1).applyQuaternion(this.quat).clone();
    const bodyLeft = new Vector3(1, 0, 0).applyQuaternion(this.quat);
    const vf = this.vel.dot(bodyFwd);
    const vl = this.vel.dot(bodyLeft);
    this.forwardSpeed = vf;
    const planar = Math.hypot(vf, vl);
    this.slipAngle = planar > 4 ? Math.atan2(vl, Math.abs(vf)) : 0;
    track.nearest(this.pos.x, this.pos.z, this.near.i, this.near);

    // speed sensitive steering
    const maxSteer = lerp(P.maxSteerLow, P.maxSteerHigh, clamp(Math.abs(vf) / 48, 0, 1) ** 0.75);
    const counter = this.drifting || c.handbrake ? 1.35 : 1;
    const targetSteer = -c.steer * maxSteer * counter;
    this.steerAngle += clamp(targetSteer - this.steerAngle, -dt * 2.6, dt * 2.6);

    this.boosting = c.nitro && this.nitro > 0.01 && c.throttle > 0.1;
    if (this.boosting) this.nitro = Math.max(0, this.nitro - dt * 0.24);

    const reversing = c.brake > 0.1 && vf < 1.2 && c.throttle < 0.1;
    let engine = 0;
    if (reversing) {
      engine = vf > -12 ? -P.reverseForce * c.brake : 0;
    } else if (c.throttle > 0) {
      engine = c.throttle * Math.min(P.engineForce, P.enginePower / Math.max(Math.abs(vf), 6));
      if (this.shiftTimer > 0) engine *= 0.45;
    }
    if (this.boosting) engine += P.nitroForce * clamp(1 - (vf - 66) / 8, 0, 1);

    let grounded = 0;
    const comps = [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      const hp = tmp.hp.copy(w.local).applyQuaternion(this.quat).add(this.pos);
      const maxLen = P.restLength + P.wheelRadius;
      let dist = 99;
      if (up.y > 0.35) {
        // project along the suspension axis (two iterations for slopes)
        dist = (hp.y - track.height(hp.x, hp.z)) / up.y;
        const gx = hp.x - up.x * dist, gz = hp.z - up.z * dist;
        dist = (hp.y - track.height(gx, gz)) / up.y;
      }
      const prev = w.compression;
      const comp = clamp(maxLen - dist, 0, P.restLength + 0.1);
      w.grounded = comp > 0;
      w.compression = comp;
      comps[i] = comp;
      if (w.grounded) {
        grounded++;
        w.contact.copy(hp).addScaledVector(up, -Math.max(0.05, maxLen - comp));
        const compVel = clamp((comp - prev) / dt, -5, 5);
        let fz = P.spring * comp + (compVel > 0 ? P.damping : P.rebound) * compVel;
        // progressive bump stop that dissipates rather than returns energy
        if (comp > P.restLength * 0.8) fz += (comp - P.restLength * 0.8) * (compVel > 0 ? 160000 : 30000);
        fz = clamp(fz, 0, P.mass * P.gravity * 1.6);
        (w as Wheel & { fz: number }).fz = fz;
      }
    }
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i] as Wheel & { fz: number };
      if (!w.grounded) {
        w.slip *= 0.9;
        w.omega = w.front ? w.omega * 0.995 : lerp(w.omega, c.throttle * 90, 0.05);
        w.spin += w.omega * dt;
        continue;
      }
      const other = comps[i ^ 1];
      const fz = Math.max(0, w.fz + (w.compression - other) * P.antiRoll);
      const n = tmp.n as Vector3;
      track.normal(w.contact.x, w.contact.z, n);
      const near = this.near;
      w.surface = track.surface(w.contact.x, w.contact.z, near.s, near.lat);
      const surf = SURFACES[w.surface];
      const steer = w.front ? this.steerAngle : 0;
      const fwd = tmp.fwd.set(Math.sin(steer), 0, Math.cos(steer)).applyQuaternion(this.quat);
      fwd.addScaledVector(n, -fwd.dot(n)).normalize();
      const side = tmp.side.crossVectors(n, fwd); // points to the car's left
      const v = this.pointVelocity(w.contact, tmp.v);
      const vLong = v.dot(fwd), vSide = v.dot(side);

      const load = tmp.f.copy(up).multiplyScalar(fz);
      this.addForce(load, w.contact);

      let mu = surf.grip;
      if (!w.front) mu *= c.handbrake ? 0.5 : 1.07;
      if (this.drifting && !w.front) mu *= 0.9;
      const alpha = Math.abs(Math.atan2(vSide, Math.max(Math.abs(vLong), 4))) / P.peakSlip;
      const curve = alpha < 1 ? alpha * (2 - alpha) : 1 - Math.min(0.16, (alpha - 1) * 0.07);
      let fLat = -Math.sign(vSide) * mu * fz * curve;
      const cancel = Math.abs(vSide) * (P.mass / 4) * 55;
      fLat = clamp(fLat, -cancel, cancel);

      let fLong = engine * (w.front ? 0.2 : 0.3);
      const stop = Math.abs(vLong) * (P.mass / 4) * 40;
      if (c.brake > 0 && !reversing) fLong -= Math.sign(vLong) * Math.min(stop, c.brake * P.brakeForce * (w.front ? 0.3 : 0.2));
      if (c.handbrake && !w.front) fLong -= Math.sign(vLong) * Math.min(stop, fz * 0.35);
      if (Math.abs(c.throttle) < 0.05 && !reversing) fLong -= Math.sign(vLong) * Math.min(stop, 260);
      fLong -= Math.sign(vLong) * Math.min(stop, fz * surf.roll);
      const limit = mu * fz * 1.12;
      const mag = Math.hypot(fLat, fLong);
      if (mag > limit && mag > 0) {
        // the friction circle: favour drive force slightly so throttle stays useful
        fLong *= limit / mag;
        fLat *= limit / mag;
      }
      const f = tmp.f.copy(side).multiplyScalar(fLat).addScaledVector(fwd, fLong);
      // apply near the roll centre to limit body roll and prevent rollovers
      const at = tmp.r.copy(w.contact).addScaledVector(up, 0.62);
      this.addForce(f, at);

      w.slip = clamp((alpha - 1.1) * 0.5 + (c.handbrake && !w.front ? 0.5 : 0) + (c.brake > 0.8 && vLong > 14 ? 0.5 : 0), 0, 1) * clamp((planar - 5) / 8, 0, 1);
      const rollOmega = vLong / P.wheelRadius;
      w.omega = c.handbrake && !w.front ? 0 : rollOmega + (!w.front && c.throttle > 0.8 && Math.abs(vf) < 8 ? 14 : 0);
      w.spin += w.omega * dt;
    }

    const wasAir = this.airTime;
    this.grounded = grounded;
    if (grounded === 0) this.airTime += dt;
    else {
      if (wasAir > 0.25) this.events.push({ type: "land", value: wasAir });
      this.airTime = 0;
    }

    // aerodynamics and water
    const sp = this.vel.length();
    this.force.addScaledVector(this.vel, -P.drag * sp * this.drag);
    const inWater = this.wheels.filter((w) => w.grounded && w.surface === "water").length;
    if (inWater) {
      this.force.addScaledVector(this.vel, -P.mass * 0.045 * inWater);
      this.wetness = 1;
    } else this.wetness = Math.max(0, this.wetness - dt * 0.08);

    // arcade stability assist / air control
    const w = this.angVel;
    if (grounded >= 2) {
      const yawRate = w.dot(up);
      let desired = (vf * Math.tan(this.steerAngle)) / P.wheelBase;
      const cap = (P.gravity * 1.25) / Math.max(Math.abs(vf), 6);
      desired = clamp(desired, -cap * (c.handbrake ? 2.1 : 1), cap * (c.handbrake ? 2.1 : 1));
      let k = c.handbrake ? 2.2 : this.drifting ? 2.6 : 4.2;
      let t = (desired - yawRate) * k * INERTIA.y;
      const excess = Math.abs(this.slipAngle) - 0.62;
      if (excess > 0 && planar > 8) {
        // catch the slide before it becomes a spin
        k = excess * 16;
        t += Math.sign(this.slipAngle) * k * INERTIA.y - yawRate * excess * 8 * INERTIA.y;
      }
      this.torque.addScaledVector(up, t);
    } else {
      this.angVel.multiplyScalar(1 - dt * 0.7);
      const level = tmp.a.crossVectors(up, UP);
      this.torque.addScaledVector(level, INERTIA.x * 5);
      this.torque.addScaledVector(bodyLeft, (c.brake - c.throttle * 0.35) * INERTIA.x * 0.5);
    }
    if (up.y < 0.75) this.torque.addScaledVector(tmp.a.crossVectors(up, UP), INERTIA.z * 16);

    this.bodyContacts();

    // integrate (semi-implicit Euler)
    this.vel.addScaledVector(this.force, dt / P.mass);
    const local = this.torque.applyQuaternion(tmp.q.copy(this.quat).invert()).divide(INERTIA).applyQuaternion(this.quat);
    this.angVel.addScaledVector(local, dt);
    this.angVel.multiplyScalar(1 - dt * 0.35);
    if (this.angVel.length() > 6) this.angVel.setLength(6);
    this.pos.addScaledVector(this.vel, dt);
    const ws = this.angVel.length();
    if (ws > 1e-5) {
      tmp.q.setFromAxisAngle(tmp.a.copy(this.angVel).divideScalar(ws), ws * dt);
      this.quat.premultiply(tmp.q).normalize();
    }
    // hard floor: never tunnel through terrain
    const floor = track.height(this.pos.x, this.pos.z) + 0.35;
    if (this.pos.y < floor) {
      this.pos.y = floor;
      if (this.vel.y < 0) this.vel.y *= -0.1;
    }
    this.walls(dt);
    // parking brake at rest
    if (grounded >= 3 && sp < 0.6 && c.throttle < 0.05 && c.brake < 0.05) {
      this.vel.x *= 0.9;
      this.vel.z *= 0.9;
    }
    this.updateGear(dt, vf);
    this.updateDrift(dt, planar, vf);
    this.impactTimer = Math.max(0, this.impactTimer - dt);
    this.dust = clamp(this.dust + Math.abs(vf) * dt * 0.00012 - this.wetness * dt * 0.1, 0, 1);
  }

  private bodyContacts() {
    for (const x of [-1, 1])
      for (const z of [-2, 2])
        for (const y of [-0.25, 1.05]) {
          const p = tmp.hp.set(x, y, z).applyQuaternion(this.quat).add(this.pos);
          const depth = this.track.height(p.x, p.z) - p.y;
          if (depth <= 0) continue;
          const v = this.pointVelocity(p, tmp.v);
          const fy = clamp(depth * 45000 - v.y * 3500, 0, P.mass * 30);
          const f = tmp.f.set(-v.x * 500, fy, -v.z * 500);
          this.addForce(f, p);
          if (v.y < -4 && this.impactTimer <= 0) {
            this.impactTimer = 0.3;
            this.events.push({ type: "impact", value: -v.y / 10, point: p.clone() });
          }
        }
  }

  /** Track boundaries (cliffs, rock borders, barriers). */
  private walls(dt: number) {
    const n = this.track.nearest(this.pos.x, this.pos.z, this.near.i, this.near);
    const smp = this.track.samples[n.i];
    const limit = smp.hw + smp.run - 0.9;
    const over = Math.abs(n.lat) - limit;
    if (over <= 0) return;
    const side = Math.sign(n.lat);
    const rx = -smp.tz * side, rz = smp.tx * side; // outward
    this.pos.x -= rx * over;
    this.pos.z -= rz * over;
    const out = this.vel.x * rx + this.vel.z * rz;
    if (out > 0) {
      this.vel.x -= rx * out * 1.22;
      this.vel.z -= rz * out * 1.22;
      const scrape = 1 - Math.min(0.12, out * 0.012);
      this.vel.x *= scrape;
      this.vel.z *= scrape;
      // turn the nose back along the circuit
      const fwd = tmp.a.set(0, 0, 1).applyQuaternion(this.quat);
      const along = fwd.x * smp.tx + fwd.z * smp.tz >= 0 ? 1 : -1;
      const cross = fwd.z * smp.tx * along - fwd.x * smp.tz * along;
      this.angVel.y += cross * Math.min(1.6, out * 0.2) + dt * 0;
      if (out > 3 && this.impactTimer <= 0) {
        this.impactTimer = 0.35;
        this.events.push({ type: "impact", value: out / 15, point: this.pos.clone().add(new Vector3(rx, 0, rz)) });
        this.driftTime = 0;
      }
    }
  }

  private updateGear(dt: number, vf: number) {
    this.shiftTimer = Math.max(0, this.shiftTimer - dt);
    const v = Math.abs(vf);
    let g = this.gear;
    if (vf < -1) g = -1;
    else {
      if (g < 1) g = 1;
      if (g < 6 && v > GEARS[g]) g++;
      else if (g > 1 && v < GEARS[g - 1] - 2.5) g--;
    }
    if (g !== this.gear) {
      if (g > this.gear && this.gear > 0) {
        this.shiftTimer = 0.11;
        this.events.push({ type: "shift", value: g });
      }
      this.gear = g;
    }
    const lo = g > 0 ? GEARS[g - 1] : 0, hi = g > 0 ? GEARS[g] : 12;
    let target = 2600 + 4800 * clamp((v - lo) / (hi - lo), 0, 1.05);
    if (g === 1) target = 1100 + 6300 * clamp(v / hi, 0, 1);
    if (this.grounded === 0 || (g === 1 && v < 3)) target = Math.max(target, 1100 + this.controls.throttle * 5200);
    this.rpm += (target - this.rpm) * Math.min(1, dt * 12);
  }

  private updateDrift(dt: number, planar: number, vf: number) {
    const a = Math.abs(this.slipAngle);
    const valid = this.grounded >= 3 && planar > 13 && vf > 8 && a > 0.17 && a < 1.15 && this.impactTimer <= 0;
    if (valid) {
      this.drifting = true;
      this.driftTime += dt;
      const gain = planar * a * dt;
      this.driftScore += gain;
      this.totalDrift += gain;
      this.nitro = Math.min(1, this.nitro + dt * (0.07 + a * 0.08));
    } else if (this.drifting) {
      // clean recovery pays a bonus
      if (this.impactTimer <= 0 && this.driftTime > 0.9 && a <= 0.2 && vf > 12) this.nitro = Math.min(1, this.nitro + 0.08);
      this.bestDrift = Math.max(this.bestDrift, this.driftScore);
      this.drifting = false;
      this.driftScore = 0;
      this.driftTime = 0;
    }
    this.nitro = Math.min(1, this.nitro + dt * 0.012);
    void WATER_LEVEL;
  }
}

const A = new Vector3(), B = new Vector3(), N = new Vector3(), J = new Vector3(), C = new Vector3(), VA = new Vector3(), VB = new Vector3();

/** Car-to-car collision using two spheres per chassis. Returns closing speed. */
export function collideCars(a: Vehicle, b: Vehicle): number {
  if (a.pos.distanceToSquared(b.pos) > 36) return 0;
  let hit = 0;
  for (const za of [1.05, -1.05])
    for (const zb of [1.05, -1.05]) {
      A.set(0, 0.1, za).applyQuaternion(a.quat).add(a.pos);
      B.set(0, 0.1, zb).applyQuaternion(b.quat).add(b.pos);
      N.copy(A).sub(B);
      const d = N.length();
      const depth = 2.3 - d;
      if (depth <= 0 || d < 1e-4) continue;
      N.divideScalar(d);
      N.y *= 0.25;
      N.normalize();
      a.pos.addScaledVector(N, depth * 0.45);
      b.pos.addScaledVector(N, -depth * 0.45);
      C.copy(A).add(B).multiplyScalar(0.5);
      a.pointVelocity(C, VA);
      b.pointVelocity(C, VB);
      const rel = VA.sub(VB).dot(N);
      if (rel < 0) {
        J.copy(N).multiplyScalar((-rel * 1.15 * P.mass) / 2);
        a.applyImpulse(J, C, 0.35);
        J.negate();
        b.applyImpulse(J, C, 0.35);
        hit = Math.max(hit, -rel);
      }
    }
  return hit;
}
