// Normalized VRMC_vrm_animation → local joint rotations. The shipped Pilot
// cache is the fast path. Other rig adapters can supply a calibrated T-basis
// and reuse the exact same track sampler, with no loader in the boot bundle.
import { Quaternion as Q, Vector3 as V, LoadingManager, type Matrix4 } from 'three'
import { calibrateThumbs } from './thumb'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { sample, verifiedClipBytes, type Clip, type Track, mapping, maskAllows } from './clips'
import { currentPack, packFile, type MotionPack } from '../community'
import type { RootPolicy } from '../contracts'
import { splitHeading } from './full-body'
import { readWorldResource } from '../../composer/world-resources'

export type HumanoidBasis = {
  bones: ReadonlyMap<string, { target: string; parentWorld: Q; world: Q; offset?: V }>
  restHip: V
  parentInverse: Matrix4
}
export type StandardMotion = Clip & { restHip: V; offsets?: Map<string, V>; rootMotion?: RootPolicy }

/** A glTF animation-only profile. No dependency fetches or executable scene
 * extensions. Only normalized rotation and hip translation are authored. */
export async function decodeVrma(
  bytes: Uint8Array,
  absent: readonly string[] = [],
): Promise<StandardMotion> {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (
    data.getUint32(0, true) !== 0x46546c67 ||
    data.getUint32(4, true) !== 2 ||
    data.getUint32(8, true) !== bytes.length ||
    data.getUint32(16, true) !== 0x4e4f534a
  )
    throw Error('VRMA 容器无效')
  const j = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + data.getUint32(12, true))))
  const map = j.extensions?.VRMC_vrm_animation?.humanoid?.humanBones
  if (
    !map?.hips ||
    j.images ||
    j.meshes ||
    j.buffers?.length !== 1 ||
    j.buffers[0].uri !== undefined ||
    j.animations?.length !== 1
  )
    throw Error('只支持独立的标准人形动作')
  const restHip = new V().fromArray(j.nodes[map.hips.node].translation)
  if (!(restHip.y > 0.1)) throw Error('VRMA 缺少骨盆标定高度')
  const bones = new Map<number, string>()
  const offsets = new Map<string, V>()
  for (const [name, ref] of Object.entries<{ node: number }>(map)) {
    if (!j.nodes[ref.node] || j.nodes[ref.node].matrix || j.nodes[ref.node].rotation)
      throw Error('动作需要规范化的 T 姿态')
    if (!absent.includes(name)) bones.set(ref.node, name)
    const delta = new V().fromArray(j.nodes[ref.node].translation ?? [0, 0, 0])
    if (!delta.toArray().every(Number.isFinite)) throw Error('无效的骨骼标定 ' + name)
    offsets.set(name, delta)
  }
  const manager = new LoadingManager()
  manager.setURLModifier(() => {
    throw Error('不允许动作文件引用外部资源')
  })
  const gltf = await new GLTFLoader(manager).parseAsync(bytes.slice().buffer as ArrayBuffer, '')
  const clip = gltf.animations[0]
  if (!clip?.validate() || !Number.isFinite(clip.duration)) throw Error('动作轨道无效')
  const tracks: Track[] = []
  for (const [i, { target, sampler }] of j.animations[0].channels.entries()) {
    const bone = bones.get(target.node)
    if (!bone) continue
    const rotation = target.path === 'rotation',
      curve = j.animations[0].samplers[sampler].interpolation ?? 'LINEAR'
    if (
      !['STEP', 'LINEAR'].includes(curve) ||
      (!rotation && (target.path !== 'translation' || bone !== 'hips'))
    )
      throw Error('不支持的 VRMA 轨道')
    const { times, values } = clip.tracks[i]
    tracks.push({ bone, rotation, step: curve === 'STEP', times, values })
  }
  return { restHip, tracks, duration: clip.duration, offsets }
}

// Keep the command-line validator and both live actors on one selection rule.
export function selectPackTracks(
  clip: StandardMotion,
  pack: Pick<MotionPack, 'mask' | 'rootMotion'>,
): StandardMotion {
  const full = pack.mask === 'fullBody'
  const tracks = clip.tracks.filter((t) =>
    t.rotation
      ? mapping[t.bone] && maskAllows(pack.mask, mapping[t.bone])
      : full && pack.rootMotion !== 'none' && t.bone === 'hips',
  )
  const bones = new Set(tracks.filter((t) => t.rotation).map((t) => t.bone))
  if (!bones.size) throw Error('mask 选中的骨区没有可播放的旋转轨道。')
  if (full) {
    for (const b of [
      'hips',
      'leftUpperLeg',
      'leftLowerLeg',
      'leftFoot',
      'rightUpperLeg',
      'rightLowerLeg',
      'rightFoot',
    ]) {
      if (!bones.has(b)) throw Error('fullBody 缺少旋转轨道 ' + b)
    }
    if (pack.rootMotion !== 'none' && !tracks.some((t) => !t.rotation))
      throw Error('rootMotion 需要 hips 位移轨道')
  }
  return { ...clip, tracks, ...(full && { rootMotion: pack.rootMotion }) }
}
export async function loadStandardClip(id: string) {
  if (id.startsWith('vrma:')) {
    const pack = currentPack(id)
    if (!pack) throw Error('该动作包已停用')
    const data = await readWorldResource(packFile(pack))
    const digest = Array.from(
      new Uint8Array(await crypto.subtle.digest('SHA-256', data.slice())),
      (n) => n.toString(16).padStart(2, '0'),
    ).join('')
    if (digest !== pack.sha256) throw Error('动作文件与登记版本不符')
    const clip = await decodeVrma(data)
    if (currentPack(id) !== pack || Math.abs(clip.duration - pack.seconds) > 0.035)
      throw Error('动作时长或版本不符')
    return selectPackTracks(clip, pack)
  }
  const { source, bytes } = await verifiedClipBytes(id, 'vrma')
  return decodeVrma(bytes, source.absentRotations)
}

/** A missing upperChest on the target is contracted into each first child.
 * An absent *source* track never synthesizes a rest rotation over live fingers. */
export function retarget(m: StandardMotion, basis: HumanoidBasis): Clip {
  const thumbs = calibrateThumbs(m, basis)
  const upper =
    !basis.bones.has('upperChest') && m.tracks.find((t) => t.bone === 'upperChest' && t.rotation)
  const tracks: Track[] = []
  const clip: Clip = { duration: m.duration, tracks }
  const hipRotation =
    m.rootMotion !== undefined
      ? splitHeading(clip, m, m.rootMotion, basis.restHip.y / m.restHip.y)
      : undefined
  for (const src of m.tracks) {
    const t = hipRotation && src.bone === 'hips' && src.rotation ? hipRotation : src
    const thumb = thumbs.get(t.bone)
    const ref = basis.bones.get(t.bone)
    if (!ref) continue
    const fold = upper && ['neck', 'leftShoulder', 'rightShoulder'].includes(t.bone) ? upper : undefined
    const times = fold ? Float32Array.from(new Set([...fold.times, ...t.times])).sort() : t.times
    const values = new Float32Array(times.length * (t.rotation ? 4 : 3))
    const pre = (thumb?.parentWorld ?? ref.parentWorld).clone().invert(),
      q = new Q(),
      torso = new Q(),
      v = new V()
    for (const [i, time] of times.entries()) {
      if (t.rotation) {
        sample(t, time, q)
        thumb?.limit?.(q)
        if (fold) {
          sample(fold, time, torso)
          q.premultiply(torso)
        }
        q.premultiply(pre)
          .multiply(thumb?.world ?? ref.world)
          .normalize()
          .toArray(values, 4 * i)
      } else {
        sample(t, time, v)
        v.sub(m.restHip)
          .multiplyScalar(basis.restHip.y / m.restHip.y)
          .add(basis.restHip)
          .applyMatrix4(basis.parentInverse)
          .toArray(values, 3 * i)
      }
    }
    tracks.push({ ...t, bone: ref.target, canonical: mapping[t.bone], times, values })
  }
  return clip
}
