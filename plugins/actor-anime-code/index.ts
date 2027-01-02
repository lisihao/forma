import type { MotionFrame } from '../../src/motion/contracts'
import * as THREE from 'three'
import { ensureCatalog } from '../../src/plugins/activation'
import type { Mount as ActorLease } from '../../src/plugins/registry'
import { plugins } from '../../src/plugins/runtime'
import type { ActorAppearance } from '../../src/composer/appearance'
import type {
  ActorContext,
  ActorInstance,
  ActorLocomotion,
  ActorPerformance,
  FormaPlugin,
} from '../../src/plugins/types'
import type { Pilot } from './runtime'
import { customize } from './customize'
import { pilotResources } from './resources'
import { preferredGaits, taskStride } from '../../src/motion/gait'
import manifest from './plugin.json'

type Mount =
  | { phase: 'loading' | 'disposed' }
  | { phase: 'failed'; fallback?: ActorLease<ActorInstance> }
  | { phase: 'ready'; body: Pilot }
const unavailable = {
  preview: false,
  morphs: false,
  garments: false,
  colors: false,
  presets: false,
} as const

// A mount owns one load. A late completion can only release its own model;
// appearance and cue changes while loading are consumed at attachment time.
export function mountPilot(
  ctx: ActorContext,
  load = async () => {
    const { loadPilot } = await import('./runtime')
    ctx.signal.throwIfAborted()
    return loadPilot(
      ctx.signal,
      () => ctx.request({ shadow: true }),
      (message) => ctx.error(message),
    )
  },
): ActorInstance {
  let state: Mount = { phase: 'loading' }
  let cue: ActorPerformance | null = null
  let appearance: ActorAppearance | undefined
  let preview: ActorAppearance | undefined
  const base = new THREE.Vector3()
  let yaw = 0
  let sampledAt = 0
  let locomotion: ActorLocomotion | undefined
  let motion: MotionFrame | null = null
  const body = () => (state.phase === 'ready' ? state.body : undefined)
  const task = taskStride(preferredGaits, (id) => {
    void body()
      ?.prepareMotion([id], ctx.signal)
      .catch((e) => {
        if (!ctx.signal.aborted && state.phase === 'ready') ctx.error(String(e))
      })
  })
  const fallback = () => (state.phase === 'failed' ? state.fallback : undefined)
  const setBase = () => {
    if (motion) {
      ctx.root.position.fromArray(motion.root)
      ctx.root.rotation.y = motion.yaw
      return
    }
    if (locomotion) ctx.root.position.fromArray(locomotion.position)
    else ctx.root.position.copy(base)
    ctx.root.rotation.y = locomotion?.yaw ?? yaw
  }
  const frame = (seconds: number) => {
    const actor = body()
    if (!actor) return fallback()?.call('tick', (a) => a.tick?.(seconds))
    sampledAt = seconds
    setBase()
    if (!motion && locomotion) actor.setMotion(task.frame(actor.clipDuration(task.id)) ?? null)
    if (actor.pose(seconds, cue, ctx, !!locomotion?.walking, locomotion?.touch) && !cue?.grip)
      ctx.request({ animate: 0.035 })
  }
  const dispose = () => {
    const current = body() ?? fallback()
    state = { phase: 'disposed' }
    cue = null
    current?.dispose()
    ctx.signal.removeEventListener('abort', dispose)
  }
  if (ctx.signal.aborted) dispose()
  else {
    ctx.signal.addEventListener('abort', dispose, { once: true })
    void load()
      .then((next) => {
        if (state.phase !== 'loading') return next.dispose()
        state = { phase: 'ready', body: next }
        ctx.root.add(next.model)
        next.paint(preview ?? appearance)
        ctx.ready?.()
        frame(performance.now() / 1000)
        ctx.request({ shadow: true })
      })
      .catch(async (error: unknown) => {
        if (state.phase === 'disposed') return
        if (!plugins.actors.get('turntable')) {
          try {
            await ensureCatalog(['actors:turntable'])
          } catch (fallbackError) {
            if (!ctx.signal.aborted) ctx.error(String(fallbackError))
          }
          if (ctx.signal.aborted || (state as Mount).phase === 'disposed') return
        }
        body()?.dispose()
        // A broken or omitted Pilot must not replace the person's identity,
        // alter the archive or leave an empty fitting room with live sliders.
        const substitute = plugins.actors.mount('turntable', (def, signal) =>
          def.mount({ ...ctx, signal, file: undefined }),
        )
        state = { phase: 'failed', fallback: substitute }
        preview = undefined
        ctx.error(
          '无法加载赛璐璐伴侣。' +
            (substitute ? '暂用转盘形象。' : '') +
            (error instanceof Error ? error.message : String(error)),
        )
        ctx.ready?.()
        ctx.request({ shadow: true })
      })
  }
  return {
    update(view) {
      if (state.phase === 'disposed') return
      const { x, z, yaw: heading } = view.guide.pose
      base.set(x, 0, z)
      yaw = Math.PI - heading
      appearance = view.spec.character.appearance
      preview = undefined
      setBase()
      fallback()?.call('update', (a) => a.update(view))
      const actor = body()
      if (actor) {
        actor.paint(appearance)
        ctx.request({ shadow: true })
      }
    },
    motionCaps: () =>
      body()
        ? {
            v: 1,
            poses: ['closed', 'sideL', 'sideR', 'anklesL', 'anklesR', 'crossL', 'crossR'],
            gestures: ['talk', 'greet', 'nod', 'listen'],
            stack: true,
            gaits: preferredGaits,
            vrma: true,
            rigVersion: 'pilot-1',
          }
        : undefined,
    async prepareMotion(ids, signal) {
      const current = body()
      if (!current) throw Error('伴侣还未就绪')
      return current.prepareMotion(ids, AbortSignal.any([ctx.signal, signal]))
    },
    setMotion(f) {
      motion = f
      body()?.setMotion(f)
      setBase()
    },
    motionReport: () => body()?.motionReport(),
    fingertip: () => body()?.fingertip(),
    locomote(pose) {
      if (state.phase === 'disposed') return
      task.advance(pose)
      if (!motion && !pose?.walking) body()?.setMotion(null)
      locomotion = pose
      setBase()
      // A settled task does not schedule another frame. Apply the rest pose
      // synchronously so the last step is not frozen mid-stride.
      if (!pose?.walking) frame(sampledAt)
    },
    capabilities: () =>
      state.phase === 'failed' || state.phase === 'disposed' ? unavailable : customize.capabilities,
    previewAppearance(draft) {
      if (state.phase === 'disposed' || state.phase === 'failed') return
      preview = draft
      body()?.paint(preview ?? appearance)
      ctx.request({ shadow: true })
    },
    pendingFrame: () => state.phase === 'loading',
    canManipulate: () => !!body(),
    head: () => body()?.eyePosition() ?? fallback()?.call('head', (a) => a.head?.()),
    pick: (ray) => body()?.pick(ray) ?? fallback()?.call('pick', (a) => a.pick?.(ray)) ?? false,
    perform(next) {
      if (state.phase === 'disposed') return
      if (state.phase === 'failed') return fallback()?.call('perform', (a) => a.perform?.(next))
      // The fitting-room target stays local to this rig. A real room cue
      // always keeps its world anchor, including during a wardrobe change.
      cue =
        next && next.id === customize.fittingCue?.cue.id && !next.target && next.intent === 'point'
          ? { ...next, target: () => ctx.root.localToWorld(new THREE.Vector3(-0.82, 1.72, 0.68)) }
          : next
      // Clear the interaction synchronously even when the host ends the cue
      // without another animation tick. Keep the host's clock so a replay or
      // pause cannot be mistaken for time spent damping the released pose.
      if (!next) frame(sampledAt)
    },
    speak(seconds) {
      if (state.phase === 'disposed') return
      if (state.phase === 'failed') return fallback()?.call('speak', (a) => a.speak?.(seconds))
      cue = { id: 'voice', intent: 'speak', mood: 'happy', startedAt: seconds, durationMs: 1580 }
      ctx.request({ animate: 1.58 })
    },
    tick: frame,
    syncLighting() {
      return body()?.syncView(ctx) ?? false
    },
    diagnostics() {
      if (state.phase === 'failed' && state.fallback?.active)
        return {
          ready: false,
          phase: 'failed',
          fallback: 'turntable',
          substitute: state.fallback.call('diagnostics', (a) => a.diagnostics?.()),
        }
      return body()?.diagnostics() ?? { ready: false, phase: state.phase }
    },
    dispose,
  }
}
const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    const lease = host.actors.register({
      id: 'anime-code',
      title: manifest.title,
      resources: pilotResources,
      legacyAssets: false,
      fallback: ['turntable'],
      customize,
      mount: mountPilot,
    })
    return () => lease.dispose()
  },
}
export default plugin
