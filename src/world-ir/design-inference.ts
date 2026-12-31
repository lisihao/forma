import { parseWorldIR } from './ir'
import { captureTemplate, instantiateTemplate } from './design-template'
import { facadeAssembly, facadeObservation } from './facade-rule'
export {
  facadeObservation,
  dimensionsSchema,
  type FacadeObservation,
  type Dimensions,
} from './facade-rule'

// Local authoring rule only. An observation can choose the initial topology,
// but the transferable result contains no callbacks or reference to this rule.
export function facadeTemplate(raw: unknown, rawDimensions: unknown = {}) {
  const evidence = facadeObservation.parse(raw)
  const config = facadeAssembly(evidence, rawDimensions)
  return captureTemplate(
    {
      uri: 'asset://forma/facade-rule@1',
      source: 'builtin_rule',
      title: '参数化住宅',
      category: '建筑',
      style: '住宅',
      tags: [evidence.roof, evidence.wallMaterial ?? 'unknown'],
      attribution: 'Forma Contributors',
      license: 'LicenseRef-MITNC-1.0',
      slots: ['width', 'depth', 'height'].map((key) => ({ kind: 'number', key, parameter: key })),
    },
    config,
  )
}
export function facadeBlueprint(raw: unknown, rawDimensions: unknown = {}) {
  const { config } = instantiateTemplate(facadeTemplate(raw, rawDimensions))
  return parseWorldIR({
    version: 'forma.world.v1',
    world: {
      id: 'image-design',
      title: '图片设计探索',
      skin: 'coastal-valley',
      camera: 'clean',
      character: {
        name: '设计搭档',
        role: '设计',
        greeting: '这是由图片观察和尺寸假设生成的可编辑探索。',
        actor: 'anime-code',
        pose: { x: 1.99, z: 1.68, yaw: 2.68 },
        appearance: { iris: '#86a4d6', hair: '#44334f', highlight: '#734864', pistol: false },
        lines: [],
      },
    },
    domain: { budget: 100, ledger: [], tasks: [] },
    laws: [],
    objects: [{ kind: 'widget', type: 'assembly', id: 'building', title: '图片设计探索', config }],
  })
}
