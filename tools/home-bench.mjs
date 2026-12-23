import { chromium } from 'playwright-core'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { performance } from 'node:perf_hooks'

// Only the already served loopback application is exercised. No model is invoked.
const exec = promisify(execFile)
const base = new URL(
  process.env.FORMA_HOME_URL ?? new URL('home.html', process.env.FORMA_URL ?? 'http://127.0.0.1:5350/'),
)
if (
  base.protocol !== 'http:' ||
  !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) ||
  base.username ||
  base.password
)
  throw Error('FORMA_HOME_URL must be a credential-free loopback HTTP URL')
const smoke = process.argv.includes('--smoke')
const rounds = smoke ? 1 : Number(process.env.FORMA_HOME_ROUNDS ?? 3)
if (!Number.isInteger(rounds) || rounds < (smoke ? 1 : 3) || rounds > 20)
  throw Error('FORMA_HOME_ROUNDS must be 3..20 for a formal benchmark')
const root = resolve('test-results/home/bench'),
  output = resolve(root, smoke ? 'smoke.json' : 'benchmark.json')
await mkdir(root, { recursive: true })
const probe = resolve(root, 'places-energy')
let energyProbe = false,
  probeIssue = null
if (process.platform === 'darwin') {
  try {
    await exec('cc', ['-std=c11', '-D_DARWIN_C_SOURCE', '-O2', 'tools/places-energy.c', '-o', probe])
    energyProbe = true
  } catch (e) {
    probeIssue = String(e.message)
  }
} else probeIssue = 'Darwin per-process energy counters unavailable on this platform'
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
function summarize(samples) {
  const issues = [],
    cpuByType = {},
    energyByType = {}
  let cpuIntervals = 0,
    energyIntervals = 0
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1],
      b = samples[i]
    const prev = new Map(a.processes.map((p) => [p.id, p])),
      next = new Map(b.processes.map((p) => [p.id, p]))
    const ca = new Map(a.energy.map((p) => [p.pid, p])),
      cb = new Map(b.energy.map((p) => [p.pid, p]))
    if (prev.size !== next.size || [...prev.keys()].some((id) => !next.has(id)))
      issues.push('process set changed between samples')
    for (const [id, p] of prev) {
      const q = next.get(id),
        x = ca.get(id),
        y = cb.get(id)
      if (
        !q ||
        p.type !== q.type ||
        !Number.isFinite(p.cpuTime) ||
        !Number.isFinite(q.cpuTime) ||
        q.cpuTime < p.cpuTime
      ) {
        issues.push('process CPU counter unavailable or reset')
        continue
      }
      if (energyProbe && (!x?.ok || !y?.ok || x.start !== y.start)) {
        issues.push('process identity or energy counter unavailable')
        continue
      }
      cpuByType[p.type] = (cpuByType[p.type] ?? 0) + q.cpuTime - p.cpuTime
      cpuIntervals++
      if (energyProbe) {
        const delta = BigInt(y.energyNj) - BigInt(x.energyNj)
        if (delta < 0n) issues.push('energy counter decreased')
        else {
          energyByType[p.type] = (energyByType[p.type] ?? 0) + Number(delta) / 1e9
          energyIntervals++
        }
      }
    }
    if (a.issue || b.issue) issues.push(a.issue ?? b.issue)
  }
  const unique = [...new Set(issues)]
  return {
    completeAtPolls: unique.length === 0 && cpuIntervals > 0,
    cpuSecondsByProcessType: cpuIntervals ? cpuByType : null,
    processEnergyJByType: energyIntervals ? energyByType : null,
    issues: unique,
    samples,
    limitation:
      'Observed Chrome process counters between polling instants; process churn or short-lived processes can make totals incomplete. Energy is an OS-attributed process counter; the GPU-process category is not a GPU-device measurement, and it is not whole-machine energy.',
  }
}
async function run(backend, round) {
  const args = [
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-domain-reliability',
    ...(backend === 'cpu'
      ? ['--disable-gpu', '--disable-webgl', '--disable-3d-apis']
      : ['--disable-software-rasterizer']),
  ]
  const browser = await chromium.launch({ channel: 'chrome', headless: false, args })
  const failures = [],
    blocked = [],
    models = [],
    errors = []
  try {
    const cdp = await browser.newBrowserCDPSession(),
      hardware = (await cdp.send('SystemInfo.getInfo')).gpu
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    })
    await context.route('**/*', (route) => {
      const u = new URL(route.request().url())
      if (u.origin === base.origin && u.pathname.startsWith('/api/models/')) {
        models.push({ path: u.pathname, method: route.request().method() })
        if (u.pathname === '/api/models/status' && route.request().method() === 'GET')
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: '{"available":false}',
          })
        return route.abort('blockedbyclient')
      }
      if (u.origin === base.origin) return route.continue()
      blocked.push(u.origin)
      return route.abort('blockedbyclient')
    })
    const page = await context.newPage()
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addInitScript(() => {
      window.__homeBench = { firstRoom: null, firstFigure: null, samples: [], timer: 0 }
      const capture = () => {
        const b = window.__homeBench
        try {
          const s = window.formaRoom?.inspect()
          if (!s) return
          const at = performance.now()
          if (!b.firstRoom && s.frame) b.firstRoom = { at, frame: s.frame, stats: s.stats }
          if (!b.firstFigure && s.person && s.stats.figureFrames) b.firstFigure = { at, stats: s.stats }
          if (b.record)
            b.samples.push({
              at,
              frame: s.frame
                ? {
                    id: s.frame.id,
                    revision: s.frame.revision,
                    width: s.frame.width,
                    height: s.frame.height,
                    motion: s.frame.motion,
                    ms: s.frame.ms,
                  }
                : null,
              stats: s.stats,
              phase: s.motion?.phase,
              idle: s.idle,
            })
        } catch (e) {
          b.error = String(e)
        }
      }
      window.__homeBench.capture = capture
      window.__homeBench.timer = setInterval(capture, 50)
    })
    async function snapshot() {
      const at = performance.now(),
        { processInfo } = await cdp.send('SystemInfo.getProcessInfo')
      const processes = processInfo
        .filter((p) => Number.isInteger(p.id) && p.id > 0)
        .map((p) => ({ id: p.id, type: p.type, cpuTime: p.cpuTime }))
      let energy = [],
        issue = null
      if (energyProbe)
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
            energy.push(...JSON.parse(result.stdout))
          }
        } catch (e) {
          issue = `energy probe: ${e.message}`
        }
      return { atMs: at, durationMs: performance.now() - at, processes, energy, issue }
    }
    async function measure(action) {
      const samples = [await snapshot()]
      await page.evaluate(() => {
        if (window.__homeBench) {
          window.__homeBench.samples = []
          window.__homeBench.record = true
          window.__homeBench.capture()
        }
      })
      let done = false,
        timer,
        wake
      const polling = (async () => {
        while (!done) {
          await new Promise((resolve) => {
            wake = resolve
            timer = setTimeout(resolve, 500)
          })
          if (!done) samples.push(await snapshot())
        }
      })()
      const started = performance.now()
      let value, issue
      try {
        value = await action()
      } catch (e) {
        issue = e.message
        failures.push(issue)
      }
      const durationMs = performance.now() - started
      done = true
      clearTimeout(timer)
      wake?.()
      const frames = await page.evaluate(() => {
        if (window.__homeBench.record) window.__homeBench.capture()
        window.__homeBench.record = false
        return window.__homeBench.samples
      })
      await polling
      samples.push(await snapshot())
      const first = frames[0],
        last = frames.at(-1)
      return {
        durationMs,
        value,
        issue,
        render: {
          samples: frames,
          roomPresented: last && first ? last.stats.frames - first.stats.frames : null,
          figureDrawn: last && first ? last.stats.figureFrames - first.stats.figureFrames : null,
          roomDrawsPerSecond:
            last && first && durationMs > 0
              ? ((last.stats.frames - first.stats.frames) * 1000) / durationMs
              : null,
          figureDrawsPerSecond:
            last && first && durationMs > 0
              ? ((last.stats.figureFrames - first.stats.figureFrames) * 1000) / durationMs
              : null,
          figureDrawMsTotal: last && first ? last.stats.figureMs - first.stats.figureMs : null,
          dimensions: [
            ...new Set(frames.filter((f) => f.frame).map((f) => `${f.frame.width}x${f.frame.height}`)),
          ],
          limitation:
            'Room and figure counts are completed canvas/WebGL draws from diagnostic counters, sampled at 50 ms plus action boundaries. They are not monitor scan-out or GPU execution timings.',
        },
        resources: summarize(samples),
      }
    }
    const url = new URL(base)
    url.search = '?diagnostics&fresh&persist=off' + (backend === 'cpu' ? '&backend=cpu' : '')
    const cold = await measure(async () => {
      await page.goto(url.href, { waitUntil: 'load', timeout: 120000 })
      await page.waitForFunction(
        () => window.__homeBench?.firstRoom && window.__homeBench?.firstFigure,
        null,
        { timeout: 120000 },
      )
      return page.evaluate(() => ({
        firstRoom: window.__homeBench.firstRoom,
        firstFigure: window.__homeBench.firstFigure,
        navigation: performance.getEntriesByType('navigation')[0]?.toJSON(),
      }))
    })
    if (cold.issue)
      return { backend, round, url: url.href, args, hardware, cold, failures, errors, blocked, models }
    const initial = await page.evaluate(() => {
      const s = window.formaRoom.inspect(),
        v = document.querySelector('#viewport').getBoundingClientRect(),
        canvas = document.querySelector('.spatial-interior')
      const gl = canvas?.getContext('webgl2'),
        ext = gl?.getExtension('WEBGL_debug_renderer_info')
      const check = document.createElement('canvas').getContext('webgl2')
      return {
        viewport: [innerWidth, innerHeight],
        dpr: devicePixelRatio,
        rect: v.toJSON(),
        frame: s.frame,
        stats: s.stats,
        figure: (() => {
          const p = document.querySelector('.spatial-person')
          return p && [p.width, p.height]
        })(),
        webgl: gl
          ? {
              vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : null,
              renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null,
            }
          : null,
        webglAvailable: !!check,
        pose: s.view.focus?.object.pose,
        owner: s.view.focus?.actor.owner,
      }
    })
    if (initial.stats.backend !== backend || initial.stats.figure !== backend)
      failures.push(`backend mismatch: ${JSON.stringify(initial.stats)}`)
    if (backend === 'cpu' && initial.webglAvailable)
      failures.push('WebGL remained available in CPU run')
    if (
      backend === 'gpu' &&
      (!initial.webgl || /swiftshader|software/i.test(initial.webgl.renderer ?? ''))
    )
      failures.push('GPU hardware rendering not established by WebGL renderer')
    const settled = async () =>
      page.waitForFunction(() => window.formaRoom?.inspect().idle, null, { timeout: 60000 })
    await settled()
    // Pick an unobstructed background so a horizontal drag changes the physical camera.
    const navPoint = await page.evaluate(() => {
      const rect = document.querySelector('#viewport').getBoundingClientRect()
      for (const y of [0.12, 0.2, 0.3, 0.4, 0.5])
        for (const x of [0.9, 0.75, 0.5, 0.25, 0.1]) {
          const e = document.elementFromPoint(rect.x + rect.width * x, rect.y + rect.height * y)
          if (e?.id === 'viewport' && !window.formaRoom.pick({ x, y }))
            return { x: rect.x + rect.width * x, y: rect.y + rect.height * y }
        }
      throw Error('No unobstructed background navigation point')
    })
    async function drag(point, dx, dy, shift = false) {
      if (shift) await page.keyboard.down('Shift')
      try {
        await page.mouse.move(point.x, point.y)
        await page.mouse.down()
        const start = performance.now(),
          steps = 24,
          duration = 1200
        for (let i = 1; i <= steps; i++) {
          const target = start + (duration * i) / steps
          await wait(Math.max(0, target - performance.now()))
          await page.mouse.move(point.x + (dx * i) / steps, point.y + (dy * i) / steps)
        }
        await page.mouse.up()
        return { steps, durationMs: performance.now() - start, from: point, dx, dy, shift }
      } finally {
        await page.mouse.up()
        if (shift) await page.keyboard.up('Shift')
      }
    }
    const cameraBefore = await page.evaluate(() => window.formaRoom.inspect().frame.camera)
    const cameraDrag = await measure(() => drag(navPoint, -initial.rect.width * 0.25, 0))
    await settled()
    const cameraAfter = await page.evaluate(() => window.formaRoom.inspect().frame.camera)
    if (
      cameraBefore.x === cameraAfter.x &&
      cameraBefore.y === cameraAfter.y &&
      cameraBefore.z === cameraAfter.z &&
      cameraBefore.u === cameraAfter.u &&
      cameraBefore.v === cameraAfter.v
    )
      failures.push('camera drag did not change published camera')
    const sofaPoint = await page.evaluate(() => {
      const s = window.formaRoom.inspect(),
        rect = document.querySelector('#viewport').getBoundingClientRect(),
        row = s.view.focus
      const center = window.formaRoom.project({
        x: row.object.pose.x,
        y: row.actor.model.height * 0.5,
        z: row.object.pose.z,
      })
      const candidates = []
      for (let iy = -12; iy <= 12; iy++)
        for (let ix = -24; ix <= 24; ix++) {
          const p = { x: center.x + ix * 0.005, y: center.y + iy * 0.005 }
          if (p.x <= 0 || p.x >= 1 || p.y <= 0 || p.y >= 1) continue
          const hit = window.formaRoom.pick(p),
            e = document.elementFromPoint(rect.x + p.x * rect.width, rect.y + p.y * rect.height)
          if (hit?.owner === row.actor.owner && e?.id === 'viewport')
            candidates.push({ p, hit, d: ix * ix + iy * iy })
        }
      candidates.sort((a, b) => a.d - b.d)
      if (!candidates.length) throw Error('No visible furniture pixel available for drag')
      const q = candidates[0]
      return {
        x: rect.x + q.p.x * rect.width,
        y: rect.y + q.p.y * rect.height,
        hit: q.hit,
        normalized: q.p,
      }
    })
    const poseBefore = await page.evaluate(() => window.formaRoom.inspect().view.focus.object.pose)
    const sofaDrag = await measure(() => drag(sofaPoint, initial.rect.width * 0.025, 0))
    await settled()
    const poseAfter = await page.evaluate(() => window.formaRoom.inspect().view.focus.object.pose)
    if (poseBefore.x === poseAfter.x && poseBefore.z === poseAfter.z)
      failures.push('sofa drag did not commit a changed pose')
    const seated = await measure(async () => {
      await page.locator('#sit').click({ timeout: 10000 })
      await page.waitForFunction(() => window.formaRoom?.inspect().motion?.phase === 'seated', null, {
        timeout: 60000,
      })
      return page.evaluate(() => {
        const s = window.formaRoom.inspect()
        return { motion: s.motion, person: s.person, frame: s.frame, stats: s.stats }
      })
    })
    await settled()
    const idle = await measure(() => wait(smoke ? 2000 : 4000))
    const end = await page.evaluate(() => {
      const s = window.formaRoom.inspect()
      return { idle: s.idle, phase: s.motion?.phase, stats: s.stats, frame: s.frame }
    })
    // The optional diagnostic performs independent body-ray intersections. Run only
    // after idle and outside every performance/resource measurement.
    const sampleOcclusion = () =>
      page.evaluate(() => {
        const api = window.formaRoom
        if (typeof api.occlusion !== 'function')
          return { verified: false, reason: 'same-pixel body/room depth diagnostic unavailable' }
        const s = api.inspect(),
          body = s.person
        if (!body || !s.frame || !s.idle)
          return { verified: false, reason: 'displayed body is not idle' }
        const anchors = [body.head, body.hips, body.pick, ...body.ankles, ...body.knees, ...body.wrists]
          .map((p) => api.project(p))
          .filter(Boolean)
        if (!anchors.length) return { verified: false, reason: 'no projected body anchors' }
        const x0 = Math.max(0, Math.min(...anchors.map((p) => p.x)) - 0.035),
          x1 = Math.min(0.999999, Math.max(...anchors.map((p) => p.x)) + 0.035)
        const y0 = Math.max(0, Math.min(...anchors.map((p) => p.y)) - 0.04),
          y1 = Math.min(0.999999, Math.max(...anchors.map((p) => p.y)) + 0.04)
        let front = 0,
          behind = 0,
          mismatch = 0,
          frameMismatch = 0
        const examples = []
        for (let iy = 0; iy < 15; iy++)
          for (let ix = 0; ix < 13; ix++) {
            const p = { x: x0 + ((x1 - x0) * (ix + 0.5)) / 13, y: y0 + ((y1 - y0) * (iy + 0.5)) / 15 }
            const q = api.occlusion(p)
            if (!q || q.frameId !== s.frame.id) {
              frameMismatch++
              continue
            }
            if (!Number.isFinite(q.body) || !Number.isFinite(q.room) || q.room <= 0) continue
            const delta = q.body - q.room
            if (Math.abs(delta) < 0.025) continue
            const expected = delta < 0
            if (expected) front++
            else behind++
            if (q.visible !== expected) {
              mismatch++
              if (examples.length < 12) examples.push({ p, ...q, expected })
            }
          }
        return {
          verified: front > 0 && behind > 0 && !mismatch && !frameMismatch,
          front,
          behind,
          mismatch,
          frameMismatch,
          toleranceMetres: 0.025,
          samples: 195,
          examples,
        }
      })
    const frontTest = await sampleOcclusion()
    const image = await page.screenshot()
    await writeFile(resolve(root, `${smoke ? 'smoke' : 'round' + round}-${backend}-seated.png`), image)
    const screenshotCheck = await page.evaluate(
      async ({ encoded, rect }) => {
        const binary = atob(encoded),
          bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
        const canvas = document.createElement('canvas')
        canvas.width = bitmap.width
        canvas.height = bitmap.height
        const ctx = canvas.getContext('2d')
        ctx.drawImage(bitmap, 0, 0)
        bitmap.close()
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
        let black = 0,
          samples = 0
        for (let y = Math.ceil(rect.top); y < rect.bottom; y += 8)
          for (let x = Math.ceil(rect.left); x < rect.right; x += 8) {
            const i = (y * canvas.width + x) * 4
            samples++
            if (pixels[i] < 5 && pixels[i + 1] < 5 && pixels[i + 2] < 5) black++
          }
        return {
          blackFraction: black / samples,
          samples,
          note: 'Composite screenshot sampled every eight pixels within the stage; >70% near-black is flagged for review.',
        }
      },
      { encoded: image.toString('base64'), rect: initial.rect },
    )
    if (screenshotCheck.blackFraction > 0.7) failures.push('seated stage screenshot is mostly black')
    // A seated body is usually entirely in front of the cushions. Move the
    // seat toward the camera in one edit, leaving the figure behind it.
    await page.fill('#intent', '把沙发往前移 165 厘米')
    await page.click('#send')
    await page.click('#adopt')
    await settled()
    const backTest = await sampleOcclusion()
    await page.screenshot({
      path: resolve(root, `${smoke ? 'smoke' : 'round' + round}-${backend}-occluded.png`),
    })
    const occlusion = {
      frontTest,
      backTest,
      verified:
        frontTest.front > 0 &&
        backTest.behind > 0 &&
        [frontTest, backTest].every((t) => t.frameMismatch === 0 && t.mismatch === 0),
    }
    if (!occlusion.verified) failures.push('same-pixel forward occlusion not verified')
    if (idle.render.roomPresented || idle.render.figureDrawn || !end.idle)
      failures.push('idle window included redraws or was not idle')
    if (blocked.length) failures.push('external requests blocked')
    if (errors.length) failures.push('page errors occurred')
    return {
      backend,
      round,
      url: url.href,
      args,
      hardware,
      initial,
      cold,
      camera: { before: cameraBefore, after: cameraAfter, action: cameraDrag },
      sofa: { before: poseBefore, after: poseAfter, point: sofaPoint, action: sofaDrag },
      seated,
      idle,
      end,
      blocked,
      models,
      errors,
      failures,
      occlusion,
      screenshotCheck,
    }
  } finally {
    await browser.close()
  }
}
const results = []
for (let round = 1; round <= rounds; round++)
  for (const backend of round % 2 ? ['gpu', 'cpu'] : ['cpu', 'gpu']) {
    console.log(`Round ${round}/${rounds} ${backend}`)
    try {
      results.push(await run(backend, round))
    } catch (e) {
      results.push({ backend, round, failures: [e.stack ?? String(e)] })
    }
    await writeFile(
      output,
      JSON.stringify(
        {
          createdAt: new Date().toISOString(),
          configuration: {
            smoke,
            rounds,
            viewport: [1440, 900],
            dpr: 1,
            order: 'alternating interleaved',
            energyProbe,
            probeIssue,
            measurementLimitations:
              'Cold frame detection and state sampling poll inspect() every 50 ms and can lag by one interval; inspect() structured clones state and adds overhead. Counts are completed canvas draws, not display scan-out. Process counters include measurement overhead and exclude whole-device and dedicated GPU energy.',
          },
          results,
        },
        null,
        2,
      ) + '\n',
    )
  }
console.log(
  JSON.stringify(
    {
      output,
      failures: results.map((r) => ({ backend: r.backend, round: r.round, failures: r.failures })),
    },
    null,
    2,
  ),
)
if (results.some((r) => r.failures.length)) process.exitCode = 1
