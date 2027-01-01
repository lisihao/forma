import installed, { collect } from './motion/installed'
import circles, { collectSkills } from './showcase/installed'
import garments, { collectGarments } from './garment/installed'
import finishes, { collectRecipes } from './aesthetic/installed'
import { toolset } from '../src/plugins/ai-manifest'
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
      name: 'forma-motion-manifests',
      enforce: 'pre',
      load(id) {
        if (id === resolve('tools/showcase/installed.ts'))
          return 'export default ' + JSON.stringify(collectSkills())
        if (id === resolve('tools/garment/installed.ts'))
          return 'export default ' + JSON.stringify(collectGarments())
        if (id === resolve('tools/aesthetic/installed.ts'))
          return 'export default ' + JSON.stringify(collectRecipes())
        if (id === resolve('tools/motion/installed.ts'))
          return 'export default ' + JSON.stringify(collect())
      },
    },
    {
      name: 'forma-browser-plugins',
      apply: 'build',
      enforce: 'pre',
      async load(id) {
        if (id === resolve('src/plugins/authoring-plugins.ts')) return 'export default []'
        if (id !== resolve('plugins/index.ts')) return
        const { plugins } = (await tsImport(
          '../src/plugins/catalog.ts',
          import.meta.url,
        )) as typeof import('../src/plugins/catalog')
        const enabled = plugins.list().filter((p) => !p.builtin)
        const entries: ExtensionEntry[] = []
        const rows = enabled.map((p) => {
          const ports = p.extensions.map((e) => e.port + ':' + e.id)
          const collection = installed.some((d) => 'motion-' + d.id === p.id)
            ? 'motion-poise'
            : finishes.some((d) => 'finish-' + d.id === p.id) ||
                garments.some((d) => 'dress-' + d.id === p.id)
              ? 'actor-gnm-real'
              : circles.some((d) => 'circle-' + d.id === p.id)
                ? 'showcase-stage'
                : undefined
          const requires = new Set<string>()
          for (const e of p.extensions) {
            if (e.port === 'widgets')
              for (const dep of plugins.widgets.get(e.id)?.requires ?? [])
                requires.add(dep.port + ':' + dep.id)
            // Actor fallback ports are optional. A failed mount acquires its own
            // substitute. Portable exports still traverse the full fallback graph.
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
            ',aiFor:' +
            JSON.stringify(
              p.extensions.flatMap((e) =>
                e.port === 'affordances'
                  ? (toolset(plugins.affordances.get(e.id))?.forWidgets ?? [])
                  : [],
              ),
            ) +
            ',actors:' +
            JSON.stringify(
              p.extensions
                .filter((e) => e.port === 'actors')
                .map((e) => {
                  const actor = plugins.actors.get(e.id)
                  return {
                    id: e.id,
                    resources: e.resources,
                    fallback: actor?.fallback,
                    legacyAssets: actor?.legacyAssets,
                  }
                }),
            ) +
            ',load:()=>' +
            (collection
              ? "import('./" +
                collection +
                "/bundled').then(m=>({default:m.default.find(p=>p.id===" +
                JSON.stringify(p.id) +
                ')}))'
              : 'import(' + JSON.stringify('./' + p.id + '/index.ts') + ')') +
            '}'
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
      {
        // Keep the installed widget and its shared runtime together. Exports
        // and the parallax renderer remain separate, first-use-only imports.
        name: 'widget-assembly',
        priority: 3,
        test: /\/plugins\/widget-assembly\/(?:index|render|contact-ambient|aperture-daylight|screen)\.ts$/,
      },
      {
        name: 'surfaces',
        priority: 2,
        test: /\/plugins\/material-matsynth\/(?:architectural|finish|library|index|worker|kernel)\.ts$/,
      },
      {
        name: 'walkmesh',
        priority: 4,
        test: /\/(?:node_modules\/raysynapse\/dist|plugins\/nav-raysynapse\/provider\.ts)/,
      },
      { name: 'mesh-readers', priority: 1, test: /\/(?:GLTFLoader\.js|meshopt_decoder\.mjs)$/ },
    ],
  }
}
