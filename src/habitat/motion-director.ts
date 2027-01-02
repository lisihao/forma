import type { NavigationProfile, NavigationMesh, Route } from '../navigation/types'
import type { WalkingRoom } from '../navigation/room'
import { polyline } from '../motion/route'
import { fitStride, gaitProfile, selectGait, type Gait } from '../motion/gait'
import { currentPack, eligible, type MotionPack } from '../motion/community'
import { exposeMotion } from '../motion/scope'
import { Vector3 as V, type Scene } from 'three'
import { chair } from '../motion/seats'
import {
  ease,
  motionIntent,
  motionResult,
  type MotionFrame,
  type RootCurve,
  type MotionIntent,
  type MotionResult,
  type MotionIssue,
  type HandMode,
  type Posture,
  type Pose,
  type Phase,
  type SeatDefinition,
  type SeatSample,
  type Vec3,
} from '../motion/contracts'
import type { ActorInstance } from '../plugins/types'
import type { Mount } from '../plugins/registry'
import catalog from '../motion/catalog.json'

type Actor = Mount<ActorInstance>
type Model = ReturnType<typeof chair>
type Env = {
  scene: Scene
  navigation?: () => NavigationProfile
  actor: Actor
  position: () => { at: Vec3; yaw: number }
  busy(): boolean
  request(): void
  reduced: boolean
  cue: (id: string, seconds: number) => void
  clear(): void
  changed?: (p?: Posture) => void
}
type Place = { at: Vec3; yaw: number; seat?: SeatSample; pose?: Pose; hands: HandMode }
type Segment = { phase: Phase; seconds: number; at: (f: MotionFrame, t: number) => void }
type Journey = {
  origin: Place
  end: Place
  gait: Gait
  prefix: number
  after: Segment[]
  mesh?: NavigationMesh
  revision: number
  dock: string[]
  remaining: Vec3[]
}
type Job = {
  walk?: Journey
  id: string
  start: number
  from: Place
  to: Place
  segments: Segment[]
  target?: Model
}
type Layer = {
  id: string
  clip: string
  start: number
  length: number
  talk: boolean
  pack?: MotionPack
  strength?: number
  look?: { toward: number; rest: number }
  body?: { origin: Place; drive: RootCurve }
}
const duration = (id: string) => catalog.clips.find((c) => c.id === id)!.durationS
const angle = (a: number, b: number, t: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t
function rootAt(body: NonNullable<Layer['body']>, t: number): Place {
  const { origin, drive } = body
  const { x, z, yaw } = drive(t)
  const delta = new V(x, 0, z).applyAxisAngle(new V(0, 1, 0), origin.yaw)
  return { at: delta.add(new V(...origin.at)).toArray(), yaw: origin.yaw + yaw, hands: 'separate' }
}
const leg = (p?: Pose) => (p?.endsWith('R') ? 'R' : 'L')
const neutral: HandMode = 'separate'
const stable = (p: Place, id: string, epoch: number): MotionFrame => ({
  phase: p.pose ? 'seated' : 'standing',
  phaseS: 0,
  epoch,
  requestId: id,
  u: 1,
  root: p.at,
  yaw: p.yaw,
  seat: p.seat,
  rootOwner: p.pose ? 'seat' : 'stand',
  hands: p.hands,
  pose: p.pose,
  goal: p.pose,
  mode: 'live',
  seated: p.pose ? 1 : 0,
  layers: [],
  clearance: p.hands === 'stack' ? 1 : 0,
  swing: 1,
  travel: 0,
  stride: 0,
  ...(p.pose && { base: { id: 'mesh-sitting-idle', tS: 0.45, weight: 1 } }),
  ...(p.pose && p.hands === 'stack' && { stack: { lower: leg(p.pose), lowerW: 1, upperW: 1 } }),
})
function evolve(f: MotionFrame, from: Place, to: Place, phase: Phase, t: number) {
  const landing = phase === 'settle'
  const p = landing ? to : from
  Object.assign(f, stable(p, f.requestId, f.epoch))
  f.phase = phase
  f.u = t
  if (phase === 'release' || landing) {
    if (p.hands !== 'stack') f.clearance = landing ? 1 - ease(t) : ease(t)
    if (p.hands === 'stack')
      f.stack = {
        lower: leg(p.pose),
        lowerW: landing ? ease(t, 0, 0.63) : 1 - ease(t, 0.37, 1),
        upperW: landing ? ease(t, 0.37, 1) : 1 - ease(t, 0, 0.63),
      }
  } else {
    f.pose = from.pose
    f.goal = to.pose
    f.swing =
      from.pose?.startsWith('cross') && to.pose?.startsWith('cross') && from.pose !== to.pose
        ? 0.5 * (ease(t, 0, 0.49) + ease(t, 0.51, 1))
        : ease(t)
    f.clearance = from.hands === 'stack' || to.hands === 'stack' ? 1 : 0
    f.stack =
      from.hands === 'stack' || to.hands === 'stack'
        ? { lower: leg(t < 0.5 ? from.pose : to.pose), lowerW: 0, upperW: 0 }
        : undefined
  }
}
function shift(segments: Segment[], from: Place, to: Place) {
  if (from.pose === to.pose && from.hands === to.hands) return
  const add = (phase: Phase, seconds: number) =>
    segments.push({ phase, seconds, at: (f, t) => evolve(f, from, to, phase, t) })
  const lift = from.hands === 'stack' || to.hands === 'stack'
  if (lift) add('release', 0.84)
  const across = from.pose?.startsWith('cross') && to.pose?.startsWith('cross') && from.pose !== to.pose
  add(to.pose === 'closed' ? 'uncross' : 'transfer', across ? 2.56 : 1.44)
  if (lift) add('settle', 0.89)
}
function path(walk: Journey, waypoints: Vec3[], prior?: MotionFrame) {
  const segments: Segment[] = []
  const { origin: start, end, gait } = walk
  const line = polyline(waypoints),
    dist = line.length
  const heading = dist > 0.04 ? line.heading(0) : start.yaw
  const continuing = prior?.phase === 'approach'
  walk.remaining = line.remaining(0)
  const turn = (pt: Vec3, from: number, to: number) => {
    const d = Math.abs(angle(from, to, 1) - from)
    if (d < 0.04) return
    segments.push({
      phase: 'align',
      seconds: 0.22 + d * 0.19,
      at: (f, t) => {
        f.rootOwner = 'alignment'
        f.root = pt
        f.yaw = angle(from, to, ease(t))
      },
    })
  }
  if (!continuing) turn(start.at, start.yaw, heading)
  if (dist > 0.04) {
    const { id, stride: nominal, speed } = gaitProfile(gait)
    const stride = prior?.stride || fitStride(dist, nominal)
    const seconds = Math.max(0.65, dist / speed + 0.2)
    segments.push({
      phase: 'approach',
      seconds,
      at: (f, t) => {
        const ramp = Math.min(0.24, 0.22 / seconds)
        const g = (u: number) => (u < ramp ? (u * u) / (2 * ramp) : u - ramp / 2)
        const u = t < 0.5 ? g(t) / (1 - ramp) : 1 - g(1 - t) / (1 - ramp)
        const distance = u * dist
        f.root = line.point(distance).toArray()
        walk.remaining = line.remaining(distance)
        const facing = line.heading(distance)
        f.yaw = continuing ? angle(start.yaw, facing, ease(t * seconds, 0, 0.38)) : facing
        f.rootOwner = 'navigation'
        f.travel = (prior?.travel ?? 0) + distance
        f.stride = stride
        f.base = {
          id,
          tS: duration(id) * ((f.travel / stride) % 1),
          weight:
            (continuing ? Math.max(prior.base?.weight ?? 0, ease(t, 0, ramp)) : ease(t, 0, ramp)) *
            (1 - ease(t, 1 - ramp, 1)),
        }
        if (walk.mesh) f.footholds = line.footholds(f, prior)
      },
    })
  }
  turn(end.at, dist > 0.04 ? line.heading(dist) : heading, end.yaw)
  return segments
}
function lower(segments: Segment[], place: Place, rise: boolean, load: Set<string>) {
  const id = rise ? 'mesh-sitting-exit' : 'mesh-sitting-enter'
  load.add(id)
  load.add('mesh-sitting-idle')
  const seconds = rise ? 1.75 : 2.1
  segments.push({
    phase: rise ? 'rise' : 'descent',
    seconds,
    at: (f, t) => {
      f.root = place.at
      f.yaw = place.yaw
      f.seat = place.seat
      f.rootOwner = 'seat'
      f.pose = f.goal = 'closed'
      f.hands = neutral
      f.stack = undefined
      f.clearance = 0
      f.seated = rise ? 1 - t : t
      f.base = { id, tS: t * duration(id), weight: ease(f.seated, 0, 0.16) }
    },
  })
}

export class MotionDirector {
  follow?: (f: MotionFrame) => void
  readonly seats: Model[]
  readonly #release: () => void
  readonly events: MotionResult[] = []
  readonly #env: Env
  #job?: Job
  #room?: WalkingRoom
  #route?: Route & {
    provider: string
    revision: number
    replans: number
    previousInvalid: boolean
    startTravelM: number
  }
  #layer?: Layer
  #loading?: { id: string; controller: AbortController }
  #place?: Place
  #epoch = 0
  #lease = crypto.randomUUID()
  #dirty = false
  #last?: MotionFrame
  #disposed = false
  constructor(env: Env, definitions: SeatDefinition[]) {
    this.#env = env
    this.seats = definitions.map((d) => chair(env.scene, d))
    this.#release = exposeMotion(() =>
      env.actor.active && env.actor.call('motionCaps', (a) => a.motionCaps?.())
        ? {
            seats: this.seats.map((t) => t.d),
            posture: this.snapshot(),
            busy: !!this.pending,
            navigation: env.navigation?.().provider,
            gaits: env.actor.call('motionCaps', (a) => a.motionCaps?.()?.gaits),
            vrma: env.actor.call('motionCaps', (a) => a.motionCaps?.()?.vrma),
          }
        : undefined,
    )
  }
  #event(id: string, event: MotionResult['event'], reason?: MotionIssue) {
    const e = motionResult.parse({
      id,
      event,
      epoch: this.#epoch,
      ...(reason && { reason }),
      ...(this.#place?.pose && { appliedPose: this.#place.pose }),
    })
    this.events.push(e)
    if (this.events.length > 32) this.events.shift()
    return e
  }
  get navigationProfile() {
    return this.#env.navigation?.()
  }
  get route() {
    return this.#route
  }
  async #prepareRoute(walk: Journey, signal: AbortSignal) {
    const profile = this.#env.navigation
    if (profile) {
      const { WalkingRoom } = await import('../navigation/room')
      signal.throwIfAborted()
      this.#room ??= new WalkingRoom(this.#env.scene, profile, () => this.seats.map((s) => s.current()))
      walk.mesh = await this.#room.acquire()
      signal.throwIfAborted()
      if (walk.mesh) this.#room.sync(walk.mesh, walk.dock)
    }
    return this.#plan(walk)
  }
  #plan(walk: Journey, prior?: MotionFrame) {
    const { origin, end, mesh } = walk
    const line = [origin.at, end.at]
    const route = mesh
      ? mesh.path(origin.at, end.at)
      : { reachable: true, waypoints: line, lengthM: polyline(line).length }
    const replans = walk.revision < 0 ? 0 : (this.#route?.replans ?? 0) + 1
    walk.revision = mesh?.revision ?? 0
    this.#route = {
      ...route,
      provider: mesh ? this.#env.navigation!().provider : 'direct',
      revision: walk.revision,
      replans,
      previousInvalid: replans > 0,
      startTravelM: prior?.travel ?? 0,
    }
    return route.reachable ? path(walk, route.waypoints, prior) : undefined
  }
  // Re-check only the untraversed corridor. Replace the walking phase, never
  // the actor, current root, seat lease, or the final sit/pose sequence.
  #refresh(job: Job, now: number) {
    const walk = job.walk
    if (!walk?.mesh) return
    const mesh = walk.mesh
    if (mesh.disposed) {
      this.interrupt('cancelled')
      return
    }
    this.#room!.sync(mesh, walk.dock)
    if (mesh.revision === walk.revision) return
    const last = this.#last?.requestId === job.id ? this.#last : undefined
    const moving = last && (last.phase === 'align' || last.phase === 'approach') ? last : undefined
    const at = moving?.root ?? walk.origin.at
    if (mesh.isPathValid([at, ...walk.remaining])) {
      walk.revision = mesh.revision
      return
    }
    if (moving) walk.origin = { at, yaw: moving.yaw, hands: neutral }
    const next = this.#plan(walk, moving)
    if (!next) {
      this.#job = undefined
      if (moving) {
        this.#place = walk.origin
        this.#env.changed?.(undefined)
      }
      this.#releaseExcept(this.seated ? this.#place?.seat : undefined)
      this.#event(job.id, 'blocked', 'unreachable')
      return
    }
    if (moving) {
      job.start = now
      job.from = walk.origin
      walk.prefix = 0
    }
    job.segments = [...job.segments.slice(0, walk.prefix), ...next, ...walk.after]
  }
  get pending() {
    return this.#loading?.id ?? this.#job?.id ?? this.#layer?.id
  }
  get seated() {
    return !!this.#place?.pose
  }
  get owned() {
    return !!this.pending || this.seated
  }
  get frame() {
    return this.#last
  }
  active() {
    return this.#dirty || !!this.#job || !!this.#layer
  }
  snapshot(): Posture | undefined {
    const p = this.#place
    if (!p?.seat) return
    return { seat: p.seat.ref.objectId, ...(p.pose && { pose: p.pose }), hands: p.hands }
  }
  #releaseExcept(keep?: SeatSample) {
    for (const seat of this.seats)
      if (keep?.ref.objectId !== seat.d.ref.objectId) seat.release(this.#lease)
  }
  #request() {
    this.#dirty = true
    this.#env.request()
  }
  interrupt(reason: MotionIssue = 'cancelled') {
    const id = this.pending
    this.#loading?.controller.abort()
    this.#loading = undefined
    if (
      this.#job?.walk &&
      this.#last &&
      this.#last.requestId === id &&
      (this.#last.phase === 'approach' || this.#last.phase === 'align')
    )
      this.#place = { at: this.#last.root, yaw: this.#last.yaw, hands: neutral }
    this.#job = undefined
    if (this.#layer?.body && this.#last?.rootOwner === 'clip' && this.#last.requestId === id)
      this.#place = { at: this.#last.root, yaw: this.#last.yaw, hands: neutral }
    if (this.#layer) this.#env.clear()
    this.#layer = undefined
    this.#releaseExcept(this.seated ? this.#place?.seat : undefined)
    if (id) {
      this.#epoch++
      this.#request()
      return this.#event(id, 'cancelled', reason)
    }
  }
  yieldRoot() {
    this.interrupt()
    this.#place = undefined
    this.#last = undefined
    this.#dirty = false
    this.#releaseExcept()
    this.#env.actor.call('setMotion', (a) => a.setMotion?.(null))
  }
  dispose() {
    this.#release()
    this.#room?.dispose()
    this.yieldRoot()
    this.#disposed = true
    this.seats.forEach((s) => s.dispose())
  }
  // History restores a pose, never a running command, stale lease or clock.
  async restore(p?: Posture) {
    const latest = this.snapshot()
    if (latest?.seat === p?.seat && latest?.hands === p?.hands && latest?.pose === p?.pose) return
    this.interrupt()
    if (!p) {
      this.yieldRoot()
      this.#request()
      return
    }
    const target = this.seats.find((s) => s.d.ref.objectId === p.seat)
    if (!target) throw Error('存档中的座位已经不存在。')
    const id = 'restore-' + ++this.#epoch
    const controller = new AbortController()
    this.#loading = { id, controller }
    try {
      const prepare = this.#env.actor.call('prepareMotion', (a) => a.prepareMotion?.bind(a))
      if (!prepare) throw Error('演员尚未就绪。')
      await prepare(p.pose ? ['mesh-sitting-idle'] : [], controller.signal)
      if (controller.signal.aborted || this.#disposed) return
      const seat = target.reserve(this.#lease)
      this.#place = {
        seat,
        at: seat.standWorldM,
        yaw: Math.atan2(seat.front[0], seat.front[2]),
        pose: p.pose,
        hands: p.hands,
      }
      this.#releaseExcept(p.pose ? seat : undefined)
      this.#last = stable(this.#place, id, this.#epoch)
      this.#request()
    } catch (e) {
      if (controller.signal.aborted) return
      this.yieldRoot()
      throw e
    } finally {
      if (this.#loading?.controller === controller) this.#loading = undefined
    }
  }
  async submit(raw: MotionIntent, finish?: { pose: Pose; hands: HandMode }, lookYaw?: number) {
    const intent = motionIntent.parse(raw)
    const { id } = intent,
      env = this.#env
    if (intent.op === 'cancel')
      return this.pending === intent.requestId
        ? this.interrupt()!
        : this.#event(id, 'blocked', 'unknown')
    if (this.#disposed || !env.actor.active) return this.#event(id, 'failed', 'rigChanged')
    if (intent.actorId !== 'aiCompanion' || !env.actor.call('motionCaps', (a) => a.motionCaps?.()))
      return this.#event(id, 'blocked', 'unsupported')
    if (this.#loading || this.#job || this.#layer || env.busy())
      return this.#event(id, 'blocked', 'busy')
    const from = this.#place ?? { ...env.position(), hands: neutral }
    let to = { ...from },
      target: Model | undefined
    const load = new Set<string>(),
      segments: Segment[] = []
    let layer: Layer | undefined, walk: Journey | undefined
    const getUp = () => {
      const sit = { ...from, pose: 'closed' as const, hands: neutral }
      shift(segments, from, sit)
      lower(segments, sit, true, load)
      to = { ...sit, pose: undefined }
    }
    if (intent.op === 'clip') {
      const pack = currentPack(intent.key)
      if (pack?.mask === 'fullBody' && from.pose) return this.#event(id, 'blocked', 'standRequired')
      if (
        !pack ||
        !eligible(pack, !!from.pose) ||
        !env.actor.call('motionCaps', (a) => a.motionCaps?.()?.vrma)
      )
        return this.#event(id, 'blocked', 'unsupported')
      load.add(intent.key)
      layer = {
        id,
        clip: intent.key,
        start: 0,
        length: pack.seconds,
        talk: false,
        pack,
        strength: intent.strength,
        ...(!from.pose &&
          lookYaw !== undefined &&
          Number.isFinite(lookYaw) && {
            look: { toward: lookYaw, rest: from.yaw },
          }),
      }
    } else if (intent.op === 'gesture') {
      const clip =
        intent.gesture === 'talk'
          ? from.pose
            ? 'mesh-sitting-talking'
            : 'accad-talk'
          : intent.gesture === 'nod'
            ? 'mesh-head-nod'
            : intent.gesture === 'listen'
              ? 'mesh-idle-listening'
              : 'mesh-greeting'
      load.add(clip)
      if (intent.gesture === 'talk') load.add('mesh-head-nod')
      layer = {
        id,
        clip,
        start: 0,
        length: Math.min(3.5, duration(clip)),
        talk: intent.gesture === 'talk',
      }
    } else if (intent.op === 'sit' || intent.op === 'walk') {
      const key = intent.op === 'sit' ? intent.seat.objectId : intent.targetId
      target = this.seats.find((s) => s.d.ref.objectId === key)
      if (
        !target ||
        (intent.op === 'sit' &&
          (target.d.ref.partId !== intent.seat.partId || target.d.ref.slot !== intent.seat.slot))
      )
        return this.#event(id, 'blocked', 'unknown')
      const gait = selectGait(
        env.actor.call('motionCaps', (a) => a.motionCaps?.()?.gaits),
        intent.op === 'walk' ? intent.gait : undefined,
      )
      if (!gait) return this.#event(id, 'blocked', 'unsupported')
      let seat: SeatSample
      try {
        seat = target.reserve(this.#lease)
      } catch {
        return this.#event(id, 'blocked', 'invalidSeat')
      }
      if ((from.pose && from.seat?.ref.objectId !== key) || (intent.op === 'walk' && from.pose)) getUp()
      const next: Place = {
        seat,
        at: seat.standWorldM,
        yaw: Math.atan2(seat.front[0], seat.front[2]),
        hands: neutral,
      }
      if (!to.pose) {
        if (new V(...to.at).distanceTo(new V(...next.at)) > 0.04) load.add(gaitProfile(gait).id)
        walk = {
          origin: to,
          end: next,
          gait,
          prefix: segments.length,
          after: [],
          revision: -1,
          remaining: [],
          dock: [key, ...(from.seat ? [from.seat.ref.objectId] : [])],
        }
      }
      if (intent.op === 'sit') {
        const seated = { ...next, pose: 'closed' as const }
        if (!to.pose) lower(segments, seated, false, load)
        const base = to.pose ? to : seated
        to = { ...seated, ...finish }
        shift(segments, base, to)
      } else to = next
    } else {
      if (!from.pose) return this.#event(id, 'blocked', 'unsupported')
      if (intent.op === 'stand') getUp()
      else {
        if (intent.op === 'swap' && !from.pose.startsWith('cross'))
          return this.#event(id, 'blocked', 'unsupported')
        to =
          intent.op === 'pose'
            ? { ...from, pose: intent.pose, hands: intent.hands }
            : { ...from, pose: from.pose === 'crossL' ? 'crossR' : 'crossL' }
        shift(segments, from, to)
      }
    }
    this.#epoch++
    const controller = new AbortController()
    this.#loading = { id, controller }
    this.#event(id, 'accepted')
    try {
      const prepare = env.actor.call('prepareMotion', (a) => a.prepareMotion?.bind(a))
      if (!prepare) throw Error('当前演员不支持动作')
      const [drive, approach] = await Promise.all([
        prepare([...load], controller.signal),
        walk ? this.#prepareRoute(walk, controller.signal) : undefined,
      ])
      if (controller.signal.aborted)
        return this.events.findLast((e) => e.id === id && e.event === 'cancelled')!
      if (layer?.pack && currentPack(layer.clip) !== layer.pack) return this.interrupt('cancelled')!
      if (!env.actor.active || this.#disposed) return this.interrupt('rigChanged')!
      if (walk) {
        if (!approach) {
          this.#loading = undefined
          this.#releaseExcept(this.seated ? this.#place?.seat : undefined)
          return this.#event(id, 'blocked', 'unreachable')
        }
        walk.after = segments.slice(walk.prefix)
        segments.splice(walk.prefix, 0, ...approach)
      }
      if (layer?.pack?.mask === 'fullBody') {
        if (typeof drive !== 'function') {
          this.#loading = undefined
          return this.#event(id, 'failed', 'invalidAsset')
        }
        layer.body = { origin: from, drive }
      }
      const start = performance.now() / 1000
      this.#loading = undefined
      if (layer) {
        this.#layer = { ...layer, start }
        if (layer.talk) env.cue(id, layer.length)
      } else this.#job = { from, to, segments, start, id, target, walk }
      this.#request()
      return this.#event(id, 'started')
    } catch {
      if (controller.signal.aborted)
        return this.events.findLast((e) => e.id === id && e.event === 'cancelled')!
      this.#loading = undefined
      this.#releaseExcept(this.#place?.seat)
      return this.#event(id, 'failed', 'assetMissing')
    }
  }
  step(now: number) {
    if (!this.active()) return { needsPose: false, frame: this.#last }
    this.#dirty = false
    const env = this.#env
    if (this.#layer?.pack && currentPack(this.#layer.clip) !== this.#layer.pack)
      this.interrupt('cancelled')
    if (this.#job?.walk) this.#refresh(this.#job, now)
    let f = this.#place ? stable(this.#place, this.#last?.requestId ?? 'rest', this.#epoch) : undefined
    if (this.#job) {
      const job = this.#job
      let t = env.reduced ? Infinity : Math.max(0, now - job.start)
      const section = job.segments.find((b) => {
        if (t < b.seconds) return true
        t -= b.seconds
        return false
      })
      if (section) {
        if (job.walk?.after.includes(section)) job.walk = undefined
        f = stable(
          section.phase === 'align' || section.phase === 'approach'
            ? { ...job.from, pose: undefined, hands: neutral }
            : job.from,
          job.id,
          this.#epoch,
        )
        section.at(f, t / section.seconds)
        f.phase = section.phase
        f.phaseS = t
        f.u = t / section.seconds
      } else {
        this.#place = job.to
        this.#job = undefined
        this.#releaseExcept(job.to.pose ? job.to.seat : undefined)
        f = stable(job.to, job.id, this.#epoch)
        this.#event(job.id, 'settled')
        env.changed?.(this.snapshot())
      }
    }
    if (this.#layer) {
      const { id, start, clip, length, talk, pack, strength, body } = this.#layer
      const t = now - start
      if (t >= length || env.reduced) {
        if (body) {
          this.#place = rootAt(body, length)
          f = stable(this.#place, id, this.#epoch)
          if (body.origin.seat) env.changed?.(undefined)
        }
        this.#layer = undefined
        this.#event(id, 'completed')
      } else {
        if (body) {
          f = stable(rootAt(body, t), id, this.#epoch)
          f.rootOwner = 'clip'
          f.phaseS = t
          f.u = t / length
        }
        f ??= stable({ ...env.position(), hands: neutral }, id, this.#epoch)
        f.requestId = id
        const mask =
          pack?.mask ?? (clip === 'mesh-head-nod' ? 'neckHead' : f.pose ? 'torsoHead' : 'torsoArms')
        // An oriented standing clip releases the arms before turning to the
        // original heading. Always interpolate from the captured pose.
        const look = this.#layer.look
        const release = look ? length * 0.68 : length
        if (look && !body) f.yaw = angle(look.toward, look.rest, ease(t, release, length))
        const w = ease(t, 0, 0.2) * (1 - ease(t, release - 0.27, release))
        f.layers.push({
          id: clip,
          tS: t,
          weight: w * (strength ?? (f.pose?.startsWith('cross') ? 0.47 : 0.81)),
          mask,
        })
        if (talk && t > 0.55 && t < 1.39)
          f.layers.push({
            id: 'mesh-head-nod',
            tS: t - 0.55,
            weight: 0.64 * ease(t, 0.55, 0.72) * (1 - ease(t, 1.16, 1.39)),
            mask: 'neckHead',
          })
      }
    }
    this.#last = f
    if (f) this.follow?.(f)
    env.actor.call('setMotion', (a) => a.setMotion?.(f ?? null))
    return { needsPose: true, frame: f }
  }
  diagnostics() {
    return {
      pending: this.pending,
      route: this.#route,
      active: this.active(),
      frame: this.#last,
      posture: this.snapshot(),
      events: [...this.events],
      report: this.#env.actor.call('motionReport', (a) => a.motionReport?.()),
    }
  }
}
