import * as THREE from 'three'
import { gripStep, validGrip } from '../../src/plugins/arm-ik'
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
  const base = new THREE.Vector3()
  let baseYaw = 0
  let lastStep: THREE.Vector3 | undefined
  let lastStepTime = 0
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
      base.set(x, 0, z)
      ctx.root.position.copy(base)
      baseYaw = Math.PI - yaw
      ctx.root.rotation.y = baseYaw
    },
    canManipulate: () => !!rig?.canManipulate,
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
      if (!next) {
        ctx.root.position.copy(base)
        ctx.root.rotation.y = baseYaw
        lastStep = undefined
      }
      rig?.perform(next)
      rig?.tick(performance.now() / 1000)
    },
    tick(seconds) {
      ctx.root.position.copy(base)
      ctx.root.rotation.y = baseYaw
      const sample = activePerformance(cue, seconds)?.grip?.()
      const grip = validGrip(sample) ? sample : undefined
      if (grip?.stance) {
        const localTarget = ctx.root.parent
          ? ctx.root.parent.worldToLocal(grip.position.clone())
          : grip.position.clone()
        const turn = Math.atan2(localTarget.x - base.x, localTarget.z - base.z) - baseYaw
        ctx.root.rotation.y =
          baseYaw +
          Math.atan2(Math.sin(turn), Math.cos(turn)) * THREE.MathUtils.clamp(grip.weight, 0, 1)
      }
      const shoulder = rig?.shoulder()
      if (grip && shoulder) {
        const worldBase = ctx.root.getWorldPosition(new THREE.Vector3())
        const offset = gripStep(worldBase, shoulder, grip)
        const localEnd = ctx.root.parent
          ? ctx.root.parent.worldToLocal(worldBase.add(offset))
          : worldBase.add(offset)
        ctx.root.position.copy(localEnd)
      }
      const location = ctx.root.getWorldPosition(new THREE.Vector3())
      const dt = seconds - lastStepTime
      const stride =
        lastStep && dt > 0 && dt < 0.2 ? Math.min(1, location.distanceTo(lastStep) / dt / 0.5) : 0
      lastStep = location
      lastStepTime = seconds
      rig?.tick(seconds, stride)
    },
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
