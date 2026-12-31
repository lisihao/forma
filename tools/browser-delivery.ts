import type { Plugin } from 'vite'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { linkedWorlds } from '../src/habitat/presets'
import { requestedEntries, type ExtensionEntry } from '../src/plugins/selection'
import { worldFurnishingPlan } from '../src/habitat/stage-resources'
import type { PluginRuntime } from '../src/plugins/runtime'

type Pack = [url: string, ...[string, number][]]
type Profile = { scripts: string[]; packs: number[]; start?: number }
type Table = { profiles: Record<string, Profile>; packs: Pack[] }

// This function is serialized in the static HTML head. Use only browser APIs.
// Each path is validated by readWorldResource. A failed speculative fetch does
// not prevent a later retry. Never cache a rejected promise.
function bootstrap({ profiles, packs }: Table) {
  const selected = profiles[location.hash.slice(1)]
  if (!selected || !/^https?:$/.test(location.protocol)) return
  const lookup = new Map<string, () => Promise<Uint8Array>>()
  for (const i of selected.packs) {
    const [url, ...members] = packs[i]
    let size = 0
    let pending: Promise<Uint8Array> | undefined
    const read = () =>
      (pending ??= fetch(url, { redirect: 'error', credentials: 'same-origin' })
        .then(async (r) => {
          if (!r.ok) throw Error('无法打开资源组 ' + url)
          const bytes = new Uint8Array(await r.arrayBuffer())
          if (bytes.length !== size) throw Error('资源组长度不符 ' + url)
          return bytes
        })
        .catch((e) => {
          pending = undefined
          throw e
        }))
    for (const [key, length] of members) {
      const at = size
      size += length
      lookup.set(key, async () => (await read()).slice(at, at + length))
    }
    if (i === selected.start) void read().catch(() => {})
  }
  Object.defineProperty(window, '__formaResource', { value: (key: string) => lookup.get(key)?.() })
  for (const href of selected.scripts) {
    const link = document.createElement('link')
    link.rel = 'modulepreload'
    link.href = href
    link.crossOrigin = 'anonymous'
    document.head.append(link)
  }
}

/** The hash never reaches the server. Resolve immutable pack membership and
 * module preload links from the same data + reviewed S0 ports as the runtime.
 * Split by lifetime so actor/terrain downloads never block furnishing. */
export function delivery(get: () => { plugins: PluginRuntime; entries: ExtensionEntry[] }): Plugin {
  return {
    name: 'forma-resource-groups',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_, output) {
        const page = output['habitat.html']
        if (page?.type !== 'asset') return
        const { plugins, entries } = get()
        const table: Table = { profiles: {}, packs: [] }
        const assets = new Map<string, number>()
        const pack = (paths: string[]) => {
          const key = JSON.stringify(paths)
          const previous = assets.get(key)
          if (previous !== undefined) return previous
          const files = paths.map((path) => {
            if (!/^\/(habitat|objects|plugins)\/[\w./-]+$/.test(path) || path.includes('..'))
              throw Error('Invalid resource path')
            const file = resolve('public' + path)
            this.addWatchFile(file)
            return readFileSync(file)
          })
          const ref = this.emitFile({ type: 'asset', name: 'world.bin', source: Buffer.concat(files) })
          const entry: Pack = ['./' + this.getFileName(ref)]
          files.forEach((file, i) => entry.push([paths[i], file.length]))
          const index = table.packs.push(entry) - 1
          assets.set(key, index)
          return index
        }
        const modules = new Map<string, string>()
        for (const file of Object.values(output))
          if (file.type === 'chunk')
            for (const id of file.moduleIds) modules.set(id, './' + file.fileName)
        for (const { id } of linkedWorlds) {
          const path = resolve('examples/habitat/' + id + '.world.json')
          const spec = JSON.parse(readFileSync(path, 'utf8'))
          const active = requestedEntries(entries, spec)
          const selected = plugins
            .list()
            .filter((e) => active.some((other) => other.id === e.id))
            .flatMap((e) => e.extensions)
          const scripts = new Set([
            modules.get(path),
            ...active.map((e) => modules.get(resolve('plugins', e.id, 'index.ts'))),
          ])
          // Preload shared leaf helpers with their entry, before JS execution.
          for (const url of scripts)
            if (url) {
              const file = output[url.slice(2)]
              if (file?.type === 'chunk') for (const dep of file.imports) scripts.add('./' + dep)
            }
          const profile: Profile = (table.profiles[id] = {
            scripts: [...scripts].filter((p): p is string => !!p),
            packs: [],
          })
          const plan = worldFurnishingPlan(plugins.worlds.get(spec.world.skin))
          if (plan.kind === 'desk') {
            const kernels = selected.flatMap((e) =>
              e.port === 'widgets' ? (e.resources?.filter((p) => p.endsWith('.wasm')) ?? []) : [],
            )
            const preview = plan.previewPaths
            const environment = plugins.worlds.get(spec.world.skin)?.furnishing?.environment
            const early = preview?.length
              ? [...preview, ...(environment ? [environment] : [])]
              : plan.paths
            profile.start = pack([...new Set([...early, ...kernels])])
            profile.packs.push(profile.start)
            if (preview?.length) profile.packs.push(pack(plan.paths.filter((p) => !early.includes(p))))
          }
          for (const e of selected) {
            if (!(
              (e.port === 'actors' && e.id === spec.world.character.actor) ||
              (e.port === 'worlds' && e.id === spec.world.skin)
            ))
              continue
            const images = e.resources?.filter((p) => /\.(webp|png|jpg)$/.test(p)) ?? []
            if (images.length > 1) profile.packs.push(pack(images))
          }
        }
        const favicon =
          'data:image/svg+xml;base64,' + readFileSync('public/forma.svg').toString('base64')
        const source =
          '(' + bootstrap.toString() + ')(' + JSON.stringify(table).replaceAll('<', '\\u003c') + ')'
        page.source = String(page.source)
          .replaceAll('./forma.svg', favicon)
          .replace('</head>', '<script>' + source + '</script>\n</head>')
      },
    },
  }
}
