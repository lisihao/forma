// Local reference domain for GNR1. Probe a worn foot before stance correction.
// The sampled U is a coverage bound, not an opening or a collision certificate.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { decodePack, projectIdentity } from '../../plugins/actor-gnm-real/pack.ts'
import { startingLooks } from '../../plugins/actor-gnm-real/customize.ts'
import { pumpPitch } from '../../plugins/actor-gnm-real/rig.ts'
import { gnrBinding } from '../../plugins/actor-gnm-real/finish.ts'
import { bound } from '../../src/aesthetic/core.ts'

export function calibrate() {
  const bytes = readFileSync('public/plugins/actor-gnm-real/gnm-bg3-pack.bin')
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  if (sha256 !== gnrBinding.meshDigest) throw Error('Recalibrate the GNR1 topology before measuring')
  const p = decodePack(bytes)
  const positions = p.h.bones.flatMap((name, i) =>
    ['left_foot', 'right_foot'].includes(name) ? [i] : [],
  )
  if (positions.length !== 2 || positions.some((k) => !p.h.bones[k + 1].endsWith('toe_base')))
    throw Error('Ankle mapping changed')
  const faces = (names) =>
    p.h.ranges.flatMap(([name, start, n]) =>
      names.includes(name) ? Array.from(p.triangles.subarray(start, start + n)) : [],
    )
  const hosiery = faces(['hosiery']),
    upper = faces(['patent', 'shoeMetal'])
  const vertices = new Set([...hosiery, ...upper])
  const c = Math.cos(pumpPitch),
    s = Math.sin(pumpPitch)
  const rows = []
  for (const { id, value } of [...startingLooks, { id: 'neutral', value: { morphs: {} } }]) {
    const { rest, joints } = projectIdentity(p, value.morphs)
    for (const foot of positions) {
      const points = []
      const local = (i, d) => (rest[3 * i + d] - joints[foot * 3 + d]) * 1000
      const ty = (joints[foot * 3 + 4] - joints[foot * 3 + 1]) * 1000,
        tz = (joints[foot * 3 + 5] - joints[foot * 3 + 2]) * 1000
      for (const i of vertices) {
        const x = local(i, 0),
          y = local(i, 1),
          z = local(i, 2)
        let h = y,
          f = z
        for (let j = 4 * i; j < 4 * i + 4; j++) {
          const k = p.indices[j]
          if (k !== foot && k !== foot + 1) continue
          const a = k === foot ? y : ty,
            b = k === foot ? z : tz,
            w = p.weights[j] / 255
          h += w * ((c - 1) * a - s * b)
          f += w * (s * a + (c - 1) * b)
        }
        points[i] = [x, h, f]
      }
      const raster = (ids) => {
        const out = new Float64Array(24 * 80).fill(-Infinity)
        for (let i = 0; i < ids.length; i += 3) {
          const [x, y, z] = points[ids[i]],
            [u, h, v] = points[ids[i + 1]],
            [r, g, q] = points[ids[i + 2]]
          const det = (u - x) * (q - z) - (r - x) * (v - z)
          if (Math.abs(det) < 1e-10) continue
          const maxX = Math.min(12, Math.ceil(Math.max(x, u, r))),
            maxZ = Math.min(120, Math.ceil(Math.max(z, v, q)))
          for (let a = Math.max(-12, Math.floor(Math.min(x, u, r))); a < maxX; a++)
            for (let b = Math.max(40, Math.floor(Math.min(z, v, q))); b < maxZ; b++) {
              const l = ((a + 0.5 - x) * (q - z) - (b + 0.5 - z) * (r - x)) / det,
                m = ((b + 0.5 - z) * (u - x) - (a + 0.5 - x) * (v - z)) / det
              if (l < -1e-8 || m < -1e-8 || l + m > 1.00000001) continue
              const t = (b - 40) * 24 + a + 12,
                d = y + l * (h - y) + m * (g - y)
              if (d <= 20) out[t] = Math.max(out[t], d)
            }
        }
        return out
      }
      const H = raster(hosiery),
        S = raster(upper)
      for (const stopMm of [110, 120]) {
        let n = 0,
          material = 0,
          visible = 0
        for (let i = 0; i < H.length; i++) {
          const x = (i % 24) - 11.5,
            z = 40.5 + Math.floor(i / 24)
          if (z > stopMm - 12 + Math.sqrt(144 - x * x)) continue
          n++
          material += Number.isFinite(H[i])
          visible += H[i] > S[i]
        }
        rows.push({
          id,
          foot,
          stopMm,
          n,
          material,
          visible,
          fullCoverageDiagnostic: bound(n, material, visible, 1),
        })
      }
    }
  }
  return {
    sha256,
    bytes: bytes.byteLength,
    vertices: p.h.vertices,
    triangles: p.triangles.length / 3,
    pumpPitch,
    domain: 'local ankle before floor correction, 1 mm grid, 24 mm U, z ≥ 40 mm, down from y=20 mm',
    rows,
  }
}
