import * as THREE from 'three'
import type { ActorAppearance } from '../../src/composer/appearance'

type Morphs = ActorAppearance['morphs']
type Values = {
  cheekWidth: number
  jawContour: number
  eyeShape: number
  shoulderWidth: number
  waistCurve: number
}
type Field = [number, number, number] // displacement, x derivative, y derivative

const bounded = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? THREE.MathUtils.clamp(value, -1, 1) : 0

/** Smoothstep and its derivative. */
function rise(x: number, a: number, b: number): [number, number] {
  const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1)
  return [t * t * (3 - 2 * t), (6 * t * (1 - t)) / (b - a)]
}
function band(x: number, a: number, b: number, c: number, d: number): [number, number] {
  const [lo, dl] = rise(x, a, b),
    [hi, dh] = rise(x, c, d)
  return [lo * (1 - hi), dl * (1 - hi) - lo * dh]
}

/** Model-space fields are shared by skin and both coats, and taper before hands and neck. */
function fields(name: string, x: number, y: number): [Field, Field] {
  const ax = Math.abs(x),
    sign = Math.sign(x)
  if (name === 'Face') {
    const [side, ds] = rise(ax, 0.012, 0.065)
    const [cheek, dc] = band(y, 1.435, 1.466, 1.493, 1.525)
    const [jaw, dj] = band(y, 1.435, 1.46, 1.48, 1.517)
    return [
      [sign * side * 0.0035 * cheek, ds * 0.0035 * cheek, sign * side * 0.0035 * dc],
      [sign * side * 0.003 * jaw, ds * 0.003 * jaw, sign * side * 0.003 * dj],
    ]
  }
  const [sy, dsy] = band(y, 1.16, 1.22, 1.3, 1.37)
  const [sx, dsx] = rise(ax, 0.2, 0.3)
  // The top of the rigid belt is at 1.0331 m. Its contact ring must
  // stay put, even when the waist is at its widest.
  const [wy, dwy] = band(y, 1.034, 1.087, 1.105, 1.19)
  const [wx, dwx] = rise(ax, 0.17, 0.24)
  return [
    [0.16 * x * sy * (1 - sx), 0.16 * sy * (1 - sx - ax * dsx), 0.16 * x * dsy * (1 - sx)],
    [0.133 * x * wy * (1 - wx), 0.133 * wy * (1 - wx - ax * dwx), 0.133 * x * dwy * (1 - wx)],
  ]
}

/** Sculpt immutable rest positions and transport authored normals with the field's inverse transpose. */
export function sculptPilot(meshes: THREE.Mesh[]) {
  const seen = new Set<THREE.BufferGeometry>()
  const parts = meshes.flatMap((mesh) => {
    const geometry = mesh.geometry
    const face = mesh.name === 'Face'
    if (seen.has(geometry) || !['Face', 'Torso', 'Coat', 'cropped-jacket'].includes(mesh.name))
      return []
    const position = geometry.getAttribute('position'),
      normal = geometry.getAttribute('normal')
    if (
      !position ||
      !normal ||
      position.itemSize !== 3 ||
      normal.itemSize !== 3 ||
      normal.count !== position.count
    )
      return []
    seen.add(geometry)
    const indices: number[] = [],
      rest: number[] = [],
      normals: number[] = [],
      coefficients: number[] = []
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i),
        y = position.getY(i)
      const [a, b] = fields(mesh.name, x, y)
      // A rounder jaw shortens the chin; the mouth and lids stay anchored.
      const [chin, slope] = face ? rise(y, 1.443, 1.475) : [1, 0]
      if (chin === 1 && !a.some(Boolean) && !b.some(Boolean)) continue
      indices.push(i)
      rest.push(x, y, position.getZ(i))
      normals.push(normal.getX(i), normal.getY(i), normal.getZ(i))
      coefficients.push(...a, ...b, 0.004 * (1 - chin), -0.004 * slope)
    }
    return [
      {
        geometry,
        position,
        normal,
        face,
        indices: new Uint32Array(indices),
        rest: new Float32Array(rest),
        normals: new Float32Array(normals),
        coefficients: new Float32Array(coefficients),
        lastA: 0,
        lastB: 0,
      },
    ]
  })
  return (morphs?: Morphs): Values => {
    const values: Values = {
      cheekWidth: bounded(morphs?.cheekWidth),
      jawContour: bounded(morphs?.jawContour),
      eyeShape: bounded(morphs?.eyeShape),
      shoulderWidth: bounded(morphs?.shoulderWidth),
      waistCurve: bounded(morphs?.waistCurve),
    }
    for (const part of parts) {
      const { position, normal, rest, normals, coefficients, geometry, indices } = part
      const a = part.face ? values.cheekWidth : values.shoulderWidth
      const b = part.face ? values.jawContour : values.waistCurve
      if (a === part.lastA && b === part.lastB) continue
      part.lastA = a
      part.lastB = b
      const zero = a === 0 && b === 0
      for (let k = 0; k < indices.length; k++) {
        const i = indices[k],
          j = k * 3,
          c = k * 8
        const dx = a * coefficients[c] + b * coefficients[c + 3]
        position.setXYZ(i, rest[j] + dx, rest[j + 1] + b * coefficients[c + 6], rest[j + 2])
        if (zero) {
          normal.setXYZ(i, normals[j], normals[j + 1], normals[j + 2])
          continue
        }
        // J = [[1 + du/dx, du/dy, 0], [0,1 + dv/dy,0], [0,0,1]].
        const ux = a * coefficients[c + 1] + b * coefficients[c + 4]
        const uy = a * coefficients[c + 2] + b * coefficients[c + 5]
        const nx = normals[j] / (1 + ux),
          ny = (normals[j + 1] - uy * nx) / (1 + b * coefficients[c + 7]),
          nz = normals[j + 2]
        const length = Math.hypot(nx, ny, nz)
        if (length > 1e-12) normal.setXYZ(i, nx / length, ny / length, nz / length)
        else normal.setXYZ(i, normals[j], normals[j + 1], normals[j + 2])
      }
      position.needsUpdate = true
      normal.needsUpdate = true
      // Bounds will be lazily recalculated if a consumer needs them.
      geometry.boundingBox = null
      geometry.boundingSphere = null
    }
    return values
  }
}
