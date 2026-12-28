import * as THREE from 'three'
import { seaLevel, type AddMesh } from './landscape'

/** Cambered sailcloth with reef seams, rigging and a dark gunwale at the waterline. */
export function addChannel(
  add: AddMesh,
  batch: (parts: THREE.BufferGeometry[], material: THREE.Material, name: string) => THREE.Mesh,
  dark: THREE.Material,
) {
  const canvas: number[] = [],
    colors: number[] = [],
    indices: number[] = []
  const keels: THREE.BufferGeometry[] = []
  const mast = (a: THREE.Vector3, b: THREE.Vector3, r: number) => {
    const dir = b.clone().sub(a)
    const mid = a.clone().lerp(b, 0.5)
    const span = new THREE.CylinderGeometry(r * 0.65, r, dir.length(), 6, 1, true)
    span.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()),
    )
    keels.push(span.translate(mid.x, mid.y, mid.z))
  }
  for (const [x, z, s, heading] of [
    [9.3, -32.7, 0.86, 0.12],
    [-1.25, -40.5, 0.64, -0.35],
  ]) {
    const point = (a: number, b: number, c: number) =>
      new THREE.Vector3(
        x + s * (Math.cos(heading) * a - Math.sin(heading) * c),
        seaLevel + s * b,
        z + s * (Math.sin(heading) * a + Math.cos(heading) * c),
      )
    const hull = new THREE.SphereGeometry(1, 24, 8, 0, Math.PI * 2, Math.PI * 0.48, Math.PI * 0.52)
      .scale(1.41 * s, 0.35 * s, 0.39 * s)
      .rotateY(-heading)
      .translate(x, seaLevel + 0.17 * s, z)
    keels.push(hull)
    mast(point(-1.37, 0.17, 0), point(1.37, 0.17, 0), 0.045 * s)
    mast(point(0.04, 0.12, 0), point(0.04, 3.55, 0), 0.027 * s)
    mast(point(0.04, 3.39, 0), point(1.33, 0.19, 0), 0.008 * s)
    mast(point(0.04, 3.51, 0), point(-1.31, 0.18, 0), 0.008 * s)
    mast(point(0.04, 0.35, 0), point(-1.42, 0.39, 0), 0.023 * s)
    for (const dir of [-1, 1]) {
      const jib = dir > 0,
        base = canvas.length / 3,
        n = 12
      for (let j = 0; j <= n; j++)
        for (let i = 0; i <= n; i++) {
          const u = i / n,
            v = j / n
          const span = (1 - 0.98 * v) * (jib ? 1.04 : 1.38)
          const bow = Math.sin(Math.PI * u) * (1 - v * v)
          const a =
            0.04 +
            dir * ((jib ? 0.19 : 0.064) + u * span + (jib ? 0.07 : -0.12) * Math.sin(Math.PI * v))
          const b = (jib ? 0.48 : 0.4) + v * (jib ? 2.37 : 2.93) + 0.036 * u * (1 - v) - 0.058 * bow
          const p = point(a, b, 0.248 * bow + u * span * (jib ? 0.18 : -0.23))
          canvas.push(p.x, p.y, p.z)
          const k = (j % 4 === 0 ? 0.76 : 1) * (i === 0 || i === n ? 0.64 : 1)
          colors.push(k, 0.92 * k, 0.73 * k)
          if (i && j) {
            const q = base + j * (n + 1) + i
            indices.push(q - n - 2, q - 1, q, q - n - 2, q, q - n - 1)
          }
        }
    }
  }
  const sails = new THREE.BufferGeometry()
  sails.setAttribute('position', new THREE.Float32BufferAttribute(canvas, 3))
  sails.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  sails.setIndex(indices)
  sails.computeVertexNormals()
  add(
    sails,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide }),
    'bay-sails',
  )
  batch(keels, dark, 'sailing-boats')

  // Slim, swept wings with a changing dihedral, so each bird banks differently.
  const wings: THREE.BufferGeometry[] = []
  for (const [x, y, z, s, tilt, phase] of [
    [-1.7, 7.15, -25, 0.49, -0.17, 0.32],
    [-3.9, 7.79, -29, 0.4, 0.21, 0.04],
    [0.25, 6.32, -30, 0.41, 0.08, -0.21],
    [3.85, 7.98, -35, 0.53, -0.12, 0.04],
    [5, 7.63, -37, 0.32, 0.29, 0.4],
  ]) {
    const body = new THREE.SphereGeometry(1, 8, 6)
      .scale(0.077 * s, 0.074 * s, 0.26 * s)
      .translate(x, y, z)
    wings.push(body)
    for (const d of [-1, 1]) {
      const shape = new THREE.PlaneGeometry(1, 1, 12, 2)
      const pos = shape.attributes.position
      for (let i = 0; i < pos.count; i++) {
        const u = pos.getX(i) + 0.5,
          v = pos.getY(i)
        const width = (0.14 + 0.17 * Math.sin(u * 3.14)) * (1 - u * u)
        const lift = u * (d * tilt + phase) + 0.161 * Math.sin(u * 3.72) - 0.04 * v
        pos.setXYZ(i, x + d * u * s, y + lift * s, z + s * (v * width + 0.22 * u * u))
      }
      shape.computeVertexNormals()
      wings.push(shape)
    }
  }
  batch(
    wings,
    new THREE.MeshStandardMaterial({ color: 0x686963, side: THREE.DoubleSide, roughness: 0.92 }),
    'gulls',
  )
}
