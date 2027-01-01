import assert from 'node:assert/strict'
import test from 'node:test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as THREE from 'three'
import { boneRole, loadRiggedGlb } from '../plugins/actor-vrm/rigged-glb'
import { inspectGlb } from '../src/spatial/embedded-glb'
import { prepareActor } from '../src/habitat/companion-source'
import { companionFiles } from '../src/habitat/companion-batch'

const { privateFixture } = await import(pathToFileURL(resolve('tools/humanoit/fixture.mjs')).href)
const make = (change?: (doc: Record<string, any>) => void) =>
  Uint8Array.from(privateFixture(change)).buffer
test('rigged import resolves Epic, common glTF and humanoid aliases without matching eye-driver helpers', () => {
  for (const [key, value] of Object.entries({
    upperarm_l: 'leftUpperArm',
    lowerarm_r: 'rightLowerArm',
    FACIAL_L_Eye: 'leftEye',
    neck_01: 'neck',
    leftHand: 'leftHand',
    'mixamorig:RightHandIndex3': 'right-index-3',
    index_02_l: 'left-index-2',
    right_hand_index_4: 'right-index-4',
    J_Bip_R_Hand: 'rightHand',
    spine_04: 'spine',
  }))
    assert.equal(boneRole(key), value, key)
  assert.equal(boneRole('FACIAL_R_EyelidLowerOuter'), undefined)
  assert.equal(boneRole('upperarm_twist_01_r'), undefined)
})
test('clothed, non-VRM rigged GLB loads in metres, has an index anchor and responds to cues', async (t) => {
  const data = make()
  const parsed = inspectGlb(data, 128_000_000, 4_000_000, 16_000_000)
  assert.ok(!parsed.extensions?.VRMC_vrm)
  const actor = await loadRiggedGlb(data)
  t.after(actor.dispose)
  const report = actor.diagnostics()
  assert.ok(Math.abs(report.height - 1.72) < 1e-4 && Math.abs(report.footY) < 1e-5)
  assert.ok(report.mapped.includes('right-index-3') && report.mapped.includes('leftEye'))
  const target = new THREE.Vector3(-0.49, 1.28, 0.37)
  const before = actor.fingertip()!.distanceTo(target)
  actor.apply(
    target,
    { intent: 'point', id: 'look', startedAt: 1, target: () => target.clone() },
    1.7,
    0.7,
  )
  assert.ok(actor.fingertip()!.distanceTo(target) < before)
  assert.ok(actor.head().y > 1.36)
  assert.ok(actor.diagnostics().breath > 0)
  actor.apply(new THREE.Vector3(0, 1, 4), null, 6, 5)
  assert.equal(actor.diagnostics().breath, 0)
})
test('private GLBs are revalidated as local-only files, malformed or externally referenced models are rejected', async () => {
  const file = new File([make()], 'atelier-test.glb')
  assert.equal(companionFiles([file])[0].file, file)
  const result = await prepareActor('vrm', file, new AbortController().signal)
  assert.equal(result.private, true)
  assert.equal(result.sizeDelta, 0)
  await assert.rejects(
    loadRiggedGlb(
      make((d) => {
        delete d.skins
      }),
    ),
    /蒙皮/,
  )
  await assert.rejects(
    loadRiggedGlb(
      make((d) => {
        d.images = [{ uri: 'https://invalid.example/aside.png' }]
      }),
    ),
    /内嵌/,
  )
})
