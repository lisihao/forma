import * as THREE from 'three'

type Surface = {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
  layout: 'planes' | 'quads' | 'facets'
  density: number
  /** Give the most visible horizontal surface of a desk extra texels. */
  topDensity?: number
}
type Chart = {
  w: number
  h: number
  put: (x: number, y: number) => void
}

/** Deterministic UV2 islands on the actual renderer geometry, shared by the
 * offline baker and the player. Image rows and texture v both start at the top.
 * Plane tiles on one wall share a projection. Box faces have split vertices. */
export function lightmapAtlas(surfaces: Surface[], size = 2048, margin = 6) {
  if (
    !Number.isSafeInteger(size) ||
    size < 32 ||
    size > 8192 ||
    !Number.isSafeInteger(margin) ||
    margin < 1
  )
    throw Error('Invalid atlas dimensions')
  const charts: Chart[] = []
  for (const { mesh, layout, density, topDensity } of surfaces) {
    const g = mesh.geometry,
      pos = g.getAttribute('position'),
      normal = g.getAttribute('normal')
    const uv1 = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2)
    g.setAttribute('uv1', uv1)
    function add(w: number, h: number, points: [number, number, number][], scale: number) {
      if (!(w > 0 && h > 0 && scale > 0 && Number.isFinite(w + h + scale)))
        throw Error('Invalid lightmap chart')
      const wide = w >= h,
        width = Math.max(3, Math.round(Math.max(w, h) * scale)),
        height = Math.max(3, Math.round(Math.min(w, h) * scale))
      charts.push({
        w: width + margin * 2,
        h: height + margin * 2,
        put(x, y) {
          for (const [idx, u, v] of points)
            uv1.setXY(
              idx,
              (x + margin + 0.5 + (wide ? u : v) * (width - 1)) / size,
              (y + margin + 0.5 + (wide ? v : u) * (height - 1)) / size,
            )
        },
      })
    }
    if (layout === 'facets') {
      // A batched outdoor mesh can contain many tiny casters. Only unwrap
      // receiver faces. An all-zero UV2 marks trim or foliage that casts only.
      if (g.index || pos.count % 3) throw Error('Split triangles required for facade lightmaps')
      const region = g.getAttribute('finish')
      const points = Array.from({ length: 6 }, () => new THREE.Vector3())
      const u = new THREE.Vector3(),
        v = new THREE.Vector3(),
        n = new THREE.Vector3()
      const coord = new THREE.Vector3()
      for (let i = 0; i < pos.count;) {
        const first = i
        i += 3
        if (region.getX(first) < 1 || region.getX(first) > 3) continue
        for (let j = 0; j < 3; j++) points[j].fromBufferAttribute(pos, first + j)
        n.fromBufferAttribute(normal, first)
        if (n.z < -0.9 || n.y < -0.9 || n.lengthSq() < 0.95) continue
        const centre = (points[0].x + points[1].x + points[2].x) / 3
        if (centre < -5.6 || centre > 11.5) continue
        if (
          i < pos.count &&
          region.getX(first) === region.getX(i) &&
          coord.fromBufferAttribute(normal, i).dot(n) > 0.9999
        ) {
          let common = 0
          for (let j = 3; j < 6; j++) {
            const p = points[j].fromBufferAttribute(pos, first + j)
            if (p.equals(points[0]) || p.equals(points[1]) || p.equals(points[2])) common++
          }
          if (common === 2) i += 3
        }
        // Axis-aligned charts are stable for split boxes and gently curved panels.
        const a = Math.abs(n.x),
          b = Math.abs(n.y),
          c = Math.abs(n.z)
        u.set(a > Math.max(b, c) ? 0 : 1, 0, a > Math.max(b, c) ? 1 : 0)
        v.set(0, b > Math.max(a, c) ? 0 : 1, b > Math.max(a, c) ? 1 : 0)
        const bounds = new THREE.Box2()
        const verts: [number, number, number][] = []
        for (let j = 0; j < i - first; j++) {
          const x = points[j].dot(u),
            y = points[j].dot(v)
          bounds.expandByPoint(new THREE.Vector2(x, y))
          verts.push([first + j, x, y])
        }
        const { x: w, y: h } = bounds.getSize(new THREE.Vector2())
        if (w * h < 0.001 || Math.min(w, h) < 0.006 || Math.max(w, h) > 11) continue
        add(
          w,
          h,
          verts.map(([j, x, y]) => [j, (x - bounds.min.x) / w, (y - bounds.min.y) / h]),
          density,
        )
      }
    } else if (layout === 'quads') {
      if (pos.count % 4) throw Error('Split box faces required')
      const origin = new THREE.Vector3(),
        tmp = new THREE.Vector3()
      g.computeBoundingBox()
      for (let i = 0; i < pos.count; i += 4) {
        origin.fromBufferAttribute(pos, i)
        const w = tmp.fromBufferAttribute(pos, i + 1).distanceTo(origin),
          h = tmp.fromBufferAttribute(pos, i + 2).distanceTo(origin)
        const top =
          topDensity && normal.getY(i) > 0.99 && Math.abs(origin.y - g.boundingBox!.max.y) < 1e-4
        add(
          w,
          h,
          [
            [i, 0, 0],
            [i + 1, 1, 0],
            [i + 2, 0, 1],
            [i + 3, 1, 1],
          ],
          top ? topDensity : density,
        )
      }
    } else {
      const planes = new Map<string, [number, number, number][]>()
      for (let i = 0; i < pos.count; i++) {
        const n = new THREE.Vector3().fromBufferAttribute(normal, i),
          p = new THREE.Vector3().fromBufferAttribute(pos, i)
        const axis = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)].findIndex((a) => a > 0.9999)
        if (axis < 0) throw Error('Axis-aligned plane required')
        const key = axis + ':' + Math.round(p.getComponent(axis) * 10000)
        if (!planes.has(key)) planes.set(key, [])
        planes.get(key)!.push([i, axis === 0 ? p.z : p.x, axis === 1 ? p.z : p.y])
      }
      for (const points of planes.values()) {
        const bounds = new THREE.Box2()
        for (const [, u, v] of points) bounds.expandByPoint(new THREE.Vector2(u, v))
        const { x: w, y: h } = bounds.getSize(new THREE.Vector2())
        add(
          w,
          h,
          points.map(([i, u, v]) => [i, (u - bounds.min.x) / w, (v - bounds.min.y) / h]),
          density,
        )
      }
    }
  }
  const shelves: { x: number; y: number; h: number }[] = []
  let height = 0
  const rects = [] as { x: number; y: number; w: number; h: number }[]
  for (const chart of charts.sort((a, b) => b.h - a.h || b.w - a.w)) {
    let shelf = shelves.find((s) => s.x + chart.w <= size)
    if (!shelf) {
      if (chart.w > size || height + chart.h > size)
        throw Error('UV2 atlas overflow at ' + height + ' px')
      shelf = { x: 0, y: height, h: chart.h }
      shelves.push(shelf)
      height += chart.h
    }
    chart.put(shelf.x, shelf.y)
    rects.push({ x: shelf.x, y: shelf.y, w: chart.w, h: chart.h })
    shelf.x += chart.w
  }
  return { size, margin, height, rects }
}
