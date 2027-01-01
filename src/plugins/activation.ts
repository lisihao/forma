import { dependencyClosure, requestedEntries, type ExtensionEntry } from './selection'
import { plugins } from './runtime'
import type { FormaPlugin } from './types'
import { presetFor } from '../habitat/presets'

type ActorAssets = { id: string; resources?: string[]; fallback?: string[]; legacyAssets?: boolean }
export type ReviewedEntry = ExtensionEntry & {
  actors?: ActorAssets[]
  aiFor?: string[]
  load: () => Promise<{ default: FormaPlugin }>
}
let pending: ReviewedEntry[] = []
let acquiring: Promise<void> | undefined

/** The build derives this table from registered S0 contributions. No downloaded
 * blueprint, saved project or URL can supply an import path. Other entry points,
 * Node and portable players keep the synchronous complete registry. */
export async function browserExtensions(entries: ReviewedEntry[]) {
  const route =
    typeof document === 'undefined' ||
    !document.querySelector('meta[name="forma-habitat"]') ||
    document.getElementById('portable')
      ? undefined
      : presetFor(location.hash)
  const linked = await route?.load()
  const active = requestedEntries(entries, linked?.default)
  pending = entries.filter((e) => !active.includes(e))
  return Promise.all(active.map(async (e) => (await e.load()).default))
}

// A declared fallback contributes metadata without fetching its implementation.
export function pendingActor(id: string) {
  return pending.flatMap((e) => e.actors ?? []).find((actor) => actor.id === id)
}
export function needsCatalog() {
  return pending.length > 0
}
// Opening the parameter editor needs the local compute port, not the full
// asset/actor catalog. Serialize installs if two tools open concurrently.
export async function ensureCatalog(ports?: readonly string[]) {
  while (acquiring) await acquiring
  const subset = ports ? dependencyClosure(pending, ports) : pending
  if (!subset.length) return
  acquiring = Promise.all(subset.map(async (e) => (await e.load()).default))
    .then((extensions) => {
      for (const extension of extensions) plugins.install(extension)
      pending = pending.filter((entry) => !subset.includes(entry))
    })
    .finally(() => {
      acquiring = undefined
    })
  return acquiring
}

// Read only matching providers. Their heavy drivers and assets remain lazy.
export async function ensureTools(widgets: readonly string[]) {
  const wanted = pending.filter((e) => e.aiFor?.some((x) => x === '*' || widgets.includes(x)))
  if (wanted.length) await ensureCatalog(wanted.flatMap((e) => e.ports))
}
