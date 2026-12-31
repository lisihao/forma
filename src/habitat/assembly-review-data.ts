import { z } from 'zod'
import { readHabitat, widgetConfig } from '../composer/habitat'
import { assemblySchema, compileAssembly } from '../composer/assembly'
import type { StudioSession } from '../composer/studio'

export const reviewState = z.strictObject({
  worldId: z.string().min(1),
  objectId: z.string().min(1),
  stepId: z.string().min(1),
  pieceIndex: z.number().int().nonnegative(),
})
export type ReviewState = z.infer<typeof reviewState>
export const reviewRecord = z
  .strictObject({
    version: z.literal(1),
    appId: z.literal('assembly-review'),
    objectId: z.string().min(1),
    controller: z.enum(['userAvatar', 'aiCompanion']),
    state: reviewState,
  })
  .refine((record) => record.objectId === record.state.objectId, '物件标识不一致。')

/** Read the validated, resolved geometry that the registered Forma widget renders. */
export function assemblyReviewData(session: StudioSession, objectId: string) {
  const spec = readHabitat(session.current).spec
  const widget = spec.widgets?.find((w) => w.id === objectId)
  if (!widget || widget.type !== 'assembly') throw Error('当前物件没有可审阅的装配几何。')
  const config = assemblySchema.parse(widgetConfig(widget, spec.widgets))
  const compiled = compileAssembly(config)
  return {
    worldId: spec.meta.id,
    objectId,
    title: widget.title ?? objectId,
    scale: config.scale,
    values: compiled.values,
    steps: compiled.steps.slice(0, compiled.progress),
  }
}
export function validateReviewState(session: StudioSession, raw: unknown) {
  const state = reviewState.parse(raw)
  const data = assemblyReviewData(session, state.objectId)
  if (data.worldId !== state.worldId) throw Error('审阅记录不属于当前世界。')
  const step = data.steps.find((v) => v.id === state.stepId)
  if (!step || state.pieceIndex >= step.pieces.length) throw Error('部件已变更，请重新选择。')
  return { state, data, step, piece: step.pieces[state.pieceIndex] }
}
