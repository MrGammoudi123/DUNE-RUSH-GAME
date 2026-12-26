import * as THREE from "three";
import { Track, WATER_LEVEL } from "../track/track";
import { clamp, fbm, smooth } from "../utils/math";
import { shared } from "./shared";
import type { PBRSet } from "./textures";

export interface TerrainTextures { sand: PBRSet; rock: PBRSet }

export function terrainMaterial(tex: TerrainTextures) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, {
      uSand: { value: tex.sand.map }, uSandN: { value: tex.sand.normalMap }, uSandR: { value: tex.sand.roughnessMap }, uSandAO: { value: tex.sand.aoMap },
      uRock: { value: tex.rock.map }, uRockN: { value: tex.rock.normalMap }, uRockR: { value: tex.rock.roughnessMap },
      uTime: shared.uTime,
    });
    s.vertexShader = "attribute vec4 aData;\nvarying vec4 vData;\nvarying vec3 vWPos;\nvarying vec3 vWN;\n" + s.vertexShader.replace(
      "#include <begin_vertex>",
      "#include <begin_vertex>\nvData = aData;\nvWPos = (modelMatrix * vec4(position,1.0)).xyz;\nvWN = normal;",
    );
    s.fragmentShader = `
      varying vec4 vData; varying vec3 vWPos; varying vec3 vWN;
      uniform sampler2D uSand, uSandN, uSandR, uSandAO, uRock, uRockN, uRockR;
      uniform float uTime;
      float th(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float tn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(th(i),th(i+vec2(1,0)),f.x), mix(th(i+vec2(0,1)),th(i+vec2(1,1)),f.x), f.y); }
      float caustic(vec2 p){
        float v = 0.0; vec2 q = p;
        for(int i=0;i<3;i++){ q += vec2(sin(q.y*1.7+uTime*0.9), cos(q.x*1.5-uTime*1.1))*0.55; v += abs(sin(q.x+q.y*0.6)); q*=1.25; }
        return pow(1.0 - v/3.0, 4.0) * 3.0;
      }
    ` + s.fragmentShader
      .replace("#include <map_fragment>", `
        vec3 wn = normalize(vWN);
        float steep = smoothstep(0.16, 0.36, 1.0 - wn.y);
        float macro = tn(vWPos.xz * 0.021) * 0.6 + tn(vWPos.xz * 0.093) * 0.4;
        float road = vData.x, lat = vData.y, rocky = vData.z;
        vec2 sandUv = vWPos.xz / 6.0;
        vec3 sand = mix(texture2D(uSand, sandUv).rgb, texture2D(uSand, mat2(0.8,0.6,-0.6,0.8) * vWPos.xz / 27.0).rgb, 0.42);
        vec2 ruv = abs(wn.x) > abs(wn.z) ? vec2(vWPos.z, vWPos.y) : vec2(vWPos.x, vWPos.y);
        vec3 rock = mix(texture2D(uRock, ruv / 9.0).rgb, texture2D(uRock, ruv / 37.0 + 0.3).rgb, 0.45);
        vec3 gravel = texture2D(uRock, vWPos.xz / 5.0).rgb * vec3(1.18, 1.12, 1.05);
        sand *= 0.86 + macro * 0.28;
        // driven surface: compacted, two pairs of wheel ruts, stony in canyon and ridge
        float wander = (tn(vWPos.xz * 0.035) - 0.5) * 3.0;
        float rut = 0.0;
        for (int i = 0; i < 2; i++) {
          float c = (i == 0 ? -3.4 : 3.4) + wander;
          rut = max(rut, smoothstep(0.75, 0.15, abs(abs(lat - c) - 1.02)));
        }
        rut *= road * smoothstep(0.2, 0.7, tn(vWPos.xz * 0.11));
        vec3 packed = mix(sand * vec3(0.82, 0.76, 0.72), gravel, rocky * 0.55);
        vec3 ground = mix(sand, packed, road * 0.85);
        ground *= 1.0 - rut * 0.22;
        vec3 albedo = mix(ground, rock, steep);
        float wet = vData.w;
        albedo *= 1.0 - wet * 0.45;
        if (vWPos.y < ${WATER_LEVEL.toFixed(2)} && wet > 0.01) {
          float depth = ${WATER_LEVEL.toFixed(2)} - vWPos.y;
          float fade = smoothstep(0.0, 0.12, depth) * exp(-depth * 0.7);
          albedo *= vec3(0.85, 1.0, 1.0) + vec3(0.9, 1.0, 0.85) * caustic(vWPos.xz * 1.15) * fade * 1.6;
        }
        diffuseColor.rgb *= albedo;
      `)
      .replace("#include <roughnessmap_fragment>", `
        float roughnessFactor = mix(texture2D(uSandR, sandUv).g, texture2D(uRockR, ruv / 9.0).g, steep);
        roughnessFactor = mix(roughnessFactor, 0.2, wet * (1.0 - steep));
      `)
      .replace("#include <normal_fragment_maps>", `
        vec3 sn = texture2D(uSandN, sandUv).xyz * 2.0 - 1.0;
        vec3 rn = texture2D(uRockN, ruv / 9.0).xyz * 2.0 - 1.0;
        float sandAmt = (1.0 - road * 0.65) * (1.0 - wet * 0.8);
        vec3 pert = vec3(sn.x, 0.0, -sn.y) * sandAmt * (1.0 - steep);
        vec3 T = abs(wn.x) > abs(wn.z) ? vec3(0,0,1) : vec3(1,0,0);
        pert += (T * rn.x + vec3(0,1,0) * rn.y) * steep * 1.3;
        pert += vec3(rn.x, 0.0, -rn.y) * road * rocky * 0.5 * (1.0 - steep);
        vec3 worldN = normalize(wn + pert * 0.85);
        normal = normalize((viewMatrix * vec4(worldN, 0.0)).xyz);
      `)
      .replace("#include <aomap_fragment>", `
        float texAO = mix(texture2D(uSandAO, sandUv).r, 1.0, steep);
        reflectedLight.indirectDiffuse *= texAO;
      `);
  };
  return m;
}

/** Visual mesh sampled from the exact grid the physics uses, split into culled chunks. */
export function buildTerrain(track: Track, material: THREE.Material) {
  const group = new THREE.Group();
  const CH = 48;
  const { nx, nz, cell, heights, distField, latField, sField } = track;
  const h = (x: number, z: number) => heights[clamp(z, 0, nz - 1) * nx + clamp(x, 0, nx - 1)];
  for (let cz = 0; cz < nz - 1; cz += CH)
    for (let cx = 0; cx < nx - 1; cx += CH) {
      let near = 999;
      for (let z = cz; z <= Math.min(nz - 1, cz + CH); z += 4) for (let x = cx; x <= Math.min(nx - 1, cx + CH); x += 4) near = Math.min(near, distField[z * nx + x]);
      const stride = near < 45 ? 1 : 4;
      const xs: number[] = [], zs: number[] = [];
      for (let x = cx; x < Math.min(nx - 1, cx + CH); x += stride) xs.push(x);
      xs.push(Math.min(nx - 1, cx + CH));
      for (let z = cz; z < Math.min(nz - 1, cz + CH); z += stride) zs.push(z);
      zs.push(Math.min(nz - 1, cz + CH));
      const W = xs.length, H = zs.length;
      const pos: number[] = [], nor: number[] = [], col: number[] = [], data: number[] = [], idx: number[] = [];
      const vertex = (gx: number, gz: number, drop = 0) => {
        const wx = track.minX + gx * cell, wz = track.minZ + gz * cell;
        const y = h(gx, gz);
        pos.push(wx, y - drop, wz);
        const dx = h(gx + 1, gz) - h(gx - 1, gz), dz = h(gx, gz + 1) - h(gx, gz - 1);
        const l = Math.hypot(dx, 2 * cell, dz);
        nor.push(-dx / l, (2 * cell) / l, -dz / l);
        // baked ambient occlusion from how enclosed the vertex is
        let occ = 0;
        for (const r of [3, 8]) for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) occ += clamp((h(gx + ox * r, gz + oz * r) - y) / (r * cell), 0, 1.4);
        const ao = 1 - Math.min(0.62, occ * 0.14);
        const tint = fbm(wx * 0.008, wz * 0.008, 3);
        col.push(ao * (0.94 + tint * 0.14), ao * (0.92 + tint * 0.14), ao * (0.9 + tint * 0.12));
        const k = gz * nx + gx;
        const d = distField[k];
        const smp = track.sampleAt(sField[k]);
        const road = d < 60 ? 1 - smooth(smp.hw - 1.5, smp.hw + 1.5, d) : 0;
        const rocky = smp.sector === 3 || smp.sector === 5 ? 1 : 0;
        const wet = smp.sector === 4 && d < 60 ? 1 - smooth(WATER_LEVEL + 0.15, WATER_LEVEL + 0.75, y) : 0;
        data.push(road, d < 60 ? latField[k] : 50, rocky, wet);
      };
      for (const z of zs) for (const x of xs) vertex(x, z);
      for (let j = 0; j < H - 1; j++)
        for (let i = 0; i < W - 1; i++) {
          const a = j * W + i, b = a + 1, c = a + W, d = c + 1;
          idx.push(a, c, b, b, c, d);
        }
      // skirts hide LOD seams
      const edge: number[][] = [xs.map((x) => [x, zs[0]]).flat(), [...xs].reverse().map((x) => [x, zs[H - 1]]).flat(), [...zs].reverse().map((z) => [xs[0], z]).flat(), zs.map((z) => [xs[W - 1], z]).flat()];
      for (const e of edge) {
        const start = pos.length / 3;
        for (let i = 0; i < e.length; i += 2) {
          vertex(e[i], e[i + 1]);
          vertex(e[i], e[i + 1], 4);
        }
        for (let i = 0; i < e.length / 2 - 1; i++) {
          const a = start + i * 2;
          idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3, a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      g.setAttribute("aData", new THREE.Float32BufferAttribute(data, 4));
      g.setIndex(idx);
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, material);
      mesh.receiveShadow = true;
      g.computeBoundingBox();
      mesh.castShadow = near < 45 && g.boundingBox!.max.y - g.boundingBox!.min.y > 14;
      group.add(mesh);
    }
  return group;
}
