import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as THREE from 'three'
import { mountFacade } from '../plugins/widget-facade/render'
import { facadeSchema, slatCount } from '../plugins/widget-facade/model'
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
  const changedFinish = { ...changedPitch, finish: 'metal' as const }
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
