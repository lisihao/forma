/** Metres, right-handed. +Y up, +Z towards the visitor. Camera looks along -Z.
 * Dimensions are full extents; rotations [pitch, yaw, roll] in radians apply
 * roll about Z, then pitch about X, then yaw about Y (Ry Rx Rz). */
export type Vec = [number, number, number]
export type Material =
  | 'matte'
  | 'wood'
  | 'stone'
  | 'paper'
  | 'cloth'
  | 'brass'
  | 'glaze'
  | 'clay'
  | 'leaves'
  | 'skin'
  | 'hair'
  | 'light'
  | 'leather'
  | 'ink'
  | 'floor'
  | 'plaster'
  | 'steel'
  | 'woven'
export type Shape = 'box' | 'oval' | 'tube' | 'capsule' | 'ring' | 'vessel'
export type Solid = {
  shape: Shape
  at: Vec
  size: Vec
  color: number
  material: Material
  rot?: Vec
  /** Box/tube edge radius. Ring: centreline major radius = size.x/2 - size.y/2. */
  round?: number
  /** Optional 0..1 material variation and stable surface details. */
  detail?: number
  /** Optional SDF profile, [base, belly, lip, waistHeight, wall] in local metres except waistHeight 0..1. */
  profile?: [number, number, number, number, number]
  /** A nonempty asset key maps the front (+Z face) of a box to a texture. */
  print?: string
  /** Set by the host during scene assembly. */
  owner?: string
  /** Thin decoration / open backdrops may opt out of shadow casting. */
  noShadow?: boolean
  /** Analytic contact proxy of an independently skinned character. */
  shadowOnly?: boolean
}
export type Palette = 'coast' | 'grove' | 'dusk'
export type LayoutKind = 'pavilion' | 'loft' | 'court'
export type Pose = { at: Vec; yaw: number }
export type FloorBlock = { x: number; z: number; w: number; d: number; yaw?: number }
export type Surface = { key: string; at: Vec; w: number; d: number; yaw: number; label: string }
export type SetDesign = {
  parts: Solid[]
  surfaces: Surface[]
  blocks: FloorBlock[]
  bounds: { x0: number; x1: number; z0: number; z1: number }
  actorSpots: Pose[]
  home: { at: Vec; look: Vec; fov: number }
}
export function solid(
  shape: Shape,
  at: Vec,
  size: Vec,
  color: number,
  material: Material = 'matte',
  rot?: Vec,
  round?: number,
): Solid {
  return { shape, at, size, color, material, rot, round }
}
export function group(parts: readonly Solid[], offset: Vec, yaw = 0, owner?: string): Solid[] {
  const c = Math.cos(yaw),
    s = Math.sin(yaw)
  return parts.map((p) => {
    const [x, y, z] = p.at,
      [a, b, d] = p.rot ?? [0, 0, 0]
    return {
      ...p,
      at: [offset[0] + x * c + z * s, offset[1] + y, offset[2] - x * s + z * c],
      rot: [a, b + yaw, d],
      owner: owner ?? p.owner,
    }
  })
}
