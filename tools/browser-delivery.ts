import type { Plugin } from 'vite'
import { parameters, initialTileSettings, wasmPath } from '../plugins/material-matsynth/kernel'
import { materialWorker } from '../plugins/material-matsynth/worker'
import { gzipSync, gunzipSync } from 'node:zlib'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { linkedWorlds } from '../src/habitat/presets'
import { requestedEntries, type ExtensionEntry } from '../src/plugins/selection'
import { worldFurnishingPlan } from '../src/habitat/stage-resources'
import type { PluginRuntime } from '../src/plugins/runtime'

type Pack = [url: string, ...[string, number][]]
type Profile = {
  kernel?: string
  scripts: string[]
  packs: number[]
  start?: number
  warm?: readonly (readonly number[])[]
}
type Table = { worker: string; profiles: Record<string, Profile>; packs: Pack[] }

// This function is serialized in the static HTML head. Use only browser APIs.
// Each path is validated by readWorldResource. A failed speculative fetch does
// not prevent a later retry. Never cache a rejected promise.
function bootstrap({ profiles, packs, worker }: Table) {
  const selected = profiles[location.hash.slice(1)]
  if (!selected || !/^https?:$/.test(location.protocol)) return
  // The application enables the full font as soon as its 3D view is mounted.
  document.documentElement.dataset.preparing = ''
  // Create the production canvas context while loading modules. The renderer
  // subsequently obtains this same context with the same attributes.
  document.addEventListener(
    'readystatechange',
    () => {
      document
        .querySelector<HTMLCanvasElement>('canvas#scene')
        ?.getContext('webgl2', { antialias: true, alpha: false })
    },
    { once: true },
  )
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
  // Warm the real tile worker while the renderer is in flight. This cache
  // accepts only matching recipe keys, is one-shot and never outlives the page.
  const kernel = selected.kernel
  if (kernel && selected.warm?.length && lookup.has(kernel)) {
    const args = selected.warm
    const controller = new AbortController()
    const warm = lookup.get(kernel)!()
      .then(async (bytes) => {
        const link = URL.createObjectURL(new Blob([worker], { type: 'text/javascript' }))
        let client: Worker
        try {
          client = new Worker(link, { name: 'Forma material warm-up' })
        } finally {
          URL.revokeObjectURL(link)
        }
        try {
          return await new Promise<Map<string, { buffer: ArrayBuffer; ms: number }>>(
            (resolve, reject) => {
              const result = new Map<string, { buffer: ArrayBuffer; ms: number }>()
              controller.signal.addEventListener('abort', () => reject(Error('cancelled')), {
                once: true,
              })
              controller.signal.throwIfAborted()
              client.onerror = reject
              client.onmessage = ({ data }) => {
                if (data.error) return reject(Error(data.error))
                if (data.ready !== true) {
                  if (data.index !== result.size || !Number.isFinite(data.ms))
                    return reject(Error('tile order'))
                  result.set(args[data.index].join(','), { buffer: data.buffer, ms: data.ms })
                }
                if (result.size === args.length) resolve(result)
                else client.postMessage({ index: result.size, args: args[result.size] })
              }
              client.postMessage({ bytes }, [bytes.buffer])
            },
          )
        } finally {
          client.terminate()
        }
      })
      .catch(() => undefined)
    const stop = () => controller.abort()
    window.addEventListener('pagehide', stop, { once: true })
    const timeout = window.setTimeout(stop, 30000)
    void warm.finally(() => {
      window.clearTimeout(timeout)
      window.removeEventListener('pagehide', stop)
    })
    let once: typeof warm | undefined = warm
    Object.defineProperty(window, '__formaWarmTiles', {
      value: async (keys: string[]) => {
        const work = once
        once = undefined
        const values = await work
        if (values && keys.every((key) => values.has(key))) return keys.map((key) => values.get(key))
      },
    })
  }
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
        const table: Table = { worker: materialWorker, profiles: {}, packs: [] }
        const assets = new Map<string, number>()
        const pack = (paths: string[], probe?: string) => {
          const key = JSON.stringify([paths, probe])
          const previous = assets.get(key)
          if (previous !== undefined) return previous
          const files = paths.map((path) => {
            if (!/^\/(habitat|objects|plugins)\/[\w./-]+$/.test(path) || path.includes('..'))
              throw Error('Invalid resource path')
            const file = resolve('public' + path)
            this.addWatchFile(file)
            return readFileSync(file)
          })
          if (probe) {
            // Ship the actual 8px mip first and retain the complete probe with
            // the desk upgrade. Never generate a second reflection from a
            // partially populated scene.
            if (!/^\/(habitat|plugins)\/[\w./-]+$/.test(probe) || probe.includes('..'))
              throw Error('Invalid probe path')
            const raw = gunzipSync(readFileSync(resolve('public' + probe)))
            const face = (32 * 32 + 16 * 16 + 8 * 8) * 8
            if (raw.length !== face * 6) throw Error('Invalid reflection probe')
            // PMREM expects all levels at upload time. Expand by nearest
            // neighbour at build time, where repeated pixels deflate cheaply.
            const small = Buffer.alloc(raw.length)
            let cursor = 0
            for (let i = 1; i <= 6; i++)
              for (const size of [32, 16, 8])
                for (let y = 0; y < size; y++)
                  for (let x = 0; x < size; x++) {
                    const pixel = Math.floor((y * 8) / size) * 8 + Math.floor((x * 8) / size)
                    const offset = i * face - (64 - pixel) * 8
                    raw.copy(small, cursor, offset, offset + 8)
                    cursor += 8
                  }
            files.push(gzipSync(small))
            paths = [...paths, probe + '#preview']
          }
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
        // An entry may be a tiny facade re-exporting a shared implementation.
        // Preload the entry URL too, so the browser never waits a second RTT.
        for (const file of Object.values(output))
          if (file.type === 'chunk' && file.facadeModuleId)
            modules.set(file.facadeModuleId, './' + file.fileName)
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
          const upgrades: string[] = []
          const plan = worldFurnishingPlan(plugins.worlds.get(spec.world.skin))
          if (plan.kind === 'desk') {
            const kernels = selected.flatMap((e) =>
              e.port === 'widgets' ? (e.resources?.filter((p) => p.endsWith('.wasm')) ?? []) : [],
            )
            const tileIds = new Set<string>()
            for (const obj of spec.objects) {
              if (obj.kind !== 'widget') continue
              const port = plugins.widgets.get(obj.type)
              if (!port?.initialMaterials) continue
              for (const recipe of port.initialMaterials(port.schema.parse(obj.config)))
                tileIds.add(recipe)
            }
            if (tileIds.size && tileIds.size <= 8)
              profile.warm = [...tileIds].map((material) =>
                parameters({ material, ...initialTileSettings }),
              )
            // Only warm the compact kernel when every initial recipe is
            // supported. It is deliberately NOT an alias for the full module.
            const architecture = '/plugins/material-matsynth/architecture.wasm'
            const supported = new Set(['oak', 'brick', 'drywall', 'stone', 'brushed_steel'])
            if (profile.warm && kernels.includes(wasmPath)) {
              const compact = [...tileIds].every((id) => supported.has(id))
              profile.kernel = compact ? architecture : wasmPath
              if (compact)
                for (let i = 0; i < kernels.length; i++)
                  if (kernels[i] === wasmPath) kernels[i] = architecture
            }
            const preview = plan.previewPaths
            const environment = plugins.worlds.get(spec.world.skin)?.furnishing?.environment
            const early = preview.length ? preview : plan.paths
            profile.start = pack(
              [...new Set([...early, ...kernels])],
              preview.length ? environment : undefined,
            )
            profile.packs.push(profile.start)
            if (preview?.length) upgrades.push(...plan.paths.filter((p) => !early.includes(p)))
          }
          for (const e of selected) {
            if (!(
              (e.port === 'actors' && e.id === spec.world.character.actor) ||
              (e.port === 'worlds' && e.id === spec.world.skin)
            ))
              continue
            const images = e.resources?.filter((p) => /\.(webp|png|jpg)$/.test(p)) ?? []
            if (images.length > 1) {
              if (e.port === 'worlds' && plan.kind === 'desk') upgrades.push(...images)
              else profile.packs.push(pack(images))
            }
          }
          if (upgrades.length) profile.packs.push(pack([...new Set(upgrades)]))
        }
        const favicon =
          'data:image/svg+xml;base64,' + readFileSync('public/forma.svg').toString('base64')
        const source =
          '(' + bootstrap.toString() + ')(' + JSON.stringify(table).replaceAll('<', '\\u003c') + ')'
        page.source = String(page.source)
          .replaceAll('./forma.svg', favicon)
          .replace(
            /<meta charset="utf-8"\s*\/?>/i,
            (meta) => meta + '\n<script>' + source + '</script>',
          )
      },
    },
  }
}
