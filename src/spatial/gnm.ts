import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import type { Point } from './floor'
import type { Point3 } from './interior'
import type { PortraitMesh } from './portrait-types'
import { relaxedFoot, type Pair } from './stride'

/** A single dressed identity, 64 control joints, sparse expressions, no runtime weights download. */
const channels = ['blink', 'smile', 'open', 'brow', 'concern', 'purse'] as const
export type Expression = (typeof channels)[number]
export type Articulation = {
  origin: Point3
  yaw: number
  walking: number
  cycle: number
  sit: number
  time: number
  look: number
  nod: number
  point: number
  grip?: {
    position: Vector3
    normal?: Vector3
    weight: number
    closure: number
    forward?: boolean
    rear?: boolean
  }
  gaze?: { yaw: number; pitch: number }
  listening?: number
  speak?: number
  feet?: Pair
  face: Partial<Record<Expression, number>>
}
export type BodyContact = {
  head: Point3
  eyes: Point3
  hips: Point3
  ankles: Point3[]
  knees: Point3[]
  wrists: Point3[]
  footMin: number[]
  seatedMin: number
  top: number
  pick: Point3
  grip?: { palm: Point3; wrist: Point3; elbow: Point3; shoulder: Point3 }
}
type Metadata = {
  variant: string
  vertices: number
  triangles: number
  original: number
  active: number
  source: string
  expressions: string[]
  parents: number[]
  names: string[]
  pivots: [number, number, number][]
  texture: [number, number]
}
function metadata(value: Metadata): Metadata {
  const count = (n: number, limit: number) => Number.isSafeInteger(n) && n > 0 && n <= limit
  if (
    !value ||
    value.variant !== 'GNM Body 4.0' ||
    !count(value.vertices, 65535) ||
    !count(value.triangles, 200000) ||
    !count(value.original, value.vertices) ||
    !count(value.active, value.vertices) ||
    !Array.isArray(value.texture) ||
    value.texture.length !== 2 ||
    !value.texture.every((n) => count(n, 4096)) ||
    !/^[0-9a-f]{64}$/.test(value.source) ||
    !Array.isArray(value.expressions) ||
    value.expressions.join() !== channels.join() ||
    ![value.parents, value.pivots, value.names].every((a) => Array.isArray(a) && a.length === 64) ||
    !value.parents.every((n, i) => Number.isInteger(n) && n >= (i === 0 ? -1 : 0) && n < i) ||
    !value.pivots.every(
      (p) =>
        Array.isArray(p) && p.length === 3 && p.every((n) => Number.isFinite(n) && Math.abs(n) < 3),
    ) ||
    !value.names.every((n) => typeof n === 'string' && n.length < 48) ||
    ['hips', 'spine_1', 'spine_2', 'spine_3', 'neck', 'head', 'left_eye', 'right_eye'].some(
      (n, i) => value.names[i] !== n,
    ) ||
    [9, 33, 56, 60].some(
      (k, i) => value.names[k] !== ['right_arm', 'left_arm', 'right_leg', 'left_leg'][i],
    )
  )
    throw Error('不支持的人物骨架或资产版本')
  return value
}
function decode(data: ArrayBuffer) {
  if (
    data.byteLength < 12 ||
    data.byteLength > 12 * 1024 * 1024 ||
    new DataView(data).getUint32(0) !== 0x46474d31
  )
    throw Error('人物资产标头无效')
  const n = new DataView(data).getUint32(4, true)
  if (n > 64000 || 8 + n > data.byteLength) throw Error('人物元数据超出范围')
  const info = metadata(
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(data, 8, n))),
  )
  let cursor = 8 + n
  const array = <T extends Float32Array | Uint16Array | Uint8Array | Int16Array>(
    Type: { new (data: ArrayBuffer, start: number, size: number): T; BYTES_PER_ELEMENT: number },
    size: number,
  ) => {
    const start = (cursor + 3) & ~3
    cursor = start + Type.BYTES_PER_ELEMENT * size
    if (cursor > data.byteLength) throw Error('人物资产不完整')
    return new Type(data, start, size)
  }
  const count = info.vertices
  const rest = array(Float32Array, count * 3),
    indices = array(Uint16Array, info.triangles * 3)
  const colors = array(Uint8Array, count * 3),
    uv = Float32Array.from(array(Uint16Array, count * 3), (v) => v / 65535)
  const joints = array(Uint8Array, count * 4),
    weights = array(Uint8Array, count * 4)
  const ids = array(Uint16Array, info.active),
    deltas = array(Int16Array, info.active * 3 * channels.length)
  if (
    cursor !== data.byteLength ||
    rest.some((n) => !Number.isFinite(n) || Math.abs(n) > 4) ||
    indices.some((i) => i >= count) ||
    ids.some((i, k) => i >= count || (k > 0 && i <= ids[k - 1])) ||
    joints.some((i) => i >= 64)
  )
    throw Error('人物网格或表情数据无效')
  for (let i = 0; i < weights.length; i += 4)
    if (weights[i] + weights[i + 1] + weights[i + 2] + weights[i + 3] !== 255)
      throw Error('人物蒙皮权重无效')
  const mesh: PortraitMesh = {
    colors,
    indices,
    uv,
    positions: rest.slice(),
    normals: new Float32Array(count * 3),
  }
  return { info, mesh, rest, joints, weights, ids, deltas }
}

const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z)
const xyz = (a: Vector3): Point3 => ({ x: a.x, y: a.y, z: a.z })
const rot = (x = 0, y = 0, z = 0) => new Quaternion().setFromEuler(new Euler(x, y, z, 'YXZ'))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
// Finger rotations below are absolute relative to the wrist. Accumulate
// flexion along the phalanges so the fingertips curl back around the bar.
const thumbFlexion = [0.45, 0.86, 1.04, 1.04]
const fingerFlexion = [1.18, 2.38, 3.04, 3.04]
function normals(p: Float32Array, indices: Uint16Array) {
  const n = new Float32Array(p.length)
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3 * indices[i],
      b = 3 * indices[i + 1],
      c = 3 * indices[i + 2]
    const u = p[b] - p[a],
      v = p[b + 1] - p[a + 1],
      w = p[b + 2] - p[a + 2]
    const s = p[c] - p[a],
      t = p[c + 1] - p[a + 1],
      r = p[c + 2] - p[a + 2]
    const x = v * r - w * t,
      y = w * s - u * r,
      z = u * t - v * s
    n[a] += x
    n[b] += x
    n[c] += x
    n[a + 1] += y
    n[b + 1] += y
    n[c + 1] += y
    n[a + 2] += z
    n[b + 2] += z
    n[c + 2] += z
  }
  for (let i = 0; i < n.length; i += 3) {
    const inv = 1 / (Math.hypot(n[i], n[i + 1], n[i + 2]) || 1)
    n[i] *= inv
    n[i + 1] *= inv
    n[i + 2] *= inv
  }
  return n
}

/** Pole-vector two-link IK. Project unattainable targets onto reach, never stretch a bone. */
export function twoLink(start: Vector3, goal: Vector3, pole: Vector3, a: number, b: number) {
  const axis = goal.clone().sub(start)
  const d = Math.min(a + b - 0.00001, Math.max(Math.abs(a - b) + 0.00001, axis.length()))
  axis.normalize()
  const x = (a * a - b * b + d * d) / (2 * d)
  const side = pole.clone().addScaledVector(axis, -axis.dot(pole)).normalize()
  return {
    bend: start
      .clone()
      .addScaledVector(axis, x)
      .addScaledVector(side, Math.sqrt(Math.max(0, a * a - x * x))),
    end: start.clone().addScaledVector(axis, d),
  }
}
export function restPose(at: Point, yaw = 0): Articulation {
  return {
    origin: { ...at, y: 0 },
    yaw,
    walking: 0,
    cycle: 0,
    sit: 0,
    time: 0,
    look: 0,
    nod: 0,
    point: 0,
    face: {},
  }
}

export class GnmActor {
  private asset: ReturnType<typeof decode>
  readonly info: Metadata
  readonly mesh: PortraitMesh
  private baseNormal: Float32Array
  private positions: Float32Array
  private rest: Vector3[]
  private now: Vector3[]
  private rotation: Quaternion[]
  private matrices = new Float32Array(64 * 12)
  constructor(data: ArrayBuffer) {
    this.asset = decode(data)
    this.info = this.asset.info
    this.mesh = this.asset.mesh
    this.rest = this.info.pivots.map((p) => v(...p))
    this.now = this.rest.map((p) => p.clone())
    this.rotation = this.rest.map(() => rot())
    this.baseNormal = normals(this.asset.rest, this.mesh.indices)
    this.positions = this.asset.rest.slice()
  }
  pose(a: Articulation): BodyContact {
    const { origin, yaw, time, walking, cycle, sit, look, nod, point } = a
    if (
      ![
        origin.x,
        origin.y,
        origin.z,
        yaw,
        time,
        walking,
        cycle,
        sit,
        look,
        nod,
        point,
        ...(a.grip
          ? [
              a.grip.position.x,
              a.grip.position.y,
              a.grip.position.z,
              a.grip.weight,
              a.grip.closure,
              ...(a.grip.normal ? a.grip.normal.toArray() : []),
            ]
          : []),
        a.gaze?.yaw ?? 0,
        a.gaze?.pitch ?? 0,
        ...Object.values(a.face),
      ].every(Number.isFinite) ||
      [walking, sit, point, a.listening ?? 1, a.speak ?? 0, ...Object.values(a.face)].some(
        (n) => !Number.isFinite(n) || n < 0 || n > 1,
      )
    )
      throw Error('人物姿态参数无效')
    if (
      a.feet &&
      (a.feet.length !== 2 ||
        a.feet.some(
          (f) =>
            !f ||
            ![f.x, f.forward, f.lift, f.yaw, f.pitch].every(Number.isFinite) ||
            Math.abs(f.forward) > 1.2 ||
            Math.abs(f.x) > 1.2 ||
            f.lift < 0 ||
            f.lift > 0.45,
        ))
    )
      throw Error('脚步目标无效')
    const ph = cycle * 2 * Math.PI,
      step = Math.cos(ph),
      sway = walking * Math.sin(ph)
    const bend = Math.sin(sit * Math.PI)
    const q = this.rotation,
      r = this.rest,
      p = this.now
    const pause = (1 - walking) * (1 - sit)
    const listen = (a.listening ?? 1) * pause
    const gesture = (a.speak ?? 0) * (1 - walking)
    const cycleUp = walking * (0.008 + 0.021 * step * step)
    const breath = Math.sin(time * 2.08)
    const lean =
      0.39 * bend +
      0.057 * walking +
      (0.026 + 0.062 * gesture) * sit +
      0.012 * breath +
      (a.grip?.forward ? 0.3 : a.grip?.rear ? 0.32 : 0.07) *
        Math.max(0, Math.min(1, a.grip?.weight ?? 0))
    let easedY = mix(r[0].y - 0.011 - cycleUp, origin.y + 0.111, sit)
    if (a.grip?.rear) {
      // Keep the low part of the pour in reach. The existing leg solver
      // counterbalances this bend against its fixed ankle targets.
      easedY -=
        Math.max(0, Math.min(0.115, 1.13 - a.grip.position.y)) * Math.max(0, Math.min(1, a.grip.weight))
    }
    // origin is the centre between standing feet or the moving seat-contact
    // point during a sit. Local positive z maps to forward in the room.
    p[0].set(
      0.024 * sway + 0.007 * Math.sin(time * 0.96) * (1 - walking) + 0.04 * pause - 0.017 * sit,
      easedY,
      0.009,
    )
    q[0].copy(
      rot(
        0.03 * walking - 0.07 * sit,
        -0.096 * step * walking + 0.104 * pause - 0.077 * sit,
        0.039 * sway + 0.045 * pause - 0.021 * sit,
      ),
    )
    // Lower the centre of mass where needed to reach a locked ankle. Leaving
    // this to twoLink would slide the supporting foot back towards the hip.
    if (a.feet) {
      for (const [index, f] of a.feet.entries()) {
        const k = index ? 60 : 56
        const leg = r[k].distanceTo(r[k + 1]) + r[k + 1].distanceTo(r[k + 2]) - 0.003
        const hip = r[k].clone().sub(r[0]).applyQuaternion(q[0])
        const h2 = (p[0].x + hip.x - f.x) ** 2 + (p[0].z + hip.z - f.forward) ** 2
        const cap = r[k + 2].y + f.lift - hip.y + Math.sqrt(Math.max(0, leg * leg - h2))
        easedY = Math.min(easedY, Math.max(cap, r[0].y - 0.15))
      }
      p[0].y = easedY
    }
    q[1].copy(
      rot(
        lean * 0.32,
        -0.064 * step * walking - 0.028 * sit,
        -0.019 * sway + 0.081 * pause - 0.053 * sit,
      ),
    )
    q[2].copy(
      rot(
        lean * 0.72,
        0.04 * step * walking - 0.076 * pause + 0.087 * sit,
        -0.024 * sway + 0.046 * pause - 0.04 * sit,
      ),
    )
    q[3].copy(
      rot(
        lean,
        0.143 * step * walking +
          0.16 * point +
          0.16 * look -
          0.14 * pause +
          0.19 * sit -
          0.063 * gesture,
        -0.025 * sway - 0.013 * breath - 0.047 * pause + 0.041 * sit + 0.027 * gesture,
      ),
    )
    q[4].copy(rot(lean * 0.57 + nod * 0.3, 0.47 * look, -0.018 + 0.012 * breath))
    q[5].copy(
      rot(
        0.039 + nod + 0.13 * bend + 0.015 * breath,
        look,
        0.023 * breath - 0.032 * point + 0.069 * pause - 0.066 * sit + 0.055 * gesture,
      ),
    )
    for (let k = 6; k <= 7; k++)
      q[k].copy(q[5]).multiply(
        rot(
          0.098 + (a.gaze?.pitch ?? 0) + 0.012 * Math.cos(time * 1.17),
          // The styled lid aperture is 2.4 mm lateral to the neutral iris.
          // Shift the pupil ~1 mm outwards, retaining a slight medial bias.
          (a.gaze?.yaw ?? 0) + 0.014 * Math.sin(1.47 * time) + (k === 6 ? 0.079 : -0.079),
          0,
        ),
      )
    const place = (k: number) => {
      const parent = this.info.parents[k]
      p[k].copy(r[k]).sub(r[parent]).applyQuaternion(q[parent]).add(p[parent])
    }
    for (let k = 1; k < 8; k++) place(k)
    const aim = (k: number, end: Vector3) => {
      q[k].setFromUnitVectors(r[k + 1].clone().sub(r[k]).normalize(), end.clone().sub(p[k]).normalize())
      place(k + 1)
    }
    const limb = (k: number, goal: Vector3, pole: Vector3) => {
      const t = twoLink(p[k], goal, pole, r[k].distanceTo(r[k + 1]), r[k + 1].distanceTo(r[k + 2]))
      aim(k, t.bend)
      aim(k + 1, t.end)
    }
    for (const side of [-1, 1]) {
      const k = side === 1 ? 60 : 56
      place(k)
      const phase = (((cycle + (side === 1 ? 0 : 0.5)) % 1) + 1) % 1
      const swing = phase > 0.5 ? Math.sin((phase - 0.5) * Math.PI * 2) : 0
      // Contact phase: world foot stays planted at constant walking speed.
      const forward =
        phase <= 0.5 ? 0.225 - 0.9 * phase : -0.225 * Math.cos((phase - 0.5) * 2 * Math.PI)
      const foot = a.feet?.[side === 1 ? 1 : 0]
      const neutral = relaxedFoot(side)
      const ankle = v(
        foot?.x ?? mix(mix(neutral.x, side * 0.077, walking), side * 0.077 - 0.051, sit),
        r[k + 2].y + (foot?.lift ?? 0.075 * swing * walking),
        foot?.forward ?? mix(mix(neutral.forward, -0.038 + forward, walking), 0.41 - 0.061 * side, sit),
      )
      limb(k, ankle, v(side * (0.085 - 0.108 * sit) - 0.083 * sit, 0.05, 1))
      q[k + 2].copy(
        rot(
          foot?.pitch ?? 0.17 * swing * walking,
          foot?.yaw ?? mix(mix(neutral.yaw, side * 0.03, walking), -0.19 + side * 0.054, sit),
        ),
      )
      q[k + 3].copy(q[k + 2])
      place(k + 3)
      const s = side === 1 ? 33 : 9
      q[s - 1].copy(q[3]).multiply(rot(0, 0, -side * (0.082 + 0.041 * sit - 0.036 * walking)))
      place(s - 1)
      place(s)
      const motion = walking * step * side
      const hand = v(
        side * 0.213,
        0.857 + 0.034 * Math.abs(motion),
        0.062 - 0.171 * motion + 0.008 * breath,
      )
      hand.y += easedY - (r[0].y - 0.011)
      hand.lerp(
        v(side * 0.075 + 0.008, 1.007 - 0.018 * side + 0.006 * breath, 0.165 - 0.018 * side),
        listen,
      )
      hand.lerp(v(side * 0.098 - 0.024, easedY + 0.068 + 0.016 * side, 0.219 - 0.019 * side), sit)
      if (side === 1) hand.lerp(v(0.192, easedY + 0.265 + 0.022 * breath, 0.259), gesture)
      if (side === -1) hand.lerp(v(-0.47, easedY + 0.27, 0.302), point)
      if (side === -1 && a.grip) hand.lerp(a.grip.position, Math.max(0, Math.min(1, a.grip.weight)))
      const handDir = v(side * 0.018, -1, 0.025 - 0.21 * motion)
        .lerp(v(-side * 0.92, -0.47, 0.12), listen)
        .lerp(v(-side * 0.86, -0.28, 0.66), sit)
      if (side === 1) handDir.lerp(v(-0.39, 0.28, 1), gesture)
      if (side === -1) handDir.lerp(v(-0.83, -0.24, 0.45), point)
      if (side === -1 && a.grip?.normal && a.grip.normal.lengthSq() > 1e-8)
        handDir.lerp(
          a.grip.normal.clone().negate().normalize(),
          Math.max(0, Math.min(1, a.grip.weight)),
        )
      q[s + 2].setFromUnitVectors(
        r[s + 11]
          .clone()
          .sub(r[s + 2])
          .normalize(),
        handDir.normalize(),
      )
      q[s + 2].premultiply(
        new Quaternion().setFromAxisAngle(
          handDir,
          side * (0.18 + sit * 0.83 + 0.25 * listen - (side === 1 ? 1.82 * gesture : 0)),
        ),
      )
      if (side === -1 && a.grip) {
        const palmOffset = r[s + 7]
          .clone()
          .sub(r[s + 2])
          .multiplyScalar(0.5)
          .applyQuaternion(q[s + 2])
        hand.addScaledVector(palmOffset, -Math.max(0, Math.min(1, a.grip.weight)))
      }
      limb(s, hand, v(side * (0.55 + 0.18 * listen + 0.16 * sit), -0.27, -0.96))
      for (let i = s + 3; i < s + 23; i++) {
        const finger = Math.floor((i - s - 3) / 4),
          knuckle = (i - s - 3) % 4
        place(i)
        const naturalCurl =
          finger === 0
            ? 0.12
            : (0.32 + 0.135 * knuckle + 0.032 * finger) *
              (1 - 0.55 * sit - 0.25 * listen) *
              (1 - (finger === 1 ? point : 0))
        const closure =
          side === -1 && a.grip ? Math.max(0, Math.min(1, a.grip.closure * a.grip.weight)) : 0
        const curl = mix(naturalCurl, (finger === 0 ? thumbFlexion : fingerFlexion)[knuckle], closure)
        q[i]
          .copy(q[s + 2])
          .multiply(rot(0, side * (finger === 0 ? 0.19 : (2 - finger) * 0.062), -side * curl))
      }
    }
    const cs = Math.cos(yaw),
      sn = Math.sin(yaw)
    const world = (b: Vector3) => v(origin.x + cs * b.x + sn * b.z, b.y, origin.z + sn * b.x - cs * b.z)
    const model = new Matrix4().set(cs, 0, sn, origin.x, 0, 1, 0, 0, sn, 0, -cs, origin.z, 0, 0, 0, 1)
    const temp = new Matrix4()
    for (let k = 0; k < 64; k++) {
      const e = temp.makeRotationFromQuaternion(q[k]).setPosition(p[k]).premultiply(model).elements
      for (let i = 0; i < 3; i++) {
        const off = k * 12 + 4 * i
        this.matrices[off] = e[i]
        this.matrices[off + 1] = e[4 + i]
        this.matrices[off + 2] = e[8 + i]
        this.matrices[off + 3] = e[12 + i] - e[i] * r[k].x - e[4 + i] * r[k].y - e[8 + i] * r[k].z
      }
    }
    const { footMin, seatedMin, top } = this.skin(a)
    return {
      head: xyz(world(p[5])),
      eyes: xyz(world(p[6].clone().lerp(p[7], 0.5))),
      hips: xyz(world(p[0])),
      ankles: [58, 62].map((k) => xyz(world(p[k]))),
      knees: [57, 61].map((k) => xyz(world(p[k]))),
      wrists: [11, 35].map((k) => xyz(world(p[k]))),
      footMin,
      seatedMin,
      top,
      pick: xyz(world(p[3])),
      grip: {
        palm: xyz(world(p[11].clone().lerp(p[16], 0.5))),
        shoulder: xyz(world(p[9])),
        wrist: xyz(world(p[11])),
        elbow: xyz(world(p[10])),
      },
    }
  }
  private skin({ face, origin, yaw, sit }: Articulation) {
    const cs = Math.cos(yaw),
      sn = Math.sin(yaw)
    const { ids, deltas, rest, joints, weights } = this.asset,
      p = this.positions
    p.set(rest)
    for (let m = 0; m < channels.length; m++) {
      const k = (face[channels[m]] ?? 0) * 1e-6
      if (k === 0) continue
      let h = m * ids.length * 3
      for (let i = 0; i < ids.length; i++) {
        const j = ids[i] * 3
        p[j] += deltas[h++] * k
        p[j + 1] += deltas[h++] * k
        p[j + 2] += deltas[h++] * k
      }
    }
    let top = -Infinity,
      seatedMin = Infinity
    const footMin = [Infinity, Infinity]
    const out = this.mesh.positions,
      n = this.baseNormal,
      normal = this.mesh.normals,
      t = this.matrices
    for (let i = 0, w = 0; i < p.length; i += 3, w += 4) {
      const x = p[i],
        y = p[i + 1],
        z = p[i + 2],
        u = n[i],
        v = n[i + 1],
        r = n[i + 2]
      let xx = 0,
        yy = 0,
        zz = 0,
        nx = 0,
        ny = 0,
        nz = 0
      for (let k = w; k < w + 4; k++) {
        if (!weights[k]) continue
        const b = joints[k] * 12,
          h = weights[k] / 255
        xx += (t[b] * x + t[b + 1] * y + t[b + 2] * z + t[b + 3]) * h
        yy += (t[b + 4] * x + t[b + 5] * y + t[b + 6] * z + t[b + 7]) * h
        zz += (t[b + 8] * x + t[b + 9] * y + t[b + 10] * z + t[b + 11]) * h
        nx += (t[b] * u + t[b + 1] * v + t[b + 2] * r) * h
        ny += (t[b + 4] * u + t[b + 5] * v + t[b + 6] * r) * h
        nz += (t[b + 8] * u + t[b + 9] * v + t[b + 10] * r) * h
      }
      // Contact correction on trouser cloth only. Fade the plane out past the
      // cushion's front edge so the shin stays free to reach the floor.
      if (y > 0.55 && y < 0.97 && Math.abs(x) < 0.24 && sit > 0.86) {
        const depth = (xx - origin.x) * sn - (zz - origin.z) * cs
        const fade = (Math.min(1, Math.max(0, (0.292 - depth) / 0.082)) * (sit - 0.86)) / 0.14
        if (yy < origin.y) yy += fade * (origin.y - yy)
        if (depth <= 0.21) seatedMin = Math.min(seatedMin, yy)
      }
      out[i] = xx
      out[i + 1] = yy
      out[i + 2] = zz
      const inv = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1)
      normal[i] = nx * inv
      normal[i + 1] = ny * inv
      normal[i + 2] = nz * inv
      top = Math.max(top, yy)
      if (y < 0.15) {
        const side = x < 0 ? 0 : 1
        footMin[side] = Math.min(footMin[side], yy)
      }
      if (sit <= 0.86 && y > 0.78 && y < 0.93 && Math.abs(x) < 0.19) seatedMin = Math.min(seatedMin, yy)
    }
    return { footMin, seatedMin, top }
  }
}
