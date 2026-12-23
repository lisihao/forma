import * as THREE from 'three'
import type { GlbPrimitive } from '../spatial/glb'

type Style = 'tower' | 'vessel' | 'stack' | 'grove' | 'exhibit'
type Detail = 'low' | 'high'
type Bucket = { positions: number[]; normals: number[]; indices: number[] }

/** Original procedural tabletop objects; all lengths are metres. */
export function miniature(
  style: Style,
  height: number,
  color: number,
  seed: number,
  detail: Detail = 'high',
): GlbPrimitive[] {
  if (!['tower', 'vessel', 'stack', 'grove', 'exhibit'].includes(style))
    throw Error('Unknown miniature style')
  if (!Number.isFinite(height) || height < 0.45 || height > 3.8)
    throw Error('Height must be 0.45–3.8 m')
  if (!Number.isInteger(color) || color < 0 || color > 0xffffff) throw Error('Invalid color')
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw Error('Invalid seed')
  if (detail !== 'low' && detail !== 'high') throw Error('Invalid detail')
  const high = detail === 'high'
  let state = seed >>> 0
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  const buckets = new Map<number, Bucket>()
  const mix = (a: number, b: number, t: number) =>
    new THREE.Color(a).lerp(new THREE.Color(b), t).getHex()
  const warm = 0xded3bd,
    trim = 0xe9e0ce,
    shadow = 0x343a3d,
    gold = 0xb69a69
  function add(g: THREE.BufferGeometry, material: number, x = 0, y = 0, z = 0, rotation = 0) {
    g.rotateY(rotation)
    g.translate(x, y, z)
    const p = g.getAttribute('position'),
      n = g.getAttribute('normal'),
      ix = g.getIndex()
    let b = buckets.get(material)
    if (!b) {
      b = { positions: [], normals: [], indices: [] }
      buckets.set(material, b)
    }
    const offset = b.positions.length / 3
    for (let i = 0; i < p.count; i++) {
      b.positions.push(p.getX(i), p.getY(i), p.getZ(i))
      b.normals.push(n.getX(i), n.getY(i), n.getZ(i))
    }
    if (ix) for (let i = 0; i < ix.count; i++) b.indices.push(offset + ix.getX(i))
    else for (let i = 0; i < p.count; i++) b.indices.push(offset + i)
    g.dispose()
  }
  function box(x: number, y: number, z: number, w: number, h: number, d: number, c: number, r = 0) {
    add(new THREE.BoxGeometry(w, h, d), c, x, y, z, r)
  }
  function cylinder(
    x: number,
    y: number,
    z: number,
    top: number,
    bottom: number,
    h: number,
    c: number,
    segments = high ? 16 : 8,
  ) {
    add(new THREE.CylinderGeometry(top, bottom, h, segments), c, x, y, z)
  }
  function sphere(x: number, y: number, z: number, rx: number, ry: number, rz: number, c: number) {
    const g = new THREE.SphereGeometry(1, high ? 10 : 6, high ? 7 : 4)
    g.scale(rx, ry, rz)
    add(g, c, x, y, z)
  }
  function bevelBase(w: number, d: number, h: number) {
    const r = 0.055,
      shape = new THREE.Shape()
    shape.moveTo(-w / 2 + r, -d / 2)
    shape.lineTo(w / 2 - r, -d / 2)
    shape.quadraticCurveTo(w / 2, -d / 2, w / 2, -d / 2 + r)
    shape.lineTo(w / 2, d / 2 - r)
    shape.quadraticCurveTo(w / 2, d / 2, w / 2 - r, d / 2)
    shape.lineTo(-w / 2 + r, d / 2)
    shape.quadraticCurveTo(-w / 2, d / 2, -w / 2, d / 2 - r)
    shape.lineTo(-w / 2, -d / 2 + r)
    shape.quadraticCurveTo(-w / 2, -d / 2, -w / 2 + r, -d / 2)
    const g = new THREE.ExtrudeGeometry(shape, {
      depth: h - 0.012,
      bevelEnabled: true,
      bevelSize: 0.006,
      bevelThickness: 0.006,
      bevelSegments: 1,
      curveSegments: high ? 3 : 1,
    })
    g.rotateX(-Math.PI / 2)
    g.translate(0, 0.006, 0)
    add(g, warm)
  }
  function tree(x: number, z: number, y: number, size: number) {
    cylinder(x, y + size * 0.19, z, size * 0.025, size * 0.035, size * 0.38, 0x695744, 6)
    sphere(x, y + size * 0.48, z, size * 0.18, size * 0.25, size * 0.17, 0x344f3c)
    sphere(
      x - size * 0.11,
      y + size * 0.53,
      z + size * 0.01,
      size * 0.12,
      size * 0.16,
      size * 0.13,
      0x486d47,
    )
    if (high) {
      sphere(
        x + size * 0.1,
        y + size * 0.58,
        z - size * 0.025,
        size * 0.12,
        size * 0.17,
        size * 0.12,
        0x648458,
      )
      sphere(x, y + size * 0.7, z, size * 0.12, size * 0.14, size * 0.12, 0x799663)
    }
  }
  if (style === 'tower') {
    bevelBase(1.34, 1.34, 0.06)
    box(0, 0.068, 0, 1.21, 0.016, 1.21, 0xb8b0a0)
    // A continuous road and warm raised sidewalks wrap the central building plot.
    box(0, 0.08, -0.5, 1.23, 0.016, 0.16, 0x555b58)
    box(-0.5, 0.08, 0.03, 0.16, 0.016, 0.91, 0x555b58)
    box(0.045, 0.095, 0.035, 0.92, 0.025, 0.86, 0xe5dac3)
    for (let i = 0; i < 5; i++) {
      box(-0.48 + i * 0.23, 0.09, -0.5, 0.105, 0.003, 0.008, 0xf2e9d0)
      box(-0.5, 0.09, -0.33 + i * 0.18, 0.008, 0.003, 0.08, 0xf2e9d0)
    }
    for (let i = 0; i < 5; i++) box(-0.38 + i * 0.052, 0.092, -0.405, 0.028, 0.003, 0.065, 0xe9e2d3)
    const variant = seed % 4,
      body = mix(color, 0xc8c0ae, 0.34),
      darkbody = mix(color, 0x1b3038, 0.55)
    const blue = mix(color, 0x183950, 0.72),
      reflect = mix(color, 0x8bb4b8, 0.56)
    // Each prism has a recessed colored curtain wall with vertical mullions and floor bands.
    function building(
      x: number,
      z: number,
      w: number,
      d: number,
      bottom: number,
      top: number,
      bays: number,
      floors: number,
    ) {
      const h = top - bottom,
        mid = (bottom + top) / 2
      box(x, mid, z, w, h, d, body)
      for (const side of [-1, 1]) {
        box(x, mid, z + side * (d / 2 + 0.002), w - 0.02, h - 0.02, 0.006, blue)
        box(x + side * (w / 2 + 0.002), mid, z, 0.006, h - 0.02, d - 0.02, blue)
      }
      for (let i = 0; i <= bays; i++) {
        const px = x - w / 2 + 0.01 + ((w - 0.02) * i) / bays,
          pz = z - d / 2 + 0.01 + ((d - 0.02) * i) / bays
        for (const side of high ? [-1, 1] : [-1]) {
          box(px, mid, z + side * (d / 2 + 0.007), 0.006, h, 0.008, body)
          box(x + side * (w / 2 + 0.007), mid, pz, 0.008, h, 0.006, body)
        }
      }
      for (let i = 0; i <= floors; i++) {
        const y = bottom + 0.01 + ((h - 0.02) * i) / floors
        for (const side of high ? [-1, 1] : [-1]) {
          box(x, y, z + side * (d / 2 + 0.007), w, 0.006, 0.009, body)
          box(x + side * (w / 2 + 0.007), y, z, 0.009, 0.006, d, body)
        }
      }
      // Selected panes are lit or reflect the sky, without introducing textures.
      if (high)
        for (let i = 0; i < Math.min(5, floors); i++) {
          const y = bottom + h * (0.14 + i * 0.17),
            px = x - w * 0.34 + (i % 3) * w * 0.27
          box(
            px,
            y,
            z - d / 2 - 0.011,
            w / (bays * 2.3),
            Math.min(0.025, h / (floors * 2)),
            0.003,
            i % 3 === 0 ? gold : reflect,
          )
        }
      box(x, top + 0.008, z, w + 0.026, 0.016, d + 0.026, trim)
    }
    box(-0.04, 0.15, 0.025, 0.62, 0.1, 0.47, trim)
    if (variant === 0) {
      building(-0.06, 0.025, 0.43, 0.35, 0.2, 0.91, high ? 7 : 3, high ? 10 : 4)
      box(-0.06, 0.943, 0.025, 0.33, 0.05, 0.27, darkbody)
      box(-0.06, 0.974, 0.025, 0.35, 0.012, 0.29, gold)
      cylinder(-0.06, 1.03, 0.025, 0.006, 0.012, 0.1, gold, 8)
    } else if (variant === 1) {
      building(-0.06, 0.025, 0.53, 0.4, 0.2, 0.48, high ? 6 : 3, high ? 4 : 2)
      building(-0.08, 0.025, 0.4, 0.33, 0.49, 0.71, high ? 5 : 2, high ? 3 : 1)
      building(-0.1, 0.025, 0.27, 0.25, 0.72, 0.93, high ? 4 : 2, high ? 3 : 1)
      // Deep horizontal garden terraces make the stepped silhouette legible.
      box(-0.06, 0.49, 0.025, 0.57, 0.018, 0.44, trim)
      box(-0.08, 0.72, 0.025, 0.44, 0.018, 0.37, trim)
      if (high)
        for (const [x, z, y] of [
          [0.14, -0.12, 0.51],
          [-0.24, 0.16, 0.51],
          [0.04, -0.08, 0.74],
        ] as const)
          sphere(x, y, z, 0.035, 0.025, 0.03, 0x486d47)
      box(-0.1, 0.96, 0.025, 0.24, 0.04, 0.21, darkbody)
    } else if (variant === 2) {
      // Faceted elliptical curtain wall with contrasting rings and a swept crown.
      const radial = high ? 24 : 12,
        g = new THREE.CylinderGeometry(0.215, 0.235, 0.71, radial)
      g.scale(1, 1, 0.79)
      add(g, blue, -0.06, 0.555, 0.025)
      for (let i = 0; i < (high ? 10 : 5); i++) {
        const y = 0.23 + i * 0.067,
          radius = 0.235 - (0.02 * (y - 0.2)) / 0.71 + 0.003
        const ring = new THREE.CylinderGeometry(radius, radius, 0.006, radial)
        ring.scale(1, 1, 0.79)
        add(ring, body, -0.06, y, 0.025)
      }
      for (let i = 0; i < (high ? 12 : 6); i++) {
        const a = (i * Math.PI * 2) / (high ? 12 : 6)
        box(-0.06 + Math.cos(a) * 0.229, 0.555, 0.025 + Math.sin(a) * 0.181, 0.008, 0.7, 0.008, reflect)
      }
      const crown = new THREE.CylinderGeometry(0.15, 0.215, 0.065, radial)
      crown.scale(1, 1, 0.79)
      add(crown, trim, -0.06, 0.94, 0.025)
      cylinder(-0.06, 0.996, 0.025, 0.05, 0.085, 0.055, gold, radial)
    } else {
      building(-0.19, 0.025, 0.27, 0.33, 0.2, 0.91, high ? 4 : 2, high ? 9 : 4)
      building(0.13, 0.025, 0.24, 0.29, 0.2, 0.72, high ? 4 : 2, high ? 7 : 3)
      box(-0.19, 0.942, 0.025, 0.22, 0.045, 0.28, darkbody)
      box(0.13, 0.752, 0.025, 0.21, 0.045, 0.26, darkbody)
      box(-0.03, 0.52, 0.025, 0.18, 0.035, 0.15, trim)
      box(-0.19, 0.973, 0.025, 0.23, 0.012, 0.29, gold)
    }
    // A lower annex, street furniture and human-scale details anchor the composition.
    box(0.38, 0.24, 0.13, 0.22, 0.25, 0.24, mix(color, 0xd0c8b4, 0.55))
    box(0.38, 0.373, 0.13, 0.24, 0.018, 0.26, trim)
    box(0.38, 0.25, 0.005, 0.18, 0.17, 0.006, blue)
    for (const [x, z] of [
      [-0.35, 0.35],
      [0.29, 0.34],
      [0.45, -0.27],
    ] as const)
      tree(x, z, 0.11, 0.2 + random() * 0.07)
    for (const [x, z] of [
      [-0.39, -0.35],
      [0.46, -0.35],
    ] as const) {
      cylinder(x, 0.18, z, 0.008, 0.011, 0.16, shadow, 6)
      sphere(x, 0.267, z, 0.021, 0.021, 0.021, 0xf7e6b7)
    }
    // Cars and people sit on the street, not in the object coordinate origin.
    box(0.21, 0.102, -0.5, 0.12, 0.021, 0.052, darkbody)
    box(0.21, 0.117, -0.5, 0.064, 0.012, 0.043, reflect)
    if (high) {
      box(-0.18, 0.102, -0.5, 0.11, 0.021, 0.052, gold)
      box(-0.18, 0.117, -0.5, 0.06, 0.012, 0.043, blue)
    }
    for (const [x, z] of high
      ? [
          [-0.31, -0.32],
          [0.3, -0.3],
        ]
      : [[-0.31, -0.32]]) {
      cylinder(x, 0.132, z, 0.006, 0.007, 0.045, darkbody, 5)
      sphere(x, 0.159, z, 0.008, 0.009, 0.008, gold)
    }
  } else if (style === 'vessel') {
    bevelBase(1.08, 1.08, 0.055)
    cylinder(0, 0.075, 0, 0.37, 0.38, 0.04, 0x999587)
    const form = seed % 3,
      shade = form === 1 ? mix(color, 0xf6f0e2, 0.78) : mix(color, 0xdce9dc, 0.2)
    // Three vessel profiles: pear-shaped plum vase, wide-shoulder jar, and flared-mouth porcelain.
    const profiles = [
      [
        [0, 0.09],
        [0.14, 0.09],
        [0.18, 0.12],
        [0.27, 0.25],
        [0.3, 0.42],
        [0.26, 0.59],
        [0.16, 0.73],
        [0.1, 0.8],
        [0.095, 0.91],
        [0.13, 0.93],
      ],
      [
        [0, 0.09],
        [0.18, 0.09],
        [0.22, 0.12],
        [0.29, 0.25],
        [0.32, 0.46],
        [0.29, 0.67],
        [0.23, 0.77],
        [0.17, 0.79],
        [0.16, 0.9],
        [0.2, 0.93],
      ],
      [
        [0, 0.09],
        [0.13, 0.09],
        [0.18, 0.13],
        [0.22, 0.27],
        [0.24, 0.47],
        [0.22, 0.66],
        [0.16, 0.77],
        [0.15, 0.83],
        [0.21, 0.94],
        [0.24, 0.95],
      ],
    ]
    const outer = profiles[form],
      lip = outer[outer.length - 1][0],
      inner = lip - 0.035
    const profile = [
      ...outer,
      [inner, 0.93],
      [inner - 0.008, 0.88],
      [Math.max(0.01, inner - 0.015), 0.82],
      [0, 0.82],
    ].map(([x, y]) => new THREE.Vector2(x, y))
    add(new THREE.LatheGeometry(profile, high ? 32 : 12), shade)
    // A separate ring has real thickness and keeps the vessel mouth open.
    const rim = new THREE.TorusGeometry(lip - 0.014, 0.014, high ? 8 : 4, high ? 32 : 12)
    rim.rotateX(Math.PI / 2)
    add(rim, gold, 0, outer[outer.length - 1][1], 0)
    const foot = new THREE.TorusGeometry(0.175, 0.008, high ? 6 : 4, high ? 32 : 12)
    foot.rotateX(Math.PI / 2)
    add(foot, mix(color, 0x2c605e, 0.55), 0, 0.125, 0)
    if (high) {
      const ring = new THREE.TorusGeometry(form === 1 ? 0.29 : form === 2 ? 0.22 : 0.26, 0.005, 6, 32)
      ring.rotateX(Math.PI / 2)
      add(ring, mix(color, 0x2c605e, 0.55), 0, form === 1 ? 0.65 : form === 2 ? 0.65 : 0.59, 0)
    }
    for (let i = 0; i < 3; i++) {
      const a = i * 2.1
      cylinder(Math.cos(a) * 0.38, 0.11, Math.sin(a) * 0.38, 0.035, 0.04, 0.08, 0xa89a7f, 8)
      sphere(Math.cos(a) * 0.38, 0.16, Math.sin(a) * 0.38, 0.05, 0.035, 0.05, 0x827d67)
    }
  } else if (style === 'stack') {
    bevelBase(1.12, 1.06, 0.06)
    box(0, 0.085, 0, 0.97, 0.04, 0.9, 0x8d7657)
    for (let i = 0; i < 4; i++) {
      const w = 0.82 - i * 0.06,
        d = 0.7 - i * 0.04,
        angle = (random() - 0.5) * 0.12,
        y = 0.14 + i * 0.16,
        x = (random() - 0.5) * 0.08,
        z = (random() - 0.5) * 0.07
      box(x, y, z, w, 0.15, d, mix(color, [0x8e604d, 0x304c50, 0xb69165, 0x8a8a79][i], 0.45), angle)
      box(x, y, z, w - 0.025, 0.11, d + 0.006, 0xe8ddc6, angle)
      box(x, y + 0.076, z, w, 0.009, d, mix(color, 0x3b3430, 0.3), angle)
      box(x - w * 0.18, y + 0.082, z, w * 0.1, 0.003, d * 0.68, gold, angle)
    }
    box(0.22, 0.723, 0.06, 0.12, 0.045, 0.1, 0xc7aa78, 0.15)
  } else if (style === 'grove') {
    bevelBase(1.22, 1.16, 0.07)
    box(0, 0.085, 0, 1.1, 0.035, 1.04, 0x777d5b)
    for (let i = 0; i < 5; i++) {
      const x = -0.41 + i * 0.2
      box(x, 0.109, -0.38, 0.17, 0.006, 0.11, 0xb8aa8c, 0.03 * i)
    }
    for (let i = 0; i < (high ? 7 : 4); i++) {
      const a = i * 2.4,
        r = 0.13 + 0.24 * random()
      tree(Math.cos(a) * r, Math.sin(a) * r, 0.11, 0.65 + random() * 0.35)
    }
    for (let i = 0; i < 6; i++) {
      const a = i * 1.8
      sphere(
        Math.cos(a) * 0.44,
        0.14,
        Math.sin(a) * 0.37,
        0.08,
        0.045,
        0.065,
        mix(color, 0x627450, 0.65),
      )
    }
    sphere(0.32, 0.13, -0.32, 0.11, 0.045, 0.08, 0x9a9786)
  } else {
    bevelBase(1.08, 1.08, 0.06)
    cylinder(0, 0.11, 0, 0.34, 0.37, 0.1, 0xb5ad9f)
    cylinder(0, 0.23, 0, 0.27, 0.3, 0.16, trim)
    cylinder(0, 0.32, 0, 0.3, 0.27, 0.025, gold)
    // Three asymmetric forms imply a carved abstract figure rather than a cube.
    const g = new THREE.TorusGeometry(0.19, 0.055, high ? 10 : 5, high ? 32 : 12, Math.PI * 1.65)
    g.rotateX(Math.PI / 2)
    g.rotateY(0.2 + random() * 0.35)
    g.rotateZ(0.45 + random() * 0.3)
    add(g, mix(color, 0xd5c39e, 0.25), 0, 0.66, 0)
    sphere(-0.1, 0.59, 0, 0.08, 0.27, 0.08, mix(color, 0x7c7668, 0.2))
    sphere(0.08, 0.83, 0, 0.105, 0.14, 0.1, mix(color, 0xe4d2b2, 0.4))
    box(0.37, 0.075, 0.29, 0.17, 0.025, 0.1, 0x524c42)
    box(0.37, 0.092, 0.29, 0.13, 0.009, 0.065, 0xf4e9d3)
  }
  // Normalize actual geometry, preserving each shape's proportions and ensuring exact declared height.
  let minY = Infinity,
    maxY = -Infinity,
    maxXZ = 0
  for (const b of buckets.values())
    for (let i = 0; i < b.positions.length; i += 3) {
      minY = Math.min(minY, b.positions[i + 1])
      maxY = Math.max(maxY, b.positions[i + 1])
      maxXZ = Math.max(maxXZ, Math.abs(b.positions[i]), Math.abs(b.positions[i + 2]))
    }
  const sx = Math.min(1, 0.719 / maxXZ),
    sy = height / (maxY - minY)
  const result: GlbPrimitive[] = []
  for (const [material, b] of buckets) {
    for (let i = 0; i < b.positions.length; i += 3) {
      b.positions[i] *= sx
      b.positions[i + 1] = (b.positions[i + 1] - minY) * sy
      b.positions[i + 2] *= sx
      const nx = b.normals[i] / sx,
        ny = b.normals[i + 1] / sy,
        nz = b.normals[i + 2] / sx,
        length = Math.hypot(nx, ny, nz)
      b.normals[i] = nx / length
      b.normals[i + 1] = ny / length
      b.normals[i + 2] = nz / length
    }
    result.push({
      positions: new Float32Array(b.positions),
      normals: new Float32Array(b.normals),
      indices: new Uint32Array(b.indices),
      color: material,
      geometryKey: `mini:${style}:${detail}:${height}:${color.toString(16)}:${seed}:${material.toString(16)}`,
    })
  }
  return result
}

export { quantityModel } from './miniature-quantity'
