import { desk, widgetConfig, type HabitatSpec } from '../composer/habitat'
import { plugins } from '../plugins/catalog'
import { readSnapshot, type SceneEntity, type Point, type WorldSnapshot } from './schema'

type Facts = Pick<SceneEntity, 'state'> & {
  capabilities?: string[]
  bounds?: Point
  offset?: Point
}
export type WidgetDescription = Facts & {
  position: [number, number]
  parts?: (Facts & { key: string; title: string })[]
}

// Habitat v1 widget IDs have no hyphens. Avoid index-based IDs and don't
// reuse ephemeral triangles, GPU handles or display labels for addressing.
export function componentId(owner: string, key: string) {
  if (!/^[a-z][a-z0-9_]{0,23}$/.test(owner) || !/^[a-z][a-z0-9_-]{0,37}$/.test(key))
    throw Error('无效的物件或部件标识')
  return owner + '--' + key
}

/** Only explicitly published fields enter the graph. Ordinary widgets have
 * a root identity without publishing their untrusted config or private data. */
export function componentSnapshot(
  spec: Pick<HabitatSpec, 'widgets'>,
  fixtures: readonly SceneEntity[] = [],
): WorldSnapshot {
  const entities: SceneEntity[] = [...fixtures]
  for (const w of spec.widgets ?? []) {
    const ext = plugins.widgets.get(w.type)
    if (!ext) continue
    const config = widgetConfig(w, spec.widgets)
    const descriptor = ext.describe
      ? plugins.widgets.invoke(w.type, (d) => d.describe!(config), 'describe')
      : undefined
    const pos =
      config && typeof config === 'object' && 'position' in config ? config.position : undefined
    const [x, z] =
      descriptor?.position ??
      (Array.isArray(pos) && pos.length === 2 && pos.every(Number.isFinite) ? pos : [0, 0])
    const base: Point = [desk.x + x, desk.top, desk.z + z]
    const instanceOf = w.asset ?? 'asset://widget/' + w.type + '@1'
    function add(id: string, kind: string, title: string, facts: Facts, part: boolean) {
      const [dx, dy, dz] = facts.offset ?? [0, 0, 0]
      entities.push({
        id,
        kind,
        instanceOf,
        labels: { zh: title, en: id },
        aliases: { zh: [], en: [] },
        tags: [w.type],
        position: [base[0] + dx, base[1] + dy, base[2] + dz],
        bounds: facts.bounds ?? w.size ?? [0.001, 0.001, 0.001],
        state: facts.state,
        capabilities: facts.capabilities ?? [],
        relations: part ? [{ kind: 'partOf', targetId: w.id }] : [],
      })
    }
    add(
      w.id,
      w.type,
      w.title ?? ext.title,
      descriptor ?? { state: {}, capabilities: Object.keys(ext.actions ?? {}) },
      false,
    )
    for (const part of descriptor?.parts ?? [])
      add(componentId(w.id, part.key), part.key, part.title, part, true)
  }
  return readSnapshot({ actor: { at: 'desk', origin: [desk.x, desk.top, desk.z], reach: 0 }, entities })
}
