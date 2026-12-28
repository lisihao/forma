import { hasMechanism } from '../composer/mechanics'
import * as THREE from 'three'
import { compileExpression } from '../engine/expression'
import { physicsLayer } from './physics-layer'
import { slotPosition } from '../physics/geometry'
import type { PhysicsObservation, PhysicsScene, PhysicsState, Vec3 } from '../physics/types'
import { interactionLayer } from './interaction-layer'
import type { Snapshot } from '../ecs/transfer'
import { desk, widgetConfig, type HabitatView } from '../composer/habitat'
import { plugins } from '../plugins/catalog'
import type { Mount } from '../plugins/registry'
import type { WidgetInstance } from '../plugins/types'

type Surface =
  | { scene: THREE.Scene; request(): void; watchCasters(root: THREE.Group): void; shadow?(): void }
  | { panel: HTMLElement }
type Mounted = {
  type: string
  title?: string
  instance: Mount<WidgetInstance>
  group?: THREE.Group
  anchor?: THREE.Vector3
  ecs?: boolean
}

/** One set of leases per viewport. A detached component cannot emit an action
 * into the next app, another portal, or a replacement using the same id. */
export function widgetSurface(
  target: Surface,
  dispatch: (id: string, action: string) => boolean | void,
  changedGeometry?: (id: string) => void,
  report?: (message: string) => void,
) {
  const mounted = new Map<string, Mounted>()
  // The Workspace already owns the settled revision. Only the picture follows
  // the liquid surface during a pour; no animation callback can commit data.
  const readings = new Map<string, ((value: number) => void)[]>()
  let owner: object | undefined
  let projection: ReturnType<typeof interactionLayer> | undefined
  let mechanics: ReturnType<typeof physicsLayer> | undefined
  function projectPhysics(scene: PhysicsScene, view: PhysicsObservation) {
    const stored = new Map<string, Vec3>()
    for (const object of scene.objects) {
      const { id, articulation: a } = object
      if (!a) continue
      const m = mounted.get(id)
      m?.instance.call('articulate', (widget) => widget.articulate?.(object, view))
      for (const joint of a.joints) {
        const key = id + '_' + joint.id
        for (const read of readings.get(key) ?? []) read(view.joints[key])
      }
      for (const slot of a.slots) {
        const key = id + '_' + slot.id,
          item = view.slots[key]
        if (item) {
          const p = slotPosition(object, slot, view)
          p[1] += view.heights[key] ?? 0
          stored.set(item, p)
        }
        const gate = slot.requiresJoint && a.joints.find((j) => j.id === slot.requiresJoint!.id)
        if (gate)
          for (const read of readings.get(key + '_closed') ?? [])
            read(Number(!!item && view.joints[id + '_' + gate.id] === gate.range[0]))
      }
    }
    // The existing transfer projection owns ECS models, including their liquid.
    projection?.slots(stored)
    for (const item of scene.objects) {
      const m = mounted.get(item.id)
      if (!m?.group || !m.anchor || m.ecs) continue
      const p = stored.get(item.id) ?? item.position
      m.group.scale.setScalar(item.size && m.type === 'forge' ? Math.max(...item.size) / 0.5 : 1)
      m.group.position
        .set(desk.x + p[0], desk.top + p[1], desk.z + p[2])
        .sub(m.anchor.clone().multiply(m.group.scale))
    }
  }
  function clear() {
    for (const m of [...mounted.values()].reverse()) m.instance.dispose()
    projection?.dispose()
    projection = undefined
    mechanics?.dispose()
    mechanics = undefined
    mounted.clear()
    readings.clear()
    owner = undefined
  }
  function sync(view: HabitatView, current: object) {
    readings.clear()
    const declarations = view.spec.widgets ?? []
    const physical = declarations.some(hasMechanism)
    let changed = false
    if (owner !== current) {
      changed = !!mounted.size
      clear()
      owner = current
    }
    for (const [id, m] of mounted) {
      const match = declarations.find((w) => w.id === id)
      if (!m.instance.active || !match || match.type !== m.type || match.title !== m.title) {
        m.instance.dispose()
        mounted.delete(id)
        changed = true
      }
    }
    for (const w of declarations) {
      const def = plugins.widgets.get(w.type)
      if (!def || ('panel' in target && !def.render2d)) continue
      let item = mounted.get(w.id)
      if (!item) {
        const group = 'scene' in target ? new THREE.Group() : undefined
        const section = 'panel' in target ? document.createElement('section') : undefined
        const instance = plugins.widgets.mount<WidgetInstance>(
          w.type,
          (extension, signal) => {
            const context = {
              id: w.id,
              title: w.title ?? extension.title,
              signal,
              desk,
              dispatch(action: string) {
                if (!signal.aborted && owner === current && mounted.get(w.id)?.instance.active)
                  return dispatch(w.id, action)
                return false
              },
              request() {
                if (!signal.aborted && 'scene' in target) target.request()
              },
              geometryChanged() {
                if (signal.aborted || owner !== current || !group || !('scene' in target)) return
                target.watchCasters(group)
                target.shadow?.()
                changedGeometry?.(w.id)
                target.request()
              },
              error(message: string) {
                if (!signal.aborted && owner === current) report?.(message)
              },
            }
            if ('scene' in target && group) {
              target.scene.add(group)
              return extension.mount({ ...context, root: group })
            }
            if (!section || !('panel' in target)) throw Error('Missing widget surface')
            section.dataset.widget = w.id
            const title = document.createElement('h3')
            title.textContent = context.title
            section.append(title)
            target.panel.append(section)
            return extension.render2d!({ ...context, root: section })
          },
          () => {
            group?.removeFromParent()
            section?.remove()
          },
        )
        if (!instance) continue
        item = { type: w.type, title: w.title, instance, group }
        mounted.set(w.id, item)
        changed = true
      }
      const config = widgetConfig(w, view.spec.widgets)
      if (item.group) {
        const entity = view.spec.ecs?.find((row) => row.id === w.id)
        item.ecs = !!entity
        if (entity || (physical && (w.articulation || w.size))) {
          const position =
            config && typeof config === 'object' && 'position' in config ? config.position : undefined
          const [x, z] =
            Array.isArray(position) && position.length === 2 && position.every(Number.isFinite)
              ? position
              : [entity?.transform.x ?? 0, entity?.transform.z ?? 0]
          item.anchor = new THREE.Vector3(desk.x + x, desk.top, desk.z + z)
        } else if (item.anchor) {
          item.group.position.setScalar(0)
          item.group.rotation.set(0, 0, 0)
          item.group.scale.setScalar(1)
          item.anchor = undefined
        }
      }
      const instance = item.instance
      const draw = (shown: HabitatView) =>
        instance.call('update', (widget) => widget.update({ config, view: structuredClone(shown) }))
      draw(view)
      const rule = item.group && def.rule?.(config)
      if (rule && (rule.metric.endsWith('_level') || (physical && rule.metric.includes('_')))) {
        const name = rule.metric
        const condition = compileExpression(rule.when, { [name]: {} })
        let last = condition.evaluate(view.facts)
        const listeners = readings.get(name) ?? []
        listeners.push((value) => {
          const next = condition.evaluate({ [name]: value })
          if (last === next) return
          last = next
          draw({ ...view, facts: { ...view.facts, [name]: value } })
        })
        readings.set(name, listeners)
      }
      if (!item.instance.active) changed = true
      if (item.group && 'scene' in target) target.watchCasters(item.group)
    }
    if ('scene' in target && view.spec.ecs?.some((e) => mounted.get(e.id)?.instance.active)) {
      projection ??= interactionLayer(
        target.scene,
        (id) => mounted.get(id),
        (id, value) => {
          for (const read of readings.get(id.replace('/', '_') + '_level') ?? []) read(value)
        },
      )
      projection.sync(view.spec.ecs)
    } else if (projection) {
      projection.dispose()
      projection = undefined
      changed = true
    }
    if (physical && 'scene' in target) {
      mechanics ??= physicsLayer(current, projectPhysics, report)
      if (mechanics.sync(view.spec)) changed = true
    } else if (mechanics) {
      mechanics.dispose()
      mechanics = undefined
      projection?.slots()
      changed = true
    }
    return changed
  }
  function pickPart(ray: THREE.Raycaster) {
    let nearest: { name: string; id: string; distance: number } | undefined
    for (const [id, { instance }] of mounted) {
      const hit = instance.call('pickPart', (w) => w.pickPart?.(ray))
      if (hit && (!nearest || hit.distance < nearest.distance)) nearest = { id, ...hit }
    }
    return nearest
  }
  return {
    sync,
    clear,
    focus: (id?: string) => projection?.focus(id),
    play: (snapshot: Snapshot) => projection?.play(snapshot),
    moving: () => !!projection?.moving() || !!mechanics?.moving(),
    step(now: number) {
      const moved = projection?.moving() && projection.step(now)
      return mechanics?.step(now) || moved
    },
    physics: () => mechanics?.read(),
    switchPhysics: (id: string) => mechanics?.switch(id),
    playPhysics: (motion: PhysicsState) => mechanics?.play(motion),
    interaction: () => projection?.diagnostics(),
    visible(value: boolean) {
      if (projection) projection.root.visible = value
      for (const { group } of mounted.values()) if (group) group.visible = value
    },
    capture(id: string) {
      const lease = mounted.get(id)?.instance
      return () => !!lease?.active && mounted.get(id)?.instance === lease
    },
    diagnostics() {
      return Object.fromEntries(
        [...mounted].map(([id, { instance }]) => [
          id,
          instance.call('diagnostics', (widget) => widget.diagnostics?.()),
        ]),
      )
    },
    parts(id: string) {
      return mounted.get(id)?.instance.call('parts', (w) => w.parts?.()) ?? []
    },
    inspectParts(id: string, open: boolean, part?: string) {
      projection?.explode(open ? id : undefined)
      mounted.get(id)?.instance.call('inspectParts', (w) => w.inspectParts?.(open, part))
    },
    pickPart,
    pick(ray: THREE.Raycaster) {
      if (mechanics) {
        const hit = pickPart(ray)
        if (hit) return 'widget:' + hit.id + ':part/' + encodeURIComponent(hit.name)
      }
      for (const [id, { instance }] of mounted) {
        const action = instance.call('pick', (widget) => widget.pick?.(ray))
        if (typeof action === 'string' && action) return 'widget:' + id + ':' + action
      }
    },
    target(id: string, part?: string) {
      const group = mounted.get(id)?.group
      if (!group || !mounted.get(id)?.instance.active) return undefined
      group.updateWorldMatrix(true, true)
      if (!part) {
        const box = new THREE.Box3().setFromObject(group)
        return box.isEmpty()
          ? group.getWorldPosition(new THREE.Vector3())
          : box.getCenter(new THREE.Vector3())
      }
      const box = new THREE.Box3()
      group.traverse((node) => {
        if (node.userData.partName === part || node.name === part)
          box.union(new THREE.Box3().setFromObject(node))
      })
      return box.isEmpty() ? undefined : box.getCenter(new THREE.Vector3())
    },
    centers() {
      const centers = new Map<string, THREE.Vector3>()
      for (const [id, m] of mounted) {
        if (!m.instance.active || !m.group) continue
        const box = new THREE.Box3().setFromObject(m.group)
        if (!box.isEmpty()) centers.set('widget/' + id, box.getCenter(new THREE.Vector3()))
      }
      return centers
    },
  }
}
