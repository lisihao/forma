import { z } from 'zod'
import { registerAI, toolset, type Toolset } from '../plugins/ai-manifest'
import { plugins } from '../plugins/runtime'
import type { FormaPlugin } from '../plugins/types'
import { motionContext } from './scope'
import { supportsWorldResource } from '../composer/world-resources'

export const packSchema = z.strictObject({
  format: z.literal('forma.motion/1'),
  id: z.string().regex(/^[a-z][a-z0-9-]{0,32}$/),
  title: z.string().trim().min(1).max(32),
  description: z.string().trim().min(1).max(160),
  file: z.string().regex(/^[a-zA-Z0-9_-]{1,55}\.vrma$/),
  mask: z.enum(['neckHead', 'torsoHead', 'torsoArms']),
  phase: z.enum(['standing', 'seated', 'both']),
  seconds: z.number().min(0.6).max(15),
  credit: z.string().trim().min(1).max(180),
})
export const installedSchema = packSchema.extend({ sha256: z.string().regex(/^[a-f0-9]{64}$/) })
export type MotionPack = z.infer<typeof installedSchema>
export const clipKey = (pack: MotionPack) => 'vrma:' + pack.id + ':' + pack.sha256.slice(0, 24)
export const packFile = (p: MotionPack) => '/plugins/motion-packs/' + p.id + '/' + p.file
export const eligible = (pack: MotionPack, seated: boolean) =>
  pack.phase === 'both' || pack.phase === (seated ? 'seated' : 'standing')
type MotionSet = Toolset & { clip: MotionPack }
// S0 owns the registration. There is no parallel map of enabled actions.
export function motionPacks(runtime = plugins) {
  return runtime.affordances.list().flatMap((entry) => {
    if (!entry.id.startsWith('motion-')) return []
    const provider = toolset(entry) as MotionSet | undefined
    return provider?.clip ? [provider.clip] : []
  })
}
export function playablePacks() {
  return motionContext()?.vrma ? motionPacks().filter((p) => supportsWorldResource(packFile(p))) : []
}
export const currentPack = (key: string) => motionPacks().find((p) => clipKey(p) === key)

export function motionPlugin(raw: unknown): FormaPlugin {
  const p = Object.freeze(installedSchema.parse(raw))
  const id = 'motion-' + p.id
  const params = z.strictObject({ strength: z.number().min(0.35).max(1).default(1) })
  return {
    id,
    title: p.title,
    description: p.description,
    version: '1.0.0',
    apiVersion: 1,
    register(host) {
      const group: MotionSet = {
        id,
        title: p.title,
        clip: p,
        forWidgets: ['*'],
        guidance: p.description,
        resources: [packFile(p), '/plugins/motion-packs/' + p.id + '/NOTICE.txt'],
        metadata: () => ({
          format: p.format,
          credit: p.credit,
          phase: p.phase,
          mask: p.mask,
          duration: p.seconds,
        }),
        tools: () => {
          const m = motionContext()
          if (!m?.vrma || m.busy || !eligible(p, !!m.posture?.pose)) return []
          if (typeof document !== 'undefined' && !supportsWorldResource(packFile(p))) return []
          return [
            {
              id: id + '.play',
              description: p.title + '。' + p.description,
              scope: 'make',
              slots: ['actor'],
              params,
              run: (args, owner, signal) =>
                owner.effect('motion.clip', { key: clipKey(p), ...params.parse(args) }, signal),
            },
          ]
        },
      }
      registerAI(host, group)
    },
  }
}
