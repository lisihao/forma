import { z } from 'zod'
import { manifest, modelSchema, operation, solids } from './space-contract'
import { createSpace } from './workspace'
import { units } from './program'
const part = modelSchema.shape.pieces.element.partial({
  yaw: true,
  tilt: true,
  roll: true,
  r: true,
  puff: true,
  form: true,
  finish: true,
  stitching: true,
  ground: true,
})
const article = manifest.shape.catalogue.element.omit({ model: true }).extend({
  parts: z.array(part).min(1).max(220),
})
const script = z.strictObject({
  version: z.literal(1),
  definition: manifest.extend({ catalogue: z.array(article).min(1).max(128) }),
  changes: z.array(operation).max(256),
})
export type SceneScript = z.input<typeof script>
export function describeSpace() {
  return {
    version: 1,
    units: {
      room: 'm',
      piece: 'm',
      angles: 'rad',
      budgetFen: 'CNY cents',
      priceFen: 'CNY cents',
      conditionLengths: 'cm',
      conditionMoney: 'CNY',
      color: '0xRRGGBB integer',
    },
    coordinateSystem: 'X right, Y up, Z away. Furniture faces -Z. A positive yaw rotates X toward Z.',
    identities:
      'i1, i2, … for instances, t1, t2, … for tools. Same monotone counter per workspace. Pieces use zero-based indices.',
    variables: Object.keys(units).concat('previous'),
    extensions:
      'measurements declares bounded numeric facts; states declares named world state; characters declares dialogue/interactive actors; actions declares atomic multi-step macros; catalogue[].appearance binds fields to visuals; environmentBindings maps live facts to bounded light, weather, sound and object responses.',
    steps:
      'trial replaces the layout. add keeps existing instances. move accepts a full pose. click triggers click→set/state tools. tick advances deterministic timers. action runs named custom actions atomically.',
    effects: ['in-memory only', 'no model calls', 'no network or merchant writes'],
    schema: z.toJSONSchema(script),
  }
}
export function openScript(input: unknown) {
  const result = script.safeParse(input)
  if (!result.success) {
    const issue = result.error.issues[0],
      path = issue.path.join('.')
    const step =
      issue.path[0] === 'changes' && typeof issue.path[1] === 'number'
        ? '第 ' + (issue.path[1] + 1) + ' 步 · '
        : ''
    throw Error(step + '无效输入 · ' + path + ' · ' + issue.message)
  }
  const { definition, changes } = result.data
  const app = createSpace({
    ...definition,
    catalogue: definition.catalogue.map(({ parts, ...item }) => ({ ...item, model: solids(parts) })),
  })
  for (const [index, change] of changes.entries()) {
    try {
      app.apply(change)
    } catch (e) {
      throw Error(
        '第 ' +
          (index + 1) +
          ' 步 · changes.' +
          index +
          ' · ' +
          (e instanceof Error ? e.message : String(e)),
      )
    }
  }
  return app
}
