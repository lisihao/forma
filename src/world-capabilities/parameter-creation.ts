import { readHabitat } from '../composer/habitat'
import type { StudioSession } from '../composer/studio'
import { assemblyTarget } from '../world-planner/assembly'
import { componentWorld } from '../world-planner/components'

/** Immutable authority request; only an explicitly published scalar can be read. */
export type ParameterCreation = Readonly<{
  session: StudioSession
  revision: number
  owner: string
  part?: string
  key: string
  title: string
  partTitle: string
  label: string
  unit: string
  value: number
  scale: number
}>

export function parameterCreation(
  session: StudioSession,
  owner: string,
  part: string | undefined,
  key: string,
): ParameterCreation {
  if (session.status !== 'idle') throw Error('stale_preview')
  const spec = readHabitat(session.current).spec
  const model = assemblyTarget(spec, owner)
  const p = model?.parameters.find((row) => row.key === key)
  const id = part ? owner + '--' + part : owner
  const entity = componentWorld(spec, 0).entities.find((row) => row.id === id)
  const value = entity?.state[key]
  if (!model || !p || !entity?.capabilities.includes('set_parameter') || typeof value !== 'number')
    throw Error('stale_target')
  // Decimal scale is derived from declared values; no rounding may change the ABI.
  const values = [p.min, p.max, p.step, value]
  const scale = [1, 10, 100, 1000, 10000, 100000, 1000000].find((n) =>
    values.every(
      (v) =>
        Number.isFinite(v) &&
        Math.abs(v * n - Math.round(v * n)) < 1e-7 &&
        Math.abs(v * n) <= 2147483647,
    ),
  )
  if (!scale) throw Error('该参数无法用当前整数精度安全计算。')
  return Object.freeze({
    session,
    revision: session.revision,
    owner,
    ...(part ? { part } : {}),
    key,
    title: model.title,
    partTitle: entity.labels.zh,
    label: p.label,
    unit: p.unit,
    value,
    scale,
  })
}

export function checkParameterCreation(target: ParameterCreation, current: StudioSession) {
  if (target.session !== current || current.revision !== target.revision || current.status !== 'idle')
    throw Error('stale_preview')
  const latest = parameterCreation(current, target.owner, target.part, target.key)
  if (latest.scale !== target.scale || latest.value !== target.value) throw Error('stale_preview')
}
