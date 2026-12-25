import { worldSkins, type WorldSkin } from '../composer/world-skins'
/** Local, non-musical ambience. No context is created until unlock is called by a gesture. */
export type HabitatAudioScene = {
  enabled: boolean
  skin: string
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
  return synthesizeMissingBuffers(context, ['rain', 'birds', 'wind']) as Buffers
}

function synthesizeMissingBuffers(
  context: BaseAudioContext,
  names: readonly Layer[],
): Partial<Buffers> {
  const seconds = 4,
    rate = context.sampleRate,
    length = Math.floor(seconds * rate)
  let seed = 5831
  const noise = () => {
    seed = (1664525 * seed + 1013904223) >>> 0
    return seed / 2147483648 - 1
  }
  const result: Partial<Buffers> = {}
  for (const name of names) {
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
 * The optional loader supplies encoded recordings, decoded only after unlock while enabled.
 * The host owns fetching; this module never creates a context before unlock.
 */
export function createHabitatAudio(
  options: {
    samples?: Partial<Record<HabitatAudioLayer, AudioBuffer>>
    recordings?: () => Promise<Record<HabitatAudioLayer, Uint8Array>>
  } = {},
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
      options.recordings ? 'pending' : samples[name] ? 'sample' : 'synthesized',
    ]),
  ) as Record<Layer, 'pending' | 'sample' | 'synthesized' | 'recording'>
  let mix: WorldSkin['mix'] = worldSkins['jiangnan-study'].mix
  let scene: HabitatAudioScene = { enabled: false, skin: 'jiangnan-study', rain: 0, birds: 0, wind: 0 }
  let context: AudioContext | undefined,
    disposed = false,
    unlocked = false,
    yaw = 0
  let timer: ReturnType<typeof setTimeout> | undefined,
    revision = 0,
    error: string | null = null
  let operation = Promise.resolve()
  let loading: Promise<void> | undefined
  let resumeGesture: Promise<void> | undefined
  let decoded: Buffers | undefined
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
    ramp(gains.rain.gain, active ? scene.rain * mix.rain : 0)
    ramp(gains.birds.gain, active ? scene.birds * mix.birds : 0)
    ramp(gains.wind.gain, active ? scene.wind * mix.wind : 0)
    updatePose()
  }
  const connectBuffers = (buffers: Buffers) => {
    if (!context || disposed || !scene.enabled || master) return
    const ctx = context
    const nodes: { source: AudioBufferSourceNode; gain: GainNode; pan: StereoPannerNode }[] = []
    const bus = ctx.createGain()
    try {
      bus.gain.value = 0.7
      for (const name of ['rain', 'birds', 'wind'] as const) {
        const source = ctx.createBufferSource(),
          gain = ctx.createGain(),
          pan = ctx.createStereoPanner()
        nodes.push({ source, gain, pan })
        source.buffer = buffers[name]
        source.loop = true
        gain.gain.value = 0
        source.connect(gain)
        gain.connect(pan)
        pan.connect(bus)
      }
      bus.connect(ctx.destination)
      for (const { source } of nodes) source.start()
    } catch (e) {
      for (const { source, gain, pan } of nodes) {
        try {
          source.stop()
        } catch {
          /* A source may not have started. */
        }
        source.disconnect()
        gain.disconnect()
        pan.disconnect()
      }
      bus.disconnect()
      throw e
    }
    master = bus
    for (const [i, name] of (['rain', 'birds', 'wind'] as const).entries()) {
      sources.push(nodes[i].source)
      gains[name] = nodes[i].gain
      panners[name] = nodes[i].pan
    }
    update()
  }
  const ensureBuffers = (): Promise<void> => {
    if (!context || disposed || !scene.enabled || master) return Promise.resolve()
    if (decoded) {
      connectBuffers(decoded)
      return Promise.resolve()
    }
    if (loading) return loading
    const ctx = context
    const task = (async () => {
      let buffers: Buffers
      if (options.recordings) {
        let encoded: Record<Layer, Uint8Array>
        try {
          encoded = await options.recordings()
        } catch (e) {
          throw new Error(
            `Habitat recordings load failed: ${e instanceof Error ? e.message : String(e)}`,
          )
        }
        if (disposed) return
        const layers = ['rain', 'birds', 'wind'] as const
        buffers = {} as Buffers
        for (const name of layers) {
          const bytes = encoded?.[name]
          if (
            !(bytes instanceof Uint8Array) ||
            bytes.byteLength === 0 ||
            bytes.byteLength > 8 * 1024 * 1024
          )
            throw new TypeError(`Invalid ${name} recording bytes`)
          try {
            // decodeAudioData may detach its input; do not mutate host-owned bytes.
            buffers[name] = await ctx.decodeAudioData(new Uint8Array(bytes).buffer)
          } catch (e) {
            if (disposed) return
            throw new Error(
              `Habitat ${name} recording decode failed: ${e instanceof Error ? e.message : String(e)}`,
            )
          }
          if (disposed) return
        }
      } else {
        const missing = (['rain', 'birds', 'wind'] as const).filter((name) => !samples[name])
        buffers = { ...synthesizeMissingBuffers(ctx, missing), ...samples } as Buffers
      }
      if (disposed) return
      decoded = buffers
      if (options.recordings)
        for (const name of ['rain', 'birds', 'wind'] as const) sampleSources[name] = 'recording'
      error = null
      connectBuffers(buffers)
    })()
    loading = task.finally(() => {
      loading = undefined
    })
    return loading
  }
  const cancelTimer = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  }
  const scheduleSuspend = (ticket: number) => {
    cancelTimer()
    timer = setTimeout(() => {
      timer = undefined
      queue(async () => {
        if (!disposed && !scene.enabled && ticket === revision && context?.state === 'running')
          await context.suspend()
        if (!disposed && scene.enabled && context?.state === 'suspended') {
          await context.resume()
          if (!disposed && scene.enabled) update()
        }
      })
    }, FADE * 1000)
  }
  return {
    async unlock() {
      if (disposed) return
      try {
        // Creation and the first resume are synchronous in the user's gesture.
        if (!context) context = new AudioContext()
        if (!resumeGesture) {
          const resume = context.resume()
          resumeGesture = resume
            .then(() => {
              if (disposed || !context) return
              unlocked = context.state === 'running'
              if (!scene.enabled) scheduleSuspend(++revision)
            })
            .finally(() => {
              resumeGesture = undefined
            })
        }
        const resumed = resumeGesture
        // Invoke the loader only when enabled, after resume was called.
        const ready = scene.enabled ? ensureBuffers() : Promise.resolve()
        await Promise.all([resumed, ready])
        if (disposed) return
        error = null
        if (scene.enabled) {
          await ensureBuffers()
          update()
        } else {
          scheduleSuspend(++revision)
        }
      } catch (e) {
        if (disposed) return
        fail(e)
        throw e
      }
    },
    set(next: HabitatAudioScene, levels?: WorldSkin['mix']) {
      if (disposed) return
      const spec = levels ?? worldSkins[next.skin as keyof typeof worldSkins]?.mix
      if (
        !spec ||
        typeof next.skin !== 'string' ||
        !next.skin ||
        [spec.rain, spec.birds, spec.wind].some((n) => !Number.isFinite(n) || n < 0 || n > 1)
      )
        throw new TypeError('Invalid habitat audio skin')
      mix = { rain: spec.rain, birds: spec.birds, wind: spec.wind }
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
      if (scene.enabled) {
        // Loading is shared between repeated enables; failures are visible and retryable.
        void ensureBuffers().catch((e) => {
          if (!disposed) fail(e)
        })
        queue(async () => {
          if (!disposed && scene.enabled && context?.state === 'suspended') {
            await context.resume()
            if (!disposed && scene.enabled) update()
          }
        })
      } else scheduleSuspend(ticket)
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
      master = undefined
      decoded = undefined
      sources.length = 0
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
        connected: !!master,
        levels: master
          ? { rain: gains.rain.gain.value, birds: gains.birds.gain.value, wind: gains.wind.gain.value }
          : null,
        pan: master
          ? {
              rain: panners.rain.pan.value,
              birds: panners.birds.pan.value,
              wind: panners.wind.pan.value,
            }
          : null,
      }
    },
  }
}
