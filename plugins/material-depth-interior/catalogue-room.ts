import { z } from 'zod'
import type { AssemblyConfig } from '../../src/composer/assembly'
import { parseWorldIR } from '../../src/world-ir/ir'
import { assemblySchema } from '../../src/composer/assembly'

// A room is a regular, editable S0 assembly. Every object below remains in
// the source. There are no image backgrounds or external models.
export const furnishing = [
  'bookcase',
  'sofa',
  'tea table',
  'floor lamp',
  'records',
  'shoji',
  'artwork',
  'plant',
  'chairs',
  'desk',
  'pendant',
] as const
export const direction = z.strictObject({
  palette: z.enum(['amber', 'sea', 'clay', 'forest']),
  furniture: z.array(z.enum(furnishing)).min(2).max(11),
  layout: z.enum(['left', 'right']),
  wood: z.enum(['walnut', 'pale oak', 'charcoal']),
})
export type RoomDirection = z.infer<typeof direction>
export const rooms: Record<string, RoomDirection> = {
  'warm-tea-room': {
    palette: 'amber',
    layout: 'right',
    wood: 'walnut',
    furniture: ['tea table', 'shoji', 'chairs', 'plant', 'pendant', 'artwork'],
  },
  'seaside-living': {
    palette: 'sea',
    layout: 'left',
    wood: 'pale oak',
    furniture: ['sofa', 'artwork', 'plant', 'floor lamp', 'pendant', 'tea table'],
  },
}
export function furnishRoom(title: string, input: RoomDirection) {
  const d = direction.parse(input)
  const has = (x: (typeof furnishing)[number]) => d.furniture.includes(x)
  const [wall, fabric, accent, shade] = {
    amber: ['#f3d6ad', '#a8502a', '#829274', '#ffdb9b'],
    sea: ['#e7f0ec', '#a4b9b9', '#296574', '#fff2c9'],
    clay: ['#e9b493', '#a34d39', '#294340', '#ffc87d'],
    forest: ['#e4e6d8', '#45665e', '#b88548', '#ffdfb2'],
  }[d.palette]
  const oak = { walnut: '#885130', 'pale oak': '#ddbb85', charcoal: '#513933' }[d.wood]
  const dark = '#35281e',
    brass = '#ae7741',
    linen = '#efe0c8',
    green = '#415839'
  const other = has('bookcase'),
    left = d.layout === 'left' ? 1 : -1,
    warm = d.palette === 'amber'
  type Step = AssemblyConfig['design']['steps'][number]
  type Piece = Step['pieces'][number]
  type V = [number, number, number]
  const steps: Step[] = []
  let parts: Piece[] = []
  const stage = (id: string, name: string) => {
    parts = []
    steps.push({ id, title: name, pieces: parts })
  }
  function put(
    size: V,
    at: V,
    tint: string,
    finish: Piece['finish'] = 'matte',
    props: Partial<Piece> = {},
  ) {
    const a = at.slice() as V
    a[0] *= left
    parts.push({ size, at: a, finish, tint, ...props })
  }
  const box = (s: V, p: V, c: string, r = 0.004, f: Piece['finish'] = 'oak') =>
    put(s, p, c, f, r ? { radius: r } : {})
  const oval = (s: V, p: V, c: string, f: Piece['finish'] = 'matte') =>
    put(s, p, c, f, { shape: 'ellipsoid' })
  const cyl = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    c: string,
    f: Piece['finish'] = 'matte',
  ) => put([w, h, w], [x, y, z], c, f, { shape: 'cylinder' })
  function glow(at: V, diameter: number, watt: number) {
    put([diameter, diameter, diameter], at, shade, 'glow', {
      shape: 'ellipsoid',
      light: { intensity: watt, range: 6.6 },
    })
  }
  stage('shell', '围合、木地板与踢脚')
  box([6.16, 0.12, 4.98], [0, -0.06, -2.45], oak, 0)
  box([6.16, 3.38, 0.1], [0, 1.6, -4.95], wall, 0, 'plaster')
  box([6.14, 0.09, 5], [0, 3.235, -2.45], linen, 0, 'plaster')
  for (const x of [-3.04, 3.04]) {
    box([0.1, 3.31, 4.96], [x, 1.59, -2.45], wall, 0, 'plaster')
    box([0.05, 0.12, 4.86], [Math.sign(x) * 2.96, 0.066, -2.45], oak)
  }
  put([0.236, 0.024, 4.9], [-2.88 * left, 0.001, -2.45], warm ? '#d8ae74' : '#d2ae8b', 'oak', {
    repeat: 25,
    offset: [0.24, 0, 0],
  })
  box([5.98, 0.12, 0.07], [0, 0.066, -4.84], oak)
  box([5.99, 0.19, 0.32], [0, 3.1, -4.72], oak)
  box([5.93, 0.032, 0.06], [0, 2.986, -4.64], shade, 0, 'glow')
  for (const z of [-0.55, -2.6, -4.38]) box([6, 0.17, 0.136], [0, 3.134, z], oak)
  stage('wall', '木格与光影')
  if (has('shoji')) {
    for (const x of [-2.12, 2.12]) {
      box([1.53, 2.67, 0.064], [x, 1.49, -4.72], '#e8b76b', 0, 'glow')
      for (let i = -3; i <= 3; i++) box([0.035, 2.85, 0.081], [x + 0.231 * i, 1.46, -4.656], oak)
      for (let j = 0; j < 11; j++)
        box([1.53, j % 4 === 0 ? 0.052 : 0.021, 0.086], [x, 0.18 + j * 0.26, -4.649], oak)
    }
  } else {
    for (let i = 0; i < 19; i++) box([0.052, 3, 0.08], [1.34 + i * 0.088, 1.51, -4.814], oak)
    box([0.09, 3, 4.8], [2.975, 1.56, -2.41], oak)
  }
  if (has('artwork') || !other) {
    const center = has('shoji') ? 0 : -0.19
    const w = has('shoji') ? 2.21 : 2.83
    box([w, 1.53, 0.062], [center, 1.91, -4.79], dark)
    box([w - 0.078, 1.442, 0.065], [center, 1.91, -4.748], '#dfcaa6', 0, 'matte')
    oval([0.49, 0.49, 0.027], [center + 0.36, 2.15, -4.704], warm ? '#bb5231' : '#e78d58')
    for (let i = 0; i < 4; i++) {
      oval(
        [w * (0.68 - 0.09 * i), 0.4 - i * 0.062, 0.048],
        [center + (i % 2 ? 0.21 : -0.153) * w, 1.54 + i * 0.065, -4.7 + 0.02 * i],
        i % 2 ? accent : fabric,
      )
    }
    box([w - 0.079, 0.28, 0.071], [center, 1.331, -4.614], accent, 0.004, 'matte')
    box([w - 0.09, 0.014, 0.028], [center, 1.45, -4.57], linen)
  }
  if (other) {
    stage('library', '书墙与藏书')
    for (const x of [-2.79, -1.29, 0.21, 1.71]) box([0.062, 2.94, 0.445], [x, 1.49, -4.63], oak)
    for (let r = 0; r < 6; r++) {
      const y = 0.33 + 0.43 * r
      box([4.54, 0.063, 0.46], [-0.54, y, -4.63], oak)
      box([4.45, 0.013, 0.06], [-0.54, y - 0.03, -4.42], shade, 0, 'glow')
      for (let b = 0; b < 3; b++)
        for (let j = 0; j < 9; j++) {
          const x = -2.68 + b * 1.5 + j * 0.118
          const h = 0.203 + ((r * 23 + j * 31 + b * 27) % 130) / 1000
          if ((r + b * 3) % 4 === 1 && j > 5) continue
          box(
            [0.099, h, 0.216],
            [x, y + 0.032 + h / 2, -4.5],
            [accent, linen, oak, '#7c3f29', '#394038', fabric][(r + b + j * 5) % 6],
            0,
            'matte',
          )
          if (j % 3 === 1) box([0.099, 0.019, 0.017], [x, y + 0.058, -4.38], brass, 0, 'metal')
        }
    }
  }
  stage('seating', '织物与座椅')
  box([4.14, 0.04, 2.64], [-0.09, 0.031, -2.33], fabric, 0.014, 'matte')
  box([3.97, 0.019, 2.49], [-0.09, 0.054, -2.33], warm ? '#cda771' : linen, 0.008, 'matte')
  for (const z of [-1.25, -1.33, -3.35, -3.43])
    box([3.83, 0.007, 0.017], [-0.09, 0.068, z], accent, 0, 'matte')
  if (has('sofa')) {
    box([3.04, 0.37, 1.005], [-0.13, 0.331, -3.51], fabric, 0.16, 'matte')
    box([2.99, 0.67, 0.31], [-0.13, 0.76, -3.879], fabric, 0.12, 'matte')
    for (const x of [-1.53, 1.27]) box([0.26, 0.61, 0.91], [x, 0.54, -3.48], fabric, 0.11, 'matte')
    for (const x of [-0.98, -0.13, 0.72])
      box([0.837, 0.199, 0.68], [x, 0.534, -3.339], linen, 0.083, 'matte')
    for (const x of [-1.03, 0.76]) {
      put([0.52, 0.49, 0.183], [x, 0.821, -3.506], accent, 'matte', {
        radius: 0.083,
        rotate: [-17, 0, x * 12],
      })
    }
  }
  if (has('chairs') || has('desk') || other)
    for (const x of [-1.19, 1.19]) {
      const y = warm ? 0.17 : 0.42
      box([0.82, y, 0.725], [x, 0.088 + y / 2, -2.39], oak, 0.042)
      box([0.763, 0.141, 0.685], [x, 0.15 + y, -2.35], fabric, 0.064, 'matte')
      box([0.792, 0.49, 0.152], [x, 0.38 + y, -2.69], fabric, 0.07, 'matte')
    }
  if (has('desk') || has('tea table') || has('records') || other) {
    stage('table', '工作桌与器物')
    const tall = has('desk') || other
    const y = tall ? 0.82 : 0.494,
      w = tall ? 2.7 : 1.54,
      z = tall ? -1.879 : -1.98
    box([w, 0.103, 0.897], [0, y - 0.052, z], oak, 0.038)
    for (const x of [w * 0.39, -w * 0.39]) box([0.099, y - 0.07, 0.682], [x, y * 0.5, z], dark)
    cyl(0.27, y + 0.019, z + 0.06, 0.445, 0.038, dark)
    cyl(0.261, y + 0.093, z + 0.02, 0.17, 0.129, linen)
    for (const x of [-0.11, -0.282]) cyl(x, y + 0.042, z + 0.11, 0.094, 0.085, accent)
    if (has('records')) {
      box([0.71, 0.107, 0.48], [-0.799, y + 0.055, z], dark, 0.022)
      cyl(-0.828, y + 0.121, z, 0.412, 0.026, '#161b1a')
      cyl(-0.828, y + 0.14, z, 0.142, 0.021, brass)
      for (let i = 0; i < 4; i++)
        put([0.61, 0.61, 0.043], [1.327, 0.88 + i * 0.407, -4.36], i % 2 ? accent : linen, 'matte', {
          shape: 'cylinder',
          rotate: [90, 0, 0],
        })
    }
  }
  if (has('plant')) {
    stage('plant', '手作陶盆与绿植')
    const x = -2.06
    cyl(x, 0.303, -2.74, 0.529, 0.584, '#af6847', 'stone')
    for (let i = 0; i < 17; i++) {
      const phi = i * 2.4
      put(
        [0.15, 0.789 + 0.11 * (i % 4), 0.156],
        [x + 0.24 * Math.sin(phi), 0.85 + i * 0.03, -2.74 + 0.204 * Math.cos(phi)],
        i % 2 ? green : '#798844',
        'matte',
        { shape: 'ellipsoid', rotate: [31 * Math.sin(phi), i * 13, Math.cos(phi) * 41] },
      )
    }
  }
  stage('lighting', '吊灯与阅读灯')
  if (has('floor lamp')) {
    const x = 2.13
    cyl(x, 0.047, -2.42, 0.51, 0.082, dark)
    cyl(x, 0.84, -2.42, 0.041, 1.62, brass, 'metal')
    cyl(x, 1.64, -2.42, 0.631, 0.44, shade, 'glow')
    glow([x, 1.402, -2.42], 0.154, 5.8)
  }
  if (has('pendant')) {
    cyl(-0.385, 2.85, -2.27, 0.024, 0.71, dark)
    glow([-0.385, 2.32, -2.27], 0.546, 6.1)
    for (const h of [-0.153, 0.014, 0.15])
      cyl(-0.385, 2.32 + h, -2.27, 0.556 - 0.549 * Math.abs(h), 0.023, oak)
  }
  glow([-0.42, 2.917, -4.21], 0.096, 5.1)
  const config = assemblySchema.parse({ scale: 1, design: { steps, parameters: [], enterable: true } })
  return parseWorldIR({
    version: 'forma.world.v1',
    world: {
      title,
      skin: 'coastal-valley',
      camera: 'clean',
      character: {
        name: '设计搭档',
        role: '室内设计',
        greeting: '进屋看看。',
        actor: 'anime-code',
        pose: { x: 2, z: 1.6, yaw: 2.68 },
        lines: [],
      },
    },
    domain: { budget: 100, ledger: [], tasks: [] },
    laws: [],
    objects: [{ kind: 'widget', type: 'assembly', id: 'room', title, config }],
  })
}
