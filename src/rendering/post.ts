import * as THREE from "three";
import type { QualityPreset } from "../config";
import { shared, SUN_COLOR, SUN_DIR } from "./shared";

const VERT = "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";

function pass(fragmentShader: string, uniforms: Record<string, THREE.IUniform>, defines: Record<string, string | number> = {}) {
  return new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false });
}

const DEPTH = `
  uniform sampler2D tDepth; uniform mat4 uInvProj, uCamWorld; uniform vec3 uCamPos;
  vec3 viewPos(vec2 uv, float d){ vec4 p = uInvProj * vec4(uv*2.0-1.0, d*2.0-1.0, 1.0); return p.xyz / p.w; }
  vec3 worldPos(vec2 uv, float d){ return (uCamWorld * vec4(viewPos(uv, d), 1.0)).xyz; }
`;

/**
 * HDR pipeline: scene (linear) → half-res volumetrics → bloom chain → composite
 * (heat haze, AO, fog, bloom, ACES, sRGB). Tone mapping happens exactly once.
 */
export class Pipeline {
  private scene!: THREE.WebGLRenderTarget;
  private vol: THREE.WebGLRenderTarget | null = null;
  private bloomChain: THREE.WebGLRenderTarget[] = [];
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private bright!: THREE.ShaderMaterial;
  private blur!: THREE.ShaderMaterial;
  private volume!: THREE.ShaderMaterial;
  private composite!: THREE.ShaderMaterial;
  private common = {
    tDepth: { value: null as THREE.Texture | null },
    uInvProj: { value: new THREE.Matrix4() },
    uCamWorld: { value: new THREE.Matrix4() },
    uCamPos: { value: new THREE.Vector3() },
    uProj: { value: new THREE.Matrix4() },
    uDust: { value: 0 },
  };
  private width = 2;
  private height = 2;
  preset!: QualityPreset;
  exposure = 1;
  boost = 0;
  dust = 0;
  /** screen position (uv) and size/strength of the exhaust shimmer */
  exhaust = new THREE.Vector3();

  constructor(private renderer: THREE.WebGLRenderer) {
    this.quad.frustumCulled = false;
  }

  configure(preset: QualityPreset) {
    this.preset = preset;
    this.dispose();
    this.bright = pass(
      `uniform sampler2D tMap; uniform vec2 uTexel; varying vec2 vUv;
       void main(){
         vec3 c = vec3(0.0);
         for(int x=-1;x<=1;x+=2) for(int y=-1;y<=1;y+=2) c += texture2D(tMap, vUv + uTexel*vec2(x,y)*0.5).rgb;
         c *= 0.25;
         float l = dot(c, vec3(0.2126,0.7152,0.0722));
         gl_FragColor = vec4(min(c * smoothstep(2.4, 4.5, l), vec3(12.0)), 1.0);
       }`,
      { tMap: { value: null }, uTexel: { value: new THREE.Vector2() } },
    );
    this.blur = pass(
      `uniform sampler2D tMap; uniform vec2 uTexel; uniform float uAdd; varying vec2 vUv;
       void main(){
         vec3 c = texture2D(tMap, vUv).rgb * 4.0;
         for(int x=-1;x<=1;x+=2) for(int y=-1;y<=1;y+=2) c += texture2D(tMap, vUv + uTexel*vec2(x,y)).rgb;
         gl_FragColor = vec4(c / 8.0, 1.0) * uAdd;
       }`,
      { tMap: { value: null }, uTexel: { value: new THREE.Vector2() }, uAdd: { value: 1 } },
    );
    this.volume = pass(
      `#include <packing>
       ${DEPTH}
       uniform sampler2D tShadow; uniform mat4 uShadowMatrix; uniform vec3 uSun, uSunColor; uniform float uTime, uDust, uHasShadow; varying vec2 vUv;
       float h(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7))) * 43758.5453); }
       float n(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
         return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x), mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x), f.y),
                    mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x), mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x), f.y), f.z); }
       void main(){
         float d = texture2D(tDepth, vUv).x;
         vec3 target = worldPos(vUv, d);
         vec3 ray = target - uCamPos;
         float len = min(length(ray), 150.0);
         vec3 dir = normalize(ray);
         float stepLen = len / float(STEPS);
         float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
         float mu = dot(dir, uSun);
         float phase = 0.35 + 1.6 * pow(max(mu, 0.0), 5.0);
         float T = 1.0; vec3 L = vec3(0.0);
         for (int i=0;i<STEPS;i++){
           vec3 p = uCamPos + dir * (stepLen * (float(i) + jitter));
           float swirl = n(p * vec3(0.06, 0.14, 0.06) + vec3(uTime*0.5, 0.0, uTime*0.2));
           float dens = 0.0012 * exp(-max(p.y, 0.0) * 0.06) + uDust * smoothstep(0.35, 0.85, swirl) * 0.016 * exp(-max(p.y - 1.0, 0.0) * 0.22);
           float lit = 1.0;
           if (uHasShadow > 0.5) {
             vec4 sc = uShadowMatrix * vec4(p, 1.0); sc.xyz /= sc.w;
             if (sc.x > 0.0 && sc.x < 1.0 && sc.y > 0.0 && sc.y < 1.0 && sc.z < 1.0)
               lit = step(sc.z - 0.002, unpackRGBAToDepth(texture2D(tShadow, sc.xy)));
           }
           float a = 1.0 - exp(-dens * stepLen);
           vec3 light = uSunColor * lit * phase * 0.95 + vec3(0.3, 0.27, 0.28);
           L += T * a * light;
           T *= 1.0 - a;
         }
         gl_FragColor = vec4(L, T);
       }`,
      { ...this.common, tShadow: { value: null }, uShadowMatrix: { value: new THREE.Matrix4() }, uSun: { value: SUN_DIR }, uSunColor: { value: SUN_COLOR }, uTime: shared.uTime, uHasShadow: { value: 0 } },
      { STEPS: Math.max(1, preset.volumetric) },
    );
    const defines: Record<string, string | number> = {};
    if (preset.volumetric) defines.USE_VOLUME = 1;
    if (preset.ssao) defines.USE_SSAO = 1;
    if (preset.bloom) defines.USE_BLOOM = 1;
    if (preset.heat) defines.USE_HEAT = 1;
    this.composite = pass(
      `${DEPTH}
       uniform sampler2D tScene, tBloom, tVol; uniform mat4 uProj; uniform float uTime, uExposure, uBoost, uDust; uniform vec3 uSun, uExhaust; varying vec2 vUv;
       vec3 RRTAndODTFit(vec3 v){ vec3 a = v*(v+0.0245786)-0.000090537; vec3 b = v*(0.983729*v+0.4329510)+0.238081; return a/b; }
       vec3 aces(vec3 c){
         const mat3 I = mat3(vec3(0.59719,0.07600,0.02840), vec3(0.35458,0.90834,0.13383), vec3(0.04823,0.01566,0.83777));
         const mat3 O = mat3(vec3(1.60475,-0.10208,-0.00327), vec3(-0.53108,1.10813,-0.07276), vec3(-0.07367,-0.00605,1.07602));
         c *= uExposure / 0.6; c = I * c; c = RRTAndODTFit(c); return clamp(O * c, 0.0, 1.0);
       }
       vec3 toSRGB(vec3 c){ return mix(pow(c, vec3(0.41666))*1.055-0.055, c*12.92, vec3(lessThanEqual(c, vec3(0.0031308)))); }
       void main(){
         vec2 uv = vUv;
         float d = texture2D(tDepth, uv).x;
         float dist = length(viewPos(uv, d));
       #ifdef USE_HEAT
         float haze = smoothstep(55.0, 260.0, dist) * smoothstep(0.75, 0.45, uv.y) * step(d, 0.99999);
         uv += vec2(sin(uv.y*260.0 + uTime*7.0) + sin(uv.y*610.0 - uTime*11.0 + uv.x*40.0), sin(uv.x*190.0 + uTime*5.0)) * 0.00045 * haze;
         if (uExhaust.z > 0.0) {
           vec2 e = (vUv - uExhaust.xy) / (vec2(0.55, 0.8) * uExhaust.z + 0.001);
           float hot = smoothstep(1.0, 0.1, length(e)) * min(uExhaust.z * 8.0, 1.0);
           uv += vec2(sin(vUv.y*520.0 - uTime*31.0), cos(vUv.x*430.0 + uTime*27.0)) * 0.0022 * hot;
         }
       #endif
         vec3 col = texture2D(tScene, uv).rgb;
         // speed streaks at the screen edges while boosting
         if (uBoost > 0.01) {
           vec2 off = (uv - 0.5) * 0.018 * uBoost * smoothstep(0.18, 0.7, length(uv - 0.5));
           col = (col + texture2D(tScene, uv - off).rgb + texture2D(tScene, uv - off*2.0).rgb + texture2D(tScene, uv - off*3.0).rgb) * 0.25;
         }
       #ifdef USE_SSAO
         if (d < 0.99999 && dist < 90.0) {
           vec3 p = viewPos(vUv, d);
           vec3 nrm = normalize(cross(dFdx(p), dFdy(p)));
           float ang = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.283;
           float occ = 0.0;
           for (int i=0;i<10;i++){
             float fi = float(i);
             float r = 0.12 + 0.9 * (fi + 1.0) / 10.0;
             float a = ang + fi * 2.39996;
             vec4 q = uProj * vec4(p + vec3(cos(a)*r, sin(a)*r, 0.0), 1.0);
             vec2 s = q.xy / q.w * 0.5 + 0.5;
             vec3 v = viewPos(s, texture2D(tDepth, s).x) - p;
             float l = length(v);
             occ += max(0.0, dot(nrm, v / max(l, 0.001)) - 0.12) * smoothstep(1.8, 0.2, l);
           }
           col *= 1.0 - clamp(occ * 0.16, 0.0, 0.55);
         }
       #endif
         // aerial perspective (all tiers)
         vec3 wp = worldPos(vUv, d);
         vec3 dir = normalize(wp - uCamPos);
         float sunAmt = pow(max(dot(dir, uSun), 0.0), 6.0);
         vec3 fogCol = mix(vec3(0.72, 0.53, 0.43), vec3(1.25, 0.76, 0.42), sunAmt);
         if (d < 0.99999) {
           float fd = max(dist - 30.0, 0.0);
           float heightK = exp(-max(wp.y - 4.0, 0.0) * 0.012);
           float fog = 1.0 - exp(-fd * (0.00085 + uDust * 0.0016) * heightK);
           col = mix(col, fogCol, clamp(fog, 0.0, 0.9));
         }
       #ifdef USE_VOLUME
         vec4 v = texture2D(tVol, vUv);
         col = col * v.a + v.rgb;
       #else
         col = mix(col, fogCol, uDust * 0.22 * smoothstep(8.0, 90.0, dist));
       #endif
       #ifdef USE_BLOOM
         col += texture2D(tBloom, vUv).rgb * 0.55;
       #endif
         vec2 q = vUv - 0.5;
         col *= 1.0 - dot(q, q) * (0.34 + uBoost * 0.25);
         col = toSRGB(aces(col));
         col = mix(vec3(dot(col, vec3(0.3,0.59,0.11))), col, 1.06);
         col += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898,78.233))) * 43758.5453) - 0.5) / 255.0;
         gl_FragColor = vec4(col, 1.0);
       }`,
      { ...this.common, tScene: { value: null }, tBloom: { value: null }, tVol: { value: null }, uTime: shared.uTime, uExposure: { value: 1 }, uBoost: { value: 0 }, uSun: { value: SUN_DIR }, uExhaust: { value: this.exhaust } },
      defines,
    );
    this.setSize(this.width, this.height);
  }

  setSize(w: number, h: number) {
    this.width = w;
    this.height = h;
    if (!this.preset) return;
    this.scene?.dispose();
    this.vol?.dispose();
    this.bloomChain.forEach((t) => t.dispose());
    const depth = new THREE.DepthTexture(w, h);
    depth.type = THREE.UnsignedIntType;
    this.scene = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthTexture: depth, samples: this.preset.msaa });
    this.vol = this.preset.volumetric ? new THREE.WebGLRenderTarget(w >> 1, h >> 1, { type: THREE.HalfFloatType, depthBuffer: false }) : null;
    this.bloomChain = this.preset.bloom
      ? [2, 4, 8, 16].map((k) => new THREE.WebGLRenderTarget(Math.max(1, Math.floor(w / k)), Math.max(1, Math.floor(h / k)), { type: THREE.HalfFloatType, depthBuffer: false }))
      : [];
  }

  private draw(material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quad, this.cam);
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, sun: THREE.DirectionalLight) {
    const r = this.renderer;
    r.setRenderTarget(this.scene);
    r.render(scene, camera);
    const c = this.common;
    c.tDepth.value = this.scene.depthTexture;
    c.uInvProj.value.copy(camera.projectionMatrixInverse);
    c.uProj.value.copy(camera.projectionMatrix);
    c.uCamWorld.value.copy(camera.matrixWorld);
    c.uCamPos.value.setFromMatrixPosition(camera.matrixWorld);
    c.uDust.value = this.dust;
    if (this.vol) {
      const u = this.volume.uniforms;
      const map = sun.shadow.map;
      u.uHasShadow.value = sun.castShadow && map ? 1 : 0;
      u.tShadow.value = map?.texture ?? null;
      u.uShadowMatrix.value.copy(sun.shadow.matrix);
      this.draw(this.volume, this.vol);
      this.composite.uniforms.tVol.value = this.vol.texture;
    }
    if (this.bloomChain.length) {
      const chain = this.bloomChain;
      this.bright.uniforms.tMap.value = this.scene.texture;
      this.bright.uniforms.uTexel.value.set(1 / this.width, 1 / this.height);
      this.draw(this.bright, chain[0]);
      const b = this.blur.uniforms;
      this.blur.blending = THREE.NoBlending;
      for (let i = 1; i < chain.length; i++) {
        b.tMap.value = chain[i - 1].texture;
        b.uTexel.value.set(1 / chain[i - 1].width, 1 / chain[i - 1].height);
        b.uAdd.value = 1;
        this.draw(this.blur, chain[i]);
      }
      this.blur.blending = THREE.AdditiveBlending;
      const auto = r.autoClear;
      r.autoClear = false;
      for (let i = chain.length - 1; i > 0; i--) {
        b.tMap.value = chain[i].texture;
        b.uTexel.value.set(1 / chain[i].width, 1 / chain[i].height);
        b.uAdd.value = 0.85;
        this.draw(this.blur, chain[i - 1]);
      }
      r.autoClear = auto;
      this.composite.uniforms.tBloom.value = chain[0].texture;
    }
    const u = this.composite.uniforms;
    u.tScene.value = this.scene.texture;
    u.uExposure.value = this.exposure;
    u.uBoost.value = this.boost;
    this.draw(this.composite, null);
  }

  dispose() {
    this.scene?.dispose();
    this.vol?.dispose();
    this.bloomChain.forEach((t) => t.dispose());
    this.bloomChain = [];
    this.bright?.dispose();
    this.blur?.dispose();
    this.volume?.dispose();
    this.composite?.dispose();
  }
}
