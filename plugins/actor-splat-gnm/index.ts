import type {
  ActorContext,
  ActorInstance,
  ActorPerformance,
  FormaPlugin,
} from '../../src/plugins/types'
import type { HabitatView } from '../../src/composer/habitat'
import manifest from './plugin.json'

const resource = '/plugins/actor-splat-gnm/selfcheck.spz'
async function validate(file: File, signal: AbortSignal, limit?: number) {
  if (!/\.spz$/i.test(file.name) || file.size > 128_000_000)
    throw Error('请选择 128MB 以内的 .spz 文件')
  signal.throwIfAborted()
  const { inspectSpz } = await import('./protocol')
  await inspectSpz(new Uint8Array(await file.arrayBuffer()), limit)
  signal.throwIfAborted()
}

/** Register a cheap synchronous S0 lease. The decoder, rig and renderer are
 * absent from the initial graph, including worlds that use other actors. */
function mount(ctx: ActorContext): ActorInstance {
  let current: ActorInstance | undefined
  let pending: HabitatView | undefined
  let cue: ActorPerformance | null = null
  let disposed = false
  let failure: string | undefined
  const gone = () => disposed || ctx.signal.aborted
  void import('./runtime')
    .then((module) => {
      if (gone()) return
      current = module.mount(ctx, resource, () => import('@sparkjsdev/spark'))
      if (pending) current.update(pending)
      if (cue) current.perform?.(cue)
      pending = undefined
    })
    .catch((error) => {
      if (gone()) return
      current?.dispose()
      current = undefined
      failure = error instanceof Error ? error.message : String(error)
      ctx.error('无法启动 3DGS 运行时。' + failure)
    })
  return {
    update(view) {
      if (current) current.update(view)
      else pending = view
    },
    perform(next) {
      cue = next
      current?.perform?.(next)
    },
    canManipulate: () => current?.canManipulate?.() ?? false,
    pendingFrame: () => !gone() && !failure && (current?.pendingFrame?.() ?? true),
    tick: (seconds) => current?.tick?.(seconds),
    speak: (seconds) => current?.speak?.(seconds),
    head: () => current?.head?.(),
    pick: (ray) => current?.pick?.(ray) ?? false,
    diagnostics: () =>
      current?.diagnostics?.() ?? {
        ready: false,
        state: failure ? 'error' : 'loading',
        error: failure,
      },
    dispose() {
      if (disposed) return
      disposed = true
      pending = undefined
      cue = null
      current?.dispose()
      current = undefined
    },
  }
}
const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    const lease = host.actors.register({
      id: 'splat-gnm',
      title: 'Splat 3DGS 伙伴',
      resources: [resource],
      file: { accept: '.spz', resource, validate },
      mount,
    })
    return () => lease.dispose()
  },
}
export default plugin
