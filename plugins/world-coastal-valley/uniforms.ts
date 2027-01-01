import * as THREE from 'three'

/** One set of mutable uniform cells per mount. Colors are scene-linear. */
export function coastalUniforms() {
  return {
    uSun: { value: new THREE.Vector3() },
    uDay: { value: 1 },
    uGold: { value: 1 },
    uHaze: { value: 0 },
    uStorm: { value: 0 },
    uFlash: { value: 0 },
    uStrike: { value: 0 },
    uTime: { value: 0 },
    uMist: { value: new THREE.Color(0xb7c2c5) },
  }
}
export type CoastalUniforms = ReturnType<typeof coastalUniforms>

// The same distance law must cover the mountain and everything rooted in it.
// A different far-field curve makes treetops look detached from the ridgeline.
export const aerialPerspective = /* glsl */ `
  vec3 airborne(vec3 light, vec3 world){
    vec3 sight=world-cameraPosition;
    float span=length(sight);
    float fog=1.-exp(-max(0.,span-13.)*(.0054+.011*uStorm)*exp(-.014*world.y));
    float distant=smoothstep(81.,157.,span);
    float sunward=pow(max(0.,dot(sight/max(.01,span),uSun)),9.);
    vec3 air=uMist+vec3(.32,.214,.121)*sunward*uGold*(1.-uStorm)*distant;
    return mix(light,air,mix(fog,.954,distant));
  }`
