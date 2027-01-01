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
type StaticModel = Awaited<ReturnType<typeof import('./static-glb').loadStaticGlb>>
// Validate before replacing a live character. A first mount consumes the
// prepared model, subsequent mounts decode the immutable file again.
const staged = new WeakMap<File, Awaited<ReturnType<typeof loadRig>>>()
async function validate(file: File, signal: AbortSignal) {
  if (/\.glb$/i.test(file.name)) {
    const { loadStaticGlb, MAX_GLB_BYTES } = await import('./static-glb')
    if (!file.size || file.size > MAX_GLB_BYTES) throw Error('GLB 文件大小无效')
    signal.throwIfAborted()
    const model = await loadStaticGlb(await file.arrayBuffer())
    model.dispose()
    signal.throwIfAborted()
    return
  }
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

// A batch displays only the last file. Dispose decoded images and materials
// for the others as soon as their arm capability has been recorded.
export async function releasePreparedVrm(file: File) {
  const model = staged.get(file)
  if (!model) return false
  staged.delete(file)
  const { release, hasGrip } = await import('./rig')
  try {
    return hasGrip(model)
  } finally {
    release(model.scene)
  }
}

// Keep the simple remote GLB display path separate. Only a successfully
// validated local File may mount a skeleton; the file is never a URL.
const privateMounts = new WeakMap<File, typeof import('./rigged-glb').mountRigged>()
async function preparePrivate(file: File, signal: AbortSignal) {
  const { validateRigged, mountRigged } = await import('./rigged-glb')
  await validateRigged(file, signal)
  signal.throwIfAborted()
  privateMounts.set(file, mountRigged)
}
function mount(ctx: ActorContext): ActorInstance {
  if (ctx.privateFile) {
    const selected = ctx.file && privateMounts.get(ctx.file)
    if (!selected) throw Error('需重新校验本机绑骨 GLB。')
    return selected(ctx)
  }
  let rig: Rig | undefined
  let staticModel: StaticModel | undefined
  let disposed = false
  let cue: ActorPerformance | null = null
  const base = new THREE.Vector3()
  let baseYaw = 0
  let lastStep: THREE.Vector3 | undefined
  let lastStepTime = 0
  const gone = () => disposed || ctx.signal.aborted
  async function open() {
    if (ctx.file && /\.glb$/i.test(ctx.file.name)) {
      const { loadStaticGlb, MAX_GLB_BYTES } = await import('./static-glb')
      if (gone()) return
      if (!ctx.file.size || ctx.file.size > MAX_GLB_BYTES) throw Error('GLB 文件大小无效')
      const bytes = await ctx.file.arrayBuffer()
      if (gone()) return
      const model = await loadStaticGlb(bytes)
      if (gone()) return model.dispose()
      staticModel = model
      ctx.root.add(model.scene)
      ctx.root.updateMatrixWorld(true)
      ctx.ready?.()
      ctx.request({ shadow: true })
      return
    }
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
      ctx.ready?.()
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
    portraitBounds: () => rig?.portraitBounds() ?? staticModel?.portraitBounds(),
    pick: (ray) => rig?.pick(ray) ?? staticModel?.pick(ray) ?? false,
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
    diagnostics: () =>
      rig?.diagnostics() ?? (staticModel ? { ready: true, format: 'glb' } : { ready: false }),
    dispose() {
      disposed = true
      cue = null
      rig?.dispose()
      rig = undefined
      staticModel?.dispose()
      staticModel = undefined
    },
  }
}

const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    const registration = host.actors.register({
      id: 'vrm',
      legacyAssets: false,
      title: 'VRM 开源虚拟人（@pixiv/three-vrm）',
      resources: [resource],
      file: {
        accept: '.vrm',
        resource,
        validate,
        privateImport: {
          accept: '.glb',
          label: '导入 Humanoit 绑骨 GLB',
          validate: preparePrivate,
          async guidance(host, signal) {
            ;(await import('./private-panel')).guidance(host, signal)
          },
        },
      },
      mount,
    })
    return () => registration.dispose()
  },
}
export default plugin
