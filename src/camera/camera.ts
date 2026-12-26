import * as THREE from "three";
import type { Track } from "../track/track";
import { clamp, damp, lerp, mod, smooth } from "../utils/math";

export const CAMERA_MODES = ["Chase", "Close chase", "Hood", "Cockpit"] as const;

export interface Subject { pos: THREE.Vector3; quat: THREE.Quaternion; vel: THREE.Vector3 }

const UP = new THREE.Vector3(0, 1, 0);

export class CameraRig {
  mode = 0;
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private dir = new THREE.Vector3(0, 0, 1);
  private fov = 62;
  private shake = 0;
  private lift = 0;
  private snapNext = true;

  constructor(public camera: THREE.PerspectiveCamera, private track: Track) {}

  snap() { this.snapNext = true; }
  bump(amount: number) { this.shake = Math.min(1, this.shake + amount); }

  private clear(p: THREE.Vector3, target: THREE.Vector3) {
    // terrain collision: lift above ground and above anything between car and lens
    let need = this.track.height(p.x, p.z) + 1.1 - p.y;
    for (let k = 0.35; k < 1; k += 0.2) {
      const x = lerp(target.x, p.x, k), z = lerp(target.z, p.z, k), y = lerp(target.y, p.y, k);
      need = Math.max(need, (this.track.height(x, z) + 0.45 - y) / k);
    }
    return Math.max(0, need);
  }

  drive(dt: number, s: Subject, boost: boolean, rear: boolean, reduced: boolean) {
    const cam = this.camera;
    const speed = s.vel.length();
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(s.quat);
    fwd.y *= 0.35;
    fwd.normalize();
    // blend heading with travel direction so drifts stay readable
    const want = fwd.clone();
    if (speed > 6) {
      const v = s.vel.clone().setY(s.vel.y * 0.15).normalize();
      if (v.dot(fwd) > 0) want.lerp(v, 0.55).normalize();
    }
    if (this.snapNext) this.dir.copy(want);
    else this.dir.lerp(want, damp(5.5, dt)).normalize();
    this.shake = Math.max(0, this.shake - dt * 2.2);
    const targetFov = (this.mode >= 2 ? 68 : 60) + clamp(speed / 55, 0, 1) * (reduced ? 4 : 11) + (boost && !reduced ? 7 : 0);
    this.fov += (targetFov - this.fov) * damp(4, dt);

    const dir = rear ? this.dir.clone().negate() : this.dir;
    if (this.mode >= 2) {
      const local = this.mode === 2 ? new THREE.Vector3(0, 0.95, 0.75) : new THREE.Vector3(0.28, 0.84, -0.3);
      if (rear) local.set(0, 1.55, -1.9);
      cam.position.copy(local).applyQuaternion(s.quat).add(s.pos);
      const f = new THREE.Vector3(0, -0.04, rear ? -1 : 1).applyQuaternion(s.quat);
      this.look.copy(cam.position).addScaledVector(f, 10);
      cam.up.set(0, 1, 0).applyQuaternion(s.quat).lerp(UP, 0.45).normalize();
    } else {
      const back = this.mode === 0 ? 7.6 : 5.4, height = this.mode === 0 ? 2.9 : 2.05;
      const ideal = s.pos.clone().addScaledVector(dir, -(back + clamp(speed / 55, 0, 1) * 0.9));
      ideal.y += height;
      if (this.snapNext || rear) this.pos.copy(ideal);
      else {
        this.pos.x += (ideal.x - this.pos.x) * damp(14, dt);
        this.pos.z += (ideal.z - this.pos.z) * damp(14, dt);
        this.pos.y += (ideal.y - this.pos.y) * damp(6, dt);
      }
      // never trail too far behind at speed
      const off = this.pos.clone().sub(ideal);
      if (off.length() > 2.2) this.pos.copy(ideal).add(off.setLength(2.2));
      const lift = this.clear(this.pos, s.pos);
      this.lift = lift > this.lift ? lift : this.lift + (lift - this.lift) * damp(3, dt);
      cam.position.copy(this.pos);
      cam.position.y += this.lift;
      const ahead = s.pos.clone().addScaledVector(dir, 4 + speed * 0.09);
      ahead.y += this.mode === 0 ? 1.0 : 0.85;
      if (this.snapNext || rear) this.look.copy(ahead);
      else this.look.lerp(ahead, damp(16, dt));
      cam.up.copy(UP);
    }
    if (!reduced) {
      const a = this.shake * 0.22 + (boost ? 0.014 : 0) + Math.max(0, speed - 45) * 0.0006;
      cam.position.x += (Math.random() - 0.5) * a;
      cam.position.y += (Math.random() - 0.5) * a;
    }
    cam.lookAt(this.look);
    this.setFov(this.fov);
    this.snapNext = false;
  }

  private setFov(f: number) {
    // keep a usable horizontal view on narrow screens
    const fov = this.camera.aspect < 1 ? Math.min(92, f * 1.35) : f;
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  place(pos: THREE.Vector3, look: THREE.Vector3, fov: number) {
    this.camera.up.copy(UP);
    pos.y = Math.max(pos.y, this.track.height(pos.x, pos.z) + 0.55);
    this.camera.position.copy(pos);
    this.camera.lookAt(look);
    this.setFov(fov);
    this.snapNext = true;
  }

  orbit(s: Subject, angle: number, radius: number, height: number, fov: number, lookY = 0.5, shift = 0) {
    const p = new THREE.Vector3(Math.sin(angle) * radius, height, Math.cos(angle) * radius).add(s.pos);
    const look = s.pos.clone();
    look.y += lookY;
    if (shift) {
      const right = new THREE.Vector3().subVectors(look, p).cross(UP).normalize();
      look.addScaledVector(right, shift);
    }
    this.place(p, look, fov);
  }

  /** Opening sequence: dunes → canyon → outpost → engine → grid → orbit → chase. */
  intro(t: number, player: Subject, caption: (s: string) => void) {
    const tr = this.track;
    const at = (s: number, lat: number, h: number) => {
      const p = tr.point(mod(s, tr.length), lat, { x: 0, z: 0 });
      return new THREE.Vector3(p.x, tr.height(p.x, p.z) + h, p.z);
    };
    const sec = (n: number) => tr.samples.findIndex((m) => m.sector === n) * 2;
    const seg = (a: number, b: number) => smooth(a, b, t);
    const heading = Math.atan2(tr.samples[0].tx, tr.samples[0].tz);
    if (t < 3) {
      caption("THE RED MIRAGE");
      const k = seg(0, 3);
      this.place(at(sec(2) + k * 90, -60, 75 - k * 30), at(sec(2) + 140 + k * 80, 0, 2), 58);
    } else if (t < 5.6) {
      caption("RED CANYON");
      const k = seg(3, 5.6);
      this.place(at(sec(3) + k * 110, 0, 28 - k * 21), at(sec(3) + 70 + k * 110, 0, 4), 68);
    } else if (t < 7.6) {
      caption("THE STARTING OUTPOST");
      const k = seg(5.6, 7.6);
      this.place(at(-150 + k * 70, 20 - k * 10, 18 - k * 8), at(0, 0, 3), 55);
    } else if (t < 9.2) {
      caption("");
      const k = seg(7.6, 9.2);
      const local = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyQuaternion(player.quat).add(player.pos);
      this.place(local(2.7 - k * 0.5, 0.85 + k * 0.25, -2.5 - k * 0.9), local(0, 0.18, -1.45), 40);
    } else if (t < 11) {
      caption("SIX MACHINES. ONE MIRAGE.");
      const k = seg(9.2, 11);
      this.place(at(14 - k * 9, -6 + k * 12, 0.8), at(-22, 0, 0.8), 48);
    } else if (t < 13) {
      caption("");
      const k = seg(11, 13);
      this.orbit(player, heading + 0.5 + k * (Math.PI - 0.5), 7, 2.4 + k * 0.4, 55, 0.6);
    } else return false;
    return true;
  }

  /** Cinematic replay cameras that cut every few seconds. */
  replay(t: number, s: Subject, sIndex: number) {
    const tr = this.track;
    const shot = Math.floor(t / 3.2) % 4;
    const heading = Math.atan2(s.vel.x, s.vel.z) || 0;
    if (shot === 0) {
      const anchor = (Math.floor((sIndex * 2) / 90) * 90 + 55) % tr.length;
      const m = tr.sampleAt(anchor);
      const p = tr.point(anchor, (m.hw + Math.min(m.run, 3)) * 0.95, { x: 0, z: 0 });
      this.place(new THREE.Vector3(p.x, tr.height(p.x, p.z) + 2.6, p.z), s.pos.clone(), 34);
    } else if (shot === 1) this.orbit(s, heading + 2.2 + t * 0.25, 6.5, 1.5, 52);
    else if (shot === 2) {
      const p = new THREE.Vector3(2.7, 0.15, -1.6).applyQuaternion(s.quat).add(s.pos);
      this.place(p, new THREE.Vector3(0, 0.1, 1.2).applyQuaternion(s.quat).add(s.pos), 66);
    } else this.orbit(s, heading + 0.35, 11, 6 + Math.sin(t) * 0.5, 45);
  }
}
