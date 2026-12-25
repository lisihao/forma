import { finishCourt, type CourtFinish } from './courtyard-material'
import * as THREE from 'three'
import { lightmapAtlas } from './lightmap-atlas'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

/** Static, batched courtyard backdrop. The window wall lies at z = 0. */
export function createCourtyard(
  modern: boolean,
  finish?: CourtFinish,
): {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
  atlas: ReturnType<typeof lightmapAtlas>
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
  // finish 0 is untextured trim, 1 plaster, 2 slate, 3 paving,
  // 4 the distant panorama and 5 glazing.
  const paint = (geometry: THREE.BufferGeometry, color: string, variation = 0.08, coat = 0) => {
    geometry.deleteAttribute('uv')
    geometry.setAttribute(
      'finish',
      new THREE.BufferAttribute(new Uint8Array(geometry.getAttribute('position').count).fill(coat), 1),
    )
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
  const box = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: string,
    coat = 0,
  ) => {
    const g = new THREE.BoxGeometry(w, h, d)
    g.translate(x, y, z)
    paint(g, color, 0.08, coat)
  }
  // Small silhouettes, slates, leaves and paving share a single triangle
  // stream. There is no scene node, draw call or texture lookup per tile.
  type Point = [number, number, number]
  const points: number[] = [],
    tints: number[] = [],
    indices: number[] = []
  const color = new THREE.Color()
  function face(
    a: Point,
    b: Point,
    c: Point,
    d: Point | null,
    shade: string,
    value = 1,
    fade = 1,
    coat = 0,
  ) {
    color.set(shade).multiplyScalar(value)
    function put(p: Point, k: number) {
      points.push(...p)
      indices.push(coat)
      tints.push(color.r * k, color.g * k, color.b * k)
    }
    put(a, 1)
    put(b, 1)
    put(c, fade)
    if (d) {
      put(a, 1)
      put(c, fade)
      put(d, fade)
    }
  }
  const ground = -0.28
  box(3.2, ground - 0.06, -9.3, 28, 0.12, 18, modern ? '#9a9c84' : '#475655')
  // Distant treeline wraps around the real pitched roofs. Keep it out of
  // the shadow bake: it represents the sky beyond this courtyard.
  for (let j = 0; j < 32; j++) {
    const at = (k: number, y: number): Point => {
      const a = (k / 32 - 0.5) * 2.72
      return [3.2 + Math.sin(a) * 17, y, -0.2 - Math.cos(a) * 17]
    }
    face(at(j, -0.29), at(j + 1, -0.29), at(j + 1, 9.1), at(j, 9.1), '#ffffff', 1, 1, 4)
  }
  // Fine sprays of bamboo give scale to the plaster and break the roof line.
  function bamboo(x: number, z: number, height: number, amount: number) {
    const radius = height * 0.257 + 0.051
    const bed = new THREE.CylinderGeometry(radius, radius * 0.89, 0.108, 9)
    bed.scale(1, 0.99, 0.63).translate(x, ground + 0.04, z)
    paint(bed, '#474d35', 0.34)
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6
      const boulder = new THREE.IcosahedronGeometry(0.074 + random() * 0.094, 0)
      boulder.scale(1.12, i % 4 ? 0.62 : 1.45, 0.87)
      boulder.rotateY(a * 0.621)
      boulder.translate(x + Math.cos(a) * radius, ground + 0.077, z + Math.sin(a) * radius * 0.63)
      paint(boulder, i % 3 ? '#536360' : '#616a49', 0.57)
    }
    const leaves = ['#365444', '#475c3a', '#69814d', '#738452', '#456449']
    for (let i = 0; i < amount; i++) {
      const px = x + (random() - 0.5) * 0.53,
        pz = z + (random() - 0.5) * 0.26
      const h = height * (0.69 + 0.36 * random()),
        lean = (random() - 0.5) * 0.73
      const stem = (t: number, off: number): Point => [px + lean * t + off, ground + h * t, pz]
      face(stem(0, -0.015), stem(0, 0.015), stem(1, 0.006), stem(1, -0.006), '#465733', 0.56, 1.7)
      for (let j = 0; j < 4; j++) {
        const t = 0.32 + j * 0.19 + random() * 0.087,
          dir = (i + j) % 2 ? 1 : -1,
          spread = (0.117 + random() * 0.21) * dir
        const [ax, ay] = stem(t, 0)
        face(stem(t, -0.008), stem(t, 0.008), [ax + spread, ay + 0.165, pz], null, '#445239')
        for (let k = 0; k < 7; k++) {
          const f = 0.34 + random() * 0.66,
            sx = ax + spread * f,
            sy = ay + f * 0.157,
            sz = pz + (random() - 0.5) * 0.116
          const width = 0.018 + random() * 0.013
          const dx = (0.075 + random() * 0.155) * dir,
            dy = -0.182 + random() * 0.287
          face(
            [sx, sy, sz],
            [sx + dx * 0.49, sy + dy * 0.32 + width, sz + 0.018],
            [sx + dx, sy + dy, sz + 0.021],
            [sx + dx * 0.45, sy + dy * 0.32 - width, sz + 0.031],
            leaves[Math.floor(random() * 5)],
            0.64 + random() * 0.55,
            1.23,
          )
        }
      }
    }
  }
  if (!modern) {
    const slate = '#203034',
      chalk = '#fffef2',
      pine = '#42332c',
      stone = '#596e70'
    // Glazed tile caps lift at the ends. Each pan follows a shallow curved
    // slope, with a dark channel, a rounded cover and a projecting drip.
    function tiledWing(x: number, z: number, w: number, eave: number, rise: number) {
      const front = z - 0.35
      box(x, (eave + ground) / 2 - 0.01, front - 1.18, w - 0.26, eave - ground, 2.36, chalk, 1)
      box(x, ground + 0.106, front, w - 0.24, 0.22, 0.08, stone)
      box(x, eave - 0.089, front + 0.02, w - 0.18, 0.139, 0.095, pine)
      const n = Math.round(w / 0.115),
        step = w / n
      function roof(px: number, t: number, h = 0): Point {
        const lift = 0.102 * Math.pow(Math.abs((2 * (px - x)) / w), 8)
        return [px, eave + rise * (0.57 * t + 0.43 * t * t) + lift * (1 - 0.62 * t) + h, z - 1.48 * t]
      }
      // A narrow shadow underneath the overhang, attenuated towards the plaster.
      face(
        [x - w / 2 + 0.13, eave - 0.37, front + 0.006],
        [x + w / 2 - 0.13, eave - 0.37, front + 0.006],
        [x + w / 2 - 0.13, eave, front + 0.006],
        [x - w / 2 + 0.13, eave, front + 0.006],
        chalk,
        0.95,
        0.27,
        1,
      )
      for (let i = 0; i < n; i++) {
        const l = x - w / 2 + i * step,
          r = l + step,
          tone = 0.76 + 0.41 * random()
        for (let j = 0; j < 5; j++) {
          const a = j / 5,
            b = a + 0.2
          face(
            roof(l, a),
            roof(r, a),
            roof(r, b),
            roof(l, b),
            '#30434a',
            tone * (j % 2 ? 0.95 : 1),
            0.65,
            2,
          )
          face(
            roof(l, a, 0.005),
            roof(l + 0.026, a, 0.033),
            roof(l + 0.026, b, 0.033),
            roof(l, b, 0.005),
            '#223138',
            tone,
            1,
            2,
          )
          face(
            roof(l + 0.026, a, 0.033),
            roof(l + 0.054, a, 0.005),
            roof(l + 0.054, b, 0.005),
            roof(l + 0.026, b, 0.033),
            '#39494e',
            tone * (1 + 0.12 * random()),
            1,
            2,
          )
        }
        const y = roof(l, 0)[1],
          ny = roof(r, 0)[1]
        face(
          [l, y - 0.055, z],
          [r, ny - 0.055, z],
          [r, ny + 0.002, z],
          [l, y + 0.002, z],
          slate,
          tone,
          0.74,
        )
        face(
          [l, y - 0.047, z + 0.01],
          [l + 0.06, y - 0.047, z + 0.01],
          [l + 0.03, y - 0.087, z + 0.018],
          null,
          '#364549',
        )
      }
      box(x, eave + rise + 0.04, z - 1.48, w + 0.1, 0.095, 0.12, slate)
      // Recessed bays and short, exposed rafter tails.
      const bays = Math.max(2, Math.round(w / 1.8))
      for (let i = 0; i <= bays; i++) {
        const px = x - w / 2 + 0.18 + ((w - 0.36) * i) / bays
        box(px, (eave + ground) / 2, front + 0.08, 0.069, eave - ground, 0.105, pine)
        box(px, ground + 0.12, front + 0.08, 0.109, 0.24, 0.141, stone)
      }
      for (let i = 0; i < n; i += 3) {
        const px = x - w / 2 + (i + 0.5) * step
        box(px, roof(px, 0)[1] - 0.087, z - 0.128, 0.061, 0.079, 0.279, '#3c362f')
      }
    }
    function lattice(x: number, y: number, z: number, w: number, h: number, rows: number) {
      box(x, y, z, w, h, 0.06, pine)
      box(x, y, z + 0.035, w - 0.08, h - 0.08, 0.022, '#75857e')
      const bars = Math.floor(w / 0.12)
      for (let i = 1; i < bars; i++)
        box(x + w * (i / bars - 0.5), y, z + 0.056, i % 3 ? 0.02 : 0.035, h - 0.01, 0.028, pine)
      for (let i = 1; i < rows; i++) box(x, y + h * (i / rows - 0.5), z + 0.056, w, 0.024, 0.028, pine)
      box(x, y - h / 2 - 0.013, z + 0.03, w + 0.11, 0.055, 0.165, '#65675b')
    }
    // The receding hall leaves a quiet patch of whitewash behind the fruit.
    tiledWing(3.42, -8.95, 7.75, 0.885, 0.43)
    tiledWing(-1.79, -6.58, 4.65, 0.767, 0.42)
    tiledWing(8.72, -7.02, 4.63, 0.824, 0.38)
    lattice(-1.35, 0.235, -6.878, 1.35, 0.66, 4)
    lattice(0.02, 0.237, -6.878, 0.72, 0.65, 4)
    lattice(6.42, 0.34, -9.25, 1.04, 0.694, 4)
    lattice(3.15, 0.34, -9.25, 0.78, 0.694, 4)
    lattice(7.16, 0.22, -7.315, 0.82, 0.646, 5)
    const entrance = 5.29
    box(entrance, 0.24, -9.22, 0.78, 1.04, 0.114, '#312925')
    for (let i = -1; i <= 1; i += 2) {
      const x = entrance + i * 0.178
      box(x, 0.227, -9.15, 0.339, 0.95, 0.065, '#614332')
      for (const y of [0.052, 0.519]) box(x, y, -9.115, 0.267, 0.34, 0.016, '#473128')
      box(entrance + i * 0.065, 0.27, -9.089, 0.032, 0.068, 0.035, '#bb9766')
    }
    for (let i = 0; i < 2; i++)
      box(
        entrance,
        ground + 0.052 + i * 0.055,
        -8.89 - i * 0.143,
        1.21 - i * 0.1,
        0.11,
        0.46 - i * 0.17,
        stone,
      )

    // A real, open fretwork window through a stepped fire wall. Each return
    // continues back to its roof instead of placing a painted facade on a box.
    function gable(x: number, z: number, w: number, h: number) {
      const cy = 0.397,
        rad = w * 0.145,
        half = w / 2
      const front = z + 0.096
      const strip = (l: number, r: number, b: number, t: number, c: string) => {
        if (t > b && r > l) box(x + (l + r) / 2, (t + b) / 2, z, r - l, t - b, 0.19, c, 1)
      }
      const first = h - 0.548
      strip(-half, half, ground, cy - rad, chalk)
      strip(-half, half, cy + rad, first, chalk)
      for (const side of [-1, 1]) {
        strip(side === -1 ? -half : rad, side === -1 ? -rad : half, cy - rad, cy + rad, chalk)
        box(x + side * (half - 0.043), 0.274, z - 0.836, 0.086, 1.094, 1.7, '#b2b5a9', 1)
      }
      box(x, ground + 0.088, front, w, 0.18, 0.052, stone)
      for (let i = 0; i < 9; i++) {
        const l = x - half + (i * w) / 9
        face(
          [l, ground + 0.005, front + 0.031],
          [l + w / 9 - 0.01, ground + 0.005, front + 0.031],
          [l + w / 9 - 0.01, ground + 0.178, front + 0.031],
          [l, ground + 0.178, front + 0.031],
          i % 3 ? '#667571' : '#586665',
          0.57,
          1.6,
        )
      }
      const edge = (a: number, r: number, depth = 0): Point => [
        x + Math.cos(a) * r,
        cy + Math.sin(a) * r,
        front + depth,
      ]
      const inset = rad - 0.033
      for (let j = 0; j < 48; j++) {
        const a = (j * Math.PI) / 24,
          b = ((j + 1) * Math.PI) / 24
        const reach = (a: number) => rad / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)))
        face(edge(a, rad), edge(a, reach(a)), edge(b, reach(b)), edge(b, rad), chalk, 1, 1, 1)
        face(
          edge(a, inset, 0.014),
          edge(a, rad + 0.023, 0.014),
          edge(b, rad + 0.023, 0.014),
          edge(b, inset, 0.014),
          j % 3 ? slate : '#334440',
        )
        face(
          edge(a, inset, -0.19),
          edge(a, inset, 0.014),
          edge(b, inset, 0.014),
          edge(b, inset, -0.19),
          slate,
        )
      }
      // Interlocking fret, with open negative space between the wooden members.
      const bar = (ax: number, ay: number, bx: number, by: number) => {
        const length = Math.hypot(bx - ax, by - ay)
        const dx = ((ay - by) * 0.011) / length,
          dy = ((bx - ax) * 0.011) / length
        const corner = (u: number, v: number, side: number): Point => [
          x + u * inset + side * dx,
          cy + v * inset + side * dy,
          front - 0.035,
        ]
        face(corner(ax, ay, 1), corner(ax, ay, -1), corner(bx, by, -1), corner(bx, by, 1), pine)
      }
      for (const a of [-1, 1])
        for (const b of [-1, 1]) {
          bar(0, 0.52 * a, 0.52 * b, 0)
          bar(0.265 * b, 0.265 * a, 0.265 * b, 0.715 * a)
          bar(0.265 * b, 0.715 * a, 0.71 * b, 0.715 * a)
          bar(0.715 * b, 0.71 * a, 0.715 * b, 0.265 * a)
          bar(0.715 * b, 0.265 * a, 0.265 * b, 0.265 * a)
        }
      for (const s of [-1, 1]) {
        bar(0, s * 0.52, 0, s)
        bar(s * 0.52, 0, s, 0)
      }
      for (let i = 0; i < 3; i++) {
        const top = first + i * 0.274,
          reach = half * (1 - i * 0.305)
        strip(-reach, reach, top - (i ? 0.28 : 0.02), top, chalk)
        const lo = top - (i ? 0.235 : 0.25)
        const tint = i ? '#fefff3' : '#fffef2'
        face(
          [x - reach, lo, front + 0.002],
          [x + reach, lo, front + 0.002],
          [x + reach, top - 0.04, front + 0.002],
          [x - reach, top - 0.04, front + 0.002],
          tint,
          0.99,
          0.53,
          1,
        )
        // Dark ceramic coping in two courses with swept, raised ends.
        box(x, top - 0.038, z + 0.086, reach * 2 + 0.038, 0.038, 0.09, '#7a8179')
        box(x, top + 0.012, z, reach * 2 + 0.093, 0.064, 0.31, slate)
        for (const sign of [-1, 1]) {
          const sx = x + sign * (reach + 0.028)
          box(sx, top + 0.074, z, 0.068, 0.113, 0.286, slate)
          box(sx + sign * 0.015, top + 0.136, z, 0.116, 0.028, 0.315, '#354144')
          face(
            [sx - sign * 0.16, top + 0.045, z + 0.16],
            [sx + sign * 0.07, top + 0.115, z + 0.16],
            [sx + sign * 0.042, top + 0.156, z + 0.16],
            [sx - sign * 0.19, top + 0.045, z + 0.16],
            slate,
          )
        }
      }
    }
    gable(1.78, -6.53, 2.41, 1.827)
    gable(8.78, -6.4, 2.12, 1.61)
    // Soft contact darkening and staggered seams are part of the stone batch.
    const paving = ['#59727d', '#556d76', '#647a80', '#72878a', '#61767e']
    for (let row = 0; row < 19; row++) {
      const z = -0.46 - row * 0.478
      for (let col = 0; col < 17; col++) {
        const l = -4.4 + col * 0.94 + (row % 2) * 0.467
        const r = l + 0.926 - random() * 0.011
        const v = ground + 0.005 + random() * 0.003
        const depth = 0.464 - random() * 0.006
        const wall = l >= 2.8 && l <= 5.8 ? -9.31 : -6.4
        const shade = 0.39 + 0.56 * THREE.MathUtils.smoothstep(z - wall, 0, 1.27)
        face(
          [l, v, z],
          [r, v, z - 0.004],
          [r, v, z - depth],
          [l, v, z - depth + 0.005],
          paving[Math.floor(random() * 5)],
          shade,
          0.87,
          3,
        )
      }
    }
    bamboo(0.25, -5.53, 1.71, 5)
    bamboo(2.68, -5.68, 1.32, 4)
    bamboo(5.98, -6.72, 1.42, 5)
    bamboo(7.15, -5.28, 1.63, 5)
    bamboo(-0.82, -4.73, 1.24, 4)
    // Slabs and a low boundary along the paving, interrupted at the path.
    for (const [x, z, w] of [
      [-0.85, -4.26, 2.3],
      [6.93, -4.54, 1.86],
    ]) {
      box(x, 0.011, z, w, 0.56, 0.2, '#d6d7cb', 1)
      box(x, 0.308, z, w + 0.12, 0.068, 0.34, slate)
      box(x, 0.351, z, w + 0.15, 0.028, 0.24, stone)
      box(x, -0.185, z + 0.11, w, 0.158, 0.054, stone)
    }
  } else {
    const concrete = '#fffef2',
      coping = '#d6d7cb',
      steel = '#393f3e'
    // A sheltered gallery round an open garden. The reveal, timber fins,
    // lintel and shaded glazing are separate surfaces in the same batch.
    function gallery(left: number, front: number, width: number, height: number, slats: number) {
      const x = left + width / 2,
        t = ground + height
      box(x, t + 0.103, front - 0.34, width + 0.35, 0.206, 1.63, concrete, 1)
      box(x, t - 0.055, front + 0.087, width, 0.11, 0.13, steel)
      box(x, ground + 0.037, front + 0.1, width + 0.14, 0.075, 0.79, coping, 1)
      for (const edge of [left, left + width])
        box(edge, t - height / 2, front - 0.19, 0.19, height, 0.75, concrete, 1)
      face(
        [left, ground, front - 0.4],
        [left + width, ground, front - 0.4],
        [left + width, t, front - 0.4],
        [left, t, front - 0.4],
        '#586963',
        0.86,
        1.55,
        5,
      )
      const n = Math.round(width / 0.96)
      for (let j = 1; j < n; j++)
        box(left + (width * j) / n, t - height / 2, front - 0.32, 0.04, height, 0.088, steel)
      for (let j = 0; j < slats; j++) {
        const px = left + 0.19 + j * 0.14
        box(px, t - height / 2, front + 0.046, 0.062, height, 0.16, j % 4 ? '#95724e' : '#a7815a')
      }
    }
    gallery(-4.87, -6.43, 5.89, 1.97, 14)
    gallery(5.94, -6.71, 5.52, 2.19, 10)
    box(3.5, 0.235, -9.04, 6.41, 1.046, 0.22, concrete, 1)
    box(3.5, 0.802, -9.04, 6.54, 0.088, 0.29, coping, 1)
    for (let j = 0; j < 4; j++) box(1.35 + j * 1.39, 0.234, -8.926, 0.014, 1.01, 0.007, '#aaa998')
    // Separated stone flags and a raised bench at the edge of the shade.
    for (let j = 0; j < 14; j++)
      for (let k = 0; k < 14; k++) {
        const x = k * 1.18 - 5,
          z = -0.38 - j * 0.64,
          w = 1.167,
          d = 0.625
        const y = ground + 0.008
        face(
          [x, y, z],
          [x + w, y, z],
          [x + w, y, z - d],
          [x, y, z - d],
          j > 6 && j < 9 ? '#a1a29b' : '#bdbfb6',
          0.89 + random() * 0.12,
          0.97,
          3,
        )
      }
    for (const x of [1.65, 3.56]) box(x, -0.11, -6.16, 0.122, 0.33, 0.52, steel)
    for (let i = 0; i < 4; i++)
      box(2.6, 0.083, -6.415 + i * 0.16, 2.71, 0.075, 0.149, i % 2 ? '#996d46' : '#895e42')
    for (const x of [1.58, 5.13]) {
      box(x, ground + 0.13, -7.8, 1.62, 0.26, 1.26, coping, 1)
      box(x, ground + 0.264, -7.8, 1.49, 0.022, 1.13, '#46493b')
      bamboo(x - 0.22, -7.95, 1.93, 5)
      bamboo(x + 0.35, -7.67, 1.43, 4)
    }
    bamboo(0.81, -4.82, 1.63, 5)
    bamboo(6.36, -4.7, 1.7, 5)
    // Slightly raised stone edging around the roots of the live tree.
    const collar = new THREE.RingGeometry(0.51, 0.562, 36)
    collar
      .rotateX(-Math.PI / 2)
      .scale(1, 1, 0.73)
      .translate(4.82, ground + 0.033, -1.51)
    paint(collar, '#6a6c61')
    for (let i = 0; i < 35; i++) {
      const a = (i * Math.PI * 2) / 35,
        r = 0.404 + 0.102 * random()
      const pebble = new THREE.IcosahedronGeometry(0.043 + random() * 0.03)
      pebble
        .scale(1.3, 0.8, 0.81)
        .translate(4.82 + r * Math.cos(a), -0.238, -1.51 + r * 0.73 * Math.sin(a))
      paint(pebble, i % 3 ? '#726c5c' : '#777d64')
    }
  }
  const detail = new THREE.BufferGeometry()
  detail.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
  detail.setAttribute('color', new THREE.Float32BufferAttribute(tints, 3))
  detail.setAttribute('finish', new THREE.Uint8BufferAttribute(indices, 1))
  detail.computeVertexNormals()
  parts.push(detail)
  const mergedParts = parts.map((part) => {
    if (!part.index) return part
    const flat = part.toNonIndexed()
    part.dispose()
    return flat
  })
  const merged = mergeGeometries(mergedParts)!
  mergedParts.forEach((part) => part.dispose())
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 1,
    side: THREE.DoubleSide,
  })
  const mesh = new THREE.Mesh(merged, material)
  const atlas = lightmapAtlas([{ mesh, layout: 'facets', density: modern ? 51 : 70 }], 2048, 5)
  if (
    finish?.lighting &&
    (finish.lighting.width !== atlas.size ||
      finish.lighting.height !== Math.ceil(atlas.height / 64) * 64)
  ) {
    merged.dispose()
    material.dispose()
    throw Error('庭院光照图与网格不符')
  }
  const light = finish ? finishCourt(mesh, finish, modern) : undefined
  mesh.name = 'courtyard-architecture'
  mesh.receiveShadow = true
  group.add(mesh)
  const set = (sun: number) => {
    const s = THREE.MathUtils.clamp(Number.isFinite(sun) ? sun : 0, 0, 1)
    if (light) light.sun.value = s
    material.color.setRGB(0.84 + 0.16 * s, 0.88 + 0.12 * s, 0.91 + 0.09 * s)
  }
  set(0)
  let disposed = false
  return {
    group,
    mesh,
    atlas,
    set,
    dispose() {
      if (disposed) return
      disposed = true
      merged.dispose()
      material.map?.dispose()
      light?.baked?.dispose()
      material.dispose()
    },
  }
}
