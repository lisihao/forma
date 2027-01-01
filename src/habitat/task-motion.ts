import * as THREE from 'three'
import type { ActorLocomotion } from '../plugins/types'

/** Ephemeral performance input; never a world-state mutation. */
export type StageWorkTask = {
  id: string
  phase: 'started' | 'working' | 'adopted' | 'cancelled' | 'completed'
  targetId: string
  partName?: string
}
// An optional transient tool, owned by a single live task. The tool cannot
// submit a design or modify persistent state. Its owner provides only a
// disposable presentation, never a callback to a business action.
export type WorkSurface = {
  standing: THREE.Vector3
  facing: number
  target: THREE.Vector3
  scan(t: number): THREE.Vector3
  sample(tip: THREE.Vector3): void
  dispose(): void
}
export type SurfaceFactory = (
  scene: THREE.Scene,
  table: THREE.Box3,
  from: THREE.Vector3,
) => WorkSurface | undefined
type Environment = {
  mount?(factory: SurfaceFactory): WorkSurface | undefined
  fingertip?(): THREE.Vector3 | undefined
  reframe?(): void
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
  let surface: WorkSurface | undefined
  let reachStarted: number | undefined
  let reachedExtension = false
  let nearest = Infinity
  let touches = 0
  function closeSurface() {
    if (!surface) return
    surface.dispose()
    surface = undefined
    if (pose) delete pose.touch
    reachStarted = undefined
    reachedExtension = false
    nearest = Infinity
    touches = 0
    destination = lastAnchor = undefined
    env.reframe?.()
  }
  function reach(now: number) {
    if (!surface || !pose || reachStarted === undefined) return false
    // Present full extension at least once even if a slow draw skipped the
    // entire contact window. The actual fingertip must still hit the target.
    const age = now - reachStarted
    const elapsed = age > 1570 && !reachedExtension ? 990 : age
    const t = THREE.MathUtils.smoothstep(elapsed, 530, 1450)
    const weight =
      THREE.MathUtils.smoothstep(elapsed, 0, 460) *
      (1 - THREE.MathUtils.smoothstep(elapsed, 1570, 2080))
    const target = surface.scan(t)
    pose.touch = { target, weight }
    env.apply(pose)
    if (weight === 1) reachedExtension = true
    const tip = env.fingertip?.()
    if (tip && weight === 1) {
      const gap = tip.distanceTo(target)
      nearest = Math.min(nearest, gap)
      if (gap <= 0.008) {
        touches++
        surface.sample(tip)
      }
    }
    if (elapsed < 2080) return true
    reachStarted = undefined
    return false
  }
  function reset() {
    const wasActive = !!task || !!pose
    closeSurface()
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
  function set(next: StageWorkTask | null, mount?: SurfaceFactory) {
    if (!next) {
      reset()
      env.request()
      return
    }
    if (!next.id || !next.targetId) return
    const terminal = next.phase === 'cancelled' || next.phase === 'completed'
    if (terminal) {
      if (!task || next.id !== task.id) return
      closeSurface()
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
    closeSurface()
    task = { ...next }
    if (mount && next.phase === 'started') {
      surface = env.mount?.(mount)
      if (surface) env.reframe?.()
    }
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
      const target = surface?.target ?? env.target(task.targetId, task.partName)
      if (!target || !live) {
        mode = 'waiting'
        last = undefined
        return false
      }
      if (!destination || !lastAnchor || lastAnchor.distanceTo(target) > 0.12) {
        destination =
          surface?.standing.clone() ??
          approachPoint(new THREE.Vector3(...pose.position), target, env.table())
        lastAnchor = target.clone()
        arrived = false
        mode = 'approach'
      }
      if (mode === 'waiting') mode = 'approach'
      if (mode === 'observing') return reach(now)
    }
    const at = new THREE.Vector3(...pose.position),
      delta = destination!.clone().sub(at).setY(0)
    const distance = delta.length(),
      // This is a straight, clamped segment, not an integration step. Capping
      // the elapsed time at 50 ms made the approach speed depend on draw FPS.
      dt = last === undefined ? 0 : Math.max(0, (now - last) / 1000)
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
    const target = surface?.target ?? env.target(task.targetId, task.partName)
    if (!target) return false
    const face = target.clone().sub(at)
    pose = {
      position: at.toArray() as [number, number, number],
      yaw: surface?.facing ?? Math.atan2(face.x, face.z),
      walking: false,
    }
    env.apply(pose)
    mode = 'observing'
    last = undefined
    if (!arrived) {
      arrived = true
      if (surface) {
        reachedExtension = false
        reachStarted = now
        return reach(now)
      }
      env.point(task)
    }
    return false
  }
  return {
    set,
    step,
    surface: () => surface,
    active: () => !!task && (mode === 'approach' || mode === 'return' || reachStarted !== undefined),
    diagnostics: () =>
      task
        ? {
            ...task,
            motion: mode,
            position: pose?.position ?? null,
            ...(surface
              ? {
                  surface: {
                    target: pose?.touch?.target.toArray() ?? surface.target.toArray(),
                    touches,
                    nearest: Number.isFinite(nearest) ? nearest : null,
                    scanning: reachStarted !== undefined,
                  },
                }
              : {}),
          }
        : null,
    dispose: reset,
  }
}
