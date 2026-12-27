import { MicroECS } from '../ecs'
import { assertPlacement } from './geometry'
import { parseCommand, parseScene, parseState } from './schema'
import type {
  ArticulationJoint,
  Dynamics,
  JointState,
  LocalPhysicsProvider,
  PhysicsCommand,
  PhysicsObservation,
  PhysicsScene,
  PhysicsState,
  PhysicsTier,
  SlotState,
} from './types'

type Components = { joint: JointState; slot: SlotState | null }
export type PhysicsSolver = {
  id: string
  title: string
  tier: PhysicsTier
  dropHeight: number
  joint(
    state: JointState,
    joint: ArticulationJoint,
    dynamics: Dynamics | undefined,
    seconds: number,
  ): JointState
  slot(state: SlotState, gravity: number, dynamics: Dynamics | undefined, seconds: number): SlotState
}
const tick = 10
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

/** Shared Micro-ECS action and stepping boundary. A future Rapier adapter can
 * implement LocalPhysicsProvider separately without claiming its capabilities here. */
export function createPhysics(solver: PhysicsSolver): LocalPhysicsProvider {
  let scene: PhysicsScene | undefined
  let ecs = makeWorld()
  let remainder = 0
  function makeWorld() {
    return new MicroECS<Components>()
      .registerComponent('joint', (v) => !!v && typeof v === 'object')
      .registerComponent('slot', (v) => v === null || (!!v && typeof v === 'object'))
  }
  function currentScene() {
    if (!scene) throw Error('请先加载物理场景')
    return scene
  }
  function state(): PhysicsState {
    const joints: PhysicsState['joints'] = {},
      slots: PhysicsState['slots'] = {}
    for (const row of ecs.query('joint')) joints[row.id] = { ...row.joint }
    for (const row of ecs.query('slot')) slots[row.id] = row.slot && { ...row.slot }
    return { joints, slots, remainderMs: remainder }
  }
  function observation(): PhysicsObservation {
    const snapshot = state(),
      joints: Record<string, number> = {},
      slots: Record<string, string | null> = {},
      heights: Record<string, number> = {}
    let sleeping = true
    for (const [key, value] of Object.entries(snapshot.joints)) {
      joints[key] = value.value
      if (value.target !== value.value || value.velocity !== 0) sleeping = false
    }
    for (const [key, value] of Object.entries(snapshot.slots)) {
      slots[key] = value?.item ?? null
      if (value) {
        heights[key] = value.height
        if (value.velocity !== 0 || (value.height !== 0 && (currentScene().gravity?.[1] ?? -9.81) < 0))
          sleeping = false
      }
    }
    return { joints, slots, heights, sleeping }
  }
  function safeHeight(active: PhysicsScene, id: string, slot: string, item: string, max: number) {
    const view = observation()
    assertPlacement(active, view, id, slot, item)
    if (max <= 0) return 0
    try {
      assertPlacement(active, view, id, slot, item, max)
      return max
    } catch {
      /* Narrow the safe fall path. */
    }
    let low = 0,
      high = max
    for (let i = 0; i < 12; i++) {
      const middle = (low + high) / 2
      try {
        assertPlacement(active, view, id, slot, item, middle)
        low = middle
      } catch {
        high = middle
      }
    }
    return low
  }
  function install(input: PhysicsState) {
    const validated = parseState(currentScene(), input)
    const rows: ({ id: string; joint: JointState } | { id: string; slot: SlotState | null })[] = []
    for (const [id, joint] of Object.entries(validated.joints)) rows.push({ id, joint })
    for (const [id, slot] of Object.entries(validated.slots)) rows.push({ id, slot })
    ecs.restore(rows)
    remainder = validated.remainderMs ?? 0
  }
  return {
    id: solver.id,
    title: solver.title,
    tier: solver.tier,
    capabilities: {
      joints: true,
      colliders: true,
      rigidBody: false,
      forceTorque: false,
      deterministic: true,
      sleepToIdle: true,
    },
    load(input) {
      const next = parseScene(input)
      const joints: PhysicsState['joints'] = {},
        slots: PhysicsState['slots'] = {}
      for (const object of next.objects) {
        for (const joint of object.articulation?.joints ?? [])
          joints[object.id + '_' + joint.id] = {
            value: joint.initial,
            target: joint.initial,
            velocity: 0,
          }
        for (const slot of object.articulation?.slots ?? []) slots[object.id + '_' + slot.id] = null
      }
      const initial = parseState(next, { joints, slots, remainderMs: 0 })
      scene = next
      ecs = makeWorld()
      install(initial)
      ecs.registerSystem((world, action, dtMs) => {
        const active = currentScene()
        if (action) {
          const command = action.value as PhysicsCommand
          const object = active.objects.find((entry) => entry.id === command.id)
          if (!object?.articulation) throw Error('未找到可操作物件')
          if (command.type === 'joint') {
            const joint = object.articulation.joints.find((entry) => entry.id === command.joint)
            if (!joint) throw Error('未找到关节')
            const key = object.id + '_' + joint.id
            const row = world.query('joint').find((entry) => entry.id === key)!
            world.set(key, 'joint', {
              ...row.joint,
              target: clamp(command.value, joint.range[0], joint.range[1]),
              from: row.joint.value,
              elapsedMs: 0,
            })
            return
          }
          const slot = object.articulation.slots.find((entry) => entry.id === command.slot)
          if (!slot) throw Error('未找到槽位')
          const key = object.id + '_' + slot.id
          const row = world.query('slot').find((entry) => entry.id === key)!
          if (slot.requiresJoint) {
            const joint = object.articulation.joints.find(
              (entry) => entry.id === slot.requiresJoint!.id,
            )!
            const value = world.query('joint').find((entry) => entry.id === object.id + '_' + joint.id)!
              .joint.value
            if (value < slot.requiresJoint.min)
              throw Error(joint.type === 'prismatic' ? '请先拉开抽屉' : '请先打开箱门')
          }
          if (command.type === 'take') {
            if (!row.slot) throw Error('槽位为空')
            world.set(key, 'slot', null)
            return
          }
          if (row.slot) throw Error('槽位已被占用')
          if (world.query('slot').some((entry) => entry.slot?.item === command.item))
            throw Error('物件已在其他槽位中')
          const item = active.objects.find((entry) => entry.id === command.item)!
          if (!item) throw Error('未找到待放置物件')
          const clearance = Math.max(0, slot.size[1] - (item.size?.[1] ?? 0))
          world.set(key, 'slot', {
            item: command.item,
            height: safeHeight(
              active,
              command.id,
              command.slot,
              command.item,
              (active.gravity?.[1] ?? -9.81) >= 0 ? 0 : Math.min(solver.dropHeight, clearance),
            ),
            velocity: 0,
          })
          return
        }
        const seconds = dtMs / 1000
        for (const object of active.objects) {
          for (const joint of object.articulation?.joints ?? []) {
            const key = object.id + '_' + joint.id
            const row = world.query('joint').find((entry) => entry.id === key)!
            if (row.joint.value !== row.joint.target || row.joint.velocity !== 0)
              world.set(
                key,
                'joint',
                solver.joint(row.joint, joint, object.articulation?.dynamics, seconds),
              )
          }
          for (const slot of object.articulation?.slots ?? []) {
            const key = object.id + '_' + slot.id
            const row = world.query('slot').find((entry) => entry.id === key)!
            if (
              row.slot &&
              (row.slot.velocity !== 0 || (row.slot.height !== 0 && (active.gravity?.[1] ?? -9.81) < 0))
            ) {
              const next = solver.slot(
                row.slot,
                active.gravity?.[1] ?? -9.81,
                object.articulation?.dynamics,
                seconds,
              )
              const item = active.objects.find((entry) => entry.id === row.slot!.item)!
              const ceiling = safeHeight(
                active,
                object.id,
                slot.id,
                item.id,
                Math.min(solver.dropHeight, Math.max(0, slot.size[1] - (item.size?.[1] ?? 0))),
              )
              if (next.height > ceiling) {
                next.height = ceiling
                next.velocity = Math.min(0, next.velocity)
              }
              world.set(key, 'slot', next)
            }
          }
        }
      })
    },
    act(input) {
      currentScene()
      const command = parseCommand(input)
      ecs.dispatch({ type: command.type, id: command.id, value: command })
    },
    step(dtMs) {
      currentScene()
      if (!Number.isFinite(dtMs) || dtMs < 0 || dtMs > 60000)
        throw Error('物理步长必须为 0 至 60000 毫秒')
      if (dtMs === 0 || observation().sleeping) return
      remainder += dtMs
      while (remainder >= tick) {
        ecs.step(tick)
        remainder -= tick
        if (observation().sleeping) {
          remainder = 0
          break
        }
      }
    },
    observe() {
      currentScene()
      return observation()
    },
    snapshot() {
      currentScene()
      return state()
    },
    restore(input) {
      install(input)
    },
    dispose() {
      scene = undefined
      ecs = makeWorld()
      remainder = 0
    },
  }
}

export function createKinematic(): LocalPhysicsProvider {
  return createPhysics({
    id: 'kinematic-ecs',
    title: '运动学',
    tier: 'kinematic',
    dropHeight: 0,
    joint(state, joint, _dynamics, seconds) {
      const from = state.from ?? state.value
      const elapsedMs = Math.min(300, (state.elapsedMs ?? 0) + seconds * 1000)
      const t = elapsedMs / 300
      const value = clamp(
        t === 1 ? state.target : from + (state.target - from) * (t * t * (3 - 2 * t)),
        joint.range[0],
        joint.range[1],
      )
      return {
        value,
        target: state.target,
        velocity: t === 1 ? 0 : (value - state.value) / seconds,
        from,
        elapsedMs,
      }
    },
    slot(state) {
      return { ...state, height: 0, velocity: 0 }
    },
  })
}
