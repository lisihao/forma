import { delivery } from './browser-delivery'
import type { ExtensionEntry } from '../src/plugins/selection'
import type { PluginRuntime } from '../src/plugins/runtime'
import { resolve } from 'node:path'
import { tsImport } from 'tsx/esm/api'
import type { Plugin } from 'vite'

/** Only the shipped browser build splits installed plugins. The source
 * composition root remains the single list used by CLI, dev and file://. */
export function browserPlugins(): Plugin[] {
  let manifest: { plugins: PluginRuntime; entries: ExtensionEntry[] }
  return [
    {
      name: 'forma-browser-plugins',
      apply: 'build',
      enforce: 'pre',
      async load(id) {
        if (id !== resolve('plugins/index.ts')) return
        const { plugins } = (await tsImport(
          '../src/plugins/catalog.ts',
          import.meta.url,
        )) as typeof import('../src/plugins/catalog')
        const enabled = plugins.list().filter((p) => !p.builtin)
        const entries: ExtensionEntry[] = []
        const rows = enabled.map((p) => {
          const ports = p.extensions.map((e) => e.port + ':' + e.id)
          const requires = new Set<string>()
          for (const e of p.extensions) {
            if (e.port === 'widgets')
              for (const dep of plugins.widgets.get(e.id)?.requires ?? [])
                requires.add(dep.port + ':' + dep.id)
            if (e.port === 'actors')
              for (const fallback of plugins.actors.get(e.id)?.fallback ?? [])
                requires.add('actors:' + fallback)
            if (e.port === 'widgets' && e.resources?.some((path) => path.endsWith('/matsynth.wasm')))
              requires.add('widgets:matsynth-swatch')
            if (e.port === 'widgets' && plugins.widgets.get(e.id)?.programs?.length)
              requires.add('affordances:wasm-local')
          }
          entries.push({ id: p.id, ports, requires: [...requires] })
          return (
            '{id:' +
            JSON.stringify(p.id) +
            ',ports:' +
            JSON.stringify(ports) +
            ',requires:' +
            JSON.stringify([...requires]) +
            ',load:()=>import(' +
            JSON.stringify('./' + p.id + '/index.ts') +
            ')}'
          )
        })
        manifest = { plugins, entries }
        return (
          "import {browserExtensions} from '../src/plugins/activation'; export default await browserExtensions([" +
          rows.join(',') +
          ']);'
        )
      },
    },
    delivery(() => manifest),
  ]
}

// Partition the actual static closure, not a filename list of scenes. Keep
// framework modules shared by an async S0 implementation outside the async
// catalog itself. Otherwise top-level await would wait on its own chunk.
export function habitatChunks() {
  let groups: Map<string, string> | undefined
  return {
    inlineChunks: { maxSize: 24000, maxDuplicatedSize: 64000 },
    groups: [
      {
        debugName: 'world-runtime',
        priority: 10,
        name(id: string, ctx: { getModuleInfo(id: string): { importedIds: string[] } | null }) {
          if (!groups) {
            groups = new Map()
            const reach = (root: string, seen = new Set<string>()) => {
              if (!seen.has(root)) {
                seen.add(root)
                for (const d of ctx.getModuleInfo(root)?.importedIds ?? []) reach(d, seen)
              }
              return seen
            }
            const main = resolve('src/habitat/app.ts')
            const core = reach(main)
            const catalog = resolve('plugins/index.ts')
            const split = new Set<string>()
            const ids = ctx.getModuleInfo(catalog) as { dynamicallyImportedIds?: string[] } | null
            for (const entry of ids?.dynamicallyImportedIds ?? []) reach(entry, split)
            for (const k of core) {
              if (!/\.(m?js|ts|json)$/.test(k) || k === main) continue
              if (
                k.includes('/node_modules/lucide/') ||
                k.includes('/node_modules/three/') ||
                k.includes('/node_modules/zod/')
              )
                groups.set(k, 'engine')
              else if (split.has(k)) groups.set(k, 'engine')
              else groups.set(k, 'habitat-core')
            }
          }
          if (groups.has(id)) return groups.get(id)
        },
      },
      { name: 'mesh-readers', priority: 1, test: /\/(?:GLTFLoader\.js|meshopt_decoder\.mjs)$/ },
    ],
  }
}
