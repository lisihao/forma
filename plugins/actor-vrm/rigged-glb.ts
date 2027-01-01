import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { inspectGlb } from '../../src/spatial/embedded-glb'
import { twoBonePoints } from '../../src/plugins/arm-ik'
import { expressionAt } from '../../src/plugins/actor-expression'
import type {
  ActorContext,
  ActorInstance,
  ActorLocomotion,
  ActorPerformance,
} from '../../src/plugins/types'
import { release } from './rig'

const V = THREE.Vector3,
  Q = THREE.Quaternion
const maxFile = 128_000_000
const sides = ['left', 'right'] as const
type SkeletonMap = Map<string, THREE.Bone>

// Infer semantic landmarks from the actual skin's joints. Ignore similarly
// named meshes, corrective bones and individual facial shape drivers.
export function boneRole(name: string): string | undefined {
  const key = name
    .toLowerCase()
    .replace(/^(?:mixamorig|armature|j_bip|bip0?1|facial)[\s:_.-]*/, '')
    .replace(/[^a-z0-9]/g, '')
  if (/^(?:hips|pelvis|rootpelvis)$/.test(key)) return 'hips'
  if (/^head(?:0?1)?$/.test(key)) return 'head'
  if (/^neck(?:0?[12])?$/.test(key)) return 'neck'
  if (/^(?:spine0?[0-5]?|chest|upperchest)$/.test(key)) return 'spine'
  for (const side of sides) {
    const short = side[0]
    for (const marker of [side, short]) {
      const candidates: string[] = []
      if (key.startsWith(marker)) candidates.push(key.slice(marker.length))
      if (key.endsWith(marker)) candidates.push(key.slice(0, -marker.length))
      for (const item of candidates) {
        const limb: Record<string, string> = {
          clavicle: 'Shoulder',
          shoulder: 'Shoulder',
          upperarm: 'UpperArm',
          arm: 'UpperArm',
          forearm: 'LowerArm',
          lowerarm: 'LowerArm',
          elbow: 'LowerArm',
          hand: 'Hand',
          wrist: 'Hand',
          eyeball: 'Eye',
          eye: 'Eye',
          upperleg: 'Thigh',
          upleg: 'Thigh',
          thigh: 'Thigh',
          leg: 'Calf',
          calf: 'Calf',
          lowerleg: 'Calf',
          foot: 'Foot',
          ankle: 'Foot',
          toebase: 'Toe',
          ball: 'Toe',
          toes: 'Toe',
        }
        if (limb[item]) return side + limb[item]
        const finger = /^(?:hand)?(thumb|index|middle|ring|little|pinky)(?:0?([1-4])|([a-z]+))$/.exec(
          item,
        )
        if (finger) {
          const phalanges: Record<string, number> = {
            metacarpal: 0,
            proximal: 1,
            intermediate: 2,
            distal: 3,
            tip: 4,
          }
          const digit = finger[1] === 'little' ? 'pinky' : finger[1]
          const level = finger[2] ?? phalanges[finger[3]]
          if (level !== undefined) return side + '-' + digit + '-' + level
        }
      }
    }
  }
}
export function resolveJoints(root: THREE.Object3D): SkeletonMap {
  const map: SkeletonMap = new Map()
  const candidates = new Set<THREE.Bone>()
  root.traverse((object) => {
    if (
      object instanceof THREE.SkinnedMesh &&
      object.geometry.hasAttribute('skinWeight') &&
      object.geometry.hasAttribute('skinIndex')
    ) {
      for (const b of object.skeleton.bones) candidates.add(b)
    }
  })
  for (const bone of candidates) {
    const id = boneRole(bone.name)
    if (!id) continue
    const old = map.get(id)
    // Of a series of spine/neck bones use the uppermost control.
    if (
      !old ||
      ((id === 'neck' || id === 'spine') &&
        bone.getWorldPosition(new V()).y > old.getWorldPosition(new V()).y)
    )
      map.set(id, bone)
  }
  if (
    !map.has('head') ||
    !map.has('hips') ||
    !map.has('spine') ||
    !sides.every((side) => ['UpperArm', 'LowerArm', 'Hand'].every((part) => map.has(side + part)))
  )
    throw Error('未找到完整的蒙皮人形骨架。请在 Humanoit 选择 Rigged GLB 导出，保留头、躯干和双臂。')
  return map
}
function measured(root: THREE.Object3D) {
  root.updateWorldMatrix(true, true)
  const box = new THREE.Box3().setFromObject(root, true)
  const height = box.max.y - box.min.y
  if (box.isEmpty() || height < 1e-5 || height > 1e5 || !Number.isFinite(height))
    throw Error('无法测量角色的实际全身高度。')
  return box
}
export async function loadRiggedGlb(bytes: ArrayBuffer) {
  const spec = inspectGlb(bytes, maxFile, 4_000_000, 16_000_000)
  if (!spec.skins?.length || !spec.meshes?.length) throw Error('请导入带蒙皮和关节的 Rigged GLB。')
  const manager = new THREE.LoadingManager().setURLModifier((url) => {
    if (!url.startsWith('blob:') && !url.startsWith('data:')) throw Error('绑骨模型的纹理必须内嵌。')
    return url
  })
  const decoded = await new GLTFLoader(manager).parseAsync(bytes, '')
  const scene = new THREE.Group(),
    axis = new THREE.Group()
  scene.add(axis)
  axis.add(decoded.scene)
  // Play a supplied idle take once, then let the normal stage take control.
  // No generated gait or per-skeleton retargeting is involved.
  const take = decoded.animations.find(
    (a) => /^idle(?:[._ -]\d+)?$/i.test(a.name) && a.duration > 0 && a.duration <= 30,
  )
  let mixer: THREE.AnimationMixer | undefined
  const dispose = () => {
    mixer?.stopAllAction()
    mixer?.uncacheRoot(decoded.scene)
    release(scene)
    for (const other of decoded.scenes) if (other !== decoded.scene) release(other)
  }
  try {
    decoded.scene.traverse((o) => {
      if (o instanceof THREE.Light) o.visible = false
      if (o instanceof THREE.Mesh) {
        o.castShadow = true
        o.receiveShadow = true
      }
    })
    scene.updateMatrixWorld(true)
    const map = resolveJoints(scene)
    const at = (id: string) => map.get(id)!.getWorldPosition(new V())
    const up = at('head').sub(at('hips')).normalize()
    if (up.lengthSq() < 0.99) throw Error('人形骨架缺少可用的纵轴。')
    axis.quaternion.setFromUnitVectors(up, new V(0, 1, 0))
    axis.updateMatrixWorld(true)
    const left = at('leftUpperArm').sub(at('rightUpperArm'))
    axis.quaternion.premultiply(new Q().setFromAxisAngle(new V(0, 1, 0), Math.atan2(left.z, left.x)))
    axis.updateMatrixWorld(true)
    // Relax a T/A-pose in skeleton space; keep already posed exports intact.
    const direction = (b: THREE.Bone, c: THREE.Bone) =>
      c.getWorldPosition(new V()).sub(b.getWorldPosition(new V())).normalize()
    for (const side of sides) {
      const arm = map.get(side + 'UpperArm')!,
        elbow = map.get(side + 'LowerArm')!
      const current = direction(arm, elbow)
      if (Math.abs(current.x) > 0.57 && Math.abs(current.z) < 0.5) {
        const target = new V(side === 'right' ? -0.22 : 0.18, -0.975, 0.055).normalize()
        const convert = arm.parent!.getWorldQuaternion(new Q()).invert()
        arm.quaternion.premultiply(
          new Q().setFromUnitVectors(current.applyQuaternion(convert), target.applyQuaternion(convert)),
        )
        arm.updateMatrixWorld(true)
      }
    }
    const box = measured(scene)
    const ratio = 1.72 / (box.max.y - box.min.y)
    const offset = box.getCenter(new V())
    offset.y = box.min.y
    axis.scale.setScalar(ratio)
    axis.position.copy(offset).multiplyScalar(-ratio)
    scene.updateMatrixWorld(true)
    const normalized = measured(scene)
    const bound = Array.from(new Set(map.values()))
    const rest = new Map(bound.map((b) => [b, b.quaternion.clone()]))
    const index = [4, 3, 2, 1].map((i) => map.get('right-index-' + i)).find(Boolean)
    const head = map.get('head')!
    const activate = (b: THREE.Bone, rotation: THREE.Quaternion) => {
      const parent = b.parent!.getWorldQuaternion(new Q())
      const change = parent.clone().invert().multiply(rotation).multiply(parent)
      b.quaternion.premultiply(change)
      b.updateMatrixWorld(true)
    }
    const local = (key: string, rx: number, ry: number, rz = 0) => {
      const b = map.get(key)
      if (!b) return
      const q = scene.getWorldQuaternion(new Q())
      activate(
        b,
        q
          .clone()
          .multiply(new Q().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')))
          .multiply(q.invert()),
      )
    }
    const point = (goal: THREE.Vector3, weight: number) => {
      if (!index) return
      const upper = map.get('rightUpperArm')!,
        lower = map.get('rightLowerArm')!,
        hand = map.get('rightHand')!
      const start = at('rightUpperArm'),
        forearm = at('rightLowerArm'),
        wrist = at('rightHand')
      const dir = goal.clone().sub(start).normalize()
      const palm = goal.clone().addScaledVector(dir, -index.getWorldPosition(new V()).distanceTo(wrist))
      const plan = twoBonePoints(
        start,
        palm,
        new V(-0.74, -1, -0.28).applyQuaternion(scene.getWorldQuaternion(new Q())),
        start.distanceTo(forearm),
        forearm.distanceTo(wrist),
      )
      if (!plan) return
      function track(b: THREE.Bone, c: THREE.Bone, v: THREE.Vector3) {
        const target = new Q().setFromUnitVectors(direction(b, c), v.normalize())
        activate(b, new Q().slerp(target, weight))
      }
      track(upper, lower, plan.elbow.clone().sub(start))
      track(lower, hand, plan.wrist.clone().sub(plan.elbow))
      track(hand, index, dir)
    }
    let clipTime = 0,
      playedFrames = 0
    function previewClip(age: number) {
      if (!take) return
      const end = Math.min(3, take.duration)
      if (age >= end || age < 0) {
        mixer?.stopAllAction()
        return
      }
      mixer ??= new THREE.AnimationMixer(decoded.scene)
      const track = mixer.clipAction(take)
      track.setEffectiveWeight(Math.min(1, age * 5, (end - age) * 5))
      track.play()
      mixer.setTime(age)
      clipTime = age
      playedFrames++
    }
    let breath = 0,
      focus = 0,
      pointing = 0
    const apply = (
      target: THREE.Vector3,
      cue: ActorPerformance | null,
      seconds: number,
      age: number,
      walk?: ActorLocomotion,
    ) => {
      for (const b of bound) b.quaternion.copy(rest.get(b)!)
      scene.updateWorldMatrix(true, true)
      const act = cue ? expressionAt(cue, seconds).weight : 0
      const dir = target
        .clone()
        .sub(head.getWorldPosition(new V()))
        .applyQuaternion(scene.getWorldQuaternion(new Q()).invert())
      const yaw = Math.atan2(dir.x, dir.z),
        pitch = Math.atan2(dir.y, Math.hypot(dir.x, dir.z))
      focus = 1 - THREE.MathUtils.smoothstep(Math.abs(yaw), 0.74, 1.67)
      const look = THREE.MathUtils.clamp(yaw, -0.93, 0.93) * focus
      const tilt = THREE.MathUtils.clamp(-pitch, -0.41, 0.47) * focus
      breath = age < 2.3 ? 0.011 * Math.sin((Math.PI * age) / 2.3) ** 2 : 0
      local('spine', breath, look * 0.14)
      local('neck', tilt * 0.31, look * 0.23)
      local('head', tilt * 0.52, look * 0.43, 0.019 * act)
      for (const [i, side] of sides.entries()) {
        local(side + 'Eye', tilt * 0.17, look * 0.2 + (i ? 0.016 : -0.016))
        if (walk?.walking) local(side + 'Thigh', Math.sin(seconds * 7.1) * (i ? -0.24 : 0.24), 0)
      }
      pointing = walk?.touch?.weight ?? (cue?.intent === 'point' ? act : 0)
      if (pointing) point(walk?.touch?.target ?? target, pointing)
    }
    return {
      scene,
      apply,
      previewClip,
      hasClip: !!take,
      dispose,
      portraitBounds: () => normalized.clone().applyMatrix4(scene.matrixWorld),
      head: () =>
        map.has('leftEye') && map.has('rightEye')
          ? at('leftEye').lerp(at('rightEye'), 0.5)
          : head.getWorldPosition(new V()),
      fingertip: () => index?.getWorldPosition(new V()),
      pick: (ray: THREE.Raycaster) => ray.intersectObject(scene, true).length > 0,
      diagnostics: () => ({
        ready: true,
        format: 'rigged-glb',
        private: true,
        mapped: [...map.keys()].sort(),
        clips: decoded.animations.map((c) => ({
          name: c.name,
          seconds: c.duration,
          tracks: c.tracks.length,
        })),
        playedFrames,
        clipTime,
        height: normalized.max.y - normalized.min.y,
        footY: normalized.min.y,
        breath,
        focus,
        pointing,
        tip: index?.getWorldPosition(new V()).toArray(),
      }),
    }
  } catch (e) {
    dispose()
    throw e
  }
}

export async function validateRigged(file: File, signal: AbortSignal) {
  if (!/\.glb$/i.test(file.name) || !file.size || file.size > maxFile)
    throw Error('请选择不超过 128 MB 的本机 Rigged GLB。')
  signal.throwIfAborted()
  const data = await file.arrayBuffer()
  signal.throwIfAborted()
  const actor = await loadRiggedGlb(data)
  actor.dispose()
  signal.throwIfAborted()
}
export function mountRigged(ctx: ActorContext): ActorInstance {
  type State =
    | { phase: 'loading' | 'failed' | 'disposed' }
    | { phase: 'live'; actor: Awaited<ReturnType<typeof loadRiggedGlb>> }
  let state: State = { phase: 'loading' }
  let cue: ActorPerformance | null = null,
    walk: ActorLocomotion | undefined
  let wake = performance.now() / 1000
  let arrived: number | undefined
  const base = new V(),
    camera = new V()
  let yaw = 0
  const live = () => (state.phase === 'live' ? state.actor : undefined)
  const pose = () => {
    if (walk) ctx.root.position.fromArray(walk.position)
    else ctx.root.position.copy(base)
    ctx.root.rotation.y = walk?.yaw ?? yaw
  }
  const tick = (seconds: number) => {
    const a = live()
    if (!a) return
    pose()
    const target = cue?.target?.() ?? walk?.touch?.target ?? ctx.camera.position
    a.apply(target, cue, seconds, Math.max(0, seconds - wake), walk)
    if (arrived !== undefined) {
      const age = cue || walk ? 3 : Math.max(0, seconds - arrived)
      a.previewClip(age)
      if (age >= 3) arrived = undefined
    }
  }
  const dispose = () => {
    const a = live()
    state = { phase: 'disposed' }
    a?.dispose()
    ctx.signal.removeEventListener('abort', dispose)
  }
  ctx.signal.addEventListener('abort', dispose, { once: true })
  if (ctx.signal.aborted) dispose()
  else
    void ctx
      .file!.arrayBuffer()
      .then((bytes) => {
        ctx.signal.throwIfAborted()
        return loadRiggedGlb(bytes)
      })
      .then((actor) => {
        if (state.phase !== 'loading') return actor.dispose()
        state = { phase: 'live', actor }
        ctx.root.add(actor.scene)
        wake = performance.now() / 1000
        if (actor.hasClip) arrived = wake
        tick(wake)
        ctx.ready?.()
        ctx.request({ shadow: true, animate: actor.hasClip ? 3.17 : 2.35 })
      })
      .catch((error) => {
        if (state.phase === 'disposed') return
        live()?.dispose()
        state = { phase: 'failed' }
        ctx.error('无法加载私有绑骨伴侣。' + (error instanceof Error ? error.message : String(error)))
        ctx.ready?.()
        ctx.request()
      })
  return {
    update(view) {
      const p = view.guide.pose
      base.set(p.x, 0, p.z)
      yaw = Math.PI - p.yaw
      pose()
      tick(performance.now() / 1000)
    },
    perform(next) {
      cue = next
      wake = performance.now() / 1000
      tick(wake)
      ctx.request({ animate: next ? (next.durationMs ?? 2200) / 1000 : 0.26, shadow: true })
    },
    locomote(pose) {
      walk = pose
      tick(performance.now() / 1000)
    },
    tick,
    dispose,
    head: () => live()?.head(),
    portraitBounds: () => live()?.portraitBounds(),
    fingertip: () => live()?.fingertip(),
    pick: (ray) => live()?.pick(ray) ?? false,
    pendingFrame: () => state.phase === 'loading',
    canManipulate: () => false,
    syncLighting() {
      if (!live() || ctx.camera.position.distanceToSquared(camera) < 0.00001) return false
      camera.copy(ctx.camera.position)
      tick(performance.now() / 1000)
      return true
    },
    diagnostics: () => live()?.diagnostics() ?? { phase: state.phase, ready: false },
  }
}
