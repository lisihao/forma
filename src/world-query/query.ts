import { assertPlainData } from '../modeling/plain-data'
import {
  queryFilterSchema,
  readSnapshot,
  type Point,
  type QueryFilter,
  type WorldSnapshot,
} from './schema'

export const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const fold = (s: string) => s.normalize('NFKC').toLowerCase()

/** Match validated facts only. The executor uses the same predicate before any display limit. */
export function selectEntities({ entities }: WorldSnapshot, filter: QueryFilter) {
  const { near, relation, text, alias } = filter
  const center =
    near && ('position' in near ? near.position : entities.find((e) => e.id === near.id)?.position)
  if (near && !center) return []
  return entities
    .filter((e) => {
      if (filter.id && filter.id !== e.id) return false
      if (filter.kind && filter.kind !== e.kind) return false
      if (filter.capability && !e.capabilities.includes(filter.capability)) return false
      if (filter.tags && !filter.tags.every((tag) => e.tags.includes(tag))) return false
      if (
        center &&
        near &&
        (('id' in near && near.id === e.id) || distance(e.position, center) > near.radius)
      )
        return false
      if (
        relation &&
        !e.relations.some(
          (r) =>
            (!relation.kind || relation.kind === r.kind) &&
            (!relation.targetId || relation.targetId === r.targetId),
        )
      )
        return false
      if (
        filter.state &&
        !Object.entries(filter.state).every(([k, v]) => Object.hasOwn(e.state, k) && e.state[k] === v)
      )
        return false
      const synonyms = [...e.aliases.zh, ...e.aliases.en]
      if (alias && !synonyms.some((s) => fold(s) === fold(alias))) return false
      return (
        !text ||
        [e.id, e.labels.zh, e.labels.en, e.kind, ...synonyms, ...e.tags, ...e.capabilities].some((s) =>
          fold(s).includes(fold(text)),
        )
      )
    })
    .sort((a, b) => {
      const byDistance = center ? distance(a.position, center) - distance(b.position, center) : 0
      return byDistance || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    })
}

/** Detached, bounded facts. No full IR, code, meshes, camera or actor description. */
export function queryWorld(snapshot: WorldSnapshot, filter: QueryFilter = {}) {
  assertPlainData(filter)
  const parsed = queryFilterSchema.parse(filter)
  return selectEntities(readSnapshot(snapshot), parsed)
    .slice(0, parsed.limit ?? 8)
    .map(({ id, instanceOf, kind, labels, position, state, relations, capabilities }) => ({
      id,
      instanceOf,
      kind,
      labels,
      position,
      state,
      relations,
      capabilities,
    }))
}
