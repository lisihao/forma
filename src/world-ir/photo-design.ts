import { z } from 'zod'
import { parseWorldIR } from './ir'
import { assembleAssets } from './compiler'

/** A proposed likeness can leave the studio only after review. The message, source
 * file, model transcript, diagnoses, alternative designs and grants stay out. */
const line = z.string().trim().min(1).max(500)
export const designPlan = z.object({
  title: line,
  observation: line,
  uncertainty: line,
  depthPercent: z.number().int().min(8).max(80),
  angle: z.number().int().min(-30).max(30),
  stand: z.enum(['oval', 'plinth', 'none']),
  finish: z.enum(['stone', 'oak', 'metal', 'matte']),
  tone: z.enum(['ivory', 'charcoal', 'bronze', 'pearl', 'wine']),
})
export const photoResult = z.object({
  plan: designPlan,
  usage: z
    .object({
      input: z.number().int().nonnegative(),
      output: z.number().int().nonnegative(),
      cached: z.number().int().nonnegative(),
    })
    .nullable(),
  vision: z.boolean(),
  elapsedMs: z.number().nonnegative(),
  proposer: z.enum(['apple', 'manual']),
  depth: z.object({
    width: z.number().int().min(16).max(512),
    height: z.number().int().min(16).max(512),
    field: z.string().min(1).max(350000),
    texture: z.string().min(1).max(700000),
    inferenceMs: z.number().nonnegative(),
    elapsedMs: z.number().nonnegative(),
    coverage: z.number().min(0).max(1),
  }),
})
export type PhotoResult = z.infer<typeof photoResult>
export type DisplayDesign = Pick<
  PhotoResult['plan'],
  'stand' | 'finish' | 'tone' | 'angle' | 'depthPercent'
> & { height: number }
type StudioTemplate = { world: unknown; laws: unknown; domain: unknown }
export function photoWorld(studio: StudioTemplate, result: PhotoResult, design: DisplayDesign) {
  const { width, height, field, texture } = result.depth
  const { stand, finish, tone, angle, depthPercent: depth } = design
  // A new piece is its own project. In particular, a client cannot grant itself
  // any of the current world's automations, notes, or access to private sources.
  return parseWorldIR({
    version: 'forma.world.v1',
    world: studio.world,
    domain: studio.domain,
    laws: studio.laws,
    objects: [
      {
        kind: 'widget',
        type: 'photo-solid',
        id: 'workpiece',
        title: '桌面样品',
        config: {
          position: [0, 0],
          angle,
          height: design.height,
          depth,
          stand,
          finish,
          tone,
          width,
          rows: height,
          field,
          texture,
          progress: 3,
        },
      },
    ],
  })
}

export async function compilePhotoDesign(
  studio: StudioTemplate,
  result: PhotoResult,
  design: DisplayDesign,
) {
  const compiled = await assembleAssets(photoWorld(studio, result, design))
  if (result.proposer === 'apple')
    compiled.receipt.ai = {
      provider: 'apple',
      mode: 'device',
      model: 'FoundationModels',
      calls: [{ elapsedMs: result.elapsedMs, usage: result.usage }],
    }
  return compiled
}
