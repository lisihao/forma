import type {
  ActorContext,
  ActorInstance,
  ActorPerformance,
  FormaPlugin,
} from '../../src/plugins/types'
import { readWorldResource } from '../../src/composer/world-resources'
import type { animateRig, loadRig } from './rig'
import { activePerformance } from '../../src/plugins/actor-pose'
import manifest from './plugin.json'

const resource = '/plugins/actor-vrm/atelier.vrm'
type Rig = ReturnType<typeof animateRig>
// Validate before replacing a live character. A first mount consumes the
// prepared model, subsequent mounts decode the immutable file again.
const staged = new WeakMap<File, Awaited<ReturnType<typeof loadRig>>>()
async function validate(file: File, signal: AbortSignal) {
  if (!/\.vrm$/i.test(file.name) || !file.size) throw Error('请选择本地 .vrm 文件')
  const { loadRig, release } = await import('./rig')
  signal.throwIfAborted()
  const vrm = await loadRig(await file.arrayBuffer())
  if (signal.aborted) {
    release(vrm.scene)
    signal.throwIfAborted()
  }
  staged.set(file, vrm)
}

function mount(ctx: ActorContext): ActorInstance {
  let rig: Rig | undefined
  let disposed = false
  let cue: ActorPerformance | null = null
  const gone = () => disposed || ctx.signal.aborted
  async function open() {
    const { loadRig, animateRig, release } = await import('./rig')
    if (gone()) return
    const file = ctx.file
    let model = file && staged.get(file)
    if (file) staged.delete(file)
    if (!model) {
      const bytes = file ? await file.arrayBuffer() : (await readWorldResource(resource)).slice().buffer
      if (gone()) return
      model = await loadRig(bytes)
    }
    if (gone()) return release(model.scene)
    try {
      rig = animateRig(model, ctx.daylight)
      ctx.root.add(rig.scene)
      ctx.root.updateMatrixWorld(true)
      const now = performance.now() / 1000
      rig.begin(now)
      cue = activePerformance(cue, now)
      rig.perform(cue)
      if (cue) rig.tick(now)
      const remaining = cue ? cue.startedAt + (cue.durationMs ?? 2400) / 1000 - now : 0
      ctx.request({ animate: Math.max(1.65, remaining), shadow: true })
    } catch (error) {
      release(model.scene)
      rig = undefined
      throw error
    }
  }
  void open().catch((e) => {
    if (!gone()) ctx.error('无法加载角色。' + (e instanceof Error ? e.message : String(e)))
  })
  return {
    update(view) {
      const { x, z, yaw } = view.guide.pose
      ctx.root.position.set(x, 0, z)
      ctx.root.rotation.y = Math.PI - yaw
    },
    head: () => rig?.head(),
    pick: (ray) => rig?.pick(ray) ?? false,
    speak(seconds) {
      if (!rig || gone()) return
      cue = null
      rig.perform(null)
      rig.speak(seconds)
      ctx.request({ animate: 1.65 })
    },
    perform(next) {
      if (gone()) return
      cue = next
      rig?.perform(next)
      rig?.tick(performance.now() / 1000)
    },
    tick: (seconds) => rig?.tick(seconds),
    diagnostics: () => rig?.diagnostics() ?? { ready: false },
    dispose() {
      disposed = true
      cue = null
      rig?.dispose()
      rig = undefined
    },
  }
}

const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    const registration = host.actors.register({
      id: 'vrm',
      title: 'VRM 开源虚拟人（@pixiv/three-vrm）',
      resources: [resource],
      file: { accept: '.vrm', resource, validate },
      mount,
    })
    return () => registration.dispose()
  },
}
export default plugin
