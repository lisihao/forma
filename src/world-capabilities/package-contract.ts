import { homeConfig } from '../../plugins/world-co-built-home/config'
import type { HabitatView } from '../composer/habitat'
import { roomRegistry } from '../habitat/home-room'
import { componentSnapshot } from '../world-query'
import { readArchive } from './targets'
import {
  publicState,
  worldProjectionRequestSchema,
  worldProjectionSchema,
  type WorldProjection,
  type WorldProjectionRequest,
} from './package-schema'
export * from './package-schema'

export type WorldProjectionOptions = {
  worldRevision?: number
  capturedAt?: string
  budget?: WorldProjection['budget']
}

/** Construct an explicitly allowlisted snapshot. Local inputs and private archives are never read. */
export function buildWorldProjection(
  view: HabitatView,
  request: WorldProjectionRequest,
  options: WorldProjectionOptions = {},
): WorldProjection {
  const parsedRequest = worldProjectionRequestSchema.parse(request)
  const registry = homeConfig(view.spec) ? roomRegistry(view) : undefined
  const snapshot = registry ? registry.snapshot() : componentSnapshot(view.spec)
  const archive = readArchive(view.spec)
  const entities = snapshot.entities.map((row) => ({
    id: row.id,
    kind: row.kind,
    label: row.labels.zh,
    state: publicState.strip().parse(row.state),
    relations: row.relations.map(({ kind, targetId }) => ({ kind, targetId })),
    capabilities: [...row.capabilities],
  }))
  const selected = snapshot.entities.find((row) => row.id === parsedRequest.targetId)
  const publicSelected = entities.find((row) => row.id === parsedRequest.targetId)
  const installedCapabilities = (archive?.items ?? []).map(({ definition, binding }) => ({
    id: definition.id,
    version: definition.version,
    digest: definition.digest,
    targetId: binding.targetId,
    targetGeneration: binding.targetGeneration,
    verbs: [...definition.verbs],
  }))
  return worldProjectionSchema.parse({
    format: 'forma.world-projection/1',
    worldId: view.spec.meta.id,
    worldRevision: options.worldRevision ?? registry?.revision ?? 0,
    entityRevision: registry?.revision ?? options.worldRevision ?? 0,
    capturedAt: options.capturedAt ?? '1970-01-01T00:00:00.000Z',
    target:
      selected && publicSelected
        ? {
            id: publicSelected.id,
            kind: publicSelected.kind,
            instanceOf: selected.instanceOf,
            generation: archive?.targets.find((t) => t.id === selected.id)?.generation ?? 1,
            label: publicSelected.label,
            state: publicSelected.state,
            relations: publicSelected.relations,
          }
        : null,
    entities,
    installedCapabilities,
    availableRuntime: {
      id: 'wasm-local',
      abiVersion: 1,
      maxWasmBytes: 49152,
      maxMemoryBytes: 65536,
      maxTimeoutMs: 5000,
      maxOutputBytes: 1024,
      allowedEffects: ['show-summary'],
    },
    request: parsedRequest,
    budget: options.budget ?? { maxRepairs: 2, timeoutMs: 5000, allowRealModel: false },
  })
}
