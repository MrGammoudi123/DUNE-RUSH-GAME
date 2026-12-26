import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Track, WATER_LEVEL } from "../track/track";
import { clamp, fbm, mod, noise2, rng, smooth } from "../utils/math";
import { foliageMaterial, shared, SUN_DIR } from "./shared";
import { banner, textTexture, type PBRSet } from "./textures";

export interface Environment {
  group: THREE.Group;
  startLamps: THREE.MeshStandardMaterial[];
  update(t: number): void;
}

export function makeSky() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { uSun: { value: SUN_DIR }, uTime: shared.uTime },
    vertexShader: "varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }",
    fragmentShader: `
      uniform vec3 uSun; uniform float uTime; varying vec3 vDir;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
      void main(){
        vec3 d = normalize(vDir);
        float up = clamp(d.y, 0.0, 1.0);
        vec3 zenith = vec3(0.13, 0.27, 0.55), mid = vec3(0.42, 0.56, 0.74), horizon = vec3(0.95, 0.68, 0.45);
        vec3 col = mix(horizon, mid, smoothstep(0.0, 0.18, up));
        col = mix(col, zenith, smoothstep(0.15, 0.75, up));
        float s = max(dot(d, uSun), 0.0);
        col += vec3(1.0, 0.55, 0.22) * pow(s, 8.0) * 0.45 + vec3(1.0, 0.82, 0.55) * pow(s, 90.0) * 0.8;
        col += vec3(1.0, 0.9, 0.7) * smoothstep(0.99955, 0.99975, s) * 14.0;
        if (d.y > 0.02) {
          vec2 uv = d.xz / (d.y + 0.12) + uTime * 0.004;
          float c = n(uv*1.3)*0.55 + n(uv*3.1)*0.28 + n(uv*9.0)*0.17;
          c = smoothstep(0.55, 0.85, c) * smoothstep(0.02, 0.25, d.y);
          col = mix(col, vec3(1.0, 0.82, 0.66), c * 0.55);
        }
        if (d.y < 0.0) col = mix(horizon, vec3(0.45, 0.28, 0.17), smoothstep(0.0, -0.25, d.y));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), mat);
  sky.frustumCulled = false;
  sky.scale.setScalar(2000);
  sky.renderOrder = -10;
  return sky;
}

function rockGeometry(seed: number, height: number, radius: number, detail = 14, strata = true) {
  const g = new THREE.CylinderGeometry(radius * 0.72, radius * 1.15, height, detail, Math.max(3, Math.round(height / 1.6)), false);
  const p = g.attributes.position as THREE.BufferAttribute;
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const a = Math.atan2(z, x);
    const band = strata ? (noise2(seed, (y / height) * 9 + seed) - 0.5) * 0.55 : 0;
    const k = 1 + band + (fbm(a * 2.2 + seed, y * 0.28, 4) - 0.5) * 0.9;
    p.setXYZ(i, x * k, y + (fbm(x * 0.4 + seed, z * 0.4, 3) - 0.5) * 1.4, z * k);
    uv.setXY(i, (uv.getX(i) * radius * 6) / 8, y / 8);
  }
  g.computeVertexNormals();
  return g;
}

function boulder(seed: number) {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 0.65 + fbm(x * 1.7 + seed, y * 1.7 + z * 2.3, 3) * 0.8;
    p.setXYZ(i, x * k, y * k * 0.7, z * k);
  }
  g.computeVertexNormals();
  return g;
}

function bakeSway(g: THREE.BufferGeometry, fn: (x: number, y: number, z: number) => number) {
  const p = g.attributes.position as THREE.BufferAttribute;
  const s = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) s[i] = fn(p.getX(i), p.getY(i), p.getZ(i));
  g.setAttribute("aSway", new THREE.BufferAttribute(s, 1));
  return g;
}

function frondGeometry() {
  const list: THREE.BufferGeometry[] = [];
  for (let f = 0; f < 9; f++) {
    const a = (f / 9) * Math.PI * 2 + (f % 2) * 0.3;
    const lift = f % 2 ? 0.5 : 0.95;
    const g = new THREE.PlaneGeometry(1.5, 4.4, 2, 9);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const t = (p.getY(i) + 2.2) / 4.4;
      // jagged leaflets
      const w = p.getX(i) * Math.sin(Math.min(1, t * 0.95 + 0.05) * Math.PI) * (Math.round((t * 9) % 2) ? 1 : 0.55);
      const reach = t * 4.2;
      p.setXYZ(i, w, Math.sin(t * 2.6) * lift * 1.5 - t * t * 1.6 - Math.abs(w) * 0.25, reach);
    }
    g.rotateY(a);
    g.computeVertexNormals();
    list.push(g);
  }
  return bakeSway(mergeGeometries(list)!, (x, _y, z) => Math.hypot(x, z) / 4);
}

function shrubGeometry() {
  const list: THREE.BufferGeometry[] = [];
  const random = rng(5);
  for (let i = 0; i < 46; i++) {
    const g = new THREE.PlaneGeometry(0.07 + random() * 0.08, 0.6 + random() * 0.7, 1, 2);
    g.translate(0, 0.4, 0);
    g.rotateZ((random() - 0.5) * 1.7);
    g.rotateX((random() - 0.5) * 1.7);
    g.rotateY(random() * 6.3);
    list.push(g);
  }
  return bakeSway(mergeGeometries(list)!, (_x, y) => clamp(y, 0, 1.2));
}

function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, places: { p: THREE.Vector3; s: THREE.Vector3; r: number; c?: THREE.Color }[], shadow = true) {
  const m = new THREE.InstancedMesh(geo, mat, places.length);
  const o = new THREE.Object3D();
  places.forEach((it, i) => {
    o.position.copy(it.p);
    o.scale.copy(it.s);
    o.rotation.set(0, it.r, 0);
    o.updateMatrix();
    m.setMatrixAt(i, o.matrix);
    if (it.c) m.setColorAt(i, it.c);
  });
  m.castShadow = shadow;
  m.receiveShadow = true;
  m.computeBoundingSphere();
  return m;
}

/** Splits instances spatially so frustum culling stays effective. */
function clustered(geo: THREE.BufferGeometry, mat: THREE.Material, places: Parameters<typeof instanced>[2], shadow = true) {
  const g = new THREE.Group();
  const buckets = new Map<string, typeof places>();
  for (const p of places) {
    const k = `${Math.floor(p.p.x / 220)},${Math.floor(p.p.z / 220)}`;
    (buckets.get(k) ?? buckets.set(k, []).get(k)!).push(p);
  }
  buckets.forEach((b) => g.add(instanced(geo, mat, b, shadow)));
  return g;
}

/** Bakes hundreds of small static meshes into one draw call per material and area. */
function mergeStatic(root: THREE.Group, keep: THREE.Material[]) {
  root.updateMatrixWorld(true);
  const buckets = new Map<string, { mat: THREE.Material; cast: boolean; geos: THREE.BufferGeometry[] }>();
  const done: THREE.Mesh[] = [];
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o instanceof THREE.InstancedMesh || o.userData.dynamic) return;
    const mat = o.material as THREE.Material;
    if (keep.includes(mat) || o.matrixWorld.determinant() < 0) return;
    const e = o.matrixWorld.elements;
    const key = `${mat.uuid}|${Math.floor(e[12] / 250)}|${Math.floor(e[14] / 250)}|${o.castShadow}`;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { mat, cast: o.castShadow, geos: [] }));
    let g = o.geometry.clone();
    if (g.index) g = g.toNonIndexed();
    for (const name of Object.keys(g.attributes)) if (!["position", "normal", "uv"].includes(name)) g.deleteAttribute(name);
    b.geos.push(g.applyMatrix4(o.matrixWorld));
    done.push(o);
  });
  done.forEach((m) => m.removeFromParent());
  for (const b of buckets.values()) {
    const g = mergeGeometries(b.geos, false);
    b.geos.forEach((x) => x.dispose());
    if (!g) continue;
    const mesh = new THREE.Mesh(g, b.mat);
    mesh.castShadow = b.cast;
    mesh.receiveShadow = true;
    root.add(mesh);
  }
}

export function buildEnvironment(track: Track, rock: PBRSet, density: number): Environment {
  const group = new THREE.Group();
  const random = rng(1234);
  const L = track.length;
  const rockMat = new THREE.MeshStandardMaterial({ map: rock.map, normalMap: rock.normalMap, roughnessMap: rock.roughnessMap, aoMap: rock.aoMap, roughness: 1, color: 0xf2e2d4 });
  const darkRock = rockMat.clone();
  darkRock.color.set(0xb89a88);
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const at = (s: number, lat: number, dy = 0) => {
    const p = track.point(s, lat, { x: 0, z: 0 });
    return V(p.x, track.height(p.x, p.z) + dy, p.z);
  };
  const heading = (s: number) => {
    const m = track.sampleAt(s);
    return Math.atan2(m.tx, m.tz);
  };
  const trackDist = (x: number, z: number) => {
    let best = 1e9;
    for (let i = 0; i < track.samples.length; i += 4) {
      const s = track.samples[i];
      best = Math.min(best, (s.x - x) ** 2 + (s.z - z) ** 2);
    }
    return Math.sqrt(best);
  };

  /* boundary rocks: every place the simulation stops a car has a visible object */
  const borders: Parameters<typeof instanced>[2] = [];
  for (let s = 0; s < L; s += 3.6) {
    const m = track.sampleAt(s);
    if (m.sector === 1 || m.sector === 7) continue;
    for (const side of [-1, 1]) {
      const p = at(s, side * (m.hw + m.run + 0.45 + random() * 0.5), 0.15);
      const big = 0.5 + random() * 0.55;
      borders.push({ p, s: V(big, big * (0.8 + random() * 0.7), big), r: random() * 6.3 });
    }
  }
  group.add(clustered(boulder(3), darkRock, borders, true));

  /* scattered stones and shrubs */
  const stones: Parameters<typeof instanced>[2] = [], shrubs: Parameters<typeof instanced>[2] = [], pebbles: Parameters<typeof instanced>[2] = [];
  for (let i = 0; i < 9000 * density; i++) {
    const s = random() * L;
    const m = track.sampleAt(s);
    const side = random() < 0.5 ? -1 : 1;
    const off = m.hw + m.run + 1.5 + Math.pow(random(), 2) * 70;
    const p = at(s, side * off);
    if (trackDist(p.x, p.z) < m.hw + m.run * 0.7 + 1) continue;
    const wet = m.sector === 4;
    if (p.y < WATER_LEVEL + 0.1 && wet) continue;
    const roll = random();
    if (roll < (wet ? 0.6 : 0.22)) shrubs.push({ p, s: V(1, 1, 1).multiplyScalar(0.6 + random() * (wet ? 1.3 : 0.7)), r: random() * 6.3, c: new THREE.Color(wet ? 0x6f8f3a : random() < 0.5 ? 0x8d8448 : 0xa07a45) });
    else if (roll < 0.95) {
      const big = 0.18 + Math.pow(random(), 4) * 2.2;
      stones.push({ p, s: V(big, big, big), r: random() * 6.3 });
    }
  }
  for (let i = 0; i < 5000 * density; i++) {
    const s = random() * L;
    const m = track.sampleAt(s);
    const p = at(s, (random() < 0.5 ? -1 : 1) * (m.hw * (0.75 + random() * 0.6)), 0.02);
    const k = 0.05 + random() * 0.11;
    pebbles.push({ p, s: V(k, k, k), r: random() * 6 });
  }
  group.add(clustered(boulder(11), rockMat, stones));
  group.add(clustered(boulder(7), darkRock, pebbles, false));
  const shrubMat = foliageMaterial({ color: 0xffffff }, 0.12, 0.55);
  group.add(clustered(shrubGeometry(), shrubMat, shrubs, false));

  /* oasis palms */
  const trunkGeo = new THREE.CylinderGeometry(0.22, 0.4, 7, 8, 14);
  {
    const p = trunkGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) + 3.5;
      const k = 1 + (Math.floor(y * 3) % 2) * 0.16;
      p.setXYZ(i, p.getX(i) * k + (y / 7) ** 2 * 0.9, y, p.getZ(i) * k);
    }
    trunkGeo.computeVertexNormals();
  }
  const trunks: Parameters<typeof instanced>[2] = [], crowns: Parameters<typeof instanced>[2] = [];
  for (let i = 0; i < 110; i++) {
    const s = track.waterStart - 60 + random() * (track.waterEnd - track.waterStart + 130);
    const m = track.sampleAt(s);
    const p = at(s, (random() < 0.5 ? -1 : 1) * (m.hw + m.run + 2 + random() * 32));
    if (p.y < WATER_LEVEL - 0.2 || trackDist(p.x, p.z) < m.hw + 5) continue;
    const k = 0.7 + random() * 0.6, r = random() * 6.3;
    trunks.push({ p, s: V(k, k, k), r });
    crowns.push({ p: V(p.x + Math.cos(r) * 0.9 * k, p.y + 7 * k, p.z - Math.sin(r) * 0.9 * k), s: V(k, k, k), r: random() * 6.3 });
  }
  const bark = new THREE.MeshStandardMaterial({ color: 0x6b4a2c, roughness: 0.95, normalMap: rock.normalMap });
  group.add(instanced(trunkGeo, bark, trunks));
  group.add(instanced(frondGeometry(), foliageMaterial({ color: 0x4f7d28 }, 0.3, 0.8), crowns));

  /* canyon walls: rock towers and arches */
  const towers = [1, 2, 3, 4].map((k) => rockGeometry(k * 3.1, 16, 4.2));
  const towerPlaces: Parameters<typeof instanced>[2][] = [[], [], [], []];
  for (let s = 0; s < L; s += 9) {
    const m = track.sampleAt(s);
    if (m.sector !== 3) continue;
    for (const side of [-1, 1]) {
      if (random() < 0.28) continue;
      const lat = side * (m.hw + m.run + 7 + random() * 7);
      const p = at(s + random() * 6, lat);
      if (trackDist(p.x, p.z) < m.hw + m.run + 6) continue;
      const k = 0.65 + random() * 0.8;
      p.y += 3 * k - 4;
      towerPlaces[Math.floor(random() * 4)].push({ p, s: V(k, k * (0.7 + random() * 0.8), k), r: random() * 6.3 });
    }
  }
  towers.forEach((g, i) => group.add(instanced(g, rockMat, towerPlaces[i])));

  const arch = (s: number, seed: number) => {
    const m = track.sampleAt(s);
    const R = m.hw + m.run + 3.2;
    const g = new THREE.TorusGeometry(R, 2.4, 18, 64, Math.PI);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const a = Math.atan2(y, x);
      const cx = Math.cos(a) * R, cy = Math.sin(a) * R;
      const band = (noise2(seed, cy * 1.1) - 0.5) * 0.45;
      const k = 0.35 + fbm(a * 7 + seed, z * 0.9 + Math.hypot(x, y) * 0.6, 4) * 1.5 + band + (Math.abs(Math.cos(a)) ** 3) * 0.8;
      p.setXYZ(i, cx + (x - cx) * k, (cy + (y - cy) * k) * 0.92, z * k * 1.25);
    }
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, rockMat);
    const c = at(s, 0);
    mesh.position.set(c.x, c.y - 1, c.z);
    mesh.rotation.y = heading(s);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  };
  const sectorS = (sector: number, f: number) => {
    const ids = track.samples.map((m, i) => (m.sector === sector ? i : -1)).filter((i) => i >= 0);
    return ids[Math.floor(ids.length * f)] * 2;
  };
  arch(sectorS(3, 0.22), 2);
  arch(sectorS(3, 0.68), 9);

  /* landmarks: twin spires on the ridge, great mesas on the horizon */
  const spire = rockGeometry(17, 38, 5, 16);
  for (const [f, lat, k] of [[0.45, -34, 1], [0.52, -42, 0.7], [0.1, 40, 0.8]] as const) {
    const s = sectorS(5, f);
    const m = new THREE.Mesh(spire, rockMat);
    m.position.copy(at(s, lat, 14 * k - 3));
    m.scale.setScalar(k);
    m.castShadow = true;
    if (trackDist(m.position.x, m.position.z) > 20) group.add(m);
  }
  const mesa = [rockGeometry(31, 90, 70, 26), rockGeometry(47, 60, 100, 30), rockGeometry(53, 130, 40, 20)];
  const center = V(track.minX + (track.nx * track.cell) / 2, 0, track.minZ + (track.nz * track.cell) / 2);
  const farMat = darkRock.clone();
  farMat.color.set(0xd09a78);
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + random() * 0.2;
    const r = 800 + random() * 480;
    const m = new THREE.Mesh(mesa[i % 3], farMat);
    m.position.set(center.x + Math.cos(a) * r, 5 + random() * 20, center.z + Math.sin(a) * r * 0.82);
    m.scale.setScalar(0.6 + random() * 0.8);
    m.rotation.y = random() * 6;
    group.add(m);
  }
  // outer desert floor with distant dunes
  const ring = new THREE.PlaneGeometry(5200, 5200, 160, 160);
  ring.rotateX(-Math.PI / 2);
  const rp = ring.attributes.position as THREE.BufferAttribute;
  const hw = (track.nx * track.cell) / 2, hd = (track.nz * track.cell) / 2;
  for (let i = 0; i < rp.count; i++) {
    const x = rp.getX(i) + center.x, z = rp.getZ(i) + center.z;
    const out = Math.max(Math.abs(x - center.x) - hw, Math.abs(z - center.z) - hd);
    const dunes = Math.pow(1 - Math.abs(fbm(x * 0.004, z * 0.006, 4) * 2 - 1), 2) * 48 * smooth(20, 320, out);
    rp.setXYZ(i, x, out < -20 ? -40 : dunes - 3, z);
  }
  ring.computeVertexNormals();
  group.add(new THREE.Mesh(ring, new THREE.MeshStandardMaterial({ color: 0xcf9258, roughness: 1 })));

  /* ---------- race infrastructure ---------- */
  const startLamps: THREE.MeshStandardMaterial[] = [];
  const steel = new THREE.MeshStandardMaterial({ color: 0x2a2c30, roughness: 0.45, metalness: 0.85 });
  const box = (w: number, h: number, d: number, mat: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const sign = (tex: THREE.Texture, w: number, h: number, parent: THREE.Object3D, x: number, y: number, z: number, ry = 0) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8, side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.rotation.y = ry;
    parent.add(m);
    return m;
  };
  const gate = new THREE.Group();
  const hwS = track.sampleAt(0).hw + 3;
  for (const x of [-hwS, hwS]) {
    for (const dz of [-0.6, 0.6]) box(0.3, 9, 0.3, steel, gate, x, 4.5, dz);
    for (let y = 0.8; y < 9; y += 1.4) box(0.1, 0.1, 1.3, steel, gate, x, y, 0);
  }
  box(hwS * 2 + 0.4, 0.35, 1.5, steel, gate, 0, 9, 0);
  box(hwS * 2, 0.25, 1.5, steel, gate, 0, 6.8, 0);
  sign(banner("DUNE RUSH", "#14110f", "#ff7a1a", "THE RED MIRAGE • START / FINISH"), hwS * 1.5, 2.1, gate, 0, 7.95, -0.82, Math.PI);
  sign(banner("DUNE RUSH", "#14110f", "#ff7a1a", "THE RED MIRAGE • START / FINISH"), hwS * 1.5, 2.1, gate, 0, 7.95, 0.82);
  for (let i = 0; i < 5; i++) {
    const mat = new THREE.MeshStandardMaterial({ color: 0x220806, emissive: 0xff1500, emissiveIntensity: 0 });
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.32, 16, 10), mat);
    lamp.position.set((i - 2) * 1.1, 6.25, -0.8);
    gate.add(lamp);
    box(0.85, 0.85, 0.2, steel, gate, (i - 2) * 1.1, 6.25, -0.65);
    startLamps.push(mat);
  }
  gate.position.copy(at(0, 0));
  gate.rotation.y = heading(0);
  group.add(gate);
  // checkered line
  const check = textTexture(256, 32, (g) => {
    for (let x = 0; x < 32; x++) for (let y = 0; y < 4; y++) { g.fillStyle = (x + y) % 2 ? "#eee6d6" : "#161412"; g.fillRect(x * 8, y * 8, 8, 8); }
  });
  const line = new THREE.Mesh(new THREE.PlaneGeometry(track.sampleAt(0).hw * 2, 2.4, 24, 2), new THREE.MeshStandardMaterial({ map: check, transparent: true, opacity: 0.88, polygonOffset: true, polygonOffsetFactor: -3, roughness: 0.9 }));
  line.rotation.set(-Math.PI / 2, 0, heading(0) + Math.PI, "YXZ");
  {
    line.rotation.set(0, 0, 0);
    const p = line.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const lat = p.getX(i), along = p.getY(i);
      const w = at(mod(along, L), lat, 0.06);
      p.setXYZ(i, w.x, w.y, w.z);
    }
    line.geometry.computeVertexNormals();
    (line.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  }
  group.add(line);

  /* tents, barriers, barrels, crowd, sponsor boards, flags */
  const sponsors = [["SIROCCO", "#b3261e", "#f4e9d0"], ["NOMAD FUEL", "#10343b", "#ffb347"], ["MIRAGE TYRES", "#ece2cb", "#1b1b1b"], ["ERG & CO", "#e85d14", "#160c06"], ["ZEPHYR OPTICS", "#1d1d21", "#6fe0e6"]];
  const boards = sponsors.map(([t, b, f]) => banner(t, b, f, "RALLY PARTNER"));
  const canvasCloth = [0xe8dcc0, 0xc8502a, 0x1f5f63, 0x2a2a2e].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.92, side: THREE.DoubleSide }));
  for (let i = 0; i < 12; i++) {
    const s = mod(-84 + i * 15, L);
    const side = i % 2 ? 1 : -1;
    const m = track.sampleAt(s);
    const tent = new THREE.Group();
    const roof = new THREE.Mesh(new THREE.ConeGeometry(4.6, 2, 4), canvasCloth[i % 4]);
    roof.position.y = 3.8;
    roof.rotation.y = Math.PI / 4;
    roof.castShadow = true;
    tent.add(roof);
    for (const x of [-3, 3]) for (const z of [-3, 3]) box(0.14, 2.9, 0.14, steel, tent, x, 1.4, z);
    box(3.4, 0.9, 1.1, canvasCloth[(i + 1) % 4], tent, 0, 0.45, 0);
    box(0.8, 0.8, 0.8, steel, tent, 2, 0.4, 1.8);
    tent.position.copy(at(s, side * (m.hw + m.run + 10)));
    tent.rotation.y = heading(s);
    group.add(tent);
  }
  // barriers along the outpost and final straight
  const barrierPlaces: Parameters<typeof instanced>[2] = [], barrierPlaces2: Parameters<typeof instanced>[2] = [];
  for (let s = 0; s < L; s += 2.5) {
    const m = track.sampleAt(s);
    if (m.sector !== 1 && m.sector !== 7) continue;
    for (const side of [-1, 1]) (Math.floor(s / 2.5) % 2 ? barrierPlaces : barrierPlaces2).push({ p: at(s, side * (m.hw + m.run + 0.5), 0.5), s: V(1, 1, 1), r: heading(s) });
  }
  const barrierGeo = new THREE.BoxGeometry(0.55, 1, 2.35);
  group.add(instanced(barrierGeo, new THREE.MeshStandardMaterial({ color: 0xc43d1c, roughness: 0.75 }), barrierPlaces));
  group.add(instanced(barrierGeo, new THREE.MeshStandardMaterial({ color: 0xe9e0cc, roughness: 0.75 }), barrierPlaces2));
  const barrel = new THREE.CylinderGeometry(0.42, 0.42, 1.15, 12);
  const barrels: Parameters<typeof instanced>[2] = [];
  for (let i = 0; i < 40; i++) {
    const s = mod(-90 + random() * 200, L);
    const m = track.sampleAt(s);
    barrels.push({ p: at(s, (random() < 0.5 ? -1 : 1) * (m.hw + m.run + 3 + random() * 3), 0.55), s: V(1, 1, 1), r: 0, c: new THREE.Color(random() < 0.5 ? 0x1f4f6e : 0x9c6b1f) });
  }
  group.add(instanced(barrel, new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.5 }), barrels));
  const person = mergeGeometries([new THREE.CapsuleGeometry(0.26, 0.8, 3, 8).translate(0, 0.75, 0), new THREE.SphereGeometry(0.2, 8, 6).translate(0, 1.62, 0)])!;
  const crowd: Parameters<typeof instanced>[2] = [];
  for (let i = 0; i < 240 * density; i++) {
    const s = mod(-80 + random() * 170, L);
    const m = track.sampleAt(s);
    crowd.push({ p: at(s, (random() < 0.5 ? -1 : 1) * (m.hw + m.run + 1.6 + random() * 3.5)), s: V(1, 0.85 + random() * 0.3, 1), r: random() * 6, c: new THREE.Color().setHSL(random(), 0.28, 0.2 + random() * 0.35) });
  }
  group.add(instanced(person, new THREE.MeshStandardMaterial({ roughness: 0.9 }), crowd));
  // sponsor boards & corner chevrons
  const chevron = textTexture(256, 128, (g) => {
    g.fillStyle = "#e9dcc0";
    g.fillRect(0, 0, 256, 128);
    g.fillStyle = "#a8231b";
    for (let i = 0; i < 3; i++) {
      g.beginPath();
      const x = 24 + i * 76;
      g.moveTo(x, 14); g.lineTo(x + 40, 14); g.lineTo(x + 76, 64); g.lineTo(x + 40, 114); g.lineTo(x, 114); g.lineTo(x + 36, 64);
      g.fill();
    }
    g.globalAlpha = 0.25;
    g.fillStyle = "#a8743f";
    for (let i = 0; i < 300; i++) g.fillRect((i * 97) % 256, (i * 61) % 128, 3, 2);
  });
  let lastSign = -100;
  for (let s = 0; s < L; s += 6) {
    const m = track.sampleAt(s + 14);
    if (Math.abs(m.curv) < 0.016 || s - lastSign < 34) continue;
    lastSign = s;
    const side = m.curv > 0 ? -1 : 1; // outside of the corner
    const here = track.sampleAt(s + 22);
    const g = new THREE.Group();
    const face = sign(chevron, 3, 1.5, g, 0, 1.9, 0, Math.PI);
    if (m.curv < 0) face.scale.x = -1;
    box(0.14, 1.4, 0.14, steel, g, -1.2, 0.7, 0.1);
    box(0.14, 1.4, 0.14, steel, g, 1.2, 0.7, 0.1);
    g.position.copy(at(s + 22, side * (here.hw + here.run - 0.1)));
    g.rotation.y = heading(s + 22);
    group.add(g);
  }
  for (let i = 0; i < 34; i++) {
    const s = (i / 34) * L + 31;
    const m = track.sampleAt(s);
    if (m.sector === 3 || m.sector === 4) continue;
    const side = i % 2 ? 1 : -1;
    const g = new THREE.Group();
    sign(boards[i % boards.length], 6, 1.5, g, 0, 1.6, 0);
    box(0.16, 2.2, 0.16, steel, g, -2.8, 1.1, -0.1);
    box(0.16, 2.2, 0.16, steel, g, 2.8, 1.1, -0.1);
    g.position.copy(at(s, side * (m.hw + m.run + 1.6)));
    g.rotation.y = heading(s) - side * Math.PI / 2 + Math.PI;
    group.add(g);
  }
  const flagGeo = new THREE.PlaneGeometry(1.9, 1.1, 10, 4).translate(0.95, 0, 0);
  bakeSway(flagGeo, (x) => x / 1.9);
  const flagColors = [0xe85d14, 0xb3261e, 0xf1e6cc, 0x151515];
  const flags: Parameters<typeof instanced>[2] = [], poles: Parameters<typeof instanced>[2] = [];
  const addFlag = (s: number, lat: number) => {
    const p = at(s, lat);
    poles.push({ p: V(p.x, p.y + 2.6, p.z), s: V(1, 1, 1), r: 0 });
    flags.push({ p: V(p.x, p.y + 4.6, p.z), s: V(1, 1, 1), r: -0.4, c: new THREE.Color(flagColors[flags.length % 4]) });
  };
  for (let s = -90; s < 100; s += 9) for (const side of [-1, 1]) addFlag(mod(s, L), side * (track.sampleAt(mod(s, L)).hw + track.sampleAt(mod(s, L)).run + 1));
  for (let s = 150; s < L - 100; s += 95) addFlag(s, track.sampleAt(s).hw + track.sampleAt(s).run - 0.2);
  group.add(instanced(new THREE.CylinderGeometry(0.05, 0.07, 5.2, 6), steel, poles));
  group.add(instanced(flagGeo, foliageMaterial({ color: 0xffffff, roughness: 0.85 }, 0.42, 0.45), flags));

  /* jump markers on the ridge */
  const ramp = track.ramps[0];
  for (const lat of [-track.sampleAt(ramp.s).hw + 0.5, ramp.latMax]) {
    const g = new THREE.Group();
    box(0.2, 1.8, 0.2, steel, g, 0, 0.9, 0);
    sign(banner("JUMP ▲", "#e85d14", "#14110f"), 2.4, 0.7, g, 0, 2, 0, Math.PI);
    g.position.copy(at(ramp.s - 16, lat));
    g.rotation.y = heading(ramp.s - 16);
    group.add(g);
  }

  /* birds */
  const birdGeo = new THREE.BufferGeometry();
  birdGeo.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0.35, -1.5, 0, -0.2, 0, 0, -0.15, 0, 0, 0.35, 0, 0, -0.15, 1.5, 0, -0.2], 3));
  const birdMat = new THREE.MeshBasicMaterial({ color: 0x2a1c14, side: THREE.DoubleSide });
  const birds = Array.from({ length: 7 }, (_, i) => {
    const b = new THREE.Mesh(birdGeo, birdMat);
    b.userData.dynamic = true;
    group.add(b);
    return { b, r: 60 + i * 9, p: i * 0.9, h: 55 + (i % 3) * 6 };
  });

  mergeStatic(group, startLamps);

  return {
    group,
    startLamps,
    update(t) {
      for (const { b, r, p, h } of birds) {
        const a = t * 0.11 + p * 0.35;
        b.position.set(center.x - 80 + Math.cos(a) * r, h + Math.sin(t * 0.7 + p) * 3, center.z - 100 + Math.sin(a) * r);
        b.rotation.y = -a;
        b.scale.y = 1;
        b.rotation.z = Math.sin(t * 5 + p) * 0.25;
      }
    },
  };
}
