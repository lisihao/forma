import * as THREE from 'three'
import type { ActorLocomotion } from '../plugins/types'

/** Ephemeral performance input; never a world-state mutation. */
export type StageWorkTask = {
  id: string
  phase: 'started' | 'working' | 'adopted' | 'cancelled' | 'completed'
  targetId: string
  partName?: string
}
type Environment = {
  owner(): object
  actor(): object | undefined
  position(): THREE.Vector3 | undefined
  home(): THREE.Vector3
  target(id: string, part?: string): THREE.Vector3 | undefined
  lease(id: string): object | undefined
  table(): THREE.Box3 | undefined
  apply(pose: ActorLocomotion | undefined): void
  point(task: StageWorkTask): void
  clear(): void
  request(): void
}
/** Choose the nearest approach outside an object's support bounds. */
export function approachPoint(from: THREE.Vector3, target: THREE.Vector3, bounds?: THREE.Box3) {
  const goal = target.clone()
  goal.y = from.y
  if (!bounds || bounds.isEmpty()) {
    const toward = from.clone().sub(goal).setY(0)
    if (toward.lengthSq() < 0.0001) toward.set(0, 0, -1)
    return goal.add(toward.normalize().multiplyScalar(0.7))
  }
  const margin = 0.28
  // Stand slightly to the side of the work rather than directly behind it;
  // this remains relative to the live target and the actor's starting side.
  const offset = (start: number, end: number, lo: number, hi: number) =>
    THREE.MathUtils.clamp(end + THREE.MathUtils.clamp(start - end, -0.55, 0.55), lo, hi)
  const candidates = [
    new THREE.Vector3(
      bounds.min.x - margin,
      from.y,
      offset(from.z, target.z, bounds.min.z, bounds.max.z),
    ),
    new THREE.Vector3(
      bounds.max.x + margin,
      from.y,
      offset(from.z, target.z, bounds.min.z, bounds.max.z),
    ),
    new THREE.Vector3(
      offset(from.x, target.x, bounds.min.x, bounds.max.x),
      from.y,
      bounds.min.z - margin,
    ),
    new THREE.Vector3(
      offset(from.x, target.x, bounds.min.x, bounds.max.x),
      from.y,
      bounds.max.z + margin,
    ),
  ]
  const inside = (p: THREE.Vector3) =>
    p.x > bounds.min.x && p.x < bounds.max.x && p.z > bounds.min.z && p.z < bounds.max.z
  const clear = (to: THREE.Vector3) => {
    let exited = !inside(from)
    const point = new THREE.Vector3()
    for (let i = 1; i <= 40; i++) {
      point.lerpVectors(from, to, i / 40)
      if (!inside(point)) exited = true
      else if (exited) return false
    }
    return true
  }
  const reachable = candidates.filter(clear)
  return (reachable.length ? reachable : candidates).sort(
    (a, b) =>
      a.distanceTo(from) + a.distanceTo(target) * 0.2 - b.distanceTo(from) - b.distanceTo(target) * 0.2,
  )[0]
}

/** Demand-driven, interruptible task choreography. A mounted object's lease is
 * captured separately from its id; replacement cannot inherit an old task. */
export function taskMotion(env: Environment) {
  let task: StageWorkTask | undefined, owner: object | undefined, actor: object | undefined
  let lease: object | undefined, last: number | undefined
  let mode: 'waiting' | 'approach' | 'observing' | 'return' = 'waiting'
  let pose: ActorLocomotion | undefined,
    destination: THREE.Vector3 | undefined,
    lastAnchor: THREE.Vector3 | undefined
  let arrived = false
  function reset() {
    const wasActive = !!task || !!pose
    task = undefined
    owner = actor = lease = undefined
    last = undefined
    pose = undefined
    destination = lastAnchor = undefined
    mode = 'waiting'
    arrived = false
    if (wasActive) {
      env.apply(undefined)
      env.clear()
    }
  }
  function set(next: StageWorkTask | null) {
    if (!next) {
      reset()
      env.request()
      return
    }
    if (!next.id || !next.targetId) return
    const terminal = next.phase === 'cancelled' || next.phase === 'completed'
    if (terminal) {
      if (!task || next.id !== task.id) return
      task = next
      env.clear()
      mode = pose ? 'return' : 'waiting'
      if (!pose) reset()
      env.request()
      return
    }
    const same = task?.id === next.id && owner === env.owner()
    if (!same) {
      reset()
      owner = env.owner()
      actor = env.actor()
      lease = env.lease(next.targetId)
      pose = undefined
    } else if (task?.targetId !== next.targetId) {
      lease = env.lease(next.targetId)
      destination = lastAnchor = undefined
      arrived = false
    } else if (task?.partName !== next.partName) {
      destination = lastAnchor = undefined
      arrived = false
    }
    task = { ...next }
    mode = 'approach'
    arrived = false
    last = undefined
    env.request()
  }
  function step(now: number) {
    if (!task) return false
    if (owner !== env.owner() || (actor && actor !== env.actor())) {
      reset()
      return false
    }
    if (!actor) actor = env.actor()
    if (!actor) {
      if (task.phase === 'completed' || task.phase === 'cancelled') reset()
      else {
        mode = 'waiting'
        last = undefined
      }
      return false
    }
    if (!pose) {
      const at = env.position()
      if (!at) return false
      pose = { position: at.toArray() as [number, number, number], yaw: 0, walking: false }
    }
    if (mode === 'return') destination = env.home()
    else {
      const live = env.lease(task.targetId)
      if (!lease) lease = live
      if (lease && live !== lease) {
        reset()
        return false
      }
      const target = env.target(task.targetId, task.partName)
      if (!target || !live) {
        mode = 'waiting'
        last = undefined
        return false
      }
      if (!destination || !lastAnchor || lastAnchor.distanceTo(target) > 0.12) {
        destination = approachPoint(new THREE.Vector3(...pose.position), target, env.table())
        lastAnchor = target.clone()
        arrived = false
        mode = 'approach'
      }
      if (mode === 'waiting') mode = 'approach'
      if (mode === 'observing') return false
    }
    const at = new THREE.Vector3(...pose.position),
      delta = destination!.clone().sub(at).setY(0)
    const distance = delta.length(),
      dt = last === undefined ? 0 : Math.min(0.05, Math.max(0, (now - last) / 1000))
    last = now
    if (distance > 0.012) {
      const direction = delta.normalize(),
        travel = Math.min(distance, dt * 0.7)
      at.addScaledVector(direction, travel)
      pose = {
        position: at.toArray() as [number, number, number],
        yaw: Math.atan2(direction.x, direction.z),
        walking: true,
      }
      env.apply(pose)
      return true
    }
    if (mode === 'return') {
      reset()
      return false
    }
    const target = env.target(task.targetId, task.partName)
    if (!target) return false
    const face = target.clone().sub(at)
    pose = {
      position: at.toArray() as [number, number, number],
      yaw: Math.atan2(face.x, face.z),
      walking: false,
    }
    env.apply(pose)
    mode = 'observing'
    last = undefined
    if (!arrived) {
      arrived = true
      env.point(task)
    }
    return false
  }
  return {
    set,
    step,
    active: () => !!task && (mode === 'approach' || mode === 'return'),
    diagnostics: () => (task ? { ...task, motion: mode, position: pose?.position ?? null } : null),
    dispose: reset,
  }
}
