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
