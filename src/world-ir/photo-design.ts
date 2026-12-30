import { z } from 'zod'
import { parseWorldIR } from './ir'
import { assembleAssets } from './compiler'
import { assets, type AssetHub } from '../assets-hub/store'
import { widgetConfig } from '../composer/habitat'
import { createLibrary, schema as forge, samples } from '../../plugins/forge-sculta/artifact'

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
/** Reuse is a different operation from relief inference. The URI is a proposal,
 * not permission to fetch from an arbitrary provider or trust a preview image. */
export async function compileMatchedDesign(
  studio: StudioTemplate,
  uri: string,
  hub: AssetHub = assets,
  library = createLibrary(),
) {
  if (!uri.startsWith('asset://forma/')) throw Error('只支持当前公共资产库。')
  const entry = await hub.resolve(uri)
  const design = entry?.widget?.config?.design
  if (
    !entry ||
    entry.widget?.type !== 'forge' ||
    !samples.some((id) => design === id) ||
    typeof design !== 'string'
  )
    throw Error('缺少已核验的三维原件。')
  const review = await library.inspect(design)
  const ir = parseWorldIR({
    version: 'forma.world.v1',
    ...studio,
    objects: [{ kind: 'asset', id: 'workpiece', asset: entry.uri, position: [0, 0] }],
  })
  ir.world.title = entry.title.zh.slice(0, 40)
  ir.world.character.greeting =
    '已从资产库装配 ' + review.asset.parts.length + ' 个部件。点「拆件」可以单独换材质。'
  const result = await assembleAssets(ir, hub)
  const item = result.spec.widgets?.[0]
  if (
    !item ||
    item.type !== 'forge' ||
    item.asset !== uri ||
    forge.parse(widgetConfig(item, result.spec.widgets)).design !== design
  )
    throw Error('装配结果与所选原件不符。')
  return { result, digest: review.asset.digest, parts: review.asset.parts.map((p) => p.name) }
}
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
