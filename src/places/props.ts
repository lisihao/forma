import { solid, type Material, type Solid, type Vec } from './solid'
import { vesselSolid, type Vessel } from './pottery'

export type Kind =
  'vase' | 'bowl' | 'cup' | 'bottle' | 'book' | 'lamp' | 'sculpture' | 'planter' | 'clock'
export type Tone = 'jade' | 'ink' | 'milk' | 'ember' | 'ocean' | 'honey'
export const pigments: Record<Tone, number> = {
  jade: 0x315d55,
  ink: 0x252d31,
  milk: 0xe9ddc8,
  ember: 0xa64f38,
  ocean: 0x3c708c,
  honey: 0xb99345,
}
const kinds: readonly Kind[] = [
  'vase',
  'bowl',
  'cup',
  'bottle',
  'book',
  'lamp',
  'sculpture',
  'planter',
  'clock',
]
function random(seed: number): () => number {
  if (!Number.isFinite(seed)) throw new Error('种子必须是有限数值')
  let state = 2166136261
  for (const ch of String(seed)) state = Math.imul(state ^ ch.charCodeAt(0), 16777619) >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}
/** Four single-piece hollow ceramic profiles, dimensions in metres. */
export function profileFor(kind: Kind, seed: number): Vessel | undefined {
  if (!kinds.includes(kind)) throw new Error('不支持的物件类型')
  const rnd = random(seed),
    a = rnd(),
    b = rnd(),
    c = rnd()
  switch (kind) {
    case 'vase': {
      const belly = 0.115 + 0.045 * b
      return {
        height: 0.36 + 0.08 * a,
        base: belly * (0.57 + 0.08 * c),
        belly,
        lip: belly * (0.39 + 0.12 * c),
        waistHeight: 0.42 + 0.13 * c,
        wall: 0.005,
      }
    }
    case 'bowl': {
      const belly = 0.11 + 0.025 * b
      return {
        height: 0.085 + 0.025 * a,
        base: belly * (0.46 + 0.06 * c),
        belly,
        lip: belly * (0.87 + 0.1 * c),
        waistHeight: 0.74 + 0.06 * c,
        wall: 0.005,
      }
    }
    case 'cup': {
      const belly = 0.041 + 0.009 * b
      return {
        height: 0.095 + 0.025 * a,
        base: belly * (0.74 + 0.06 * c),
        belly,
        lip: belly * (0.85 + 0.1 * c),
        waistHeight: 0.55 + 0.12 * c,
        wall: 0.004,
      }
    }
    case 'bottle': {
      const belly = 0.06 + 0.015 * b
      return {
        height: 0.24 + 0.06 * a,
        base: belly * (0.72 + 0.08 * c),
        belly,
        lip: 0.019 + 0.006 * c,
        waistHeight: 0.42 + 0.12 * c,
        wall: 0.004,
      }
    }
    default:
      return undefined
  }
}
/** Create one tabletop object at the origin, with its bottom at y=0 and front at +Z. */
export function prop(
  kind: Kind,
  tone: Tone,
  seed: number,
  options?: { vessel?: Vessel; print?: string; lit?: boolean; timeMinutes?: number },
): Solid[] {
  if (!kinds.includes(kind) || !Object.hasOwn(pigments, tone)) throw new Error('不支持的物件或颜色')
  if (options !== undefined && (!options || typeof options !== 'object'))
    throw new Error('物件选项无效')
  if (options?.print !== undefined && (typeof options.print !== 'string' || options.print.length > 256))
    throw new Error('封面贴图名称无效')
  if (options?.lit !== undefined && typeof options.lit !== 'boolean') throw new Error('灯光状态无效')
  if (
    options?.timeMinutes !== undefined &&
    (!Number.isFinite(options.timeMinutes) || options.timeMinutes < 0 || options.timeMinutes >= 1440)
  )
    throw new Error('时钟分钟数须在 0 到 1440 之间')
  const rnd = random(seed),
    color = pigments[tone],
    parts: Solid[] = []
  const add = (
    shape: Solid['shape'],
    at: Vec,
    size: Vec,
    colour: number,
    material: Material,
    rot?: Vec,
    round?: number,
    detail?: number,
  ) => {
    const s = solid(shape, at, size, colour, material, rot, round)
    if (detail !== undefined) s.detail = detail
    parts.push(s)
  }
  const profile = profileFor(kind, seed)
  if (profile) {
    const s = vesselSolid(options?.vessel ?? profile, color)
    s.material = 'glaze'
    s.detail = 0.3 + 0.35 * rnd()
    return [s]
  }
  switch (kind) {
    case 'book': {
      const cover = [0.25, 0.34, 0.004] as Vec
      add('box', [0, 0.17, 0], [0.238, 0.326, 0.044], 0xe9ddc6, 'paper', undefined, 0.002, 0.18)
      add('box', [0, 0.17, -0.025], cover, color, 'cloth', undefined, 0.001, 0.22)
      const front = solid('box', [0, 0.17, 0.025], cover, color, 'cloth', undefined, 0.001)
      if (options?.print?.trim()) front.print = options.print
      parts.push(front)
      add('box', [-0.123, 0.17, 0], [0.006, 0.34, 0.05], color, 'cloth', undefined, 0.002, 0.15)
      for (const y of [0.04, 0.3])
        add('box', [-0.123, y, 0.026], [0.006, 0.002, 0.0015], 0xb79a66, 'brass')
      break
    }
    case 'lamp': {
      const brass = 0xb49a6b,
        dark = color,
        shade = options?.lit ? 0xffdb9c : 0xdfd6c3
      add('tube', [0, 0.012, 0], [0.17, 0.024, 0.17], dark, 'stone', undefined, 0.006, 0.12)
      add('tube', [0, 0.027, 0], [0.105, 0.006, 0.105], brass, 'brass', undefined, 0.002)
      add('capsule', [0, 0.18, 0], [0.014, 0.3, 0.014], brass, 'brass')
      add(
        'oval',
        [0, 0.354, 0],
        [0.198, 0.174, 0.198],
        shade,
        options?.lit ? 'light' : 'paper',
        undefined,
        undefined,
        0.12,
      )
      add('ring', [0, 0.296, 0], [0.19, 0.009, 0.19], brass, 'brass')
      add('tube', [0, 0.443, 0], [0.034, 0.012, 0.034], brass, 'brass', undefined, 0.003)
      add('oval', [0, 0.455, 0], [0.018, 0.018, 0.018], dark, 'stone')
      break
    }
    case 'sculpture': {
      const bronze = 0xa98657,
        angle = 0.16 + 0.28 * rnd()
      add('tube', [0, 0.014, 0], [0.18, 0.028, 0.18], 0x343e3c, 'stone', undefined, 0.005, 0.12)
      add('capsule', [0, 0.075, 0], [0.013, 0.1, 0.013], bronze, 'brass')
      add(
        'ring',
        [-0.018, 0.24, 0],
        [0.18, 0.028, 0.18],
        color,
        'glaze',
        [Math.PI / 2, angle, 0.22],
        undefined,
        0.3,
      )
      add('ring', [0.025, 0.253, 0.007], [0.148, 0.021, 0.148], bronze, 'brass', [
        Math.PI / 2 + 0.36,
        -0.4,
        -0.22,
      ])
      add(
        'oval',
        [0.018, 0.265, 0.005],
        [0.068, 0.125, 0.055],
        color,
        'glaze',
        [0.12, 0, 0.46],
        undefined,
        0.2,
      )
      break
    }
    case 'planter': {
      const vase: Vessel = {
        height: 0.13,
        base: 0.075,
        belly: 0.105,
        lip: 0.092,
        waistHeight: 0.59,
        wall: 0.006,
      }
      const pot = vesselSolid(vase, color)
      pot.material = 'clay'
      pot.detail = 0.3
      parts.push(pot)
      add('tube', [0, 0.12, 0], [0.165, 0.009, 0.165], 0x403b2d, 'matte')
      // Main stem and attached branching petioles.  The centre is offset from
      // the right/front soil location (.07, .03), reserved for the user's sprout.
      const leafColours = [0x92a889, 0xa5b99b, 0x829b80, 0xb1c2a2]
      const stem = 0x738261
      const trunk = (t: number): Vec => [-0.022 - 0.009 * t, 0.125 + 0.26 * t, -0.015 + 0.008 * t]
      const lerp = (a: Vec, b: Vec, t: number): Vec => [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
      ]
      const rotation = (a: Vec, b: Vec): Vec => {
        const dx = b[0] - a[0],
          dy = b[1] - a[1],
          dz = b[2] - a[2]
        return [0, Math.atan2(-dz, dx), -Math.atan2(Math.hypot(dx, dz), dy)]
      }
      const twig = (a: Vec, b: Vec, diameter: number) => {
        const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
        add('capsule', lerp(a, b, 0.5), [diameter, len, diameter], stem, 'wood', rotation(a, b))
      }
      for (let i = 0; i < 4; i++) twig(trunk(i / 4), trunk((i + 1) / 4), 0.005 - i * 0.0006)
      for (let i = 0; i < 9; i++) {
        const root = trunk(0.16 + i * 0.085),
          a = i * 2.39996 + (rnd() - 0.5) * 0.28
        const reach = 0.058 + 0.018 * rnd(),
          rise = 0.04 + 0.018 * rnd()
        const tip: Vec = [root[0] + Math.cos(a) * reach, root[1] + rise, root[2] + Math.sin(a) * reach]
        twig(root, tip, 0.0027)
        for (let j = 0; j < 3; j++) {
          const branch = lerp(root, tip, 0.43 + j * 0.26),
            side = j === 1 ? -1 : 1
          const spread = a + side * (0.75 + 0.16 * rnd())
          const petiole: Vec = [
            branch[0] + Math.cos(spread) * 0.012,
            branch[1] + 0.008,
            branch[2] + Math.sin(spread) * 0.012,
          ]
          twig(branch, petiole, 0.0018)
          const leafLength = 0.058 + 0.015 * rnd(),
            out = 0.72 + 0.1 * rnd()
          const end: Vec = [
            petiole[0] + Math.cos(spread) * leafLength * out,
            petiole[1] + leafLength * 0.48,
            petiole[2] + Math.sin(spread) * leafLength * out,
          ]
          // The lower ellipsoid end overlaps its own petiole to avoid floating leaves.
          const leafCenter = lerp(petiole, end, 0.43)
          add(
            'oval',
            leafCenter,
            [0.023 + 0.006 * rnd(), leafLength, 0.0038],
            leafColours[(i + j) % leafColours.length],
            'leaves',
            rotation(petiole, end),
            undefined,
            0.18,
          )
        }
      }
      break
    }
    case 'clock': {
      const brass = 0xad9161,
        face = 0xebe0cc,
        cy = 0.146
      add('tube', [0, 0.014, 0], [0.2, 0.028, 0.12], 0x303b39, 'stone', undefined, 0.005, 0.1)
      add('tube', [0, cy, 0], [0.23, 0.042, 0.23], color, 'glaze', [Math.PI / 2, 0, 0], 0.002, 0.12)
      add('tube', [0, cy, 0.022], [0.204, 0.003, 0.204], face, 'paper', [Math.PI / 2, 0, 0])
      add('ring', [0, cy, 0.026], [0.217, 0.008, 0.217], brass, 'brass', [Math.PI / 2, 0, 0])
      for (let i = 0; i < 12; i++) {
        const a = (i * Math.PI) / 6,
          major = i % 3 === 0
        add(
          'box',
          [0.084 * Math.sin(a), cy + 0.084 * Math.cos(a), 0.026],
          [major ? 0.004 : 0.0025, major ? 0.014 : 0.008, 0.002],
          brass,
          'brass',
          [0, 0, -a],
          0.0005,
        )
      }
      const hand = (angle: number, length: number, width: number) =>
        add(
          'box',
          [Math.sin(angle) * length * 0.42, cy + Math.cos(angle) * length * 0.42, 0.029],
          [width, length, 0.0025],
          0x293435,
          'steel',
          [0, 0, -angle],
          0.0005,
        )
      // Angles are clockwise from 12; hour hand advances continuously.
      const minutes = options?.timeMinutes
      const minuteAngle = minutes === undefined ? 0.9 + 0.12 * rnd() : ((minutes % 60) * Math.PI) / 30
      const hourAngle = minutes === undefined ? -0.66 + 0.12 * rnd() : ((minutes % 720) * Math.PI) / 360
      hand(minuteAngle, 0.065, 0.003)
      hand(hourAngle, 0.047, 0.0045)
      add('oval', [0, cy, 0.031], [0.009, 0.009, 0.004], brass, 'brass')
      break
    }
  }
  // Small bounded proportion changes keep familiar silhouettes while varying editions.
  if (kind === 'book' || kind === 'lamp') {
    const sx = kind === 'book' ? 0.96 + 0.08 * rnd() : 1,
      sy = 0.97 + 0.06 * rnd()
    for (const p of parts) {
      p.at = [p.at[0] * sx, p.at[1] * sy, p.at[2]]
      p.size = [p.size[0] * sx, p.size[1] * sy, p.size[2]]
    }
  }
  return parts
}
