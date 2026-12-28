import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { dress } from '../plugins/actor-anime-code/index'
import { loadRig, animateRig } from '../plugins/actor-vrm/rig'
import { GnmActor, restPose } from '../src/spatial/gnm'
import type { ActorGrip } from '../src/plugins/types'
import { gripStep } from '../src/plugins/arm-ik'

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

test('anime hand follows reachable world-space targets with rigid bone lengths', () => {
  const root = new THREE.Group()
  const body = dress(root)
  root.updateMatrixWorld(true)
  const shoulder = body.mesh.skeleton.getBoneByName('RightShoulder')!
  const elbow = body.mesh.skeleton.getBoneByName('RightElbow')!
  const wrist = body.mesh.skeleton.getBoneByName('RightWrist')!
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
    assert.ok(error < 0.025, `palm error ${error}`)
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
  const indexTip = body.mesh.skeleton.getBoneByName('RightIndexTip')!
  const fingerDistance = () =>
    indexTip
      .localToWorld(new THREE.Vector3(0, -4.5, 0))
      .distanceTo(new THREE.Vector3().fromArray(body.diagnostics().grip.palm))
  g.closure = 0
  body.pose(1)
  const open = fingerDistance()
  g.closure = 1
  body.pose(1)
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

test('the deformed palm, thumb and fingertips surround both rods without protruding through the panel', () => {
  const root = new THREE.Group()
  const body = dress(root)
  try {
    const mesh = body.mesh
    root.updateMatrixWorld(true)
    const target = mesh.skeleton
      .getBoneByName('RightShoulder')!
      .getWorldPosition(new THREE.Vector3())
      .add(new THREE.Vector3(-0.15, -0.21, 0.24))
    const g = grip(target)
    const { skinIndex, skinWeight } = mesh.geometry.attributes
    const groups = new Map<string, number[]>()
    for (let i = 0; i < skinIndex.count; i++) {
      const bone =
        mesh.skeleton.bones[skinWeight.getX(i) > 0.5 ? skinIndex.getX(i) : skinIndex.getY(i)].name
      if (!['RightKnuckles', 'RightIndexTip', 'RightHand', 'RightThumb'].includes(bone)) continue
      if (!groups.has(bone)) groups.set(bone, [])
      groups.get(bone)!.push(i)
    }
    assert.equal(groups.size, 4)
    for (const id of ['door', 'pull']) {
      g.anchorId = id
      g.rotation.setFromAxisAngle(
        new THREE.Vector3(0, -1, 0),
        id === 'door' ? THREE.MathUtils.degToRad(105) : 0,
      )
      g.normal.set(0, 0, 1).applyQuaternion(g.rotation)
      body.perform(cue(g))
      body.pose(1)
      root.updateMatrixWorld(true)
      const inverse = g.rotation.clone().invert()
      for (const [part, indices] of groups) {
        let radial = Infinity
        let minZ = Infinity,
          maxZ = -Infinity
        for (const index of indices) {
          const p = mesh
            .localToWorld(mesh.getVertexPosition(index, new THREE.Vector3()))
            .sub(target)
            .applyQuaternion(inverse)
          radial = Math.min(radial, Math.hypot(id === 'door' ? p.x : p.y, p.z))
          minZ = Math.min(minZ, p.z)
          maxZ = Math.max(maxZ, p.z)
        }
        // 8–9 mm radii. Check the actual skin on both sides of the rod.
        assert.ok(radial >= 0.0075 && radial < 0.0105, id + ' ' + part + ' radial distance: ' + radial)
        assert.ok(minZ > -0.041, part + ' crossed the panel')
        if (part === 'RightHand') assert.ok(maxZ > 0.021)
        else assert.ok(minZ < -0.016, part + ' did not curl around the rod')
      }
    }
  } finally {
    body.dispose()
  }
})

test('skinned digits wrap the actual curved kettle loop and pinch opposite sides of the cup wall', async () => {
  const { gunzipSync } = await import('node:zlib')
  const { importGlb } = await import('../src/spatial/glb')
  const { publicHub } = await import('../tools/world-compiler')
  const models: string[] = JSON.parse(readFileSync('public/habitat/tea-models.json', 'utf8'))
  const { response } = JSON.parse(gunzipSync(Buffer.from(models[0].slice(3), 'base64')).toString())
  const parts = (await importGlb(Buffer.from(response.glb, 'base64'), { identityMode: 'file-only' }))
    .parts
  const bounds = new THREE.Box3()
  for (const part of parts)
    for (const primitive of part.primitives)
      bounds.union(new THREE.Box3().setFromArray(primitive.positions))
  const scale = 0.5 / (bounds.max.x - bounds.min.x)
  const { positions } = parts.find((p) => p.name === 'handle')!.primitives[0]
  // At the outer Z meridian of each swept ring, X and Y are the coordinates
  // of its centre. Recover the actual bent tube instead of assuming a rod.
  const radius = new THREE.Box3().setFromArray(positions).max.z
  const axis: THREE.Vector3[] = []
  for (let i = 0; i < positions.length; i += 3) {
    if (positions[i + 2] !== radius) continue
    const center = new THREE.Vector3(positions[i], positions[i + 1], 0).multiplyScalar(scale)
    if (!axis.some((point) => point.equals(center))) axis.push(center)
  }
  assert.equal(axis.length, 10)
  const lines = axis.slice(1).map((end, i) => new THREE.Line3(axis[i], end))
  const root = new THREE.Group()
  const body = dress(root)
  const { mesh } = body
  const { skinIndex, skinWeight } = mesh.geometry.attributes
  try {
    root.updateMatrixWorld(true)
    const target = mesh.skeleton
      .getBoneByName('RightShoulder')!
      .getWorldPosition(new THREE.Vector3())
      .add(new THREE.Vector3(-0.15, -0.21, 0.24))
    for (const name of ['mist-teapot', 'porcelain-cup']) {
      const asset = await publicHub.fetch('asset://forma/' + name + '@1')
      const anchor = asset.articulation!.anchors![0]
      const isCup = anchor.kind === 'carry'
      const g = grip(target)
      g.kind = isCup ? 'carry' : 'handle'
      g.anchorId = anchor.id
      if (!isCup) g.rotation.setFromEuler(new THREE.Euler(0, -1.04, -0.73, 'YXZ'))
      g.normal.fromArray(anchor.normal!).applyQuaternion(g.rotation)
      g.approach.fromArray(anchor.approach!).applyQuaternion(g.rotation)
      g.objectCenter.sub(new THREE.Vector3(...anchor.position).applyQuaternion(g.rotation))
      body.perform(cue(g))
      const inverse = g.rotation.clone().invert()
      for (const closure of [0, 0.5, 1]) {
        g.closure = closure
        body.pose(1)
        root.updateMatrixWorld(true)
        const gaps = new Map<string, number>()
        for (let i = 0; i < skinIndex.count; i++) {
          const j = skinWeight.getX(i) > 0.5 ? skinIndex.getX(i) : skinIndex.getY(i)
          const bone = mesh.skeleton.bones[j].name
          if (!/^Right(Thumb|Hand|Knuckles|IndexTip)$/.test(bone)) continue
          const p = mesh
            .localToWorld(mesh.getVertexPosition(i, new THREE.Vector3()))
            .sub(g.objectCenter)
            .applyQuaternion(inverse)
          let gap: number
          if (isCup) {
            // Porcelain cross section, in the source's millimetres. The
            // thumb belongs outside, the fingers inside, the palm above.
            const unit = 0.17 / 98
            const h = p.y / unit
            const r = Math.hypot(p.x, p.z) / unit
            const inner = Math.min(46, 45 + (h - 31) / 9, 42 + (h - 22) / 3, 37 + ((h - 15) * 5) / 7)
            const outer = Math.min(49, 48 + (h - 30) / 10, 45 + (h - 20) * 0.3)
            const side = bone === 'RightThumb' ? r - outer : inner - r
            gap = (bone === 'RightHand' ? h - 42 : Math.max(side, h - 42)) * unit
          } else {
            const distances = lines.map((line) =>
              line.closestPointToPoint(p, true, new THREE.Vector3()).distanceTo(p),
            )
            gap = Math.min(...distances) - radius * scale
          }
          gaps.set(bone, Math.min(gap, gaps.get(bone) ?? Infinity))
        }
        assert.equal(gaps.size, 4)
        for (const [part, gap] of gaps) {
          assert.ok(gap >= 0, name + ' crossed by ' + part + ' at closure ' + closure)
          if (closure === 1 && !(isCup && part === 'RightHand'))
            assert.ok(gap < 0.0015, name + ' lost contact with ' + part + ': ' + gap)
        }
      }
      body.perform(null)
    }
  } finally {
    body.dispose()
  }
})
