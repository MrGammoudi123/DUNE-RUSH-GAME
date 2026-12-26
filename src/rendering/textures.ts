import * as THREE from "three";
import { clamp, fbm, noise2 } from "../utils/math";

/** All textures are generated locally at load time: nothing is downloaded. */
export interface PBRSet { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture; aoMap: THREE.Texture }

type Pixel = { h: number; r: number; g: number; b: number; rough: number; ao: number };

function canvas(size: number) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  return c;
}

function toTexture(c: HTMLCanvasElement, srgb = false) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function build(size: number, strength: number, fn: (u: number, v: number) => Pixel): PBRSet {
  const height = new Float32Array(size * size);
  const cs = [canvas(size), canvas(size), canvas(size), canvas(size)];
  const ctx = cs.map((c) => c.getContext("2d")!);
  const img = ctx.map((c) => c.createImageData(size, size));
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const p = fn(x / size, y / size);
      const k = y * size + x, i = k * 4;
      height[k] = p.h;
      img[0].data.set([p.r, p.g, p.b, 255], i);
      const r = clamp(p.rough * 255, 0, 255), a = clamp(p.ao * 255, 0, 255);
      img[2].data.set([r, r, r, 255], i);
      img[3].data.set([a, a, a, 255], i);
    }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const at = (i: number, j: number) => height[((j + size) % size) * size + ((i + size) % size)];
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const l = Math.hypot(dx, dy, 1);
      // canvas rows run downwards while texture v runs upwards
      img[1].data.set([(-dx / l) * 127 + 128, (dy / l) * 127 + 128, (1 / l) * 127 + 128, 255], (y * size + x) * 4);
    }
  ctx.forEach((c, i) => c.putImageData(img[i], 0, 0));
  return { map: toTexture(cs[0], true), normalMap: toTexture(cs[1]), roughnessMap: toTexture(cs[2]), aoMap: toTexture(cs[3]) };
}

export function sandSet(size = 512) {
  return build(size, 5, (u, v) => {
    const warp = fbm(u * 4, v * 4, 3, 4) * 2.4;
    const ripple = Math.pow(0.5 + 0.5 * Math.sin((v * 17 + warp) * Math.PI * 2), 1.7);
    const grain = noise2(u * 256, v * 256, 256);
    const patch = fbm(u * 6, v * 6, 4, 6);
    const pebble = noise2(u * 90, v * 90, 90) > 0.86 ? 1 : 0;
    const h = ripple * 0.55 + grain * 0.12 + patch * 0.3 + pebble * 0.18;
    const s = 0.86 + patch * 0.2 + grain * 0.1 + ripple * 0.05 - pebble * 0.16;
    return { h, r: 224 * s, g: 172 * s, b: 112 * s, rough: 0.9 + grain * 0.1 - pebble * 0.2, ao: 0.82 + ripple * 0.18 };
  });
}

export function rockSet(size = 512) {
  return build(size, 6, (u, v) => {
    const warp = fbm(u * 3, v * 3, 4, 3);
    const strata = noise2(3, (v + warp * 0.12) * 28, 28);
    const n = fbm(u * 12, v * 12, 4, 12);
    const crackN = Math.abs(fbm(u * 7 + 3, v * 3, 4, 7) - 0.5);
    const crack = clamp(1 - crackN / 0.02, 0, 1) * 0.45;
    const h = strata * 0.6 + n * 0.55 - crack * 0.35 + noise2(u * 128, v * 128, 128) * 0.06;
    const s = 0.68 + strata * 0.45 + n * 0.22 - crack * 0.3;
    const pale = strata > 0.7 ? 1.12 : 1;
    return { h, r: 186 * s * pale, g: 103 * s * pale, b: 66 * s * pale, rough: 0.78 + n * 0.2, ao: clamp(0.62 + h * 0.5 - crack * 0.3, 0, 1) };
  });
}

/** Neutral scratches and road grime for painted bodywork (multiplied by livery colour). */
export function paintSet(size = 256) {
  const set = build(size, 1.2, (u, v) => {
    const grime = fbm(u * 5, v * 5, 4, 5);
    const scratch = noise2(u * 6, v * 180, 6) > 0.83 && noise2(u * 30, v * 30, 30) > 0.62 ? 1 : 0;
    const dust = clamp((grime - 0.52) * 2.2, 0, 1) * (0.35 + v * 0.65);
    const s = 1 - scratch * 0.18;
    return { h: noise2(u * 200, v * 200, 200) * 0.12 - scratch * 0.2, r: 255 * s, g: (255 - dust * 34) * s, b: (255 - dust * 72) * s, rough: 0.34 + dust * 0.55 + scratch * 0.25, ao: 1 - dust * 0.12 };
  });
  return set;
}

export function rubberSet(size = 128) {
  return build(size, 3, (u, v) => {
    const n = fbm(u * 16, v * 16, 3, 16);
    const rib = (u * 24) % 1 < 0.5 ? 1 : 0;
    const s = 0.75 + n * 0.4;
    return { h: n * 0.4 + rib * 0.2, r: 34 * s + n * 24, g: 30 * s + n * 17, b: 27 * s + n * 10, rough: 0.86 + n * 0.14, ao: 0.8 + rib * 0.2 };
  });
}

export function carbonSet(size = 128) {
  return build(size, 2, (u, v) => {
    const a = Math.floor(u * 16), b = Math.floor(v * 16);
    const t = (a + b) % 2 === 0 ? (u * 16) % 1 : (v * 16) % 1;
    const h = Math.sin(t * Math.PI);
    const s = 20 + h * 28;
    return { h: h * 0.3, r: s, g: s, b: s + 3, rough: 0.32 + h * 0.15, ao: 0.85 + h * 0.15 };
  });
}

export function waterNormal(size = 256) {
  return build(size, 3.5, (u, v) => ({ h: fbm(u * 8, v * 8, 4, 8), r: 0, g: 0, b: 0, rough: 0, ao: 1 })).normalMap;
}

export function textTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export const hex = (n: number) => "#" + n.toString(16).padStart(6, "0");

export function banner(text: string, bg: string, fg: string, sub = "") {
  return textTexture(512, 128, (g) => {
    g.fillStyle = bg;
    g.fillRect(0, 0, 512, 128);
    g.fillStyle = fg;
    g.fillRect(0, 108, 512, 8);
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = "italic 900 62px 'Barlow Condensed', 'Arial Narrow', sans-serif";
    g.fillText(text, 256, sub ? 46 : 58, 480);
    if (sub) {
      g.font = "700 26px 'Barlow Condensed', 'Arial Narrow', sans-serif";
      g.fillText(sub, 256, 89, 480);
    }
  });
}
