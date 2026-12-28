import { MicroECS, type Entity, type System } from './index'

export type Transform = { x: number; y: number; z: number; tilt?: number; yaw?: number }
export type Container = {
  capacity: number
  level: number
  color: string
  base?: number
  rim?: number
  baseRadius?: number
  radius?: number
}
export type Transfer = {
  mode: 'pour' | 'deliver'
  /** Omitted means actor; auto animates the object without a companion. */
  operator?: 'actor' | 'auto'
  targetTag: string
  amount: number
  tiltAngle?: number
  streamColor?: string
  durationMs: number
  spout?: [number, number, number]
  when?: string
}
type Motion = {
  phase: 'approach' | 'tilt' | 'stream' | 'fill' | 'return'
  target: string
  /** Optional view-only wrist turn. Home remains the authored transform. */
  servingYaw?: number
  home: Transform
  initial: number
  end?: number
  elapsed: number
}
export type Components = {
  transform: Transform
  size: number
  tags: string[]
  container: Container
  transfer: Transfer
  motion: Motion
}
export type Snapshot = Entity<Components>[]
const ease = (n: number) => {
  const t = Math.min(1, Math.max(0, n))
  return t * t * (3 - 2 * t)
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t
export function outlet(transform: Transform, transfer: Transfer) {
  const [x, y, z] = transfer.spout ?? (transfer.mode === 'pour' ? [0.23, 0.16, 0] : [0, 0, 0])
  const a = transform.tilt ?? 0,
    yaw = transform.yaw ?? 0
  const dx = Math.cos(a) * x - Math.sin(a) * y
  return {
    x: transform.x + dx * Math.cos(yaw) + z * Math.sin(yaw),
    y: transform.y + Math.sin(a) * x + Math.cos(a) * y,
    z: transform.z + z * Math.cos(yaw) - dx * Math.sin(yaw),
  }
}

/** One finite transfer owns the source pose and the selected destination.
 * Selection order is declaration order, including after a JSON round-trip. */
export const TransferSystem: System<Components> = ({ query, set }, action, dtMs) => {
  const active = query('motion')[0]
  if (action) {
    if (action.type !== 'trigger' || active) return
    const actor = query('transfer', 'transform').find((row) => row.id === action.id)
    if (!actor) return
    const to = action.value
    if (to !== undefined && !object(to)) return
    const target = query('tags', 'container', 'transform').find(
      (row) =>
        (to === undefined || to.target === row.id) &&
        row.id !== actor.id &&
        row.tags.includes(actor.transfer.targetTag) &&
        row.container.level < row.container.capacity,
    )
    if (!target) return
    const end = to?.level
    if (
      to &&
      (typeof end !== 'number' || end <= target.container.level || end > target.container.capacity)
    )
      return
    set(actor.id, 'motion', {
      phase: 'approach',
      target: target.id,
      home: actor.transform,
      initial: target.container.level,
      ...(typeof end === 'number' ? { end } : {}),
      elapsed: 0,
    })
    return
  }
  if (!active || !dtMs) return
  const { id, transfer, motion } = active
  const target = query('container', 'transform').find((row) => row.id === motion.target)
  if (!transfer || !target) throw Error('Detached transfer')
  const { home, initial } = motion
  const { container, transform: goal } = target
  const elapsed = Math.min(transfer.durationMs, motion.elapsed + dtMs)
  const t = elapsed / transfer.durationMs
  const end = motion.end ?? Math.min(container.capacity, initial + transfer.amount)
  const level = t >= 0.76 ? end : mix(initial, end, ease((t - 0.42) / 0.34))
  if (level !== container.level) set(target.id, 'container', { ...container, level })
  if (t === 1) {
    set(id, 'transform', home)
    set(id, 'motion', undefined)
    return
  }
  const phase =
    t < 0.25 ? 'approach' : t < 0.36 ? 'tilt' : t < 0.42 ? 'stream' : t < 0.76 ? 'fill' : 'return'
  const reach = ease(t / 0.25) * (1 - ease((t - 0.8) / 0.2))
  const pour = ease((t - 0.25) / 0.11) * (1 - ease((t - 0.76) / 0.12))
  const angle = (-(transfer.tiltAngle ?? (transfer.mode === 'pour' ? 42 : 0)) * Math.PI) / 180
  const yaw = motion.servingYaw ?? home.yaw ?? 0
  const tip = outlet({ ...home, x: 0, y: 0, z: 0, tilt: angle, yaw }, transfer)
  const gap = motion.servingYaw === undefined ? 0.215 : 0.116
  const lift = motion.servingYaw === undefined ? 0.17 : 0.135
  const height = goal.y + (container.rim ?? 0.12) + Math.max(lift, gap - tip.y)
  set(id, 'transform', {
    ...home,
    x: mix(home.x, goal.x - tip.x, reach),
    z: mix(home.z, goal.z - tip.z, reach),
    y: mix(home.y, height, reach) + Math.sin(reach * Math.PI) * 0.085,
    tilt: mix(home.tilt ?? 0, angle, pour),
    ...(motion.servingYaw === undefined ? {} : { yaw: mix(home.yaw ?? 0, yaw, reach) }),
  })
  set(id, 'motion', { ...motion, elapsed, phase })
}

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object'
const positive = (n: unknown) => typeof n === 'number' && n > 0
const color = (v: unknown) => typeof v === 'string' && /^#[\da-f]{6}$/i.test(v)
const pose = (v: unknown) =>
  object(v) && [v.x, v.y, v.z, v.tilt ?? 0, v.yaw ?? 0].every(Number.isFinite)

export function createInteraction(snapshot: Snapshot = []) {
  const ecs = new MicroECS<Components>()
    .registerComponent('transform', pose)
    .registerComponent('size', positive)
    .registerComponent('tags', (v) => Array.isArray(v) && v.every((t) => typeof t === 'string' && !!t))
    .registerComponent(
      'container',
      (v) =>
        object(v) &&
        positive(v.capacity) &&
        typeof v.level === 'number' &&
        v.level >= 0 &&
        v.level <= Number(v.capacity) &&
        color(v.color) &&
        [v.radius, v.rim, v.baseRadius].every((n) => n === undefined || positive(n)) &&
        (v.base === undefined || (typeof v.base === 'number' && v.base >= 0)) &&
        Number(v.base ?? 0.01) < Number(v.rim ?? 0.12),
    )
    .registerComponent(
      'transfer',
      (v) =>
        object(v) &&
        (v.mode === 'pour' || v.mode === 'deliver') &&
        (v.operator === undefined || v.operator === 'actor' || v.operator === 'auto') &&
        typeof v.targetTag === 'string' &&
        !!v.targetTag &&
        positive(v.amount) &&
        positive(v.durationMs) &&
        (v.when === undefined || typeof v.when === 'string') &&
        (v.tiltAngle === undefined || Number.isFinite(v.tiltAngle)) &&
        (v.streamColor === undefined || color(v.streamColor)) &&
        (v.spout === undefined ||
          (Array.isArray(v.spout) && v.spout.length === 3 && v.spout.every(Number.isFinite))),
    )
    .registerComponent(
      'motion',
      (v) =>
        object(v) &&
        pose(v.home) &&
        (v.servingYaw === undefined || Number.isFinite(v.servingYaw)) &&
        typeof v.target === 'string' &&
        typeof v.initial === 'number' &&
        (v.end === undefined || positive(v.end)) &&
        typeof v.elapsed === 'number' &&
        v.elapsed >= 0 &&
        ['approach', 'tilt', 'stream', 'fill', 'return'].includes(String(v.phase)),
    )
  ecs.registerSystem(TransferSystem)
  return ecs.restore(snapshot)
}
