import * as THREE from 'three'

/** A compact camera-space photographic setup for the host's fitting room. */
export function portraitKit() {
  const lights = new THREE.Group()
  const target = new THREE.Object3D()
  lights.add(target)
  function light(color: number, power: number, x: number, y: number, z: number) {
    const source = new THREE.DirectionalLight(color, power)
    source.position.set(x, y, z)
    source.target = target
    lights.add(source)
  }
  lights.add(new THREE.HemisphereLight(0xeaf1ff, 0xefcfc6, 0.9))
  light(0xffeee0, 2.48, -0.79, 0.66, 1)
  light(0xffe1ba, 3.68, 0.62, 0.55, -0.68)
  light(0xc2d7ff, 0.68, 0.72, -0.09, 0.82)
  const s = 384
  const rgba = new Uint8Array(s * s * 4)
  let n = 512
  for (let j = 0; j < s; j++)
    for (let i = 0; i < s; i++) {
      const u = i / s,
        v = j / s
      const glow = Math.exp(-4.55 * ((u - 0.32) ** 2 + 0.65 * (v - 0.48) ** 2))
      const off = (i + j * s) * 4
      n = (Math.imul(n, 1664525) + 1013904223) >>> 0
      const grain = 3.3 * (n / 4294967296 - 0.5)
      rgba[off] = 25 + 47 * glow + grain
      rgba[off + 1] = 28 + 49 * glow + grain
      rgba[off + 2] = 32 + 48 * glow + grain
      rgba[off + 3] = 255
    }
  const background = new THREE.DataTexture(rgba, s, s)
  background.colorSpace = THREE.SRGBColorSpace
  background.minFilter = background.magFilter = THREE.LinearFilter
  background.needsUpdate = true
  return {
    lights,
    background,
    dispose() {
      lights.removeFromParent()
      background.dispose()
    },
  }
}
