import { chromium } from 'playwright-core'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'

// The page must already be served. The benchmark never starts a server or invokes a model.
const exec = promisify(execFile)
const base = new URL(process.env.FORMA_URL ?? 'http://127.0.0.1:5350/')
if (
  base.protocol !== 'http:' ||
  !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname) ||
  base.username ||
  base.password
)
  throw Error('FORMA_URL must be a loopback HTTP URL without credentials')
const output = resolve(process.env.FORMA_BENCH_OUT ?? 'test-results/lab/bench-dev/bench.json')
function setting(name, fallback, min, max) {
  const n = process.env[name] === undefined ? fallback : Number(process.env[name])
  if (!Number.isInteger(n) || n < min || n > max)
    throw Error(`${name} must be an integer from ${min} to ${max}`)
  return n
}
const rounds = setting('FORMA_BENCH_ROUNDS', 3, 1, 20)
const motionMs = setting('FORMA_BENCH_MOTION_MS', 3500, 300, 60000)
const idleMs = setting('FORMA_BENCH_IDLE_MS', 2200, 2000, 60000)
const probe = resolve('.local/measure/lab-energy')
let probeAvailable = process.platform === 'darwin'
if (probeAvailable) {
  await mkdir(dirname(probe), { recursive: true })
  try {
    await exec('cc', [
      '-std=c11',
      '-D_DARWIN_C_SOURCE',
      '-Wall',
      '-Wextra',
      '-Werror',
      '-O2',
      'tools/places-energy.c',
      '-o',
      probe,
    ])
  } catch (e) {
    console.warn('Energy sampling unavailable:', e.message)
    probeAvailable = false
  }
}
const median = (values) => {
  const a = values.filter(Number.isFinite).sort((x, y) => x - y)
  return a.length ? (a[(a.length - 1) >> 1] + a[a.length >> 1]) / 2 : null
}
async function run(backend, round) {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: [
      ...(backend === 'cpu' ? ['--disable-gpu', '--disable-webgl', '--disable-3d-apis'] : []),
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-domain-reliability',
    ],
  })
  try {
    const cdp = await browser.newBrowserCDPSession()
    const hardware = await cdp.send('SystemInfo.getInfo')
    const context = await browser.newContext({
      viewport: { width: 1280, height: 820 },
      deviceScaleFactor: 1,
    })
    const blocked = [],
      modelRequests = []
    await context.route('**/*', (route) => {
      const request = new URL(route.request().url())
      if (request.origin === base.origin && request.pathname.startsWith('/api/models/')) {
        modelRequests.push({ path: request.pathname, method: route.request().method() })
        if (request.pathname === '/api/models/status' && route.request().method() === 'GET')
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: '{"available":false}',
          })
        return route.abort('blockedbyclient')
      }
      if (request.origin === base.origin) return route.continue()
      blocked.push(request.origin)
      return route.abort('blockedbyclient')
    })
    const page = await context.newPage()
    await page.addInitScript(() => {
      window.__labBench = { frames: [], pointerId: null }
      document.addEventListener(
        'pointerdown',
        (e) => {
          window.__labBench.pointerId = e.pointerId
        },
        true,
      )
      document.addEventListener('DOMContentLoaded', () => {
        const stage = document.querySelector('#stage')
        const observe = new MutationObserver((records) => {
          if (!records.some((r) => r.attributeName === 'data-frames')) return
          const canvas = document.querySelector('#surface canvas')
          window.__labBench.frames.push({
            at: performance.now(),
            frames: Number(stage.dataset.frames),
            phase: stage.dataset.phase,
            renderer: stage.dataset.renderer,
            width: canvas?.width,
            height: canvas?.height,
            backend: canvas?.dataset.backend,
          })
        })
        observe.observe(stage, { attributes: true, attributeFilter: ['data-frames'] })
      })
    })
    const url = new URL('/lab.html', base)
    url.searchParams.set('backend', backend)
    await page.goto(url.href, { waitUntil: 'load', timeout: 120000 })
    await page.waitForFunction(
      (backend) => {
        const s = document.querySelector('#stage'),
          c = document.querySelector('#surface canvas')
        return (
          s?.dataset.scene === 'gallery' &&
          s.dataset.phase === 'clear' &&
          c?.dataset.backend === backend
        )
      },
      backend,
      { timeout: 120000 },
    )
    const initial = await page.evaluate(() => {
      const s = document.querySelector('#stage'),
        c = document.querySelector('#surface canvas'),
        r = s.getBoundingClientRect()
      const gl = c.dataset.backend === 'gpu' ? c.getContext('webgl2') : null
      const ext = gl?.getExtension('WEBGL_debug_renderer_info')
      return {
        stage: { x: r.x, y: r.y, width: r.width, height: r.height },
        viewport: [innerWidth, innerHeight],
        dpr: devicePixelRatio,
        backend: c.dataset.backend,
        renderer: s.dataset.renderer,
        canvas: [c.width, c.height],
        webgl: gl
          ? {
              vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : null,
              renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null,
            }
          : null,
      }
    })
    // Take a genuine pointer capture first; dispatch moves with that pointer's actual ID.
    const x = initial.stage.x + initial.stage.width * 0.5,
      y = initial.stage.y + initial.stage.height * 0.13
    const target = await page.evaluate(
      ({ x, y }) => {
        const e = document.elementFromPoint(x, y)
        return { tag: e?.tagName, id: e?.id, control: !!e?.closest('[data-control], .stage-group') }
      },
      { x, y },
    )
    if (target.control)
      throw Error(`Chosen stage point intersects a control: ${JSON.stringify(target)}`)
    await page.mouse.move(x, y)
    await page.mouse.down()
    const capture = await page.evaluate(() => ({
      id: window.__labBench.pointerId,
      captured: document.querySelector('#stage').hasPointerCapture(window.__labBench.pointerId),
    }))
    if (!capture.captured) throw Error('Stage did not capture the real pointer')
    async function snapshot() {
      const atMs = performance.now()
      const { processInfo } = await cdp.send('SystemInfo.getProcessInfo')
      const processes = processInfo
        .filter((p) => Number.isInteger(p.id) && p.id > 0)
        .map((p) => ({ id: p.id, type: p.type, cpuTime: p.cpuTime }))
      if (!processes.some((p) => p.type === 'browser')) throw Error('Browser process missing from CDP')
      let counters = [],
        rssBytes = null,
        issue = null
      if (probeAvailable) {
        try {
          for (let i = 0; i < processes.length; i += 128) {
            let result
            try {
              result = await exec(
                probe,
                processes.slice(i, i + 128).map((p) => String(p.id)),
              )
            } catch (e) {
              if (!e.stdout) throw e
              result = e
            }
            counters.push(...JSON.parse(result.stdout))
          }
          const { stdout } = await exec('ps', [
            '-o',
            'pid=,rss=',
            '-p',
            processes.map((p) => p.id).join(','),
          ])
          const mem = new Map(
            stdout
              .trim()
              .split('\n')
              .map((l) => l.trim().split(/\s+/).map(Number)),
          )
          if (processes.every((p) => mem.has(p.id)))
            rssBytes = processes.reduce((a, p) => a + mem.get(p.id) * 1024, 0)
        } catch (e) {
          issue = `native probe or RSS failed: ${e.message}`
        }
      } else issue = 'native energy probe unavailable; CPU time uses CDP'
      return { atMs, durationMs: performance.now() - atMs, processes, counters, rssBytes, issue }
    }
    async function measure(action) {
      const samples = [await snapshot()]
      let stop = false
      const poll = (async () => {
        while (!stop) {
          await new Promise((r) => setTimeout(r, 500))
          if (!stop) samples.push(await snapshot())
        }
      })()
      let value
      try {
        value = await action()
      } finally {
        stop = true
        await poll
        samples.push(await snapshot())
      }
      const issues = [...new Set(samples.map((s) => s.issue).filter(Boolean))]
      let cpu = 0,
        energy = 0n,
        intervals = 0
      for (let i = 1; i < samples.length; i++) {
        const a = samples[i - 1],
          b = samples[i],
          pa = new Map(a.processes.map((p) => [p.id, p])),
          pb = new Map(b.processes.map((p) => [p.id, p]))
        const ca = new Map(a.counters.map((p) => [p.pid, p])),
          cb = new Map(b.counters.map((p) => [p.pid, p]))
        if (pa.size !== pb.size || [...pa.keys()].some((id) => !pb.has(id)))
          issues.push('process set changed between polls')
        for (const [id, p] of pa) {
          const q = pb.get(id),
            c = ca.get(id),
            d = cb.get(id)
          if (
            !q ||
            !Number.isFinite(p.cpuTime) ||
            !Number.isFinite(q.cpuTime) ||
            q.cpuTime < p.cpuTime
          ) {
            issues.push('CPU counter unavailable or decreased')
            continue
          }
          if (probeAvailable && (!c?.ok || !d?.ok || c.start !== d.start)) {
            issues.push('process identity or native counter unavailable')
            continue
          }
          cpu += q.cpuTime - p.cpuTime
          intervals++
          if (probeAvailable) {
            const delta = BigInt(d.energyNj) - BigInt(c.energyNj)
            if (delta < 0n) issues.push('energy counter decreased')
            else energy += delta
          }
        }
      }
      const unique = [...new Set(issues)],
        complete = unique.length === 0 && intervals > 0
      return {
        value,
        resources: {
          cpuSeconds: complete ? cpu : null,
          partialObservedCpuSeconds: intervals ? cpu : null,
          cpuEnergyJ: complete && energy > 0n ? Number(energy) / 1e9 : null,
          sampledPeakSummedRssBytes:
            complete && samples.every((s) => s.rssBytes !== null)
              ? Math.max(...samples.map((s) => s.rssBytes))
              : null,
          completeAtPolls: complete,
          issues: unique,
          samples,
          limitation:
            'CDP browser process list at polling instants only; short-lived processes may be missed. CPU energy is OS-attributed, not GPU or total device energy. RSS is sampled summed process RSS, not unique memory or a true peak; polling spans may exceed action duration.',
        },
      }
    }
    const motion = await measure(() =>
      page.evaluate(
        ({ x, y, motionMs }) =>
          new Promise((resolve) => {
            const stage = document.querySelector('#stage'),
              bench = window.__labBench
            const anchor = () => {
              const e = document.querySelector('#handle-art0')
              return e ? [e.style.left, e.style.top, e.style.visibility] : null
            }
            const startAnchor = anchor(),
              index = bench.frames.length,
              start = performance.now()
            let moves = 0,
              maxAnchorChange = 0
            function step(now) {
              const t = Math.min(1, (now - start) / motionMs)
              // One fixed path, ending away from the initial view, identical on both backends.
              const dx = 95 * t + 25 * Math.sin(t * Math.PI * 4),
                dy = 25 * t + 10 * Math.sin(t * Math.PI * 2)
              stage.dispatchEvent(
                new PointerEvent('pointermove', {
                  bubbles: true,
                  pointerId: bench.pointerId,
                  pointerType: 'mouse',
                  buttons: 1,
                  clientX: x + dx,
                  clientY: y + dy,
                }),
              )
              moves++
              const current = anchor()
              if (current && startAnchor)
                maxAnchorChange = Math.max(
                  maxAnchorChange,
                  Math.abs(parseFloat(current[0]) - parseFloat(startAnchor[0])) +
                    Math.abs(parseFloat(current[1]) - parseFloat(startAnchor[1])),
                )
              if (t < 1) requestAnimationFrame(step)
              else
                resolve({
                  durationMs: performance.now() - start,
                  requestedMoves: moves,
                  path: 'dx=95t+25sin(4πt), dy=25t+10sin(2πt)',
                  startAnchor,
                  endAnchor: anchor(),
                  maxAnchorChangePercent: maxAnchorChange,
                  frames: bench.frames.slice(index),
                })
            }
            requestAnimationFrame(step)
          }),
        { x, y, motionMs },
      ),
    )
    await page.mouse.up()
    if (!(motion.value.maxAnchorChangePercent > 0.01))
      throw Error('No camera movement observed in projected anchor')
    await page.waitForFunction(() => document.querySelector('#stage').dataset.phase === 'clear', null, {
      timeout: 120000,
    })
    // Require a stable full idle window after the final clear frame, resetting on any redraw.
    await page.waitForFunction(
      () => {
        const f = window.__labBench.frames
        return f.length && performance.now() - f.at(-1).at >= 2000
      },
      null,
      { timeout: 120000 },
    )
    const idle = await measure(() =>
      page.evaluate(
        (ms) =>
          new Promise((resolve) => {
            const start = performance.now(),
              index = window.__labBench.frames.length
            setTimeout(
              () =>
                resolve({
                  durationMs: performance.now() - start,
                  frames: window.__labBench.frames.slice(index),
                }),
              ms,
            )
          }),
        idleMs,
      ),
    )
    if (blocked.length)
      throw Error(`External requests were blocked: ${[...new Set(blocked)].join(', ')}`)
    return {
      round,
      backend,
      url: url.href,
      initial,
      target,
      hardware: hardware.gpu,
      modelRequests,
      motion,
      idle,
      noIdleRedraw: idle.value.frames.length === 0,
    }
  } finally {
    await browser.close()
  }
}
const results = []
for (let round = 1; round <= rounds; round++) {
  for (const backend of round % 2 ? ['gpu', 'cpu'] : ['cpu', 'gpu']) {
    console.log(`Round ${round}/${rounds}: ${backend}`)
    results.push(await run(backend, round))
  }
}
const summaries = Object.fromEntries(
  ['gpu', 'cpu'].map((backend) => {
    const runs = results.filter((r) => r.backend === backend)
    return [
      backend,
      {
        motionCompletedFramesMedian: median(runs.map((r) => r.motion.value.frames.length)),
        motionFpsMedian: median(
          runs.map((r) => (r.motion.value.frames.length * 1000) / r.motion.value.durationMs),
        ),
        motionCpuSecondsMedian: median(runs.map((r) => r.motion.resources.cpuSeconds)),
        motionCpuEnergyJMedian: median(runs.map((r) => r.motion.resources.cpuEnergyJ)),
        idleNoRedrawAll: runs.every((r) => r.noIdleRedraw),
        motionDimensions: [
          ...new Set(runs.flatMap((r) => r.motion.value.frames.map((f) => `${f.width}x${f.height}`))),
        ],
        phases: [...new Set(runs.flatMap((r) => r.motion.value.frames.map((f) => f.phase)))],
      },
    ]
  }),
)
const report = {
  createdAt: new Date().toISOString(),
  configuration: {
    rounds,
    motionMs,
    idleMs,
    viewport: [1280, 820],
    dpr: 1,
    probeAvailable,
    order: 'interleaved, alternate starting backend',
    note: 'Completed frames observed from stage data-frames; WebGL CPU submission time is not GPU execution time. Verify actual renderer from CDP/WebGL; software rendering is not hardware acceleration.',
  },
  summaries,
  results,
}
await mkdir(dirname(output), { recursive: true })
await writeFile(output, JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify({ output, summaries }, null, 2))
