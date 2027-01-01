import { z } from 'zod'
import { hasRealActor } from './recipes'
import { readLook, writeLook, type ActorAppearance } from '../../src/composer/appearance'
import { registerAI, toolset, type Toolset } from '../../src/plugins/ai-manifest'
import { plugins } from '../../src/plugins/runtime'
import type { FormaPlugin } from '../../src/plugins/types'

const key = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/)
const caption = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[\p{L}\p{M}\p{N} ，。·、！-]+$/u)
export const garmentSchema = z.strictObject({
  format: z.literal('forma.garment-pack/1'),
  id: key,
  title: caption.max(18),
  author: caption,
  description: caption,
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  cut: z.strictObject({
    lengthMm: z.number().int().min(490).max(850),
    flareMm: z.number().int().min(30).max(190),
    folds: z.number().int().min(6).max(20),
    depthMm: z.number().min(4).max(24),
    trainMm: z.number().int().min(0).max(125),
  }),
  // The optional digest describes a future local cache. It never initiates I/O.
  bakedMotion: z
    .strictObject({ version: z.literal(1), assetId: key, sha256: z.string().regex(/^[a-f0-9]{64}$/) })
    .optional(),
})
export type Garment = z.infer<typeof garmentSchema>
export const houseSilk = garmentSchema.parse({
  format: 'forma.garment-pack/1',
  id: 'lagoon',
  title: '潮汐蓝绸',
  author: 'Forma',
  description: '换上海蓝色长晚礼服，斜裁缎面，波浪褶和后摆',
  color: '#246577',
  cut: { lengthMm: 714, flareMm: 126, folds: 11, depthMm: 16, trainMm: 105 },
})
type Rack = Toolset & { garment: Garment }
export const garmentId = (g: Garment) => 'dress-' + g.id
export const wardrobeChanges = new EventTarget()
export function garmentPlugin(raw: unknown): FormaPlugin {
  const garment = garmentSchema.parse(raw),
    id = garmentId(garment)
  return {
    id,
    title: garment.title,
    description: garment.description,
    version: '1.0.0',
    apiVersion: 1,
    register(host) {
      const provider: Rack = {
        id,
        title: garment.title,
        garment,
        forWidgets: ['*'],
        guidance: '为写实伴侣试穿已安装的礼服。',
        metadata: () => ({
          format: garment.format,
          author: garment.author,
          cut: garment.cut,
          level: 'L1',
        }),
        tools: () =>
          hasRealActor()
            ? [
                {
                  id: id + '.wear',
                  description: garment.title + '。' + garment.description,
                  slots: ['actor'],
                  scope: 'preview',
                  params: z.strictObject({}),
                  run: (_, h, s) => h.effect('garment.preview', id, s),
                },
              ]
            : [],
      }
      const lease = registerAI(host, provider)
      const changed = () => queueMicrotask(() => wardrobeChanges.dispatchEvent(new Event('change')))
      changed()
      return () => {
        lease.dispose()
        changed()
      }
    },
  }
}
export function installedGarment(id: string, registry = plugins) {
  return (toolset(registry.affordances.get(id)) as Rack | undefined)?.garment
}
export function dresses(registry = plugins) {
  return registry.affordances.list().flatMap(({ id }) => {
    const g = installedGarment(id, registry)
    return g ? [{ id, label: g.title, tool: id + '.wear' }] : []
  })
}
export function wear(a: ActorAppearance | undefined, id: unknown, registry = plugins) {
  if (typeof id !== 'string' || !installedGarment(id, registry)) throw Error('这件礼服已停用。')
  const look = readLook(a, 'gnm-real')
  return writeLook(
    a,
    { ...look, garments: { ...look.garments, cut: id, knit: 'original' } },
    'gnm-real',
  )
}
