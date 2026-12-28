import * as THREE from 'three'
import type { ActorAppearance } from '../../src/composer/appearance'
import type {
  ActorContext,
  ActorInstance,
  ActorPerformance,
  FormaPlugin,
} from '../../src/plugins/types'
import type { Pilot } from './runtime'
import { pilotResources } from './resources'
import manifest from './plugin.json'

type Mount = { phase: 'loading' | 'failed' | 'disposed' } | { phase: 'ready'; body: Pilot }

// A mount owns one load. A late completion can only release its own model;
// appearance and cue changes while loading are consumed at attachment time.
export function mountPilot(
  ctx: ActorContext,
  load = async () => {
    const { loadPilot } = await import('./runtime')
    ctx.signal.throwIfAborted()
    return loadPilot(ctx.signal)
  },
): ActorInstance {
  let state: Mount = { phase: 'loading' }
  let cue: ActorPerformance | null = null
  let appearance: ActorAppearance | undefined
  const base = new THREE.Vector3()
  let yaw = 0
  let sampledAt = 0
  const body = () => (state.phase === 'ready' ? state.body : undefined)
  const setBase = () => {
    ctx.root.position.copy(base)
    ctx.root.rotation.y = yaw
  }
  const frame = (seconds: number) => {
    const actor = body()
    if (!actor) return
    sampledAt = seconds
    setBase()
    if (actor.pose(seconds, cue, ctx) && !cue?.grip) ctx.request({ animate: 0.035 })
  }
  const dispose = () => {
    const current = body()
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
        next.paint(appearance)
        frame(performance.now() / 1000)
        ctx.request({ shadow: true })
      })
      .catch((error: unknown) => {
        if (state.phase === 'disposed') return
        body()?.dispose()
        state = { phase: 'failed' }
        ctx.error('无法加载赛璐璐伴侣。' + (error instanceof Error ? error.message : String(error)))
        ctx.request()
      })
  }
  return {
    update(view) {
      if (state.phase === 'disposed') return
      const { x, z, yaw: heading } = view.guide.pose
      base.set(x, 0, z)
      yaw = Math.PI - heading
      appearance = view.spec.character.appearance
      setBase()
      const actor = body()
      if (actor) {
        actor.paint(appearance)
        ctx.request({ shadow: true })
      }
    },
    pendingFrame: () => state.phase === 'loading',
    canManipulate: () => !!body(),
    head: () => body()?.eyePosition(),
    pick: (ray) => body()?.pick(ray) ?? false,
    perform(next) {
      if (state.phase === 'disposed') return
      cue = next
      // Clear the interaction synchronously even when the host ends the cue
      // without another animation tick. Keep the host's clock so a replay or
      // pause cannot be mistaken for time spent damping the released pose.
      if (!next) frame(sampledAt)
    },
    speak(seconds) {
      if (state.phase === 'disposed') return
      cue = { id: 'voice', intent: 'speak', mood: 'happy', startedAt: seconds, durationMs: 1580 }
      ctx.request({ animate: 1.58 })
    },
    tick: frame,
    syncLighting() {
      return body()?.syncView(ctx) ?? false
    },
    diagnostics() {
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
      mount: mountPilot,
    })
    return () => lease.dispose()
  },
}
export default plugin
