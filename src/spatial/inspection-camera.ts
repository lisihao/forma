import { Box3, Ray, Vector3 } from 'three'

/** Compare proposed camera positions using the same opaque boxes as picking.
 * Each exposed control is represented by the upper face of one of the boxes.
 * This tests occlusion only, not frustum clipping or the screen-space UI. */
export function inspectionVisibility(eye: Vector3, targets: readonly Box3[], solids: readonly Box3[]) {
  const point = new Vector3(),
    hit = new Vector3(),
    ray = new Ray()
  let blockedCenters = 0,
    blockedSamples = 0
  for (const face of targets) {
    const { min, max } = face
    for (const [u, v] of samples) {
      point.set(min.x + (max.x - min.x) * u, max.y, min.z + (max.z - min.z) * v)
      ray.origin.copy(eye)
      ray.direction.subVectors(point, eye).normalize()
      const toSurface = eye.distanceToSquared(point)
      if (
        eye.y <= point.y ||
        solids.some(
          (box) =>
            box !== face &&
            box.max.y > point.y &&
            ray.intersectBox(box, hit) !== null &&
            eye.distanceToSquared(hit) < toSurface - 1e-8,
        )
      ) {
        if (u === 0.5) blockedCenters++
        blockedSamples++
      }
    }
  }
  return {
    centers: targets.length,
    samples: targets.length * samples.length,
    blockedCenters,
    blockedSamples,
  }
}
const samples = [
  [0.5, 0.5],
  [0.2, 0.2],
  [0.2, 0.8],
  [0.8, 0.2],
  [0.8, 0.8],
] as const

/** Keep the preferred view on ties. Always put center access ahead of edge access.
 * Called on initial frame or explicit reframe, never while an object is in hand. */
export function chooseInspectionView(
  eyes: readonly Vector3[],
  targets: readonly Box3[],
  solids: readonly Box3[],
) {
  if (!eyes.length || eyes.some((v) => ![v.x, v.y, v.z].every(Number.isFinite)))
    throw Error('相机候选位置无效')
  for (const box of [...targets, ...solids]) {
    if (box.isEmpty() || ![...box.min, ...box.max].every(Number.isFinite)) throw Error('拾取范围无效')
  }
  let best
  for (const [index, eye] of eyes.entries()) {
    const score = inspectionVisibility(eye, targets, solids)
    if (
      !best ||
      score.blockedCenters < best.blockedCenters ||
      (score.blockedCenters === best.blockedCenters && score.blockedSamples < best.blockedSamples)
    )
      best = { index, ...score }
    if (score.blockedSamples === 0) break
  }
  return best!
}
