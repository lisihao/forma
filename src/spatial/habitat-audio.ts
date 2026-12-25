/** Local, non-musical ambience. No context is created until unlock is called by a gesture. */
export type HabitatAudioScene = {
  enabled: boolean
  skin: 'jiangnan-study' | 'modern-studio'
  rain: number
  birds: number
  wind: number
}

export type HabitatAudioLayer = 'rain' | 'birds' | 'wind'
type Layer = HabitatAudioLayer
type Buffers = Record<Layer, AudioBuffer>
const FADE = 1
const unit = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0)

/** Purely local buffers; exposed so their output can be independently measured offline. */
export function synthesizeHabitatBuffers(context: BaseAudioContext): Buffers {
  const seconds = 4,
    rate = context.sampleRate,
    length = Math.floor(seconds * rate)
  let seed = 5831
  const noise = () => {
    seed = (1664525 * seed + 1013904223) >>> 0
    return seed / 2147483648 - 1
  }
  const result = {} as Buffers
  for (const name of ['rain', 'birds', 'wind'] as const) {
    const buffer = context.createBuffer(1, length, rate),
      data = buffer.getChannelData(0)
    let low = 0,
      lower = 0,
      phase = 0
    for (let i = 0; i < length; i++) {
      const t = i / rate,
        n = noise()
      low += 0.025 * (n - low)
      lower += 0.006 * (n - lower)
      // Fade the loop boundary to zero to avoid clicks, without a JS scheduler.
      const edge = Math.min(1, t * 8, (seconds - t) * 8)
      if (name === 'rain') data[i] = (n * 0.22 + low * 0.65) * edge
      else if (name === 'wind') data[i] = lower * (0.55 + 0.3 * Math.sin((t * Math.PI) / 2)) * edge
      else {
        // Short, separated frequency sweeps evoke birds; silence separates calls.
        const local = (t + 0.13) % 1.35
        const env = local < 0.14 ? Math.sin((Math.PI * local) / 0.14) ** 2 : 0
        phase += (2 * Math.PI * (1850 + 650 * Math.sin(local * 17))) / rate
        data[i] = Math.sin(phase) * env * 0.22 * edge
      }
    }
    result[name] = buffer
  }
  return result
}

/** The host may decode its own authorized recordings and pass their AudioBuffers.
 * Buffers loop as supplied; the host is responsible for seamless loop boundaries.
 * This module never fetches or decodes a URL and never creates a context before unlock.
 */
export function createHabitatAudio(
  options: { samples?: Partial<Record<HabitatAudioLayer, AudioBuffer>> } = {},
) {
  const samples = { ...options.samples }
  for (const name of ['rain', 'birds', 'wind'] as const) {
    const sample = samples[name]
    if (
      sample !== undefined &&
      (!sample ||
        typeof sample.getChannelData !== 'function' ||
        !Number.isFinite(sample.sampleRate) ||
        sample.sampleRate <= 0 ||
        !Number.isInteger(sample.length) ||
        sample.length <= 0 ||
        !Number.isInteger(sample.numberOfChannels) ||
        sample.numberOfChannels <= 0)
    ) {
      throw new TypeError(`Invalid ${name} audio sample`)
    }
  }
  const sampleSources = Object.fromEntries(
    (['rain', 'birds', 'wind'] as const).map((name) => [
      name,
      samples[name] ? 'sample' : 'synthesized',
    ]),
  ) as Record<Layer, 'sample' | 'synthesized'>
  let scene: HabitatAudioScene = { enabled: false, skin: 'jiangnan-study', rain: 0, birds: 0, wind: 0 }
  let context: AudioContext | undefined,
    disposed = false,
    unlocked = false,
    yaw = 0
  let timer: ReturnType<typeof setTimeout> | undefined,
    revision = 0,
    error: string | null = null
  let operation = Promise.resolve()
  const gains = {} as Record<Layer, GainNode>,
    panners = {} as Record<Layer, StereoPannerNode>
  let master: GainNode | undefined
  const sources: AudioBufferSourceNode[] = []
  const fail = (e: unknown) => {
    error = e instanceof Error ? e.message : String(e)
  }
  const queue = (fn: () => Promise<void>) => {
    operation = operation.then(fn).catch(fail)
  }
  const ramp = (param: AudioParam, value: number, duration = FADE) => {
    if (!context) return
    const now = context.currentTime
    if (typeof param.cancelAndHoldAtTime === 'function') param.cancelAndHoldAtTime(now)
    else {
      param.cancelScheduledValues(now)
      param.setValueAtTime(param.value, now)
    }
    param.linearRampToValueAtTime(value, now + duration)
  }
  const updatePose = () => {
    if (!context || !master) return
    ramp(panners.rain.pan, Math.sin(yaw + 0.7) * 0.55, 0.08)
    ramp(panners.birds.pan, Math.sin(yaw - 0.8) * 0.8, 0.08)
    ramp(panners.wind.pan, Math.sin(yaw + 0.25) * 0.3, 0.08)
  }
  const update = () => {
    if (!context || !master) return
    const active = scene.enabled
    const study = scene.skin === 'jiangnan-study'
    ramp(gains.rain.gain, active && study ? scene.rain * 0.32 : 0)
    ramp(gains.birds.gain, active && study ? scene.birds * 0.24 : 0)
    ramp(gains.wind.gain, active ? scene.wind * (study ? 0.38 : 0.5) : 0)
    updatePose()
  }
  const initialize = () => {
    if (context) return
    const ctx = new AudioContext()
    context = ctx
    master = ctx.createGain()
    master.gain.value = 0.7
    master.connect(ctx.destination)
    const buffers = synthesizeHabitatBuffers(ctx)
    for (const name of ['rain', 'birds', 'wind'] as const) {
      const source = ctx.createBufferSource(),
        gain = ctx.createGain(),
        pan = ctx.createStereoPanner()
      source.buffer = samples[name] ?? buffers[name]
      source.loop = true
      gain.gain.value = 0
      source.connect(gain)
      gain.connect(pan)
      pan.connect(master)
      source.start()
      sources.push(source)
      gains[name] = gain
      panners[name] = pan
    }
    update()
  }
  const cancelTimer = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  }
  return {
    async unlock() {
      if (disposed) return
      try {
        initialize()
        // Call resume directly within the gesture, before awaiting anything.
        await context!.resume()
        if (disposed) return
        unlocked = context!.state === 'running'
        error = null
        update()
        if (!scene.enabled) {
          const ticket = ++revision
          cancelTimer()
          timer = setTimeout(() => {
            timer = undefined
            queue(async () => {
              if (!disposed && !scene.enabled && ticket === revision && context?.state === 'running')
                await context.suspend()
            })
          }, FADE * 1000)
        }
      } catch (e) {
        fail(e)
        throw e
      }
    },
    set(next: HabitatAudioScene) {
      if (disposed) return
      if (next.skin !== 'jiangnan-study' && next.skin !== 'modern-studio')
        throw new TypeError('Invalid habitat audio skin')
      scene = {
        enabled: Boolean(next.enabled),
        skin: next.skin,
        rain: unit(next.rain),
        birds: unit(next.birds),
        wind: unit(next.wind),
      }
      const ticket = ++revision
      cancelTimer()
      update()
      if (!context || !unlocked) return
      if (scene.enabled)
        queue(async () => {
          if (!disposed && scene.enabled && context?.state === 'suspended') {
            await context.resume()
            update()
          }
        })
      else
        timer = setTimeout(() => {
          timer = undefined
          queue(async () => {
            if (!disposed && !scene.enabled && ticket === revision && context?.state === 'running')
              await context.suspend()
            // A newer enable may have arrived while suspend was pending.
            if (!disposed && scene.enabled && context?.state === 'suspended') {
              await context.resume()
              update()
            }
          })
        }, FADE * 1000)
    },
    impact(x = 0) {
      if (!context || !master || !unlocked || !scene.enabled || context.state !== 'running' || disposed)
        return
      const now = context.currentTime,
        osc = context.createOscillator(),
        gain = context.createGain(),
        pan = context.createStereoPanner()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(860, now)
      osc.frequency.exponentialRampToValueAtTime(260, now + 0.055)
      gain.gain.setValueAtTime(0.0001, now)
      gain.gain.exponentialRampToValueAtTime(0.14, now + 0.004)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13)
      pan.pan.value = Math.max(-1, Math.min(1, (Number.isFinite(x) ? x : 0) + Math.sin(yaw) * 0.3))
      osc.connect(gain)
      gain.connect(pan)
      pan.connect(master)
      osc.start(now)
      osc.stop(now + 0.14)
      osc.onended = () => {
        osc.disconnect()
        gain.disconnect()
        pan.disconnect()
      }
    },
    orient(nextYaw: number) {
      if (!disposed) {
        yaw = Number.isFinite(nextYaw) ? nextYaw : 0
        updatePose()
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      ++revision
      cancelTimer()
      for (const source of sources) {
        source.stop()
        source.disconnect()
      }
      for (const name of ['rain', 'birds', 'wind'] as const) {
        gains[name]?.disconnect()
        panners[name]?.disconnect()
      }
      master?.disconnect()
      if (context && context.state !== 'closed') void context.close().catch(fail)
    },
    diagnostics() {
      return {
        unlocked,
        disposed,
        contextState: context?.state ?? 'uninitialized',
        scene: { ...scene },
        yaw,
        error,
        sampleSources: { ...sampleSources },
      }
    },
  }
}
