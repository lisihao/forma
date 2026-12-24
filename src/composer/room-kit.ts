import { assertPlainData } from '../modeling/plain-data'
import { z } from 'zod'
import { compileWorld, worldPlanSchema } from './world-plan'
import { openScript, type SceneScript } from '../spatial/script'
import { manifest, lightBindingSchema } from '../spatial/space-contract'
import { readSpatialModel, spatialModelSchema, type SpatialModel } from './spatial-model'
import lamp from '../../examples/optics/lamp.json'

const room = worldPlanSchema.shape
const entry = room.items.element.shape
const emission = lightBindingSchema.pick({ field: true, color: true, cdPerUnit: true, rangeM: true })
const area = z.strictObject({
  x: z.number().min(0).max(18),
  z: z.number().min(0).max(14),
  yaw: z.number().finite().min(-100).max(100),
})
const item = z.strictObject({
  key: z.string().trim().min(1).max(128),
  name: entry.name,
  asset: entry.asset,
  pose: area.optional(),
  zone: entry.zone.optional(),
  priceYuan: entry.priceYuan.optional(),
  fixed: z.boolean().optional(),
  lockYaw: z.boolean().optional(),
  fields: manifest.shape.catalogue.element.shape.fields,
  light: z.union([lightBindingSchema, emission]).optional(),
})
export const roomKitSchema = z.strictObject({
  format: z.literal('forma.room-kit/1'),
  title: room.title,
  widthM: room.widthM,
  depthM: room.depthM,
  guideName: room.guideName.optional(),
  guideRole: room.guideRole.optional(),
  budgetYuan: room.budgetYuan.optional(),
  objects: z.array(item).min(1).max(8),
  movement: z
    .strictObject({ keepClear: z.boolean().optional(), allowParts: z.boolean().optional() })
    .optional(),
  measurements: manifest.shape.measurements,
  states: manifest.shape.states,
  model: spatialModelSchema.optional(),
})
export type RoomKit = z.infer<typeof roomKitSchema>
/** A developer recipe compiles to the very same script, workspace and viewer
 * as a model-generated room. A shape never selects any business logic. */
export function compileRoomKit(raw: unknown) {
  assertPlainData(raw)
  const parsed = roomKitSchema.safeParse(raw)
  if (!parsed.success) throw Error('房间声明无效 · ' + parsed.error.issues[0].path.join('.'))
  const kit = parsed.data
  const entries = kit.objects.map(({ key, pose }) => ({ key, pose }))
  const { script, assumptions } = compileWorld(
    {
      kind: 'world',
      title: kit.title,
      widthM: kit.widthM,
      depthM: kit.depthM,
      budgetYuan: kit.budgetYuan ?? 0,
      policy: kit.budgetYuan ? 'deny' : 'none',
      click: 'none',
      intervalSec: 0,
      guideName: kit.guideName ?? '',
      guideRole: kit.guideRole ?? '',
      items: kit.objects.map(({ name, asset, zone, priceYuan }) => ({
        name,
        asset,
        zone: zone ?? 'auto',
        priceYuan: priceYuan ?? 0,
      })),
    },
    { entries },
  )
  if (kit.measurements) script.definition.measurements = kit.measurements
  if (kit.states) script.definition.states = kit.states
  if (kit.movement) script.definition.movement = kit.movement
  if (kit.movement?.keepClear) script.definition.boundsPolicy = 'report'
  for (const [i, item] of kit.objects.entries()) {
    const target = script.definition.catalogue[i]
    if (item.fields) target.fields = item.fields
    if (item.light) {
      if (!('x' in item.light) && item.asset !== 'lamp') throw Error('该物件需显式指定局部发光位置')
      const light = 'x' in item.light ? item.light : { ...lamp.light, ...item.light }
      target.appearance = { ...target.appearance, light }
    }
    const placed = script.changes[i]
    if ((item.fixed || item.lockYaw) && placed.op === 'add' && placed.pose) {
      target.fixedYaw = placed.pose.yaw
      if (item.fixed) target.fixedPose = placed.pose
    }
    if (
      item.pose &&
      placed.op === 'add' &&
      placed.pose &&
      Math.hypot(placed.pose.x - item.pose.x, placed.pose.z - item.pose.z) > 0.0001
    )
      assumptions.push(item.name + ' 的请求位置不可用，已试排到邻近位置，请核对。')
  }
  const clear = script.definition.actions?.find((action) => action.name === 'clearAisle')
  if (clear) {
    clear.steps = clear.steps.filter((step) => {
      if (!('id' in step)) return true
      const index = Number(step.id.slice(1)) - 1
      return !kit.objects[index]?.fixed && !(kit.movement?.allowParts === false && step.op === 'return')
    })
    if (!clear.steps.length)
      script.definition.actions = script.definition.actions?.filter((action) => action !== clear)
  }
  const world = openScript(script)
  const model =
    kit.model &&
    readSpatialModel(kit.model, {
      definition: world.definition,
      state: world.state,
      view: () => world.project(),
    })
  const project: {
    kind: 'script'
    plan: { title: string }
    script: SceneScript
    model?: SpatialModel
  } = {
    kind: 'script',
    plan: { title: kit.title },
    script,
    ...(model ? { model } : {}),
  }
  return { project, assumptions }
}
export function describeRoomKit() {
  return {
    format: 'forma.room-kit/1',
    version: 1,
    schema: z.toJSONSchema(roomKitSchema),
    placement: 'Metres, yaw in radians. Requested positions are checked, never applied blindly.',
    steps: [
      'Declare controls on uniquely keyed objects',
      'Supply separate calibration and review samples',
      'Compile, preview, then adopt the app',
      'Install a verified relation',
      'Solve from current geometry and preview before adoption',
    ],
    units:
      'm for distance and size, CNY for prices. scalar maps to 1. Field and state units come from the room.',
    capabilities:
      'No arbitrary code, network or device action. Scene geometry, history and rendering use the Studio runtime.',
  }
}
