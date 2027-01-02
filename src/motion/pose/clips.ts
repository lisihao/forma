import { Quaternion, Vector3 } from 'three'
import catalog from '../catalog.json'
import type { MotionMask } from '../contracts'
import { readWorldResource } from '../../composer/world-resources'

export const mapping: Record<string, string> = {
  hips: 'pelvis',
  spine: 'spine_01',
  chest: 'spine_02',
  upperChest: 'spine_03',
  neck: 'neck_01',
  head: 'Head',
}
for (const [side, s] of [
  ['left', 'l'],
  ['right', 'r'],
]) {
  for (const [k, v] of Object.entries({
    UpperLeg: 'thigh',
    LowerLeg: 'calf',
    Foot: 'foot',
    Toes: 'ball',
    Shoulder: 'clavicle',
    UpperArm: 'upperarm',
    LowerArm: 'lowerarm',
    Hand: 'hand',
  }))
    mapping[side + k] = v + '_' + s
  for (const [finger, key] of Object.entries({
    Thumb: 'thumb',
    Index: 'index',
    Middle: 'middle',
    Ring: 'ring',
    Little: 'pinky',
  })) {
    const parts =
      finger === 'Thumb' ? ['Metacarpal', 'Proximal', 'Distal'] : ['Proximal', 'Intermediate', 'Distal']
    parts.forEach((name, i) => (mapping[side + finger + name] = key + '_0' + (i + 1) + '_' + s))
  }
}
export type Track = {
  bone: string
  canonical?: string
  rotation: boolean
  times: Float32Array
  values: Float32Array
  step: boolean
}
export type Clip = { duration: number; tracks: Track[]; path?: import('./full-body').BodyPath }
export function decodeFpm(bytes: Uint8Array, name: string): Clip {
  const b = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (b.getUint32(0) !== 0x46504d31) throw Error('动作缓存格式不兼容')
  let p = b.getUint32(4, true) + 8
  const source = catalog.clips.find((c) => c.id === name)
  const info = JSON.parse(new TextDecoder().decode(bytes.subarray(8, p)))
  if (
    !source ||
    info.name !== name ||
    !Number.isFinite(info.duration) ||
    Math.abs(source.durationS - info.duration) > 0.002 ||
    info.tracks.length > 64
  )
    throw Error('动作缓存与目录不一致')
  const ignore = new Set(source.absentRotations.map((k) => mapping[k]))
  const tracks: Track[] = []
  for (const [key, n, q, ip] of info.tracks) {
    const [bone, field] = key.split('.')
    if (
      !Number.isInteger(n) ||
      n < 1 ||
      n > 8192 ||
      !Object.values(mapping).includes(bone) ||
      !['position', 'quaternion'].includes(field) ||
      !!q !== (field === 'quaternion') ||
      (!q && bone !== 'pelvis') ||
      ![2300, 2301].includes(ip)
    )
      throw Error('无效动作轨道')
    const times = new Float32Array(n),
      values = new Float32Array(n * (q ? 4 : 3))
    for (let i = 0; i < n; i++) {
      times[i] = b.getFloat32(p, true)
      p += 4
      if (!Number.isFinite(times[i]) || times[i] < 0 || (i && times[i] < times[i - 1]))
        throw Error('动作时间轴无效')
    }
    for (let i = 0; i < values.length; i++) {
      values[i] = q ? b.getInt16(p, true) / 32767 : b.getFloat32(p, true)
      p += q ? 2 : 4
      if (!Number.isFinite(values[i])) throw Error('动作采样无效')
    }
    if (!q || !ignore.has(bone)) tracks.push({ bone, rotation: !!q, times, values, step: ip === 2300 })
  }
  if (p !== bytes.length) throw Error('动作缓存长度无效')
  return { duration: info.duration, tracks }
}
export function maskAllows(mask: MotionMask, bone: string) {
  const head = bone === 'neck_01' || bone === 'Head'
  if (mask === 'base' || head) return true
  if (mask === 'fullBody' && /^(pelvis|(thigh|calf|foot|ball)_[lr])$/.test(bone)) return true
  if (mask === 'neckHead') return false
  if (bone.startsWith('spine')) return true
  if (mask === 'torsoHead') return false
  if (/^(clavicle|upperarm|lowerarm|hand)_/.test(bone)) return true
  return (mask === 'upperBody' || mask === 'fullBody') && isDigit(bone)
}
export const isDigit = (name: string) => /^(thumb|index|middle|ring|pinky)_0[123]_[lr]$/.test(name)
const endQ = new Quaternion(),
  endV = new Vector3()
export function sample(t: Track, time: number, target: Quaternion | Vector3) {
  const { times, values } = t
  let i = 0,
    j = times.length - 1
  if (time >= times[j]) i = j
  while (j > i + 1) {
    const k = (i + j) >> 1
    if (time < times[k]) j = k
    else i = k
  }
  const a = i === j || t.step || time <= times[i] ? 0 : (time - times[i]) / (times[j] - times[i])
  if (target instanceof Quaternion)
    return target
      .fromArray(values, 4 * i)
      .normalize()
      .slerp(endQ.fromArray(values, 4 * j).normalize(), a)
  return target.fromArray(values, 3 * i).lerp(endV.fromArray(values, 3 * j), a)
}
export async function verifiedClipBytes(name: string, format: 'vrma' | 'fpm') {
  const source = catalog.clips.find((c) => c.id === name)
  if (!source) throw Error('未登记的动作')
  const path =
    format === 'vrma'
      ? '/plugins/motion-poise/' + source.vrma
      : '/plugins/actor-anime-code/motion/' + source.id + '.fpm'
  const bytes = await readWorldResource(path)
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice()))
  if (
    [...hash].map((x) => x.toString(16).padStart(2, '0')).join('') !==
    (format === 'vrma' ? source.vrmaSha256 : source.pilotSha256)
  )
    throw Error('动作资源校验失败')
  return { source, bytes }
}
export async function loadPilotClip(name: string) {
  const { bytes, source } = await verifiedClipBytes(name, 'fpm')
  const clip = decodeFpm(bytes, name)
  return source.root === 'navigation' ? closeWalkingCycle(clip) : clip
}

// These are finite recordings. Bring the measured end-to-start offset to
// zero gradually over the last part of a walking cycle, before foot locking.
export function closeWalkingCycle(clip: Clip) {
  // Neither a recording nor a styled gait owns the grip. Apply the same
  // mask after VRMA retargeting and FPM decoding, including named GNM bones.
  clip.tracks = clip.tracks.filter((t) => !isDigit(t.canonical ?? t.bone))
  const end = new Quaternion(),
    diff = new Quaternion(),
    q = new Quaternion(),
    origin = new Quaternion()
  for (const track of clip.tracks) {
    const { times, values } = track
    if (times.length < 2) continue
    const last = times.length - 1
    if (track.rotation) {
      end.fromArray(values, 4 * last).normalize()
      diff.fromArray(values, 0).normalize().multiply(end.invert())
    }
    for (let j = last - 1; j >= 0; j--) {
      const u = (times[j] / clip.duration - 0.8) / 0.2
      if (u <= 0) break
      const weight = u * u * u * (10 + u * (6 * u - 15))
      if (track.rotation) {
        q.fromArray(values, j * 4)
          .premultiply(origin.identity().slerp(diff, weight))
          .normalize()
          .toArray(values, j * 4)
      } else
        for (let i = 0; i < 3; i++) values[j * 3 + i] += (values[i] - values[last * 3 + i]) * weight
    }
    const width = track.rotation ? 4 : 3
    values.copyWithin(last * width, 0, width)
  }
  return clip
}
