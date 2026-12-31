import * as THREE from 'three'

/** Dimensions in metres. The wall stands on y=0 and is centred on x and z. */
export type OpeningSpec = {
  width: number
  height: number
  depth: number
  openingWidth: number
  openingHeight: number
  sill: number
  radius: number
}

function validate(s: OpeningSpec) {
  const values = [s.width, s.height, s.depth, s.openingWidth, s.openingHeight, s.sill, s.radius]
  if (values.some((n) => !Number.isFinite(n))) throw new RangeError('Dimensions must be finite')
  if (s.width <= 0 || s.height <= 0 || s.depth <= 0 || s.width > 100 || s.height > 100 || s.depth > 10)
    throw new RangeError('Invalid wall dimensions')
  if (
    s.openingWidth <= 0 ||
    s.openingHeight <= 0 ||
    s.openingWidth >= s.width ||
    s.sill <= 0 ||
    s.sill + s.openingHeight >= s.height
  )
    throw new RangeError('Opening must fit strictly inside wall')
  if (s.radius < 0 || s.radius > Math.min(s.openingWidth, s.openingHeight) / 2)
    throw new RangeError('Invalid corner radius')
}

/** Signed 2D rounded rectangle field, centred on the opening. */
function apertureDistance(s: OpeningSpec, x: number, y: number) {
  const qx = Math.abs(x) - s.openingWidth / 2 + s.radius
  const qy = Math.abs(y - s.sill - s.openingHeight / 2) - s.openingHeight / 2 + s.radius
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - s.radius
}

/** CSG field for the wall minus a through opening. Negative is solid, positive is empty.
 * The min/max CSG field preserves the surface and sign but is not Euclidean distance at every intersection.
 */
export function openingDistance(s: OpeningSpec, x: number, y: number, z: number) {
  validate(s)
  if (![x, y, z].every(Number.isFinite)) throw new RangeError('Point must be finite')
  const qx = Math.abs(x) - s.width / 2
  const qy = Math.abs(y - s.height / 2) - s.height / 2
  const qz = Math.abs(z) - s.depth / 2
  const wall =
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0)
  return Math.max(wall, -apertureDistance(s, x, y))
}

/** Sample the zero contour of the aperture field, counterclockwise.
 * Each arc has twelve segments. Analytical corners only choose sample directions;
 * bisection solves each position against the same SDF used by openingDistance.
 */
function apertureContour(s: OpeningSpec) {
  const x = s.openingWidth / 2
  const bottom = s.sill
  const top = s.sill + s.openingHeight
  const r = s.radius
  const solve = (seed: THREE.Vector2) => {
    const center = new THREE.Vector2(0, bottom + s.openingHeight / 2)
    const direction = seed.clone().sub(center).normalize()
    let lo = 0,
      hi = Math.hypot(x, s.openingHeight / 2) + 1
    for (let i = 0; i < 44; i++) {
      const t = (lo + hi) / 2
      if (apertureDistance(s, center.x + direction.x * t, center.y + direction.y * t) <= 0) lo = t
      else hi = t
    }
    return center.addScaledVector(direction, (lo + hi) / 2)
  }
  if (r === 0)
    return [
      new THREE.Vector2(x, bottom),
      new THREE.Vector2(x, top),
      new THREE.Vector2(-x, top),
      new THREE.Vector2(-x, bottom),
    ].map(solve)
  const corners = [
    [x - r, bottom + r, -Math.PI / 2],
    [x - r, top - r, 0],
    [-x + r, top - r, Math.PI / 2],
    [-x + r, bottom + r, Math.PI],
  ]
  const result: THREE.Vector2[] = []
  for (const [cx, cy, start] of corners) {
    for (let i = 0; i <= 12; i++) {
      const angle = start + (i * Math.PI) / 24
      const p = solve(new THREE.Vector2(cx + r * Math.cos(angle), cy + r * Math.sin(angle)))
      if (!result.length || p.distanceToSquared(result[result.length - 1]) > 1e-20) result.push(p)
    }
  }
  if (result[0].distanceToSquared(result[result.length - 1]) <= 1e-20) result.pop()
  return result
}

/** Indexed, closed wall with metre-scaled UVs. Front/back and exterior edges stay sharp.
 * Interior rounded corners interpolate normals; the opening itself remains a true through hole.
 */
export function openingGeometry(s: OpeningSpec): THREE.BufferGeometry {
  validate(s)
  const outer = [
    new THREE.Vector2(-s.width / 2, 0),
    new THREE.Vector2(s.width / 2, 0),
    new THREE.Vector2(s.width / 2, s.height),
    new THREE.Vector2(-s.width / 2, s.height),
  ]
  const hole = apertureContour(s)
  const positions: number[] = [],
    normals: number[] = [],
    uvs: number[] = [],
    indices: number[] = []
  const vertex = (
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    v: number,
  ) => {
    const id = positions.length / 3
    positions.push(x, y, z)
    normals.push(nx, ny, nz)
    uvs.push(u, v)
    return id
  }
  const contour = [...outer, ...hole]
  const front = contour.map((p) => vertex(p.x, p.y, s.depth / 2, 0, 0, 1, p.x + s.width / 2, p.y))
  const back = contour.map((p) => vertex(p.x, p.y, -s.depth / 2, 0, 0, -1, p.x + s.width / 2, p.y))
  // ShapeUtils clones neither its inputs nor its holes, so provide copies.
  for (const face of THREE.ShapeUtils.triangulateShape(
    outer.map((p) => p.clone()),
    [hole.map((p) => p.clone())],
  )) {
    const [a, b, c] = face
    const cross =
      (contour[b].x - contour[a].x) * (contour[c].y - contour[a].y) -
      (contour[b].y - contour[a].y) * (contour[c].x - contour[a].x)
    const [i, j, k] = cross > 0 ? [a, b, c] : [a, c, b]
    indices.push(front[i], front[j], front[k], back[k], back[j], back[i])
  }
  const side = (ring: THREE.Vector2[], inward: boolean) => {
    let along = 0
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i],
        b = ring[(i + 1) % ring.length]
      const dx = b.x - a.x,
        dy = b.y - a.y,
        len = Math.hypot(dx, dy)
      const flat = new THREE.Vector2(dy / len, -dx / len).multiplyScalar(inward ? -1 : 1)
      const normalAt = (p: THREE.Vector2) => {
        if (!inward || s.radius === 0) return flat
        const cx = THREE.MathUtils.clamp(
          p.x,
          -s.openingWidth / 2 + s.radius,
          s.openingWidth / 2 - s.radius,
        )
        const cy = THREE.MathUtils.clamp(p.y, s.sill + s.radius, s.sill + s.openingHeight - s.radius)
        const n = new THREE.Vector2(p.x - cx, p.y - cy)
        return n.lengthSq() > 1e-20 ? n.normalize().negate() : flat
      }
      const na = normalAt(a),
        nb = normalAt(b)
      const af = vertex(a.x, a.y, s.depth / 2, na.x, na.y, 0, along, s.depth)
      const ab = vertex(a.x, a.y, -s.depth / 2, na.x, na.y, 0, along, 0)
      const bf = vertex(b.x, b.y, s.depth / 2, nb.x, nb.y, 0, along + len, s.depth)
      const bb = vertex(b.x, b.y, -s.depth / 2, nb.x, nb.y, 0, along + len, 0)
      if (inward) indices.push(af, bf, ab, bf, bb, ab)
      else indices.push(af, ab, bf, bf, ab, bb)
      along += len
    }
  }
  side(outer, false)
  side(hole, true)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return geometry
}
