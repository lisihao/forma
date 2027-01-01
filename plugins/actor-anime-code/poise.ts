import { Quaternion as Q, Vector3 as V, Matrix4, type Object3D, type SkinnedMesh } from 'three'
import {
  ease,
  type MotionFrame,
  type MotionReport,
  type MotionMask,
  type Vec3,
} from '../../src/motion/contracts'
import { loadPilotClip, maskAllows, sample, type Clip } from '../../src/motion/pose/clips'
import { rigSpace, lerp, weights, solveLeg, type Chain } from '../../src/motion/pose/contact'
import { lapSolver } from '../../src/motion/pose/hands'
import { twoBonePoints } from '../../src/plugins/arm-ik'

export function poise(model: Object3D) {
  const skeleton = (model.getObjectByName('Torso') as SkinnedMesh).skeleton
  const nodes = new Map<string, Object3D>()
  const bind = new Map<Object3D, Matrix4>()
  skeleton.bones.forEach((b, i) => {
    nodes.set(b.name, b)
    bind.set(b, skeleton.boneInverses[i].clone().invert())
  })
  const bone = (key: string) => {
    const b = nodes.get(key)
    if (!b) throw Error('无法匹配人形骨骼 ' + key)
    return b
  }
  const chains = (names: string[]) =>
    ['l', 'r'].map((s) => names.map((n) => bone(n + '_' + s)) as Chain)
  const r = rigSpace(model, bind)
  const legs = chains(['thigh', 'calf', 'foot', 'ball'])
  const arms = chains(['upperarm', 'lowerarm', 'hand', 'middle_01'])
  // Offsets in metres, measured on the inside of the gloves and the trouser
  // surface. They belong to this costume/rig, not to all humanoids.
  const hands = lapSolver(r, arms, {
    kneeRadius: 0.069,
    glovePad: 0.015,
    back: 0.016,
    overlap: [0.016, -0.003, -0.013],
  })
  const pelvis = bone('pelvis')
  const spine = ['spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head'].map(bone)
  const clips = new Map<string, Clip>()
  const v = new V(),
    q = new Q()
  const pos = (o: V) => model.localToWorld(o.clone()).toArray() as Vec3
  function layer(id: string, time: number, weight: number, mask: MotionMask) {
    const clip = clips.get(id)
    if (!clip || weight <= 0) return
    for (const t of clip.tracks) {
      if (!maskAllows(mask, t.bone)) continue
      const node = bone(t.bone)
      if (t.rotation) {
        sample(t, time, q)
        node.quaternion.slerp(q, weight)
      } else {
        sample(t, time, v)
        node.position.lerp(v, weight)
      }
    }
  }
  const sole = legs.map((l) => r.rest(l[2]).y)
  function lockWalk(f: MotionFrame) {
    if (!f.base || !f.stride) return [false, false]
    const cycle = f.travel / f.stride,
      offset = f.base.id === 'mesh-walk-female' ? 0.5 : 0
    return legs.map(([thigh, shin, boot, toe], i) => {
      const phase = (cycle + offset + i * 0.5) % 1
      const hold = ease(phase, 0, 0.084) * (1 - ease(phase, 0.355, 0.49)) * ease(f.base!.weight, 0.6, 1)
      if (!hold) return false
      const anchor = new V((1 - 2 * i) * 0.042, sole[i], (0.205 - phase) * f.stride)
      const a = r.here(thigh),
        l = r.rest(thigh).distanceTo(r.rest(shin)),
        m = r.rest(shin).distanceTo(r.rest(boot))
      const sol = twoBonePoints(a, anchor, new V(0.03 * (1 - 2 * i), 0, 1), l, m)!
      r.align(thigh, shin, sol.elbow, hold)
      r.align(shin, boot, sol.wrist, hold)
      r.axis(boot, 0, 0, 0, hold)
      toe.quaternion.slerp(r.rotation(boot).invert().multiply(r.rotation(toe)), hold)
      return hold > 0.999 && sol.reachable
    })
  }
  function apply(f: MotionFrame): MotionReport {
    if (f.base) layer(f.base.id, f.base.tS, f.base.weight, 'base')
    const seat = f.seat
    let ground = f.root[1],
      stacked: ReturnType<typeof hands> | undefined
    let support = [false, false]
    const seated =
      seat &&
      ['descent', 'rise', 'seated', 'uncross', 'transfer', 'settle', 'release'].includes(f.phase)
    if (seated) {
      ground = seat.groundY
      const hp = r.here(pelvis)
      const depth =
        f.phase === 'descent' || f.phase === 'rise'
          ? Math.max(0, Math.min(1, (0.861 - hp.y) / 0.329))
          : 1
      const rear =
        f.phase === 'descent' || f.phase === 'rise'
          ? Math.max(0, Math.min(1, (-0.022 - hp.z) / 0.24))
          : 1
      const { side, ankles, cross } = weights(f)
      const h = seat.originWorldM[1] - ground
      const ry = -0.29 * side - 0.075 * ankles - 0.22 * cross,
        roll = 0.27 * cross - 0.022 * side
      const lean = Math.sin(depth * Math.PI) * 0.35
      const at = new V(
        -0.011 * cross - 0.012 * side,
        lerp(0.879, h + 0.086, depth),
        lerp(0.011, -0.292, rear),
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
        solveLeg(r, chain, 1 - 2 * i, { ...f, seated: depth }, sole[i]),
      )
      support = solved.map((l) => l.support)
      for (const a of f.layers) layer(a.id, a.tS, a.weight, a.mask)
      const weight = ease(depth, 0, 0.85)
      if (f.hands !== 'free' && weight > 0) {
        stacked = hands(f, solved, weight)
      }
    } else {
      if (f.phase === 'approach') support = lockWalk(f)
      for (const a of f.layers) layer(a.id, a.tS, a.weight, a.mask)
    }
    const feet = legs.map((c) => r.here(c[2]))
    const gaps = stacked?.gaps ?? []
    const soleMm = feet.map((p, i) => (p.y - sole[i] + f.root[1] - ground) * 1000)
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
    }
  }
  return {
    apply,
    async prepare(ids: readonly string[], signal: AbortSignal) {
      await Promise.all(
        [...new Set(ids)]
          .filter((id) => !clips.has(id))
          .map(async (id) => {
            signal.throwIfAborted()
            const clip = await loadPilotClip(id)
            signal.throwIfAborted()
            clips.set(id, clip)
          }),
      )
    },
  }
}
