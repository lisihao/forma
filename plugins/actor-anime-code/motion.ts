import type { MotionFrame, MotionReport } from '../../src/motion/contracts'
import * as THREE from 'three'
import { easeIn, expressionAt } from '../../src/plugins/actor-expression'
import { activePerformance, targetAngles } from '../../src/plugins/actor-pose'
import { gripStep, twoBonePoints, validGrip } from '../../src/plugins/arm-ik'
import type { ActorGrip, ActorPerformance, ActorTouch } from '../../src/plugins/types'
import { createHand } from './hand'
import { Knees } from './knees'
import { pilotSprings } from './springs'

const V = THREE.Vector3,
  Q = THREE.Quaternion
const world = (b: THREE.Object3D) => b.getWorldPosition(new V())
function orient(b: THREE.Object3D, q: THREE.Quaternion) {
  b.quaternion.copy(b.parent!.getWorldQuaternion(new Q()).invert().multiply(q))
  b.updateWorldMatrix(true, true)
}
function aim(b: THREE.Object3D, child: THREE.Object3D, point: THREE.Vector3) {
  const origin = world(b)
  const delta = new Q().setFromUnitVectors(
    world(child).sub(origin).normalize(),
    point.clone().sub(origin).normalize(),
  )
  orient(b, delta.multiply(b.getWorldQuaternion(new Q())))
}

// Place from a fixed standing shoulder. Feeding back the previous frame's
// breathing or lean here makes a stationary handle move the whole actor.
function step(root: THREE.Group, shoulder: THREE.Vector3, grip: ActorGrip) {
  const base = world(root)
  const serving =
    grip.stance === 'rear' ? easeIn(0, 1.04, Math.abs(Math.atan2(grip.normal.z, -grip.normal.x))) : 0
  if (grip.stance) {
    const dir =
      grip.stance === 'front' && grip.anchorId === 'door'
        ? grip.normal.clone().negate()
        : grip.position.clone().sub(base)
    if (root.parent) dir.applyQuaternion(root.parent.getWorldQuaternion(new Q()).invert())
    const angle =
      grip.kind === 'carry'
        ? Math.PI
        : grip.anchorId === 'pull'
          ? 2.92
          : THREE.MathUtils.lerp(Math.atan2(dir.x, dir.z), 0, serving)
    const turn = angle - root.rotation.y
    root.rotation.y +=
      Math.atan2(Math.sin(turn), Math.cos(turn)) * THREE.MathUtils.clamp(grip.weight, 0, 1)
  }
  const origin = root.localToWorld(shoulder.clone())
  const offset = gripStep(base, origin, grip, 0.405)
  const contact = easeIn(0.35, 0.93, grip.weight)
  if (grip.stance === 'front') {
    if (grip.anchorId === 'door') {
      // Stand to the hinge side of the handle, with the elbow below it.
      const along = new V(1, 0, 0).applyQuaternion(grip.rotation)
      offset.addScaledVector(along, -0.21 * contact)
    } else if (grip.kind === 'carry') {
      // Keep the right elbow clear of the forelocks and tuck the free arm below.
      offset.x -= 0.09 * contact
      offset.z += 0.04 * contact
    } else if (grip.anchorId === 'pull') {
      offset.x -= 0.12 * contact
    }
  } else if (!grip.stance && !grip.obstacle && grip.anchorId !== 'handle') {
    // For a free-standing prop there is no prescribed side of the desk.
    // Approach a vertical bar from its outward, non-hinge side.
    const n = grip.normal.clone().setY(0).normalize()
    const across = new V(n.z, 0, -n.x)
    const place = grip.position.clone().sub(origin).setY(0).addScaledVector(n, 0.21)
    if (grip.kind === 'handle') place.addScaledVector(across, grip.anchorId === 'pull' ? -0.08 : -0.18)
    offset.lerp(place, contact)
  } else if (grip.stance === 'rear') {
    // As the spout turns toward the cup, follow the lifted kettle with
    // a lateral step. Keep the elbow outside the rib cage through the pour.
    const small = grip.anchorId === 'loop'
    if (small) offset.z -= 0.03 * contact * (1 - serving)
    offset.x = THREE.MathUtils.lerp(
      offset.x,
      grip.position.x - base.x + (small ? 0.25 : 0.22),
      serving * contact,
    )
    offset.z = THREE.MathUtils.lerp(
      offset.z,
      Math.min(offset.z, grip.position.z - base.z - (small ? 0.425 : 0.415)),
      serving * contact,
    )
  }
  base.add(offset)
  root.position.copy(root.parent ? root.parent.worldToLocal(base) : base)
}

export function choreography(
  model: THREE.Group,
  mixer: THREE.AnimationMixer,
  clips: THREE.AnimationClip[],
) {
  const joint = (name: string) => {
    const node = model.getObjectByName(name)
    if (!(node instanceof THREE.Bone)) throw Error('角色缺少骨骼 ' + name)
    return node
  }
  const action = (name: string) => {
    const clip = clips.find((c) => c.name === name)
    if (!clip) throw Error('角色缺少动画 ' + name)
    return mixer.clipAction(clip).play()
  }
  const knees = new Knees(model),
    springs = pilotSprings(model),
    hand = createHand(model)
  const hips = joint('pelvis'),
    back = joint('spine_01'),
    chest = joint('spine_03')
  const neck = joint('neck_01'),
    head = joint('Head'),
    freeArm = joint('upperarm_l')
  const legs = ['l', 'r'].map((s) => ({
    thigh: joint('thigh_' + s),
    calf: joint('calf_' + s),
    foot: joint('foot_' + s),
  }))
  const eye = head.worldToLocal(new V(0, 1.534, 0.01))
  const eyePosition = () => head.localToWorld(eye.clone())
  const idle = action('Idle_Loop'),
    walk = action('Walk_Loop')
  walk.setEffectiveWeight(0)
  mixer.update(0)
  model.updateMatrixWorld(true)
  const shoulder = world(joint('upperarm_r'))
  // The authored frozen idle sits fractionally below the flat boot bind.
  // Calibrate the base once in model metres, before any masked overlay.
  const boots = (model.getObjectByName('Legs') as THREE.SkinnedMesh).skeleton
  const offset = Math.max(
    0,
    ...legs.map(({ foot }) => {
      const bind = boots.boneInverses[boots.bones.indexOf(foot)].clone().invert()
      return new V().setFromMatrixPosition(bind).y - model.worldToLocal(world(foot)).y
    }),
  )
  const idleLift = new V(0, offset, 0)
    .applyQuaternion(model.getWorldQuaternion(new Q()))
    .applyQuaternion(hips.parent!.getWorldQuaternion(new Q()).invert())
  // PropertyMixer skips writes for unchanged keys. Restore the pre-IK pose
  // before it runs, including the 15 finger tracks and pelvis translation.
  const animated = [
    ...new Map(clips.flatMap((c) => c.tracks.map((t) => [t.name, t] as const))).values(),
  ]
    .filter((t) => t.name.endsWith('.quaternion'))
    .map((t) => {
      const bone = joint(t.name.split('.')[0])
      return { bone, rotation: bone.quaternion.clone() }
    })
  const gripRest = animated
    .filter(({ bone }) => /^(index|middle|ring|pinky|thumb)_0[1-3]_r$/.test(bone.name))
    .map(({ bone }) => ({ bone, rotation: bone.quaternion.clone() }))
  const hipBase = hips.position.clone()
  let previous: number | undefined, lastPosition: THREE.Vector3 | undefined
  let expression: ReturnType<typeof expressionAt> | undefined
  let point = 0,
    yaw = 0,
    pitch = 0
  const gaze = new THREE.Vector2()

  function stoop(root: THREE.Group, drop: number) {
    if (drop <= 0) return
    const feet = legs.map(({ foot }) => ({
      at: world(foot),
      rotation: foot.getWorldQuaternion(new Q()),
    }))
    hips.position.copy(hips.parent!.worldToLocal(world(hips).add(new V(0, -drop, 0))))
    const pole = root.getWorldDirection(new V())
    legs.forEach(({ thigh, calf, foot }, i) => {
      const a = world(thigh),
        b = world(calf)
      const solution = twoBonePoints(a, feet[i].at, pole, a.distanceTo(b), b.distanceTo(world(foot)))
      if (!solution) return
      aim(thigh, calf, solution.elbow)
      aim(calf, foot, feet[i].at)
      orient(foot, feet[i].rotation)
    })
  }

  let motion: MotionFrame | null = null,
    report: MotionReport | undefined
  let driver: ReturnType<typeof import('./poise').poise> | undefined
  async function prepareMotion(ids: readonly string[], s: AbortSignal) {
    const { poise } = await import('./poise')
    s.throwIfAborted()
    driver ??= poise(model)
    return driver.prepare(ids, s)
  }
  function pose(
    now: number,
    current: ActorPerformance | null,
    root: THREE.Group,
    walking = false,
    touch?: ActorTouch,
  ) {
    const cue = activePerformance(current, now)
    const elapsedFrame = previous === undefined || now <= previous ? 1 / 60 : now - previous
    // A fresh gesture may follow a long idle pause. During wind-down the
    // springs still need the real elapsed interval on a slow renderer.
    const dt = cue && elapsedFrame > 0.25 ? 1 / 60 : elapsedFrame
    previous = now
    const sample = cue?.intent === 'manipulate' ? cue.grip?.() : undefined
    const grip = validGrip(sample) ? sample : undefined
    const weight = THREE.MathUtils.clamp(grip?.weight ?? 0, 0, 1)
    if (grip) step(root, shoulder, grip)
    const location = world(root)
    // Ease out the walk before the hand enters the grip. A long full-speed
    // passing stride also puts the boot through the trailing coat.
    // The model's short counterstep is only for a grip transfer. Normal
    // locomotion uses the same distance-sampled FPM clip as the director.
    const stride =
      !walking && grip && lastPosition
        ? Math.min(0.42, location.distanceTo(lastPosition) / (dt * 1.45)) *
          (1 - easeIn(0.53, 0.76, weight))
        : 0
    lastPosition = location
    const elapsed = cue ? now - cue.startedAt : 0
    // Keep the mannequin's own Idle and Walk. The idle's later independent
    // look-around must not override an authored gaze or keep requesting frames.
    for (const { bone, rotation } of animated) bone.quaternion.copy(rotation)
    hips.position.copy(hipBase)
    idle.setEffectiveWeight(1 - stride)
    walk.setEffectiveWeight(stride)
    idle.time = cue ? 0.53 * (1 - Math.cos(elapsed * 1.6)) : 0
    walk.time = elapsed % walk.getClip().duration
    mixer.update(0)
    for (const { bone, rotation } of animated) rotation.copy(bone.quaternion)
    hipBase.copy(hips.position)
    if (!cue && !stride && !touch && (!motion || motion.phase === 'standing'))
      hips.position.add(idleLift)
    root.updateWorldMatrix(true, true)

    report = motion && driver && !grip && !touch ? driver.apply(motion) : undefined
    const target = touch?.target ?? cue?.target?.()
    const angles = targetAngles(root, () => target, root.localToWorld(new V(0, 1.5, 0)))
    const remaining = grip
      ? grip.phase === 'release'
        ? weight + 0.14
        : Infinity
      : cue
        ? (cue.durationMs ?? 2400) / 1000 - elapsed
        : 0
    const glance = easeIn(0, 0.19, elapsed) * easeIn(0.14, 0.61, remaining)
    const turn = easeIn(0.023, 0.54, elapsed) * easeIn(0.155, 0.76, remaining)
    const lean = grip?.stance === 'rear' ? 0.36 : grip?.kind === 'carry' ? 0.33 : 0.25
    if (grip && !grip.stance && grip.anchorId !== 'handle') {
      stoop(
        root,
        THREE.MathUtils.clamp(1.18 - root.worldToLocal(grip.position.clone()).y, 0, 0.14) * weight,
      )
    }
    const twist =
      grip?.stance === 'front'
        ? (grip.kind === 'carry' ? 0.3 : grip.anchorId === 'pull' ? 0.25 : 0) * weight
        : 0
    if (grip?.stance) {
      const drop =
        (grip.anchorId === 'door'
          ? 0.15
          : grip.anchorId === 'pull'
            ? 0.073
            : THREE.MathUtils.clamp(
                1.115 - grip.position.y,
                0,
                grip.anchorId === 'loop' ? 0.18 : 0.17,
              )) * weight
      stoop(root, drop)
      back.rotateX(lean * weight * 0.55)
      chest.rotateX(lean * weight * 0.45)
      if (grip.door) freeArm.rotateZ(-0.64 * weight)
      // Lead the reach with the right shoulder so the sleeve passes outside
      // the front locks. Let the neck compensate for this turn below.
      chest.rotateY(twist)
    }
    point =
      cue?.intent === 'point' && angles
        ? easeIn(0.295, 0.775, elapsed) * easeIn(0.18, 0.76, remaining)
        : 0
    if (touch && !grip) {
      const reach = THREE.MathUtils.clamp(touch.weight, 0, 1)
      stoop(root, 0.065 * reach)
      back.rotateX(0.13 * reach)
      chest.rotateX(0.09 * reach)
      point = reach
    }
    if (grip && weight) {
      for (const { bone, rotation } of gripRest) bone.quaternion.slerp(rotation, weight)
      const clearance =
        (grip.anchorId === 'door' ? 0.2 : grip.anchorId === 'pull' ? 0.09 : 0) *
        Math.sin(Math.PI * weight)
      // Stage the reaching hand beside the body until the feet are in
      // place. Extending straight at a distant target crosses the chest.
      const front = grip.stance === 'front'
      const armWeight = front ? easeIn(grip.kind === 'carry' ? 0.5 : 0.56, 0.98, weight) : weight
      const position = grip.position.clone()
      if (grip.stance === 'rear' && grip.anchorId === 'loop') {
        // Swing the cuff outside the waist. Finish the lateral movement
        // before contact so the thumb never sweeps through the handle.
        const side = new V(-0.15, 0, 0).applyQuaternion(root.getWorldQuaternion(new Q()))
        position.addScaledVector(side, Math.sin(Math.PI * weight) * (1 - easeIn(0.62, 0.84, weight)))
      }
      if (front) {
        // Unfold the elbow over several frames, following the same path on
        // withdrawal. Clear the 18 mm rail before the thumb swings sideways.
        const approach =
          1 - (grip.anchorId === 'door' ? easeIn(0.74, 0.94, weight) : easeIn(0.79, 0.965, weight))
        const side =
          grip.anchorId === 'door'
            ? new V(-0.2, 0, -0.21)
            : grip.kind === 'carry'
              ? new V(-0.21, 0, -0.25)
              : new V(-0.17, 0, -0.27)
        position.addScaledVector(side.applyQuaternion(root.getWorldQuaternion(new Q())), approach)
      }
      if (grip.kind === 'carry') {
        // Clear the lip before sliding the fingers into the cup. Align the
        // wrist during the descent, and lift vertically again after opening.
        const lift = 0.075 * easeIn(0.42, 0.86, weight) * (1 - easeIn(0.935, 1, weight))
        position.addScaledVector(grip.normal, lift * 0.115)
        position.y += lift
      } else position.addScaledVector(grip.normal, clearance)
      hand.solve({ ...grip, weight: armWeight, position })
    } else if (point && target) hand.point(target, point, !!touch)
    expression = cue ? expressionAt(cue, now) : undefined
    const nod = cue?.mood === 'happy' ? Math.sin(elapsed * 7.2) * Math.exp(-1.18 * elapsed) * 0.21 : 0
    yaw = (angles?.yaw ?? 0) * turn * 0.75 - twist
    pitch = (angles?.pitch ?? 0) * turn * 0.76 + nod * (expression?.weight ?? 0)
    if (touch) {
      yaw = (angles?.yaw ?? 0) * 0.78
      pitch = (angles?.pitch ?? 0) * (0.88 - point * 0.18)
    }
    const tilt = pitch - (grip?.stance ? lean * weight * 0.72 : 0)
    neck.rotateY(yaw * 0.32).rotateX(tilt * 0.3)
    head
      .rotateY(yaw * 0.68)
      .rotateX(tilt * 0.7)
      .rotateZ(0.055 * (expression?.browInnerUp ?? 0))
    gaze.set(
      THREE.MathUtils.clamp((angles?.yaw ?? 0) * (glance * 1.57 - turn * 0.91), -0.65, 0.65),
      THREE.MathUtils.clamp(-(angles?.pitch ?? 0) * (glance * 1.92 - turn * 0.86), -0.51, 0.51),
    )
    root.updateMatrixWorld(true)
    knees.update()
    const moving = springs.update(dt, !!cue)
    root.updateMatrixWorld(true)
    return moving
  }
  return {
    pose,
    prepareMotion,
    clipDuration: (id: string) => driver?.clipDuration(id),
    setMotion: (f: MotionFrame | null) => {
      motion = f
    },
    motionReport: () => report,
    eyePosition,
    fingertip: hand.fingertip,
    gaze,
    expression: () => expression,
    diagnostics() {
      const grip = hand.diagnostics()
      return {
        grip,
        finger: grip.finger,
        wrist: grip.wrist,
        point,
        yaw,
        pitch,
        gaze: gaze.toArray(),
        jawOpen: expression?.jawOpen ?? 0,
        mouthSmile: expression?.mouthSmile ?? 0,
        eyeBlink: expression?.eyeBlink ?? 0,
        brow: [
          expression?.browInnerUp ?? 0,
          expression?.browDown ?? 0,
          expression?.eyeWide ?? 0,
          expression?.eyeSquint ?? 0,
        ],
        ...springs.diagnostics(),
      }
    },
  }
}
