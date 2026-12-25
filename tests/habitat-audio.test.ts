import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHabitatAudio, synthesizeHabitatBuffers } from '../src/spatial/habitat-audio'

test('audio stays locked until a gesture and validates scene values', () => {
  const audio = createHabitatAudio()
  audio.set({ enabled: true, skin: 'jiangnan-study', rain: 5, birds: -1, wind: NaN })
  assert.deepEqual(audio.diagnostics().scene, {
    enabled: true,
    skin: 'jiangnan-study',
    rain: 1,
    birds: 0,
    wind: 0,
  })
  assert.equal(audio.diagnostics().contextState, 'uninitialized')
  assert.throws(
    () => audio.set({ enabled: true, skin: 'invalid', rain: 0, birds: 0, wind: 0 } as never),
    /skin/,
  )
  audio.orient(NaN)
  assert.equal(audio.diagnostics().yaw, 0)
  audio.impact()
  audio.dispose()
  audio.dispose()
  assert.equal(audio.diagnostics().disposed, true)
})

test('local sound buffers are bounded, non-silent, and have silent loop boundaries', () => {
  const fake = {
    sampleRate: 48000,
    createBuffer: (_channels: number, length: number) => {
      const data = new Float32Array(length)
      return { getChannelData: () => data }
    },
  } as unknown as BaseAudioContext
  const buffers = synthesizeHabitatBuffers(fake)
  for (const buffer of Object.values(buffers)) {
    const data = buffer.getChannelData(0)
    let peak = 0,
      energy = 0
    for (const sample of data) {
      peak = Math.max(peak, Math.abs(sample))
      energy += sample * sample
    }
    assert.ok(peak > 0.01 && peak < 1)
    assert.ok(energy > 0)
    assert.ok(Math.abs(data[0]) === 0)
    assert.ok(Math.abs(data[data.length - 1]) < 0.001)
  }
})

test('host supplied samples replace only their own layer, without opening or fetching before unlock', async () => {
  const original = globalThis.AudioContext
  const assigned: Array<{ buffer: AudioBuffer | null }> = []
  const param = () => ({ value: 0, cancelAndHoldAtTime() {}, linearRampToValueAtTime() {} })
  const node = () => ({ connect() {}, disconnect() {} })
  class FakeContext {
    sampleRate = 8000
    currentTime = 0
    state: AudioContextState = 'suspended'
    destination = node()
    createBuffer(_channels: number, length: number) {
      const data = new Float32Array(length)
      return { getChannelData: () => data }
    }
    createGain() {
      return { ...node(), gain: param() }
    }
    createStereoPanner() {
      return { ...node(), pan: param() }
    }
    createBufferSource() {
      const source = {
        ...node(),
        buffer: null as AudioBuffer | null,
        loop: false,
        start() {},
        stop() {},
      }
      assigned.push(source)
      return source
    }
    async resume() {
      this.state = 'running'
    }
    async close() {
      this.state = 'closed'
    }
  }
  globalThis.AudioContext = FakeContext as unknown as typeof AudioContext
  try {
    const rain = {
      sampleRate: 48000,
      length: 16,
      numberOfChannels: 1,
      getChannelData: () => new Float32Array(16),
    } as unknown as AudioBuffer
    const audio = createHabitatAudio({ samples: { rain } })
    assert.equal(audio.diagnostics().contextState, 'uninitialized')
    assert.deepEqual(audio.diagnostics().sampleSources, {
      rain: 'sample',
      birds: 'synthesized',
      wind: 'synthesized',
    })
    audio.set({ enabled: true, skin: 'jiangnan-study', rain: 1, birds: 1, wind: 1 })
    assert.equal(assigned.length, 0)
    await audio.unlock()
    assert.equal(assigned.length, 3)
    assert.equal(assigned[0].buffer, rain)
    assert.notEqual(assigned[1].buffer, rain)
    assert.notEqual(assigned[2].buffer, rain)
    audio.dispose()
    assert.throws(
      () => createHabitatAudio({ samples: { wind: {} as AudioBuffer } }),
      /Invalid wind audio sample/,
    )
  } finally {
    globalThis.AudioContext = original
  }
})

const enabled = { enabled: true, skin: 'jiangnan-study', rain: 1, birds: 1, wind: 1 } as const
const disabled = { ...enabled, enabled: false }
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
function audioHarness() {
  const events: string[] = []
  const assigned: Array<{ buffer: AudioBuffer | null; stopped: number; disconnected: number }> = []
  const param = () => ({ value: 0, cancelAndHoldAtTime() {}, linearRampToValueAtTime() {} })
  const node = () => ({ connect() {}, disconnect() {} })
  const decoded = (id: number) => ({ id }) as unknown as AudioBuffer
  class FakeContext {
    sampleRate = 8000
    currentTime = 0
    state: AudioContextState = 'suspended'
    destination = node()
    constructor() {
      events.push('context')
    }
    createBuffer() {
      throw new Error('synthesis must not run')
    }
    createGain() {
      return { ...node(), gain: param() }
    }
    createStereoPanner() {
      return { ...node(), pan: param() }
    }
    createBufferSource() {
      const source = {
        ...node(),
        buffer: null as AudioBuffer | null,
        loop: false,
        stopped: 0,
        disconnected: 0,
        start() {
          events.push('start')
        },
        stop() {
          this.stopped++
        },
        disconnect() {
          this.disconnected++
        },
      }
      assigned.push(source)
      return source
    }
    async resume() {
      events.push('resume')
      this.state = 'running'
    }
    async suspend() {
      events.push('suspend')
      this.state = 'suspended'
    }
    async close() {
      events.push('close')
      this.state = 'closed'
    }
    async decodeAudioData(bytes: ArrayBuffer) {
      events.push(`decode:${new Uint8Array(bytes)[0]}`)
      return decoded(new Uint8Array(bytes)[0])
    }
  }
  return { FakeContext, events, assigned }
}
const encoded = () => ({
  rain: new Uint8Array([1]),
  birds: new Uint8Array([2]),
  wind: new Uint8Array([3]),
})

test('recordings start on enabled gesture, share load, and attach all tracks atomically', async () => {
  const original = globalThis.AudioContext,
    h = audioHarness(),
    pending = deferred<ReturnType<typeof encoded>>()
  globalThis.AudioContext = h.FakeContext as unknown as typeof AudioContext
  try {
    let calls = 0
    const audio = createHabitatAudio({
      recordings: () => {
        calls++
        h.events.push('load')
        return pending.promise
      },
    })
    audio.set(enabled)
    assert.equal(audio.diagnostics().sampleSources.rain, 'pending')
    const first = audio.unlock(),
      second = audio.unlock()
    assert.deepEqual(h.events, ['context', 'resume', 'load'])
    assert.equal(calls, 1)
    assert.equal(h.assigned.length, 0)
    audio.set(disabled)
    pending.resolve(encoded())
    await Promise.all([first, second])
    assert.equal(h.assigned.length, 0)
    assert.deepEqual(audio.diagnostics().sampleSources, {
      rain: 'recording',
      birds: 'recording',
      wind: 'recording',
    })
    audio.set(enabled)
    assert.equal(h.assigned.length, 3)
    assert.equal(h.events.filter((x) => x === 'start').length, 3)
    audio.set(disabled)
    audio.set(enabled)
    assert.equal(h.assigned.length, 3)
    audio.dispose()
    assert.ok(h.assigned.every((x) => x.stopped === 1 && x.disconnected === 1))
  } finally {
    globalThis.AudioContext = original
  }
})

test('decode failure exposes the layer, attaches nothing and a later gesture retries', async () => {
  const original = globalThis.AudioContext,
    h = audioHarness()
  let fail = true,
    loads = 0
  class BrokenContext extends h.FakeContext {
    override async decodeAudioData(bytes: ArrayBuffer) {
      if (fail && new Uint8Array(bytes)[0] === 2) throw new Error('bad opus')
      return super.decodeAudioData(bytes)
    }
  }
  globalThis.AudioContext = BrokenContext as unknown as typeof AudioContext
  try {
    const audio = createHabitatAudio({
      recordings: async () => {
        loads++
        return encoded()
      },
    })
    audio.set(enabled)
    await assert.rejects(audio.unlock(), /birds recording decode failed: bad opus/)
    assert.match(audio.diagnostics().error!, /birds recording decode failed/)
    assert.equal(h.assigned.length, 0)
    fail = false
    await audio.unlock()
    assert.equal(loads, 2)
    assert.equal(h.assigned.length, 3)
    assert.equal(audio.diagnostics().error, null)
    audio.dispose()
  } finally {
    globalThis.AudioContext = original
  }
})

test('disabled unlock does not load and dispose during loading never attaches or revives', async () => {
  const original = globalThis.AudioContext,
    h = audioHarness(),
    pending = deferred<ReturnType<typeof encoded>>()
  globalThis.AudioContext = h.FakeContext as unknown as typeof AudioContext
  try {
    let calls = 0
    const audio = createHabitatAudio({
      recordings: () => {
        calls++
        return pending.promise
      },
    })
    await audio.unlock()
    assert.equal(calls, 0)
    audio.set(enabled)
    assert.equal(calls, 1)
    audio.dispose()
    pending.resolve(encoded())
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(h.assigned.length, 0)
    assert.deepEqual(h.events, ['context', 'resume', 'close'])
    assert.equal(audio.diagnostics().disposed, true)
  } finally {
    globalThis.AudioContext = original
  }
})

test('turning off during a stalled recording load suspends without waiting for the loader', async () => {
  const original = globalThis.AudioContext,
    h = audioHarness(),
    pending = deferred<ReturnType<typeof encoded>>()
  globalThis.AudioContext = h.FakeContext as unknown as typeof AudioContext
  try {
    const audio = createHabitatAudio({ recordings: () => pending.promise })
    audio.set(enabled)
    const unlocking = audio.unlock()
    audio.set(disabled)
    await new Promise((resolve) => setTimeout(resolve, 1100))
    assert.equal(audio.diagnostics().contextState, 'suspended')
    assert.equal(h.assigned.length, 0)
    pending.resolve(encoded())
    await unlocking
    assert.equal(audio.diagnostics().contextState, 'suspended')
    audio.set(enabled)
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(audio.diagnostics().contextState, 'running')
    assert.equal(h.assigned.length, 3)
    audio.dispose()
  } finally {
    globalThis.AudioContext = original
  }
})

test('all provided samples avoid generating synthetic buffers', async () => {
  const original = globalThis.AudioContext
  let creates = 0
  const param = () => ({ value: 0, cancelAndHoldAtTime() {}, linearRampToValueAtTime() {} })
  const node = () => ({ connect() {}, disconnect() {} })
  class FakeContext {
    sampleRate = 1000
    currentTime = 0
    state: AudioContextState = 'suspended'
    destination = node()
    createBuffer(_channels: number, length: number) {
      creates++
      return { getChannelData: () => new Float32Array(length) }
    }
    createGain() {
      return { ...node(), gain: param() }
    }
    createStereoPanner() {
      return { ...node(), pan: param() }
    }
    createBufferSource() {
      return { ...node(), buffer: null, loop: false, start() {}, stop() {} }
    }
    async resume() {
      this.state = 'running'
    }
    async close() {
      this.state = 'closed'
    }
  }
  const sample = {
    sampleRate: 48000,
    length: 16,
    numberOfChannels: 1,
    getChannelData: () => new Float32Array(16),
  } as unknown as AudioBuffer
  globalThis.AudioContext = FakeContext as unknown as typeof AudioContext
  try {
    const audio = createHabitatAudio({ samples: { rain: sample, birds: sample, wind: sample } })
    audio.set(enabled)
    await audio.unlock()
    assert.equal(creates, 0)
    audio.dispose()
  } finally {
    globalThis.AudioContext = original
  }
})

test('dispose while decoding prevents subsequent decode and graph creation', async () => {
  const original = globalThis.AudioContext,
    h = audioHarness(),
    pending = deferred<AudioBuffer>()
  const decoding = deferred<void>()
  class DelayedContext extends h.FakeContext {
    override async decodeAudioData(bytes: ArrayBuffer) {
      if (new Uint8Array(bytes)[0] === 2) {
        decoding.resolve()
        return pending.promise
      }
      return super.decodeAudioData(bytes)
    }
  }
  globalThis.AudioContext = DelayedContext as unknown as typeof AudioContext
  try {
    const audio = createHabitatAudio({ recordings: async () => encoded() })
    audio.set(enabled)
    const unlocking = audio.unlock()
    await decoding.promise
    audio.dispose()
    pending.reject(new Error('decode interrupted'))
    await unlocking
    assert.equal(h.assigned.length, 0)
    assert.equal(h.events.includes('decode:3'), false)
    assert.equal(audio.diagnostics().error, null)
    assert.equal(audio.diagnostics().contextState, 'closed')
  } finally {
    globalThis.AudioContext = original
  }
})
