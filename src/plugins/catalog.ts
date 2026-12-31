import extensions from '../../plugins'
import { desktopItems } from './builtin-widgets'
import { lin } from './builtin-actors'
import { builtinWorlds } from './builtin-worlds'
import eagerTools from './authoring-plugins'
import { builtinLenses } from './builtin-lenses'
import { plugins } from './runtime'

export { plugins }
export { computeRegistration, PluginRuntime } from './runtime'
export type { ComputeExtension } from './types'
for (const plugin of [...builtinWorlds, ...builtinLenses, ...eagerTools, desktopItems, lin])
  plugins.install(plugin, { builtin: true })
for (const plugin of extensions) plugins.install(plugin)

let activation: Promise<void> | undefined
export function ensureAuthoringPlugins() {
  if (eagerTools.length) return Promise.resolve()
  return (activation ??= import('./authoring-entries')
    .then(({ default: entries }) => {
      for (const plugin of entries) plugins.install(plugin, { builtin: true })
    })
    .catch((error) => {
      activation = undefined
      throw error
    }))
}
