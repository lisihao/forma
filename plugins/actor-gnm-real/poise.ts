import { Matrix4, Quaternion as Q, Vector3 as V, type SkinnedMesh, type Object3D } from 'three'
import { preferredGaits, taskStride } from '../../src/motion/gait'
import type { ActorContext } from '../../src/plugins/types'
import {
  poses,
  ease,
  type MotionCaps,
  type MotionFrame,
  type MotionReport,
} from '../../src/motion/contracts'
import catalog from '../../src/motion/catalog.json'
import {
  loadStandardClip,
  retarget,
  type HumanoidBasis,
  type StandardMotion,
} from '../../src/motion/pose/vrma'
import { closeWalkingCycle, maskAllows, mapping, type Clip } from '../../src/motion/pose/clips'
import { rigSpace, basis as handBasis, dir, turn, type Chain } from '../../src/motion/pose/contact'
import { soleProfile } from '../../src/motion/pose/ground-clip'
import { posePlayer, type RigBinding } from '../../src/motion/pose/player'
import { pumpPitch, type rig } from './rig'
import { lapDrape } from './drape'
import type { Pack } from './pack'

type Body = ReturnType<typeof rig>
const caps: MotionCaps = {
  v: 1,
  poses,
  gestures: ['nod', 'talk', 'listen', 'greet'],
  gaits: preferredGaits,
  vrma: true,
  gripHands: [],
  stack: true,
  rigVersion: 'gnr1-vrma',
}
const joints: Record<string, number> = { hips: 0, spine: 1, chest: 2, upperChest: 3, neck: 4, head: 5 }
for (const [side, base, leg] of [
  ['left', 32, 60],
  ['right', 8, 56],
] as const) {
  for (const [i, key] of ['Shoulder', 'UpperArm', 'LowerArm', 'Hand'].entries())
    joints[side + key] = base + i
  for (const [i, key] of ['UpperLeg', 'LowerLeg', 'Foot', 'Toes'].entries())
    joints[side + key] = leg + i
  for (const [f, name] of ['Thumb', 'Index', 'Middle', 'Ring', 'Little'].entries()) {
    const segments =
      f === 0 ? ['Metacarpal', 'Proximal', 'Distal'] : ['Proximal', 'Intermediate', 'Distal']
    segments.forEach((s, i) => (joints[side + name + s] = base + 4 + 4 * f + i))
  }
}
const role = new Map(Object.entries(joints).map(([name, i]) => [i, name]))
// The fitted skeleton is in an A pose, with no local rest rotations. Calibrate
// a virtual T frame without changing bind matrices or moving a vertex.
function calibration(body: Body): HumanoidBasis {
  const world = body.joints.map(() => new Q())
  for (const [side, arm, leg] of [
    [1, 33, 60],
    [-1, 9, 56],
  ] as const) {
    const point = (from: number, to: number) => dir(body.joints[from], body.joints[to])
    // A single shoulder-to-wrist rotation leaves the rest elbow bend in
    // both segments. Align the clavicle, humerus and forearm independently.
    const x = new V(side, 0, 0)
    for (let j = arm - 1; j <= arm + 1; j++) world[j].setFromUnitVectors(point(j, j + 1), x)
    const hand = arm + 2
    const palm = handBasis(point(hand, hand + 9), point(hand + 17, hand + 5))
    world[hand].copy(handBasis(x, new V(0, 0, 1))).multiply(palm.invert())
    for (let k = 1; k <= 20; k++) {
      const i = hand + k
      world[i].copy(world[hand])
      // The thumb uses calibrateThumbs() and its own opposition cone.
      if (k <= 4 || k % 4 === 0) continue
      const direction = point(i, i + 1).applyQuaternion(world[hand])
      world[i].premultiply(new Q().setFromUnitVectors(direction, x))
    }
    const hip = new Q().setFromUnitVectors(point(leg, leg + 2), new V(0, -1, 0))
    world[leg].copy(hip)
    world[leg + 1].copy(hip)
  }
  return {
    bones: new Map(
      Object.entries(joints).map(([name, i]) => {
        const b = body.bones[i],
          parent = body.bones.indexOf(b.parent as typeof b)
        return [
          name,
          {
            target: b.name,
            world: world[i],
            parentWorld: world[parent] ?? new Q(),
            // The hand opens differently for each fitted identity.
            offset: parent >= 0 ? body.joints[i].clone().sub(body.joints[parent]) : undefined,
          },
        ]
      }),
    ),
    restHip: body.joints[0].clone(),
    parentInverse: new Matrix4(),
  }
}

// Measure the dressed shoe after the one authored pitch, per identity.
// The heel tip and forefoot are independent patches on the same rigid last.
function soles(pack: Pack, rest: Float32Array, body: Body, pitch: number, mesh: SkinnedMesh) {
  const patches: { i: number; k: number; patch: number; y: number; z: number }[] = []
  const min = [
    [Infinity, Infinity],
    [Infinity, Infinity],
  ]
  const q = turn(pitch, 0, 0),
    d = new V()
  for (const [mat, offset, count] of pack.h.ranges) {
    if (!(pitch ? ['patent', 'insole', 'shoeMetal'] : ['leather']).includes(mat)) continue
    for (const i of new Set(pack.triangles.subarray(offset, offset + count))) {
      if (pack.positions[i * 3 + 1] > 0.28) continue
      const k = pack.positions[i * 3] > 0 ? 0 : 1
      d.fromArray(rest, i * 3)
        .sub(body.joints[k ? 58 : 62])
        .applyQuaternion(q)
      const patch = d.z < 0.035 ? 0 : 1
      min[k][patch] = Math.min(min[k][patch], d.y)
      patches.push({ i, k, patch, y: d.y, z: d.z })
    }
  }
  if (min.flat().some((x) => !Number.isFinite(x))) throw Error('鞋底标定缺少接触面')
  // Level the fitted heel tip and outsole at the lowest measured point.
  // Move only the sole material in the inverse shoe frame, not the ankle.
  const support = min.map((pair) => Math.min(...pair))
  if (pitch) {
    const pos = mesh.geometry.getAttribute('position')
    const up = new V(0, 1, 0).applyQuaternion(q.clone().invert())
    for (const point of patches) {
      const { i, k, patch, y } = point
      const delta = support[k] - min[k][patch]
      const lift = delta * (1 - ease(y - min[k][patch], 0.003, 0.027))
      d.fromArray(rest, i * 3).addScaledVector(up, lift)
      point.y += lift
      pos.setXYZ(i, d.x, d.y, d.z)
    }
  }
  return { sole: support.map((h) => -h), soleLift: soleProfile(patches) }
}

export function realPoise(pack: Pack, mesh: SkinnedMesh, body: Body, ctx: ActorContext) {
  const { bones } = body
  const nodes = new Map(bones.slice(0, 64).map((b, i) => [b.name, i]))
  const originals = new Map<string, StandardMotion>()
  const clips = new Map<string, Clip>()
  const hem = lapDrape(mesh, pack)
  let basis: HumanoidBasis, player: ReturnType<typeof posePlayer>
  let current: MotionFrame | null = null,
    report: MotionReport | undefined
  let lapAllowance = 0,
    walkClearance = 0
  let depth = 0,
    generation = 0
  const task = taskStride(caps.gaits, (id) => {
    void prepare([id], ctx.signal).catch((e) => {
      if (!ctx.signal.aborted) ctx.error(String(e))
    })
  })
  function adapt(id: string, src: StandardMotion) {
    const clip = retarget(src, basis)
    return catalog.clips.find((c) => c.id === id)?.root === 'navigation'
      ? closeWalkingCycle(clip)
      : clip
  }
  async function loadClip(id: string) {
    const motion = await loadStandardClip(id)
    if (!ctx.signal.aborted) originals.set(id, motion)
    return adapt(id, motion)
  }
  async function prepare(ids: readonly string[], signal: AbortSignal) {
    return player.prepare(ids, signal)
  }
  function fit(rest: Float32Array, evening: boolean) {
    generation++
    const bind = new Map<Object3D, Matrix4>()
    bones.slice(0, 64).forEach((b, i) => bind.set(b, new Matrix4().setPosition(body.joints[i])))
    const r = rigSpace(mesh, bind)
    basis = calibration(body)
    clips.clear()
    originals.forEach((m, id) => clips.set(id, adapt(id, m)))
    const chain = (a: number, b: number, c: number, d: number): Chain => [
      bones[a],
      bones[b],
      bones[c],
      bones[d],
    ]
    const legs = [chain(60, 61, 62, 63), chain(56, 57, 58, 59)]
    const arms = [chain(33, 34, 35, 44), chain(9, 10, 11, 20)]
    const pitch = evening ? pumpPitch : 0,
      { sole, soleLift } = soles(pack, rest, body, pitch, mesh)
    const mid = arms[0][3]
    const fraction = 0.55
    const height = body.joints[0].y
    const profile: RigBinding = {
      model: mesh,
      r,
      arms,
      legs,
      pelvis: bones[0],
      spine: bones.slice(1, 6),
      bone: (name) => bones[nodes.get(name)!],
      allows: (mask, name) => maskAllows(mask, mapping[role.get(nodes.get(name)!)!] ?? ''),
      surface: {
        finger: (hand, name) => hand.children.find((b) => b.name.endsWith('_' + name + '_1'))!,
        palmAlong: fraction,
        get walkClearance() {
          return walkClearance
        },
        armReach: r.rest(mid).distanceTo(r.rest(arms[0][2])) * fraction,
        // Leave the side seam clear when the near hand reaches the far knee.
        get elbowOut() {
          return lapAllowance ? 1.18 : 0.51
        },
        wristSpread: 0.138,
        handLift: 0.844,
        get kneeRadius() {
          return 0.0537 + lapAllowance
        },
        glovePad: 0.016,
        // Palm-down on a curved knee: the raised knuckles, rather than the
        // centre of the metacarpals, support the other hand.
        back: 0.0215,
        overlap: [0.011, -0.003, -0.013],
      },
      clips,
      loadClip,
      sole,
      soleLift,
      shoe: { pitch, toe: turn(-pitch, 0, 0), toeOut: 0.073, stanceZ: 0.131, kneeLift: 0.32 },
      standingY: height + sole[0] - body.joints[62].y - 0.012,
      seatHeight: 0.103,
      seatInset: -0.024,
      sitProgress: (f, hp) =>
        f.phase === 'descent' || f.phase === 'rise'
          ? Math.max(0, Math.min(1, (0.942 - hp.y / height) / 0.361))
          : 1,
      onSeated: (_f, d) => {
        depth = d
      },
    }
    player = posePlayer(profile)
    hem.fit(rest, evening)
  }
  function apply(clearance = 0) {
    walkClearance = clearance
    depth = 0
    const frame = current ?? task.frame(player.clipDuration(task.id))
    report = frame ? player.apply(frame) : undefined
  }
  return {
    caps,
    fit,
    apply,
    prepare,
    report: () => report,
    walking: () => current?.phase === 'approach',
    setMotion(frame: MotionFrame | null) {
      current = frame
    },
    travel: task.advance,
    drape: () => hem.update(depth, current),
    garmentPose: () => ({ depth, frame: current }),
    lapAllowance(mm: number) {
      lapAllowance = mm * 0.001
    },
    diagnostics: () => ({
      generation,
      clips: [...clips.keys()],
      phase: current?.phase,
      grip: false,
      heelPitch: hem.evening() ? pumpPitch : 0,
    }),
  }
}
