// Normalized VRMC_vrm_animation → local joint rotations. The shipped Pilot
// cache is the fast path. Other rig adapters can supply a calibrated T-basis
// and reuse the exact same track sampler, with no loader in the boot bundle.
import { Quaternion as Q, Vector3 as V, LoadingManager, type Matrix4 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { sample, verifiedClipBytes, type Clip, type Track, mapping, maskAllows } from './clips'
import { currentPack, packFile } from '../community'
import { readWorldResource } from '../../composer/world-resources'

export type HumanoidBasis = {
  bones: ReadonlyMap<string, { target: string; parentWorld: Q; world: Q }>
  restHip: V
  parentInverse: Matrix4
}
export type StandardMotion = Clip & { restHip: V }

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
  for (const [name, ref] of Object.entries<{ node: number }>(map)) {
    if (!j.nodes[ref.node] || j.nodes[ref.node].matrix || j.nodes[ref.node].rotation)
      throw Error('动作需要规范化的 T 姿态')
    if (!absent.includes(name)) bones.set(ref.node, name)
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
  return { restHip, tracks, duration: clip.duration }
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
    clip.tracks = clip.tracks.filter(
      (t) => t.rotation && mapping[t.bone] && maskAllows(pack.mask, mapping[t.bone]),
    )
    if (!clip.tracks.length) throw Error('所选骨区没有可播放的旋转轨道')
    return clip
  }
  const { source, bytes } = await verifiedClipBytes(id, 'vrma')
  return decodeVrma(bytes, source.absentRotations)
}

/** A missing upperChest on the target is contracted into each first child.
 * An absent *source* track never synthesizes a rest rotation over live fingers. */
export function retarget(m: StandardMotion, basis: HumanoidBasis): Clip {
  const upper =
    !basis.bones.has('upperChest') && m.tracks.find((t) => t.bone === 'upperChest' && t.rotation)
  const tracks: Track[] = []
  for (const t of m.tracks) {
    const ref = basis.bones.get(t.bone)
    if (!ref) continue
    const fold = upper && ['neck', 'leftShoulder', 'rightShoulder'].includes(t.bone) ? upper : undefined
    const times = fold ? Float32Array.from(new Set([...fold.times, ...t.times])).sort() : t.times
    const values = new Float32Array(times.length * (t.rotation ? 4 : 3))
    const pre = ref.parentWorld.clone().invert(),
      q = new Q(),
      torso = new Q(),
      v = new V()
    for (const [i, time] of times.entries()) {
      if (t.rotation) {
        sample(t, time, q)
        if (fold) {
          sample(fold, time, torso)
          q.premultiply(torso)
        }
        q.premultiply(pre)
          .multiply(ref.world)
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
    tracks.push({ ...t, bone: ref.target, times, values })
  }
  return { duration: m.duration, tracks }
}
