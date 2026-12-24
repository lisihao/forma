import type { StudioSession } from './studio'

/** The application clock advances only while a published scene is visible.
 * A repaint never restarts a pending deadline. Hidden time and proposal time
 * are excluded. A new world (including undo) owns a new clock. */
export function activeWorldClock(
  session: StudioSession,
  onAdvance: (layoutChanged: boolean) => void,
  onFailure: (error: unknown) => void,
  time = {
    now: () => performance.now(),
    schedule: (callback: () => void, ms: number) => setTimeout(callback, ms),
    cancel: (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle),
  },
) {
  type Running = { app: typeof session.current; since: number; handle: ReturnType<typeof setTimeout> }
  let running: Running | undefined
  let prior = session.current
  let identity = session.clockIdentity
  let remainder = 0
  function pause() {
    if (!running) return
    time.cancel(running.handle)
    remainder += Math.max(0, time.now() - running.since)
    running = undefined
  }
  function sync(active = true) {
    if (prior !== session.current) {
      pause()
      if (identity !== session.clockIdentity) remainder = 0
      prior = session.current
      identity = session.clockIdentity
    }
    if (!active || session.status !== 'idle' || session.current.project.kind !== 'script') {
      pause()
      return
    }
    if (running) return
    const app = session.current
    const now = app.state.clockSec ?? 0
    const intervals = app.state.tools.flatMap((t) =>
      t.def.event === 'tick' && (t.def.action === 'set' || t.def.action === 'state')
        ? [t.def.intervalSec ?? 1]
        : [],
    )
    if (!intervals.length) return
    const until = Math.min(
      ...intervals.map((interval) => {
        const ratio = now / interval
        return (Math.floor(ratio + Number.EPSILON * 4 * Math.max(1, ratio)) + 1) * interval - now
      }),
    )
    const since = time.now()
    const token: Running = {
      app,
      since,
      handle: time.schedule(
        () => {
          if (running !== token) return
          running = undefined
          if (session.current !== app || session.status !== 'idle') return
          const elapsed = remainder + Math.max(time.now() - since, 0)
          try {
            const previous = JSON.stringify(app.state.layout)
            if (session.advance(Math.round(until * 1e9) / 1e9)) {
              remainder = Math.max(0, elapsed - until * 1000)
              onAdvance(previous !== JSON.stringify(app.state.layout))
              sync()
            }
          } catch (error) {
            remainder = elapsed
            onFailure(error)
          }
        },
        Math.max(1, Math.ceil(until * 1000 - remainder)),
      ),
    }
    running = token
  }
  /** Persist accumulated visible time, including the partial current interval.
   * Pauses scheduling; caller can sync again if the page remains visible.
   * Returns false on failure or when there is nothing eligible to flush. */
  function flush() {
    if (prior !== session.current) {
      pause()
      if (identity !== session.clockIdentity) remainder = 0
      prior = session.current
      identity = session.clockIdentity
    } else pause()
    if (session.status !== 'idle' || remainder < 0.000001) return false
    const app = session.current
    const timers = app.state.tools.filter(
      (t) => t.def.event === 'tick' && (t.def.action === 'set' || t.def.action === 'state'),
    )
    if (!timers.length) return false
    const chunk = Math.min(
      3600,
      Math.min(...timers.map((t) => t.def.intervalSec ?? 1)) * Math.floor(64 / timers.length),
    )
    let advanced = false
    try {
      while (remainder >= 0.000001) {
        const elapsedSec = Math.round(Math.min(chunk, remainder / 1000) * 1e9) / 1e9
        if (elapsedSec <= 0) break
        const previous = JSON.stringify(app.state.layout)
        if (!session.advance(elapsedSec)) break
        remainder = Math.max(0, remainder - elapsedSec * 1000)
        advanced = true
        onAdvance(previous !== JSON.stringify(app.state.layout))
      }
      return advanced
    } catch (error) {
      onFailure(error)
      return false
    }
  }
  return { sync, pause, flush }
}
