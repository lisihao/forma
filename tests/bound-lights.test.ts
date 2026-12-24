import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Group, PointLight } from 'three'
import { createBoundLights, projectBoundLight } from '../src/spatial/bound-lights'
import type { Projection } from '../src/spatial/layout'

type Row = Projection['rows'][number]
function lamp(id: string, yaw = 0, value = 8): Row {
  return {
    id,
    item: {
      key: id,
      name: id,
      appearance: {
        light: {
          field: 'power',
          x: 0.5,
          y: 1.4,
          z: 0.2,
          color: 0xffd69b,
          cdPerUnit: 20,
          rangeM: 6,
          part: 1,
        },
      },
    },
    object: { id, pose: { x: 2, z: 4, yaw }, fields: { power: value } },
  } as unknown as Row
}
function near(a: number, b: number) {
  assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`)
}

test('local position and yaw use the same metre basis as moved objects', () => {
  const result = projectBoundLight(lamp('lamp', Math.PI / 2))!
  near(result.position.x, 1.8)
  near(result.position.y, 1.4)
  near(result.position.z, 4.5)
  assert.equal(result.intensity, 160)
  assert.equal(result.color, 0xffd69b)
  assert.equal(result.part, 1)
  assert.equal(result.rangeM, 6)
})

test('display exposure never changes the bound physical measurement', () => {
  const group = new Group()
  const stage = createBoundLights(group, 1 / 100)
  stage.sync([lamp('source')])
  near((group.children[0] as PointLight).intensity, 1.6)
  near(stage.snapshot()[0].intensity, 160)
  assert.throws(() => createBoundLights(group, 0))
  assert.throws(() => createBoundLights(group, Infinity))
  stage.dispose()
})

test('stable identity updates position, output and zero without creating another light', () => {
  const world = new Group(),
    lamps = createBoundLights(world)
  const a = lamp('a')
  lamps.sync([a])
  assert.equal(world.children.length, 1)
  const light = world.children[0] as PointLight
  assert.ok(light.isPointLight)
  assert.equal(light.intensity, 160)
  assert.equal(light.decay, 2)
  assert.equal(light.distance, 6)
  assert.equal(light.castShadow, false)
  lamps.preview('a', 3, -1)
  near(light.position.x, 5.5)
  near(light.position.z, 3.2)
  lamps.preview('a', -1, 1)
  near(light.position.x, 1.5)
  near(light.position.z, 5.2)
  lamps.preview('a', 0, 0)
  lamps.sync([lamp('a', Math.PI / 2, 0)])
  assert.equal(world.children[0], light)
  assert.equal(light.intensity, 0)
  near(light.position.x, 1.8)
  near(light.position.z, 4.5)
  lamps.sync([lamp('a', 0, 1000)])
  assert.equal(light.intensity, 3000)
  assert.equal(lamps.snapshot()[0].intensity, 3000)
  const copy = lamps.snapshot()
  copy[0].position.x = -200
  near(lamps.snapshot()[0].position.x, 2.5)
  lamps.dispose()
  assert.equal(world.children.length, 0)
  assert.deepEqual(lamps.snapshot(), [])
  lamps.dispose()
  assert.throws(() => lamps.sync([a]), /释放/)
})

test('snapshot replacement removes old lamps and malformed inputs leave prior state intact', () => {
  const world = new Group(),
    lamps = createBoundLights(world)
  lamps.sync([lamp('a'), lamp('b')])
  const oldA = world.children[0],
    oldB = world.children[1]
  lamps.sync([lamp('b', 0, 3), lamp('c')])
  assert.equal(world.children.length, 2)
  assert.ok(!world.children.includes(oldA))
  assert.ok(world.children.includes(oldB))
  assert.equal((oldB as PointLight).intensity, 60)
  const prior = lamps.snapshot()
  for (const bad of [
    [lamp('b'), lamp('b')],
    [lamp('a'), lamp('b'), lamp('c'), lamp('d')],
    [lamp('x', NaN)],
    [lamp('x', 0, Infinity)],
    [{ ...lamp('x'), object: { pose: { x: 0, z: 0, yaw: 0 }, fields: {} } } as unknown as Row],
  ]) {
    assert.throws(() => lamps.sync(bad))
    assert.deepEqual(lamps.snapshot(), prior)
  }
  lamps.sync([])
  assert.equal(world.children.length, 0)
  lamps.dispose()
})

test('software stage shows an emitter, tracks a root drag and restores it on cancellation', async () => {
  const { mountAssetView } = await import('../src/spatial/asset-view')
  const { solids } = await import('../src/spatial/space-contract')
  const proxy = { role: 'frame', x: 0, y: 0.5, z: 0, w: 1, h: 1, d: 1, color: 0x333333 } as const
  const original = solids([proxy]).pieces[0]
  const item = {
    key: 'a',
    name: 'A',
    model: { pieces: [original] },
    appearance: {
      light: {
        field: 'power',
        x: 0.2,
        y: 0.6,
        z: 0,
        color: 0xffbb77,
        cdPerUnit: 20,
        rangeM: 6,
        part: 0,
      },
    },
  }
  const world = (n: number) =>
    ({
      rows: [
        {
          id: 'o1',
          item,
          object: { pose: { x: 0, z: 0, yaw: 0 }, fields: { power: n } },
          actor: { model: { pieces: [original] } },
        },
      ],
      room: { w: 4, d: 4 },
    }) as unknown as Projection
  const primitive = {
    positions: new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    indices: new Uint32Array([0, 1, 2]),
    geometryKey: 'triangle',
    color: 0x333333,
  }
  const assets = { a: { parts: [{ key: 'part', primitives: [primitive] }] } }
  let canvas: Canvas | undefined,
    pixels = new Uint8ClampedArray()
  class Canvas extends EventTarget {
    style = { cssText: '' }
    tabIndex = 0
    width = 100
    height = 100
    setAttribute() {}
    setPointerCapture() {}
    remove() {}
    replaceWith() {}
    getBoundingClientRect() {
      return { width: 100, height: 100, left: 0, top: 0 }
    }
    getContext() {
      return {
        createImageData: (w: number, h: number) => ({
          width: w,
          height: h,
          data: new Uint8ClampedArray(w * h * 4),
        }),
        putImageData: (image: { data: Uint8ClampedArray }) => {
          pixels = image.data.slice()
        },
      }
    }
  }
  const priorDocument = globalThis.document,
    priorObserver = globalThis.ResizeObserver
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: () => (canvas = new Canvas()) },
  })
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    value: class {
      observe() {}
      disconnect() {}
    },
  })
  try {
    const element = {
      appendChild() {},
      getBoundingClientRect: () => ({ width: 100, height: 100 }),
    } as unknown as HTMLElement
    const stage = mountAssetView(element, { backend: 'cpu', onChange() {} })
    stage.show(world(0), assets, 1)
    const unlit = pixels.slice()
    assert.equal(stage.boundLights[0].intensity, 0)
    stage.show(world(8), assets, 2)
    assert.equal(stage.boundLights[0].intensity, 160)
    assert.ok(
      pixels.some((n, i) => n > unlit[i]),
      'emissive part should visibly change in software',
    )
    const point = stage.projectPart('o1', 'part', 0, 0.3, 0)!
    assert.equal(stage.hit(point.x, point.y)?.partKey, 'part')
    const send = (type: string, x: number, y: number) => {
      const e = new Event(type)
      Object.assign(e, { button: 0, pointerId: 1, clientX: x, clientY: y, shiftKey: false })
      canvas!.dispatchEvent(e)
    }
    send('pointerdown', point.x, point.y)
    send('pointermove', point.x + 12, point.y)
    assert.notEqual(stage.boundLights[0].position.x, 0.2)
    send('pointercancel', point.x + 12, point.y)
    near(stage.boundLights[0].position.x, 0.2)
    stage.show(world(0), assets, 3)
    assert.equal(stage.boundLights[0].intensity, 0)
    assert.deepEqual(pixels, unlit, 'turning the light off restores the original software frame')
    send('pointerdown', point.x, point.y)
    send('pointermove', point.x + 12, point.y)
    stage.show(world(3), assets, 4)
    send('pointerup', point.x + 12, point.y)
    near(stage.boundLights[0].position.x, 0.2)
    assert.equal(stage.boundLights[0].intensity, 60)
    const withoutBinding = world(0)
    delete (withoutBinding.rows[0].item as { appearance?: unknown }).appearance
    stage.show(withoutBinding, assets, 5)
    assert.deepEqual(stage.boundLights, [])
    assert.deepEqual(pixels, unlit, 'removing the binding restores the original software frame')
    stage.dispose()
    assert.deepEqual(stage.boundLights, [])
  } finally {
    Object.defineProperty(globalThis, 'document', { configurable: true, value: priorDocument })
    Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, value: priorObserver })
  }
})
