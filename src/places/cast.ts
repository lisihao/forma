import { group, solid, type Material, type Solid, type Vec } from './solid'

/** A hand-made figure in metres, standing at the origin and looking towards +Z. */
export function cast(
  style: 'potter' | 'reader',
  pose: {
    wave?: number
    blink?: number
    talk?: number
    turn?: number
    step?: number
    apron?: number
  } = {},
): Solid[] {
  const finite = (v: number | undefined, fallback = 0) => (Number.isFinite(v) ? v! : fallback)
  const unit = (v: number | undefined) => Math.max(0, Math.min(1, finite(v)))
  const wave = unit(pose.wave),
    blink = unit(pose.blink),
    talk = unit(pose.talk)
  const turn = Math.max(-1.1, Math.min(1.1, finite(pose.turn)))
  const step = finite(pose.step),
    apron = (Math.round(finite(pose.apron, 0x9d6a51)) >>> 0) & 0xffffff
  const potter = style === 'potter',
    parts: Solid[] = []
  const skin = potter ? 0xc58f70 : 0xb8876d,
    lightSkin = potter ? 0xd8a486 : 0xca9980
  const hair = potter ? 0x25221f : 0x34312e,
    cloth = potter ? 0xe8dfce : 0x445a56
  const trousers = potter ? 0x5e625b : 0x494943,
    shoe = potter ? 0x55483e : 0x3f3935
  const add = (
    shape: Solid['shape'],
    at: Vec,
    size: Vec,
    color: number,
    material: Material,
    rot?: Vec,
    round?: number,
  ) => parts.push(solid(shape, at, size, color, material, rot, round))
  const oval = (at: Vec, size: Vec, color: number, material: Material, rot?: Vec) =>
    add('oval', at, size, color, material, rot)
  // Smooth segments overlap their joints, retaining a continuous silhouette during motion.
  const limb = (a: Vec, b: Vec, width: number, depth: number, color: number, material: Material) => {
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      dz = b[2] - a[2]
    const len = Math.hypot(dx, dy, dz)
    oval(
      [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
      [width, len + width * 0.45, depth],
      color,
      material,
      [Math.atan2(dz, dy), 0, -Math.atan2(dx, Math.hypot(dy, dz))],
    )
  }
  // Legs and soles remain on the floor while the knees and shoes move in depth.
  for (const side of [-1, 1]) {
    const stride = Math.sin(step) * side * 0.075
    const hip: Vec = [side * 0.105, 0.82, 0],
      knee: Vec = [side * 0.105, 0.48, stride * 0.55],
      ankle: Vec = [side * 0.105, 0.12, stride]
    limb(hip, knee, 0.155, 0.19, trousers, 'cloth')
    limb(knee, ankle, 0.13, 0.15, trousers, 'cloth')
    oval([side * 0.105, 0.055, stride + 0.055], [0.16, 0.11, 0.28], shoe, 'leather')
    oval([side * 0.105, 0.025, stride + 0.06], [0.162, 0.05, 0.282], 0x302e2b, 'leather')
    // Discrete welt stitching reads as a seam, not independent floating dots.
    for (let j = -2; j <= 2; j++)
      oval([side * 0.105 + j * 0.023, 0.057, stride + 0.181], [0.012, 0.006, 0.007], 0x968476, 'cloth')
  }
  // Tunic and hips intersect softly; the shoulder cap supports each sleeve.
  oval([0, 0.88, 0], [0.38, 0.35, 0.25], trousers, 'cloth')
  oval([0, 1.14, 0], [potter ? 0.43 : 0.46, 0.56, 0.28], cloth, 'cloth')
  oval([0, 1.365, 0], [0.39, 0.17, 0.26], cloth, 'cloth')
  oval([0, 1.438, 0.005], [0.12, 0.15, 0.12], skin, 'skin')
  if (potter) {
    // Apron lies over the shirt and wraps around the body at waist level.
    oval([0, 1.02, 0.132], [0.34, 0.55, 0.055], apron, 'cloth')
    oval([0, 1.255, 0.146], [0.24, 0.22, 0.035], apron, 'cloth')
    for (const side of [-1, 1]) {
      limb([side * 0.11, 1.28, 0.147], [side * 0.15, 1.4, 0.042], 0.025, 0.018, apron, 'cloth')
      limb([side * 0.16, 1.07, 0.11], [side * 0.2, 1.07, -0.09], 0.025, 0.025, apron, 'cloth')
    }
    oval([0, 0.985, 0.164], [0.2, 0.14, 0.014], 0x855b47, 'cloth')
    for (let j = -3; j <= 3; j++)
      oval([j * 0.023, 1.045, 0.173], [0.009, 0.004, 0.004], 0xd1b4a0, 'cloth')
    // Tied apron strings at the back.
    limb([0, 1.07, -0.14], [-0.08, 1.015, -0.15], 0.016, 0.014, apron, 'cloth')
    limb([0, 1.07, -0.14], [0.075, 1.01, -0.15], 0.016, 0.014, apron, 'cloth')
  } else {
    // Layered knit collar and narrow ribbing on the sweater.
    oval([0, 1.37, 0.035], [0.19, 0.075, 0.18], 0xd7c8af, 'cloth')
    oval([0, 1.378, 0.044], [0.12, 0.062, 0.16], skin, 'skin')
    for (let j = -5; j <= 5; j++)
      oval([j * 0.028, 0.932, 0.128], [0.009, 0.075, 0.012], 0x61736a, 'cloth')
  }
  // Sleeves, articulated elbows, palms and individually tapered fingers.
  for (const side of [-1, 1]) {
    const shoulder: Vec = [side * 0.235, 1.315, 0]
    let elbow: Vec = [side * 0.285, 1.09, 0.025],
      wrist: Vec = [side * 0.29, 0.91, 0.065]
    if (side === 1) {
      elbow = [0.285 + 0.045 * wave, 1.09 + 0.145 * wave, 0.025 + 0.025 * wave]
      wrist = [0.29 + 0.075 * wave, 0.91 + 0.43 * wave, 0.065 + 0.03 * wave]
    }
    oval(shoulder, [0.17, 0.2, 0.22], cloth, 'cloth')
    limb(shoulder, elbow, 0.155, 0.17, cloth, 'cloth')
    limb(elbow, wrist, 0.12, 0.135, cloth, 'cloth')
    oval(wrist, [0.12, 0.08, 0.13], potter ? 0xd5cdbd : 0x3b504c, 'cloth')
    const angle = side === 1 ? wave * 1.8 : 0,
      c = Math.cos(angle),
      s = Math.sin(angle)
    const point = (x: number, y: number, z: number): Vec => [
      wrist[0] + x * c - y * s,
      wrist[1] + x * s + y * c,
      wrist[2] + z,
    ]
    const palm = point(0, -0.047, 0.008)
    oval(palm, [0.105, 0.13, 0.045], skin, 'skin', [0, 0, angle])
    for (let j = 0; j < 4; j++) {
      const x = (j - 1.5) * 0.021,
        length = [0.048, 0.06, 0.057, 0.045][j]!
      limb(point(x, -0.092, 0.008), point(x, -0.092 - length, 0.008), 0.019, 0.022, lightSkin, 'skin')
    }
    limb(
      point(-side * 0.044, -0.035, 0.012),
      point(-side * 0.075, -0.084, 0.025),
      0.026,
      0.026,
      skin,
      'skin',
    )
  }
  // Head details are composed locally, then yawed together about the neck.
  const head: Solid[] = []
  const h = (
    shape: Solid['shape'],
    at: Vec,
    size: Vec,
    color: number,
    material: Material,
    rot?: Vec,
    round?: number,
  ) => head.push(solid(shape, at, size, color, material, rot, round))
  const ho = (at: Vec, size: Vec, color: number, material: Material, rot?: Vec) =>
    h('oval', at, size, color, material, rot)
  const headY = 1.57
  ho([0, 0, 0], [0.218, 0.275, 0.195], skin, 'skin')
  ho([0, -0.087, 0.025], [0.155, 0.1, 0.16], skin, 'skin')
  // Hair shell is behind the face, with a cap and parted locks following the forehead.
  ho([0, 0.018, -0.046], [0.23, 0.27, 0.16], hair, 'hair')
  ho([0, 0.112, -0.002], [0.222, 0.09, 0.185], hair, 'hair')
  // Subtle swept strands remain embedded in the hair cap.
  for (let j = -3; j <= 3; j++)
    ho([j * 0.027, 0.145, -0.005], [0.012, 0.008, 0.115], potter ? 0x39312b : 0x48423b, 'hair', [
      0,
      j * 0.055,
      0,
    ])
  for (const side of [-1, 1]) {
    ho([side * 0.104, 0.005, -0.002], [0.044, 0.118, 0.072], skin, 'skin')
    ho([side * 0.116, 0.006, 0.016], [0.018, 0.065, 0.025], 0xa96f59, 'skin')
    ho([side * 0.078, 0.07, 0.055], [0.068, 0.12, 0.073], hair, 'hair', [0, 0, side * 0.2])
    ho([side * 0.058, -0.012, 0.088], [0.071, 0.038, 0.026], lightSkin, 'skin')
    // Narrow lid stays attached to the face; the iris collapses as it blinks.
    ho([side * 0.046, 0.027, 0.094], [0.048, 0.021 * (1 - blink) + 0.004, 0.012], 0xeee5d6, 'skin')
    ho([side * 0.046, 0.027, 0.101], [0.016, 0.018 * (1 - blink) + 0.003, 0.006], 0x332a25, 'ink')
    ho([side * 0.046, 0.044, 0.096], [0.052, 0.008, 0.009], hair, 'hair', [0, 0, side * 0.12])
    ho([side * 0.046, 0.065, 0.084], [0.058, 0.012, 0.012], hair, 'hair', [0, 0, side * 0.13])
  }
  ho([0, -0.005, 0.103], [0.033, 0.055, 0.035], lightSkin, 'skin')
  ho([0, -0.032, 0.118], [0.038, 0.018, 0.022], skin, 'skin')
  // Tiny corners and lip surfaces express a natural slight smile; talk opens the mouth.
  ho([0, -0.064, 0.101], [0.053, 0.009 + talk * 0.022, 0.012], 0x814d46, 'skin')
  ho([0, -0.071 - talk * 0.006, 0.099], [0.045, 0.009, 0.011], 0xc48276, 'skin')
  for (const side of [-1, 1]) ho([side * 0.027, -0.061, 0.098], [0.01, 0.009, 0.008], 0x925f50, 'skin')
  if (potter) {
    ho([0, 0.08, -0.118], [0.15, 0.15, 0.14], hair, 'hair')
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4
      ho(
        [Math.cos(a) * 0.052, 0.08 + Math.sin(a) * 0.052, -0.182],
        [0.035, 0.035, 0.025],
        0x38312b,
        'hair',
      )
    }
    for (const side of [-1, 1])
      ho([side * 0.092, -0.027, 0.027], [0.014, 0.014, 0.014], 0xc7a266, 'brass')
  } else {
    // Fine glasses: four small segments on each lens, bridge and side arms.
    for (const side of [-1, 1]) {
      for (const dy of [-1, 1])
        h(
          'box',
          [side * 0.046, 0.028 + dy * 0.022, 0.109],
          [0.056, 0.004, 0.004],
          0x3c3831,
          'brass',
          undefined,
          0.002,
        )
      for (const dx of [-1, 1])
        h(
          'box',
          [side * 0.046 + dx * 0.028, 0.028, 0.109],
          [0.004, 0.044, 0.004],
          0x3c3831,
          'brass',
          undefined,
          0.002,
        )
      h(
        'box',
        [side * 0.089, 0.03, 0.073],
        [0.035, 0.004, 0.065],
        0x3c3831,
        'brass',
        [0, side * 0.45, 0],
        0.002,
      )
    }
    h('box', [0, 0.03, 0.11], [0.037, 0.004, 0.004], 0x3c3831, 'brass', undefined, 0.002)
    for (let j = -2; j <= 2; j++)
      ho([j * 0.032, 0.122, 0.015], [0.035, 0.024, 0.085], hair, 'hair', [0, 0, j * 0.06])
  }
  parts.push(...group(head, [0, headY, 0], turn))
  return parts
}
