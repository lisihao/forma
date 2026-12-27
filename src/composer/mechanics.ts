import { plugins } from '../plugins/catalog'
import { parseScene, parseState } from '../physics/schema'
import type {
  AssetArticulation,
  PhysicsCommand,
  PhysicsScene,
  PhysicsState,
  PhysicsObservation,
  Vec3,
} from '../physics/types'
import type { HabitatSpec, WidgetSpec } from './habitat'
import type { RuleDomain } from './behavior'

type Source = Pick<WidgetSpec, 'id' | 'articulation'>

/** A single namespace for the compiler's domains and the Workspace's facts.
 * A gated slot is "closed" only at the lower stop with an item inside. */
export function* mechanicalReadings(
  { id, articulation: a }: Source,
  state?: PhysicsState,
): Generator<[string, number, RuleDomain]> {
  if (!a) return
  const value = (j: AssetArticulation['joints'][number]) =>
    state?.joints[id + '_' + j.id]?.value ?? j.initial
  for (const joint of a.joints) {
    const [min, max] = joint.range
    yield [id + '_' + joint.id, value(joint), { min, max }]
  }
  for (const slot of a.slots) {
    const key = id + '_' + slot.id,
      occupied = !!state?.slots[key]
    yield [key, Number(occupied), [0, 1]]
    if (slot.requiresJoint) {
      const gate = a.joints.find((j) => j.id === slot.requiresJoint!.id)!
      yield [key + '_closed', Number(occupied && value(gate) === gate.range[0]), [0, 1]]
    }
  }
}

export function assertArticulationParts(a: AssetArticulation | undefined, names: readonly string[]) {
  if (!a) return
  const parts = [
    ...a.joints.flatMap((j) => [j.part, ...(j.parts ?? [])]),
    ...a.colliders.map((c) => c.part),
    ...a.slots.map((s) => s.part),
  ]
  for (const part of parts)
    if (part && !names.includes(part)) throw Error('关节、槽位或碰撞体引用未知部件 ' + part)
}

/** An engine only receives metre-space descriptions. No model bytes, credentials
 * or Workspace internals cross the provider boundary. */
export function physicsSceneFor(spec: HabitatSpec): PhysicsScene {
  const objects = (spec.widgets ?? []).map((w) => {
    const row = spec.ecs?.find((e) => e.id === w.id)
    const pos = (w.config as { position?: unknown } | undefined)?.position
    let position: Vec3 = [0, 0, 0]
    if (row) position = [row.transform.x, row.transform.y, row.transform.z]
    else if (Array.isArray(pos) && pos.length === 2) position = [pos[0], 0, pos[1]]
    return {
      id: w.id,
      position,
      ...(w.size ? { size: w.size } : {}),
      ...(w.articulation ? { articulation: w.articulation } : {}),
    }
  })
  return parseScene({ objects, ...(spec.physics?.gravity ? { gravity: spec.physics.gravity } : {}) })
}

export function checkMechanicalState(spec: HabitatSpec) {
  if (!spec.physicsState) return
  const { joints, slots } = parseState(physicsSceneFor(spec), spec.physicsState)
  if (
    Object.values(joints).some((j) => j.value !== j.target || j.velocity !== 0) ||
    Object.values(slots).some((s) => s && (s.height !== 0 || s.velocity !== 0))
  )
    throw Error('工作区只接受结算后的关节与槽位')
}

export function localDriver(id = 'kinematic-ecs') {
  const factory = plugins.physics.get(id)
  if (!factory) throw Error('物理引擎未启用 ' + id)
  if (factory.tier === 'simulation-bridge') throw Error('外部仿真需要显式连接传输端')
  const driver = factory.create()
  if (driver.id !== id || driver.tier !== (factory.tier ?? 'kinematic')) {
    driver.dispose()
    throw Error('物理引擎与注册声明不符')
  }
  return driver
}

// One action, one settled revision. The finite replay returned to the viewport
// has no write access to the Workspace, even if a user undoes mid-flight.
export function planPhysics(spec: HabitatSpec, command: PhysicsCommand, id = spec.physics?.provider) {
  const driver = localDriver(id)
  try {
    driver.load(physicsSceneFor(spec))
    if (spec.physicsState) driver.restore(spec.physicsState)
    driver.act(command)
    const motion = driver.snapshot()
    for (let i = 0; i < 200 && !driver.observe().sleeping; i++) driver.step(50)
    if (!driver.observe().sleeping) throw Error('物理引擎未在 10 秒内休眠，操作未写入')
    return { motion, settled: driver.snapshot() }
  } finally {
    driver.dispose()
  }
}

export function settledObservation(scene: PhysicsScene, state?: PhysicsState): PhysicsObservation {
  const joints: Record<string, number> = {},
    slots: Record<string, string | null> = {}
  for (const { id, articulation: a } of scene.objects) {
    if (!a) continue
    for (const j of a.joints)
      joints[id + '_' + j.id] = state?.joints[id + '_' + j.id]?.value ?? j.initial
    for (const s of a.slots) slots[id + '_' + s.id] = state?.slots[id + '_' + s.id]?.item ?? null
  }
  return { joints, slots, heights: {}, sleeping: true }
}
