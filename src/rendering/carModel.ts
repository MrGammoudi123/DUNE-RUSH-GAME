import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { PHYSICS as P } from "../config";
import { addRim } from "./shared";
import { carbonSet, hex, paintSet, rubberSet, textTexture } from "./textures";

type Mats = ReturnType<typeof makeShared>;
let sharedMats: Mats | null = null;
const geoCache = new Map<string, THREE.BufferGeometry>();

function makeShared() {
  const rubber = rubberSet();
  const carbon = carbonSet();
  carbon.map.repeat.set(2, 2);
  const paint = paintSet();
  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
  return {
    paintMaps: paint,
    rubber: std({ map: rubber.map, normalMap: rubber.normalMap, roughnessMap: rubber.roughnessMap, aoMap: rubber.aoMap, roughness: 1 }),
    carbon: std({ map: carbon.map, normalMap: carbon.normalMap, roughnessMap: carbon.roughnessMap, roughness: 1, metalness: 0.25 }),
    metal: std({ color: 0xb8bcc0, roughness: 0.3, metalness: 0.95 }),
    steel: std({ color: 0x5a5e63, roughness: 0.48, metalness: 0.85 }),
    black: std({ color: 0x141416, roughness: 0.55, metalness: 0.3 }),
    plastic: std({ color: 0x222326, roughness: 0.72, metalness: 0 }),
    fabric: std({ color: 0x7b1f1c, roughness: 0.98 }),
    dust: std({ color: 0xa77f55, roughness: 1 }),
    glass: std({ color: 0x1b2730, roughness: 0.06, metalness: 0.9, transparent: true, opacity: 0.55 }),
    skin: std({ color: 0xe8e2d4, roughness: 0.35, metalness: 0.1 }),
  };
}

function tube(a: number[], b: number[], r: number, seg = 7) {
  const va = new THREE.Vector3(...(a as [number, number, number])), vb = new THREE.Vector3(...(b as [number, number, number]));
  const len = va.distanceTo(vb);
  const g = new THREE.CylinderGeometry(r, r, len, seg, 1);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize()));
  g.translate((va.x + vb.x) / 2, (va.y + vb.y) / 2, (va.z + vb.z) / 2);
  return g;
}
const box = (w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => {
  const g = new THREE.BoxGeometry(w, h, d);
  g.applyQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)));
  g.translate(x, y, z);
  return g;
};
/** Side-profile prism: points are (z, y), extruded across x. */
function prism(points: [number, number][], width: number, x = 0, bevel = 0.04) {
  const shape = new THREE.Shape();
  points.forEach(([z, y], i) => (i ? shape.lineTo(z, y) : shape.moveTo(z, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: width - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2 });
  g.rotateY(-Math.PI / 2);
  g.translate(x + width / 2 - bevel, 0, 0);
  return g;
}
/** Annular arc above a wheel, extruded across the tyre width. */
function fender(x: number, cy: number, cz: number) {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, 0.66, Math.PI * 0.2, Math.PI * 0.8, false);
  shape.absarc(0, 0, 0.605, Math.PI * 0.8, Math.PI * 0.2, true);
  const g = new THREE.ExtrudeGeometry(shape, { depth: 0.44, bevelEnabled: false, curveSegments: 10 });
  g.rotateY(-Math.PI / 2);
  g.translate(x + 0.22, cy, cz);
  return g;
}
function merged(list: THREE.BufferGeometry[]) {
  const flat = list.map((g) => (g.index ? g.toNonIndexed() : g));
  const out = mergeGeometries(flat, false)!;
  list.forEach((g) => g.dispose());
  return out;
}
function cached(key: string, make: () => THREE.BufferGeometry) {
  let g = geoCache.get(key);
  if (!g) geoCache.set(key, (g = make()));
  return g;
}

function tyre() {
  const R = P.wheelRadius, pts: THREE.Vector2[] = [];
  for (const [r, w] of [[0.29, -0.17], [0.36, -0.21], [R - 0.07, -0.21], [R - 0.035, -0.17], [R - 0.03, 0.17], [R - 0.07, 0.21], [0.36, 0.21], [0.29, 0.17]] as [number, number][])
    pts.push(new THREE.Vector2(r, w));
  const list: THREE.BufferGeometry[] = [new THREE.LatheGeometry(pts, 28)];
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2;
    for (const [y, tilt, off] of [[-0.105, 0.4, 0], [0.105, -0.4, 0.5]]) {
      const b = box(0.075, 0.19, 0.07, 0, 0, 0, 0, tilt, 0);
      const aa = a + (off * Math.PI) / 22;
      b.rotateY(aa);
      b.translate(Math.sin(aa) * (R - 0.025), y, Math.cos(aa) * (R - 0.025));
      list.push(b);
    }
  }
  const g = merged(list);
  g.rotateZ(Math.PI / 2);
  return g;
}
function rim() {
  const list: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(0.3, 0.3, 0.3, 20, 1, true)];
  for (const y of [-0.16, 0.16]) {
    const t = new THREE.TorusGeometry(0.295, 0.028, 6, 20);
    t.rotateX(Math.PI / 2);
    t.translate(0, y, 0);
    list.push(t);
  }
  for (let i = 0; i < 6; i++) {
    const s = box(0.07, 0.05, 0.28, 0, 0.13, 0.14);
    s.rotateY((i / 6) * Math.PI * 2);
    list.push(s);
  }
  list.push(new THREE.CylinderGeometry(0.09, 0.11, 0.38, 10));
  const g = merged(list);
  g.rotateZ(Math.PI / 2);
  return g;
}
function spring() {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 90; i++) {
    const t = i / 90, a = t * Math.PI * 2 * 7;
    pts.push(new THREE.Vector3(Math.cos(a) * 0.11, t - 0.5, Math.sin(a) * 0.11));
  }
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 90, 0.022, 5);
}

export interface CarVisual {
  root: THREE.Group;
  wheels: { pivot: THREE.Group; spin: THREE.Group; arms: THREE.Mesh[]; shock: THREE.Mesh; coil: THREE.Mesh }[];
  brake: THREE.MeshStandardMaterial;
  flames: THREE.Mesh[];
  detail: THREE.Object3D[];
  steering: THREE.Object3D;
  paint: THREE.MeshStandardMaterial;
  engine: THREE.Object3D;
  shadow: THREE.Mesh;
}

let contactTex: THREE.Texture | null = null;

export function makeCar(color: number, accent: number, num: number, variant: number): CarVisual {
  const M = (sharedMats ??= makeShared());
  const pm = M.paintMaps;
  const paintParams = { map: pm.map, normalMap: pm.normalMap, roughnessMap: pm.roughnessMap, aoMap: pm.aoMap, roughness: 1.45, metalness: 0.22 };
  const rimColor = new THREE.Color(0.55, 0.65, 0.85);
  const paint = addRim(new THREE.MeshStandardMaterial({ ...paintParams, color }), rimColor, 0.75);
  const trim = addRim(new THREE.MeshStandardMaterial({ ...paintParams, color: accent }), rimColor, 0.5);
  const brake = new THREE.MeshStandardMaterial({ color: 0x5a0806, emissive: 0xff1a08, emissiveIntensity: 0.4, roughness: 0.3 });
  const head = new THREE.MeshStandardMaterial({ color: 0xfff2d0, emissive: 0xffe6b0, emissiveIntensity: 3.2 });

  const root = new THREE.Group();
  const detail: THREE.Object3D[] = [];
  const add = (key: string, mat: THREE.Material, make: () => THREE.BufferGeometry[], isDetail = false, shadow = true) => {
    const mesh = new THREE.Mesh(cached(key, () => merged(make())), mat);
    mesh.castShadow = shadow && !isDetail;
    mesh.receiveShadow = true;
    root.add(mesh);
    if (isDetail) detail.push(mesh);
    return mesh;
  };

  // painted shell: nose, side pods, engine cover
  add("body", paint, () => [
    prism([[0.55, -0.12], [2.05, -0.14], [2.12, 0.08], [1.72, 0.26], [0.75, 0.5], [0.55, 0.48]], 1.02),
    prism([[-0.75, -0.2], [0.75, -0.2], [0.7, 0.2], [0.35, 0.34], [-0.55, 0.32], [-0.8, 0.12]], 0.3, 0.73),
    prism([[-0.75, -0.2], [0.75, -0.2], [0.7, 0.2], [0.35, 0.34], [-0.55, 0.32], [-0.8, 0.12]], 0.3, -0.73),
    prism([[-1.08, 0.12], [-0.82, 0.12], [-0.84, 0.62], [-1.08, 0.6]], 0.7),
  ]);
  add("trim", trim, () => [
    box(0.2, 0.012, 1.3, 0, 0.433, 1.2, 0.228),
    box(0.62, 0.07, 0.95, 0, 1.33, -0.28),
  ]);
  // curved fenders follow the wheel arch, carried on tubular stays
  add("fenders", paint, () => [1, -1].flatMap((s) => [1, -1].map((f) => fender(s * 1.08, -0.32, (f * P.wheelBase) / 2))));
  add("stays", M.black, () => [1, -1].flatMap((s) => [1, -1].flatMap((f) => {
    const z = (f * P.wheelBase) / 2;
    return [tube([s * 0.7, 0.02, z - 0.35], [s * 0.95, 0.3, z - 0.48], 0.028), tube([s * 0.7, 0.02, z + 0.35], [s * 0.95, 0.3, z + 0.48], 0.028), tube([s * 0.55, 0.3, z], [s * 0.9, 0.33, z], 0.025)];
  })), true, false);
  // tubular roll cage and chassis
  add("cage", variant % 2 ? M.metal : M.black, () => {
    const t: THREE.BufferGeometry[] = [];
    for (const s of [1, -1]) {
      const A = [s * 0.74, -0.18, 0.95], B = [s * 0.6, 0.5, 0.62], C = [s * 0.5, 1.28, 0.12], D = [s * 0.5, 1.28, -0.7], E = [s * 0.62, 0.45, -0.95], F = [s * 0.56, 0.38, -1.95], G = [s * 0.74, -0.2, -0.95], H = [s * 0.45, -0.2, 2.0];
      t.push(tube(A, B, 0.05), tube(B, C, 0.055), tube(C, D, 0.055), tube(D, E, 0.055), tube(E, F, 0.05), tube(E, G, 0.05), tube(G, A, 0.055), tube(D, F, 0.045), tube(A, H, 0.045), tube(G, F, 0.04), tube(B, G, 0.035), tube([s * 0.92, -0.2, 0.75], [s * 0.92, -0.2, -0.75], 0.05), tube([s * 0.92, -0.2, 0.6], A, 0.035), tube([s * 0.92, -0.2, -0.6], G, 0.035));
      for (const p of [C, D]) t.push(new THREE.SphereGeometry(0.06, 7, 6).translate(p[0], p[1], p[2]));
    }
    t.push(tube([-0.5, 1.28, 0.12], [0.5, 1.28, 0.12], 0.055), tube([-0.5, 1.28, -0.7], [0.5, 1.28, -0.7], 0.055), tube([-0.6, 0.5, 0.62], [0.6, 0.5, 0.62], 0.045), tube([-0.56, 0.38, -1.95], [0.56, 0.38, -1.95], 0.05), tube([-0.45, -0.2, 2.0], [0.45, -0.2, 2.0], 0.05), tube([-0.5, 1.28, -0.7], [0.56, 0.38, -1.4], 0.04), tube([-0.45, -0.2, 2.0], [-0.55, 0.14, 2.14], 0.045), tube([0.45, -0.2, 2.0], [0.55, 0.14, 2.14], 0.045), tube([-0.55, 0.14, 2.14], [0.55, 0.14, 2.14], 0.045));
    return t;
  });
  add("floor", M.carbon, () => [
    box(1.45, 0.07, 3.1, 0, -0.24, -0.05),
    box(1.0, 0.05, 0.7, 0, -0.16, 1.82, -0.28),
    box(1.0, 0.05, 0.6, 0, -0.15, -1.8, 0.3),
    box(1.12, 0.3, 0.09, 0, 0.42, 0.62, -0.3),
  ]);
  add("engine", M.steel, () => {
    const t: THREE.BufferGeometry[] = [box(0.6, 0.34, 0.6, 0, 0.02, -1.35), box(0.85, 0.2, 0.2, 0, -0.04, -1.75)];
    for (const s of [1, -1]) {
      for (let i = 0; i < 4; i++) t.push(tube([s * 0.2, 0.05, -1.62 + i * 0.16], [s * 0.5, 0.16, -1.62 + i * 0.16], 0.07));
      t.push(box(0.16, 0.14, 0.62, s * 0.3, 0.2, -1.36, 0, 0, s * 0.5));
    }
    for (let i = 0; i < 9; i++) t.push(box(0.7, 0.34, 0.012, 0, 0.14, -1.98 - i * 0.022));
    return t;
  }, true);
  // exposed top end: intake, airbox and a belt-driven cooling fan that spins with the engine
  add("intake", M.metal, () => [
    box(0.34, 0.12, 0.56, 0, 0.3, -1.42),
    ...[0, 1, 2, 3].flatMap((i) => [1, -1].map((s) => tube([s * 0.12, 0.32, -1.62 + i * 0.14], [s * 0.34, 0.24, -1.62 + i * 0.14], 0.035))),
    tube([0.27, 0.02, -1.84], [0.27, 0.3, -1.84], 0.02),
  ], true, false);
  add("airbox", M.carbon, () => [box(0.3, 0.16, 0.3, 0, 0.45, -1.28)], true, false);
  const engine = new THREE.Mesh(cached("fan", () => merged([
    new THREE.TorusGeometry(0.17, 0.018, 5, 20),
    new THREE.CylinderGeometry(0.05, 0.05, 0.06, 10).rotateX(Math.PI / 2),
    ...[0, 1, 2, 3, 4, 5].map((i) => box(0.05, 0.15, 0.012, 0, 0.09, 0, 0, 0.5).rotateZ((i * Math.PI) / 3)),
  ])), M.metal);
  engine.position.set(0, 0.24, -1.9);
  root.add(engine);
  detail.push(engine);
  add("exhaust", M.metal, () => [1, -1].flatMap((s) => [
    tube([s * 0.5, 0.16, -1.2], [s * 0.52, 0.22, -1.75], 0.075), tube([s * 0.52, 0.22, -1.75], [s * 0.4, 0.34, -2.18], 0.085),
  ]));
  add("vents", M.plastic, () => {
    const t: THREE.BufferGeometry[] = [box(0.56, 0.16, 0.05, 0, 0.0, 2.15), box(0.5, 0.12, 0.3, 0, 0.72, -1.05)];
    return t;
  }, true);
  // seats, dash, driver
  add("seats", M.fabric, () => [1, -1].flatMap((s) => [box(0.4, 0.12, 0.5, s * 0.31, -0.08, -0.25), box(0.42, 0.62, 0.12, s * 0.31, 0.24, -0.55, -0.16), box(0.08, 0.35, 0.2, s * 0.52, 0.2, -0.48), box(0.08, 0.35, 0.2, s * 0.1, 0.2, -0.48)]), true);
  add("dash", M.plastic, () => [box(1.0, 0.14, 0.18, 0, 0.42, 0.48), box(0.22, 0.11, 0.04, 0.31, 0.5, 0.38), tube([0.31, 0.34, 0.45], [0.31, 0.36, 0.25], 0.025)], true);
  add("suit", M.black, () => [new THREE.CapsuleGeometry(0.17, 0.3, 3, 8).translate(0.31, 0.22, -0.38), tube([0.45, 0.35, -0.35], [0.42, 0.33, 0.2], 0.055), tube([0.17, 0.35, -0.35], [0.2, 0.33, 0.2], 0.055)], true);
  add("helmet", trim, () => [new THREE.SphereGeometry(0.19, 16, 12).translate(0.31, 0.73, -0.35)]);
  add("visor", M.glass, () => [new THREE.SphereGeometry(0.195, 14, 8, Math.PI * 0.2, Math.PI * 0.6, Math.PI * 0.32, Math.PI * 0.24).translate(0.31, 0.73, -0.345)], false, false);
  add("screen", M.glass, () => [box(0.98, 0.2, 0.02, 0, 0.63, 0.6, -0.55)], false, false);
  add("runners", M.dust, () => [1, -1].map((s) => box(0.1, 0.04, 1.5, s * 0.92, -0.14, 0)), true, false);

  const steering = new THREE.Mesh(cached("wheelrim", () => merged([new THREE.TorusGeometry(0.17, 0.025, 6, 18), box(0.3, 0.025, 0.02, 0, 0, 0)])), M.black);
  steering.position.set(0.31, 0.38, 0.22);
  root.add(steering);
  detail.push(steering);

  // lights
  add("head", head, () => [1, -1].map((s) => new THREE.CylinderGeometry(0.085, 0.085, 0.07, 12).rotateX(Math.PI / 2).translate(s * 0.33, 0.14, 2.1)), false, false);
  const tail = new THREE.Mesh(cached("tail", () => merged([1, -1].map((s) => box(0.2, 0.1, 0.05, s * 0.42, 0.42, -1.99)))), brake);
  root.add(tail);

  // mechanical variations
  if (variant % 3 === 0) {
    add("lightbar-h", M.black, () => [box(0.9, 0.12, 0.12, 0, 1.42, 0.14)]);
    add("lightbar", head, () => [-0.3, -0.1, 0.1, 0.3].map((x) => box(0.13, 0.08, 0.02, x, 1.42, 0.21)), false, false);
  }
  if (variant % 3 === 1) add("wing", trim, () => [box(1.5, 0.05, 0.42, 0, 1.02, -2.0, -0.18), box(0.04, 0.24, 0.45, 0.75, 1.02, -2.0), box(0.04, 0.24, 0.45, -0.75, 1.02, -2.0), tube([0.45, 0.4, -1.9], [0.45, 1.0, -2.0], 0.03), tube([-0.45, 0.4, -1.9], [-0.45, 1.0, -2.0], 0.03)]);
  if (variant % 3 === 2) {
    const spare = new THREE.Mesh(cached("tyre", tyre), M.rubber);
    spare.scale.setScalar(0.82);
    spare.rotation.z = Math.PI / 2 - 0.5;
    spare.position.set(0, 0.86, -1.6);
    spare.castShadow = true;
    root.add(spare);
  }

  // numbers and fictional sponsor decals
  const plate = textTexture(256, 160, (g) => {
    g.fillStyle = "#f4efe2";
    g.beginPath();
    g.roundRect(6, 6, 244, 148, 18);
    g.fill();
    g.fillStyle = "#14141a";
    g.textAlign = "center";
    g.font = "italic 900 112px 'Barlow Condensed','Arial Narrow',sans-serif";
    g.textBaseline = "middle";
    g.fillText(String(num), 128, 70);
    g.fillStyle = hex(accent === 0xf4e3c1 || accent === 0xd9dde0 ? color : accent);
    g.font = "800 24px 'Barlow Condensed',sans-serif";
    g.fillText(["SIROCCO", "NOMAD FUEL", "MIRAGE TYRE", "ERG & CO"][num % 4], 128, 136);
  });
  const decal = new THREE.MeshStandardMaterial({ map: plate, roughness: 0.5, transparent: true, polygonOffset: true, polygonOffsetFactor: -2 });
  const dg = cached("decal", () => new THREE.PlaneGeometry(0.62, 0.39));
  for (const [x, y, z, rx, ry] of [[0.89, 0.05, 0, 0, Math.PI / 2], [-0.89, 0.05, 0, 0, -Math.PI / 2], [0, 1.372, -0.28, -Math.PI / 2, 0]]) {
    const d = new THREE.Mesh(dg, decal);
    d.position.set(x, y, z);
    d.rotation.set(rx, ry, ry === 0 ? Math.PI : 0, "YXZ");
    root.add(d);
  }

  // wheels and articulated suspension
  const wheels: CarVisual["wheels"] = [];
  const unit = cached("unit", () => new THREE.CylinderGeometry(1, 1, 1, 7));
  for (let i = 0; i < 4; i++) {
    const front = i < 2, left = i % 2 === 0;
    const pivot = new THREE.Group(), spin = new THREE.Group();
    const t = new THREE.Mesh(cached("tyre", tyre), M.rubber);
    const r = new THREE.Mesh(cached("rim", rim), variant % 2 ? M.black : M.metal);
    const disc = new THREE.Mesh(cached("disc", () => new THREE.CylinderGeometry(0.21, 0.21, 0.04, 16).rotateZ(Math.PI / 2).translate(-0.08, 0, 0)), M.steel);
    t.castShadow = true;
    spin.add(t, r, disc);
    if (!left) spin.scale.x = -1;
    pivot.add(spin);
    pivot.position.set((left ? 1 : -1) * P.halfTrack, -0.3, (front ? 1 : -1) * P.wheelBase * 0.5);
    root.add(pivot);
    const arms = [0, 1, 2].map(() => new THREE.Mesh(unit, M.steel));
    const shock = new THREE.Mesh(unit, M.metal);
    const coil = new THREE.Mesh(cached("spring", spring), trim);
    for (const m of [...arms, shock, coil]) {
      root.add(m);
      detail.push(m);
    }
    wheels.push({ pivot, spin, arms, shock, coil });
  }

  const flameMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 4.2, 9), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
  const flames = [1, -1].map((s) => {
    const f = new THREE.Mesh(cached("flame", () => new THREE.ConeGeometry(0.11, 1.1, 10, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.55)), flameMat);
    f.position.set(s * 0.4, 0.34, -2.18);
    f.visible = false;
    root.add(f);
    return f;
  });

  contactTex ??= textTexture(128, 128, (g) => {
    const gr = g.createRadialGradient(64, 64, 8, 64, 64, 64);
    gr.addColorStop(0, "rgba(0,0,0,.75)");
    gr.addColorStop(0.6, "rgba(0,0,0,.4)");
    gr.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
  });
  // contact shadow (ambient occlusion grounding); the game keeps it on the terrain
  const shadow = new THREE.Mesh(cached("contact", () => new THREE.PlaneGeometry(3.2, 5).rotateX(-Math.PI / 2)), new THREE.MeshBasicMaterial({ map: contactTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }));
  shadow.renderOrder = 1;

  return { root, wheels, brake, flames, detail, steering, paint, engine, shadow };
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _d = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
function stretch(m: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3, r: number) {
  _d.copy(b).sub(a);
  const len = _d.length();
  m.position.copy(a).addScaledVector(_d, 0.5);
  m.quaternion.setFromUnitVectors(Y, _d.divideScalar(len));
  m.scale.set(r, len, r);
}

/** Wheel positions follow the physical suspension compression. */
export function poseWheel(car: CarVisual, i: number, compression: number, steer: number, spin: number) {
  const front = i < 2, s = i % 2 === 0 ? 1 : -1, z = ((front ? 1 : -1) * P.wheelBase) / 2;
  const w = car.wheels[i];
  const y = P.hardpointY - (P.restLength - Math.min(compression, P.restLength));
  w.pivot.position.set(s * P.halfTrack, y, z);
  w.pivot.rotation.y = front ? steer : 0;
  w.spin.rotation.x = spin;
  const hubX = s * (P.halfTrack - 0.2);
  for (let k = 0; k < 3; k++) {
    _a.set(s * 0.42, k === 2 ? 0.12 : -0.18, z + (k === 0 ? 0.3 : k === 1 ? -0.3 : 0));
    _b.set(hubX, y + (k === 2 ? 0.13 : -0.1), z);
    stretch(w.arms[k], _a, _b, 0.038);
  }
  _a.set(s * 0.6, 0.58, z - (front ? 0.12 : -0.12));
  _b.set(s * (P.halfTrack - 0.3), y - 0.06, z);
  stretch(w.shock, _a, _b, 0.045);
  stretch(w.coil, _a, _b, 1);
  w.coil.scale.x = w.coil.scale.z = 1;
}

/** Frees the per-car materials and textures (geometry and base materials are shared). */
export function disposeCar(car: CarVisual) {
  const shared = new Set<unknown>(Object.values(sharedMats ?? {}));
  car.root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const mat = o.material as THREE.MeshStandardMaterial;
    if (shared.has(mat)) return;
    if (mat.map && mat.map !== sharedMats?.paintMaps.map) mat.map.dispose();
    mat.dispose();
  });
  (car.shadow.material as THREE.Material).dispose();
}

export const disposeSharedCarCache = () => {
  geoCache.forEach((g) => g.dispose());
  geoCache.clear();
};
