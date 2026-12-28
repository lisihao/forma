import { blend, clamp, curve, dye, lerp, tau, type Joint, type Pattern, type Point } from './form'

export const eyes = 155
export function portrait(g: Pattern, head: Joint, hair: Joint, ends: Joint) {
  // Cross sections are measured at eye level, in cm: y, temple, occiput, profile.
  const sections = [
    [-9.85, 0.04, 6.36, 6.4],
    [-9.58, 1.54, 4.5, 7.27],
    [-8.92, 3.34, 1.6, 7.69],
    [-8.15, 4.8, -1, 7.88],
    [-6.82, 6.52, -4.9, 8.14],
    [-5.15, 8, -8, 8.61],
    [-3.34, 9.03, -9.86, 8.83],
    [-1.55, 9.52, -10.71, 8.88],
    [0, 9.63, -11.12, 8.72],
    [2.4, 9.85, -11.53, 9.05],
    [5.5, 9.78, -11.42, 9.17],
    [8.4, 9.07, -10.55, 8.57],
    [10.6, 7.23, -8.43, 6.86],
    [12.7, 4.39, -5.84, 4.16],
    [13.78, 0.02, -1, -0.96],
  ]
  g.surface(dye.face, head, 48, 40, (u, v) => {
    const phi = (u - 0.5) * tau
    const a = phi - 0.46 * Math.sin(phi) - 0.117 * Math.sin(phi * 2)
    // Concentrate latitude samples on the concave nose bridge and rolled lip.
    const station =
      v < 0.25 ? v * 0.94 : v < 0.64 ? 0.235 + (v - 0.25) * 0.57 : 0.4573 + (v - 0.64) * (0.5427 / 0.36)
    const [y, w, back, front] = curve(sections, station)
    const x = Math.sin(a) * w
    const f = Math.cos(a),
      mid = lerp(back, front, 0.45)
    const sp = (x: number) => Math.exp(-x * x)
    // A flatter cheek plane makes the far eye wrap naturally in three-quarter views.
    const shape = f < 0 ? mid + (mid - back) * f : mid + (front - mid) * f * (1 + 0.315 * (1 - f * f))
    const nose =
      (0.89 * sp((y + 3.24) / 0.835) * sp(x / 0.92) +
        0.61 * sp((y + 2.18) / 1.83) * sp(x / 1.03) +
        0.36 * sp((y + 5.96) / 0.67) * sp(x / 1.77) -
        0.08 * sp((y + 6.83) / 0.47) * sp(x / 1.89)) *
      clamp(f)
    return [x, y + eyes, shape + nose]
  })
  for (const side of [-1, 1]) {
    const ear = (
      y: number,
      w: number,
      d: number,
      z: number,
      x: number,
    ): [number, number, number, number, number] => [eyes + y, w, d, z, side * x]
    g.loft(
      dye.ear,
      head,
      [
        ear(-4.25, 0.18, 0.2, 0.12, 9.05),
        ear(-3.55, 0.75, 0.84, -0.2, 9.4),
        ear(-1.8, 0.98, 1.28, -0.25, 9.71),
        ear(-0.32, 0.7, 0.88, -0.31, 9.8),
        ear(0.05, 0.08, 0.1, -0.5, 9.66),
      ],
      10,
      7,
    )
  }
  g.surface(dye.cap, head, 32, 11, (u, v) => {
    const a = (u - 0.5) * tau
    const lat = lerp(-0.76 + 1.17 * clamp((Math.cos(a) + 0.26) / 1.16), Math.PI / 2 - 0.002, v)
    const r = Math.cos(lat)
    return [
      11.58 * Math.sin(a) * r,
      eyes + 1.85 + 13.68 * Math.sin(lat),
      -1.08 + 11.72 * Math.cos(a) * r,
    ]
  })
  type Lock = [x: number, y: number, z: number, width: number, thickness: number, angle: number]
  let count = 0
  // Tilt is the angle of the width axis across the scalp. Strands overlap at the part,
  // then separate into leaf-shaped tips. Only the free length follows the springs.
  const lock = (path: Lock[], side = 1, steps = 13, ribs = 8, fine = false, back = false) => {
    const seed = ++count * 0.75487766
    g.surface(
      back ? dye.curtain : fine ? dye.strand : dye.hair,
      ([, y]) =>
        y > 148
          ? head
          : y > 124
            ? blend(head, hair, (148 - y) / (back ? 22 : 11))
            : blend(hair, ends, (124 - y) / 25),
      ribs,
      steps,
      (u, v) => {
        const [x, y, z, w, d, tilt] = curve(path, 1 - v)
        const a = (u - 0.5) * tau,
          b = side * tilt
        const root = clamp((1 - v) * steps * 0.88)
        const s = Math.sin(a) * Math.max(0.009, w * root),
          c = Math.cos(a) * Math.max(0.009, d * root)
        // Roll each strip over the crown. Near the part, lift its tips along
        // the skull normal so the radial parting has no exposed horizontal shelves.
        const roof = clamp((y - 5.5) / 9.8)
        const rise = -0.042 * s * s * roof - 0.49 * roof * (1 - root)
        return [
          side * x + s * Math.cos(b) + c * Math.sin(b),
          eyes + y + rise,
          z + c * Math.cos(b) - s * Math.sin(b),
        ]
      },
      true,
      seed,
    )
  }
  // The back curtain is a fan. Its inner edge clears the neck and lies along the shoulder blades.
  for (let i = -5; i <= 5; i++) {
    const a = i * 0.277,
      s = Math.sin(a),
      c = Math.cos(a),
      phase = Math.sin(3.7 * i + 0.13)
    const strand = (y: number, r: number, z: number, w: number, d: number, x = 0): Lock => [
      r * s + x,
      y,
      z - r * c,
      w,
      d,
      -a,
    ]
    lock(
      [
        strand(13.51, 4.46, -1.6, 2.9, 1.5),
        strand(9.8, 8.65, -1.12, 3.35, 1.5),
        strand(1, 11.4, -1.05, 3.43, 1.95),
        strand(-11, 11.24, -2.04, 3.32, 1.69),
        strand(-23, 13.4, -5, 3.62, 1.6, phase * 0.58),
        strand(-36, 15.3, -5.4, 3.62, 1.35, phase * 1.21),
        strand(-47 + phase * 3, 17, -4, 2.56, 1.1, phase * 2.65),
        strand(-54 + phase * 3, 16, -4, 0.92, 0.65, phase * 3.4),
        strand(-59 + phase * 4, 14, -5, 0.015, 0.02, phase * 4.3),
      ],
      1,
      16,
      7,
      false,
      true,
    )
  }
  // Long temple tresses, short framing wisps, and a pair of finer flyaways.
  for (const side of [-1, 1]) {
    lock(
      [
        [2.3, 14.7, 2.25, 2.7, 1, 0.5],
        [7.28, 10.72, 3.6, 3.61, 1.61, 1.07],
        [10.7, 3.7, 1.2, 3.62, 1.41, 1.36],
        [11.11, -4, 1.1, 2.78, 1.13, 1.35],
        [11.47, -11, 2.55, 2.13, 1.07, 1],
        [11.76, -18, 7.83, 2.28, 0.97, 0.75],
        [11.96, -25, 11.26, 2.23, 0.94, 0.37],
        [11.25, -35, 12.2, 1.93, 0.87, 0.22],
        [11, -42, 12.25, 0.91, 0.53, 0.13],
        [12.72, -47, 9.6, 0.02, 0.02, -0.38],
      ],
      side,
      19,
    )
    lock(
      [
        [1.54, 14.58, 3.2, 1.18, 1, 0.32],
        [6.26, 10.53, 6.94, 3.01, 1.21, 0.72],
        [9.15, 4.83, 5.71, 2.37, 1.19, 1.03],
        [9.76, -1.74, 3.42, 1.75, 0.82, 1.07],
        [9.62, -6.35, 3.2, 1.31, 0.68, 0.92],
        [9.27, -11.55, 3.72, 0.81, 0.47, 0.27],
        [7.75, -15.31, 5.14, 0.01, 0.01, -0.35],
      ],
      side,
      16,
    )
    lock(
      [
        [8.15, 8.02, 6.13, 0.62, 0.22, 0.52],
        [9.06, 5, 6.68, 0.63, 0.28, 0.85],
        [9.55, -1.5, 4.1, 0.51, 0.34, 0.8],
        [10.43, -5.66, 3.88, 0.43, 0.26, 0.49],
        [10.56, -10.52, 3.53, 0.02, 0.014, 0.23],
      ],
      side,
      11,
      5,
      true,
    )
    lock(
      [
        [10, 5.72, 1, 0.64, 0.55, 1],
        [11.51, 1.6, 2.72, 0.56, 0.46, 1],
        [11.3, -6, 3.58, 0.38, 0.28, 0.9],
        [13.1, -14.13, 5.53, 0.28, 0.18, 0.76],
        [14.74, -20, 8.97, 0.19, 0.17, 0.62],
        [14.42, -27, 9.5, 0.01, 0.01, 0.2],
      ],
      side,
      15,
      5,
      true,
    )
  }
  // Two fine locks continue the long curve down the side of the face.
  for (const side of [-1, 1]) {
    lock(
      [
        [9.25, 6.34, 5.28, 0.28, 0.17, 1.1],
        [9.75, 1.77, 5.25, 0.35, 0.21, 0.78],
        [10.16, -4.3, 3.65, 0.27, 0.18, 0.8],
        [9.77, -10.53, 3.35, 0.18, 0.13, 0.8],
        [10.21, -13.19, 4.25, 0.05, 0.02, 0.59],
      ],
      side,
      12,
      4,
      true,
    )
  }
  // Flicks by the ears soften the cheek silhouette at close range.
  for (const side of [-1, 1]) {
    lock(
      [
        [9.51, 4.55, 4.76, 0.39, 0.36, 0.98],
        [9.71, 0.3, 4.49, 0.5, 0.35, 0.71],
        [8.81, -4.4, 4.24, 0.49, 0.32, 0.5],
        [8.05, -7.3, 4.12, 0.26, 0.2, 0.53],
        [8.72, -10.36, 3.73, 0.01, 0.01, 0.34],
      ],
      side,
      10,
      5,
      true,
    )
  }
  // Asymmetric fringe, opening over the right eyebrow.
  lock(
    [
      [-1, 15.21, 1.07, 1.6, 0.98, 0],
      [-1.9, 12.4, 6.12, 3.65, 1.32, -0.05],
      [-1.4, 8.8, 9.27, 3.98, 1.17, -0.2],
      [-1.63, 5.7, 10.24, 3.34, 0.91, -0.22],
      [-2.73, 3.43, 10.02, 2.29, 0.56, -0.12],
      [-4.98, 1.77, 9.12, 0.04, 0.03, -0.24],
    ],
    1,
    16,
  )
  lock(
    [
      [0.44, 15.2, 1.63, 1.46, 1.12, 0.03],
      [2.2, 12.28, 6.31, 3.44, 1.31, 0.2],
      [3.92, 8.68, 8.96, 3.62, 1.33, 0.34],
      [5.13, 5.58, 9.19, 2.53, 0.82, 0.56],
      [6.57, 3.5, 8.5, 1.46, 0.5, 0.7],
      [8.08, 0.77, 5.98, 0.02, 0.03, 0.77],
    ],
    1,
    16,
  )
  lock(
    [
      [-2.42, 13.34, 4.55, 1.21, 1.14, -0.2],
      [-4.66, 10.8, 7.27, 2.85, 1.11, -0.48],
      [-5.68, 7.81, 8.53, 2.6, 1, -0.61],
      [-6.65, 4.67, 8.59, 1.91, 0.73, -0.67],
      [-7.62, 1.86, 7.24, 0.74, 0.46, -0.71],
      [-8.16, -0.56, 5.08, 0.02, 0.03, -0.8],
    ],
    1,
    14,
  )
  lock(
    [
      [0.15, 13.3, 5, 0.88, 0.55, 0.15],
      [0.78, 10.47, 8.02, 1.28, 0.71, 0.13],
      [1.05, 7.35, 10.32, 1.54, 0.71, 0.15],
      [0.6, 4.33, 10.63, 1.29, 0.72, 0.13],
      [-0.25, 2, 10.08, 0.77, 0.46, 0.08],
      [-1.28, -0.08, 9.56, 0.015, 0.01, -0.15],
    ],
    1,
    16,
  )
  lock(
    [
      [1, 10.6, 7.78, 0.28, 0.27, 0.3],
      [1.94, 7.2, 10.41, 0.46, 0.32, 0.25],
      [3.34, 4.86, 10.44, 0.37, 0.29, 0.38],
      [4.38, 3.52, 10.13, 0.22, 0.19, 0.24],
      [5.38, 2.09, 9.49, 0.013, 0.02, 0.23],
    ],
    1,
    10,
    5,
    true,
  )
  lock(
    [
      [-1.4, 8.71, 10.05, 0.36, 0.31, -0.15],
      [-1.31, 6.46, 11.03, 0.4, 0.28, -0.3],
      [-2.3, 4, 10.84, 0.26, 0.22, -0.27],
      [-4.86, 2.66, 9.99, 0.17, 0.14, -0.27],
      [-5.67, 2.06, 9.42, 0.016, 0.012, -0.46],
    ],
    1,
    10,
    5,
    true,
  )
}

export function ornaments(g: Pattern, head: Joint) {
  // Gold hairpins with a four-point compass and a drop of sea glass.
  for (const side of [-1, 1]) {
    const x = side * 9.38
    g.cord(
      dye.gold,
      head,
      [
        [x, eyes - 3.41, 1.37],
        [x + 0.2 * side, eyes - 5.84, 2.35],
        [x + 0.27 * side, eyes - 7.02, 2.8],
      ],
      0.103,
      5,
    )
    gem(g, head, [x + 0.27 * side, eyes - 7.36, 2.84], 0.52, 1.23)
  }
  for (const h of [0, 1.05])
    g.cord(
      dye.gold,
      head,
      [
        [6.49, eyes + 5.21 + h, 9.74],
        [8.33, eyes + 5.73 + h, 8.53],
        [9.48, eyes + 6.06 + h, 7.32],
      ],
      0.13,
      6,
    )
  gem(g, head, [8.72, eyes + 6.32, 8.75], 0.86, 1.39)
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + 0.3
    const pt = (t: number): Point => [
      8.72 + Math.sin(a) * t,
      eyes + 6.32 + Math.cos(a) * t,
      8.74 - Math.sin(a) * t * 0.7,
    ]
    g.cord(dye.gold, head, [pt(0.25), pt(i % 2 ? 1.6 : 2.31)], (t) => 0.28 * (1 - t) + 0.015, 3, 4)
  }
}
export function gem(g: Pattern, joint: Joint, [x, y, z]: Point, w: number, h: number) {
  g.loft(
    dye.gold,
    joint,
    [
      [y - h, 0.015, 0.02, z, x],
      [y, w * 1.21, 0.58 * w, z, x],
      [y + h, 0.015, 0.02, z, x],
    ],
    6,
  )
  g.loft(
    dye.gem,
    joint,
    [
      [y - h * 0.8, 0.015, 0.02, z + 0.24 * w, x],
      [y, w * 0.79, 0.67 * w, z + 0.26 * w, x],
      [y + h * 0.81, 0.015, 0.02, z + 0.24 * w, x],
    ],
    6,
  )
}
