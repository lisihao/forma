import { sampleRate, synth, type Station } from './sound'
export function player() {
  let context: AudioContext | undefined,
    source: AudioBufferSourceNode | undefined,
    level: GainNode | undefined
  const tracks = new Map<Station, AudioBuffer>()
  let probe: AnalyserNode | undefined
  async function unlock() {
    context ??= new AudioContext()
    if (context.state === 'suspended') await context.resume()
    if (context.state !== 'running') throw Error('浏览器尚未允许音频，请点播放。')
    return context
  }
  function stop() {
    if (source) {
      source.stop()
      source.disconnect()
      source = undefined
    }
    level?.disconnect()
    probe?.disconnect()
    probe = undefined
    level = undefined
  }
  async function tune(station: Station, signal: AbortSignal) {
    const ctx = await unlock()
    signal.throwIfAborted()
    let audio = tracks.get(station)
    if (!audio) {
      const stereo = synth(station)
      audio = ctx.createBuffer(2, stereo[0].length, sampleRate)
      stereo.forEach((data, i) => audio!.getChannelData(i).set(data))
      tracks.set(station, audio)
    }
    stop()
    const current = (source = ctx.createBufferSource())
    level = ctx.createGain()
    probe = ctx.createAnalyser()
    level.gain.setValueAtTime(0, ctx.currentTime)
    level.gain.linearRampToValueAtTime(0.46, ctx.currentTime + 0.12)
    current.buffer = audio
    current.loop = true
    current.connect(level).connect(probe).connect(ctx.destination)
    current.start()
    signal.addEventListener(
      'abort',
      () => {
        if (current === source) stop()
      },
      { once: true },
    )
    return { application: 'Web Audio', playing: true, station, sampleRate, duration: audio.duration }
  }
  function meter() {
    if (!probe || !source || context?.state !== 'running') return 0
    const buffer = new Float32Array(probe.fftSize)
    probe.getFloatTimeDomainData(buffer)
    return Math.sqrt(buffer.reduce((n, x) => n + x * x, 0) / buffer.length)
  }
  return {
    tune,
    stop,
    unlock,
    meter,
    async pause() {
      if (context?.state === 'running') await context.suspend()
    },
    async resume() {
      if (source) await unlock()
    },
    dispose() {
      stop()
      tracks.clear()
      void context?.close().catch(() => {})
      context = undefined
    },
  }
}
