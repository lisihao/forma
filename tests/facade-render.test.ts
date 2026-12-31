import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as THREE from 'three'
import { mountFacade } from '../plugins/widget-facade/render'
import { facadeSchema, slatCount } from '../plugins/widget-facade/model'
import { bladeLayout } from '../plugins/widget-facade/shade'
import type { WidgetContext, WidgetState } from '../src/plugins/types'

test('facade preserves part identity and only rebuilds changed geometry', () => {
  const abort = new AbortController()
  const scene = new THREE.Group()
  let dirty = 0,
    paints = 0
  const ctx: WidgetContext = {
    root: scene,
    id: 'bay',
    title: 'Window',
    desk: { x: 2, z: 3, top: 1 },
    signal: abort.signal,
    request() {
      paints++
    },
    geometryChanged() {
      dirty++
    },
    dispatch() {},
  }
  const actor = mountFacade(ctx)
  const config = facadeSchema.parse({
    position: [0.3, -0.1],
    width: 2400,
    pitch: 160,
    radius: 120,
    detail: false,
  })
  const state = (c = config) => ({ config: c, view: {} }) as WidgetState<typeof config>
  actor.update(state())
  assert.deepEqual(actor.parts?.(), ['wall', 'frame', 'glass', 'screen', 'terrace', 'bench', 'pool'])
  const root = scene.children[0] as THREE.Group
  assert.equal(root.position.x, 2.3)
  assert.equal(root.position.y, 1)
  assert.equal(root.position.z, 2.9)
  assert.equal(root.scale.x, 0.18)
  assert.equal((actor.diagnostics?.() as { slats: number }).slats, slatCount(config))
  const meshIn = (part: string) =>
    root
      .getObjectByName(part + '-variable')!
      .children.find((n) => n instanceof THREE.Mesh) as THREE.Mesh
  const beforeWall = meshIn('wall').geometry
  const beforeFrame = meshIn('frame').geometry
  const beforeScreen = meshIn('screen').geometry
  const changedPitch = { ...config, pitch: 200 }
  actor.update(state(changedPitch))
  assert.equal(meshIn('wall').geometry, beforeWall)
  assert.equal(meshIn('frame').geometry, beforeFrame)
  assert.notEqual(meshIn('screen').geometry, beforeScreen)
  assert.equal((actor.diagnostics?.() as { slats: number }).slats, slatCount(changedPitch))
  const screen = root.getObjectByName('screen-variable')!
  const screenMesh = (kind: string) =>
    screen.children.find((node) => node.userData.facadeFinish === kind) as THREE.Mesh
  const previousBladeGeometry = screenMesh('screen').geometry
  const previousRailGeometry = screenMesh('metal').geometry
  const changedTilt = { ...changedPitch, tilt: 45 }
  actor.update(state(changedTilt))
  assert.equal((actor.diagnostics?.() as { tilt: number }).tilt, 45)
  assert.notEqual(screenMesh('screen').geometry, previousBladeGeometry)
  assert.equal(screenMesh('metal').geometry, previousRailGeometry)
  assert.equal(meshIn('wall').geometry, beforeWall)
  assert.equal(meshIn('frame').geometry, beforeFrame)
  const positions = screenMesh('screen').geometry.getAttribute('position')
  const blades = bladeLayout(changedTilt)
  assert.equal(positions.count, 36 * blades.length)
  const first = blades[0]
  const expected = new THREE.Vector3(first.width / 2, first.height / 2, first.depth / 2)
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(changedTilt.tilt))
    .add(new THREE.Vector3(first.x, first.y, first.z))
  const actual = Array.from({ length: 36 }, (_, i) =>
    new THREE.Vector3().fromBufferAttribute(positions, i),
  )
  assert.ok(
    actual.some((vertex) => vertex.distanceTo(expected) < 1e-5),
    'visible blade uses the analytic box and rotation',
  )
  const bench = root.getObjectByName('bench-fixed') as THREE.Group
  const cushion = bench.children.find((node) => node.userData.facadeFinish === 'fabric') as THREE.Mesh
  const contact = bench.children.find((node) => node.userData.facadeFinish === 'shadow') as THREE.Mesh
  const cushionGeometry = cushion.geometry,
    contactGeometry = contact.geometry
  const bladeGeometry = screenMesh('screen').geometry
  const generationBeforeMove = (actor.diagnostics?.() as { generation: number }).generation
  root.updateWorldMatrix(true, true)
  const beforeBenchWorldX = bench.localToWorld(new THREE.Vector3(-1.03, 0.65, 1.09)).x
  const movedBench = { ...changedTilt, benchX: -0.5 }
  actor.update(state(movedBench))
  root.updateWorldMatrix(true, true)
  const afterBenchWorldX = bench.localToWorld(new THREE.Vector3(-1.03, 0.65, 1.09)).x
  assert.ok(Math.abs(bench.position.x - 0.53) < 1e-10)
  assert.ok(Math.abs(afterBenchWorldX - beforeBenchWorldX - 0.53 * 0.18) < 1e-10)
  assert.equal(cushion.geometry, cushionGeometry)
  assert.equal(contact.geometry, contactGeometry)
  assert.equal(meshIn('wall').geometry, beforeWall)
  assert.equal(meshIn('frame').geometry, beforeFrame)
  assert.equal(screenMesh('screen').geometry, bladeGeometry)
  assert.equal(screenMesh('metal').geometry, previousRailGeometry)
  assert.equal((actor.diagnostics?.() as { generation: number }).generation, generationBeforeMove)
  const changedFinish = { ...movedBench, finish: 'metal' as const }
  const wallBeforeFinish = meshIn('wall').geometry
  const frameBeforeFinish = meshIn('frame').geometry
  const frameMaterial = meshIn('frame').material
  actor.update(state(changedFinish))
  assert.equal(meshIn('wall').geometry, wallBeforeFinish)
  assert.equal(meshIn('frame').geometry, frameBeforeFinish)
  assert.notEqual(meshIn('frame').material, frameMaterial)
  const changedWidth = { ...changedFinish, width: 1800, radius: 200 }
  actor.update(state(changedWidth))
  assert.notEqual(meshIn('wall').geometry, wallBeforeFinish)
  assert.notEqual(meshIn('frame').geometry, frameBeforeFinish)
  assert.equal(actor.parts?.()?.length, 7)
  const localToWorld = (x: number, y: number, z: number) =>
    root.localToWorld(new THREE.Vector3(x, y, z))
  root.updateWorldMatrix(true, true)
  const ray = new THREE.Raycaster(localToWorld(-1.5, 2, 4), new THREE.Vector3(0, 0, -1))
  assert.equal(actor.pickPart?.(ray)?.name, 'wall')
  const openingRay = new THREE.Raycaster(localToWorld(0, 1.8, 4), new THREE.Vector3(0, 0, -1))
  assert.equal(actor.pickPart?.(openingRay)?.name, 'glass')
  actor.inspectParts?.(false, 'frame')
  let outlines = 0
  root.traverse((node) => {
    if (node.userData.facadeHighlight) outlines++
  })
  assert.ok(outlines > 0)
  actor.inspectParts?.(false)
  root.traverse((node) => {
    assert.notEqual(node.userData.facadeHighlight, true)
  })
  assert.ok(paints && dirty)
  abort.abort()
  assert.equal(scene.children.length, 0)
  assert.deepEqual(actor.parts?.(), [])
  actor.dispose()
})
