/** Compare identical camera paths on the same local Chrome. A frame interval
 * is the renderer's rAF cadence, not a display, energy or physical phone test. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, open, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { waitForHabitat as ready, instrumentGL } from './habitat-gpu-check.mjs'

const comparePortals = process.argv[2] === '--portals'
const out = resolve(comparePortals ? 'test-results/habitat-phase4' : 'test-results/habitat-camera')
await mkdir(out, { recursive: true })
const player = comparePortals
  ? resolve('deliverables/Habitat-Phase4/With-Rule.html')
  : resolve(out, 'Personal.html')
const reference = resolve('deliverables/Habitat-Phase2/Forma-Habitat.html')
const sha = async (file) =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex')
const players = {}
if (comparePortals) {
  players['With-Rule'] = await sha(player)
} else {
  const output = await open(player, 'w')
  try {
    execFileSync(
      process.execPath,
      ['tools/habitat.mjs', 'pack', 'examples/habitat/personal-study.json'],
      {
        stdio: ['ignore', output.fd, 'inherit'],
      },
    )
  } finally {
    await output.close()
  }
  const archived = JSON.parse(await readFile('docs/habitat/phase2/verified.json', 'utf8')).records.find(
    (r) => r.filename === 'Forma-Habitat.html',
  )
  assert.equal(await sha(reference), archived.sha256)
  players.phase2 = archived.sha256
  players.phase3 = await sha(player)
}
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const report = {
  time: new Date().toISOString(),
  chrome: browser.version(),
  node: process.version,
  host: { platform: process.platform, arch: process.arch },
  players,
  runs: [],
  errors: [],
}
if (process.platform === 'darwin') {
  report.host.cpu = execFileSync('sysctl', ['-n', 'machdep.cpu.brand_string'], {
    encoding: 'utf8',
  }).trim()
  report.host.os = execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim()
  report.host.memoryBytes = Number(execFileSync('sysctl', ['-n', 'hw.memsize'], { encoding: 'utf8' }))
}
async function run(phone, preset) {
  const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }
  const context = await browser.newContext({
    offline: true,
    locale: 'zh-CN',
    viewport,
    deviceScaleFactor: phone ? 3 : 1,
    hasTouch: phone,
    isMobile: phone,
  })
  const p = await context.newPage()
  await instrumentGL(p)
  p.on('pageerror', (e) => report.errors.push(e.message))
  context.on('request', (r) => {
    if (/^https?:/.test(r.url())) report.errors.push('HTTP in offline benchmark')
  })
  await p.goto(pathToFileURL(preset === 'phase2' ? reference : player).href + '?diagnostics')
  await ready(p)
  if (preset === 'clean') {
    await p.click('#camera')
    await ready(p)
  }
  if (preset === 'portals') {
    await p.click('#compare')
    await ready(p)
    const views = await p.evaluate(() => window.__habitat.stage.portals.panes)
    assert.equal(views.length, 2)
    assert.deepEqual(
      views.map((v) => v.frame.weather),
      [0, 1],
    )
  }
  const frame = () =>
    p.evaluate(() => ({
      ...window.__habitat.stage.metrics,
      glDraws: window.draws,
      time: performance.now(),
    }))
  const gpu = await p.evaluate(() => {
    const gl = document.querySelector('#scene').getContext('webgl2')
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)
  })
  const box = await p.locator('#scene').boundingBox()
  const x = box.x + box.width * (comparePortals ? 0.29 : 0.47),
    y = box.y + box.height * 0.18
  await p.mouse.move(x, y)
  await p.mouse.down()
  const before = await frame()
  // No snapshots, readPixels, diagnostics copies or cross-process commands
  // inside the timed loop. A real pointer capture precedes the fixed path.
  const trace = await p.evaluate(
    async ([x, y]) => {
      const c = document.querySelector('#scene')
      const raf = window.requestAnimationFrame.bind(window)
      const next = () => new Promise((r) => raf(r))
      const gl = c.getContext('webgl2')
      const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2')
      const queries = []
      let step = -1
      // Bracket only the application's draw callback, never the vsync gap.
      // Collect query results after idle so no GPU wait pollutes this path.
      if (timer) {
        gl.getParameter(timer.GPU_DISJOINT_EXT)
        window.requestAnimationFrame = (fn) =>
          raf((t) => {
            if (step < 0) return fn(t)
            const start = window.draws
            const q = gl.createQuery()
            gl.beginQuery(timer.TIME_ELAPSED_EXT, q)
            try {
              fn(t)
            } finally {
              gl.endQuery(timer.TIME_ELAPSED_EXT)
              if (window.draws > start) queries.push({ q, step })
              else gl.deleteQuery(q)
            }
          })
      }
      window.gpuTimes = () => {
        if (!timer) return { status: 'unavailable' }
        const usable = queries.every(({ q }) => gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE))
        const disjoint = gl.getParameter(timer.GPU_DISJOINT_EXT)
        const ms = Array(144).fill(0)
        for (const { q, step } of queries) {
          if (usable && !disjoint) ms[step] += gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6
          gl.deleteQuery(q)
        }
        if (!usable || disjoint || ms.slice(24).some((x) => !(x > 0)))
          return { status: disjoint ? 'disjoint' : 'incomplete', samples: ms.length }
        return { status: 'ok', ms: ms.slice(24) }
      }
      const readings = []
      let time = await next(),
        calls = window.draws
      for (let i = 0; i < 144; i++) {
        step = i
        const angle = ((i + 1) * Math.PI) / 36
        c.dispatchEvent(
          new PointerEvent('pointermove', {
            bubbles: true,
            clientX: x + 74 * Math.sin(angle),
            clientY: y + 50 * Math.sin(angle * 2),
            pointerType: 'mouse',
            pointerId: 1,
            buttons: 1,
          }),
        )
        const end = await next()
        if (i >= 24) readings.push({ interval: end - time, draws: window.draws - calls })
        time = end
        calls = window.draws
      }
      step = -1
      window.requestAnimationFrame = raf
      return readings
    },
    [x, y],
  )
  await p.mouse.up()
  await ready(p)
  const settled = await frame()
  await p.waitForTimeout(1050)
  const after = await frame()
  assert.equal(settled.shadowUpdates, before.shadowUpdates)
  assert.equal(settled.glDraws, after.glDraws)
  assert.equal(after.frames, settled.frames)
  assert.equal(after.idleRedraws, 0)
  assert.equal(after.dpr, phone ? 2 : 1)
  assert.equal(trace.length, 120)
  const timing = await p.evaluate(() => window.gpuTimes())
  const times = (timing.ms ?? []).slice().sort((a, b) => a - b)
  if (timing.ms)
    trace.forEach((r, i) => {
      r.gpuMs = timing.ms[i]
    })
  const intervals = trace.map((r) => r.interval).sort((a, b) => a - b)
  const draws = trace.map((r) => r.draws)
  assert.ok(Math.min(...draws) >= 1, 'camera input must actually produce rendered frames')
  const total = intervals.reduce((a, b) => a + b, 0)
  const entry = {
    preset,
    viewport,
    gpu,
    pixels: after.pixels,
    requestedDpr: phone ? 3 : 1,
    dpr: after.dpr,
    frames: intervals.length,
    elapsedMs: total,
    meanFps: (1000 * intervals.length) / total,
    gpuTimer: timing.status,
    gpuP50ms: times[59] ?? null,
    gpuP95ms: times[113] ?? null,
    p50ms: intervals[59],
    p95ms: intervals[113],
    longestMs: intervals.at(-1),
    above33ms: intervals.filter((t) => t > 33.5).length,
    drawsMin: Math.min(...draws),
    drawsMax: Math.max(...draws),
    meterReadings: (after.ae?.samples ?? 0) - (before.ae?.samples ?? 0),
    shadowChanges: after.shadowUpdates - before.shadowUpdates,
    idleMs: after.time - settled.time,
    idleDraws: after.glDraws - settled.glDraws,
    idleFrames: after.frames - settled.frames,
  }
  console.log(entry)
  report.runs.push({ ...entry, trace })
  await context.close()
}
try {
  for (const phone of [true, false])
    for (const preset of comparePortals ? ['single', 'portals'] : ['phase2', 'clean', 'handheld-real'])
      await run(phone, preset)
  assert.deepEqual(report.errors, [])
  await writeFile(resolve(out, 'benchmark.json'), JSON.stringify(report, null, 2) + '\n')
} finally {
  await browser.close()
}
