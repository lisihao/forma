import { Matrix4, Vector3 as V, type SkinnedMesh } from 'three'
import { ease, type MotionFrame } from '../../src/motion/contracts'
import type { Pack } from './pack'

/** Fitted sheath correction. Skinning a closed skirt to two thighs pinches
 * the hem between them. Sweep the existing pattern around both solved thighs,
 * then invert its weighted skin matrix back to bind coordinates. The bodice,
 * straps, UVs and hem topology remain the original garment. */
export function lapDrape(mesh: SkinnedMesh, pack: Pack) {
  const [, start, count] = pack.h.ranges.find((r) => r[0] === 'satin')!
  const ids = [...new Set(pack.triangles.subarray(start, start + count))].filter(
    (i) => pack.positions[3 * i + 1] < 1.08,
  )
  const attribute = mesh.geometry.getAttribute('position'),
    skin = mesh.geometry.getAttribute('skinWeight')
  const { bones, boneInverses } = mesh.skeleton
  const matrices = bones.map(() => new Matrix4())
  const inv = new Matrix4(),
    mix = new Matrix4(),
    point = new V(),
    desired = new V()
  const pattern = ids.map((i) => {
    const a = (pack.uv[i * 2] / 65535 - 0.5) * Math.PI * 2
    return {
      i,
      side: Math.sin(a),
      front: Math.cos(a),
      wave: Math.cos(a * 7),
      v: new V(),
      u: 0,
      weight: 0,
    }
  })
  let used = false,
    evening = false
  const at = (id: number) => mesh.worldToLocal(bones[id].getWorldPosition(new V()))
  function fit(rest: Float32Array, gala: boolean) {
    used = false
    evening = gala
    if (!gala) return
    for (const p of pattern) {
      p.v.fromArray(rest, p.i * 3)
      const y = pack.positions[p.i * 3 + 1]
      p.u = Math.min(1, Math.max(0, (0.931 - y) / 0.308))
      p.weight = 1 - ease(y, 0.907, 1.05)
    }
  }
  function update(depth: number, f: MotionFrame | null) {
    const seated = evening && f?.seat && depth > 0
    if (!seated) {
      if (!used) return false
      used = false
      for (const { i, v } of pattern) attribute.setXYZ(i, v.x, v.y, v.z)
      return true
    }
    used = true
    const a = at(60),
      b = at(56),
      la = at(61).sub(a),
      lb = at(57).sub(b)
    const seat = f!.seat!.originWorldM[1] - f!.root[1]
    const lip = mesh.worldToLocal(new V(...f!.seat!.originWorldM)).z + f!.seat!.sizeM[1] * 0.5
    const amount = ease(depth, 0.04, 0.84)
    inv.copy(mesh.matrixWorld).invert()
    for (const [i, m] of matrices.entries())
      m.multiplyMatrices(inv, bones[i].matrixWorld).multiply(boneInverses[i])
    for (const { i, side, front, wave, v, u, weight } of pattern) {
      if (!weight) continue
      const t = 0.74 * u
      const x1 = a.x + la.x * t,
        x2 = b.x + lb.x * t
      const y1 = a.y + la.y * t,
        y2 = b.y + lb.y * t
      const z1 = a.z + la.z * t,
        z2 = b.z + lb.z * t
      const cx = (x1 + x2) * 0.5,
        cy = (y1 + y2) * 0.5,
        cz = (z1 + z2) * 0.5
      const width =
        Math.abs(x1 - x2) * 0.48 + 0.1 - 0.022 * u + 0.013 * u * (1 - Math.abs(x1 - x2) / 0.2)
      const height = 0.103 - 0.024 * u + Math.abs(y1 - y2) * 0.47
      const edge = wave * 0.002 * u
      const y = cy + (height + edge) * front + side * (y1 - y2) * 0.19
      const z = cz + front * 0.126 * (1 - u) + 0.013 * u - 0.014 * (1 - u)
      desired.set(
        cx + side * (width + edge),
        Math.max(y, seat + 0.001 - ease(z, lip, lip + 0.075) * 0.06),
        z,
      )
      mix.elements.fill(0)
      for (let k = 0; k < 4; k++) {
        const w = skin.getComponent(i, k)
        if (!w) continue
        const m = matrices[pack.indices[4 * i + k]].elements
        for (let j = 0; j < 16; j++) mix.elements[j] += m[j] * w
      }
      point.copy(v).lerp(desired.applyMatrix4(mix.invert()), amount * weight)
      attribute.setXYZ(i, point.x, point.y, point.z)
    }
    return true
  }
  return { fit, update, evening: () => evening }
}
