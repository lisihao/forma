import { z } from 'zod'
import { capabilityArchive } from '../../src/world-capabilities/schema'
import { homeEntityStateSchema } from '../../src/world-query/home-registry'
import { roomTime, skillBookSchema } from '../../src/world-skills/schema'
import { assetUri } from '../../src/assets-hub/uri'
import type { HabitatSpec } from '../../src/composer/habitat'

const id = z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/)
const label = z
  .string()
  .trim()
  .min(1)
  .max(24)
  .regex(/^[^\x00-\x1f\x7f]+$/)
const coord = z.number().min(-64).max(64)
const point = z.tuple([coord, coord, coord])
const capabilities = z.strictObject({
  reach: z.number().min(0).max(10),
  skills: z.array(z.enum(['activate', 'catch', 'carry', 'hang', 'guide', 'propose'])).max(8),
})
const identity = z.strictObject({ id, capabilities })
export const homeSchema = z
  .strictObject({
    entities: homeEntityStateSchema.optional(),
    skills: skillBookSchema.optional(),
    capabilities: capabilityArchive.optional(),
    style: z.enum(['anime', 'cinema', 'glamour']),
    time: roomTime,
    anchors: z.strictObject({ home_console: point, window_hook: point, ferry_pickup: point }),
    userAvatar: identity.extend({
      name: label,
      home: z.strictObject({ appearance: z.literal('first-person'), origin: point }),
      ferry: z.strictObject({ appearance: z.literal('boat'), origin: point }),
    }),
    aiCompanion: identity.extend({
      home: z.strictObject({ appearance: z.literal('host'), origin: point.optional() }),
      ferry: z.strictObject({ appearance: z.literal('beacon') }),
    }),
    cartridges: z
      .array(
        z.strictObject({
          id,
          title: label,
          game: z.literal('star-ferry'),
          reward: assetUri,
        }),
      )
      .min(1)
      .max(8),
  })
  .superRefine((value, ctx) => {
    if (value.userAvatar.id === value.aiCompanion.id)
      ctx.addIssue({ code: 'custom', message: '化身与伴侣必须使用不同的身份' })
    const list = value.cartridges
    if (new Set(list.map((c) => c.id)).size !== list.length)
      ctx.addIssue({ code: 'custom', message: '卡带标识重复' })
  })
export type HomeConfig = z.infer<typeof homeSchema>

export function homeConfig(spec: Pick<HabitatSpec, 'widgets'>) {
  const widget = spec.widgets?.find((w) => w.id === 'home_console' && w.type === 'home-console')
  return widget && homeSchema.parse(widget.config)
}
