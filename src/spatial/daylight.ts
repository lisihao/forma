import * as THREE from 'three'

/** Pre-filter the real enclosure once for roughness-dependent reflection.
 * Capture just the fixed surfaces. Movable items and people do not get baked
 * into the probe. The calling renderer retains the returned target. */
export function daylightProbe(
  renderer: THREE.WebGLRenderer,
  room: THREE.Group,
  width: number,
  depth: number,
) {
  if (!renderer.extensions.has('EXT_color_buffer_float')) return
  const stage = new THREE.Scene()
  stage.background = new THREE.Color(0xf1e9de)
  const key = new THREE.DirectionalLight(0xfff4e8, 2.2)
  key.position.set(-1.7, 1.45, 0.91)
  stage.add(room, new THREE.HemisphereLight(0xf9fcff, 0xa3886d, 1.8), key)
  const probe = new THREE.PMREMGenerator(renderer)
  try {
    return probe.fromScene(stage, 0, 0.04, 64, {
      size: 128,
      position: new THREE.Vector3(width / 2, 1.4, depth / 2),
    })
  } finally {
    room.removeFromParent()
    probe.dispose()
  }
}

/** A single continuously fading footprint replaces concentric transparent
 * disks. The alpha field is shared, while each object owns its transform. */
export function contactFalloff(side = 64) {
  const pixels = new Uint8Array(side * side * 4)
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      const u = (2 * (x + 0.5)) / side - 1,
        v = (2 * (y + 0.5)) / side - 1
      const distance = Math.max(0, 1 - Math.sqrt(u * u + v * v))
      const alpha = distance * distance * (3 - 2 * distance)
      pixels.set([255, 255, 255, Math.round(alpha * 255)], (y * side + x) * 4)
    }
  const texture = new THREE.DataTexture(pixels, side, side)
  texture.magFilter = texture.minFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}
