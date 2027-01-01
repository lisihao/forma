import * as THREE from 'three'
import type { ActorAppearance } from '../../src/composer/appearance'
import type {
  ActorContext,
  ActorInstance,
  ActorPerformance,
  ActorLocomotion,
  FormaPlugin,
} from '../../src/plugins/types'
import catalog from '../../src/motion/catalog.json'
import type { MotionFrame } from '../../src/motion/contracts'
import { resolveFinish } from './finish'
import { exposeFinishes, finishProvider } from './recipes'
import { customize } from './customize'
import type { DressedActor } from './runtime'
import manifest from './plugin.json'
import { ensureCatalog } from '../../src/plugins/activation'
import gowns from '../../tools/garment/installed'
import { garmentId, wardrobeChanges } from './garment'

export const resources = [
  '/plugins/actor-gnm-real/gnm-bg3-pack.bin',
  '/habitat/lin.webp',
  '/habitat/wardrobe.webp',
  ...catalog.clips.map((c) => '/plugins/motion-poise/' + c.vrma),
  '/plugins/motion-poise/NOTICE.txt',
]
type State = { phase: 'loading' | 'disposed' | 'failed' } | { phase: 'ready'; actor: DressedActor }
export function mountReal(
  ctx: ActorContext,
  load = async () => {
    const [{ loadActor }] = await Promise.all([
      import('./runtime'),
      ensureCatalog(gowns.map((g) => 'affordances:' + garmentId(g))),
    ])
    ctx.signal.throwIfAborted()
    return loadActor(ctx, resources)
  },
): ActorInstance {
  let state: State = { phase: 'loading' }
  let current: ActorAppearance | undefined, draft: ActorAppearance | undefined
  let releaseFinishes: (() => void) | undefined
  let cue: ActorPerformance | null = null,
    walk: ActorLocomotion | undefined
  const start = new THREE.Vector3()
  let heading = 0
  let motion: MotionFrame | null = null
  const actor = () => (state.phase === 'ready' ? state.actor : undefined)
  const moveRoot = () => {
    if (motion) {
      ctx.root.position.fromArray(motion.root)
      ctx.root.rotation.y = motion.yaw
      return
    }
    if (walk) ctx.root.position.fromArray(walk.position)
    else ctx.root.position.copy(start)
    ctx.root.rotation.y = walk?.yaw ?? heading
  }
  const tick = (seconds: number) => actor()?.tick(seconds, cue, walk)
  function dispose() {
    const a = actor()
    state = { phase: 'disposed' }
    ctx.signal.removeEventListener('abort', dispose)
    releaseFinishes?.()
    a?.dispose()
  }
  if (ctx.signal.aborted) dispose()
  else {
    ctx.signal.addEventListener('abort', dispose, { once: true })
    void load()
      .then(async (a) => {
        try {
          await resolveFinish(draft ?? current)
        } catch (e) {
          a.dispose()
          throw e
        }
        if (state.phase !== 'loading') return a.dispose()
        state = { phase: 'ready', actor: a }
        a.paint(draft ?? current)
        ctx.root.add(a.root)
        wardrobeChanges.addEventListener(
          'change',
          () => {
            if (actor()?.paint(draft ?? current)) {
              tick(performance.now() / 1000)
              ctx.request({ shadow: true })
            }
          },
          { signal: ctx.signal },
        )
        releaseFinishes = exposeFinishes(() => (actor() ? { evening: actor()!.evening() } : undefined))
        wardrobeChanges.dispatchEvent(new Event('change'))
        a.wake()
        tick(performance.now() / 1000)
        ctx.ready?.()
        ctx.request({ animate: 2.2, shadow: true })
      })
      .catch((error) => {
        if (state.phase === 'disposed') return
        actor()?.dispose()
        state = { phase: 'failed' }
        ctx.error(
          '写实伴侣载入失败，请重新选择形象。' +
            (error instanceof Error ? error.message : String(error)),
        )
        ctx.ready?.()
        ctx.request({ shadow: true })
      })
  }
  const perform = (next: ActorPerformance | null) => {
    if (state.phase === 'disposed') return
    cue =
      next?.id === customize.fittingCue.cue.id && !next.target
        ? { ...next, target: () => ctx.root.localToWorld(new THREE.Vector3(-0.41, 1.62, 0.43)) }
        : next
    actor()?.wake()
    tick(performance.now() / 1000)
    ctx.request({ shadow: true, animate: next ? (next.durationMs ?? 2200) / 1000 : 0.48 })
  }
  return {
    update(view) {
      if (state.phase === 'disposed') return
      const { x, z, yaw } = view.guide.pose
      start.set(x, 0, z)
      heading = Math.PI - yaw
      moveRoot()
      current = view.spec.character.appearance
      draft = undefined
      actor()?.paint(current)
      tick(performance.now() / 1000)
      if (actor()) ctx.request({ shadow: true })
    },
    tick,
    secondary: (t, breeze) => actor()?.secondary(t, breeze) ?? false,
    dispose,
    perform,
    previewAppearance(a) {
      draft = a
      const instance = actor()
      if (instance?.paint(draft ?? current)) {
        tick(performance.now() / 1000)
        ctx.request({ shadow: true })
      }
    },
    reviewAppearance: (id) => actor()?.reviewAppearance(id),
    motionCaps: () => actor()?.caps,
    async prepareMotion(ids, signal) {
      const live = actor()
      if (!live) throw Error('写实角色尚未就绪')
      return live.prepareMotion(ids, AbortSignal.any([ctx.signal, signal]))
    },
    setMotion(frame) {
      motion = frame
      actor()?.setMotion(frame)
      moveRoot()
    },
    motionReport: () => actor()?.motionReport(),
    locomote(pose) {
      actor()?.travel(pose)
      walk = pose
      moveRoot()
      if (!pose?.walking) tick(performance.now() / 1000)
    },
    canManipulate: () => false,
    speak: (seconds) =>
      perform({ id: 'voice', intent: 'speak', mood: 'happy', startedAt: seconds, durationMs: 1500 }),
    pendingFrame: () => state.phase === 'loading',
    capabilities: () =>
      state.phase === 'failed' || state.phase === 'disposed'
        ? { preview: false, morphs: false, garments: false, colors: false, presets: false }
        : customize.capabilities,
    head: () => actor()?.head(),
    portraitStudio: () => actor()?.portraitStudio(),
    fingertip: () => actor()?.fingertip(),
    pick: (ray) => actor()?.pick(ray) ?? false,
    syncLighting: () => actor()?.syncLighting() ?? false,
    diagnostics: () => actor()?.diagnostics() ?? { ready: false, phase: state.phase },
  }
}
const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    const lease = host.actors.register({
      id: 'gnm-real',
      title: manifest.title,
      legacyAssets: false,
      resources,
      selectionOnly: true,
      customize,
      mount: mountReal,
    })
    const tools = finishProvider(host)
    return () => {
      tools.dispose()
      lease.dispose()
    }
  },
}
export default plugin
