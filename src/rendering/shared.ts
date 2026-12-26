import * as THREE from "three";

export const SUN_DIR = new THREE.Vector3(-0.55, 0.42, -0.45).normalize();
export const SUN_COLOR = new THREE.Color(1.0, 0.82, 0.6);
/** Uniforms shared by every custom shader. */
export const shared = {
  uTime: { value: 0 },
  uSunView: { value: new THREE.Vector3() },
  uWind: { value: new THREE.Vector2(0.9, 0.35) },
};

/** Vegetation / cloth: wind sway plus thin-surface backlight (SSS approximation). */
export function foliageMaterial(params: THREE.MeshStandardMaterialParameters, sway: number, sss: number) {
  const m = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.82, ...params });
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = shared.uTime;
    s.uniforms.uSunView = shared.uSunView;
    s.vertexShader = "uniform float uTime;\nattribute float aSway;\n" + s.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
      float phase = 0.0;
      #ifdef USE_INSTANCING
        phase = instanceMatrix[3].x * 0.7 + instanceMatrix[3].z * 0.4;
      #else
        phase = modelMatrix[3].x + modelMatrix[3].z;
      #endif
      transformed.x += sin(uTime * 2.1 + phase + position.y * 0.8) * aSway * ${sway.toFixed(3)};
      transformed.z += sin(uTime * 2.9 + phase * 1.3 + position.x * 1.7) * aSway * ${(sway * 0.7).toFixed(3)};`,
    );
    s.fragmentShader = "uniform vec3 uSunView;\n" + s.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      `#include <emissivemap_fragment>
      {
        float back = pow(max(dot(normalize(-vViewPosition), uSunView), 0.0), 3.0);
        float thin = 0.35 + 0.65 * (1.0 - abs(dot(normal, uSunView)));
        totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.9, 0.45) * (back * thin + 0.12) * ${sss.toFixed(2)};
      }`,
    );
  };
  m.customProgramCacheKey = () => `foliage-${sway}-${sss}`;
  return m;
}

/** View-dependent rim: tints silhouettes with sky light, on top of regular PBR Fresnel. */
export function addRim(m: THREE.MeshStandardMaterial, color: THREE.Color, strength: number) {
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      `#include <emissivemap_fragment>
      {
        float rim = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 4.0);
        totalEmissiveRadiance += vec3(${color.r.toFixed(3)}, ${color.g.toFixed(3)}, ${color.b.toFixed(3)}) * rim * ${strength.toFixed(2)};
      }`,
    );
  };
  m.customProgramCacheKey = () => `rim-${color.getHex()}-${strength}`;
  return m;
}
