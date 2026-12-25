import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { Exposure, exposureTarget, meterHeight, meterWidth } from '../src/spatial/exposure'
import { displayScale, lensScale, cameraPresets } from '../src/spatial/camera-profile'
import { lensScatter } from '../src/spatial/lens-scatter'
import { lightMeter } from '../src/spatial/light-meter'
import { parseHabitat, habitatSource, readHabitat } from '../src/composer/habitat'
import { editHabitat, openHabitat, saveHabitat } from '../src/composer/habitat-session'
import personal from '../examples/habitat/personal-study.json'

const grid = () => new Uint8Array(meterWidth * meterHeight * 4)
test('bright centre pulls exposure more than a peripheral light and all stops are bounded', () => {
  const meter = grid()
  for (let i = 0; i < meter.length; i += 4) meter[i] = 108
  const reference = exposureTarget(meter)
  const lit = (x: number, y: number) => {
    const sample = meter.slice()
    sample.set([255, 255], (y * meterWidth + x) * 4)
    return exposureTarget(sample)
  }
  assert.ok(lit(8, 6) < lit(0, 0) && lit(0, 0) < reference)
  assert.equal(exposureTarget(grid()), 1.85)
  assert.equal(exposureTarget(grid().fill(255)), -1.1)
  assert.throws(() => exposureTarget(new Uint8Array(7)), /grid/)
})

test('AE has a real dead band, adapts faster towards a window, then goes dormant', () => {
  const measure = (target: number, step: number) => {
    const ae = new Exposure()
    ae.read(0.05, 0)
    assert.equal(ae.moving, false)
    ae.read(target, 0)
    ae.advance(step)
    assert.ok(Math.abs(ae.ev) < Math.abs(target) && ae.ev * target > 0)
    let elapsed = step
    while (ae.moving && elapsed < 1500) {
      const prev = ae.ev
      ae.advance((elapsed += step))
      assert.ok(Math.abs(ae.ev - target) <= Math.abs(prev - target))
    }
    assert.equal(ae.moving, false)
    assert.equal(ae.ev, target)
    ae.read(target + 0.02, elapsed + 1000)
    assert.equal(ae.moving, false)
    ae.advance(elapsed + 3000)
    assert.equal(ae.ev, target)
    return elapsed
  }
  for (const ms of [8, 16, 33, 100]) assert.ok(measure(-0.9, ms) < measure(0.9, ms))
  const ae = new Exposure()
  assert.throws(() => ae.read(Infinity, 0))
  ae.read(1, 0)
  ae.advance(100)
  ae.read(-1, 100)
  ae.advance(2000)
  assert.equal(ae.ev, -1)
  assert.equal(ae.moving, false)
})

test('a stale read after a preset change or disposal never schedules another frame', async () => {
  const reads: { resolve: (v: Uint8Array) => void; reject: (e: Error) => void }[] = []
  let wakes = 0
  const fake = {
    render() {},
    setRenderTarget() {},
    readRenderTargetPixelsAsync() {
      return new Promise<Uint8Array>((resolve, reject) => reads.push({ resolve, reject }))
    },
  } as unknown as THREE.WebGLRenderer
  const m = lightMeter(fake, new THREE.Texture(), () => wakes++)
  assert.equal(m.sample('A'), true)
  assert.equal(m.sample('B'), false)
  m.setCamera('clean')
  reads[0].resolve(grid())
  await Promise.resolve()
  assert.equal(wakes, 0)
  assert.equal(m.status().state, 'off')
  assert.equal(m.sample('C'), false)
  m.setCamera('cinema')
  m.sample('B', 100)
  reads[1].resolve(grid())
  await Promise.resolve()
  assert.equal(wakes, 1)
  assert.equal(m.status().state, 'adapting')
  assert.equal(m.sample('B', 110), false)
  assert.equal(m.sample('C', 125), false)
  assert.equal(m.pending, true)
  assert.equal(m.status().state, 'metering')
  assert.equal(m.sample('C', 185), true)
  reads[2].reject(Error('read failed'))
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(m.status().error, 'read failed')
  assert.equal(m.status().state, 'unavailable')
  assert.equal(m.sample('D'), false)
  m.setCamera('handheld-real')
  m.sample('E')
  m.dispose()
  reads[3].resolve(grid())
  await Promise.resolve()
  assert.equal(wakes, 2)
})

test('radial lens mapping and picking round trip at high DPR', () => {
  for (let i = -10; i <= 10; i++)
    for (let j = -10; j <= 10; j++) {
      const x = i / 10,
        y = j / 10,
        s = displayScale(x, y)
      assert.ok(Math.abs(s * lensScale(x * s, y * s) - 1) * 4096 < 0.01)
    }
})

test('declarative presets round trip, reject unknown values and leave the workspace intact', () => {
  const { camera, ...legacy } = personal.meta
  const old = { ...personal, meta: legacy }
  assert.equal(camera, 'handheld-real')
  const { session, skin } = openHabitat(old)
  const workspace = session.workspaceSnapshot()
  for (const value of cameraPresets) {
    editHabitat(session, (d) => {
      d.meta.camera = value
    })
    const copy = openHabitat(saveHabitat(session, skin)).session
    const source = habitatSource(readHabitat(copy.current).spec)
    assert.equal(parseHabitat(JSON.parse(source)).meta.camera, value)
    assert.deepEqual(session.workspaceSnapshot(), workspace)
    assert.ok(session.undo())
    assert.deepEqual(readHabitat(session.current).spec, old)
  }
  assert.throws(
    () => parseHabitat({ ...personal, meta: { ...legacy, camera: 'record-forever' } }),
    /camera/,
  )
})

test('glare reuses its filtered image during convergence and invalidates on clean camera motion', () => {
  const passes: number[][] = []
  const fake = {
    render() {},
    setRenderTarget(target: THREE.WebGLRenderTarget | null) {
      if (target) {
        assert.equal(target.texture.generateMipmaps, true)
        assert.equal(target.depthBuffer, false)
        passes.push([target.width, target.height])
      }
    },
  } as unknown as THREE.WebGLRenderer
  const scatter = lensScatter(fake, new THREE.Texture())
  const pixels = new THREE.Vector2(780, 1238)
  assert.equal(scatter.update(pixels, true, false), false)
  assert.equal(scatter.update(pixels, false, true), true)
  assert.equal(scatter.update(pixels, false, true), false)
  assert.equal(scatter.update(pixels, false, false), false)
  assert.equal(scatter.update(pixels, false, true), false)
  pixels.set(1440, 745)
  assert.equal(scatter.update(pixels, true, false), false)
  assert.equal(scatter.update(pixels, false, true), true)
  assert.deepEqual(passes, [
    [195, 310],
    [360, 187],
  ])
  scatter.dispose()
})
