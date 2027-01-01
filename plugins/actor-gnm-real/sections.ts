import { MathUtils as M, Vector3 as V } from 'three'
import type { Pack } from './pack'

export type Identity = { rest: Float32Array; joints: Float32Array }
export type Side = -1 | 1
export type Section = {
  center: V
  rx: number
  rz: number
  allowance: number
  radius(angle: number): number
  surface: 'direct' | 'tailoring-proxy'
}
export const columns = 96
const tau = Math.PI * 2
const at = (p: Float32Array, i: number) => new V().fromArray(p, 3 * i)
export function groupIds(pack: Pack, name: string) {
  const [, offset, n] = pack.h.ranges.find((r) => r[0] === name)!
  return [...new Set(pack.triangles.subarray(offset, offset + n))].sort((a, b) => a - b)
}
const cache = new WeakMap<Pack, number[]>()
export function pattern(pack: Pack) {
  let ids = cache.get(pack)
  if (!ids) {
    // GNR1's sheet has periodic U and a sequence of complete courses.
    // Stop at the first separate shoulder strap, not the last satin index.
    const all = groupIds(pack, 'satin')
    let n = 0
    while (
      n + columns <= all.length &&
      pack.uv[2 * all[n]] === 0 &&
      pack.uv[2 * all[n + columns / 2]] >= 32760 &&
      pack.uv[2 * all[n + columns - 1]] > 64000
    )
      n += columns
    if (n < columns * 20) throw Error('Unrecognized GNR1 tailoring chart')
    ids = all.slice(0, n)
    cache.set(pack, ids)
  }
  return ids
}
function centerOn(a: V, b: V, h: number) {
  return a.clone().lerp(b, M.clamp((h - a.y) / (b.y - a.y), 0, 1))
}
const soft = (v: number, lo: number, hi: number) => M.smootherstep(v, lo, hi)
// Optional radial fixture on the projected identity, in metres. Move the
// actual clothed leg / shoulder samples as well as the concealed torso proxy.
// No joint length, hand, face or shoe contact point is rescaled.
export function expandRadially(pack: Pack, body: Identity, metres: number): Identity {
  if (!metres) return body
  const rest = body.rest.slice(),
    j = body.joints
  const joint = (i: number) => at(j, i)
  const waist = joint(2).y,
    shoulder = joint(9).y
  const sheet = pattern(pack),
    ringZ = new Map<number, number>()
  for (let k = 0; k < sheet.length; k += columns) {
    const z = (rest[sheet[k] * 3 + 2] + rest[sheet[k + columns / 2] * 3 + 2]) * 0.5
    for (let u = 0; u < columns; u++) ringZ.set(sheet[k + u], z)
  }
  const ids = new Set([
    ...groupIds(pack, 'satin'),
    ...groupIds(pack, 'shoulders'),
    ...groupIds(pack, 'hosiery'),
    ...groupIds(pack, 'shoeMetal'),
  ])
  for (const i of ids) {
    const p = at(rest, i),
      h = p.y,
      s = p.x < 0 ? 0 : 1
    let x = 0,
      z = ringZ.get(i) ?? joint(3).z
    let w = 1 - soft(h, waist + 0.102, shoulder + 0.065)
    if (h < joint(0).y - 0.08 && i < pack.h.skin) {
      const k = 56 + s * 4
      const m = h < joint(k + 1).y ? k + 1 : k
      const c = centerOn(joint(m), joint(m + 1), h)
      x = c.x
      z = c.z
      w = soft(h, joint(k + 2).y + 0.105, joint(k + 1).y)
    } else if (h < waist - 0.15 && i >= pack.h.skin && !ringZ.has(i)) continue
    else if (i < pack.h.skin && Math.abs(p.x) > 0.14) {
      const k = s === 0 ? 9 : 33
      const c = centerOn(joint(k), joint(k + 1), h)
      const blend = soft(Math.abs(p.x), 0.14, 0.217)
      x = c.x * blend
      z = M.lerp(z, c.z, blend)
      w *= soft(h, joint(k + 1).y - 0.04, joint(k + 1).y + 0.12)
    }
    const d = Math.hypot(p.x - x, p.z - z)
    if (d > 1e-5) {
      rest[3 * i] += ((p.x - x) * w * metres) / d
      rest[3 * i + 2] += ((p.z - z) * w * metres) / d
    }
  }
  return { rest, joints: j }
}

function section(
  center: V,
  rx: number,
  rz: number,
  surface: Section['surface'],
  allowance = 0.003,
): Section {
  return {
    center,
    rx,
    rz,
    surface,
    allowance,
    radius(a) {
      return 1 / Math.hypot(Math.sin(a) / rx, Math.cos(a) / rz)
    },
  }
}
export function bodySections(pack: Pack, { rest, joints }: Identity) {
  const joint = (i: number) => at(joints, i)
  const ids = pattern(pack)
  // In the distributed pack, the covered chest, waist and upper thighs are
  // cut away. The morphing cut sheet supplies their conservative envelope.
  const rings = []
  for (let k = 0; k < ids.length; k += columns) {
    const back = at(rest, ids[k]),
      front = at(rest, ids[k + columns / 2])
    let y = 0
    for (let q = 0; q < columns; q++) y += rest[ids[k + q] * 3 + 1] / columns
    const cz = (front.z + back.z) * 0.5
    const radii = Array.from({ length: columns }, (_, q) => {
      const p = at(rest, ids[k + q])
      return Math.hypot(p.x, p.z - cz)
    })
    rings.push({ y, cz, radii, offset: k })
  }
  const courses = rings.sort((a, b) => a.y - b.y)
  const waist = courses
    .filter((c) => c.y > joint(1).y && c.y < joint(2).y + 0.02)
    .sort((a, b) => a.radii[columns / 4] - b.radii[columns / 4])[0]
  function torsoAt(h: number): Section {
    let hi = 1
    while (hi < courses.length - 1 && courses[hi].y < h) hi++
    const a = courses[hi - 1],
      b = courses[hi]
    const t = M.clamp((h - a.y) / Math.max(1e-7, b.y - a.y), 0, 1)
    function radius(angle: number) {
      const bin = M.euclideanModulo((angle / tau + 0.5) * columns, columns)
      const i = Math.floor(bin),
        k = (i + 1) % columns
      const sample = (r: number[]) => M.lerp(r[i], r[k], bin - i)
      return M.lerp(sample(a.radii), sample(b.radii), t)
    }
    return {
      center: new V(0, h, M.lerp(a.cz, b.cz, t)),
      allowance: 0.003,
      rx: radius(Math.PI / 2),
      rz: radius(0),
      surface: 'tailoring-proxy',
      radius,
    }
  }
  // Heights run down the fitted bone centreline. Measure radii in its
  // transverse frame, including the slant of the original A-pose arms.
  function segment(index: number, samples: number[], limit: number) {
    const start = joint(index),
      end = joint(index + 1),
      axis = end.clone().sub(start)
    const len = axis.length()
    axis.normalize()
    const lateral = new V().crossVectors(axis, new V(0, 0, 1)).normalize()
    const depth = new V().crossVectors(lateral, axis).normalize()
    const n = 24
    const values = Array.from({ length: n + 1 }, () => ({ x: 0, z: 0 }))
    for (const i of samples) {
      const p = at(rest, i)
      if (p.x * start.x <= 0) continue
      p.sub(start)
      const f = p.dot(axis) / len
      if (f < -0.08 || f > 1.08) continue
      const x = Math.abs(p.dot(lateral)),
        z = Math.abs(p.dot(depth))
      if (Math.hypot(x, z) > limit) continue
      for (const k of [Math.floor(f * n), Math.ceil(f * n)]) {
        if (k < 0 || k > n) continue
        const v = values[k]
        v.x = Math.max(v.x, x)
        v.z = Math.max(v.z, z)
      }
    }
    return (h: number) => {
      const u = M.clamp((h - start.y) / (end.y - start.y), 0, 1) * n
      const k = Math.min(n - 1, Math.floor(u))
      return section(
        centerOn(start, end, h),
        M.lerp(values[k].x, values[k + 1].x, u - k),
        M.lerp(values[k].z, values[k + 1].z, u - k),
        'direct',
      )
    }
  }
  const arms = [...groupIds(pack, 'shoulders'), ...groupIds(pack, 'skin')]
  const legs = groupIds(pack, 'hosiery')
  const limbs = [9, 33, 56, 60].map((k) => [
    segment(k, k < 50 ? arms : legs, k < 50 ? 0.079 : 0.102),
    segment(k + 1, k < 50 ? arms : legs, k < 50 ? 0.066 : 0.091),
  ])
  // The two transverse frames meet at an angle. Blend their projected
  // extents across one sample spacing, retaining the actual joint centre.
  function across(limb: (typeof limbs)[number], k: number, h: number) {
    const pivot = joint(k + 1)
    const span = Math.min(pivot.distanceTo(joint(k)), pivot.distanceTo(joint(k + 2))) / 24
    const t = soft(h, pivot.y - span, pivot.y + span)
    if (t === 0 || t === 1) return limb[t === 0 ? 1 : 0](h)
    const low = limb[1](h),
      high = limb[0](h)
    return section(
      h < pivot.y ? low.center : high.center,
      M.lerp(low.rx, high.rx, t),
      M.lerp(low.rz, high.rz, t),
      'direct',
    )
  }
  function armAt(h: number, side: Side = 1) {
    return across(limbs[side === 1 ? 1 : 0], side === 1 ? 33 : 9, h)
  }
  function legAt(h: number, side: Side = 1) {
    const k = side === 1 ? 60 : 56
    const limb = limbs[side === 1 ? 3 : 2]
    const pivot = joint(k + 1)
    if (h <= pivot.y + 0.075) return across(limb, k, h)
    const top = joint(k),
      t = soft(h, pivot.y + 0.075, pivot.y + 0.2)
    const direct = limb[0](h)
    const waistRadius = torsoAt(joint(0).y).rx
    const r = waistRadius * 0.475
    const blend = (v: number) => M.lerp(v, r, t)
    return section(
      centerOn(top, pivot, h),
      blend(direct.rx),
      blend(direct.rz),
      'tailoring-proxy',
      M.lerp(direct.allowance, 0.004, t),
    )
  }
  return {
    torsoAt,
    armAt,
    legAt,
    waist: waist.y,
    course: waist.offset / columns,
    height: joint(0).y,
    upper: courses.at(-1)!.y,
  }
}
export type Sections = ReturnType<typeof bodySections>
