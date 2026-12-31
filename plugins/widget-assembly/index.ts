import { Box3, Euler, Matrix4, Vector3 } from 'three'
import {
  assemblySchema,
  compileAssembly,
  type AssemblyConfig,
  type AssemblyPiece,
} from '../../src/composer/assembly'
import type { AssemblyEditor, FormaPlugin } from '../../src/plugins/types'
import type { WidgetDescription } from '../../src/world-query/components'
import { sourcePath, wasmPath } from '../material-matsynth/kernel'
import { activeScreen, assemblyPrograms } from './screen'
import manifest from './plugin.json'
import { mountAssembly } from './render'
import { surfaceMatter } from '../material-matsynth/architectural'

const editor: AssemblyEditor<AssemblyConfig> = {
  read(config) {
    const { progress, steps, values } = compileAssembly(config)
    return {
      progress,
      steps: steps.map(({ id, title }) => ({ id, title })),
      values,
      parameters: config.design.parameters.map(({ key, label, min, max, step, unit }) => ({
        kind: 'range',
        key,
        label,
        min,
        max,
        step,
        unit,
      })),
    }
  },
  edit(config, change) {
    return assemblySchema.parse({
      ...config,
      ...(change.progress === undefined ? {} : { progress: change.progress }),
      values: { ...config.values, ...change.values },
    })
  },
}

const radians = Math.PI / 180
function partBox(pieces: AssemblyPiece[], model: Matrix4) {
  const box = new Box3()
  for (const { size, at, rotate } of pieces) {
    const local = new Matrix4().makeRotationFromEuler(
      new Euler(rotate[0] * radians, rotate[1] * radians, rotate[2] * radians),
    )
    local.setPosition(...at).premultiply(model)
    const half = new Vector3(...size).multiplyScalar(0.5)
    box.union(new Box3(half.clone().negate(), half).applyMatrix4(local))
  }
  return box
}
function describe(config: AssemblyConfig): WidgetDescription {
  const { progress, steps, values } = compileAssembly(config)
  const model = new Matrix4()
    .makeRotationY(config.angle * radians)
    .scale(new Vector3().setScalar(config.scale))
  const occupied = new Box3()
  const visible = steps.slice(0, progress)
  const parts: NonNullable<WidgetDescription['parts']> = visible.map(({ id, title, pieces }, i) => {
    const box = partBox(pieces, model)
    occupied.union(box)
    return {
      key: id,
      title,
      offset: box.getCenter(new Vector3()).toArray(),
      bounds: box.getSize(new Vector3()).toArray(),
      state: { sequence: i + 1, pieces: pieces.length },
    }
  })
  const bank = activeScreen(config, { progress, steps, values })
  for (const part of config.design.components ?? []) {
    const pieces = visible.flatMap((step) => step.pieces.filter((piece) => piece.component === part.id))
    if (!pieces.length) continue
    const box = partBox(pieces, model)
    parts.push({
      key: part.id,
      title: part.title,
      offset: box.getCenter(new Vector3()).toArray(),
      bounds: box.getSize(new Vector3()).toArray(),
      state: {
        ...Object.fromEntries(part.parameters.map((key) => [key, values[key]])),
        ...(bank?.part === part.id ? bank.state : {}),
      },
      capabilities:
        bank?.part === part.id
          ? ['set_parameter', 'orient-blades']
          : part.parameters.length
            ? ['set_parameter']
            : [],
    })
  }
  // The declaration remains addressable even before its first part exists.
  return {
    position: config.position,
    bounds: occupied.isEmpty() ? undefined : occupied.getSize(new Vector3()).toArray(),
    state: { ...values, progress, total: steps.length },
    parts,
    capabilities: [
      'assemble',
      ...(config.design.enterable ? ['enter'] : []),
      ...(config.design.parameters.length ? ['set_parameter'] : []),
    ],
  }
}

export default {
  ...manifest,
  apiVersion: 1,
  register(host) {
    host.widgets.register<AssemblyConfig>({
      id: 'assembly',
      title: '参数装配',
      resources: [wasmPath, sourcePath],
      schema: assemblySchema,
      programsFor: assemblyPrograms,
      initialMaterials(config) {
        const { steps, progress } = compileAssembly(config)
        return [
          ...new Set(
            steps
              .slice(0, progress)
              .flatMap((step) => step.pieces.flatMap((piece) => surfaceMatter(piece.finish) ?? [])),
          ),
        ]
      },
      assembly: editor,
      describe,
      mount: mountAssembly,
      hint: '点选已搭建的构件，查看尺寸或继续装配。',
      summary: (c) => (c.progress ?? c.design.steps.length) + ' / ' + c.design.steps.length + ' 步',
    })
  },
} satisfies FormaPlugin
