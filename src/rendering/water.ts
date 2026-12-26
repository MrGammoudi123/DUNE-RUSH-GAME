import * as THREE from "three";
import { Track, WATER_LEVEL } from "../track/track";
import { shared, SUN_DIR } from "./shared";
import { waterNormal } from "./textures";

const RIPPLES = 14;

/** Oasis surface with clipped mirrored-camera planar reflection, Fresnel and ripples. */
export class Water {
  mesh: THREE.Mesh;
  private material: THREE.ShaderMaterial;
  private target: THREE.WebGLRenderTarget | null = null;
  private mirror = new THREE.PerspectiveCamera();
  private textureMatrix = new THREE.Matrix4();
  private sphere: THREE.Sphere;
  private next = 0;
  private frustum = new THREE.Frustum();

  constructor(track: Track) {
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (let s = track.waterStart - 30; s <= track.waterEnd + 30; s += 4) {
      const m = track.sampleAt(s);
      minX = Math.min(minX, m.x); maxX = Math.max(maxX, m.x);
      minZ = Math.min(minZ, m.z); maxZ = Math.max(maxZ, m.z);
    }
    minX -= 45; maxX += 45; minZ -= 45; maxZ += 45;
    const geo = new THREE.PlaneGeometry(maxX - minX, maxZ - minZ).rotateX(-Math.PI / 2);
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      uniforms: {
        uNormal: { value: waterNormal() },
        uReflect: { value: null },
        uHasReflect: { value: 0 },
        uTexMatrix: { value: this.textureMatrix },
        uTime: shared.uTime,
        uSun: { value: SUN_DIR },
        uRipples: { value: Array.from({ length: RIPPLES }, () => new THREE.Vector3(0, 0, -99)) },
      },
      vertexShader: `
        uniform mat4 uTexMatrix; varying vec3 vW; varying vec4 vProj;
        void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; vProj = uTexMatrix * w; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `
        uniform sampler2D uNormal, uReflect; uniform float uTime, uHasReflect; uniform vec3 uSun; uniform vec3 uRipples[${RIPPLES}];
        varying vec3 vW; varying vec4 vProj;
        void main(){
          vec2 n1 = texture2D(uNormal, vW.xz / 9.0 + vec2(uTime*0.021, uTime*0.013)).xy * 2.0 - 1.0;
          vec2 n2 = texture2D(uNormal, vW.xz / 3.7 - vec2(uTime*0.035, -uTime*0.027)).xy * 2.0 - 1.0;
          vec2 slope = (n1 + n2 * 0.6) * 0.16;
          for (int i=0;i<${RIPPLES};i++){
            float age = uTime - uRipples[i].z;
            if (age < 0.0 || age > 2.2) continue;
            vec2 d = vW.xz - uRipples[i].xy; float r = length(d);
            float ring = sin((r - age*3.2) * 7.0) * exp(-abs(r - age*3.2) * 2.2) * (1.0 - age/2.2);
            slope += d / max(r, 0.01) * ring * 0.55;
          }
          vec3 N = normalize(vec3(slope.x, 1.0, slope.y));
          vec3 V = normalize(cameraPosition - vW);
          float fres = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 4.0);
          vec3 R = reflect(-V, N);
          vec3 sky = mix(vec3(0.9, 0.65, 0.45), vec3(0.2, 0.36, 0.62), smoothstep(0.0, 0.5, R.y));
          vec3 refl = sky;
          if (uHasReflect > 0.5) refl = texture2DProj(uReflect, vProj + vec4(slope * 1.4 * vProj.w * 0.12, 0.0, 0.0)).rgb;
          vec3 body = vec3(0.03, 0.17, 0.17);
          vec3 col = mix(body, refl, clamp(fres * 1.5 + 0.12, 0.0, 1.0));
          col += vec3(1.0, 0.82, 0.55) * pow(max(dot(R, uSun), 0.0), 240.0) * 5.0;
          gl_FragColor = vec4(col, clamp(0.34 + fres * 0.75, 0.0, 0.95));
        }`,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.position.set((minX + maxX) / 2, WATER_LEVEL, (minZ + maxZ) / 2);
    this.sphere = new THREE.Sphere(this.mesh.position.clone(), Math.hypot(maxX - minX, maxZ - minZ) / 2);
  }

  setResolution(size: number) {
    this.target?.dispose();
    this.target = size ? new THREE.WebGLRenderTarget(size, size / 2, { type: THREE.HalfFloatType }) : null;
    this.material.uniforms.uReflect.value = this.target?.texture ?? null;
    this.material.uniforms.uHasReflect.value = size ? 1 : 0;
  }

  ripple(x: number, z: number) {
    const list = this.material.uniforms.uRipples.value as THREE.Vector3[];
    list[this.next++ % RIPPLES].set(x, z, shared.uTime.value);
  }

  /** Renders the mirrored view only while the oasis is close and on screen. */
  renderReflection(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, hide: THREE.Object3D[]) {
    if (!this.target) return false;
    this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    if (camera.position.distanceTo(this.sphere.center) > this.sphere.radius + 110 || !this.frustum.intersectsSphere(this.sphere)) return false;
    const m = this.mirror;
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    dir.y = -dir.y;
    up.y = -up.y;
    m.position.copy(camera.position);
    m.position.y = 2 * WATER_LEVEL - camera.position.y;
    m.up.copy(up);
    m.lookAt(m.position.clone().add(dir));
    m.far = camera.far;
    m.updateMatrixWorld();
    m.projectionMatrix.copy(camera.projectionMatrix);
    this.textureMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(m.projectionMatrix).multiply(m.matrixWorldInverse);
    // oblique near plane clips everything under the water
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -WATER_LEVEL).applyMatrix4(m.matrixWorldInverse);
    const clip = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const p = m.projectionMatrix.elements;
    const q = new THREE.Vector4((Math.sign(clip.x) + p[8]) / p[0], (Math.sign(clip.y) + p[9]) / p[5], -1, (1 + p[10]) / p[14]);
    clip.multiplyScalar(2 / clip.dot(q));
    p[2] = clip.x; p[6] = clip.y; p[10] = clip.z + 1 - 0.003; p[14] = clip.w;
    const visible = [this.mesh, ...hide].map((o) => [o, o.visible] as const);
    visible.forEach(([o]) => (o.visible = false));
    const auto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, m);
    renderer.setRenderTarget(null);
    renderer.shadowMap.autoUpdate = auto;
    visible.forEach(([o, v]) => (o.visible = v));
    return true;
  }
}
