/** Local speech is opt-in. The host owns one utterance. Late callbacks from a
 * cancelled or superseded line cannot restart a character's mouth motion. */
export type VoiceEvents = {
  start: () => void
  word: (part: string) => void
  end: (error?: string) => void
}
export class LocalNarrator {
  private active?: SpeechSynthesisUtterance
  private synth?: SpeechSynthesis
  private muted: boolean
  constructor(muted = false) {
    this.muted = muted
    if (typeof window !== 'undefined' && 'speechSynthesis' in window)
      this.synth = window.speechSynthesis
    this.synth?.getVoices()
  }
  get available() {
    const local =
      this.synth?.getVoices().filter((v) => v.localService && /^zh[-_]CN/i.test(v.lang)) ?? []
    return (
      local.find((v) => /高音质|优质|Premium|Enhanced/i.test(v.name)) ??
      local.find((v) => /Tingting|婷婷|Meijia|美嘉/i.test(v.name)) ??
      local[0]
    )
  }
  get speaking() {
    return !!this.active
  }
  cancel() {
    if (!this.active) return
    this.active = undefined
    this.synth?.cancel()
  }
  speak(text: string, events: VoiceEvents) {
    if (!this.synth || !this.available) throw Error('浏览器没有可用的本地普通话语音，请使用字幕')
    if (!text.trim() || text.length > 500) throw Error('请使用 500 字以内的对话')
    this.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    this.active = utterance
    utterance.voice = this.available
    utterance.lang = utterance.voice.lang
    utterance.rate = 1.05
    utterance.pitch = 1.015
    utterance.volume = this.muted ? 0 : 1
    utterance.onstart = () => {
      if (utterance === this.active) events.start()
    }
    utterance.onboundary = (e) => {
      if (utterance === this.active && Number.isInteger(e.charIndex) && e.charIndex >= 0)
        events.word(text.slice(e.charIndex, e.charIndex + Math.max(1, e.charLength || 1)))
    }
    const finish = (error?: string) => {
      if (utterance !== this.active) return
      this.active = undefined
      events.end(error)
    }
    utterance.onend = () => finish()
    utterance.onerror = (e) => finish('本机朗读停止 · ' + e.error)
    try {
      this.synth.speak(utterance)
    } catch (e) {
      this.active = undefined
      throw e
    }
  }
}
