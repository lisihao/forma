import * as THREE from 'three'

/** One set of mutable uniform cells per mount. Colors are scene-linear. */
export function coastalUniforms() {
  return {
    uSun: { value: new THREE.Vector3() },
    uDay: { value: 1 },
    uGold: { value: 1 },
    uStorm: { value: 0 },
    uFlash: { value: 0 },
    uStrike: { value: 0 },
    uTime: { value: 0 },
    uMist: { value: new THREE.Color(0xb7c2c5) },
  }
}
export type CoastalUniforms = ReturnType<typeof coastalUniforms>
