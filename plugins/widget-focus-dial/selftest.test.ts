import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { parseHTML } from 'linkedom'
import plugin, { type Config } from './index'
import { PluginRegistry } from '../../src/plugins/registry'
import type { WidgetExtension } from '../../src/plugins/types'

function extension(): WidgetExtension<Config> {
  const registry = new PluginRegistry()
  assert.equal(registry.install(plugin), true, JSON.stringify(registry.errors))
  const widget = registry.widgets.get('focus-dial')
  assert.ok(widget)
  return widget as WidgetExtension<Config>
}

test('dial cycles durations and preserves elapsed time through pause and resume', () => {
  const dial = extension(),
    actions = dial.actions!
  const initial = dial.schema.parse({})
  assert.equal(initial.minutes, 25)
  assert.equal(dial.bindings!.running({ ...initial, deadline: 1 }), 1)
  const shifted = dial.schema.parse({ position: [0.5, 0] })
  assert.deepEqual(actions.cycle(shifted, 1000).position, [0.5, 0])
  assert.throws(() => dial.schema.parse({ position: [99, 0] }))
  const fortyFive = actions.cycle(initial, 1000)
  assert.equal(fortyFive.minutes, 45)
  assert.equal(actions.cycle(fortyFive, 1000).minutes, 15)
  const active = actions.toggle(initial, 1000)
  assert.equal(active.deadline, 1501000)
  const paused = actions.toggle(active, 61000)
  assert.equal(paused.remainingMs, 1440000)
  assert.equal(paused.deadline, null)
  const resumed = actions.toggle(paused, 90000)
  assert.equal(resumed.deadline, 1530000)
  assert.deepEqual(actions.finish(resumed, 1530000), { ...paused, remainingMs: 0 })
  assert.deepEqual(actions.finish(resumed, 100000), resumed)
  assert.equal(actions.toggle(resumed, 1530000).deadline, 3030000)
  assert.deepEqual(dial.schema.parse(JSON.parse(JSON.stringify(resumed))), resumed)
})

test('dial mounts physical meshes, picks center and releases geometry and timer', () => {
  const dial = extension(),
    root = new THREE.Group(),
    controller = new AbortController()
  const instance = dial.mount({
    id: 'focus',
    title: '专注',
    root,
    desk: { x: 3.2, z: 2.62, top: 0.82 },
    signal: controller.signal,
    dispatch() {},
    request() {},
  })
  const config = dial.schema.parse({})
  instance.update({ config, view: {} as never })
  const batches: THREE.InstancedMesh[] = []
  root.traverse((item) => {
    if (item instanceof THREE.InstancedMesh) batches.push(item)
  })
  assert.deepEqual(
    batches.map((item) => item.count).sort((a, b) => a - b),
    [12, 48],
  )
  const ray = new THREE.Raycaster(new THREE.Vector3(3.52, 2, 2.84), new THREE.Vector3(0, -1, 0))
  assert.equal(instance.pick!(ray), 'cycle')
  const hit = root.getObjectByName('focus-hit')!
  hit.updateWorldMatrix(true, false)
  const outer = hit.localToWorld(new THREE.Vector3(0.21, 0, 0))
  const normal = new THREE.Vector3(0, 0, 1).transformDirection(hit.matrixWorld)
  const ringRay = new THREE.Raycaster(outer.clone().addScaledVector(normal, 1), normal.clone().negate())
  assert.equal(instance.pick!(ringRay), 'toggle')
  const pointer = root.getObjectByName('focus-pointer')!
  const angle25 = pointer.rotation.y
  instance.update({ config: dial.schema.parse({ minutes: 45 }), view: {} as never })
  assert.notEqual(pointer.rotation.y, angle25)
  instance.update({ config, view: {} as never })
  const miss = new THREE.Raycaster(new THREE.Vector3(0, 2, 0), new THREE.Vector3(0, -1, 0))
  assert.equal(instance.pick!(miss), undefined)
  let disposed = 0
  root.traverse((item) => {
    if (item instanceof THREE.Mesh) item.geometry.addEventListener('dispose', () => disposed++)
  })
  instance.update({ config: dial.actions!.toggle(config, Date.now()), view: {} as never })
  controller.abort()
  instance.dispose()
  assert.equal(root.children.length, 0)
  assert.ok(disposed >= 10)
})

test('2D controls dispatch actions and show synchronized state', () => {
  const previousDocument = globalThis.document
  const { document } = parseHTML('<html><body><main></main></body></html>')
  Object.assign(globalThis, { document })
  try {
    const dial = extension(),
      actions: string[] = [],
      controller = new AbortController()
    const root = document.querySelector('main')! as unknown as HTMLElement
    const panel = dial.render2d!({
      id: 'focus',
      title: '专注',
      root,
      desk: { x: 0, z: 0, top: 0 },
      signal: controller.signal,
      dispatch: (action) => {
        actions.push(action)
      },
      request() {},
    })
    let config = dial.schema.parse({})
    panel.update({ config, view: {} as never })
    assert.equal(root.querySelector('output')!.textContent, '25:00')
    ;(root.querySelector('[data-action=cycle]') as HTMLElement).click()
    config = dial.actions!.cycle(config, 0)
    panel.update({ config, view: {} as never })
    assert.equal(root.querySelector('output')!.textContent, '45:00')
    ;(root.querySelector('[data-action=toggle]') as HTMLElement).click()
    assert.deepEqual(actions, ['cycle', 'toggle'])
    controller.abort()
    assert.equal(root.children.length, 0)
  } finally {
    Object.assign(globalThis, { document: previousDocument })
  }
})

test('idle schedules no timer, active countdown completes once and abort cancels work', () => {
  const realSet = globalThis.setTimeout,
    realClear = globalThis.clearTimeout,
    realNow = Date.now
  let now = 1000,
    next = 0
  const pending = new Map<number, () => void>(),
    dispatched: string[] = []
  let requests = 0,
    accepting = false
  globalThis.setTimeout = ((fn: () => void) => {
    const id = ++next
    pending.set(id, fn)
    return id
  }) as unknown as typeof setTimeout
  globalThis.clearTimeout = ((id: number) => {
    pending.delete(id)
  }) as unknown as typeof clearTimeout
  Date.now = () => now
  try {
    const dial = extension(),
      controller = new AbortController(),
      root = new THREE.Group()
    const instance = dial.mount({
      id: 'focus',
      title: '专注',
      root,
      desk: { x: 0, z: 0, top: 0 },
      signal: controller.signal,
      dispatch: (action) => {
        if (!accepting) return false
        dispatched.push(action)
        return true
      },
      request() {
        requests++
      },
    })
    const idle = dial.schema.parse({ minutes: 15 })
    assert.equal(idle.remainingMs, 900000)
    instance.update({ config: idle, view: {} as never })
    assert.equal(pending.size, 0)
    assert.equal(requests, 0)
    const active = dial.actions!.toggle(idle, now)
    instance.update({ config: active, view: {} as never })
    assert.equal(pending.size, 1)
    assert.notEqual(active.deadline, null)
    now = active.deadline!
    const [id, callback] = [...pending][0]
    pending.delete(id)
    callback()
    assert.deepEqual(dispatched, [])
    assert.equal(pending.size, 0)
    accepting = true
    instance.update({ config: active, view: {} as never })
    const [retry, finish] = [...pending][0]
    pending.delete(retry)
    finish()
    assert.deepEqual(dispatched, ['finish'])
    assert.equal(requests, 2)
    instance.update({ config: active, view: {} as never })
    assert.equal(pending.size, 0)
    instance.update({ config: dial.actions!.toggle(idle, now), view: {} as never })
    assert.equal(pending.size, 1)
    controller.abort()
    assert.equal(pending.size, 0)
  } finally {
    globalThis.setTimeout = realSet
    globalThis.clearTimeout = realClear
    Date.now = realNow
  }
})
