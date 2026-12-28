import {
  blend,
  clamp,
  curve,
  dye,
  lerp,
  Pattern,
  tau,
  type Point,
  type Joint,
  type Section,
} from './form'
import { gem, ornaments, portrait } from './portrait'
import { cuts, type Cut } from './palette'

export function tailor(cut: Cut) {
  const g = new Pattern()
  const hip = g.bone('Hips', [0, 92, 0])
  const spine = g.bone('Spine', [0, 105, 0], hip)
  const chest = g.bone('Chest', [0, 122, 0], spine)
  const neck = g.bone('Neck', [0, 138, 0], chest)
  const head = g.bone('Head', [0, 148, 0], neck)
  const hair = g.bone('Hair', [0, 145, -7], chest)
  const ends = g.bone('HairTips', [0, 122, -9], hair)
  const drape = g.bone('Skirt', [0, 92, 0], hip)
  const train = g.bone('Hem', [0, 64, 0], drape)
  const { length } = cuts[cut]
  const maple = cut === 'maple',
    breeze = cut === 'breeze'
  const torso = ([, y]: Point) =>
    y < 108 ? blend(hip, spine, (y - 95) / 13) : blend(spine, chest, (y - 108) / 15)
  const skirt = ([, y]: Point) =>
    y > 78 ? blend(hip, drape, (96 - y) / 18) : blend(drape, train, (78 - y) / 27)

  portrait(g, head, hair, ends)
  // Neck into the open boat neckline. Shoulder and sleeve share a broad blend.
  g.loft(
    dye.skin,
    ([, y]) => (y < 141 ? blend(chest, neck, (y - 135) / 6) : blend(neck, head, (y - 141) / 7)),
    [
      [128, 14, 8.9, 1.16],
      [133, 17, 7, 0.21],
      [136, 12.3, 5.16, -0.5],
      [138.9, 5.5, 4.31, -0.62],
      [141.3, 4.36, 4.05, -0.4],
      [145, 4.6, 4.1, 0.1],
      [149, 5.2, 5.2, 0.37],
    ],
    18,
    9,
  )
  g.loft(
    maple ? dye.coat : dye.bodice,
    torso,
    [
      [96, 14.8, 9],
      [100, 13, 8.2],
      [106, 11.9, 7.9],
      [111, 12.6, 8.63, 0.32],
      [116, 13.88, 9.47, 1.04],
      [121, 15.45, 10.57, 1.84],
      [125, 16.3, 10.83, 1.7],
      [129, 16.35, 9.57, 1.13],
      [133, 17, 7.82, 0.01],
      [135.55, 14.43, 6.65, -0.33],
      [137.1, 8.87, 5.28, -0.72],
    ],
    24,
    14,
    ([x, y, z], a, v) => [x, y - 3.65 * clamp((v - 0.82) / 0.18) * Math.max(0, Math.cos(a)) ** 4, z],
  )
  // The scalloped hem and seam count change with the cut. The back hangs lower.
  const hem = (a: number) =>
    length + (breeze ? 1.3 * Math.sin(3 * a) : (maple ? 6 : 9) * Math.cos(a)) + 0.46 * Math.cos(a * 16)
  const panel = (a: number, v: number, pad = 0): Point => {
    const fullness = (1 - v) ** 0.93
    const f = Math.cos(16 * a + 0.19 * Math.sin(v * 4))
    const r =
      11.87 +
      (breeze ? 18.5 : maple ? 16 : 19.6) * fullness +
      3.32 * Math.sin(v * Math.PI) +
      (breeze ? 1.56 : 1.02) * f * fullness +
      pad
    const y = lerp(hem(a), 103.5, v)
    const fitted = Math.min(r, 14.56 + Math.max(0, 99.3 - y) * 0.65)
    return [Math.sin(a) * fitted, y, (fitted * 0.71 + 1.35 * fullness) * Math.cos(a) - 2.74 * fullness]
  }
  g.surface(dye.pleat, skirt, 64, 8, (u, v) => panel((u - 0.5) * tau, v))
  const arms = [-1, 1].map((side) => {
    const prefix = side > 0 ? 'Left' : 'Right'
    const joint = (name: string, x: number, y: number, z: number, parent: Joint) =>
      g.bone(prefix + name, [side * x, y, z], parent)
    const shoulder = joint('Shoulder', 16.43, 133.8, 0.03, chest)
    const elbow = joint('Elbow', 21.49, 106.46, -1.7, shoulder)
    const wrist = joint('Wrist', 22.98, 82.67, 5.7, elbow)
    const hand = joint('Hand', 22.96, 79.1, 6.48, wrist)
    const fingers = joint('Fingers', 22.75, 75, 6.7, hand)
    const tips = joint('Knuckles', 22.35, 72.6, 6.6, fingers)
    // The short little finger wraps the lower bend of the kettle separately.
    // Identical bind pivots preserve the existing poses when digits move together.
    const outer =
      side < 0
        ? ['Ring', 'Little'].map((name) => {
            const base = joint(name, 22.75, 75, 6.7, hand)
            return { base, end: joint(name + 'Tip', 22.35, 72.6, 6.6, base) }
          })
        : []
    const thumb = joint('Thumb', 22.38, 79.25, 8.14, hand)
    const thumbTip = side < 0 ? joint('ThumbTip', 20.2, 75.04, 10.23, thumb) : undefined
    const index = joint('Index', 22.75, 75, 6.7, hand)
    const indexTip = joint('IndexTip', 22.35, 72.6, 6.6, index)
    const indexDistal = side < 0 ? joint('IndexDistal', 22.13, 70.6, 9.4, indexTip) : undefined
    // Give the working sleeve a little play above the wrist. Keep the band
    // rigid; the fabric just above it takes up the slack.
    const sleeveEnd = side < 0 && !breeze ? g.bone(prefix + 'Cuff', elbow.at, elbow) : undefined
    const arm = ([, y]: Point) => {
      if (sleeveEnd && y < 96) return blend(sleeveEnd, elbow, (y - 88) / 8)
      return y > 128 ? blend(chest, shoulder, (139 - y) / 11) : blend(shoulder, elbow, (113 - y) / 13)
    }
    const sleeve: Section[] = [
      [82.79, 2.89, 3.4, 5.68, 23 * side],
      [86, 3.21, 3.86, 4.73, 22.82 * side],
      [90, 4.84, 5.2, 3.4, 22.64 * side],
      [99, 4.65, 4.64, 0.54, 22.05 * side],
      [106, 4.08, 4.38, -1.04, 21.5 * side],
      [110, 4.34, 4.64, -0.9, 20.9 * side],
      [121, 4.54, 4.78, -0.14, 19.23 * side],
      [128, 5.05, 5.12, 0.18, 17.86 * side],
      [133, 5.64, 5.68, 0.39, 16.55 * side],
      [136, 4.48, 4.53, 0.18, 15.5 * side],
      [137.8, 0.3, 0.3, 0.04, 14.1 * side],
    ]
    if (breeze)
      g.loft(
        dye.skin,
        arm,
        sleeve
          .slice(0, 8)
          .map(([y, w, d, z, x], i) => [
            y,
            w * (i === 0 ? 0.615 : 0.747),
            d * (i === 0 ? 0.614 : 0.746),
            z,
            x,
          ]),
        12,
        9,
      )
    g.loft(maple ? dye.silk : dye.upper, arm, breeze ? sleeve.slice(5) : sleeve, 14, breeze ? 7 : 14)
    const cuff = breeze ? 110.36 : 85
    const sleeveAt = (y: number): Section => [
      y,
      breeze ? 4.86 : 3.94,
      breeze ? 5.22 : 4.32,
      breeze ? -0.86 : 5 - (y - 85) * 0.26,
      side * (breeze ? 20.92 : 22.86),
    ]
    const [end, w, d, z, x] = sleeveAt(cuff - 2.4)
    g.loft(
      dye.cuff,
      arm,
      [[end + 0.04, w * 0.38, d * 0.39, z, x], [end, w, d, z, x], sleeveAt(cuff + 2.5)],
      14,
    )
    for (const h of [-1.73, 1.64])
      g.loft(
        dye.gold,
        arm,
        [-0.17, 0.17].map((t) => {
          const [y, w, d, z, x] = sleeveAt(cuff + h + t)
          return [y, w + 0.12, d + 0.12, z, x]
        }),
        14,
      )
    return {
      side,
      shoulder,
      elbow,
      wrist,
      hand,
      fingers,
      tips,
      index,
      indexTip,
      indexDistal,
      thumb,
      thumbTip,
      outer,
      sleeveEnd,
    }
  })
  g.outline()
  for (const {
    side,
    hand,
    wrist,
    fingers,
    tips,
    index,
    indexTip,
    indexDistal,
    thumb,
    thumbTip,
    outer,
    elbow,
    sleeveEnd,
  } of arms) {
    // Sculpt the palm in cross-section, with a separate thumb and four tapered digits.
    // Continue the skin up inside the cuff. Blend the last rings back to
    // the forearm so a bent wrist cannot pull the cuff opening apart.
    const palm = ([, y]: Point) =>
      sleeveEnd && y > 81 ? blend(wrist, elbow, (y - 81) / 4) : blend(hand, wrist, (y - 77) / 5)
    g.loft(
      dye.skin,
      palm,
      [
        [73.93, 0.001, 0.001, 6.68, 22.59 * side],
        [74.04, 1.12, 2.59, 6.65, 22.54 * side],
        [74.7, 1.54, 3.25, 6.72, 22.69 * side],
        [77.3, 1.68, 3.29, 6.91, 22.84 * side],
        [80.6, 1.64, 2.42, 6.2, 22.91 * side],
        sleeveEnd ? [86.1, 2.08, 2.48, 4.63, 22.78 * side] : [84.2, 2.1, 2.44, 5.23, 23 * side],
      ],
      12,
      9,
    )
    for (let i = 0; i < 4; i++) {
      const z = 9.06 - i * 1.48,
        h = [6.48, 7.17, 6.61, 5.21][i],
        w = [0.77, 0.8, 0.77, 0.65][i]
      const x = side * (22.68 - i * 0.055)
      const tip = 74.95 - h
      const finger: Section[] = [
        [tip, 0.005, 0.005, z + 0.49 - 0.24 * i, x - side * (i ? 0.99 : 0.21)],
        [tip + 0.35, w * 0.66, w * 0.72, z + 0.43 - 0.22 * i, x - side * (i ? 0.89 : 0.21)],
        [tip + h * 0.35, w * 0.79, w * 0.81, z + 0.33 - 0.16 * i, x - 0.57 * side],
        [72.63, w * 0.93, w * 0.94, z + 0.12 - 0.06 * i, x - 0.23 * side],
        [74.6, w, w, z, x],
        [75.29, 0.44, 0.45, z, x],
      ]
      g.loft(
        dye.skin,
        ([, y]) => {
          if (!i && indexDistal && y < 71.5) return blend(indexDistal, indexTip, (y - 69.85) / 1.65)
          const base = i ? (outer[i - 2]?.base ?? fingers) : index,
            end = i ? (outer[i - 2]?.end ?? tips) : indexTip
          return y > 73.5 ? blend(base, hand, (y - 74) / 1.37) : blend(end, base, (y - 71.6) / 1.87)
        },
        finger,
        9,
        9,
      )
    }
    g.cord(
      dye.skin,
      thumbTip
        ? (_, __, v) => {
            const t = clamp((v - 0.42) / 0.22)
            return blend(thumb, thumbTip, t * t * (3 - 2 * t))
          }
        : thumb,
      [
        [side * 22.38, 79.25, 8.14],
        [side * 21.44, 77.2, 9.06],
        [side * 20.2, 75.04, 10.23],
        [side * 19.96, 73.57, 10.42],
        [side * 20.04, 73.2, 10.39],
      ],
      (t) => Math.max(0.04, 1.23 - t * 0.58 - 6.7 * Math.max(0, t - 0.9)),
      7,
      8,
    )
    // Tailored tights and instep, then low-heeled shoes with a raised vamp.
    const offset = side > 0 ? 1.65 : -2.06
    const leg = g.bone(side > 0 ? 'LeftLeg' : 'RightLeg', [side * 8.44, 91, 0], hip)
    const knee = g.bone(side > 0 ? 'LeftKnee' : 'RightKnee', [side * 8.03, 48, 1], leg)
    const ankle = g.bone(side > 0 ? 'LeftAnkle' : 'RightAnkle', [side * 8.68, 9, offset], knee)
    g.loft(
      dye.tights,
      ([, y]) => blend(knee, leg, (y - 45) / 8),
      [
        [6, 3.23, 3.37, offset, side * 8.68],
        [12, 3, 3.32, offset, side * 8.63],
        [21, 3.87, 4.11, offset - 1, side * 8.93],
        [32, 5.1, 5.31, offset - 1.24, side * 9.16],
        [40, 4.89, 5.05, offset - 0.34, side * 8.89],
        [47, 4.62, 4.7, offset + 0.7, side * 8.23],
        [52, 5.11, 5.4, offset + 1.1, side * 8.18],
        [62, 6.46, 6.84, offset + 0.6, side * 8.28],
        [76, 7.82, 8, offset, side * 8.46],
        [87, 8.36, 8.54, 0, side * 8.4],
      ],
      12,
      13,
    )
    g.loft(
      dye.boot,
      ankle,
      [
        [0.1, 4.09, 10, offset + 5, side * 9],
        [1.36, 4.66, 10.92, offset + 5.28, side * 9],
        [3.29, 4.45, 10.77, offset + 5.19, side * 9],
        [5.11, 4.21, 9.16, offset + 3.95, side * 9],
        [7.77, 3.96, 4.53, offset + 0.04, side * 8.7],
        [10.86, 3.51, 3.93, offset, side * 8.64],
      ],
      14,
      8,
    )
    g.loft(
      dye.gold,
      ankle,
      [
        [9.96, 3.7, 4.19, offset, side * 8.64],
        [10.55, 3.69, 4.12, offset, side * 8.64],
      ],
      14,
    )
  }
  // Belt with two lines of gilt thread.
  g.loft(
    dye.blue,
    torso,
    [
      [98.9, 15.38, 10.67],
      [101, 14.59, 10.23],
      [105, 13.05, 9.1, 0.06],
      [107.22, 12.78, 8.73, 0.2],
    ],
    24,
  )
  for (const y of [100.8, 105.86]) {
    const s = y < 103 ? 1 : 0
    g.loft(
      dye.gold,
      torso,
      [
        [y, 13.1 + s * 1.74, 9.31 + s * 1.24, 0.14],
        [y + 0.39, 13.08 + s * 1.74, 9.29 + s * 1.24, 0.14],
      ],
      24,
    )
  }
  gem(g, spine, [0, 103.51, 10.01], 2.16, 3.27)
  // Outer panels descend from the back of the belt to either side of the dress.
  for (const side of [-1, 1]) {
    const wrap = (u: number, v: number): Point => {
      const a = side * lerp(0.42 + 0.54 * v, 2.54, side > 0 ? u : 1 - u)
      const p = panel(a, 0.049 + 0.908 * v, 0.83 * (1 - v * v))
      p[1] += (breeze ? 4 : maple ? 3 : 5) * (1 - v) * (1 + Math.sin(3 * a)) + 0.06
      return p
    }
    g.surface(maple ? dye.silk : dye.silkEdge, skirt, 18, 7, wrap, false)
    g.surface(
      dye.gold,
      skirt,
      1,
      17,
      (u, v) => {
        const p = wrap(side > 0 ? u * 0.008 : 1 - (1 - u) * 0.008, v)
        return [p[0] + 0.158 * side, p[1], p[2] + 0.129]
      },
      false,
    )
    // Split sailor collar, precise bias piping and a crossed ribbon.
    const a = (x: number, y: number, z: number): Point => [side * x, y, z]
    const vNeck = [
      a(0.09, 126.72, 13.29),
      a(5.3, 131.1, 11.66),
      a(7.32, 135.54, 7.27),
      a(6.06, 138.02, 3.47),
      a(5.96, 138.36, -1.14),
    ]
    const edge = [
      a(0.14, 122.44, 13.33),
      a(7, 125.55, 12.74),
      a(12.43, 130.44, 8.86),
      a(13.32, 135.67, 5.64),
      a(12.6, 137.28, -1.59),
    ]
    g.surface(
      dye.trim,
      chest,
      16,
      5,
      (u, v) => {
        const t = side > 0 ? u : 1 - u
        const a = curvePoint(edge, t),
          b = curvePoint(vNeck, t)
        return [
          lerp(a[0], b[0], v),
          lerp(a[1], b[1], v),
          lerp(a[2], b[2], v) + 0.43 * Math.sin(v * Math.PI),
        ]
      },
      false,
    )
    g.cord(dye.gold, chest, edge, 0.105, 14, 5)
    g.cord(
      dye.gold,
      chest,
      [a(0.05, 127.63, 13.21), a(3.71, 130.41, 11.63), a(6.12, 135.1, 6.78), a(4.58, 139.29, 1.4)],
      0.127,
      10,
      4,
    )
    g.surface(
      dye.silk,
      chest,
      4,
      9,
      (u, v) => {
        const t = side > 0 ? u : 1 - u
        const w = 1.58 + 1.05 * (1 - v)
        return a(
          1.4 + (1 - v) * 3.23 + (t - 0.5) * w,
          112.5 + 12.3 * v + 2.3 * t * (1 - v),
          11.25 + 2.65 * Math.sin(v * 2.07) + 0.4 * Math.sin(t * 4.3),
        )
      },
      false,
    )
  }
  // Pearl collar, a hand-cut compass brooch and brass double buttons.
  g.loft(
    dye.blue,
    neck,
    [
      [138.72, 5.96, 4.87, -0.4],
      [140.91, 4.98, 4.44, -0.38],
      [141.31, 4.91, 4.41, -0.4],
    ],
    20,
  )
  g.loft(
    dye.gold,
    neck,
    [
      [140.61, 5.24, 4.66, -0.38],
      [140.88, 5.19, 4.59, -0.38],
    ],
    20,
  )
  gem(g, neck, [0, 139.42, 4.48], 0.87, 1.56)
  gem(g, chest, [0, 125.81, 14.07], 2.23, 3.53)
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4
    const end = i % 2 === 0 ? 3.46 : 2.8
    const p = (r: number): Point => [r * Math.cos(a), 125.81 + r * Math.sin(a), 14.05 - 0.107 * r]
    g.cord(dye.gold, chest, [p(1.12), p(end)], (t) => 0.36 * (1 - t) + 0.035, 2, 4)
  }
  for (const y of [110, 114.4, 118.8]) {
    const z = y === 110 ? 9.09 : y === 114.4 ? 10.27 : 11.84
    g.loft(
      dye.gold,
      torso,
      [
        [y - 0.44, 0.09, 0.04, z - 0.15],
        [y, 0.38, 0.38, z - 0.15],
        [y + 0.43, 0.05, 0.04, z - 0.15],
      ],
      8,
    )
  }
  ornaments(g, head)
  return { g, hip, spine, chest, neck, head, hair, ends, drape, train, arms }
}

function curvePoint(row: Point[], t: number): Point {
  return curve(row, t)
}
export type Rig = ReturnType<typeof tailor>
