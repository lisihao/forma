import extensions from '../../plugins'
import { simreadyWidget } from '../assets-hub/simready-widget'
import { desktopItems } from './builtin-widgets'
import { lin } from './builtin-actors'
import { builtinWorlds } from './builtin-worlds'
import { builtinImporters } from './builtin-importers'
import { builtinLenses } from './builtin-lenses'
import { builtinModels } from './builtin-models'
import { plugins } from './runtime'
import { builtinPhysics } from './builtin-physics'

export { plugins }
export { computeRegistration, PluginRuntime } from './runtime'
export type { ComputeExtension } from './types'
for (const plugin of [
  ...builtinWorlds,
  ...builtinLenses,
  ...builtinImporters,
  ...builtinModels,
  desktopItems,
  simreadyWidget,
  lin,
  builtinPhysics,
])
  plugins.install(plugin, { builtin: true })
for (const plugin of extensions) plugins.install(plugin)
