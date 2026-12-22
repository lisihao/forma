import test from 'node:test'
import assert from 'node:assert/strict'
import { Renderer, type RenderBackend, type Shot } from '../src/places/render.ts'
import { Stage } from '../src/places/stage.ts'
import { onPlane } from '../src/places/camera.ts'

class Observer {
  observe() {}
  disconnect() {}
}
Object.assign(globalThis, {
  ResizeObserver: Observer,
  document: Object.assign(new EventTarget(), { hidden: false }),
})
const canvas = () =>
  Object.assign(new EventTarget(), {
    clientWidth: 800,
    clientHeight: 400,
    getContext: () => ({}),
    getBoundingClientRect: () => ({ width: 800, height: 400 }),
    setAttribute: () => {},
  }) as unknown as HTMLCanvasElement
const lens = {
  at: [0, 2, 3] as [number, number, number],
  yaw: 0,
  pitch: -0.5,
  fov: 45,
  sky: 'coast' as const,
}

test('renderer identifies the actual displayed frame and keeps all three skies', () => {
  const renderer = new Renderer(
    canvas(),
    () => {},
    () => {},
  )
  const shot: Shot = { lens, parts: [], worldRevision: 7 }
  const pass = {
    shot,
    id: 13,
    w: 2,
    h: 1,
    depth: new Uint16Array([1000, 0]),
    owner: new Uint16Array([1, 0]),
    names: ['', 'cup'],
  }
  ;(renderer as any).displayed = pass
  assert.deepEqual(renderer.projection, { eye: lens, aspect: 2, worldRevision: 7, frameId: 13 })
  assert.deepEqual(renderer.hit({ x: 0.25, y: 0.5 }), {
    id: 'cup',
    depth: 1,
    point: renderer.hit({ x: 0.25, y: 0.5 })!.point,
    eye: lens,
    aspect: 2,
    worldRevision: 7,
    frameId: 13,
  })
  const pic = { w: 1, h: 1, data: new Uint8ClampedArray(4) }
  renderer.setSky('coast', pic)
  renderer.setSky('grove', pic)
  renderer.setSky('dusk', pic)
  assert.ok(renderer.skyReady('coast'))
  renderer.stop()
})

test('injected backend uses displayed lens for drop and cancels changed source pose', () => {
  const item = {
    id: 'cup',
    kind: 'custom',
    tone: 'clay',
    seed: 1,
    surface: 'bench',
    x: 0,
    z: 0,
    yaw: 0,
    parts: [{ shape: 'box', at: [0, 0.05, 0], size: [0.1, 0.1, 0.1] }],
  }
  const world = {
    title: 'x',
    state: {},
    sky: 'coast',
    layout: 'loft',
    seed: 1,
    resident: 'r',
    style: 's',
    guests: [],
    items: [item],
  }
  const room = {
    home: { at: [0, 2, 3], look: [0, 0, 0], fov: 45 },
    surfaces: [{ key: 'bench', at: [0, 0, 0], yaw: 0, w: 20, d: 20, label: '桌面' }],
  }
  let revision = 1
  let valid = true
  let command: any
  const place = {
    current: world,
    room,
    get revision() {
      return revision
    },
    currentTarget: () => valid,
    check: (ops: any) => {
      command = ops[0]
    },
  }
  const projection = { eye: lens, aspect: 2, worldRevision: 1, frameId: 4 }
  const backend: RenderBackend = {
    latest: lens,
    projection,
    idle: true,
    mode: 'balanced',
    start: async () => {},
    stop() {},
    discard() {},
    setQuality() {},
    setSky() {},
    skyReady: () => true,
    show() {},
    hit: () => undefined,
  }
  const stage = new Stage(
    canvas(),
    place as any,
    () => {},
    () => {},
    () => {},
    () => backend,
  )
  assert.equal(stage.painter, backend)
  stage.carry('cup')
  stage.eye = { ...lens, yaw: 1 }
  const point = { x: 0.6, y: 0.7 }
  stage.previewDrop(point)
  const expected = onPlane(lens, point, 2, 0)!
  assert.ok(Math.abs(command[3] - expected[0]) < 1e-8)
  assert.ok(Math.abs(command[4] - expected[2]) < 1e-8)
  revision++ // A state counter changes without changing the source pose.
  stage.reconcile()
  assert.ok(stage.holding)
  item.x = 1
  stage.reconcile()
  assert.equal(stage.holding, undefined)
  stage.carry('cup')
  item.parts[0].size[0] = 0.2
  stage.reconcile()
  assert.equal(stage.holding, undefined)
  stage.carry('cup')
  valid = false
  stage.reconcile()
  assert.equal(stage.holding, undefined)
  stage.destroy()
})

test('a stale pressed hit cannot select, while a current person still opens', async () => {
  const { installControls } = await import('../src/places/controls.ts')
  const c = canvas() as any
  c.focus = () => {}
  c.setPointerCapture = () => {}
  c.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 400 })
  c.getRootNode = () => new EventTarget()
  c.classList = { toggle() {}, remove() {} }
  Object.assign(globalThis, { window: new EventTarget() })
  const view = { kind: 'room' }
  let revision = 1,
    current = true,
    opened = '',
    selected = ''
  const hit = {
    id: 'host',
    depth: 1,
    point: [0, 0, 0],
    eye: lens,
    aspect: 2,
    frameId: 4,
    worldRevision: 1,
  }
  const stage = {
    canvas: c,
    view,
    holding: undefined,
    painter: { hit: () => hit, projection: { eye: lens, aspect: 2, worldRevision: 1, frameId: 4 } },
    place: {
      current: { resident: 'A', style: 'potter', guests: [], items: [] },
      get revision() {
        return revision
      },
      currentTarget: () => current,
    },
  }
  const hooks = {
    select: (id: string) => {
      selected = id
    },
    open: (id: string) => {
      opened = id
    },
    pick() {},
    drop() {},
    hint() {},
    hover() {},
    escape() {},
    undo() {},
    focus() {},
    back() {},
    blocked: () => false,
    target: () => '',
    page() {},
  }
  installControls(stage as any, hooks, new AbortController().signal)
  const pointer = (type: string) => {
    const event = Object.assign(new Event(type), {
      button: 0,
      pointerId: 1,
      clientX: 100,
      clientY: 100,
      detail: 1,
    })
    c.dispatchEvent(event)
  }
  pointer('pointerdown')
  current = false
  revision++
  pointer('pointerup')
  assert.equal(opened, '')
  assert.equal(selected, '')
  current = true
  pointer('pointerdown')
  pointer('pointerup')
  assert.equal(opened, 'host')
})

test('continuous pottery edits keep a valid shape view', async () => {
  const { Place } = await import('../src/places/place.ts')
  const place = new Place({ title: 'Clay', items: [{ id: 'pot', kind: 'vase', name: 'Pot' }] })
  const backend: RenderBackend = {
    latest: lens,
    projection: { eye: lens, aspect: 2, worldRevision: 0, frameId: 1 },
    idle: true,
    mode: 'balanced',
    start: async () => {},
    stop() {},
    discard() {},
    setQuality() {},
    setSky() {},
    skyReady: () => true,
    show() {},
    hit: () => undefined,
  }
  const stage = new Stage(
    canvas(),
    place,
    () => {},
    () => {},
    () => {},
    () => backend,
  )
  stage.enter({ kind: 'shape', id: 'pot' })
  const v = place.current.items[0].vessel!
  for (const height of [v.height + 0.001, v.height + 0.002]) {
    place.transact([['shape', 'pot', height, v.base, v.belly, v.lip, v.waistHeight, v.wall]])
    stage.reconcile()
    assert.equal(stage.view.kind, 'shape')
  }
  for (const move of ['undo', 'redo'] as const) {
    const before = place.snapshot()
    const captured = place.revision
    assert.equal(place[move](), true)
    assert.equal(place.currentTarget('pot', captured), false)
    assert.equal(stage.continueShapeHistory(before), true)
    stage.reconcile()
    assert.equal(stage.view.kind, 'shape')
  }
  place.transact([['name', 'pot', 'Renamed']])
  const beforeOtherHistory = place.snapshot()
  assert.equal(place.undo(), true)
  assert.equal(stage.continueShapeHistory(beforeOtherHistory), false)
  stage.reconcile()
  assert.equal(stage.view.kind, 'room')
  stage.destroy()
})
