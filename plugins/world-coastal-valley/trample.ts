import * as THREE from 'three'

const size = 192,
  extent = 24,
  spacing = 0.145
export const recoverySeconds = 5.8
export const stepRadius = 1.02
export function recovery(age: number) {
  return 1 - THREE.MathUtils.smoothstep(age, 0.68, recoverySeconds)
}
type Press = { x: number; z: number; dx: number; dz: number; at: number }

/** A fixed ring drives a snapped walker-relative stamp map. The strongest
 * footprint wins at a crossing, so turning back never cancels the compression. */
export function trampleField() {
  const ring: Press[] = []
  const bytes = new Uint8Array(size * size * 4)
  const texture = new THREE.DataTexture(bytes, size, size)
  texture.minFilter = texture.magFilter = THREE.LinearFilter
  texture.needsUpdate = true
  const origin = new THREE.Vector2()
  const units = size / extent
  let head = 0,
    live = 0
  let last: { x: number; z: number } | undefined
  const stamp = (p: Press, force: number) => {
    const x0 = (p.x - origin.x) * units - 0.5,
      z0 = (p.z - origin.y) * units - 0.5
    const r = stepRadius * units
    for (let j = Math.max(0, Math.ceil(z0 - r)); j <= Math.min(size - 1, z0 + r); j++) {
      for (let i = Math.max(0, Math.ceil(x0 - r)); i <= Math.min(size - 1, x0 + r); i++) {
        const a = (i - x0) / r,
          b = (j - z0) / r,
          d2 = a * a + b * b
        if (d2 >= 1) continue
        const pressure = Math.round(255 * force * (1 - THREE.MathUtils.smoothstep(d2, 0.065, 1)))
        const k = 4 * (i + j * size)
        if (pressure < bytes[k + 2]) continue
        const part = THREE.MathUtils.clamp((b * p.dx - a * p.dz) * 2.5, -1, 1)
        bytes[k] = 128 + Math.round(74 * (p.dx - p.dz * part))
        bytes[k + 1] = 128 + Math.round(74 * (p.dz + p.dx * part))
        bytes[k + 2] = pressure
      }
    }
  }
  function step(now: number, walker?: { x: number; z: number }) {
    if (!walker) last = undefined
    else if (!last) last = { x: walker.x, z: walker.z }
    else {
      const dx = walker.x - last.x,
        dz = walker.z - last.z,
        len = Math.hypot(dx, dz)
      if (len >= spacing) {
        // Interrupted flights and restored links never leave a line through the air.
        if (len < 1.5) {
          const n = Math.ceil(len / spacing)
          for (let k = 1; k <= n; k++) {
            ring[head] = {
              x: last.x + (dx * k) / n,
              z: last.z + (dz * k) / n,
              dx: dx / len,
              dz: dz / len,
              at: now,
            }
            head = (head + 1) % 192
          }
          origin.set(
            Math.round(walker.x * units) / units - extent / 2,
            Math.round(walker.z * units) / units - extent / 2,
          )
        }
        last = { x: walker.x, z: walker.z }
      }
    }
    if (!live && !ring.length) return false
    live = 0
    bytes.fill(0)
    for (const p of ring) {
      const force = recovery(now - p.at)
      if (force > 0) {
        stamp(p, force)
        live++
      }
    }
    texture.needsUpdate = true
    if (!live) {
      ring.length = 0
      head = 0
    }
    return live > 0
  }
  return { step, texture, origin, extent, count: () => live, dispose: () => texture.dispose() }
}
