import { Box3, Vector3 } from 'three'
import { chooseInspectionView, inspectionVisibility } from '../spatial/inspection-camera'
import type { StackSpec } from '../spatial/stacks'

export const xOf = (i: number, columns: number) => ((i % columns) - (columns - 1) / 2) * 6.55
export const zOf = (i: number, columns: number) => (i < columns ? -1.46 : 1.46)
export const itemHeight = (tier: number, raised: boolean) => 0.05 + 2.62 * tier + (raised ? 0.22 : 0)
export const homeTarget = () => new Vector3(-0.55, 1.22, 0)
export const homeYaw = 0.395
export const homePitch = 0.72
export const fov = 32
export const framingDistance = (columns: number, aspect: number) =>
  Math.max((6.55 * columns + 11) / (2 * Math.tan((fov * Math.PI) / 360) * aspect * 0.88), 27)

export function deckGeometry(spec: StackSpec, selected = '') {
  const cols = spec.plan.columns
  const picks: { box: Box3; slot: number; id?: string }[] = []
  const targets = spec.slots.map((slot, i) => {
    const x = xOf(i, cols),
      z = zOf(i, cols)
    const base = new Box3(
      new Vector3(x - 3.275, -0.04, z - 1.46),
      new Vector3(x + 3.275, 0.09, z + 1.46),
    )
    picks.push({ slot: i, box: base })
    let top = base
    for (const [tier, id] of slot.entries()) {
      const y = itemHeight(tier, id === selected)
      top = new Box3(new Vector3(x - 3.03, y, z - 1.22), new Vector3(x + 3.03, y + 2.59, z + 1.22))
      picks.push({ slot: i, id, box: top })
    }
    return top
  })
  return { picks, targets }
}
export function orbitEye(
  target: Vector3,
  yaw: number,
  pitch: number,
  distance: number,
  eye = new Vector3(),
) {
  const h = distance * Math.cos(pitch)
  return eye.set(
    target.x + h * Math.sin(yaw),
    target.y + distance * Math.sin(pitch),
    target.z + h * Math.cos(yaw),
  )
}
export function frameDeck(geometry: ReturnType<typeof deckGeometry>, distance: number) {
  const { picks, targets } = geometry
  const solids = picks.map((p) => p.box)
  const pitches = Array.from({ length: 15 }, (_, i) => homePitch + 0.055 * i)
  const eyes = pitches.map((p) => orbitEye(homeTarget(), homeYaw, p, distance))
  const before = inspectionVisibility(eyes[0], targets, solids)
  const chosen = chooseInspectionView(eyes, targets, solids)
  return { before, chosen, pitch: pitches[chosen.index] }
}
