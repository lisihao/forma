import * as THREE from 'three'
import type { ActorPerformance } from './types'

/** The host and actor use the same monotonic seconds clock. */
export function activePerformance(cue: ActorPerformance | null, seconds: number) {
  return cue && seconds >= cue.startedAt && seconds < cue.startedAt + (cue.durationMs ?? 2400) / 1000
    ? cue
    : null
}

/** Direction in the actor's parent space; malformed or coincident targets are ignored. */
export function targetAngles(
  root: THREE.Object3D,
  target?: () => THREE.Vector3 | undefined,
  origin?: THREE.Vector3,
) {
  const point = target?.()
  if (!point || ![point.x, point.y, point.z].every(Number.isFinite)) return undefined
  root.updateWorldMatrix(true, false)
  const local = root.worldToLocal(point.clone())
  if (origin) local.sub(root.worldToLocal(origin.clone()))
  if (local.lengthSq() < 1e-8) return undefined
  return {
    yaw: THREE.MathUtils.clamp(Math.atan2(local.x, local.z), -0.8, 0.8),
    pitch: THREE.MathUtils.clamp(-Math.atan2(local.y, Math.hypot(local.x, local.z)), -0.5, 0.5),
  }
}
