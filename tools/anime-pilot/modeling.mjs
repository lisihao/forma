// Compatibility subset for anime-pilot's clay/modeling calls. Clay designs in Z-up;
// stamps consume Three's Y-up coordinates. Geometry operations here stay Z-up.
import {
  BoxGeometry,
  BufferGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Shape,
  ShapeUtils,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three'
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js'

const up = new Matrix4().makeRotationX(-Math.PI / 2)
let resolution = 8
const segments = () => Math.max(12, resolution * 2)
const material = new MeshBasicMaterial()
function part(name, geometry, rebuild) {
  geometry.computeVertexNormals()
  return { name, mesh: new Mesh(geometry, material), rebuild }
}
function modelGeometry(p) {
  if (p.mesh.matrixAutoUpdate) p.mesh.updateMatrix()
  return p.mesh.geometry
    .clone()
    .applyMatrix4(p.mesh.matrix)
    .applyMatrix4(new Matrix4().copy(up).invert())
}
function setGeometry(p, g) {
  g.computeVertexNormals()
  p.mesh.geometry = g
  p.mesh.matrixAutoUpdate = false
  p.mesh.matrix.copy(up)
  return p
}
function create(name, g, rebuild) {
  const p = part(name, g, rebuild)
  p.mesh.matrixAutoUpdate = false
  p.mesh.matrix.copy(up)
  return p
}
export function units(u) {
  if (u !== 'm') throw Error(`Unsupported modeling unit ${u}`)
}
export function detail(n, fn) {
  const old = resolution
  resolution = n || 8
  if (fn) {
    try {
      return fn()
    } finally {
      resolution = old
    }
  }
}
export function remove(p) {
  p.mesh.removeFromParent()
}
export function at(p, a) {
  const r = new Matrix4().makeRotationFromEuler({
    isEuler: true,
    x: ((a.rx || 0) * Math.PI) / 180,
    y: ((a.ry || 0) * Math.PI) / 180,
    z: ((a.rz || 0) * Math.PI) / 180,
    order: 'ZYX',
  })
  const m = new Matrix4().makeTranslation(a.x || 0, a.y || 0, a.z || 0).multiply(r)
  const g = modelGeometry(p).applyMatrix4(m)
  if (p.rebuild) {
    const rebuild = p.rebuild
    p.rebuild = (...args) => rebuild(...args).applyMatrix4(m)
  }
  return setGeometry(p, g)
}
export class Profile {
  constructor(contours) {
    this.contours = contours
  }
}
export class Path {
  constructor(points, closed = false) {
    this.points = points.map((p) => p.clone())
    this.closed = closed
  }
}
function rounded(points, r = 0) {
  if (!r) return points.map((p) => p.clone())
  const result = []
  for (let i = 0; i < points.length; i++) {
    const a = points[(i + points.length - 1) % points.length],
      b = points[i],
      c = points[(i + 1) % points.length],
      u = a.clone().sub(b),
      v = c.clone().sub(b)
    const d = Math.min(r, u.length() / 3, v.length() / 3)
    u.normalize()
    v.normalize()
    const start = b.clone().addScaledVector(u, d),
      end = b.clone().addScaledVector(v, d)
    for (let j = 0; j <= 4; j++) {
      const t = j / 4
      result.push(
        start
          .clone()
          .multiplyScalar((1 - t) ** 2)
          .addScaledVector(b, 2 * t * (1 - t))
          .addScaledVector(end, t * t),
      )
    }
  }
  return result
}
export function poly(points, round = 0) {
  if (points.length < 3) throw Error('profile needs three points')
  return new Profile([{ points: rounded(points, round), holes: [] }])
}
export function rect(w, h, r = 0) {
  return poly(
    [
      new Vector2(-w / 2, -h / 2),
      new Vector2(w / 2, -h / 2),
      new Vector2(w / 2, h / 2),
      new Vector2(-w / 2, h / 2),
    ],
    r,
  )
}
export function ellipse(w, h) {
  return poly(
    Array.from(
      { length: segments() },
      (_, i) =>
        new Vector2(
          (Math.cos((i * 2 * Math.PI) / segments()) * w) / 2,
          (Math.sin((i * 2 * Math.PI) / segments()) * h) / 2,
        ),
    ),
  )
}
export function circle(d) {
  return ellipse(d, d)
}
export function atProfile(p, a) {
  const angle = ((a.r || 0) * Math.PI) / 180,
    c = Math.cos(angle),
    s = Math.sin(angle),
    map = (q) => new Vector2(q.x * c - q.y * s + (a.x || 0), q.x * s + q.y * c + (a.y || 0))
  return new Profile(
    p.contours.map((x) => ({ points: x.points.map(map), holes: x.holes.map((h) => h.map(map)) })),
  )
}
export function addProfiles(...p) {
  return new Profile(p.flatMap((x) => x.contours))
}
export function subtractProfiles(a, b) {
  if (a.contours.length !== 1) throw Error('subtractProfiles expects one outer contour')
  return new Profile([
    {
      points: a.contours[0].points,
      holes: [...a.contours[0].holes, ...b.contours.map((x) => x.points)],
    },
  ])
}
export function offset(p, d) {
  return new Profile(
    p.contours.map((c) => ({
      points: offsetRing(c.points, d),
      holes: c.holes.map((h) => offsetRing(h, -d)),
    })),
  )
}
function offsetRing(points, d) {
  if (!d) return points.map((p) => p.clone())
  const sign = ShapeUtils.isClockWise(points) ? -1 : 1
  return points.map((p, i) => {
    const a = p
        .clone()
        .sub(points[(i + points.length - 1) % points.length])
        .normalize(),
      b = points[(i + 1) % points.length].clone().sub(p).normalize()
    const n1 = new Vector2(a.y, -a.x).multiplyScalar(sign),
      n2 = new Vector2(b.y, -b.x).multiplyScalar(sign)
    const n = n1.clone().add(n2)
    const denom = n.dot(n1)
    if (Math.abs(denom) < 1e-8) return p.clone().addScaledVector(n1, d)
    return p.clone().addScaledVector(n, d / denom)
  })
}
function shapes(profile) {
  return profile.contours.map((c) => {
    const sh = new Shape(c.points)
    for (const h of c.holes) {
      const hole = new Shape(h)
      sh.holes.push(hole)
    }
    return sh
  })
}
export function spline(points, closed = false) {
  const curve = new CatmullRomCurve3(points, closed, 'centripetal')
  const samples = curve.getPoints(Math.max(points.length * 4, segments()))
  if (closed) {
    samples.pop()
    return poly(samples.map((p) => new Vector2(p.x, p.y)))
  }
  const p = new Path(samples)
  p.curve = curve
  return p
}
export function extrude(name, profile, depth, opts = {}) {
  const build = (bevel = 0, edge = 'all') => {
    const b = Math.min(bevel, depth / 3)
    const topOnly = edge === 'top',
      bottomOnly = edge === 'bottom'
    const g = new ExtrudeGeometry(shapes(profile), {
      depth: depth - (topOnly || bottomOnly ? b : 2 * b),
      bevelEnabled: b > 0,
      bevelSize: b,
      bevelThickness: b,
      bevelSegments: 1,
      curveSegments: segments(),
    })
    if (b && !topOnly) g.translate(0, 0, b)
    if (b && (topOnly || bottomOnly)) {
      // Collapse the unwanted bevel into the end plane; its triangles still
      // fill the annulus around the cap, retaining the original side outline.
      const position = g.getAttribute('position')
      for (let i = 0; i < position.count; i++) {
        position.setZ(i, Math.max(0, Math.min(depth, position.getZ(i))))
      }
      position.needsUpdate = true
      g.computeVertexNormals()
    }
    if (opts.both) g.translate(0, 0, -depth / 2)
    return g
  }
  return create(name, build(), build)
}
export function box(name, w, d, h) {
  const build = (r = 0) => {
    let g = r
      ? new RoundedBoxGeometry(w, d, h, 2, Math.min(r, w / 2, d / 2, h / 2))
      : new BoxGeometry(w, d, h)
    g.translate(0, 0, h / 2)
    return g
  }
  return create(name, build(), build)
}
export function fillet(p, r) {
  if (!p.rebuild) throw Error('fillet unsupported for ' + p.name)
  return setGeometry(p, p.rebuild(r))
}
export function chamfer(p, r, edge = 'all') {
  if (!p.rebuild) throw Error('chamfer unsupported for ' + p.name)
  return setGeometry(p, p.rebuild(r, edge))
}
export function chamferEdges(p, r, edges) {
  return chamfer(p, r, edges.join(','))
}
export function soften(p, r, angle) {
  if (!(r > 0 && angle >= 0)) throw Error('invalid soften')
  // Clay rounds geometry; this subset approximates it with crease-aware shading.
  p.mesh.geometry = toCreasedNormals(p.mesh.geometry, (angle * Math.PI) / 180)
  return p
}
export function shade(p, angle) {
  if (!Number.isFinite(angle)) throw Error('invalid shade')
  p.mesh.geometry = toCreasedNormals(p.mesh.geometry, (angle * Math.PI) / 180)
  return p
}
export function cylinder(name, d, h) {
  const build = (r = 0) => {
    const b = Math.min(r, d / 2, h / 2)
    if (!b) {
      const g = new CylinderGeometry(d / 2, d / 2, h, segments(), 1)
      g.rotateX(Math.PI / 2)
      g.translate(0, 0, h / 2)
      return g
    }
    const g = new LatheGeometry(
      [
        new Vector2(0, 0),
        new Vector2(d / 2 - b, 0),
        new Vector2(d / 2, b),
        new Vector2(d / 2, h - b),
        new Vector2(d / 2 - b, h),
        new Vector2(0, h),
      ],
      segments(),
    )
    g.rotateX(Math.PI / 2)
    return g
  }
  return create(name, build(), build)
}
export function tube(name, outer, inner, h) {
  return extrude(name, subtractProfiles(circle(outer), circle(inner)), h)
}
export function torus(name, diameter, thickness) {
  const g = new TorusGeometry(diameter / 2, thickness / 2, 8, segments())
  return create(name, g)
}
export function revolve(name, points) {
  const g = new LatheGeometry(points, segments())
  g.rotateX(Math.PI / 2)
  return create(name, g)
}
export function hull(name, points) {
  return create(name, new ConvexGeometry(points))
}
// BSP polygon clipping for the small hardware and intersected shoe soles.
const EPS = 1e-7
class Plane {
  constructor(n, w) {
    this.n = n
    this.w = w
  }
  clone() {
    return new Plane(this.n.clone(), this.w)
  }
  flip() {
    this.n.negate()
    this.w = -this.w
  }
  split(poly, coplanarFront, coplanarBack, front, back) {
    let type = 0
    const types = poly.vertices.map((v) => {
      const t = this.n.dot(v) - this.w,
        k = t < -EPS ? 2 : t > EPS ? 1 : 0
      type |= k
      return k
    })
    if (type === 0) {
      ;(this.n.dot(poly.plane.n) > 0 ? coplanarFront : coplanarBack).push(poly)
    } else if (type === 1) front.push(poly)
    else if (type === 2) back.push(poly)
    else {
      const f = [],
        b = []
      for (let i = 0; i < poly.vertices.length; i++) {
        const j = (i + 1) % poly.vertices.length,
          vi = poly.vertices[i],
          vj = poly.vertices[j],
          ti = types[i],
          tj = types[j]
        if (ti !== 2) f.push(vi)
        if (ti !== 1) b.push(vi)
        if ((ti | tj) === 3) {
          const t = (this.w - this.n.dot(vi)) / this.n.dot(vj.clone().sub(vi))
          const v = vi.clone().lerp(vj, t)
          f.push(v)
          b.push(v.clone())
        }
      }
      if (f.length >= 3) front.push(new Polygon(f))
      if (b.length >= 3) back.push(new Polygon(b))
    }
  }
}
class Polygon {
  constructor(v) {
    this.vertices = v
    const n = v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0])).normalize()
    this.plane = new Plane(n, n.dot(v[0]))
  }
  clone() {
    return new Polygon(this.vertices.map((v) => v.clone()))
  }
  flip() {
    this.vertices.reverse()
    this.plane.flip()
  }
}
class Node {
  constructor(polys = []) {
    this.polygons = []
    this.front = null
    this.back = null
    this.plane = null
    if (polys.length) this.build(polys)
  }
  invert() {
    this.polygons.forEach((p) => p.flip())
    this.plane?.flip()
    this.front?.invert()
    this.back?.invert()
    ;[this.front, this.back] = [this.back, this.front]
  }
  clipPolygons(polys) {
    if (!this.plane) return polys.slice()
    let f = [],
      b = []
    for (const p of polys) this.plane.split(p, f, b, f, b)
    if (this.front) f = this.front.clipPolygons(f)
    if (this.back) b = this.back.clipPolygons(b)
    else b = []
    return f.concat(b)
  }
  clipTo(other) {
    this.polygons = other.clipPolygons(this.polygons)
    this.front?.clipTo(other)
    this.back?.clipTo(other)
  }
  allPolygons() {
    return this.polygons.concat(this.front?.allPolygons() || [], this.back?.allPolygons() || [])
  }
  build(polys) {
    if (!polys.length) return
    if (!this.plane) this.plane = polys[0].plane.clone()
    const f = [],
      b = []
    for (const p of polys) this.plane.split(p, this.polygons, this.polygons, f, b)
    if (f.length) {
      this.front ||= new Node()
      this.front.build(f)
    }
    if (b.length) {
      this.back ||= new Node()
      this.back.build(b)
    }
  }
}
function polygons(p) {
  const g = modelGeometry(p),
    pos = g.getAttribute('position'),
    idx = g.index,
    count = idx ? idx.count : pos.count,
    out = []
  for (let i = 0; i < count; i += 3) {
    const v = [0, 1, 2].map((j) => {
      const k = idx ? idx.getX(i + j) : i + j
      return new Vector3().fromBufferAttribute(pos, k)
    })
    if (v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0])).lengthSq() > 1e-20)
      out.push(new Polygon(v))
  }
  return out
}
function boolean(a, b, operation) {
  const x = new Node(polygons(a)),
    y = new Node(polygons(b))
  if (operation === 'subtract') {
    x.invert()
    x.clipTo(y)
    y.clipTo(x)
    y.invert()
    y.clipTo(x)
    y.invert()
    x.build(y.allPolygons())
    x.invert()
  } else {
    x.invert()
    y.clipTo(x)
    y.invert()
    x.clipTo(y)
    y.clipTo(x)
    x.build(y.allPolygons())
    x.invert()
  }
  const positions = []
  for (const p of x.allPolygons())
    for (let i = 2; i < p.vertices.length; i++)
      for (const v of [p.vertices[0], p.vertices[i - 1], p.vertices[i]]) positions.push(v.x, v.y, v.z)
  if (!positions.length) throw Error(`${operation} produced empty geometry: ${a.name}, ${b.name}`)
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(positions, 3))
  return setGeometry(a, g)
}
export function cut(p, ...tools) {
  for (const tool of tools) boolean(p, tool, 'subtract')
  return p
}
export function intersect(a, b) {
  return boolean(a, b, 'intersect')
}
export function station(z, w, d, x = 0, y = 0, power = 2) {
  return { z, w, d, x, y, power }
}
function surface(name, rows, closed = true) {
  const pos = [],
    indices = []
  const n = rows[0].length
  for (const row of rows) for (const p of row) pos.push(p.x, p.y, p.z)
  for (let j = 0; j < rows.length - 1; j++)
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = j * n + i,
        b = j * n + ((i + 1) % n),
        c = (j + 1) * n + i,
        d = (j + 1) * n + ((i + 1) % n)
      indices.push(a, b, d, a, d, c)
    }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3))
  g.setIndex(indices)
  return create(name, g)
}
export function loft(name, stations) {
  const n = segments(),
    rows = stations.map((s) =>
      Array.from({ length: n }, (_, i) => {
        const t = (2 * Math.PI * i) / n,
          c = Math.cos(t),
          q = Math.sin(t),
          e = 2 / s.power
        return new Vector3(
          s.x + (s.w / 2) * Math.sign(c) * Math.abs(c) ** e,
          s.y + (s.d / 2) * Math.sign(q) * Math.abs(q) ** e,
          s.z,
        )
      }),
    )
  return surface(name, rows)
}
export function sweep(name, profile, path, options = {}) {
  if (profile.contours.length !== 1 || profile.contours[0].holes.length)
    throw Error('sweep needs one solid profile')
  const curve = path.curve || new CatmullRomCurve3(path.points, path.closed, 'centripetal')
  const n = Math.max(12, path.curve ? path.curve.points.length * 3 : path.points.length),
    frames = curve.computeFrenetFrames(n, path.closed),
    ring = profile.contours[0].points
  const rows = Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n,
      center = curve.getPointAt(t),
      scale = 1 + (Number(options.scale ?? 1) - 1) * t
    return ring.map((p) =>
      center
        .clone()
        .addScaledVector(frames.normals[i], p.x * scale)
        .addScaledVector(frames.binormals[i], p.y * scale),
    )
  })
  const result = surface(name, rows)
  if (!path.closed) {
    // Duplicate the end vertices so the flat caps keep sharp, axial normals.
    const geometry = result.mesh.geometry
    const positions = Array.from(geometry.getAttribute('position').array)
    const indices = Array.from(geometry.index.array)
    const faces = ShapeUtils.triangulateShape(
      ring.map((p) => p.clone()),
      [],
    )
    for (const [row, direction] of [
      [rows[0], -1],
      [rows[rows.length - 1], 1],
    ]) {
      const base = positions.length / 3
      for (const p of row) positions.push(p.x, p.y, p.z)
      for (const [a, b, c] of faces) {
        const pa = ring[a],
          pb = ring[b],
          pc = ring[c]
        const cross = (pb.x - pa.x) * (pc.y - pa.y) - (pb.y - pa.y) * (pc.x - pa.x)
        if (cross * direction > 0) indices.push(base + a, base + b, base + c)
        else indices.push(base + a, base + c, base + b)
      }
    }
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
  }
  return result
}
export function wire(name, path, opts) {
  if (opts.closed !== undefined && opts.closed !== path.closed)
    throw Error('wire closure disagrees with path')
  if (opts.fillet) {
    const points = path.points,
      rounded = []
    for (let i = 0; i < points.length; i++) {
      const p = points[i]
      if (!path.closed && (i === 0 || i === points.length - 1)) {
        rounded.push(p.clone())
        continue
      }
      const before = points[(i + points.length - 1) % points.length].clone().sub(p)
      const after = points[(i + 1) % points.length].clone().sub(p)
      const radius = Math.min(opts.fillet, before.length() / 3, after.length() / 3)
      const a = p.clone().addScaledVector(before.normalize(), radius)
      const b = p.clone().addScaledVector(after.normalize(), radius)
      for (let j = 0; j <= 3; j++) {
        const t = j / 3
        rounded.push(
          a
            .clone()
            .multiplyScalar((1 - t) ** 2)
            .addScaledVector(p, 2 * t * (1 - t))
            .addScaledVector(b, t * t),
        )
      }
    }
    path = new Path(rounded, path.closed)
  }
  return sweep(name, circle(opts.diameter), path)
}
export function body(name, plan, top, low, power = 2) {
  const interp = (pts, t) => {
    let i = 0
    while (i < pts.length - 2 && pts[i + 1].x < t) i++
    const a = pts[i],
      b = pts[i + 1],
      u = (t - a.x) / (b.x - a.x)
    return a.y + (b.y - a.y) * u
  }
  const n = segments(),
    rows = Array.from({ length: 33 }, (_, j) => {
      const t = j / 32,
        w = interp(plan, t),
        hi = interp(top, t),
        lo = interp(low, t)
      return Array.from({ length: n }, (_, i) => {
        const a = (-2 * Math.PI * i) / n,
          c = Math.cos(a),
          s = Math.sin(a)
        return new Vector3(
          w * c,
          t,
          (hi + lo) / 2 + ((hi - lo) / 2) * Math.sign(s) * Math.abs(s) ** (2 / power),
        )
      })
    })
  return surface(name, rows)
}
