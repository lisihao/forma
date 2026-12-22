/** Browser SDK entry. The host owns the element and receives local events. */
import { PlaceApp, type Options } from './app'
import type { PlaceSpec } from './blueprint'
export { PlaceApp, type Options }
export { copyInto, textBook, addText, arrange } from './portable'
export { layoutRoom, type FloorPlan } from './room'
export { Place, definePlace, compilePlace, reshape, type PlaceCommand } from './place'
export {
  type PlaceSpec,
  type ItemSpec,
  type World,
  type Tool,
  readings,
  abilities,
  statement,
} from './blueprint'
export {
  type Planner,
  type PlannerInput,
  type PlannerResult,
  type Receipt,
  applePlanner,
} from './intent'
export { vesselStats, vesselSTL, type Vessel } from './pottery'
export { type Quality, type FrameInfo } from './render'
// Low-level tools for developers who provide their own application shell.
export { Renderer, pack, pixels, type Shot, type Pic } from './render'
export { cast as sculptedFigure } from './cast'
export { solid, group, type Solid, type Vec, type Surface } from './solid'
export { lookAt, project, unproject, type Lens } from './camera'
export function mountPlace(host: HTMLElement, spec: PlaceSpec, options?: Options) {
  if (!(host instanceof HTMLElement)) throw Error('请提供用于显示三维空间的 HTML 容器')
  return new PlaceApp(host, spec, options)
}

import { registry, type PlaceOptions } from './capability'
import { Place, compilePlace, definePlace } from './place'
import { copyInto } from './portable'
export {
  defineCapability,
  type PlaceOptions,
  type Capability,
  type Fact,
  type Observation,
} from './capability'
export { onDisplay, proxyOf } from './blueprint'
export { Stage } from './stage'
export { installControls } from './controls'
export { onPlane, lerpCamera, type Screen, type Eye } from './camera'
export { position, surface, toLocal, type Change } from './place'
export { type Actor } from './mesh'
export { compileExpression } from '../engine/expression'

/** An instance owns its definitions. A second app can use the same human-facing
 * names with a completely different set of trusted, versioned capabilities. */
export function createForma(options: PlaceOptions = {}) {
  const bound = registry(options).config
  return Object.freeze({
    define: <const T extends PlaceSpec>(spec: T) => definePlace(spec, bound),
    compile: (input: unknown) => compilePlace(input, bound),
    create: (spec: PlaceSpec) => new Place(spec, bound),
    mount: (host: HTMLElement, spec: PlaceSpec, settings: Omit<Options, keyof PlaceOptions> = {}) =>
      mountPlace(host, spec, { ...settings, ...bound }),
    copy: (target: WorldData, from: WorldData, id: string) => copyInto(target, from, id, bound),
    capabilities: Object.freeze(
      bound.capabilities.map(({ key, version, describe }) => Object.freeze({ key, version, describe })),
    ),
  })
}
type WorldData = import('./blueprint').World
