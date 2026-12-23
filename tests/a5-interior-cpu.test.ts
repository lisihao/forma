import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCpuInterior } from '../src/spatial/interior-cpu'
import { defaultOrbit, type FrameSpec } from '../src/spatial/interior'

class FakeImageData {
  data: Uint8ClampedArray
  width: number
  height: number
  constructor(data: Uint8ClampedArray, width: number, height: number) {
    this.data = data
    this.width = width
    this.height = height
  }
}
type Job = { type: string; id: number; from: number; to: number; config: number[] }
class FakeWorker {
  static current: FakeWorker
  jobs: Job[] = []
  onmessage?: (event: { data: unknown }) => void
  onerror?: (event: { message: string }) => void
  constructor() {
    FakeWorker.current = this
  }
  postMessage(job: Job) {
    if (job.type === 'init') queueMicrotask(() => this.onmessage?.({ data: { type: 'ready' } }))
    if (job.type === 'tile') this.jobs.push(job)
  }
  finish() {
    const job = this.jobs.shift()!
    const n = (job.to - job.from) * job.config[0]
    const pixels = new Uint32Array(n).fill(7 << 24)
    const depths = new Uint32Array(n).fill(70001)
    const parts = new Uint8Array(n).fill(2)
    this.onmessage?.({
      data: { type: 'tile', id: job.id, from: job.from, to: job.to, pixels, depths, parts },
    })
  }
  terminate() {}
}

test('discards superseded tiles and picks the displayed actor-relative piece and metre depth', async () => {
  Object.defineProperty(globalThis, 'ImageData', { value: FakeImageData, configurable: true })
  Object.defineProperty(globalThis, 'Worker', { value: FakeWorker, configurable: true })
  Object.defineProperty(globalThis, 'ResizeObserver', {
    value: class {
      observe() {}
      disconnect() {}
    },
    configurable: true,
  })
  Object.defineProperty(globalThis, 'navigator', {
    value: { hardwareConcurrency: 2 },
    configurable: true,
  })
  Object.defineProperty(globalThis, 'document', {
    value: { hidden: false, addEventListener() {}, removeEventListener() {} },
    configurable: true,
  })
  Object.defineProperty(globalThis, 'devicePixelRatio', { value: 1, configurable: true })
  const originalFetch = globalThis.fetch,
    originalCompile = WebAssembly.compile
  globalThis.fetch = (async () => ({
    ok: true,
    arrayBuffer: async () => new ArrayBuffer(0),
  })) as unknown as typeof fetch
  WebAssembly.compile = (async () => ({})) as typeof WebAssembly.compile
  try {
    const context = { putImageData() {} }
    const canvas = {
      clientWidth: 2,
      clientHeight: 2,
      width: 0,
      height: 0,
      getContext: () => context,
    } as unknown as HTMLCanvasElement
    const results: number[] = []
    const renderer = createCpuInterior(
      canvas,
      (f) => results.push(f.revision),
      (e) => {
        throw new Error(e)
      },
    )
    await renderer.start()
    renderer.setPhoto(new FakeImageData(new Uint8ClampedArray(16), 2, 2) as ImageData)
    const piece = {
      x: 0,
      y: 0.5,
      z: 0,
      w: 1,
      h: 1,
      d: 1,
      yaw: 0,
      tilt: 0,
      roll: 0,
      r: 0.1,
      puff: 0,
      form: 0,
      finish: 0,
      color: 0,
      stitching: 0,
      ground: false,
    }
    const spec = {
      room: { w: 4, d: 4, route: [], obstacles: [], clearance: 1 },
      source: { x: 2, y: 1, z: -1, u: 0.5, v: 0.4, f: 0.8, aspect: 1 },
      sample: false,
      orbit: defaultOrbit(),
      guides: false,
      warn: false,
      debug: false,
      actors: [
        {
          owner: 3,
          pose: { x: 1, z: 1, yaw: 0 },
          alert: false,
          model: { shape: { w: 1, d: 1 }, height: 1, pieces: [piece] },
        },
        {
          owner: 7,
          pose: { x: 2, z: 1, yaw: 0 },
          alert: false,
          model: { shape: { w: 1, d: 1 }, height: 1, pieces: [piece] },
        },
      ],
    } as unknown as FrameSpec
    renderer.show(spec, 1)
    renderer.show(spec, 2)
    const worker = FakeWorker.current
    worker.finish() // stale tile
    while (worker.jobs.length) worker.finish()
    assert.deepEqual(results, [2])
    assert.deepEqual(renderer.hit({ x: 0.5, y: 0.5 }), {
      frameId: 2,
      revision: 2,
      owner: 7,
      piece: 0,
      depth: 70.001,
    })
    assert.equal(renderer.hit({ x: 1, y: 0.5 }), undefined)
    const withDepth = renderer as typeof renderer & {
      readDepth(): { width: number; height: number; depth: Float32Array } | undefined
    }
    const depth = withDepth.readDepth()
    assert.ok(depth)
    assert.ok(Math.abs(depth.depth[0] - 70.001) < 0.00001)
    depth.depth[0] = 0
    assert.ok(withDepth.readDepth()!.depth[0] > 70)
    assert.equal(renderer.idle, true)
    renderer.stop()
  } finally {
    globalThis.fetch = originalFetch
    WebAssembly.compile = originalCompile
  }
})
