import { chromium } from 'playwright-core'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'

process.on('uncaughtException', () => {
  console.error('Benchmark failed; verify the local page, browser and frame interface.')
  process.exit(1)
})
process.on('unhandledRejection', () => {
  console.error('Benchmark failed; verify the local page, browser and frame interface.')
  process.exitCode = 1
})

const exec = promisify(execFile)
const mode = process.env.FORMA_BENCH_MODE ?? 'places'
if (!['places', 'table'].includes(mode)) throw new Error('FORMA_BENCH_MODE must be places or table')
const apiName = mode === 'table' ? 'forma' : 'places'
const viewport = mode === 'table' ? { width: 1440, height: 900 } : { width: 1280, height: 800 }
const url =
  process.env.FORMA_PLACES_URL ??
  (mode === 'table' ? 'http://127.0.0.1:5350/table.html' : 'http://127.0.0.1:5350/places.html')
let address
try {
  address = new URL(url)
} catch {
  throw new Error('Invalid benchmark URL')
}
if (
  address.protocol !== 'http:' ||
  !['127.0.0.1', 'localhost', '[::1]'].includes(address.hostname) ||
  address.username ||
  address.password
)
  throw new Error('Benchmark URL must be local loopback HTTP without credentials')
const output =
  process.env.FORMA_PLACES_BENCH_OUT ??
  (mode === 'table' ? 'test-results/places/table-bench.json' : 'test-results/places/bench.json')
const setting = (name, fallback, min, max) => {
  const value = process.env[name] === undefined ? fallback : Number(process.env[name])
  if (!Number.isFinite(value) || value < min || value > max)
    throw new Error(`${name} must be ${min}–${max}`)
  return value
}
const motionMs = setting('FORMA_PLACES_MOTION_MS', 4000, 200, 60000)
const idleMs = setting('FORMA_PLACES_IDLE_MS', 5000, 200, 60000)
const intervalMs = setting('FORMA_PLACES_SAMPLE_MS', 500, 100, 5000)
const timeoutMs = setting('FORMA_PLACES_TIMEOUT_MS', 120000, 1000, 600000)
const energyBinary = resolve('.local/measure/places-energy')
await mkdir(dirname(energyBinary), { recursive: true })
await exec('cc', [
  '-std=c11',
  '-D_DARWIN_C_SOURCE',
  '-Wall',
  '-Wextra',
  '-Werror',
  '-O2',
  'tools/places-energy.c',
  '-o',
  energyBinary,
])
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: [
    '--disable-gpu',
    '--disable-webgl',
    '--disable-3d-apis',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-domain-reliability',
  ],
})
const context = await browser.newContext({
  viewport,
  deviceScaleFactor: 1,
})
await context.route('**/*', (route) => {
  let request
  try {
    request = new URL(route.request().url())
  } catch {
    return route.abort('blockedbyclient')
  }
  if (
    (request.protocol === 'http:' || request.protocol === 'https:') &&
    ['127.0.0.1', 'localhost', '[::1]'].includes(request.hostname)
  )
    return route.continue()
  return route.abort('blockedbyclient')
})
const page = await context.newPage()
const cdp = await browser.newBrowserCDPSession()
const percentile = (values, p) => {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.ceil(p * sorted.length) - 1]
}
const waitReady = async (quality, after = -1) => {
  await page.waitForFunction(
    ({ quality, after }) => {
      const f = window[window.__formaBenchApi]?.frame
      return (
        window[window.__formaBenchApi]?.idle === true &&
        f?.phase === 'clear' &&
        (!quality || f.quality === quality) &&
        f.rid > after
      )
    },
    { quality, after },
    { timeout: timeoutMs },
  )
}
async function snapshot() {
  const takenAt = performance.now()
  const { processInfo } = await cdp.send('SystemInfo.getProcessInfo')
  const byPid = new Map(
    processInfo.filter((p) => Number.isInteger(p.id) && p.id > 0).map((p) => [p.id, p]),
  )
  if (![...byPid.values()].some((p) => p.type === 'browser'))
    throw new Error('CDP did not report the launched browser process')
  const pids = [...byPid.keys()].sort((a, b) => a - b)
  const rows = []
  for (let i = 0; i < pids.length; i += 128) {
    try {
      const { stdout } = await exec(energyBinary, pids.slice(i, i + 128).map(String), {
        maxBuffer: 1024 * 1024,
      })
      rows.push(...JSON.parse(stdout))
    } catch (error) {
      if (error.stdout) {
        try {
          rows.push(...JSON.parse(error.stdout))
          continue
        } catch {}
      }
      throw error
    }
  }
  let rss = null
  if (pids.length) {
    try {
      const { stdout } = await exec('ps', ['-o', 'pid=,rss=', '-p', pids.join(',')])
      const mem = new Map(
        stdout
          .trim()
          .split('\n')
          .map((line) => line.trim().split(/\s+/).map(Number))
          .filter((x) => x.length === 2 && x.every(Number.isFinite)),
      )
      if (pids.every((pid) => mem.has(pid))) {
        const verified = []
        for (let i = 0; i < pids.length; i += 128) {
          const { stdout: check } = await exec(energyBinary, pids.slice(i, i + 128).map(String))
          verified.push(...JSON.parse(check))
        }
        const identities = new Map(rows.map((row) => [row.pid, row]))
        if (
          verified.every(
            (row) =>
              row.ok && identities.get(row.pid)?.ok && row.start === identities.get(row.pid).start,
          )
        )
          rss = pids.reduce((a, pid) => a + mem.get(pid) * 1024, 0)
      }
    } catch {}
  }
  return {
    atMs: takenAt,
    elapsedMs: performance.now() - takenAt,
    processInfo: [...byPid.values()].map((p) => ({
      id: p.id,
      type: /^[a-zA-Z0-9 ._-]{1,80}$/.test(p.type) ? p.type : 'other',
      cpuTime: Number.isFinite(p.cpuTime) ? p.cpuTime : null,
    })),
    counters: rows,
    observedRssBytes: rss,
  }
}
function summarize(samples) {
  const issues = []
  let energy = 0n,
    cpuSeconds = 0
  let covered = 0
  for (let i = 1; i < samples.length; i++) {
    const previous = samples[i - 1],
      current = samples[i]
    const a = new Map(previous.counters.map((x) => [x.pid, x]))
    const b = new Map(current.counters.map((x) => [x.pid, x]))
    const ca = new Map(previous.processInfo.map((x) => [x.id, x]))
    const cb = new Map(current.processInfo.map((x) => [x.id, x]))
    if (!a.size || a.size !== b.size || [...a.keys()].some((id) => !b.has(id)))
      issues.push('process set changed or empty')
    for (const [pid, start] of a) {
      const end = b.get(pid),
        c0 = ca.get(pid),
        c1 = cb.get(pid)
      if (!start.ok || !end?.ok || start.start !== end.start) {
        issues.push('counter unavailable, process exited, or PID reused')
        continue
      }
      const delta = BigInt(end.energyNj) - BigInt(start.energyNj)
      if (delta < 0n) {
        issues.push('energy counter decreased')
        continue
      }
      energy += delta
      if (
        !c0 ||
        !c1 ||
        !Number.isFinite(c0.cpuTime) ||
        !Number.isFinite(c1.cpuTime) ||
        c1.cpuTime < c0.cpuTime
      )
        issues.push('CPU time unavailable or decreased')
      else cpuSeconds += c1.cpuTime - c0.cpuTime
      covered++
    }
  }
  const uniqueIssues = [...new Set(issues)]
  const any = covered > 0
  const rss = samples.map((s) => s.observedRssBytes)
  const rssReliable =
    !uniqueIssues.length &&
    rss.every((v) => v !== null) &&
    samples.every((s) => s.counters.every((c) => c.ok))
  return {
    cpuSeconds: any && !uniqueIssues.length ? cpuSeconds : null,
    energyJ: any && !uniqueIssues.length && energy > 0n ? Number(energy) / 1e9 : null,
    energyNj: any && !uniqueIssues.length && energy > 0n ? energy.toString() : null,
    counterSpanMs: samples.length > 1 ? samples.at(-1).atMs - samples[0].atMs : null,
    zeroEnergyInterpretation:
      energy === 0n ? 'zero delta may indicate idle or unsupported accounting; energyJ withheld' : null,
    partialObservedCpuSeconds: any ? cpuSeconds : null,
    partialObservedEnergyJ: any ? Number(energy) / 1e9 : null,
    observedPeakRssBytes: rssReliable ? Math.max(...rss) : null,
    completeAtPolls: any && !uniqueIssues.length,
    issues: uniqueIssues,
    samples,
    limitation:
      'Only processes reported by this launched browser CDP at polling instants; short-lived processes can be missed. CPU energy is OS-attributed, not whole-machine energy. RSS is a sampled summed RSS, not an instantaneous true peak or unique memory.',
  }
}
async function measure(action) {
  const samples = [await snapshot()]
  let stopped = false,
    wake = null,
    pollingError = null
  const poll = (async () => {
    while (!stopped) {
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          wake = null
          resolve()
        }, intervalMs)
        wake = () => {
          clearTimeout(timer)
          wake = null
          resolve()
        }
      })
      if (stopped) break
      try {
        samples.push(await snapshot())
      } catch (e) {
        pollingError = e?.code ?? 'collection error'
        break
      }
    }
  })()
  let value, actionError
  try {
    value = await action()
  } catch (e) {
    actionError = e
  }
  stopped = true
  wake?.()
  await poll
  try {
    samples.push(await snapshot())
  } catch (e) {
    pollingError = e?.code ?? 'collection error'
  }
  if (actionError) throw actionError
  const resources = summarize(samples)
  if (pollingError) {
    resources.issues.push(`sampling failed: ${pollingError}`)
    resources.completeAtPolls = false
    resources.cpuSeconds = null
    resources.energyJ = null
    resources.energyNj = null
    resources.observedPeakRssBytes = null
  }
  return { value, resources }
}
try {
  await page.addInitScript((api) => {
    window.__formaBenchApi = api
    window.__placesBench = { frames: [] }
    window.addEventListener('forma:frame', (e) => {
      const f = e.detail
      if (!f || !Number.isFinite(f.rid) || !['clear', 'motion'].includes(f.phase)) return
      const safe = {}
      for (const key of [
        'w',
        'h',
        'ms',
        'workers',
        'tests',
        'solids',
        'triangles',
        'meshMs',
        'rid',
        'revision',
      ])
        if (Number.isFinite(f[key])) safe[key] = f[key]
      safe.phase = f.phase
      if (['eco', 'balanced', 'fine'].includes(f.quality)) safe.quality = f.quality
      window.__placesBench.frames.push({ at: performance.now(), ...safe })
    })
  }, apiName)
  const startupMeasure = await measure(async () => {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs })
    await page.waitForFunction(
      () => {
        const api = window[window.__formaBenchApi]
        return api && typeof api.quality === 'function' && typeof api.look === 'function'
      },
      null,
      { timeout: timeoutMs },
    )
    await waitReady(null)
    return await page.evaluate(() => {
      const all = window.__placesBench.frames
      return {
        firstFrame: all[0] ?? null,
        firstClearFrame: all.find((f) => f.phase === 'clear') ?? null,
        firstReadyAtMs: performance.now(),
        timelineOrigin: 'navigation performance.timeOrigin',
      }
    })
  })
  const startup = { ...startupMeasure.value, resources: startupMeasure.resources }
  if (!startup.firstFrame || !startup.firstClearFrame)
    throw new Error('Initial frames were not emitted via forma:frame')
  const rounds = []
  for (const quality of ['balanced', 'eco', 'eco', 'balanced', 'balanced', 'eco', 'fine']) {
    const previous = await page.evaluate(() => window[window.__formaBenchApi].frame?.rid ?? -1)
    await page.evaluate((q) => {
      window[window.__formaBenchApi].quality(q)
      window[window.__formaBenchApi].look(0, -0.16)
    }, quality)
    try {
      await waitReady(quality, previous)
    } catch {
      const state = await page.evaluate(() => ({
        idle: window[window.__formaBenchApi]?.idle,
        frame: window[window.__formaBenchApi]?.frame && {
          phase: window[window.__formaBenchApi].frame.phase,
          rid: window[window.__formaBenchApi].frame.rid,
          quality: window[window.__formaBenchApi].frame.quality,
        },
      }))
      throw new Error(`Clear-frame readiness timed out for ${quality}: ${JSON.stringify(state)}`)
    }
    const idle = await measure(async () => {
      const at = await page.evaluate(() => ({
        time: performance.now(),
        index: window.__placesBench.frames.length,
      }))
      await page.waitForTimeout(idleMs)
      return await page.evaluate(
        (start) => ({
          durationMs: performance.now() - start.time,
          frames: window.__placesBench.frames.slice(start.index),
          idle: window[window.__formaBenchApi].idle,
        }),
        at,
      )
    })
    const motion = await measure(() =>
      page.evaluate(
        (duration) =>
          new Promise((resolve) => {
            const frames = window.__placesBench.frames
            const index = frames.length
            const start = performance.now()
            let finalLook = start
            const step = (now) => {
              const t = Math.min(1, (now - start) / duration)
              if (t < 1) {
                const angle = 2 * Math.PI * t
                window[window.__formaBenchApi].look(
                  0.52 * Math.sin(angle),
                  -0.16 + 0.1 * Math.sin(angle),
                )
                finalLook = performance.now()
                requestAnimationFrame(step)
              } else resolve({ start, end: performance.now(), finalLook, index })
            }
            requestAnimationFrame(step)
          }),
        motionMs,
      ),
    )
    const end = motion.value
    const clearMeasure = await measure(async () => {
      const sampleStart = await page.evaluate(() => performance.now())
      await waitReady(quality)
      return await page.evaluate(
        ({ end, sampleStart }) => {
          const frames = window.__placesBench.frames.slice(end.index)
          return {
            frames,
            clear:
              frames.find(
                (f) =>
                  f.rid === window[window.__formaBenchApi].frame?.rid &&
                  f.phase === 'clear' &&
                  f.at >= end.finalLook,
              ) ?? null,
            readyAt: performance.now(),
            sampleStart,
          }
        },
        { end, sampleStart },
      )
    })
    const final = clearMeasure.value
    // The first resource sample starts after the last look; it cannot cover
    // work performed between the final look and the beginning of sampling.
    clearMeasure.resources.issues.push(
      'clear-resource sampling starts after the last look; full clear energy unavailable',
    )
    clearMeasure.resources.cpuSeconds = null
    clearMeasure.resources.energyJ = null
    clearMeasure.resources.energyNj = null
    clearMeasure.resources.observedPeakRssBytes = null
    if (!final.clear) throw new Error(`No settled clear frame after ${quality} motion`)
    const presented = final.frames.filter(
      (f) => f.phase === 'motion' && f.at >= end.start && f.at <= end.end,
    )
    const framesMs = presented.map((f) => f.ms).filter(Number.isFinite)
    const intervals = presented
      .slice(1)
      .map((f, i) => f.at - presented[i].at)
      .filter((x) => Number.isFinite(x) && x > 0)
    rounds.push({
      quality,
      idle: {
        durationMs: idle.value.durationMs,
        emittedFrames: idle.value.frames.length,
        frames: idle.value.frames,
        endedIdle: idle.value.idle,
        resources: idle.resources,
      },
      motion: {
        durationMs: end.end - end.start,
        presentedFrames: presented.length,
        presentedFps: presented.length / ((end.end - end.start) / 1000),
        renderMsP50: percentile(framesMs, 0.5),
        renderMsP95: percentile(framesMs, 0.95),
        frameIntervalMsP50: percentile(intervals, 0.5),
        frameIntervalMsP95: percentile(intervals, 0.95),
        resolutions: [...new Set(presented.map((f) => `${f.w}x${f.h}`))],
        frames: presented,
        resources: motion.resources,
      },
      clear: {
        frame: final.clear,
        afterLastLookMs: final.clear.at - end.finalLook,
        idleReadyAfterLastLookMs: final.readyAt - end.finalLook,
        resources: clearMeasure.resources,
      },
    })
  }
  const summaries = Object.fromEntries(
    ['balanced', 'eco', 'fine'].map((quality) => {
      const items = rounds.filter((r) => r.quality === quality)
      const median = (fn) =>
        percentile(
          items.map(fn).filter((v) => Number.isFinite(v)),
          0.5,
        )
      return [
        quality,
        {
          rounds: items.length,
          idleEnergyValidRounds: items.filter((r) => r.idle.resources.energyJ !== null).length,
          motionEnergyValidRounds: items.filter((r) => r.motion.resources.energyJ !== null).length,
          motionCpuValidRounds: items.filter((r) => r.motion.resources.cpuSeconds !== null).length,
          motionFpsMedian: median((r) => r.motion.presentedFps),
          renderMsP50Median: median((r) => r.motion.renderMsP50),
          renderMsP95Median: median((r) => r.motion.renderMsP95),
          idleFramesMedian: median((r) => r.idle.emittedFrames),
          idleEnergyJMedian: median((r) => r.idle.resources.energyJ),
          motionEnergyJMedian: median((r) => r.motion.resources.energyJ),
          motionCpuSecondsMedian: median((r) => r.motion.resources.cpuSeconds),
          clearAfterMotionMsMedian: median((r) => r.clear.afterLastLookMs),
        },
      ]
    }),
  )
  const result = {
    schema: 1,
    mode,
    createdAt: new Date().toISOString(),
    targetOrigin: address.origin,
    chromeVersion: browser.version(),
    viewport: { ...viewport, deviceScaleFactor: 1 },
    flags: [
      '--disable-gpu',
      '--disable-webgl',
      '--disable-3d-apis',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-domain-reliability',
    ],
    parameters: { motionMs, idleMs, intervalMs, timeoutMs },
    pairing: 'balanced/eco, eco/balanced, balanced/eco, fine',
    startup,
    summaries,
    rounds,
  }
  await mkdir(dirname(output), { recursive: true })
  await writeFile(output, JSON.stringify(result, null, 2) + '\n')
  for (const round of rounds) {
    console.log(
      `${round.quality}: idle ${round.idle.emittedFrames} frames, ${round.idle.resources.energyJ ?? 'unavailable'} J; motion ${round.motion.presentedFps.toFixed(2)} fps, ${round.motion.resources.cpuSeconds ?? 'unavailable'} CPU-s, ${round.motion.resources.energyJ ?? 'unavailable'} J; settled clear ${round.clear.afterLastLookMs.toFixed(1)} ms`,
    )
  }
  console.log('Benchmark JSON saved')
} finally {
  await context.close()
  await browser.close()
}
