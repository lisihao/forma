import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { mountedPilot } from '../plugins/actor-anime-code/fixture'
import { loadRig, animateRig } from '../plugins/actor-vrm/rig'
import { GnmActor, restPose } from '../src/spatial/gnm'
import type { ActorGrip } from '../src/plugins/types'
import { gripStep, solveGrip } from '../src/plugins/arm-ik'
import { glove, fingerJoints, checkWrap, checkWrist, wristAngle, cupSection } from './pilot-hand'

const grip = (position: THREE.Vector3): ActorGrip => ({
  phase: 'grasp',
  weight: 1,
  closure: 1,
  position,
  normal: new THREE.Vector3(0, 0, 1),
  approach: new THREE.Vector3(0, 0, -1),
  rotation: new THREE.Quaternion(),
  kind: 'handle',
  anchorId: 'test',
  objectCenter: position.clone(),
})
const cue = (g: ActorGrip) => ({
  id: 'grip',
  intent: 'manipulate' as const,
  startedAt: 0,
  durationMs: 10000,
  grip: () => g,
  target: () => g.position,
})

test('anime hand follows reachable world-space targets with rigid bone lengths', async () => {
  const root = new THREE.Group()
  const body = await mountedPilot(root)
  root.updateMatrixWorld(true)
  const shoulder = body.mesh.skeleton.getBoneByName('upperarm_r')!
  const elbow = body.mesh.skeleton.getBoneByName('lowerarm_r')!
  const wrist = body.mesh.skeleton.getBoneByName('hand_r')!
  const lengths = [
    shoulder
      .getWorldPosition(new THREE.Vector3())
      .distanceTo(elbow.getWorldPosition(new THREE.Vector3())),
    elbow.getWorldPosition(new THREE.Vector3()).distanceTo(wrist.getWorldPosition(new THREE.Vector3())),
  ]
  const target = shoulder
    .getWorldPosition(new THREE.Vector3())
    .add(new THREE.Vector3(-0.16, -0.26, 0.23))
  const g = grip(target.clone())
  body.perform(cue(g))
  for (const x of [0, 0.025, 0.05]) {
    g.position.x = target.x + x
    body.pose(1)
    const diag = body.diagnostics().grip
    const error = new THREE.Vector3().fromArray(diag.palm).distanceTo(g.position)
    checkWrist(root, body.actor, g)
    assert.ok(error < 0.005, `palm error ${error}`)
    assert.ok(
      Math.abs(
        shoulder
          .getWorldPosition(new THREE.Vector3())
          .distanceTo(elbow.getWorldPosition(new THREE.Vector3())) - lengths[0],
      ) < 1e-6,
    )
    assert.ok(
      Math.abs(
        elbow
          .getWorldPosition(new THREE.Vector3())
          .distanceTo(wrist.getWorldPosition(new THREE.Vector3())) - lengths[1],
      ) < 1e-6,
    )
  }
  const indexTip = body.mesh.skeleton.getBoneByName('index_04_leaf_r')!
  const fingerDistance = () =>
    indexTip
      .getWorldPosition(new THREE.Vector3())
      .distanceTo(new THREE.Vector3().fromArray(body.diagnostics().grip.palm))
  g.closure = 0
  body.pose(1)
  const digits = body.mesh.skeleton.bones.filter((b) =>
    /^(index|middle|ring|pinky|thumb)_0[1-3]_r$/.test(b.name),
  )
  assert.equal(digits.length, 15)
  const opened = digits.map((b) => b.quaternion.clone())
  const open = fingerDistance()
  g.closure = 1
  body.pose(1)
  for (const [i, bone] of digits.entries())
    assert.ok(opened[i].angleTo(bone.quaternion) > 0.005, bone.name)
  assert.ok(fingerDistance() < open, 'finger tip should curl toward the real palm')
  body.dispose()
})

test('VRM and GNM use real skeleton hand positions', async () => {
  const bytes = readFileSync(new URL('../public/plugins/actor-vrm/atelier.vrm', import.meta.url))
  const model = await loadRig(new Uint8Array(bytes).buffer)
  const rig = animateRig(model, { center: new THREE.Vector3(), radius: 2 })
  const shoulder = rig.shoulder()!
  const g = grip(shoulder.clone().add(new THREE.Vector3(-0.16, -0.25, 0.2)))
  rig.perform(cue(g))
  rig.tick(1)
  const palm = rig.diagnostics().grip!.palm
  assert.ok(new THREE.Vector3().fromArray(palm).distanceTo(g.position) < 0.04)
  rig.perform(null)
  rig.tick(2)
  const feet = rig.diagnostics().feet
  const bones = ['rightUpperArm', 'rightLowerArm', 'rightHand'].map((name) =>
    model.humanoid.getNormalizedBoneNode(name as 'rightUpperArm' | 'rightLowerArm' | 'rightHand')!,
  )
  const world = (node: THREE.Object3D) => node.getWorldPosition(new THREE.Vector3())
  const armLengths = [
    world(bones[0]).distanceTo(world(bones[1])),
    world(bones[1]).distanceTo(world(bones[2])),
  ]
  g.stance = 'front'
  rig.perform(cue(g))
  rig.tick(3)
  const crouched = rig.diagnostics().feet
  for (let i = 0; i < 2; i++) assert.ok(Math.abs(feet[i]![1] - crouched[i]![1]) < 0.005)
  assert.ok(Math.abs(world(bones[0]).distanceTo(world(bones[1])) - armLengths[0]) < 1e-6)
  assert.ok(Math.abs(world(bones[1]).distanceTo(world(bones[2])) - armLengths[1]) < 1e-6)
  rig.dispose()
  const raw = readFileSync(new URL('../public/guide/lin.fgm', import.meta.url))
  const actor = new GnmActor(new Uint8Array(raw).buffer)
  const pose = restPose({ x: 0, z: 0 })
  const rest = actor.pose(pose).grip!
  pose.grip = { position: new THREE.Vector3(-0.25, 1.05, 0.2), weight: 1, closure: 1 }
  const contact = actor.pose(pose)
  const held = contact.grip!
  const distance = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
    Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
  assert.ok(Math.abs(distance(rest.shoulder, rest.elbow) - distance(held.shoulder, held.elbow)) < 1e-6)
  assert.ok(Math.abs(distance(rest.elbow, rest.wrist) - distance(held.elbow, held.wrist)) < 1e-6)
  const p = held.palm
  assert.ok(new THREE.Vector3(p.x, p.y, p.z).distanceTo(new THREE.Vector3(-0.25, 1.05, -0.2)) < 0.04)
})

test('station shifts toward a distant anchor without crossing the padded obstacle', () => {
  const g = grip(new THREE.Vector3(1, 1.1, 0))
  g.obstacle = { center: new THREE.Vector3(1.15, 0.5, 0), size: new THREE.Vector3(0.6, 1, 1) }
  const base = new THREE.Vector3(-1.3, 0, 0)
  const shoulder = new THREE.Vector3(-1.3, 1.35, 0)
  const step = gripStep(base, shoulder, g)
  assert.ok(step.x > 1)
  assert.ok(base.x + step.x <= 1.15 - 0.3 - 0.23 + 1e-9)
  g.weight = 0
  assert.equal(gripStep(base, shoulder, g).length(), 0)
})

test('front station crosses in front of the open-door sweep and returns to its base', () => {
  const base = new THREE.Vector3(2.05, 0, 3.04)
  const shoulder = new THREE.Vector3(2.2, 1.3, 3.04)
  const g = grip(new THREE.Vector3(3.83, 0.93, 2.68))
  g.stance = 'front'
  g.anchorId = 'pull'
  g.obstacle = {
    center: new THREE.Vector3(3.83, 0.96, 2.49),
    size: new THREE.Vector3(0.5, 0.28, 0.402),
  }
  g.weight = 0.5
  const halfway = base.clone().add(gripStep(base, shoulder, g))
  assert.ok(halfway.z >= 2.62 + 0.9 - 1e-9)
  g.weight = 1
  const destination = base.clone().add(gripStep(base, shoulder, g))
  assert.ok(destination.z >= 2.62 + 0.34 - 1e-9)
  g.weight = 0
  assert.equal(gripStep(base, shoulder, g).length(), 0)
})

test('cup station stays to the right of the supplied open door', () => {
  const base = new THREE.Vector3(2.05, 0, 3.04)
  const shoulder = new THREE.Vector3(2.25, 1.3, 3.04)
  const g = grip(new THREE.Vector3(2.8236, 0.98586, 2.6562))
  g.stance = 'front'
  g.kind = 'carry'
  g.door = {
    from: new THREE.Vector3(2.522, 1.05, 2.768),
    to: new THREE.Vector3(2.386, 1.05, 3.26),
    thickness: 0.018,
  }
  const end = base.clone().add(gripStep(base, shoulder, g))
  const dx = g.door.to.x - g.door.from.x,
    dz = g.door.to.z - g.door.from.z
  const length = Math.hypot(dx, dz)
  const signed = ((end.x - g.door.from.x) * dz - (end.z - g.door.from.z) * dx) / length
  assert.ok(signed >= 0.29 + g.door.thickness / 2 - 1e-9)
})

test('an infeasible palm direction is clamped without stretching the wrist', async (t) => {
  const b = await mountedPilot()
  t.after(b.dispose)
  const at = (name: string) => b.mesh.skeleton.getBoneByName(name)!
  const upper = at('upperarm_r'),
    lower = at('lowerarm_r'),
    hand = at('hand_r')
  const world = (bone: THREE.Bone) => bone.getWorldPosition(new THREE.Vector3())
  const forward = hand
    .worldToLocal(
      world(at('index_01_r'))
        .add(world(at('middle_01_r')))
        .add(world(at('ring_01_r')))
        .divideScalar(3),
    )
    .normalize()
  const length = world(hand).distanceTo(world(lower))
  const g = grip(world(upper).add(new THREE.Vector3(0, 0, -0.45)))
  // Forward is deliberately opposed to the required forearm direction.
  const ok = solveGrip(
    upper,
    lower,
    hand,
    new THREE.Vector3(),
    g,
    new THREE.Vector3(0, -1, 0),
    forward.clone().negate(),
    undefined,
    forward,
    { forward, limit: THREE.MathUtils.degToRad(48) },
  )
  assert.equal(ok, false)
  assert.ok(Math.abs(wristAngle(b.root) - 48) < 0.001)
  assert.ok(Math.abs(world(hand).distanceTo(world(lower)) - length) < 1e-7)
})

test('the deformed palm, thumb and fingertips surround both rods without protruding through the panel', async () => {
  const root = new THREE.Group()
  const body = await mountedPilot(root)
  try {
    const mesh = body.mesh
    root.updateMatrixWorld(true)
    const target = mesh.skeleton
      .getBoneByName('upperarm_r')!
      .getWorldPosition(new THREE.Vector3())
      .add(new THREE.Vector3(-0.15, -0.21, 0.24))
    const g = grip(target)
    const { groups, sample, checkTube } = glove(mesh)
    for (const id of ['door', 'pull']) {
      g.anchorId = id
      g.rotation.setFromAxisAngle(
        new THREE.Vector3(0, -1, 0),
        id === 'door' ? THREE.MathUtils.degToRad(105) : 0,
      )
      g.normal.set(0, 0, 1).applyQuaternion(g.rotation)
      body.perform(cue(g))
      const inverse = g.rotation.clone().invert()
      const end = id === 'door' ? new THREE.Vector3(0, 0.103, 0) : new THREE.Vector3(0.072, 0, 0)
      const axis = new THREE.Line3(end.clone().negate(), end)
      for (let step = 0; step <= 20; step++) {
        g.closure = step / 20
        body.pose(1)
        root.updateMatrixWorld(true)
        sample()
        checkWrist(root, body.actor, g)
        if (g.closure === 1) checkWrap(mesh, g)
        checkTube([axis], id === 'door' ? 0.009 : 0.008, target, inverse, g.closure === 1)
        for (const [part, indices] of groups) {
          let minZ = Infinity,
            maxZ = -Infinity
          for (const index of indices) {
            const p = mesh
              .localToWorld(mesh.getVertexPosition(index, new THREE.Vector3()))
              .sub(target)
              .applyQuaternion(inverse)
            minZ = Math.min(minZ, p.z)
            maxZ = Math.max(maxZ, p.z)
          }
          // 8–9 mm radii. Check the actual skin on both sides of the rod.
          assert.ok(minZ > -0.041, part + ' crossed the panel')
          if (g.closure < 1) continue
          if (part === 'palm') assert.ok(maxZ > 0.021)
          else assert.ok(minZ < -0.016, part + ' did not curl around the rod')
        }
      }
    }
  } finally {
    body.dispose()
  }
})

test('skinned digits wrap the actual curved kettle loop and pinch opposite sides of the cup wall', async () => {
  const { publicHub } = await import('../tools/world-compiler')
  const { createLibrary } = await import('../plugins/forge-sculta/artifact')
  const library = createLibrary()
  const root = new THREE.Group()
  const body = await mountedPilot(root)
  const { mesh } = body
  const { groups, sample: checkSkin, checkTube } = glove(mesh)
  try {
    root.updateMatrixWorld(true)
    const target = mesh.skeleton
      .getBoneByName('upperarm_r')!
      .getWorldPosition(new THREE.Vector3())
      .add(new THREE.Vector3(-0.15, -0.21, 0.24))
    for (const name of ['mist-teapot@1', 'mist-teapot@2', 'porcelain-cup@1']) {
      const asset = await publicHub.fetch('asset://forma/' + name)
      const anchor = asset.articulation!.anchors![0]
      const isCup = anchor.kind === 'carry'
      const { asset: model } = await library.inspect(String(asset.widget!.config!.design))
      const bounds = model.source.bounds
      const scale = asset.size![0] / (bounds.max[0] - bounds.min[0])
      const axis: THREE.Vector3[] = []
      let radius = 0
      if (!isCup) {
        const { positions } = model.parts.find((p) => p.name === 'handle')!.primitives[0]
        // The outer Z meridian of each ring gives its centre on the X/Y plane.
        radius = new THREE.Box3().setFromArray(positions).max.z
        for (let i = 0; i < positions.length; i += 3) {
          if (positions[i + 2] !== radius) continue
          const point = new THREE.Vector3(positions[i], positions[i + 1], 0).multiplyScalar(scale)
          if (!axis.some((v) => v.equals(point))) axis.push(point)
        }
        assert.ok(axis.length >= 10)
        assert.ok(axis.some((v) => v.distanceTo(new THREE.Vector3(...anchor.position)) < 0.00001))
      }
      const lines = axis.slice(1).map((end, i) => new THREE.Line3(axis[i], end))
      const g = grip(target)
      g.kind = isCup ? 'carry' : 'handle'
      g.anchorId = anchor.id
      if (!isCup) g.rotation.setFromEuler(new THREE.Euler(0, -1.04, -0.73, 'YXZ'))
      g.normal.fromArray(anchor.normal!).applyQuaternion(g.rotation)
      g.approach.fromArray(anchor.approach!).applyQuaternion(g.rotation)
      g.objectCenter.sub(new THREE.Vector3(...anchor.position).applyQuaternion(g.rotation))
      body.perform(cue(g))
      const inverse = g.rotation.clone().invert()
      for (let sample = 0; sample <= 20; sample++) {
        const closure = sample / 20
        g.closure = closure
        body.pose(1)
        root.updateMatrixWorld(true)
        checkSkin()
        checkWrist(root, body.actor, g)
        if (!isCup) checkTube(lines, radius * scale, g.objectCenter, inverse, closure === 1)
        if (closure === 1 && name === 'mist-teapot@2') checkWrap(mesh, g)
        if (closure === 1 && isCup) {
          const tips = fingerJoints(mesh).map((row) => row[3].clone().sub(g.objectCenter))
          let previous = Infinity
          for (const [mcp, pip, dip, tip] of fingerJoints(mesh).slice(0, 4)) {
            const middle = dip.clone().sub(pip)
            const bend = THREE.MathUtils.radToDeg(pip.clone().sub(mcp).angleTo(middle))
            const end = THREE.MathUtils.radToDeg(middle.angleTo(tip.clone().sub(dip)))
            assert.ok(
              bend > 30 && bend < 90 && end > 12 && end < 60,
              'cup finger curvature ' + [bend, end],
            )
          }
          for (const tip of tips.slice(0, 4)) {
            const azimuth = Math.atan2(tip.z, tip.x)
            assert.ok(azimuth < previous - 0.05, 'finger tips crossed on the rim')
            assert.ok(tip.y < 0.069 && Math.hypot(tip.x, tip.z) < 0.08)
            previous = azimuth
          }
          assert.ok(Math.hypot(tips[4].x, tips[4].z) > 0.083, 'thumb belongs outside the cup')
        }
        const gaps = new Map<string, number>()
        for (const [bone, indices] of groups)
          for (const i of indices) {
            const p = mesh
              .localToWorld(mesh.getVertexPosition(i, new THREE.Vector3()))
              .sub(g.objectCenter)
              .applyQuaternion(inverse)
            let gap: number
            if (isCup) {
              // Porcelain cross section, in the source's millimetres. The
              // thumb belongs outside, the fingers inside, the palm above.
              const { unit, h, r, inner, outer } = cupSection(p)
              const side = bone === 'thumb' ? r - outer : inner - r
              gap = (bone === 'palm' ? h - 42 : Math.max(side, h - 42)) * unit
            } else {
              if (name === 'mist-teapot@2' && p.y > 0.004 && p.y < 0.088)
                assert.ok(Math.hypot(p.x, p.z) > 0.065, 'glove crossed the pot body')
              const distances = lines.map((line) =>
                line.closestPointToPoint(p, true, new THREE.Vector3()).distanceTo(p),
              )
              gap = Math.min(...distances) - radius * scale
            }
            gaps.set(bone, Math.min(gap, gaps.get(bone) ?? Infinity))
          }
        assert.equal(gaps.size, 6)
        for (const [part, gap] of gaps) {
          assert.ok(gap >= 0, name + ' crossed by ' + part + ' at closure ' + closure)
          if (closure === 1 && isCup && part !== 'palm')
            assert.ok(gap < 0.0015, name + ' lost contact with ' + part + ': ' + gap)
        }
      }
      body.perform(null)
    }
  } finally {
    body.dispose()
  }
})
