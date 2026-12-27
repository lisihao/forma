import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { dress } from './index'
import { styles } from './palette'
import { blinkAt } from '../../src/plugins/actor-expression'

test('all three cuts are rigged, finite, and under 30k even with the ink pass', () => {
  for (const preset of Object.keys(styles) as (keyof typeof styles)[]) {
    const root = new THREE.Group()
    const actor = dress(root, { preset })
    const { geometry, skeleton, material } = actor.mesh
    const numbers = geometry.getAttribute('position').array
    assert.ok(numbers.every(Number.isFinite))
    assert.ok(geometry.groups.reduce((n, g) => n + g.count, 0) <= 30_000 * 3)
    assert.ok(!geometry.getAttribute('uv'))
    const skin = geometry.getAttribute('skinWeight')
    for (let i = 0; i < skin.count; i++) assert.ok(Math.abs(skin.getX(i) + skin.getY(i) - 1) < 1e-6)
    for (const name of [
      'Hips',
      'Spine',
      'Chest',
      'Neck',
      'Head',
      'LeftShoulder',
      'LeftElbow',
      'LeftWrist',
      'LeftHand',
      'RightShoulder',
      'RightElbow',
      'RightWrist',
      'RightHand',
      'Hair',
      'HairTips',
      'Skirt',
      'Hem',
    ])
      assert.ok(skeleton.getBoneByName(name), name)
    assert.equal(material.length, 2)
    assert.equal(actor.style().iris, styles[preset].iris)
    let disposed = 0
    for (const object of [geometry, ...material]) object.addEventListener('dispose', () => disposed++)
    skeleton.computeBoneTexture()
    const texture = skeleton.boneTexture!
    texture.addEventListener('dispose', () => disposed++)
    actor.dispose()
    assert.equal(disposed, 4)
    assert.equal(root.children.length, 0)
  }
})

test('the same skin accepts a hex iris and view-dependent glints without a texture swap', () => {
  const actor = dress(new THREE.Group())
  const { mesh } = actor
  const material = mesh.material[0]
  actor.paint({ iris: '#9b6be8', hair: '#884433' })
  assert.equal(material.uniforms.iris.value.getHexString(THREE.LinearSRGBColorSpace), '9b6be8')
  assert.equal(material.uniforms.hair.value.getHexString(THREE.LinearSRGBColorSpace), '884433')
  const camera = new THREE.PerspectiveCamera()
  const draw = (x: number) => {
    camera.position.set(x, 1.52, 0.8)
    mesh.onBeforeRender(
      {
        getDrawingBufferSize: (v: THREE.Vector2) => v.set(720, 900),
        getRenderTarget: () => null,
      } as THREE.WebGLRenderer,
      new THREE.Scene(),
      camera,
      mesh.geometry,
      material,
      null as never,
    )
    return material.uniforms.cameraGlint.value.x
  }
  assert.ok(draw(0.64) - draw(-0.64) > 0.15)
  assert.equal(blinkAt(0.08), 1)
  assert.ok(blinkAt(0.108) > blinkAt(0.163))
  assert.equal(blinkAt(0.235), 0)
  actor.dispose()
})

test('eyes lead the lifted arm, the extended finger aims at the live target and null cancels immediately', () => {
  const root = new THREE.Group()
  root.position.set(2.32, 0, 1.58)
  root.rotation.y = 0.097
  const body = dress(root)
  const target = new THREE.Vector3(3.22, 0.86, 2.97)
  body.perform({
    id: 'risk',
    intent: 'point',
    mood: 'concerned',
    line: '岛屿布光延期了。',
    durationMs: 4100,
    startedAt: 1,
    target: () => target,
  })
  body.pose(1.164)
  const early = body.diagnostics()
  assert.ok(early.gaze[1] < 0)
  assert.equal(early.point, 0)
  for (let i = 12; i <= 70; i++) body.pose(1 + i / 60)
  const held = body.diagnostics()
  assert.ok(held.pitch > 0.12 && held.yaw > 0.05 && held.point === 1)
  assert.ok(held.brow[0] > 0.9 && held.jawOpen > 0)
  const finger = new THREE.Vector3().fromArray(held.finger)
  const wrist = new THREE.Vector3().fromArray(held.wrist)
  assert.ok(finger.clone().sub(wrist).angleTo(target.clone().sub(wrist)) < 0.035)
  target.x += 0.67
  body.pose(2.3)
  assert.ok(body.diagnostics().yaw > held.yaw)
  body.perform(null)
  const rest = body.diagnostics()
  assert.equal(rest.point, 0)
  assert.equal(rest.jawOpen, 0)
  assert.equal(rest.hairSwing, 0)
  assert.equal(rest.hemSwing, 0)
  body.pose(9)
  assert.deepEqual(body.diagnostics(), rest)
  body.dispose()
})
