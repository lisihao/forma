import { hasMechanism } from '../composer/mechanics'
import { ChevronDown, Download } from 'lucide'
import type { HabitatView } from '../composer/habitat'
import { triggerPhysics } from '../composer/habitat-session'
import type { StudioSession } from '../composer/studio'
import { plugins } from '../plugins/catalog'
import type { ArticulationJoint, PhysicsCommand, PhysicsObject, PhysicsScene } from '../physics/types'
import { exportWorldToURDF } from '../physics/urdf'
import { button, byId, el, feedback, icon } from '../studio/controls'
import type { HabitatStage } from './stage'

type Live = NonNullable<ReturnType<HabitatStage['physics']>>
const names: Record<string, string> = { door: '箱门', slide: '抽屉', dial: '旋钮' }
function downloadRobot(scene: PhysicsScene, name: string) {
  const xml = exportWorldToURDF(scene, name)
  const link = el('a')
  link.download = name + '.urdf'
  link.href = URL.createObjectURL(new Blob([xml], { type: 'application/xml;charset=utf-8' }))
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1500)
  feedback('已生成 ' + link.download, false, 2000)
}

// The two gestures (tap a vessel, tap its slot) share the same placement
// command. Prefer the closest compatible vessel at its authored rest position.
function containers(live: Live) {
  const { objects } = live.scene
  const used = new Set(Object.values(live.observation.slots))
  return objects.flatMap((owner) =>
    (owner.articulation?.slots ?? []).map((slot) => {
      const key = owner.id + '_' + slot.id
      const stored = live.observation.slots[key]
      const distance = (o: PhysicsObject) =>
        Math.hypot(o.position[0] - owner.position[0], o.position[2] - owner.position[2])
      const item =
        stored ??
        objects
          .filter(
            (o) =>
              o.size &&
              !hasMechanism(o) &&
              !used.has(o.id) &&
              o.size.every((v, i) => v <= slot.size[i]),
          )
          .sort((a, b) => distance(a) - distance(b))[0]?.id
      used.add(item)
      const command: PhysicsCommand | undefined = stored
        ? { type: 'take', id: owner.id, slot: slot.id }
        : item
          ? { type: 'place', id: owner.id, slot: slot.id, item }
          : undefined
      return { key, owner, slot, item, stored, command }
    }),
  )
}
function toggle(live: Live, id: string, joint: ArticulationJoint): PhysicsCommand {
  const [lo, hi] = joint.range
  return {
    type: 'joint',
    id,
    joint: joint.id,
    value: live.observation.joints[id + '_' + joint.id] > (lo + hi) / 2 ? lo : hi,
  }
}

export function physicsPanel(
  current: () => StudioSession,
  stage: () => HabitatStage | undefined,
  refresh: () => void,
) {
  const root = byId('physics-panel')
  const head = el('div', undefined, 'mechanics-head')
  const body = el('div', undefined, 'mechanics-body')
  const more = button('物理与关节', () => {
    body.hidden = !body.hidden
    more.setAttribute('aria-expanded', String(!body.hidden))
    root.dataset.folded = String(body.hidden)
  })
  more.id = 'physics-toggle'
  more.setAttribute('aria-expanded', 'true')
  more.append(icon(ChevronDown, 16))
  const save = button(
    '导出 URDF',
    () => {
      const live = stage()?.physics()
      if (live) downloadRobot(live.scene, world)
    },
    Download,
  )
  save.id = 'export-urdf'
  save.title = '下载标准 URDF XML'
  head.append(more, save)
  root.append(head, body)
  let world = ''
  const gauges = new Map<string, { value: HTMLOutputElement; unit: string }>()
  const engines = new Map<string, HTMLButtonElement>()
  function update() {
    if (root.hidden) return
    const live = stage()?.physics()
    if (!live) return
    for (const [key, { value, unit }] of gauges) {
      const n = live.observation.joints[key]
      const reading = unit === '°' ? n.toFixed(0) + unit : n.toFixed(3) + ' m'
      if (value.value !== reading) value.value = reading
    }
    for (const [id, b] of engines) {
      const selected = String(live.id === id)
      if (b.getAttribute('aria-pressed') !== selected) b.setAttribute('aria-pressed', selected)
    }
    if (root.dataset.provider !== live.id) root.dataset.provider = live.id
    const sleeping = String(live.observation.sleeping)
    if (root.dataset.sleeping !== sleeping) root.dataset.sleeping = sleeping
  }
  function run(command: PhysicsCommand | undefined) {
    const host = stage(),
      live = host?.physics()
    if (!host || !live || current().status !== 'idle') return false
    if (!command) throw Error('桌上没有尺寸合适的空闲物件')
    if (!live.observation.sleeping) {
      feedback('请等关节停稳再操作。', false, 1200)
      return false
    }
    let motion: ReturnType<typeof triggerPhysics>
    try {
      motion = triggerPhysics(current(), command, live.id)
    } catch (error) {
      if (error instanceof Error && error.message === '请先打开箱门' && command.type !== 'joint') {
        host.cue({
          id: `door-blocked:${command.id}`,
          targetId: command.id,
          partName: 'door_handle',
          intent: 'point',
          mood: 'concerned',
          line: error.message,
        })
        feedback(error.message, false, 2000)
        return false
      }
      throw error
    }
    host.cue(null)
    feedback('')
    refresh()
    host.playPhysics(motion, command, live.observation)
    if (command.type === 'joint' && command.joint === 'door') {
      const object = live.scene.objects.find((o) => o.id === command.id)
      const joint = object?.articulation?.joints.find((j) => j.id === command.joint)
      const occupied = object?.articulation?.slots.some(
        (slot) =>
          slot.requiresJoint?.id === 'door' && live.observation.slots[command.id + '_' + slot.id],
      )
      if (joint && command.value === joint.range[0] && occupied)
        host.cue({
          id: `door-warm:${command.id}`,
          targetId: command.id,
          partName: 'door_handle',
          intent: 'react',
          mood: 'happy',
          line: '暖杯开始了。',
        })
    }
    update()
    return true
  }
  function pick(id: string, part: string) {
    const live = stage()?.physics()
    if (!live) return
    const object = live.scene.objects.find((o) => o.id === id)
    if (!object) return
    const slots = containers(live)
    const home = slots.find((s) => s.item === id)
    if (home) return run(home.command)
    const a = object.articulation
    if (!a) return
    const joint = a.joints.find((j) => j.part === part || j.parts?.includes(part))
    if (joint) return run(toggle(live, id, joint))
    const inner = slots.find((s) => s.owner.id === id)
    if (inner && (part === 'tray' || part === 'cavity_light' || !a.joints.length))
      return run(inner.command)
    if (a.joints.length) return run(toggle(live, id, a.joints[0]))
  }
  function render(view: HabitatView, visible: boolean) {
    const live = visible && stage()?.physics()
    root.hidden = !live
    if (!live) return
    const focus = root.contains(document.activeElement) ? document.activeElement?.id : undefined
    world = view.spec.meta.id
    root.inert = current().status !== 'idle'
    body.replaceChildren()
    gauges.clear()
    engines.clear()
    const drivers = el('div', undefined, 'mechanics-engines')
    drivers.setAttribute('role', 'group')
    drivers.setAttribute('aria-label', '物理引擎')
    for (const ext of plugins.physics.list()) {
      if (ext.tier === 'simulation-bridge') continue
      const label =
        ext.id === 'kinematic-ecs'
          ? 'L1 运动学'
          : ext.id === 'physics-dynamics'
            ? 'L2 动力学'
            : ext.title
      const b = button(label, () => {
        stage()?.switchPhysics(ext.id)
        update()
      })
      b.title = ext.title
      if (ext.id === 'kinematic-ecs') b.setAttribute('aria-label', 'L1 轻量运动学')
      if (ext.id === 'physics-dynamics') b.setAttribute('aria-label', 'L2 动力学插件')
      b.id = 'provider-' + ext.id
      b.dataset.engine = ext.id
      engines.set(ext.id, b)
      drivers.append(b)
    }
    body.append(drivers)
    const joints = el('div', undefined, 'mechanics-joints')
    for (const { id, articulation: a } of live.scene.objects) {
      for (const j of a?.joints ?? []) {
        const key = id + '_' + j.id
        const [lo, hi] = j.range
        const open = view.facts[key] > (lo + hi) / 2
        const verb =
          j.type === 'prismatic'
            ? open
              ? '推回'
              : '拉开'
            : j.id === 'dial'
              ? open
                ? '复位'
                : '转动'
              : open
                ? '关上'
                : '打开'
        const title = names[j.id] ?? j.id
        const b = button('', () => {
          const active = stage()?.physics()
          if (active) return run(toggle(active, id, j))
        })
        b.id = 'joint-' + key
        b.dataset.joint = key
        b.setAttribute('aria-label', verb + title)
        const value = el('output')
        value.dataset.reading = key
        gauges.set(key, { value, unit: j.type === 'revolute' ? '°' : 'm' })
        b.append(el('span', title), value, el('span', verb, 'mechanics-verb'))
        joints.append(b)
      }
    }
    body.append(joints)
    const rows = el('div', undefined, 'mechanics-slots')
    for (const { key, owner, slot, item, stored, command } of containers(live)) {
      const gate = slot.requiresJoint
      const blocked = gate && view.facts[owner.id + '_' + gate.id] < gate.min
      const label = view.spec.widgets?.find((w) => w.id === item)?.title ?? item ?? '物件'
      const b = button('', () => run(command))
      b.id = 'slot-' + key
      b.dataset.slot = key
      b.dataset.occupied = String(!!stored)
      const kind = gate?.id === 'door' ? '烤盘' : gate?.id === 'slide' ? '柜内' : slot.id
      const status = stored ? (blocked ? '锁定' : '已放入') : '空'
      b.append(el('span', kind + '　' + status), el('strong', (stored ? '取出' : '放入') + label))
      rows.append(b)
    }
    if (rows.children.length) body.append(rows)
    update()
    if (focus) document.getElementById(focus)?.focus({ preventScroll: true })
  }
  return { render, pick, update }
}
