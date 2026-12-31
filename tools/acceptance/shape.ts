/** World-space indexed triangle soup. Coordinates are Y-up, +Z front. */
export type Soup = { positions: ArrayLike<number>; indices: ArrayLike<number> }
type Vertex = [number, number, number]
type Prepared = {
  vertices: Vertex[]
  faces: [number, number, number][]
  min: Vertex
  max: Vertex
  components: number
}

function prepare(parts: Soup[]): Prepared {
  const vertices: Vertex[] = [],
    faces: [number, number, number][] = []
  const min: Vertex = [Infinity, Infinity, Infinity],
    max: Vertex = [-Infinity, -Infinity, -Infinity]
  for (const part of parts) {
    if (part.positions.length % 3 || part.indices.length % 3)
      throw new TypeError('Invalid triangle soup lengths')
    const offset = vertices.length,
      count = part.positions.length / 3
    for (let i = 0; i < count; i++) {
      const v: Vertex = [part.positions[3 * i], part.positions[3 * i + 1], part.positions[3 * i + 2]]
      if (!v.every(Number.isFinite)) throw new TypeError('Non-finite vertex')
      vertices.push(v)
    }
    for (let i = 0; i < part.indices.length; i += 3) {
      const a = part.indices[i],
        b = part.indices[i + 1],
        c = part.indices[i + 2]
      if (![a, b, c].every((n) => Number.isInteger(n) && n >= 0 && n < count))
        throw new TypeError('Invalid triangle index')
      faces.push([a + offset, b + offset, c + offset])
      for (const index of [a, b, c])
        for (let axis = 0; axis < 3; axis++) {
          min[axis] = Math.min(min[axis], vertices[offset + index][axis])
          max[axis] = Math.max(max[axis], vertices[offset + index][axis])
        }
    }
  }
  if (!faces.length) throw new TypeError('Triangle soup is empty')
  const height = max[1] - min[1]
  if (
    !(height > 0) ||
    !Number.isFinite(height) ||
    !min.concat(max).every(Number.isFinite) ||
    min.some((value, axis) => !Number.isFinite(max[axis] - value))
  )
    throw new TypeError('Triangle soup has no finite measurable bounds')
  // Weld coincident vertices across material primitives, then count face-connected components.
  const map = new Map<string, number>(),
    parents: number[] = []
  const id = (v: Vertex) => {
    const key = v.map((n, axis) => Math.round(((n - min[axis]) / height) * 1e6)).join(',')
    let i = map.get(key)
    if (i === undefined) {
      i = parents.length
      parents.push(i)
      map.set(key, i)
    }
    return i
  }
  const find = (i: number): number => {
    while (parents[i] !== i) {
      parents[i] = parents[parents[i]]
      i = parents[i]
    }
    return i
  }
  for (const f of faces) {
    const ids = f.map((i) => id(vertices[i]))
    const root = find(ids[0])
    for (const i of ids.slice(1)) parents[find(i)] = root
  }
  const components = new Set(parents.map((_, i) => find(i))).size
  return { vertices, faces, min, max, components }
}
export function measureShape(parts: Soup[]) {
  const p = prepare(parts)
  return {
    width: p.max[0] - p.min[0],
    height: p.max[1] - p.min[1],
    depth: p.max[2] - p.min[2],
    triangles: p.faces.length,
    components: p.components,
  }
}

type Projection = { u: number; v: number; d: number; sign: number }
const views: Record<'front' | 'right' | 'back' | 'top', Projection> = {
  front: { u: 0, v: 1, d: 2, sign: 1 },
  right: { u: 2, v: 1, d: 0, sign: 1 },
  back: { u: 0, v: 1, d: 2, sign: -1 },
  top: { u: 0, v: 2, d: 1, sign: 1 },
}
function normalized(p: Prepared): Vertex[] {
  const h = p.max[1] - p.min[1]
  const centre = p.min.map((n, i) => n / 2 + p.max[i] / 2)
  return p.vertices.map((v) => {
    const result: Vertex = [(v[0] - centre[0]) / h, (v[1] - centre[1]) / h, (v[2] - centre[2]) / h]
    if (!result.every(Number.isFinite)) throw new TypeError('Triangle soup cannot be normalized')
    return result
  })
}
const SIZE = 96
function raster(p: Prepared, verts: Vertex[], view: Projection, limit: number): Float64Array {
  const z = new Float64Array(SIZE * SIZE)
  z.fill(-Infinity)
  const scale = SIZE / (limit * 2)
  for (const face of p.faces) {
    const points = face.map((i) => verts[i]),
      xy = points.map((v) => [(v[view.u] + limit) * scale, (v[view.v] + limit) * scale])
    const [[ax, ay], [bx, by], [cx, cy]] = xy
    const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
    if (Math.abs(den) < 1e-12) continue
    const loX = Math.max(0, Math.floor(Math.min(ax, bx, cx))),
      hiX = Math.min(SIZE - 1, Math.ceil(Math.max(ax, bx, cx)))
    const loY = Math.max(0, Math.floor(Math.min(ay, by, cy))),
      hiY = Math.min(SIZE - 1, Math.ceil(Math.max(ay, by, cy)))
    for (let y = loY; y <= hiY; y++)
      for (let x = loX; x <= hiX; x++) {
        const px = x + 0.5,
          py = y + 0.5
        const a = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / den
        const b = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / den,
          c = 1 - a - b
        if (a < -1e-9 || b < -1e-9 || c < -1e-9) continue
        const depth =
          view.sign * (a * points[0][view.d] + b * points[1][view.d] + c * points[2][view.d])
        const i = y * SIZE + x
        if (depth > z[i]) z[i] = depth
      }
  }
  return z
}
function score(a: Float64Array, b: Float64Array) {
  let union = 0,
    intersection = 0,
    depth = 0
  for (let i = 0; i < a.length; i++) {
    const aa = Number.isFinite(a[i]),
      bb = Number.isFinite(b[i])
    if (aa || bb) union++
    if (aa && bb) {
      intersection++
      depth += Math.min(1, Math.abs(a[i] - b[i]) / 0.2)
    }
  }
  if (!union) return { similarity: 0, silhouette: 0, depthError: 1 }
  const silhouette = intersection / union,
    depthError = intersection ? depth / intersection : 1
  return { similarity: silhouette * (1 - depthError), silhouette, depthError }
}
export function compareShape(candidate: Soup[], reference: Soup[]) {
  const a = prepare(candidate),
    b = prepare(reference),
    av = normalized(a),
    bv = normalized(b)
  let extent = 0.5
  for (const vertices of [av, bv])
    for (const v of vertices)
      for (const coordinate of v) extent = Math.max(extent, Math.abs(coordinate))
  extent *= 1.01
  const details = Object.fromEntries(
    Object.entries(views).map(([name, view]) => [
      name,
      score(raster(a, av, view, extent), raster(b, bv, view, extent)),
    ]),
  ) as Record<keyof typeof views, ReturnType<typeof score>>
  const da = (a.max[2] - a.min[2]) / (a.max[1] - a.min[1]),
    db = (b.max[2] - b.min[2]) / (b.max[1] - b.min[1])
  return {
    front: details.front.similarity,
    right: details.right.similarity,
    back: details.back.similarity,
    top: details.top.similarity,
    depthRatio: db > 0 ? Math.min(Number.MAX_VALUE, da / db) : da === 0 ? 1 : Number.MAX_VALUE,
    details,
  }
}
