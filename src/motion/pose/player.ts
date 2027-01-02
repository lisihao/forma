import { Quaternion as Q, Vector3 as V, type Object3D } from 'three'
import { ease, type MotionFrame, type MotionReport, type MotionMask, type Vec3 } from '../contracts'
import { maskAllows, sample, type Clip, isDigit } from './clips'
import { groundClip } from './ground-clip'
import { lerp, weights, solveLeg, type Chain, type Rig, type Footwear } from './contact'
import { lapSolver, type HandSurface } from './hands'
import { walkingLegs } from './stride'

/** The director supplies intent, travel and time. A fitted rig supplies bone
 * identity, motion source, garment contact patches and shoe measurements. */
export type RigBinding = {
  model: Object3D
  bone: (key: string) => Object3D
  r: Rig
  legs: Chain[]
  arms: Chain[]
  pelvis: Object3D
  spine: Object3D[]
  surface: HandSurface
  clips?: Map<string, Clip>
  loadClip: (id: string) => Promise<Clip>
  allows?: (mask: MotionMask, bone: string) => boolean
  sole?: number[]
  soleLift?: (side: number, pitch: number) => number
  shoe?: Footwear
  standingY?: number
  seatHeight?: number
  seatInset?: number
  sitProgress?: (frame: MotionFrame, position: V) => number
  onSeated?: (frame: MotionFrame, depth: number) => void
}
export function posePlayer(binding: RigBinding) {
  const { model, bone, r, legs, arms, pelvis, spine, surface } = binding
  const hands = lapSolver(r, arms, surface)
  const clips = binding.clips ?? new Map<string, Clip>()
  const v = new V(),
    q = new Q()
  const pos = (o: V) => model.localToWorld(o.clone()).toArray() as Vec3
  let profile: MotionReport['clip']
  const initial = new Q()
  function layer(id: string, time: number, weight: number, mask: MotionMask) {
    const clip = clips.get(id)
    if (!clip || weight <= 0) return
    if (id.startsWith('vrma:'))
      profile = { id, timeS: time, mask, appliedBones: 0, fingers: 0, fingerDeltaDeg: 0 }
    for (const t of clip.tracks) {
      if (!(binding.allows ?? maskAllows)(mask, t.bone)) continue
      const node = bone(t.bone)
      if (t.rotation) {
        sample(t, time, q)
        node.quaternion.slerp(q, weight)
        if (profile) {
          profile.appliedBones++
          if (isDigit(t.canonical ?? t.bone)) {
            profile.fingers++
            initial.fromArray(t.values).normalize()
            profile.fingerDeltaDeg = Math.max(
              profile.fingerDeltaDeg,
              (node.quaternion.angleTo(initial) * 180) / Math.PI,
            )
          }
        }
      } else if (!clip.path) {
        sample(t, time, v)
        node.position.lerp(v, weight)
      }
    }
    if (mask === 'upperBody' && profile?.fingers) hands.present(weight)
  }
  const sole = binding.sole ?? legs.map((l) => r.rest(l[2]).y)
  const stride = walkingLegs(binding, sole)
  function diagnostics(feet: V[], fit?: ReturnType<ReturnType<typeof groundClip>>) {
    if (!profile || !fit) return profile
    return {
      ...profile,
      headingDeg: (fit.yaw * 180) / Math.PI,
      contactPoints: feet.map((v, i) => pos(v.clone().setY(v.y - fit.soleHeights[i]))),
    }
  }
  function apply(f: MotionFrame): MotionReport {
    profile = undefined
    let fit: ReturnType<ReturnType<typeof groundClip>> | undefined
    if (f.base) {
      // A sparse recording can omit the upper chest. Leaving the standing
      // contrapposto in that gap permanently tips one shoulder downward.
      const chest = binding.spine[2]
      if (
        f.phase === 'approach' &&
        chest &&
        !clips.get(f.base.id)?.tracks.some((t) => t.bone === chest.name)
      ) {
        const neutral = r.rotation(binding.spine[1]).invert().multiply(r.rotation(chest))
        chest.quaternion.slerp(neutral, f.base.weight)
      }
      layer(f.base.id, f.base.tS, f.base.weight, 'base')
    }
    const seat = f.seat
    let ground = f.root[1],
      stacked: ReturnType<typeof hands.lap> | undefined
    let support = [false, false]
    let step: ReturnType<typeof stride> | undefined
    const seated =
      seat &&
      ['descent', 'rise', 'seated', 'uncross', 'transfer', 'settle', 'release'].includes(f.phase)
    if (seated) {
      ground = seat.groundY
      const hp = r.here(pelvis)
      const depth =
        binding.sitProgress?.(f, hp) ??
        (f.phase === 'descent' || f.phase === 'rise'
          ? Math.max(0, Math.min(1, (0.861 - hp.y) / 0.329))
          : 1)
      const rear = binding.sitProgress
        ? depth
        : f.phase === 'descent' || f.phase === 'rise'
          ? Math.max(0, Math.min(1, (-0.022 - hp.z) / 0.24))
          : 1
      const { side, ankles, cross } = weights(f)
      const h = seat.originWorldM[1] - ground
      const ry = -0.29 * side - 0.075 * ankles - 0.22 * cross,
        roll = 0.27 * cross - 0.022 * side
      const lean = Math.sin(depth * Math.PI) * 0.35
      const at = new V(
        -0.011 * cross - 0.012 * side,
        lerp(binding.standingY ?? 0.879, h + (binding.seatHeight ?? 0.086), depth),
        lerp(
          0.011,
          (binding.seatInset ?? 0) -
            new V(...seat.originWorldM).setY(0).distanceTo(new V(...f.root).setY(0)),
          rear,
        ),
      )
      const blend = ease(f.seated, 0, 0.16)
      r.move(pelvis, hp.lerp(at, blend))
      r.axis(pelvis, 0.018 + lean * 0.32, ry, roll, blend)
      const angles = [
        [lean * 0.75 - 0.019, ry * 0.82, roll * 0.45],
        [lean * 0.9 + 0.009, ry * 0.56, -roll * 0.28],
        [lean + 0.038, ry * 0.42 + 0.07 * side, -roll * 0.31],
        [lean * 0.66 + 0.029, ry * 0.29, -roll * 0.3],
        [lean * 0.3 + 0.031, 0.048 + ry * 0.16, -0.039 * cross],
      ]
      spine.forEach((b, i) => r.axis(b, ...(angles[i] as [number, number, number]), blend))
      const solved = legs.map((chain, i) =>
        solveLeg(r, chain, 1 - 2 * i, { ...f, seated: depth }, sole[i], binding.shoe),
      )
      support = solved.map((l) => l.support)
      for (const a of f.layers) layer(a.id, a.tS, a.weight, a.mask)
      binding.onSeated?.(f, depth)
      const weight = ease(depth, 0, 0.85)
      if (f.hands !== 'free' && weight > 0) {
        stacked = hands.lap(f, solved, weight)
      }
    } else {
      if (f.phase === 'approach' && f.base && f.stride) {
        // Retain the capture's timing without carrying a sideways bias
        // from one performer's clavicles into a differently fitted rig.
        const across = (a: Object3D, b: Object3D) => {
          const line = r.here(a).sub(r.here(b))
          return Math.atan2(-line.z, line.x)
        }
        const hipYaw = across(legs[0][0], legs[1][0])
        const shoulderYaw = across(arms[0][0], arms[1][0])
        const correction = Math.max(-0.21, Math.min(0.21, -0.68 * hipYaw - shoulderYaw))
        const chest = spine[1]
        r.aim(
          chest,
          r.poseQ(chest).premultiply(new Q().setFromAxisAngle(new V(0, 1, 0), correction)),
          f.base.weight * 0.7,
        )
        step = stride(f)
        support = step.support
        hands.walk(
          legs.map((c) => r.here(c[2])),
          r.here(pelvis),
          f.base.weight,
        )
      }
      for (const a of f.layers) {
        const path = clips.get(a.id)?.path
        const solve = a.mask === 'fullBody' && path && groundClip(binding, sole, path, a.tS, a.weight)
        layer(a.id, a.tS, a.weight, a.mask)
        if (solve) {
          fit = solve()
          support = fit.support
        }
      }
    }
    const feet = legs.map((c) => r.here(c[2]))
    const gaps = stacked?.gaps ?? []
    const soleMm = feet.map(
      (p, i) => (p.y - (step?.soleHeights ?? fit?.soleHeights ?? sole)[i] + f.root[1] - ground) * 1000,
    )
    const aligned = !stacked || stacked.reachable
    return {
      epoch: f.epoch,
      phase: f.phase,
      ok: aligned,
      ...(!aligned && { issue: 'unreachable' as const }),
      pelvis: pos(r.here(pelvis)),
      knees: legs.map((c) => pos(r.here(c[1]))),
      feet: feet.map(pos),
      wrists: arms.map((c) => pos(r.here(c[2]))),
      palms: (stacked?.palms ?? arms.map((c) => r.here(c[2]).lerp(r.here(c[3]), 0.73))).map(pos),
      support,
      soleMm,
      gapsMm: gaps,
      maxPenetrationMm: Math.max(
        0,
        ...gaps.map((v) => -v),
        ...soleMm.filter((_, i) => support[i]).map((x) => -x),
      ),
      stack: f.stack,
      clip: diagnostics(feet, fit),
      ...(step && { gait: { id: f.base!.id, pitch: step.pitch } }),
    }
  }
  return {
    apply,
    clipDuration: (id: string) => clips.get(id)?.duration,
    async prepare(ids: readonly string[], signal: AbortSignal) {
      await Promise.all(
        [...new Set(ids)]
          .filter((id) => !clips.has(id))
          .map(async (id) => {
            signal.throwIfAborted()
            const clip = await binding.loadClip(id)
            signal.throwIfAborted()
            clips.set(id, clip)
          }),
      )
      if (ids.length === 1) return clips.get(ids[0])?.path?.drive
    },
  }
}
