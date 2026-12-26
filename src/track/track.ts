import { clamp, fbm, lerp, mod, smooth } from "../utils/math";
import type { SurfaceId } from "../config";

/** THE RED MIRAGE — control points: x, z, elevation, half width, sector. */
const CONTROL: [number, number, number, number, number][] = [
  [-110, 0, 0, 10, 1], [0, 0, 0, 11, 1], [130, 0, 0, 10, 1],
  [255, 12, 2, 11, 2], [355, 75, 9, 11, 2], [372, 180, 4, 12, 2], [318, 262, 10, 11, 2], [388, 345, 5, 10, 2],
  [352, 445, 2, 8, 3], [250, 485, 1, 7, 3], [158, 425, 0, 6.5, 3], [68, 482, -1, 7, 3], [-42, 455, -1, 7.5, 3],
  [-145, 492, -2.4, 10, 4], [-252, 455, -2.5, 11, 4], [-318, 378, -1, 9, 4],
  [-335, 288, 7, 9, 5], [-420, 222, 16, 9, 5], [-485, 148, 17, 10, 5], [-505, 52, 10, 10, 5],
  [-470, -52, 3, 11, 6], [-380, -112, 1, 12, 6], [-290, -82, 0, 11, 6],
  [-228, -18, 0, 10, 7],
];

export const SECTOR_NAMES = ["", "Starting Outpost", "Golden Dunes", "Red Canyon", "The Oasis", "Broken Ridge", "Dust Valley", "Final Straight"];
export const WATER_LEVEL = -2.35;
export const SPACING = 2;
export const CHECKPOINTS = 24;

export interface Sample {
  x: number; z: number; y: number;
  tx: number; tz: number; // unit tangent
  hw: number; sector: number;
  curv: number; bank: number;
  run: number; // driveable run-off beyond half width
  line: number; // racing line lateral offset (+ = right)
  speed: number; // planned speed m/s
}

export interface Ramp { s: number; up: number; down: number; h: number; latMin: number; latMax: number }

export interface Nearest { i: number; s: number; lat: number }

export class Track {
  samples: Sample[] = [];
  length = 0;
  ramps: Ramp[] = [];
  waterStart = 0;
  waterEnd = 0;
  // Heightfield shared by rendering and physics.
  cell = 2.5;
  minX = 0; minZ = 0; nx = 0; nz = 0;
  heights!: Float32Array;
  distField!: Float32Array; // distance to centreline (capped)
  latField!: Float32Array;
  sField!: Float32Array;

  constructor() {
    this.buildCentreline();
    this.buildRacingLine();
    this.buildHeightfield();
  }

  private buildCentreline() {
    const n = CONTROL.length;
    const dense: number[][] = [];
    for (let i = 0; i < n; i++) {
      const p = [CONTROL[mod(i - 1, n)], CONTROL[i], CONTROL[(i + 1) % n], CONTROL[(i + 2) % n]];
      for (let k = 0; k < 40; k++) {
        const t = k / 40;
        const cr = (c: number) =>
          0.5 * (2 * p[1][c] + (-p[0][c] + p[2][c]) * t + (2 * p[0][c] - 5 * p[1][c] + 4 * p[2][c] - p[3][c]) * t * t + (-p[0][c] + 3 * p[1][c] - 3 * p[2][c] + p[3][c]) * t * t * t);
        dense.push([cr(0), cr(1), cr(2), lerp(p[1][3], p[2][3], t), t < 0.5 ? p[1][4] : p[2][4]]);
      }
    }
    const cum = [0];
    for (let i = 1; i <= dense.length; i++) {
      const a = dense[i - 1], b = dense[i % dense.length];
      cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    const total = cum[cum.length - 1];
    const count = Math.round(total / SPACING);
    this.length = count * SPACING;
    // start line is at control point (0,0)
    const startOffset = cum[40];
    let j = 0;
    const raw: number[][] = [];
    const order: number[] = [];
    for (let i = 0; i < count; i++) order.push(mod(startOffset + (i * total) / count, total));
    for (const d of order) {
      if (d < cum[j]) j = 0;
      while (cum[j + 1] < d) j++;
      const a = dense[j], b = dense[(j + 1) % dense.length];
      const t = (d - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j]);
      raw.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t), lerp(a[3], b[3], t), a[4]]);
    }
    for (let i = 0; i < count; i++) {
      const prev = raw[mod(i - 1, count)], next = raw[(i + 1) % count];
      const tx = next[0] - prev[0], tz = next[1] - prev[1];
      const l = Math.hypot(tx, tz);
      // smooth elevation over a window to remove kinks
      let y = 0;
      for (let k = -8; k <= 8; k++) y += raw[mod(i + k, count)][2];
      const sec = raw[i][4];
      this.samples.push({ x: raw[i][0], z: raw[i][1], y: y / 17, tx: tx / l, tz: tz / l, hw: raw[i][3], sector: sec, curv: 0, bank: 0, run: 0, line: 0, speed: 60 });
    }
    const runBySector = [0, 7, 14, 2.2, 8, 4, 12, 7];
    for (let i = 0; i < count; i++) {
      const a = this.samples[mod(i - 4, count)], b = this.samples[(i + 4) % count];
      const cross = a.tx * b.tz - a.tz * b.tx; // + = turning right
      const s = this.samples[i];
      s.curv = Math.asin(clamp(cross, -1, 1)) / (8 * SPACING);
      let run = 0;
      for (let k = -12; k <= 12; k++) run += runBySector[this.samples[mod(i + k, count)].sector];
      s.run = run / 25;
    }
    for (let i = 0; i < count; i++) {
      let c = 0;
      for (let k = -10; k <= 10; k++) c += this.samples[mod(i + k, count)].curv;
      // bank into the turn (positive bank raises the left side)
      this.samples[i].bank = clamp((c / 21) * 3.2, -0.11, 0.11);
    }
    const sOf = (x: number, z: number) => this.globalNearest(x, z) * SPACING;
    const rampS = sOf(-428, 215);
    this.ramps = [
      // Broken Ridge: the big risk/reward kicker (bypass lane on the right)
      { s: rampS, up: 20, down: 7, h: 2.1, latMin: -20, latMax: 2.5 },
      { s: sOf(368, 135), up: 14, down: 14, h: 0.9, latMin: -30, latMax: 30 },
      { s: sOf(332, 285), up: 14, down: 14, h: 0.8, latMin: -30, latMax: 30 },
    ];
    const wet = this.samples.map((s, i) => ({ s, i })).filter((o) => o.s.sector === 4 && o.s.y < -2.1);
    this.waterStart = (wet[0]?.i ?? 0) * SPACING;
    this.waterEnd = (wet[wet.length - 1]?.i ?? 0) * SPACING;
  }

  private buildRacingLine() {
    const n = this.samples.length;
    const off = new Float64Array(n);
    const S = this.samples;
    const px = (i: number) => S[i].x - S[i].tz * off[i];
    const pz = (i: number) => S[i].z + S[i].tx * off[i];
    for (const span of [16, 8, 4, 2]) {
      for (let it = 0; it < 120; it++) {
        for (let i = 0; i < n; i++) {
          const a = mod(i - span, n), b = (i + span) % n;
          const mx = (px(a) + px(b)) / 2, mz = (pz(a) + pz(b)) / 2;
          const want = (mx - S[i].x) * -S[i].tz + (mz - S[i].z) * S[i].tx;
          const lim = Math.max(1, S[i].hw - 2.6);
          off[i] = clamp(lerp(off[i], want, 0.5), -lim, lim);
        }
      }
    }
    for (let i = 0; i < n; i++) S[i].line = off[i];
    // speed profile: curvature of racing line, then backward braking pass
    for (let i = 0; i < n; i++) {
      const a = mod(i - 5, n), b = (i + 5) % n;
      const ax = px(i) - px(a), az = pz(i) - pz(a), bx = px(b) - px(i), bz = pz(b) - pz(i);
      const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
      const ang = Math.abs(Math.atan2(ax * bz - az * bx, ax * bx + az * bz));
      const k = ang / ((la + lb) / 2);
      const grip = S[i].sector === 4 ? 0.82 : S[i].sector === 6 || S[i].sector === 2 ? 0.93 : 1;
      S[i].speed = Math.min(66, Math.sqrt((14.5 * grip) / Math.max(k, 1e-4)));
    }
    for (let pass = 0; pass < 2; pass++)
      for (let i = n - 1; i >= 0; i--) {
        const next = S[(i + 1) % n].speed;
        S[i].speed = Math.min(S[i].speed, Math.sqrt(next * next + 2 * 11 * SPACING));
      }
  }

  private buildHeightfield() {
    const S = this.samples;
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (const s of S) {
      minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x);
      minZ = Math.min(minZ, s.z); maxZ = Math.max(maxZ, s.z);
    }
    const pad = 170;
    const c = this.cell;
    this.minX = Math.floor(minX - pad);
    this.minZ = Math.floor(minZ - pad);
    this.nx = Math.ceil((maxX + pad - this.minX) / c) + 1;
    this.nz = Math.ceil((maxZ + pad - this.minZ) / c) + 1;
    const total = this.nx * this.nz;
    const dist = (this.distField = new Float32Array(total).fill(999));
    this.latField = new Float32Array(total);
    this.sField = new Float32Array(total);
    const R = 64;
    for (let i = 0; i < S.length; i++) {
      const s = S[i];
      const x0 = Math.max(0, Math.floor((s.x - R - this.minX) / c)), x1 = Math.min(this.nx - 1, Math.ceil((s.x + R - this.minX) / c));
      const z0 = Math.max(0, Math.floor((s.z - R - this.minZ) / c)), z1 = Math.min(this.nz - 1, Math.ceil((s.z + R - this.minZ) / c));
      for (let gz = z0; gz <= z1; gz++)
        for (let gx = x0; gx <= x1; gx++) {
          const dx = this.minX + gx * c - s.x, dz = this.minZ + gz * c - s.z;
          const d = Math.sqrt(dx * dx + dz * dz);
          const k = gz * this.nx + gx;
          if (d < dist[k]) {
            dist[k] = d;
            const along = clamp(dx * s.tx + dz * s.tz, -SPACING, SPACING);
            this.sField[k] = mod(i * SPACING + along, this.length);
            this.latField[k] = -dx * s.tz + dz * s.tx;
          }
        }
    }
    // smooth far-field base elevation
    const bc = 40;
    const bx = Math.ceil((this.nx * c) / bc) + 2, bz = Math.ceil((this.nz * c) / bc) + 2;
    const base = new Float32Array(bx * bz);
    for (let z = 0; z < bz; z++)
      for (let x = 0; x < bx; x++) {
        let w = 0, v = 0;
        for (let i = 0; i < S.length; i += 6) {
          const d = Math.hypot(this.minX + x * bc - S[i].x, this.minZ + z * bc - S[i].z);
          const wi = 1 / (d * d * d * d + 1e5);
          w += wi; v += wi * S[i].y;
        }
        base[z * bx + x] = v / w;
      }
    const h = (this.heights = new Float32Array(total));
    for (let gz = 0; gz < this.nz; gz++)
      for (let gx = 0; gx < this.nx; gx++) {
        const k = gz * this.nx + gx;
        const x = this.minX + gx * c, z = this.minZ + gz * c;
        const fx = (gx * c) / bc, fz = (gz * c) / bc;
        const ix = Math.floor(fx), iz = Math.floor(fz), ux = fx - ix, uz = fz - iz;
        const by = lerp(lerp(base[iz * bx + ix], base[iz * bx + ix + 1], ux), lerp(base[(iz + 1) * bx + ix], base[(iz + 1) * bx + ix + 1], ux), uz);
        const d = dist[k];
        const s = this.sField[k], lat = this.latField[k];
        const smp = S[Math.floor(s / SPACING) % S.length];
        const duneShape = Math.pow(1 - Math.abs(fbm(x * 0.012 + fbm(x * 0.004, z * 0.004) * 3, z * 0.019, 3) * 2 - 1), 2.2);
        let natural = by + duneShape * 8 - 2.5 + fbm(x * 0.05, z * 0.05, 3) * 1.2;
        if (d >= 60) { h[k] = natural; continue; }
        const canyon = this.sectorWeight(s, 3), ridge = this.sectorWeight(s, 5), oasis = this.sectorWeight(s, 4), flat = this.sectorWeight(s, 1) + this.sectorWeight(s, 7);
        const road = this.roadHeight(s, lat, x, z);
        const edge = smp.hw + 1;
        natural = lerp(natural, by + (natural - by) * 0.25 - 0.5, clamp(flat, 0, 1));
        natural = lerp(natural, smp.y - 9 + fbm(x * 0.03, z * 0.03, 3) * 4, ridge);
        const pool = smooth(smp.hw + 3, smp.hw + 9, d) * (1 - smooth(34, 48, d)) * smooth(0.36, 0.52, fbm(x * 0.028 + 7, z * 0.028 + 3, 3));
        natural = lerp(natural, smp.y + 0.55 + fbm(x * 0.03, z * 0.03) * 1.5 - pool * 2.6, oasis);
        const blendStart = edge + ridge * smp.run;
        let v = lerp(road, natural, smooth(blendStart, blendStart + 16 + 18 * (1 - ridge) * (1 - oasis), d));
        if (canyon > 0.001) {
          const wallFrom = smp.hw + smp.run + 0.5;
          const rise = smooth(wallFrom, wallFrom + 6 + fbm(x * 0.08, z * 0.08) * 6, d);
          let wall = 17 + fbm(x * 0.035, z * 0.035, 4) * 18;
          wall = Math.floor(wall / 3.5) * 3.5 + smooth(0.55, 1, (wall / 3.5) % 1) * 3.5; // strata terraces
          const fall = 1 - smooth(40, 60, d) * 0.6;
          v = lerp(v, road + rise * wall * fall, canyon * smooth(wallFrom - 1, wallFrom + 2, d));
        }
        h[k] = lerp(v, natural, smooth(46, 60, d) * (1 - canyon));
      }
    const src = h.slice();
    const W = this.nx;
    for (let pass = 0; pass < 2; pass++) {
      if (pass) src.set(h);
      for (let gz = 1; gz < this.nz - 1; gz++)
        for (let gx = 1; gx < W - 1; gx++) {
          const k = gz * W + gx;
          const smp = S[Math.floor(this.sField[k] / SPACING) % S.length];
          if (dist[k] < smp.hw + 2 || smp.sector === 3) continue;
          h[k] = (src[k] * 4 + (src[k - 1] + src[k + 1] + src[k - W] + src[k + W]) * 2 + src[k - W - 1] + src[k - W + 1] + src[k + W - 1] + src[k + W + 1]) / 16;
        }
    }
  }

  private sectorWeight(s: number, sector: number) {
    let w = 0;
    const i = Math.floor(s / SPACING);
    const n = this.samples.length;
    for (let k = -24; k <= 24; k += 4) if (this.samples[mod(i + k, n)].sector === sector) w++;
    return w / 13;
  }

  rampHeight(s: number, lat: number) {
    let h = 0;
    for (const r of this.ramps) {
      let d = s - r.s;
      if (d > this.length / 2) d -= this.length;
      if (d < -this.length / 2) d += this.length;
      if (d < -r.up || d > r.down) continue;
      const lw = smooth(r.latMin - 1.5, r.latMin, lat) * (1 - smooth(r.latMax, r.latMax + 2, lat));
      const t = d < 0 ? Math.pow(1 + d / r.up, 1.4) : 1 - smooth(0, r.down, d);
      h += r.h * t * lw;
    }
    return h;
  }

  private roadHeight(s: number, lat: number, x: number, z: number) {
    const S = this.samples;
    const f = s / SPACING;
    const i = Math.floor(f) % S.length;
    const a = S[i], b = S[(i + 1) % S.length];
    const t = f - Math.floor(f);
    const l = clamp(lat, -a.hw, a.hw);
    const rough = a.sector === 5 || a.sector === 3 ? (fbm(x * 0.22, z * 0.22, 2) - 0.5) * 0.28 : (fbm(x * 0.13, z * 0.13, 2) - 0.5) * 0.14;
    return lerp(a.y, b.y, t) - l * lerp(a.bank, b.bank, t) + this.rampHeight(s, lat) + rough;
  }

  /** Exact height of the rendered triangle under (x,z). */
  height(x: number, z: number) {
    const fx = clamp((x - this.minX) / this.cell, 0, this.nx - 1.001);
    const fz = clamp((z - this.minZ) / this.cell, 0, this.nz - 1.001);
    const ix = Math.floor(fx), iz = Math.floor(fz);
    const u = fx - ix, v = fz - iz;
    const k = iz * this.nx + ix;
    const h = this.heights;
    if (u + v <= 1) return h[k] + (h[k + 1] - h[k]) * u + (h[k + this.nx] - h[k]) * v;
    const d = h[k + this.nx + 1];
    return d + (h[k + this.nx] - d) * (1 - u) + (h[k + 1] - d) * (1 - v);
  }

  normal(x: number, z: number, out: { x: number; y: number; z: number }) {
    const e = 1.2;
    const dx = this.height(x + e, z) - this.height(x - e, z);
    const dz = this.height(x, z + e) - this.height(x, z - e);
    const l = Math.hypot(dx, 2 * e, dz);
    out.x = -dx / l; out.y = (2 * e) / l; out.z = -dz / l;
    return out;
  }

  globalNearest(x: number, z: number) {
    let best = 0, bd = 1e12;
    this.samples.forEach((s, i) => {
      const d = (s.x - x) ** 2 + (s.z - z) ** 2;
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  }

  /** Local search around a hint index: progress cannot jump across the circuit. */
  nearest(x: number, z: number, hint: number, out: Nearest) {
    const S = this.samples, n = S.length;
    let best = hint, bd = 1e12;
    for (let k = -10; k <= 10; k++) {
      const i = mod(hint + k, n);
      const d = (S[i].x - x) ** 2 + (S[i].z - z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    const s = S[best];
    const dx = x - s.x, dz = z - s.z;
    out.i = best;
    out.s = mod(best * SPACING + clamp(dx * s.tx + dz * s.tz, -SPACING, SPACING), this.length);
    out.lat = -dx * s.tz + dz * s.tx;
    return out;
  }

  sampleAt(s: number) {
    return this.samples[Math.floor(mod(s, this.length) / SPACING) % this.samples.length];
  }

  /** World position at arc length s with lateral offset. */
  point(s: number, lat: number, out: { x: number; z: number }) {
    const S = this.samples;
    const f = mod(s, this.length) / SPACING;
    const i = Math.floor(f) % S.length;
    const a = S[i], b = S[(i + 1) % S.length];
    const t = f - Math.floor(f);
    out.x = lerp(a.x, b.x, t) - a.tz * lat;
    out.z = lerp(a.z, b.z, t) + a.tx * lat;
    return out;
  }

  surface(x: number, z: number, s: number, lat: number): SurfaceId {
    const smp = this.sampleAt(s);
    if (smp.sector === 4) {
      if (this.height(x, z) < WATER_LEVEL) return "water";
      if (this.height(x, z) < WATER_LEVEL + 0.55) return "wet";
    }
    if (Math.abs(lat) > smp.hw + 0.5) return "offroad";
    if (smp.sector === 3 || smp.sector === 5) return "rock";
    if (smp.sector === 6 || (smp.sector === 2 && Math.abs(lat - smp.line) > 4)) return "loose";
    return "compact";
  }
}

let cached: Track | null = null;
export const getTrack = () => (cached ??= new Track());
