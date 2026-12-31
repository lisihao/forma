import { builtinImporters } from './builtin-importers'
import { builtinModels } from './builtin-models'
import { builtinPhysics } from './builtin-physics'
import { simreadyWidget } from '../assets-hub/simready-widget'

export default [...builtinImporters, ...builtinModels, builtinPhysics, simreadyWidget]
