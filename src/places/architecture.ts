import {
  solid,
  type FloorBlock,
  type LayoutKind,
  type Material,
  type Palette,
  type SetDesign,
  type Solid,
  type Vec,
} from './solid'

/** A small, furnished room in metres. The far centre is deliberately open to the panorama. */
export function architecture(layout: LayoutKind, palette: Palette, seed: number): SetDesign {
  const schemes: Record<
    Palette,
    {
      floor: number
      wood: number
      dark: number
      wall: number
      stone: number
      accent: number
      foliage: number
    }
  > = {
    coast: {
      floor: 0xc9bda6,
      wood: 0x9b7353,
      dark: 0x594837,
      wall: 0xe6ddcd,
      stone: 0xcac1af,
      accent: 0x8a9c92,
      foliage: 0x697d62,
    },
    grove: {
      floor: 0xb4ad98,
      wood: 0x80674e,
      dark: 0x4d493b,
      wall: 0xdedbcc,
      stone: 0xbdb9a7,
      accent: 0x788475,
      foliage: 0x63775c,
    },
    dusk: {
      floor: 0xb3a397,
      wood: 0x876654,
      dark: 0x51413d,
      wall: 0xd9ccc1,
      stone: 0xb8a99b,
      accent: 0x937c75,
      foliage: 0x65745f,
    },
  }
  const base = schemes[palette]
  // Layout changes the room's material language as well as the architecture.
  const c =
    layout === 'loft'
      ? { ...base, wood: 0x654632, dark: 0x3d2a21, floor: 0x826c56, wall: 0xc7b69a, stone: 0x9f917d }
      : layout === 'court'
        ? { ...base, wood: 0xa48b6c, dark: 0x7a6954, floor: 0xd1c5b1, wall: 0xe2d8c6, stone: 0xd2c6b2 }
        : base
  let state = (Number.isFinite(seed) ? seed : 0) >>> 0
  const rand = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  const parts: Solid[] = [],
    blocks: FloorBlock[] = []
  const add = (
    shape: Solid['shape'],
    at: Vec,
    size: Vec,
    color: number,
    material: Material,
    detail = 0,
    noShadow = false,
    rot?: Vec,
  ) => {
    const p = solid(shape, at, size, color, material, rot)
    if (detail) p.detail = detail
    if (noShadow) p.noShadow = true
    if (shape === 'vessel') {
      const belly = size[0] / 2
      p.profile = [belly * 0.64, belly, belly * 0.72, 0.42, belly * 0.12]
    }
    parts.push(p)
  }
  const box = (
    at: Vec,
    size: Vec,
    color: number,
    mat: Material = 'wood',
    detail = 0,
    noShadow = false,
  ) => add('box', at, size, color, mat, detail, noShadow)
  const block = (x: number, z: number, w: number, d: number) => blocks.push({ x, z, w, d })
  const column = (x: number, z: number, height = 3.25, material: Material = 'wood') => {
    box(
      [x, height / 2, z],
      [0.17, height, 0.17],
      material === 'stone' ? c.stone : c.wood,
      material,
      0.45,
    )
    block(x, z, 0.17, 0.17)
  }
  // The floor material draws the planks; only the perimeter needs geometry.
  box([0, -0.11, 0], [7.6, 0.22, 7.6], c.floor, layout === 'court' ? 'stone' : 'floor', 0.35)
  for (const z of [-3.75, 3.75]) box([0, 0.02, z], [7.55, 0.04, 0.08], c.dark, 'wood', 0.3)
  for (const x of [-3.75, 3.75]) box([x, 0.02, 0], [0.08, 0.04, 7.5], c.dark, 'wood', 0.3)
  // The top remains at exactly .85 m, including the flush reading-desk inlay.
  const topMaterial: Material = layout === 'court' ? 'stone' : 'wood'
  const topColor = layout === 'court' ? c.stone : c.wood
  if (layout === 'loft') {
    for (const x of [-1.025, 1.025]) box([x, 0.82, 0], [0.6, 0.06, 1.05], topColor, 'wood', 0.5)
    for (const z of [-0.425, 0.425]) box([0, 0.82, z], [1.45, 0.06, 0.2], topColor, 'wood', 0.5)
    box([0, 0.817, 0], [1.45, 0.054, 0.65], topColor, 'wood', 0.5)
    box([0, 0.847, 0], [1.45, 0.006, 0.65], 0x765641, 'leather', 0.28)
  } else box([0, 0.82, 0], [2.65, 0.06, 1.05], topColor, topMaterial, 0.5)
  for (const x of [-1.12, 1.12])
    for (const z of [-0.39, 0.39])
      box(
        [x, 0.4, z],
        [0.09, 0.8, 0.09],
        layout === 'court' ? c.stone : c.dark,
        layout === 'court' ? 'stone' : 'wood',
        0.4,
      )
  box([0, 0.62, 0], [2.15, 0.12, 0.06], layout === 'court' ? c.stone : c.dark, topMaterial, 0.2)
  if (layout !== 'court') {
    for (const x of [-0.82, 0, 0.82]) {
      box([x, 0.745, 0.506], [0.7, 0.095, 0.024], c.wood, 'wood', 0.42)
      box([x, 0.748, 0.522], [0.11, 0.009, 0.009], c.dark, 'wood', 0.2, true)
      for (const dx of [-0.32, 0.32])
        box([x + dx, 0.745, 0.523], [0.006, 0.07, 0.006], c.dark, 'wood', 0.15, true)
    }
    for (const x of [-1.19, -0.95, 0.95, 1.19])
      box([x, 0.826, 0.527], [0.035, 0.025, 0.008], c.dark, 'wood', 0.2, true)
    box([0, 0.79, 0.529], [2.55, 0.012, 0.009], c.dark, 'wood', 0.2, true)
    for (const x of [-1.12, 1.12]) box([x, 0.46, 0.447], [0.11, 0.4, 0.014], c.wood, 'wood', 0.3)
  } else {
    box([0, 0.785, 0], [2.55, 0.012, 0.96], c.wall, 'stone', 0.2, true)
    for (const x of [-1.12, 1.12]) box([x, 0.4, 0], [0.16, 0.8, 0.8], c.stone, 'stone', 0.35)
  }
  block(0, 0, 2.65, 1.05)
  const side = (x: number, key: string) => {
    box([x, 0.37, 0.45], [0.82, 0.74, 0.5], c.wood, 'wood', 0.35)
    box([x, 0.76, 0.45], [0.9, 0.05, 0.56], c.stone, 'stone', 0.25)
    box([x, 0.45, 0.707], [0.67, 0.35, 0.015], c.dark, 'wood', 0.15)
    box([x, 0.47, 0.719], [0.15, 0.018, 0.016], 0xb8a17d, 'brass', 0, true)
    block(x, 0.45, 0.9, 0.56)
    return {
      key,
      at: [x, 0.785, 0.45] as Vec,
      w: 0.9,
      d: 0.56,
      yaw: 0,
      label: key === 'left' ? '左侧边柜' : '右侧边柜',
    }
  }
  const surfaces = [
    { key: 'bench', at: [0, 0.85, 0] as Vec, w: 2.65, d: 1.05, yaw: 0, label: '工作台' },
    side(-2.75, 'left'),
    side(2.75, 'right'),
  ]
  // Individual books and ceramics are used sparingly in built-in joinery.
  const objects = (x: number, y: number, z: number, count: number) => {
    const colors = [c.wall, c.accent, c.wood, c.stone, 0x756b5a]
    for (let i = 0; i < count; i++) {
      const height = 0.15 + rand() * 0.14,
        width = 0.057 + rand() * 0.035
      box(
        [x + i * 0.105, y + height / 2, z],
        [width, height, 0.13],
        colors[i % colors.length],
        'paper',
        0.2,
        true,
      )
      if (layout === 'loft' && i % 3 === 1)
        box(
          [x + i * 0.105, y + height * 0.74, z + 0.067],
          [width * 0.72, 0.006, 0.006],
          0xc2a37a,
          'brass',
          0,
          true,
        )
    }
  }
  const cabinet = (x: number, z: number, w: number) => {
    box([x, 0.31, z], [w, 0.62, 0.48], c.wood, 'wood', 0.4)
    box([x, 0.635, z], [w + 0.06, 0.035, 0.53], c.stone, 'stone', 0.25)
    for (let i = 0; i < 3; i++) {
      const xx = x - w / 2 + ((i + 0.5) * w) / 3
      box([xx, 0.32, z + 0.247], [w / 3 - 0.025, 0.48, 0.015], c.wood, 'wood', 0.32)
      box([xx, 0.42, z + 0.257], [0.12, 0.012, 0.01], c.dark, 'wood', 0, true)
    }
    block(x, z, w, 0.5)
  }
  const branch = (a: Vec, b: Vec, r: number) => {
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      dz = b[2] - a[2],
      h = Math.hypot(dx, dy, dz)
    // Ry Rx Rz convention: rotate the local Y axis to the branch vector.
    add(
      'tube',
      [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
      [r * 2, h, r * 2],
      c.dark,
      'wood',
      0.3,
      false,
      [Math.atan2(dz, Math.hypot(dx, dy)), 0, -Math.atan2(dx, dy)],
    )
  }
  // Sculptural corners and the frame give scale without filling the middle.
  for (const x of [-3.56, 3.56])
    for (const z of [-3.5, 3.5]) column(x, z, 3.25, layout === 'court' ? 'stone' : 'wood')
  for (const x of [-3.56, 3.56]) box([x, 3.17, 0], [0.2, 0.22, 7.2], c.dark, 'wood', 0.35)
  box([0, 3.17, 3.5], [7.2, 0.22, 0.2], c.dark, 'wood', 0.35)
  box([0, 3.17, -3.5], [7.2, 0.22, 0.2], c.dark, 'wood', 0.35)
  if (layout === 'pavilion') {
    // Sliding timber frames stand at two depths; no mullion cuts across the person.
    for (let z = -3.15; z <= 3.16; z += 0.55) box([0, 3.31, z], [7.22, 0.1, 0.1], c.wood, 'wood', 0.4)
    for (const [x, z] of [
      [-2.8, -2.15],
      [2.85, -2.35],
      [-3.4, -3.2],
    ] as const)
      column(x, z, 3.15)
    box([0, 2.95, -2.2], [5.7, 0.14, 0.15], c.wood, 'wood', 0.38)
    // Left-side window opening with a substantial sill and low balustrade.
    for (const z of [-2.8, -1.15, 0.55]) box([-3.45, 1.62, z], [0.1, 2.98, 0.1], c.wood, 'wood', 0.35)
    box([-3.45, 2.91, -1.12], [0.12, 0.12, 3.5], c.dark, 'wood', 0.3)
    box([-3.44, 0.84, -1.12], [0.23, 0.09, 3.5], c.wood, 'wood', 0.38)
    box([-3.45, 0.31, -1.12], [0.12, 0.09, 3.5], c.dark, 'wood', 0.3)
    for (const z of [-2.55, -1.85, -1.15, -0.45, 0.25])
      box([-3.45, 0.57, z], [0.08, 0.48, 0.07], c.wood, 'wood', 0.35)
    block(-3.45, -1.12, 0.23, 3.5)
    box([-2.85, 1.5, -2.18], [0.1, 2.86, 0.12], c.dark, 'wood', 0.35)
    box([-3.28, 1.43, -2.85], [0.07, 2.7, 0.1], c.wood, 'wood', 0.3)
    box([-3.08, 2.68, -2.85], [0.65, 0.08, 0.1], c.wood, 'wood', 0.3)
    // Layered jamb, sill and lintel, with a second sliding track at the left.
    for (const x of [-3.31, -2.89]) box([x, 1.62, -2.72], [0.035, 2.27, 0.045], c.dark, 'wood', 0.3)
    for (const y of [0.67, 2.77]) box([-3.1, y, -2.72], [0.48, 0.035, 0.045], c.dark, 'wood', 0.3)
    box([-3.06, 0.66, -2.72], [0.57, 0.05, 0.22], c.wood, 'wood', 0.4)
    box([2.12, 1.52, -3.4], [0.05, 3.04, 0.12], c.wood, 'wood', 0.3)
    box([3.53, 1.52, -3.4], [0.05, 3.04, 0.12], c.wood, 'wood', 0.3)
    box([2.83, 2.91, -3.4], [1.42, 0.07, 0.12], c.wood, 'wood', 0.3)
    // Asymmetric plaster wall and deep, muted niches behind the maker.
    box([2.83, 1.52, -3.52], [1.48, 3.04, 0.17], c.wall, 'plaster', 0.22)
    block(2.83, -3.52, 1.48, 0.17)
    box([2.78, 1.53, -3.415], [1.02, 1.4, 0.025], c.accent, 'plaster', 0.22)
    box([2.78, 0.89, -3.27], [1.08, 0.055, 0.31], c.wood, 'wood', 0.35)
    box([2.78, 1.68, -3.27], [1.08, 0.055, 0.31], c.wood, 'wood', 0.35)
    for (const x of [2.25, 3.31]) box([x, 1.53, -3.27], [0.035, 1.42, 0.29], c.wood, 'wood', 0.3)
    box([2.78, 2.22, -3.27], [1.08, 0.04, 0.29], c.wood, 'wood', 0.35)
    box([2.76, 0.38, -3.405], [1.0, 0.49, 0.025], c.stone, 'plaster', 0.25)
    for (const x of [2.3, 3.22]) box([x, 0.38, -3.38], [0.025, 0.51, 0.04], c.wood, 'wood', 0.3)
    box([2.76, 0.64, -3.38], [0.94, 0.025, 0.04], c.wood, 'wood', 0.3)
    add('vessel', [2.52, 1.03, -3.22], [0.18, 0.23, 0.18], c.stone, 'clay', 0.3)
    objects(2.83, 0.925, -3.22, 4)
    add('vessel', [2.94, 1.82, -3.22], [0.22, 0.24, 0.22], c.wall, 'clay', 0.3)
    add('vessel', [2.68, 1.81, -3.19], [0.15, 0.2, 0.15], c.stone, 'glaze', 0.3)
    box([3.04, 0.935, -3.2], [0.22, 0.025, 0.15], c.wood, 'wood', 0.25)
    box([3.04, 0.955, -3.2], [0.18, 0.015, 0.13], c.wall, 'cloth', 0.25, true)
    cabinet(-2.76, -3.12, 1.48)
    objects(-3.22, 0.66, -3.04, 5)
    add('vessel', [-2.44, 0.79, -3.04], [0.19, 0.26, 0.19], c.accent, 'clay', 0.3)
    add('vessel', [-2.68, 0.745, -3.02], [0.16, 0.17, 0.16], c.wall, 'glaze', 0.3)
    box([-2.16, 0.66, -3.02], [0.28, 0.045, 0.18], c.dark, 'wood', 0.35)
    box([-2.16, 0.695, -3.02], [0.24, 0.025, 0.16], c.wall, 'cloth', 0.3, true)
    // A rooted tree with connected branches and clustered leaves.
    const root: Vec = [-2.43, 0.42, -2.08],
      fork: Vec = [-2.4, 1.24, -2.08]
    add('vessel', [-2.43, 0.22, -2.08], [0.42, 0.44, 0.42], c.stone, 'clay', 0.35)
    block(-2.43, -2.08, 0.42, 0.42)
    branch(root, fork, 0.035)
    // Every leaflet grows from a connected twig, with long, thin foliage.
    const tips: Vec[] = [
      [-2.72, 1.8, -2.12],
      [-2.08, 1.91, -2.12],
      [-2.37, 2.12, -2.12],
      [-2.78, 1.56, -2.05],
      [-2.16, 1.57, -2.03],
    ]
    for (const [k, tip] of tips.entries()) {
      branch(fork, tip, 0.015)
      const dx = tip[0] - fork[0],
        dy = tip[1] - fork[1],
        dz = tip[2] - fork[2]
      for (let i = 0; i < 3; i++) {
        const t = 0.48 + i * 0.2,
          origin: Vec = [fork[0] + dx * t, fork[1] + dy * t, fork[2] + dz * t]
        for (const side of [-1, 1]) {
          const end: Vec = [
            origin[0] + side * (0.11 + rand() * 0.025),
            origin[1] + 0.06 + rand() * 0.025,
            origin[2] + (k % 2 ? 0.035 : -0.035),
          ]
          branch(origin, end, 0.004)
          add('oval', end, [0.15, 0.045, 0.065], i % 2 ? c.foliage : 0x7e8a66, 'leaves', 0.3, true, [
            0,
            side * 0.35,
            side * 0.48,
          ])
        }
      }
    }
  } else if (layout === 'loft') {
    for (const x of [-3.68, 3.68]) {
      box([x, 1.58, 0], [0.18, 3.16, 7.15], c.wall, 'plaster', 0.25)
      block(x, 0, 0.18, 7.15)
    }
    for (let z = -3.1; z <= 3.1; z += 0.48)
      for (const x of [-2.75, 2.75]) box([x, 3.31, z], [1.55, 0.11, 0.1], c.wood, 'wood', 0.4)
    for (const x of [-1.95, 1.95]) box([x, 3.31, 0], [0.12, 0.13, 7.1], c.dark, 'wood', 0.3)
    // Deep walnut window surround, with a wide opening and a low solid sill.
    for (const x of [-1.67, 1.67]) {
      box([x, 1.55, -3.5], [0.13, 3.1, 0.22], c.dark, 'wood', 0.42)
      block(x, -3.5, 0.13, 0.22)
    }
    box([0, 2.72, -3.49], [3.38, 0.13, 0.24], c.dark, 'wood', 0.4)
    box([0, 0.68, -3.48], [3.38, 0.12, 0.27], c.wood, 'wood', 0.4)
    box([0, 0.29, -3.53], [3.35, 0.58, 0.16], c.wall, 'plaster', 0.3)
    block(0, -3.53, 3.35, 0.16)
    // One tall library, one low cabinet; shelves read as architecture, not props.
    box([-2.88, 1.43, -3.48], [1.42, 2.86, 0.16], c.dark, 'wood', 0.35)
    block(-2.88, -3.48, 1.42, 0.48)
    for (const y of [0.35, 0.85, 1.38, 1.9, 2.45]) {
      box([-2.88, y, -3.26], [1.38, 0.05, 0.42], c.wood, 'wood', 0.35)
      objects(-3.4, y + 0.025, -3.18, y === 1.38 ? 4 : 9)
    }
    cabinet(2.83, -3.14, 1.45)
    box([2.83, 1.65, -3.52], [1.45, 1.7, 0.16], c.stone, 'plaster', 0.25)
    for (const y of [1.17, 1.85]) box([2.83, y, -3.31], [1.25, 0.05, 0.35], c.wood, 'wood', 0.35)
    objects(2.35, 1.2, -3.2, 5)
    box([2.79, 0.68, -3.05], [0.39, 0.07, 0.25], c.dark, 'wood', 0.35)
    box([2.79, 0.727, -3.05], [0.34, 0.025, 0.22], 0xa98763, 'leather', 0.3)
    box([3.1, 0.67, -3.04], [0.22, 0.05, 0.2], c.wall, 'paper', 0.25)
    box([3.09, 0.707, -3.04], [0.19, 0.025, 0.17], c.accent, 'cloth', 0.25)
    add('vessel', [3.1, 1.99, -3.2], [0.22, 0.23, 0.22], c.accent, 'clay', 0.3)
  } else {
    for (const x of [-3.62, 3.62]) {
      box([x, 0.53, 0.2], [0.22, 1.06, 6.5], c.stone, 'stone', 0.4)
      block(x, 0.2, 0.22, 6.5)
      box([x, 1.09, 0.2], [0.28, 0.06, 6.5], c.wall, 'stone', 0.25)
    }
    for (let x = -3.35; x <= 3.36; x += 0.4) box([x, 3.3, 0], [0.075, 0.11, 7.15], c.wood, 'wood', 0.35)
    // Back parapets stop at either side of the sea opening.
    for (const x of [-2.9, 2.9]) {
      box([x, 0.46, -3.5], [1.32, 0.92, 0.18], c.stone, 'stone', 0.45)
      box([x, 0.94, -3.5], [1.38, 0.05, 0.27], c.wall, 'stone', 0.35)
      block(x, -3.5, 1.32, 0.18)
    }
    cabinet(-2.83, -3.14, 1.45)
    box([2.89, 1.3, -3.52], [1.35, 2.6, 0.18], c.wall, 'plaster', 0.3)
    block(2.89, -3.52, 1.35, 0.18)
    for (const y of [0.72, 1.44, 2.16]) {
      box([2.89, y, -3.33], [1.15, 0.065, 0.32], c.stone, 'stone', 0.3)
      add('vessel', [2.66, y + 0.14, -3.23], [0.18, 0.22, 0.18], c.accent, 'clay', 0.25)
    }
    objects(-3.2, 0.66, -3.05, 4)
  }
  return {
    parts,
    surfaces,
    blocks,
    bounds: { x0: -3.7, x1: 3.7, z0: -3.7, z1: 3.7 },
    actorSpots: [
      { at: [1.07, 0, -0.9], yaw: 0 },
      { at: [-1.5, 0, -1.8], yaw: 0.35 },
      { at: [1.9, 0, 1.95], yaw: -2.6 },
    ],
    home: { at: [0, 1.43, 1.85], look: [0, 1.1, -0.16], fov: 42 },
  }
}
