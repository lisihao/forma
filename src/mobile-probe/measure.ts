import {
  cadence,
  continueWheelSampling,
  wheelWindow,
  scenes,
  targets,
  viewport,
  type Scene,
  type Mode,
  type Source,
  type Measurement,
} from './receipt'

// Read the production ?diagnostics surface only at boundaries. Its getter also
// builds an archive, so reading it on each animation frame would bias the sample.
type Habitat = {
  spec: { meta: { id: string } }
  pluginErrors: unknown[]
  stage?: {
    metrics: { frames: number; dpr: number; queued: boolean }
    animated: boolean
    guide?: { ready?: boolean }
    outdoor?: { mapped?: boolean; panorama?: boolean }
    widgets: Record<string, { phase?: string } | undefined>
  }
}
type Frame = Window & typeof globalThis & { __habitat?: Habitat }
type Phase = 'loading' | 'wheel' | 'drag' | 'settling' | 'idle'

function observe(w: Frame, canvas: HTMLCanvasElement, gl: Measurement['webgl']) {
  const original = w.requestAnimationFrame
  const clock = { requests: 0, callbacks: 0, stamps: [] as number[] }
  w.requestAnimationFrame = (cb) => {
    clock.requests++
    return original.call(w, (time) => {
      clock.callbacks++
      if (clock.stamps.at(-1) !== time) clock.stamps.push(time)
      cb.call(w, time)
    })
  }
  canvas.addEventListener('webglcontextlost', () => {
    gl.lostEvents++
    gl.contextLost = true
  })
  canvas.addEventListener('webglcontextrestored', () => {
    gl.restoredEvents++
    gl.contextLost = false
  })
  return clock
}

type Drag =
  | { phase: 'waiting' }
  | {
      phase: 'active' | 'released' | 'cancelled'
      id: number
      input: string
      start: number
      moves: number
    }

function trackDrag(canvas: HTMLCanvasElement, stamps: number[]) {
  let drag: Drag = { phase: 'waiting' }
  canvas.addEventListener('pointerdown', (event) => {
    if (!event.isTrusted || event.button || drag.phase !== 'waiting') return
    stamps.length = 0
    drag = {
      phase: 'active',
      id: event.pointerId,
      input: event.pointerType,
      start: performance.now(),
      moves: 0,
    }
  })
  canvas.addEventListener('pointermove', (event) => {
    if (event.isTrusted && drag.phase === 'active' && drag.id === event.pointerId) drag.moves++
  })
  for (const type of ['pointerup', 'pointercancel'] as const)
    canvas.addEventListener(type, (event) => {
      if (event.isTrusted && drag.phase === 'active' && drag.id === event.pointerId)
        drag = { ...drag, phase: type === 'pointerup' ? 'released' : 'cancelled' }
    })
  return (): Drag => drag
}

export async function measure(
  scene: Scene,
  source: Source,
  mode: Mode,
  dialog: HTMLDialogElement,
  signal: AbortSignal,
): Promise<Measurement> {
  const result: Measurement = {
    scene,
    source,
    mode,
    started: new Date().toISOString(),
    outcome: 'error',
    hostViewport: viewport(window),
    webgl: { available: null, extensions: null, contextLost: null, lostEvents: 0, restoredEvents: 0 },
  }
  if (!window.crypto?.subtle)
    return {
      ...result,
      error: '缺少 Web Crypto，场景资源无法校验。请使用受信任的 HTTPS 或 localhost。',
    }
  const frame = document.createElement('iframe')
  frame.title = scenes[scene]
  frame.src = './habitat.html?diagnostics#' + scene
  function show(phase: Phase, message: string) {
    dialog.dataset.phase = phase
    dialog.querySelector('#step')!.textContent = scenes[scene] + '　' + message
  }
  show('loading', '正在加载场景…')
  dialog.append(frame)
  const w = frame.contentWindow as Frame
  const delay = async (ms: number) => {
    await new Promise((ok) => setTimeout(ok, ms))
    signal.throwIfAborted()
    if (document.hidden || w.document.hidden) throw Error('页面进入后台，请回到前台重测')
    if (result.webgl.contextLost) throw Error('WebGL2 上下文丢失，请重测')
  }
  const deadline = performance.now() + 60_000
  const checkTime = () => {
    if (performance.now() > deadline) throw Error('场景加载超时，请检查网络和 WebGL2 后重测')
  }
  try {
    while (!w.document.querySelector('#scene')) {
      await delay(50)
      checkTime()
      if (
        w.location.href !== 'about:blank' &&
        w.document.readyState === 'complete' &&
        !w.document.querySelector('#scene')
      )
        throw Error('生产入口未返回场景')
    }
    const canvas = w.document.querySelector<HTMLCanvasElement>('#scene')!
    const entry = w.document.querySelector<HTMLScriptElement>('script[type="module"][src]')
    if (entry) result.entryScript = new URL(entry.src).pathname
    const clock = observe(w, canvas, result.webgl)
    const read = () => {
      const view = w.__habitat
      if (view && (w.location.hash !== '#' + scene || view.spec.meta.id !== scene))
        throw Error('场景与所选入口不一致')
      if (view?.pluginErrors.length) throw Error('场景插件加载异常，数量 ' + view.pluginErrors.length)
      return view?.stage
    }
    const ready = () => {
      const s = read()
      if (!s?.metrics.frames || !s.guide?.ready) return false
      if (scene === 'co-built-home') return !!s.outdoor?.panorama
      if (scene !== 'living-mechanics' && !s.outdoor?.mapped) return false
      return Object.values(s.widgets).every((widget) => widget?.phase === 'ready')
    }
    while (!ready()) {
      const message = w.document.querySelector('#loading')?.textContent ?? ''
      if (!w.WebGL2RenderingContext) {
        result.webgl.available = false
        throw Error('浏览器不支持 WebGL2')
      }
      if (message.includes('无法打开')) throw Error(message.slice(0, 140))
      checkTime()
      await delay(120)
    }
    // Use the renderer's existing context; never create a second test canvas.
    const gl = canvas.getContext('webgl2')
    result.webgl.available = !!gl
    if (!gl) throw Error('场景没有 WebGL2 上下文')
    result.webgl.extensions = gl.getSupportedExtensions()?.sort() ?? null
    result.webgl.contextLost = gl.isContextLost()
    const stage = () => {
      const s = read()
      if (!s || !canvas.isConnected || gl.isContextLost()) throw Error('场景或 WebGL2 上下文已断开')
      return s
    }
    const settled = () => {
      const s = stage()
      return !s.animated && !s.metrics.queued
    }
    async function settle() {
      const limit = performance.now() + 10_000
      while (!settled() && performance.now() < limit) await delay(125)
      return settled()
    }
    await settle()
    result.viewport = viewport(w)
    result.rendererDpr = stage().metrics.dpr
    result.targets = targets(w)
    const frames = stage().metrics.frames
    clock.stamps.length = 0
    let start = performance.now(),
      events = 0,
      input = 'scripted-wheel',
      initialWindow: NonNullable<Measurement['interaction']>['initialWindow']
    if (mode === 'wheel') {
      show('wheel', '自动缩放中，请勿触碰')
      // The parent uses timers. Only the production window requests frames.
      let continueSampling = true
      let sampledStamps = -1,
        rendered = 0
      do {
        const deltaY = events % 16 < 8 ? -8 : 8
        canvas.dispatchEvent(new w.WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }))
        events++
        await delay(16)
        const elapsed = performance.now() - start
        if (
          !initialWindow &&
          elapsed >= 12_000 &&
          (clock.stamps.length < 8 || stage().metrics.frames - frames < 6)
        ) {
          initialWindow = wheelWindow(elapsed, events, stage().metrics.frames - frames, clock.stamps)
        }
        // Reading __habitat constructs an archive. Only inspect frame counts
        // once enough rAF timestamps exist to possibly finish the sample.
        if (elapsed >= 1600 && clock.stamps.length >= 8 && sampledStamps !== clock.stamps.length) {
          sampledStamps = clock.stamps.length
          rendered = stage().metrics.frames - frames
        }
        continueSampling = continueWheelSampling(elapsed, clock.stamps.length, rendered)
      } while (continueSampling)
    } else {
      const gesture = trackDrag(canvas, clock.stamps)
      show('drag', '在画面空白处连续拖动约 2 秒后松手')
      while (true) {
        await delay(40)
        const g = gesture()
        if (g.phase === 'cancelled') throw Error('拖动被中断，请重测')
        if (g.phase === 'released') {
          if (!g.moves) throw Error('没有检测到拖动，请连续拖动后松手')
          start = g.start
          events = g.moves
          input = g.input
          break
        }
        if (performance.now() - start > 30_000) throw Error('未完成手动拖动，请重测')
      }
    }
    result.interaction = {
      input,
      events,
      durationMs: Math.round(performance.now() - start),
      ...cadence(clock.stamps),
      renderedFrames: stage().metrics.frames - frames,
      ...(initialWindow ? { initialWindow } : {}),
    }
    show('settling', '等待动画结束…')
    const stable = await settle()
    show('idle', '正在检测静止帧请求…')
    const before = {
      frames: stage().metrics.frames,
      requests: clock.requests,
      callbacks: clock.callbacks,
    }
    const time = performance.now()
    await delay(1100)
    const durationMs = Math.floor(performance.now() - time)
    const renderedFrames = stage().metrics.frames - before.frames
    const requests = clock.requests - before.requests,
      callbacks = clock.callbacks - before.callbacks
    result.idle = {
      durationMs,
      requests,
      callbacks,
      renderedFrames,
      settled: stable,
      zeroRaf: stable && settled() && durationMs >= 1000 && !requests && !callbacks && !renderedFrames,
    }
    if (
      w.innerWidth !== result.viewport.innerWidth ||
      w.innerHeight !== result.viewport.innerHeight ||
      w.devicePixelRatio !== result.viewport.devicePixelRatio
    )
      throw Error('检测期间视口变化，请重测')
    result.webgl.contextLost = gl.isContextLost()
    result.outcome = 'measured'
  } catch (error) {
    if (signal.aborted) result.outcome = 'cancelled'
    result.error = error instanceof Error ? error.message : String(error)
    if (frame.contentDocument?.body && frame.contentDocument.querySelector('#scene'))
      result.viewport ??= viewport(w)
  } finally {
    // Removing the browsing context drops all of its observers and scheduled work.
    frame.remove()
  }
  return result
}
