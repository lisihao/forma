import { dependencyClosure, requestedEntries, type ExtensionEntry } from './selection'
import { plugins } from './runtime'
import type { FormaPlugin } from './types'
import { presetFor } from '../habitat/presets'

export type ReviewedEntry = ExtensionEntry & {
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
