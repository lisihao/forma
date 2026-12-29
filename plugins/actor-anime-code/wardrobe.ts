import * as THREE from 'three'

// The Pilot's arms descend beside its torso in bind pose. Keep the entire
// sleeves, while cutting the body above the belt. This is a geometric cut,
// not a scale or a fragment discard.
const hem = (x: number) => 1.055 - 0.2 * THREE.MathUtils.smoothstep(Math.abs(x), 0.14, 0.245)

type Vertex = { values: Record<string, number[]> }

/** Build two independently disposable meshes in the source coat's local space.
 * The caller attaches them beside `coat`, paints them and controls visibility. */
export function wardrobe(coat: THREE.SkinnedMesh) {
  const source = coat.geometry
  const index = source.index
  if (
    !index ||
    !source.getAttribute('position') ||
    !source.getAttribute('skinIndex') ||
    !source.getAttribute('skinWeight')
  )
    throw new Error('Pilot coat requires indexed, skinned geometry')
  const names = ['position', 'normal', 'uv', 'color', 'skinIndex', 'skinWeight']
  const attrs = Object.fromEntries(names.map((name) => [name, source.getAttribute(name)]))
  if (names.some((name) => !attrs[name]))
    throw new Error('Pilot coat requires normal, uv and color attributes')
  const arrays: Record<string, number[]> = Object.fromEntries(names.map((name) => [name, []]))
  const indices: number[] = []
  const read = (i: number): Vertex => ({
    values: Object.fromEntries(
      names.map((name) => {
        const a = attrs[name]
        return [name, Array.from({ length: a.itemSize }, (_, j) => a.getComponent(i, j))]
      }),
    ),
  })
  const mix = (a: Vertex, b: Vertex, t: number): Vertex => {
    const values: Record<string, number[]> = {}
    for (const name of names.filter((n) => n !== 'skinIndex' && n !== 'skinWeight'))
      values[name] = a.values[name].map((v, i) => THREE.MathUtils.lerp(v, b.values[name][i], t))
    // Bone indices are categorical. Combine weights by bone before interpolation.
    const weights = new Map<number, number>()
    for (const [v, factor] of [
      [a, 1 - t],
      [b, t],
    ] as const)
      v.values.skinIndex.forEach((bone, i) =>
        weights.set(bone, (weights.get(bone) ?? 0) + v.values.skinWeight[i] * factor),
      )
    const top = [...weights].sort((a, b) => b[1] - a[1]).slice(0, 4)
    const sum = top.reduce((s, pair) => s + pair[1], 0) || 1
    values.skinIndex = Array.from({ length: 4 }, (_, i) => top[i]?.[0] ?? 0)
    values.skinWeight = Array.from({ length: 4 }, (_, i) => (top[i]?.[1] ?? 0) / sum)
    return { values }
  }
  const emit = (v: Vertex) => {
    const n = arrays.position.length / 3
    for (const name of names) arrays[name].push(...v.values[name])
    return n
  }
  const position = attrs.position
  const distances = new Float32Array(position.count)
  for (let i = 0; i < position.count; i++) distances[i] = position.getY(i) - hem(position.getX(i))
  const mapped = new Int32Array(position.count).fill(-1)
  const cuts = new Map<string, { vertex: Vertex; index: number }>()
  const retain = (i: number) => {
    let result = mapped[i]
    if (result < 0) {
      result = arrays.position.length / 3
      for (const name of names) {
        const a = attrs[name]
        for (let component = 0; component < a.itemSize; component++)
          arrays[name].push(a.getComponent(i, component))
      }
      mapped[i] = result
    }
    return result
  }
  for (let i = 0; i < index.count; i += 3) {
    const triangle = [index.getX(i), index.getX(i + 1), index.getX(i + 2)]
    const inside = triangle.filter((v) => distances[v] >= 0).length
    if (inside === 0) continue
    if (inside === 3) {
      indices.push(retain(triangle[0]), retain(triangle[1]), retain(triangle[2]))
      continue
    }
    const polygon: number[] = []
    const cut: Vertex[] = []
    for (let j = 0; j < 3; j++) {
      const ai = triangle[j],
        bi = triangle[(j + 1) % 3]
      const da = distances[ai],
        db = distances[bi]
      if (da >= 0) polygon.push(retain(ai))
      if (da >= 0 !== db >= 0) {
        const key = ai < bi ? `${ai}:${bi}` : `${bi}:${ai}`
        let edge = cuts.get(key)
        if (!edge) {
          const value = mix(read(ai), read(bi), da / (da - db))
          edge = { vertex: value, index: emit(value) }
          cuts.set(key, edge)
        }
        polygon.push(edge.index)
        cut.push(edge.vertex)
      }
    }
    if (polygon.length < 3) continue
    const first = polygon[0]
    let previous = polygon[1]
    for (let j = 2; j < polygon.length; j++) {
      const next = polygon[j]
      indices.push(first, previous, next)
      previous = next
    }
    // A narrow raised facing follows the real cut edge, including the sides.
    if (cut.length === 2) {
      const facing = (v: Vertex, above: boolean): Vertex => {
        const values = Object.fromEntries(names.map((name) => [name, [...v.values[name]]]))
        for (let axis = 0; axis < 3; axis++) values.position[axis] += values.normal[axis] * 0.0008
        if (above) values.position[1] += 0.008
        values.color = [0.22, 0.2, 0.26, 0.375]
        values.uv = [-1, -1]
        return { values }
      }
      const a = emit(facing(cut[0], false)),
        b = emit(facing(cut[1], false))
      const c = emit(facing(cut[1], true)),
        d = emit(facing(cut[0], true))
      indices.push(a, b, c, a, c, d, c, b, a, d, c, a)
    }
  }
  const geometry = new THREE.BufferGeometry()
  for (const name of names)
    geometry.setAttribute(
      name,
      name === 'skinIndex'
        ? new THREE.Uint16BufferAttribute(arrays[name], 4)
        : new THREE.Float32BufferAttribute(arrays[name], attrs[name].itemSize),
    )
  geometry.setIndex(indices)
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  const make = (geo: THREE.BufferGeometry, name: string) => {
    const mesh = new THREE.SkinnedMesh(geo, coat.material)
    mesh.name = name
    mesh.position.copy(coat.position)
    mesh.quaternion.copy(coat.quaternion)
    mesh.scale.copy(coat.scale)
    mesh.bindMode = coat.bindMode
    mesh.bind(coat.skeleton, coat.bindMatrix)
    mesh.frustumCulled = false
    return mesh
  }

  // Layered, rounded enamel and metal sit on the curved front of the hair.
  // The surface follows its bind-pose slope instead of hovering in a flat plane.
  const head = coat.skeleton.bones.findIndex((bone) => bone.name === 'Head')
  if (head < 0) throw new Error('Pilot skeleton has no Head bone')
  const positions: number[] = [],
    colors: number[] = [],
    uvs: number[] = [],
    joints: number[] = [],
    weights: number[] = [],
    faces: number[] = []
  const angle = -0.38,
    cx = 0.06,
    cy = 1.594
  // Quadratic fit to the Pilot's fringe at 2 mm cross-sections. The
  // recessed metal edge seats inside the two overlapping strands.
  const onHair = (x: number, y: number) =>
    0.0744 - 1.021 * (x - cx) - 0.24 * (y - cy) - 12.2 * (x - cx) ** 2
  const place = (u: number, v: number): [number, number] => [
    cx + u * Math.cos(angle) - v * Math.sin(angle),
    cy + u * Math.sin(angle) + v * Math.cos(angle),
  ]
  const capsule = (length: number, width: number) => {
    const radius = width / 2,
      straight = length / 2 - radius
    const points: [number, number][] = []
    for (let side = 0; side < 2; side++)
      for (let step = 0; step <= 10; step++) {
        const a = -Math.PI / 2 + side * Math.PI + (step * Math.PI) / 10
        points.push(place((side ? -straight : straight) + radius * Math.cos(a), radius * Math.sin(a)))
      }
    return points
  }
  const layer = (
    points: [number, number][],
    color: [number, number, number],
    back: number,
    front: number,
  ) => {
    const start = positions.length / 3
    const add = (x: number, y: number, z: number) => {
      positions.push(x, y, onHair(x, y) + z)
      colors.push(...color, 0.375)
      uvs.push(-1, -1)
      joints.push(head, 0, 0, 0)
      weights.push(1, 0, 0, 0)
    }
    const center = points.reduce(
      (a, p) => [a[0] + p[0] / points.length, a[1] + p[1] / points.length],
      [0, 0],
    )
    add(center[0], center[1], front)
    for (const [x, y] of points) add(x, y, front)
    for (const [x, y] of points) add(x, y, back)
    for (let i = 0; i < points.length; i++) {
      const next = (i + 1) % points.length
      const a = start + 1 + i,
        b = start + 1 + next
      const c = start + 1 + points.length + i,
        d = start + 1 + points.length + next
      faces.push(start, a, b, a, c, d, a, d, b)
    }
  }
  layer(capsule(0.039, 0.009), [0.66, 0.6, 0.44], -0.0045, 0.0021)
  layer(capsule(0.034, 0.0053), [0.035, 0.3, 0.39], 0.002, 0.0036)
  const star: [number, number][] = []
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 4,
      radius = i % 2 ? 0.0007 : 0.0023
    star.push(place(0.006 + radius * Math.cos(a), radius * Math.sin(a)))
  }
  layer(star, [0.95, 0.88, 0.64], 0.0035, 0.0046)
  const clip = new THREE.BufferGeometry()
  clip.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  clip.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4))
  clip.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  clip.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(joints, 4))
  clip.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4))
  clip.setIndex(faces)
  clip.computeVertexNormals()
  clip.computeBoundingBox()
  clip.computeBoundingSphere()
  return { jacket: make(geometry, 'cropped-jacket'), accessory: make(clip, 'hair-clip') }
}
