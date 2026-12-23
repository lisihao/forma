import { findSeat, standingSpot, walk, type SeatTarget } from './approach'
import type { Point, Room } from './floor'
import type { Actor, Point3 } from './interior'
import { restPose, type Articulation } from './gnm'
import type { Pose } from './footprint'
import { gait, stride, type Stride } from './stride'
import { planObstruction } from './guide-action'

const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v))
const ease = (v: number) => {
  const t = clamp(v)
  return t * t * (3 - 2 * t)
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.z - a.z)
const between = (a: Point, b: Point, t: number) => ({ x: mix(a.x, b.x, t), z: mix(a.z, b.z, t) })
const heading = (a: Point, b: Point) => Math.atan2(b.x - a.x, a.z - b.z)
const shortest = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a))
export type Affect = 'warm' | 'delighted' | 'curious' | 'concerned' | 'explain'
export type GuideAction = 'sit' | 'stand' | 'come' | 'point' | `point-part:${number}` | 'aside' | 'stop'
export type GuideDestination = { kind: 'floor'; at: Point } | { kind: 'seat'; owner: number }
export type MotionScene = { room: Room; actors: Actor[]; eye: Point3; revision: number }
type Standing = { kind: 'standing'; pose: Pose }
type Seated = { kind: 'seated'; seat: SeatTarget }
type Travel = Stride & { kind: 'walking'; seat?: SeatTarget; point?: Point3 }
type Settling = {
  kind: 'sitting' | 'rising'
  seat: SeatTarget
  duration: number
  cause: 'command' | 'stopping'
  next?: Travel
}
type Gesture = { kind: 'pointing'; pose: Pose; point: Point3; duration: number }
type Stage = Standing | Seated | Travel | Settling | Gesture
export type MotionFrame = {
  pose: Articulation
  phase: Stage['kind']
  target?: SeatTarget
  point?: Point3
  live: boolean
  revision: number
}
type Speech = { start: number; until: number; affect: Affect }
type Glance = { at: Point3; time: number }
function travel(from: Pose, to: Pose, via: Point[], seat?: SeatTarget, point?: Point3): Travel {
  return { kind: 'walking', ...stride(from, to, via), seat, point }
}
const hold = (s: Stage) => s.kind === 'standing' || s.kind === 'seated'
function arrive(s: Stage): Stage {
  switch (s.kind) {
    case 'walking':
      return s.seat
        ? { kind: 'sitting', seat: s.seat, duration: 1.25, cause: 'command' }
        : s.point
          ? { kind: 'pointing', pose: s.to, point: s.point, duration: 3.1 }
          : { kind: 'standing', pose: s.to }
    case 'sitting':
      return { kind: 'seated', seat: s.seat }
    case 'pointing':
      return { kind: 'standing', pose: s.pose }
    case 'rising':
      return s.next ?? { kind: 'standing', pose: { ...s.seat.front, yaw: s.seat.yaw } }
    default:
      return s
  }
}
function at(s: Stage, elapsed: number) {
  if (s.kind === 'walking') {
    const { p, walking, feet, cycle, listening } = gait(s, elapsed)
    const pose = restPose(p, p.yaw)
    Object.assign(pose, { walking, feet, cycle, listening })
    return pose
  }
  if ('seat' in s) {
    const t =
      s.kind === 'seated'
        ? 1
        : ease(s.kind === 'sitting' ? elapsed / s.duration : 1 - elapsed / s.duration)
    const origin = between(s.seat.front, s.seat.surface, t)
    const pose = restPose(origin, s.seat.yaw)
    pose.origin.y = s.seat.surface.y
    pose.sit = t
    return pose
  }
  const pose = restPose(s.pose, s.pose.yaw)
  if (s.kind === 'pointing') pose.point = ease(elapsed / 0.59) * ease((s.duration - elapsed) / 0.48)
  return pose
}
/** Look first, then follow with head and torso. Mouth and cheek activity decays
 * between phrases. Speech has no authority to mutate the scene or local list. */
export function perform(p: Articulation, eye: Point3, time: number, speech?: Speech, target?: Point3) {
  p.time = time
  const talking = speech ? ease((time - speech.start) / 0.37) * ease((speech.until - time) / 0.47) : 0
  const emotion = speech?.affect
  const beat = time - (speech?.start ?? 0)
  const smile =
    emotion === 'delighted'
      ? 1
      : emotion === 'warm'
        ? 0.84
        : emotion === 'concerned'
          ? 0.025
          : emotion === 'explain'
            ? 0.61
            : 0.39
  const attention = target ? mix(0.05, 0.9, p.point) : 0
  const yaw = shortest(p.yaw, heading(p.origin, eye))
  const aim = target ? shortest(p.yaw, heading(p.origin, target)) : 0
  const look = mix(clamp(yaw, -0.74, 0.74), clamp(aim, -0.8, 0.8), attention)
  const h = mix(1.58, p.origin.y + 0.81, p.sit)
  const pitch = Math.atan2(h - eye.y, Math.max(0.2, distance(p.origin, eye)))
  const beatNod =
    (emotion === 'delighted' ? 0.104 : 0.071) *
      Math.sin(beat * 4.6) *
      Math.exp(-0.5 * (beat - 1) ** 2) +
    0.021 * Math.sin(beat * 5.4)
  const glance = Math.sin(time * 1.16) * 0.039 + Math.sin(time * 2.31) * 0.018
  const glanceSide = ease(((time % 4.61) - 2.14) / 0.09) - ease(((time % 4.61) - 2.57) / 0.12)
  p.look = look * 0.79 * (1 - p.walking * 0.94) + glance - 0.071 * glanceSide
  p.nod =
    clamp(pitch, -0.24, 0.26) * 0.71 +
    beatNod * talking +
    0.19 * attention +
    0.019 * Math.sin(time * 1.8) +
    p.walking * 0.05
  p.gaze = {
    yaw:
      clamp((look - p.look) * 0.82 - 0.09 * glanceSide + 0.014 * Math.sin(time * 4.24), -0.2, 0.2) *
      (1 - p.walking),
    pitch: clamp(pitch - p.nod + 0.32 * attention, -0.1, 0.13) + 0.028 * glanceSide,
  }
  const blink = (period: number, offset: number) => {
    const t = (time + offset) % period
    return ease(t / 0.076) * ease((0.19 - t) / 0.115)
  }
  const eyes = Math.max(blink(4.69, 3.15), blink(6.74, 0.47))
  const syllables =
    (0.5 + 0.5 * Math.sin(beat * 15.9 + Math.sin(beat * 5.12))) * (0.72 + 0.28 * Math.cos(beat * 8.2))
  const voice = talking * clamp(0.67 + 0.69 * Math.sin(beat * 4.77) + 0.22 * Math.sin(beat * 1.3))
  const pleased = emotion === 'delighted' ? 1 : 0
  const smileAmount = clamp(
    mix(0.61 + 0.078 * Math.sin(time * 1.51) - 0.17 * p.walking, smile, talking) + 0.061 * voice,
    0,
    1,
  )
  p.face = {
    blink: clamp(eyes + (1 - eyes) * (0.024 + 0.125 * smileAmount * smileAmount + 0.033 * voice)),
    smile: smileAmount,
    brow: clamp(
      0.11 +
        0.036 * Math.sin(time * 1.5) +
        talking * (emotion === 'curious' ? 0.75 : pleased * 0.27 + 0.082) +
        0.18 * voice,
    ),
    open: clamp(0.03 + 0.46 * syllables * voice + 0.085 * pleased * talking),
    concern: emotion === 'concerned' ? talking * 0.91 : 0,
    purse: Math.max(0, Math.sin(beat * 11.2)) * 0.34 * voice,
  }
  // A gesture has an onset, an emphasis and a release. Repeated sinusoidal
  // wrist motion reads as a wave and continues through natural pauses.
  const emphasis = (center: number, width: number) => Math.exp(-(((beat - center) / width) ** 2))
  p.speak =
    talking *
    (0.11 + 0.67 * emphasis(0.89, 0.52) + 0.41 * emphasis(2.18, 0.33) + 0.51 * emphasis(4.8, 0.57)) *
    (1 - p.point)
}
function standing(p: Articulation): Standing {
  return { kind: 'standing', pose: { x: p.origin.x, z: p.origin.z, yaw: p.yaw } }
}

/** One timeline owns walking, facing and sitting. A changed layout invalidates
 * the old route and seat. Commands never change furniture behind the user's back. */
export class GuideMotion {
  private stage: Stage
  private scene: MotionScene
  private start: number
  private speech?: Speech
  private glance?: Glance
  private beat?: { time: number; round: boolean }
  private awake: number
  private home: Point
  constructor(scene: MotionScene, home: Point, time = 0) {
    const p = standingSpot(scene.room, scene.actors, home)
    if (!p) throw Error('房间里没有找到可站立的位置')
    this.home = { ...home }
    this.start = time
    this.awake = time + 6
    this.scene = scene
    this.stage = { kind: 'standing', pose: { ...p, yaw: heading(p, scene.eye) - 0.17 } }
  }
  update(scene: MotionScene, time: number) {
    if (scene.revision === this.scene.revision) {
      this.scene = scene
      return
    }
    const old = this.frame(time)
    const prefer = old.target?.front ?? old.pose.origin
    const slot =
      standingSpot(scene.room, scene.actors, prefer) ??
      standingSpot(scene.room, scene.actors, this.home)
    if (!slot) throw Error('新的摆放没有给导购留出可站立的位置')
    this.scene = scene
    this.stage = { kind: 'standing', pose: { ...slot, yaw: heading(slot, scene.eye) - 0.17 } }
    this.speech = undefined
    this.glance = undefined
    this.beat = undefined
    this.start = time
    this.awake = time + 2.8
  }
  speak(affect: Affect, time: number, seconds = 4.2) {
    this.speech = { affect, start: time, until: time + clamp(seconds, 1, 30) }
    this.beat = undefined
    this.awake = this.speech.until + 0.65
  }
  syllable(word: string, time: number) {
    if (!this.speech || !word.trim()) return
    this.beat = { time, round: /[哦我坐过出路五物度]/.test(word) }
  }
  hush(time: number) {
    if (!this.speech) return
    this.speech.until = Math.min(this.speech.until, time + 0.31)
    this.awake = Math.min(this.awake, this.speech.until + 0.68)
    this.beat = undefined
  }
  attend(at: Point3, time: number) {
    if (![at.x, at.y, at.z, time].every(Number.isFinite) || !hold(this.stage)) return
    this.glance = { at: { ...at }, time }
    this.awake = Math.max(this.awake, time + 2.15)
  }
  /** Resolve a floor or seat gesture before leaving the current support.
   * An unavailable destination must not interrupt a good seated pose. */
  go(destination: GuideDestination, time: number) {
    this.frame(time)
    const s = this.stage
    if (s.kind !== 'standing' && s.kind !== 'seated') throw Error('请等待动作完成，或先停止')
    const { room, actors, eye } = this.scene
    const from = s.kind === 'standing' ? s.pose : { ...s.seat.front, yaw: s.seat.yaw }
    let next: Travel
    if (destination.kind === 'seat') {
      if (s.kind === 'seated' && s.seat.owner === destination.owner) return
      const seat = findSeat(room, actors, from, destination.owner)
      if (!seat) throw Error('没有找到能走到的完整坐垫，请移开障碍或归位坐垫')
      next = travel(from, { ...seat.front, yaw: seat.yaw }, seat.approach, seat)
    } else if (destination.kind === 'floor') {
      const to = { x: destination.at.x, z: destination.at.z }
      const route = walk(room, actors, from, to)
      if (route.kind !== 'path') throw Error('无法走到这里，请选择房间内的空地')
      next = travel(from, { ...to, yaw: heading(to, eye) - 0.12 }, route.points)
    } else throw Error('未知的行走目标')
    this.stage =
      s.kind === 'seated'
        ? { kind: 'rising', seat: s.seat, duration: 1.17, cause: 'command', next }
        : next
    this.glance = undefined
    this.start = time
    this.awake = time + 6
  }
  act(action: GuideAction, owner: number, time: number) {
    const current = this.frame(time)
    const { room, actors, eye } = this.scene
    if (action === 'stop') {
      this.speech = undefined
      if (this.stage.kind === 'sitting' || this.stage.kind === 'rising') {
        if (this.stage.cause === 'stopping') return
        // Reverse the current interpolation from the exact same support pose.
        // This finishes safely on the feet or cushion without a position jump.
        const { kind, seat, duration } = this.stage
        const progress = clamp((time - this.start) / duration)
        this.stage = {
          kind: kind === 'sitting' ? 'rising' : 'sitting',
          seat,
          duration,
          cause: 'stopping',
        }
        this.start = time - duration * (1 - progress)
        this.awake = time + duration
        return
      }
      if (current.target && current.pose.sit > 0.35)
        this.stage = { kind: 'seated', seat: current.target }
      else {
        const p = standingSpot(room, actors, current.pose.origin)
        if (!p) throw Error('附近没有站立空间')
        this.stage = { kind: 'standing', pose: { ...p, yaw: current.pose.yaw } }
      }
      this.start = time
      this.awake = time + 0.3
      return
    }
    if (action === 'point' || action.startsWith('point-part:')) {
      const part = action === 'point' ? undefined : Number(action.slice('point-part:'.length))
      if (part !== undefined && (!Number.isInteger(part) || part < 0)) throw Error('部件无效')
      const s = this.stage
      if (s.kind !== 'standing' && s.kind !== 'seated') throw Error('请等待动作完成，或先停止')
      const from = s.kind === 'standing' ? s.pose : { ...s.seat.front, yaw: s.seat.yaw }
      const plan = planObstruction(room, actors, from, owner, part)
      if (!plan) throw Error('无法安全走到挡路处，请先移开障碍，或检查通道设置')
      const next = travel(
        from,
        { ...plan.at, yaw: heading(plan.at, plan.point) },
        plan.path,
        undefined,
        plan.point,
      )
      this.stage =
        s.kind === 'seated'
          ? { kind: 'rising', seat: s.seat, duration: 1.17, cause: 'command', next }
          : next
      this.start = time
      this.awake = time + 6
      return
    }
    if (this.stage.kind === 'seated') {
      if (action !== 'stand') throw Error('请先让导购站起来')
      this.stage = { kind: 'rising', seat: this.stage.seat, duration: 1.17, cause: 'command' }
    } else {
      if (this.stage.kind !== 'standing') throw Error('请等待动作完成，或先停止')
      const from = standing(current.pose).pose
      if (action === 'sit') {
        return this.go({ kind: 'seat', owner }, time)
      } else if (action === 'stand') throw Error('导购已经站着了')
      else {
        let point: Point3 | undefined
        let target = this.home
        if (action === 'come') {
          const near = between(from, eye, 0.28)
          target = { x: clamp(near.x, 0.27, room.w - 0.27), z: clamp(near.z, 0.46, room.d - 0.27) }
        }
        const to = standingSpot(room, actors, target)
        if (!to) throw Error('那里没有足够的站立空间')
        const plan = walk(room, actors, from, to)
        if (plan.kind === 'unknown') throw Error('没有找到可走通的路线，请先移开障碍')
        this.stage = travel(
          from,
          { ...to, yaw: heading(to, eye) - 0.09 },
          plan.points,
          undefined,
          point,
        )
      }
    }
    this.start = time
    this.awake = time + 6
  }
  frame(time: number, attentive = false): MotionFrame {
    if (!Number.isFinite(time)) throw Error('时间无效')
    if (attentive) this.awake = Math.max(this.awake, time + 1.7)
    while ('duration' in this.stage && time >= this.start + this.stage.duration) {
      this.start += this.stage.duration
      this.stage = arrive(this.stage)
      this.awake = Math.max(this.awake, this.start + 2.8)
    }
    const stage = this.stage
    const t = hold(stage) ? Math.min(time, this.awake) : time
    const pose = at(stage, Math.max(0, t - this.start))
    const point = stage.kind === 'pointing' ? stage.point : undefined
    perform(pose, this.scene.eye, t, this.speech, point)
    if (this.beat && t >= this.beat.time && t - this.beat.time < 0.27) {
      const pulse = Math.sin((Math.PI * (t - this.beat.time)) / 0.27)
      pose.face.open = clamp((pose.face.open ?? 0) * 0.64 + 0.29 * pulse)
      pose.face.purse = (this.beat.round ? 0.51 : 0.08) * pulse
    }
    if (this.glance && hold(stage)) {
      const dt = t - this.glance.time,
        q = this.glance.at,
        origin = pose.origin
      const angle = clamp(shortest(pose.yaw, heading(origin, q)), -0.84, 0.84)
      const focus = clamp(
        Math.atan2(mix(1.59, origin.y + 0.8, pose.sit) - q.y, distance(origin, q)),
        -0.28,
        0.37,
      )
      const eyes = ease(dt / 0.1) * ease((1.35 - dt) / 0.22)
      const head = ease((dt - 0.07) / 0.33) * ease((1.65 - dt) / 0.46)
      const before = pose.look
      pose.look = mix(before, angle * 0.74, head)
      pose.nod = mix(pose.nod, focus * 0.69, head)
      pose.gaze = {
        yaw: mix(pose.gaze?.yaw ?? 0, clamp(angle - pose.look, -0.21, 0.21), eyes),
        pitch: mix(pose.gaze?.pitch ?? 0, clamp(focus - pose.nod, -0.11, 0.14), eyes),
      }
    }
    if (hold(stage)) {
      const settle = ease((t - this.awake + 0.56) / 0.56)
      pose.face.blink = mix(pose.face.blink ?? 0, 0.027, settle)
      pose.face.open = mix(pose.face.open ?? 0, 0.015, settle)
      pose.face.smile = mix(pose.face.smile ?? 0, 0.64, settle)
      if (pose.gaze) pose.gaze.yaw = mix(pose.gaze.yaw, 0, settle)
    }
    return {
      phase: stage.kind,
      pose,
      live: !hold(stage) || time < this.awake,
      revision: this.scene.revision,
      target: 'seat' in stage ? stage.seat : undefined,
      point,
    }
  }
}
