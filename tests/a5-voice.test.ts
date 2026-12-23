import test from 'node:test'
import assert from 'node:assert/strict'
import { LocalNarrator, type VoiceEvents } from '../src/spatial/voice'

class MockUtterance {
  voice?: SpeechSynthesisVoice
  lang = ''
  rate = 1
  pitch = 1
  volume = 1
  onstart?: () => void
  onboundary?: (event: { charIndex: number; charLength: number }) => void
  onend?: () => void
  onerror?: (event: { error: string }) => void
  readonly text: string
  constructor(text: string) {
    this.text = text
  }
}
function setup(voices: Array<{ name: string; lang: string; localService: boolean }>) {
  const priorWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const priorUtterance = Object.getOwnPropertyDescriptor(globalThis, 'SpeechSynthesisUtterance')
  const sent: MockUtterance[] = []
  let cancelled = 0
  let throwSpeak = false
  const synth = {
    getVoices: () => voices,
    speak: (u: MockUtterance) => {
      if (throwSpeak) throw Error('speech failure')
      sent.push(u)
    },
    cancel: () => {
      cancelled++
    },
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { speechSynthesis: synth } })
  Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', {
    configurable: true,
    value: MockUtterance,
  })
  return {
    sent,
    get cancelled() {
      return cancelled
    },
    fail() {
      throwSpeak = true
    },
    restore() {
      if (priorWindow) Object.defineProperty(globalThis, 'window', priorWindow)
      else Reflect.deleteProperty(globalThis, 'window')
      if (priorUtterance) Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', priorUtterance)
      else Reflect.deleteProperty(globalThis, 'SpeechSynthesisUtterance')
    },
  }
}
const voice = { name: '婷婷', lang: 'zh-CN', localService: true }
const events = (log: string[]): VoiceEvents => ({
  start: () => log.push('start'),
  word: (s) => log.push(s),
  end: (s) => log.push(s ?? 'end'),
})

test('no local mainland Chinese voice rejects without using a remote voice', () => {
  const env = setup([
    { name: 'remote', lang: 'zh-CN', localService: false },
    { name: 'english', lang: 'en-US', localService: true },
    { name: 'traditional', lang: 'zh-TW', localService: true },
  ])
  try {
    const n = new LocalNarrator(true)
    assert.equal(n.available, undefined)
    assert.throws(() => n.speak('你好', events([])), /本地普通话/)
    assert.equal(n.speaking, false)
    assert.equal(env.sent.length, 0)
  } finally {
    env.restore()
  }
})
test('muted local Chinese voice, late callbacks and next utterance have independent lifetimes', () => {
  const env = setup([
      { name: 'ordinary', lang: 'zh-CN', localService: true },
      { name: 'Premium', lang: 'zh-CN', localService: true },
    ]),
    log: string[] = []
  try {
    const n = new LocalNarrator(true)
    n.speak('第一句', events(log))
    const first = env.sent[0]
    assert.equal(first.volume, 0)
    assert.equal(first.lang, 'zh-CN')
    assert.equal(first.voice?.localService, true)
    assert.equal(first.voice?.name, 'Premium')
    first.onstart?.()
    first.onboundary?.({ charIndex: 1, charLength: 1 })
    assert.deepEqual(log, ['start', '一'])
    n.speak('第二句', events(log))
    assert.equal(env.cancelled, 1)
    const second = env.sent[1]
    first.onstart?.()
    first.onboundary?.({ charIndex: 0, charLength: 1 })
    first.onend?.()
    first.onerror?.({ error: 'late' })
    assert.equal(n.speaking, true)
    assert.deepEqual(log, ['start', '一'])
    second.onstart?.()
    second.onend?.()
    second.onend?.()
    assert.equal(n.speaking, false)
    assert.deepEqual(log, ['start', '一', 'start', 'end'])
  } finally {
    env.restore()
  }
})
test('explicit cancel ignores all late callbacks and the next line still completes', () => {
  const env = setup([voice]),
    log: string[] = []
  try {
    const n = new LocalNarrator(true)
    n.speak('第一句', events(log))
    const first = env.sent[0]
    n.cancel()
    n.cancel()
    assert.equal(env.cancelled, 1)
    assert.equal(n.speaking, false)
    first.onstart?.()
    first.onend?.()
    first.onerror?.({ error: 'cancelled' })
    assert.deepEqual(log, [])
    n.speak('下一句', events(log))
    env.sent[1].onstart?.()
    env.sent[1].onend?.()
    assert.deepEqual(log, ['start', 'end'])
    assert.equal(n.speaking, false)
  } finally {
    env.restore()
  }
})
test('rejects invalid text without replacing the current line, and handles engine errors', () => {
  const env = setup([voice]),
    log: string[] = []
  try {
    const n = new LocalNarrator(true)
    n.speak('正在说', events(log))
    assert.throws(() => n.speak('  ', events(log)))
    assert.throws(() => n.speak('长'.repeat(501), events(log)))
    assert.throws(() => n.speak(null as unknown as string, events(log)))
    assert.equal(n.speaking, true)
    assert.equal(env.cancelled, 0)
    env.sent[0].onerror?.({ error: 'audio-busy' })
    assert.deepEqual(log, ['本机朗读停止 · audio-busy'])
    assert.equal(n.speaking, false)
    env.fail()
    assert.throws(() => n.speak('下一句', events(log)), /speech failure/)
    assert.equal(n.speaking, false)
  } finally {
    env.restore()
  }
})
