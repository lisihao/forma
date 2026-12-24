import { z } from 'zod'
import { compileWorld } from './world-plan'
import type { SceneScript } from '../spatial/script'
import type { GlbAsset } from '../spatial/glb'
import { authorProject, type DraftInfo } from './application'

const worldSpecSchema = z.strictObject({
  title: z.string().trim().min(1).max(64),
  room: z.strictObject({
    w: z.number().min(2.5).max(18),
    d: z.number().min(2.5).max(14),
    height: z.number().min(2.2).max(6).default(2.9),
    clearance: z.number().min(0).max(2).default(0.8),
  }),
  budgetYuan: z.number().min(0).max(1e7),
  sofa: z.strictObject({
    name: z.string().trim().min(1).max(48),
    priceYuan: z.number().min(0).max(1e6),
    pose: z.strictObject({ x: z.number(), z: z.number(), yaw: z.number() }).optional(),
  }),
  table: z
    .strictObject({
      name: z.string().trim().min(1).max(48),
      priceYuan: z.number().min(0).max(1e6),
      w: z.number().min(0.4).max(2.2).default(1.1),
      d: z.number().min(0.3).max(1.4).default(0.62),
      h: z.number().min(0.25).max(0.9).default(0.42),
    })
    .optional(),
  character: z
    .strictObject({
      id: z
        .string()
        .regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/)
        .default('linlan'),
      name: z.string().trim().min(1).max(48),
      role: z.string().trim().min(1).max(48).default('家居顾问'),
    })
    .optional(),
  checkIntervalSec: z.number().min(0.5).max(300).default(5),
})
export type LivingRoomSpec = z.input<typeof worldSpecSchema>

/** Compatibility adapter for previously typed living-room examples.
 * All geometry, actions, rules and layout now use the ordinary world compiler. */
export function buildLivingRoomScript(input: LivingRoomSpec, sofaAsset?: GlbAsset): SceneScript {
  const spec = worldSpecSchema.parse(input)
  const { room, sofa, table, character } = spec
  return compileWorld(
    {
      kind: 'world',
      title: spec.title,
      widthM: room.w,
      depthM: room.d,
      budgetYuan: spec.budgetYuan,
      policy: spec.budgetYuan ? 'deny' : 'none',
      click: 'toggle',
      intervalSec: spec.checkIntervalSec,
      guideName: character?.name ?? '',
      guideRole: character?.role ?? '',
      items: [
        { asset: 'sofa', name: sofa.name, priceYuan: sofa.priceYuan, zone: 'auto' },
        ...(table
          ? [{ asset: 'table', name: table.name, priceYuan: table.priceYuan, zone: 'auto' }]
          : []),
      ],
    },
    {
      finish: 'plain',
      height: room.height,
      clearance: room.clearance,
      guideId: character?.id,
      entries: [
        { key: 'linen-sofa', pose: sofa.pose, parts: sofaAsset?.parts.map((p) => p.proxy) },
        { key: 'oak-table', size: table },
      ],
    },
  ).script
}

export function authorLivingRoomWorld(
  request: string,
  spec: LivingRoomSpec,
  sofaAsset?: GlbAsset,
): DraftInfo {
  return authorProject(request, { kind: 'script', script: buildLivingRoomScript(spec, sofaAsset) })
}
