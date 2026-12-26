import * as THREE from "three";
import { shared } from "./shared";

/** Pooled point-sprite particles (dust, spray, sparks, debris). */
export class Particles {
  points: THREE.Points;
  private pos: Float32Array;
  private vel: Float32Array;
  private col: Float32Array;
  private data: Float32Array; // size, alpha
  private life: Float32Array;
  private max: Float32Array;
  private base: Float32Array; // start size, growth, start alpha, gravity, drag
  private cursor = 0;
  budget: number;
  active = 0;

  constructor(private capacity: number, additive: boolean) {
    this.budget = capacity;
    this.pos = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 3);
    this.data = new Float32Array(capacity * 2);
    this.life = new Float32Array(capacity);
    this.max = new Float32Array(capacity);
    this.base = new Float32Array(capacity * 5);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aColor", new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aData", new THREE.BufferAttribute(this.data, 2).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uScale: { value: 600 } },
      vertexShader: `
        attribute vec3 aColor; attribute vec2 aData; uniform float uScale; varying vec3 vC; varying float vA; varying float vSeed;
        void main(){
          vec4 mv = modelViewMatrix * vec4(position,1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = min(aData.x * uScale / max(0.1, -mv.z), 420.0);
          vC = aColor; vSeed = fract(float(gl_VertexID) * 0.618);
          // fade near the camera so dust never blinds the driver
          vA = aData.y * smoothstep(1.5, ${additive ? "3.0" : "8.5"}, -mv.z);
          if (vA <= 0.003) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: `
        varying vec3 vC; varying float vA; varying float vSeed;
        float h(vec2 p){ return fract(sin(dot(p, vec2(41.3,289.1))) * 43758.5453); }
        float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
        void main(){
          vec2 p = gl_PointCoord - 0.5;
          float d = length(p) * 2.0;
          float a = smoothstep(1.0, 0.1, d) * (0.45 + 0.9 * n(p * 5.0 + vSeed * 40.0));
          if (a * vA < 0.004) discard;
          gl_FragColor = vec4(vC * ${additive ? "3.5" : "(1.0 + 0.25 * -p.y)"}, a * vA);
        }`,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
  }

  setScale(v: number) {
    (this.points.material as THREE.ShaderMaterial).uniforms.uScale.value = v;
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, color: THREE.Color, size: number, grow: number, alpha: number, life: number, gravity = 0, drag = 1.2) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.budget;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.col.set([color.r, color.g, color.b], i * 3);
    this.base.set([size, grow, alpha, gravity, drag], i * 5);
    this.life[i] = this.max[i] = life;
  }

  update(dt: number) {
    const wx = shared.uWind.value.x, wz = shared.uWind.value.y;
    let n = 0;
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i] <= 0) { this.data[i * 2 + 1] = 0; continue; }
      n++;
      this.life[i] -= dt;
      const b = i * 5, v = i * 3;
      const k = Math.max(0, 1 - this.base[b + 4] * dt);
      this.vel[v] = this.vel[v] * k + wx * dt * 1.6;
      this.vel[v + 1] = this.vel[v + 1] * k - this.base[b + 3] * dt;
      this.vel[v + 2] = this.vel[v + 2] * k + wz * dt * 1.6;
      this.pos[v] += this.vel[v] * dt;
      this.pos[v + 1] += this.vel[v + 1] * dt;
      this.pos[v + 2] += this.vel[v + 2] * dt;
      const t = 1 - Math.max(0, this.life[i]) / this.max[i];
      this.data[i * 2] = this.base[b] + this.base[b + 1] * t;
      this.data[i * 2 + 1] = this.base[b + 2] * Math.min(1, t * 9) * (1 - t) * (this.life[i] > 0 ? 1 : 0);
    }
    this.active = n;
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.aColor.needsUpdate = true;
    g.attributes.aData.needsUpdate = true;
  }

  clear() {
    this.life.fill(0);
    this.update(0);
  }
}

/** Ring buffer of terrain-aligned tyre mark quads. Memory use is fixed. */
export class TyreTracks {
  mesh: THREE.Mesh;
  private pos: Float32Array;
  private info: Float32Array; // birth, strength, u
  private head = 0;
  private dirty = false;

  constructor(private segments = 3200) {
    this.pos = new Float32Array(segments * 4 * 3);
    this.info = new Float32Array(segments * 4 * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute("aInfo", new THREE.BufferAttribute(this.info, 3));
    const idx: number[] = [];
    for (let i = 0; i < segments; i++) {
      const a = i * 4;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    g.setIndex(idx);
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
      uniforms: { uTime: shared.uTime },
      vertexShader: "attribute vec3 aInfo; varying vec3 vI; void main(){ vI = aInfo; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: `
        uniform float uTime; varying vec3 vI;
        void main(){
          float fade = 1.0 - clamp((uTime - vI.x - 14.0) / 22.0, 0.0, 1.0);
          float edge = smoothstep(0.0, 0.2, vI.z) * smoothstep(1.0, 0.8, vI.z);
          float tread = 0.78 + 0.22 * step(0.5, fract(vI.z * 4.0));
          gl_FragColor = vec4(0.11, 0.055, 0.025, vI.y * fade * edge * tread);
        }`,
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  add(a: THREE.Vector3, b: THREE.Vector3, sideX: number, sideZ: number, strength: number, height: (x: number, z: number) => number) {
    const i = this.head;
    this.head = (this.head + 1) % this.segments;
    const corners = [[a, -1, 0], [a, 1, 1], [b, -1, 0], [b, 1, 1]] as const;
    corners.forEach(([p, s, u], k) => {
      const x = p.x + sideX * s * 0.2, z = p.z + sideZ * s * 0.2;
      this.pos.set([x, height(x, z) + 0.035, z], (i * 4 + k) * 3);
      this.info.set([shared.uTime.value, strength, u], (i * 4 + k) * 3);
    });
    this.dirty = true;
  }

  flush() {
    if (!this.dirty) return;
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.attributes.aInfo.needsUpdate = true;
    this.dirty = false;
  }

  clear() {
    this.pos.fill(0);
    this.info.fill(0);
    this.dirty = true;
    this.flush();
  }
}
