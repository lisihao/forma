import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

/** Static, batched courtyard backdrop. The window wall lies at z = 0. */
export function createCourtyard(modern: boolean): {
  group: THREE.Group
  set(sun: number): void
  dispose(): void
} {
  const group = new THREE.Group()
  group.name = modern ? 'modern-courtyard' : 'jiangnan-courtyard'
  const parts: THREE.BufferGeometry[] = []
  let state = 8421
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  const paint = (geometry: THREE.BufferGeometry, color: string, variation = 0.08) => {
    geometry.deleteAttribute('uv')
    const c = new THREE.Color(color)
    const pos = geometry.getAttribute('position')
    const colors = new Float32Array(pos.count * 3)
    for (let i = 0; i < pos.count; i++) {
      const f = 1 - variation * 0.5 + random() * variation
      colors[i * 3] = c.r * f
      colors[i * 3 + 1] = c.g * f
      colors[i * 3 + 2] = c.b * f
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    parts.push(geometry)
  }
  const box = (x: number, y: number, z: number, w: number, h: number, d: number, color: string) => {
    const g = new THREE.BoxGeometry(w, h, d)
    g.translate(x, y, z)
    paint(g, color)
  }
  const trianglePrism = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: string,
  ) => {
    // A pitched roof, with the ridge running along x.
    const v = new Float32Array([
      -w / 2,
      0,
      d / 2,
      w / 2,
      0,
      d / 2,
      w / 2,
      h,
      0,
      -w / 2,
      0,
      d / 2,
      w / 2,
      h,
      0,
      -w / 2,
      h,
      0,
      w / 2,
      0,
      -d / 2,
      -w / 2,
      0,
      -d / 2,
      -w / 2,
      h,
      0,
      w / 2,
      0,
      -d / 2,
      -w / 2,
      h,
      0,
      w / 2,
      h,
      0,
      -w / 2,
      0,
      -d / 2,
      -w / 2,
      0,
      d / 2,
      -w / 2,
      h,
      0,
      w / 2,
      0,
      d / 2,
      w / 2,
      0,
      -d / 2,
      w / 2,
      h,
      0,
    ])
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(v, 3))
    g.computeVertexNormals()
    g.translate(x, y, z)
    paint(g, color)
  }
  const hill = (z: number, base: number, height: number, color: string, phase: number) => {
    const points: number[] = []
    const top = (x: number) =>
      base +
      height * (0.52 + 0.24 * Math.sin(x * 0.42 + phase) + 0.14 * Math.sin(x * 0.93 + phase * 1.8))
    for (let i = 0; i < 32; i++) {
      const x = -14 + i * 1.15,
        nx = x + 1.15
      const a = top(x),
        b = top(nx),
        back = z - 1.4
      points.push(
        x,
        -0.35,
        z,
        nx,
        -0.35,
        z,
        nx,
        b,
        z,
        x,
        -0.35,
        z,
        nx,
        b,
        z,
        x,
        a,
        z,
        nx,
        -0.35,
        back,
        x,
        -0.35,
        back,
        x,
        a,
        back,
        nx,
        -0.35,
        back,
        x,
        a,
        back,
        nx,
        b,
        back,
        x,
        a,
        z,
        nx,
        b,
        z,
        nx,
        b,
        back,
        x,
        a,
        z,
        nx,
        b,
        back,
        x,
        a,
        back,
      )
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
    g.computeVertexNormals()
    paint(g, color, 0.16)
  }
  // Indexed and non-indexed shapes must share the same format before merging.
  const floor = new THREE.BoxGeometry(28, 0.12, 18)
  floor.translate(3.2, -0.34, -9.3)
  paint(floor, modern ? '#9a9c84' : '#878772', 0.13)
  hill(-16, 2.0, 2.2, modern ? '#a3b2a7' : '#839b8f', 0.3)
  hill(-14, 1.6, 1.7, modern ? '#899e94' : '#6f897a', 2.3)
  if (!modern) {
    const houses = [
      { x: -1.3, z: -8.8, w: 5.2, h: 2.25, d: 2.6 },
      { x: 3.4, z: -10.2, w: 5.0, h: 2.55, d: 2.9 },
      { x: 8.2, z: -8.9, w: 4.1, h: 2.05, d: 2.5 },
    ]
    for (const house of houses) {
      const { x, z, w, h, d } = house
      box(x, h / 2 - 0.26, z, w, h, d, '#c7c5b6')
      box(x, -0.12, z + d / 2 + 0.012, w, 0.28, 0.06, '#77786c')
      trianglePrism(x, h - 0.26, z, w + 0.55, 0.9, d + 0.8, '#424e48')
      // Dark overlapping tile courses and delicate lifted eave tips.
      for (let row = 0; row < 6; row++) {
        const t = row / 6
        box(
          x,
          h - 0.26 + 0.9 * t,
          z + ((d + 0.8) / 2) * (1 - t),
          w + 0.57,
          0.035,
          0.065,
          row % 2 ? '#303f3c' : '#56615a',
        )
      }
      for (let r = 0; r < 14; r++) {
        const rw = (w + 0.68) / 14
        box(
          x - (w + 0.68) / 2 + (r + 0.5) * rw,
          h - 0.26 + 0.91 + Math.sin(r * 0.67) * 0.018,
          z,
          rw + 0.012,
          0.085,
          0.12,
          '#36433e',
        )
      }
      box(x - w / 2 - 0.27, h - 0.19, z + (d + 0.8) / 2, 0.18, 0.12, 0.13, '#4d5950')
      box(x + w / 2 + 0.27, h - 0.19, z + (d + 0.8) / 2, 0.18, 0.12, 0.13, '#4d5950')
      // Sparse weathered plaster streaks, kept thin and in the wall plane.
      for (let k = 0; k < 8; k++) {
        const sx = x - w * 0.45 + random() * w * 0.9
        box(
          sx,
          0.15 + random() * 0.45,
          z + d / 2 + 0.02,
          0.035 + random() * 0.06,
          0.22 + random() * 0.48,
          0.012,
          '#a9aa9d',
        )
      }
      const front = z + d / 2 + 0.035
      box(x + w * 0.18, 0.68, front, 0.76, 1.45, 0.08, '#615f50')
      box(x - w * 0.2, 1.2, front, 0.9, 0.76, 0.08, '#68736a')
      box(x - w * 0.2, 1.2, front + 0.05, 0.045, 0.77, 0.035, '#aaa99b')
      box(x - w * 0.2, 1.2, front + 0.05, 0.9, 0.045, 0.035, '#aaa99b')
    }
    // Low garden walls provide depth without covering the tree.
    box(-0.65, 0.2, -5.0, 3.2, 0.92, 0.25, '#b9b8aa')
    box(7.25, 0.2, -5.5, 2.3, 0.92, 0.25, '#b9b8aa')
    box(-0.65, 0.68, -5.0, 3.3, 0.1, 0.34, '#505b52')
    box(7.25, 0.68, -5.5, 2.4, 0.1, 0.34, '#505b52')
    // Irregular paving strokes under the tree, not a continuous foreground wall.
    for (let i = 0; i < 12; i++)
      box(
        -3 + i * 1.1,
        -0.265,
        -3.25 - (i % 3) * 0.75,
        0.84,
        0.018,
        0.43,
        i % 2 ? '#999987' : '#a6a496',
      )
  } else {
    const buildings = [
      { x: -0.8, z: -9.0, w: 5.3, h: 2.6, d: 2.4 },
      { x: 4.0, z: -10.5, w: 5.0, h: 3.0, d: 2.5 },
      { x: 8.3, z: -9.0, w: 3.5, h: 2.3, d: 2.4 },
    ]
    for (const { x, z, w, h, d } of buildings) {
      box(x, h / 2 - 0.26, z, w, h, d, '#d9d1bc')
      box(x, h - 0.2, z, w + 0.3, 0.15, d + 0.3, '#e9ddc8')
      const front = z + d / 2 + 0.045
      box(x, h * 0.47, front, w * 0.65, h * 0.55, 0.08, '#899e99')
      for (let j = -1; j <= 1; j++)
        box(x + j * w * 0.19, h * 0.47, front + 0.055, 0.055, h * 0.55, 0.03, '#e5dcc7')
      box(x, h * 0.47, front + 0.055, w * 0.66, 0.05, 0.03, '#e5dcc7')
    }
    for (let i = 0; i < 9; i++)
      box(-2 + i * 1.35, -0.265, -3.9 - (i % 2) * 0.5, 1, 0.018, 0.55, '#b5b29e')
  }
  const mergeParts = parts.map((part) => (part.index ? part.toNonIndexed() : part))
  const merged = mergeGeometries(mergeParts)!
  mergeParts.forEach((part) => {
    if (!parts.includes(part)) part.dispose()
  })
  parts.forEach((part) => part.dispose())
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 1,
    side: THREE.DoubleSide,
  })
  const mesh = new THREE.Mesh(merged, material)
  mesh.name = 'courtyard-architecture'
  mesh.receiveShadow = true
  group.add(mesh)
  const set = (sun: number) => {
    const s = THREE.MathUtils.clamp(Number.isFinite(sun) ? sun : 0, 0, 1)
    material.color.setRGB(0.84 + 0.16 * s, 0.88 + 0.12 * s, 0.91 + 0.09 * s)
  }
  set(0)
  let disposed = false
  return {
    group,
    set,
    dispose() {
      if (disposed) return
      disposed = true
      merged.dispose()
      material.dispose()
    },
  }
}
