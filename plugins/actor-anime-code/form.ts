import * as THREE from 'three'

export type Point = [x: number, y: number, z: number]
export type Joint = { id: number; bone: THREE.Bone; at: Point }
export type Weights = Joint | [Joint, Joint, number]
type Paint = number
export const dye = {
  face: 0,
  hair: 1,
  skin: 2,
  pearl: 3,
  blue: 4,
  silk: 5,
  gold: 6,
  gem: 7,
  tights: 8,
  pleat: 9,
  silkEdge: 10,
  strand: 11,
  cap: 12,
  ear: 13,
  curtain: 14,
  cuff: 15,
  bodice: 16,
  upper: 17,
  coat: 18,
  trim: 20,
  boot: 21,
}
export const tau = 2 * Math.PI
export const clamp = (x: number) => Math.max(0, Math.min(1, x))
export const blend = (a: Joint, b: Joint, w: number): Weights => [a, b, clamp(w)]
export const lerp = (a: number, b: number, u: number) => a + (b - a) * u

/** Centripetal paths aren't appropriate for design tables with widths and tilt
 * in different units. Interpolate every field at the same station instead. */
export function curve<T extends number[]>(rows: T[], t: number): T {
  const u = clamp(t) * (rows.length - 1)
  const i = Math.min(rows.length - 2, Math.floor(u))
  const f = u - i
  const a = rows[Math.max(0, i - 1)],
    b = rows[i],
    c = rows[i + 1],
    d = rows[Math.min(rows.length - 1, i + 2)]
  return b.map(
    (n, j) =>
      n +
      0.5 *
        f *
        (c[j] - a[j] + f * (2 * a[j] - 5 * n + 4 * c[j] - d[j] + f * (3 * (n - c[j]) + d[j] - a[j]))),
  ) as T
}

export type Section = [y: number, halfWidth: number, depth: number, centerZ?: number, centerX?: number]
export class Pattern {
  readonly joints: Joint[] = []
  private points: number[] = []
  private ink: number[] = []
  private jointsAt: number[] = []
  private influence: number[] = []
  private triangles: number[] = []
  private seams: [number, number][] = []
  private unlined: number[] = []
  private complete = false
  bone(name: string, at: Point, parent?: Joint): Joint {
    const bone = new THREE.Bone()
    bone.name = name
    bone.position.fromArray(at)
    if (parent) {
      bone.position.sub(new THREE.Vector3(...parent.at))
      parent.bone.add(bone)
    }
    const joint = { id: this.joints.length, at, bone }
    this.joints.push(joint)
    return joint
  }
  // A ring goes from back to front via -X. U cross V faces outwards.
  surface(
    paint: Paint,
    joint: Weights | ((p: Point, u: number, v: number) => Weights),
    columns: number,
    rows: number,
    sample: (u: number, v: number) => Point,
    closed = true,
    seed = 0,
  ) {
    const indices =
      this.complete || paint === dye.curtain || paint === dye.cap ? this.unlined : this.triangles
    for (let j = 0; j <= rows; j++) {
      const start = this.points.length / 3
      for (let i = 0; i <= columns; i++) {
        const u = i / columns,
          v = j / rows
        const p = sample(u, v)
        const w = typeof joint === 'function' ? joint(p, u, v) : joint
        const [a, b, m] = Array.isArray(w) ? w : [w, w, 0]
        this.points.push(...p)
        this.ink.push(paint, u, v, seed)
        this.jointsAt.push(a.id, b.id, 0, 0)
        this.influence.push(1 - m, m, 0, 0)
        const k = start + i
        if (i < columns && j < rows)
          indices.push(k, k + 1, k + columns + 1, k + 1, k + columns + 2, k + columns + 1)
      }
      if (closed) this.seams.push([start, start + columns])
    }
  }
  loft(
    paint: Paint,
    joint: Weights | ((p: Point, u: number, v: number) => Weights),
    sections: Section[],
    n = 16,
    steps = sections.length - 1,
    detail?: (p: Point, a: number, t: number) => Point,
  ) {
    const rows = sections.map(([y, w, d, z = 0, x = 0]) => [y, w, d, z, x])
    this.surface(paint, joint, n, steps, (u, v) => {
      const [y, w, d, z, x] = curve(rows, v)
      const a = (u - 0.5) * tau
      const p: Point = [x + w * Math.sin(a), y, z + d * Math.cos(a)]
      return detail ? detail(p, a, v) : p
    })
  }
  /** Tapered brush stroke through 3D control points, also used for piping and jewellery. */
  cord(
    paint: Paint,
    joint: Weights,
    path: Point[],
    radius: number | ((t: number) => number),
    steps = 8,
    n = 5,
  ) {
    const sample = (v: number) => new THREE.Vector3(...curve(path, v))
    let right = new THREE.Vector3(0, 0, 1)
    this.surface(paint, joint, n, steps, (u, v) => {
      const d = sample(v + 0.001)
        .sub(sample(v - 0.001))
        .normalize()
      if (Math.abs(d.dot(right)) > 0.999) right.set(1, 0, 0)
      const side = new THREE.Vector3().crossVectors(d, right).normalize()
      right = new THREE.Vector3().crossVectors(side, d).normalize()
      const r = typeof radius === 'number' ? radius : radius(v)
      return sample(v)
        .addScaledVector(side, r * Math.sin(tau * u))
        .addScaledVector(right, r * Math.cos(tau * u))
        .toArray()
    })
  }
  /** End the contiguous outline index range. Fine embroidery has its own edge colour. */
  outline() {
    this.complete = true
  }
  finish() {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.points, 3))
    geometry.setAttribute('ink', new THREE.Float32BufferAttribute(this.ink, 4))
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.jointsAt, 4))
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.influence, 4))
    geometry.setIndex([...this.triangles, ...this.unlined])
    geometry.computeVertexNormals()
    const n = geometry.getAttribute('normal')
    for (const [a, b] of this.seams) {
      const v = new THREE.Vector3()
        .fromBufferAttribute(n, a)
        .add(new THREE.Vector3().fromBufferAttribute(n, b))
        .normalize()
      n.setXYZ(a, v.x, v.y, v.z)
      n.setXYZ(b, v.x, v.y, v.z)
    }
    geometry.addGroup(0, this.triangles.length + this.unlined.length, 0)
    if (this.triangles.length) geometry.addGroup(0, this.triangles.length, 1)
    return geometry
  }
}
