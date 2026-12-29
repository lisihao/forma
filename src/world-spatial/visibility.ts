import {
  compareIds,
  distanceMeters,
  localPoint,
  segmentHit,
  validateBox,
  validatePoint,
} from './geometry'
import type { Obstacle, Point, SightSample, SpatialTarget, VisibilityResult } from './schema'

/** Samples the target center and optionally all eight corners. `visible` means at least one sample is clear. */
export function visibility(
  obstacles: readonly Obstacle[],
  eye: Point,
  target: SpatialTarget,
  sampling: 'center' | 'corners' = 'corners',
): VisibilityResult {
  validatePoint(eye)
  validateBox(target)
  if (target.id !== undefined && (typeof target.id !== 'string' || !target.id)) {
    throw new TypeError('Invalid target id')
  }
  if (!Array.isArray(obstacles)) throw new TypeError('Expected obstacles')
  if (sampling !== 'center' && sampling !== 'corners') throw new TypeError('Invalid sampling mode')
  const points: Point[] = [[...target.center]]
  if (sampling === 'corners') {
    for (const x of [-1, 1])
      for (const y of [-1, 1])
        for (const z of [-1, 1]) {
          points.push(
            localPoint(
              target.center,
              target.yaw ?? 0,
              (x * target.bounds[0]) / 2,
              (y * target.bounds[1]) / 2,
              (z * target.bounds[2]) / 2,
            ),
          )
        }
  }
  const samples: SightSample[] = points.map((to) => {
    const ray = { from: [...eye] as Point, to }
    const blockedBy = obstacles
      .flatMap((obstacle) => {
        // Validate every obstacle, including the ignored target body.
        const hit = segmentHit(ray, obstacle)
        return hit && obstacle.id !== target.id ? [hit] : []
      })
      .sort((a, b) => a.t - b.t || compareIds(a.id, b.id))
    return { ray, blockedBy }
  })
  const clear = samples.filter((sample) => sample.blockedBy.length === 0).length
  const ratio = clear / samples.length
  return {
    ...samples[0],
    visible: clear > 0,
    state: clear === 0 ? 'hidden' : clear === samples.length ? 'visible' : 'partial',
    ratio,
    distanceMeters: distanceMeters(eye, target.center),
    samples,
  }
}
