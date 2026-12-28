// An original trefoil test target, not a person. The continuous braid reveals
// axis flips, incorrect SPZ colour unpacking, and depth-sorting errors on orbit.
import { gzipSync } from 'node:zlib'
import { writeFileSync } from 'node:fs'
import { Vector3 } from 'three'
const steps = 300,
  strands = 12
const n = steps * strands
const pos = Buffer.alloc(n * 9),
  alpha = Buffer.alloc(n, 227),
  color = Buffer.alloc(n * 3)
const scale = Buffer.alloc(n * 3),
  rot = Buffer.alloc(n * 4)
const { sin, cos, PI, round, log } = Math
const at = (t) =>
  new Vector3(
    0.18 * (sin(t) + 2 * sin(2 * t)),
    0.156 * (cos(t) - 2 * cos(2 * t)) + 0.965,
    -0.2 * sin(3 * t),
  )
const byte = (x) => Math.max(0, Math.min(255, round(x)))
const light = new Vector3(-0.6, 0.83, 0.57).normalize()
for (let k = 0; k < steps; k++) {
  const t = (PI * 2 * k) / steps,
    center = at(t)
  const tangent = at(t + 0.001)
    .sub(at(t - 0.001))
    .normalize()
  const across = tangent
    .clone()
    .cross(new Vector3(0, 0, 1))
    .normalize()
  const out = across.clone().cross(tangent)
  for (let j = 0; j < strands; j++) {
    const i = k * strands + j
    const a = j * ((2 * PI) / strands) + t * 2
    const axis = across.clone().multiplyScalar(cos(a)).addScaledVector(out, sin(a))
    const p = center.clone().addScaledVector(axis, 0.084)
    const band = j === 3 || j === 9
    const rgb = band ? [0.96, 0.73, 0.38] : j < 6 ? [0.1, 0.49, 0.49] : [0.13, 0.29, 0.43]
    const lit = Math.max(0, axis.dot(light))
    const sheen = lit ** 10 * 0.32 + Math.abs(axis.z) ** 10 * 0.08
    for (let c = 0; c < 3; c++) {
      pos.writeUIntLE(round(p.getComponent(c) * 4096) & 0xffffff, i * 9 + c * 3, 3)
      const value = rgb[c] * (0.58 + 0.49 * lit) + sheen
      color[i * 3 + c] = byte(255 * (0.5 + ((value - 0.5) * 0.15) / 0.2820947918))
      scale[i * 3 + c] = byte((log(band ? 0.0165 : 0.0175) + 10) * 16)
    }
    rot.writeUInt32LE(0xc0000000, i * 4)
  }
}
const header = Buffer.alloc(16)
header.write('NGSP')
header.writeUInt32LE(3, 4)
header.writeUInt32LE(n, 8)
header[13] = 12
const result = gzipSync(Buffer.concat([header, pos, alpha, color, scale, rot]), { level: 9, mtime: 0 })
if (result.length >= 50_000) throw Error('Fixture exceeds the 50 KB self-check budget')
writeFileSync(new URL('../../public/plugins/actor-splat-gnm/selfcheck.spz', import.meta.url), result)
console.log(`${n} splats, ${result.length} bytes`)
