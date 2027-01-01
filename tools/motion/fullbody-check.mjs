// Exercise the built player only. Browser controls and local-rule receipts
// are separate from the opt-in Apple developer-session evidence.
import { strict as assert } from 'node:assert'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { servePages } from '../pages-static.mjs'
import {
  instrumentGL,
  instrumentLifetime,
  measureQuiet,
  waitForHabitat,
} from '../habitat-gpu-check.mjs'

const software = process.env.FORMA_CI_SWIFTSHADER === '1'
// A normal invocation still exercises both rigs. In CI the independent
// Pilot binding gets its own runner. Keep export and receipt in one process.
const actor = process.argv.find((a) => a.startsWith('--actor='))?.slice(8)
assert.ok(actor === undefined || actor === 'gnm' || actor === 'pilot', 'Unknown full-body actor')
const delivery = !software && !process.env.CI && process.argv.includes('--deliver')
const out = resolve(process.env.OUT || '.local/fullbody')
await mkdir(out, { recursive: true })
const site = await servePages(),
  file = join(out, 'Forma-Studio.html')
const b = await chromium.launch({
  channel: 'chrome',
  args: [
    '--mute-audio',
    ...(software ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : []),
  ],
})
const url = site.url + 'habitat.html?diagnostics#dusk-showcase'
const log = { chrome: b.version(), software, errors: [], offline: [], actors: {} }
const keys = ['wave', 'jump', 'turn']
const packages = Object.fromEntries(
  await Promise.all(
    keys.map(async (key) => {
      const dir = 'public/plugins/motion-packs/ajian-' + key
      return [key, JSON.parse(await readFile(dir + '/motion.json', 'utf8'))]
    }),
  ),
)

async function open(name, offline = false) {
  const p = await b.newPage({
    viewport: delivery ? { width: 1920, height: 1200 } : { width: 1250, height: 820 },
    deviceScaleFactor: software ? 0.34 : 1,
    offline,
  })
  p.setDefaultTimeout(software ? 70000 : 28000)
  const row = (log.actors[name] = { requests: [], actions: {} })
  p.on('pageerror', (e) => log.errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') log.errors.push(m.text().slice(0, 200))
  })
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) {
      if (offline) log.offline.push(r.url().slice(0, 130))
      if (r.url().includes('/motion-packs/ajian-')) row.requests.push(new URL(r.url()).pathname)
    }
  })
  await instrumentGL(p)
  await instrumentLifetime(p)
  await p.goto(offline ? pathToFileURL(file).href + '?diagnostics' : url)
  await p.waitForSelector('#dusk[data-ready=true]')
  await waitForHabitat(p)
  if (name === 'pilot') {
    await p.click('#dusk-workbench')
    await p.click('#companion')
    await p.click('#select-anime-code')
    await p.waitForFunction(
      () =>
        window.__habitat.spec.character.actor === 'anime-code' && window.__habitat.stage.guide?.ready,
    )
    await p.click('#companion-close')
    await waitForHabitat(p)
    await p.click('#showcase-return')
  } else if (!offline) {
    await p.fill('#dusk input', '换上绯红夜曲')
    await p.press('#dusk input', 'Enter')
    await p.waitForFunction(
      () =>
        window.__habitat.stage.guide?.garment?.id === 'garnet' &&
        document.querySelector('#dusk').dataset.phase === 'idle',
    )
    await waitForHabitat(p)
  }
  await p.waitForFunction(() => window.__habitat.showcase.tools.includes('motion-ajian-turn.play'))
  const state = await p.evaluate(() => {
    const h = window.__habitat,
      gl = document.querySelector('#scene').getContext('webgl2')
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      actor: h.spec.character.actor,
      dress: h.stage.guide.garment?.id,
      tools: h.showcase.tools,
      gpu: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown',
    }
  })
  Object.assign(row, state)
  assert.equal(row.actor, name === 'pilot' ? 'anime-code' : 'gnm-real')
  if (name !== 'pilot') assert.equal(row.dress, 'garnet')
  for (const key of keys) assert.ok(state.tools.includes('motion-ajian-' + key + '.play'))
  row.startedWithAssets = row.requests.slice()
  assert.deepEqual(row.startedWithAssets, [])
  console.log('ready', name, row.gpu)
  if (software) {
    // Never let the Playwright clock replay overdue opening frames while
    // SwiftShader is still compiling the world or switching companions.
    await waitForHabitat(p)
    const origin = await p.evaluate(() => performance.timeOrigin)
    await p.clock.install({ time: new Date(origin) })
    await p.clock.pauseAt(new Date(Date.now() + 4000))
    // install() replaced the instrumented rAF. Count its requests as well,
    // without resetting the lifetime counters collected during startup.
    await p.evaluate(() => {
      const request = window.requestAnimationFrame.bind(window)
      window.requestAnimationFrame = (cb) => {
        window.frameRequests++
        return request(cb)
      }
    })
  }
  return p
}
async function close(p, name) {
  const row = log.actors[name]
  row.quiet = await measureQuiet(p)
  row.handles = await p.evaluate(() => {
    dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
    return { ...window.liveGL }
  })
  assert.equal(Object.keys(row.handles).length, 10)
  assert.ok(
    Object.values(row.handles).every((v) => v === 0),
    JSON.stringify(row.handles),
  )
  await p.close()
}
function drift(samples) {
  const spans = [],
    held = []
  for (const sample of samples) {
    sample.support.forEach((on, k) => {
      if (!on) {
        held[k] = null
        return
      }
      const v = sample.points[k]
      if (!held[k]) {
        held[k] = { side: k ? 'R' : 'L', startS: sample.time, point: v, maxSlipMm: 0 }
        spans.push(held[k])
      }
      const h = held[k]
      h.endS = sample.time
      h.maxSlipMm = Math.max(h.maxSlipMm, 1000 * Math.hypot(h.point[0] - v[0], h.point[2] - v[2]))
    })
  }
  return spans
}
async function play(p, role, key, shots = []) {
  const pack = packages[key],
    tool = 'motion-' + pack.id + '.play'
  const cursor = await p.evaluate((id) => {
    const samples = (window.fullBodySamples = [])
    window.sampling = true
    function sample() {
      if (!window.sampling) return
      const h = window.__habitat,
        m = h.stage.motion,
        r = m?.report,
        c = r?.clip,
        f = m?.frame
      if (c?.id.startsWith('vrma:' + id + ':') && f?.requestId && samples.at(-1)?.time !== c.timeS) {
        const d = h.stage.guide.garment
        samples.push({
          time: c.timeS,
          heading: c.headingDeg ?? 0,
          poseOwner: f.rootOwner,
          mask: c.mask,
          tracks: c.appliedBones,
          fingers: c.fingers,
          fingerDeg: c.fingerDeltaDeg,
          soleMm: r.soleMm,
          points: c.contactPoints ?? r.feet,
          support: r.support,
          min: d?.minSignedClearanceMm,
          lag: d?.lagMm,
          hem: d?.hemMm,
        })
      }
      window.requestAnimationFrame(sample)
    }
    window.requestAnimationFrame(sample)
    return window.__habitat.showcase.attempts.length
  }, pack.id)
  await p.fill('#dusk input', pack.title)
  await p.press('#dusk input', 'Enter')
  if (software) {
    // A slow GPU can skip the whole flight, joining two different foot plants
    // into one false slip. Advance one rendered frame per step, including
    // asset loading and the final handoff. Keep the timeout on Node time.
    const step = pack.mask === 'fullBody' ? 144 : 256
    const until = performance.now() + 70000
    let playing = false
    for (;;) {
      await p.clock.fastForward(playing ? step : 32)
      const { done, count } = await p.evaluate((n) => {
        const { showcase, stage } = window.__habitat
        const completed = showcase.attempts.length > n
        if (completed) window.sampling = false
        return {
          done: completed && !stage.animated && !stage.metrics.queued,
          count: window.fullBodySamples.length,
        }
      }, cursor)
      if (done) break
      playing = count > 0
      assert.ok(performance.now() < until, role + ' ' + key + ' timed out after ' + count + ' frames')
    }
    // All clips in this room share one controlled clock. Only release it
    // after the final pose and garment have settled, before export/idle checks.
    if (role === 'recipient' || key === keys.at(-1)) await p.clock.resume()
  }
  if (delivery) {
    for (const [ts, label] of shots) {
      await p.waitForFunction((t) => window.fullBodySamples.at(-1)?.time >= t, ts)
      await p.screenshot({ path: join(out, label + '.png') })
    }
  }
  await p.waitForFunction((n) => window.__habitat.showcase.attempts.length > n, cursor)
  const { samples, receipt, active } = await p.evaluate(() => {
    window.sampling = false
    return {
      samples: window.fullBodySamples,
      receipt: window.__habitat.showcase.attempts.at(-1),
      active: window.__habitat.stage.motion.active,
    }
  })
  assert.equal(receipt.id, tool, JSON.stringify(receipt))
  assert.equal(receipt.source, 'local_rule')
  assert.equal(receipt.result?.receipt.event, 'completed')
  assert.equal(active, false)
  assert.ok(samples.length >= 3, role + ' ' + key + ' no motion samples')
  const mid = samples.filter((s) => s.time >= 0.25 && s.time < pack.seconds - 0.31)
  const full = pack.mask === 'fullBody'
  assert.ok(
    mid.length > 0 &&
      mid.every((s) => s.mask === pack.mask && s.tracks === (full ? 51 : 42) && s.fingers === 30),
  )
  const summary = {
    receipt,
    samples: samples.length,
    tracks: mid[0].tracks,
    fingers: mid[0].fingers,
    peakFingerDeg: Math.max(...mid.map((s) => s.fingerDeg)),
  }
  if (key === 'wave') assert.ok(summary.peakFingerDeg > 10)
  if (full) {
    assert.ok(samples.every((s) => s.poseOwner === 'clip'))
    const air = samples.reduce((a, b) => (Math.min(...a.soleMm) > Math.min(...b.soleMm) ? a : b))
    const intervals = drift(samples)
    Object.assign(summary, {
      endAngleDeg: samples.at(-1).heading,
      peakClearanceCm: Math.min(...air.soleMm) / 10,
      peakTimeS: air.time,
      minimumSoleMm: Math.min(...samples.flatMap((s) => s.soleMm)),
      landedSoleMm: samples.at(-1).soleMm,
      planted: intervals,
      maxSlipMm: Math.max(...intervals.map((v) => v.maxSlipMm)),
    })
    assert.ok(summary.minimumSoleMm >= -0.01 && summary.landedSoleMm.every((h) => Math.abs(h) < 0.01))
    assert.ok(
      intervals.length >= 2 && summary.maxSlipMm < 0.1,
      JSON.stringify({ role, key, intervals }),
    )
    if (software) {
      const gaps = samples.slice(1).map((s, i) => s.time - samples[i].time)
      summary.maxSampleGapMs = Math.max(...gaps) * 1000
      assert.ok(summary.maxSampleGapMs < 150, role + ' ' + key + ' missed a clock step')
    }
    if (key === 'turn') assert.ok(Math.abs(Math.abs(summary.endAngleDeg) - 180) < 5)
    if (key === 'jump') {
      assert.ok(summary.peakClearanceCm > 10)
      for (const side of ['L', 'R']) {
        const plants = intervals.filter((s) => s.side === side && s.startS < s.endS)
        assert.ok(
          plants.some((s) => s.endS < air.time) && plants.some((s) => s.startS > air.time),
          role + ' missing pre/post-flight support for ' + side,
        )
      }
    }
  }
  if (role !== 'pilot') {
    summary.minSignedClearanceMm = Math.min(...samples.map((s) => s.min))
    summary.peakInertiaMm = Math.max(...samples.map((s) => Math.hypot(...s.lag)))
    summary.hemTravelMm = Math.max(
      ...samples.map((s) => Math.hypot(s.hem[0] - samples[0].hem[0], s.hem[1] - samples[0].hem[1])),
    )
    assert.ok(Number.isFinite(summary.minSignedClearanceMm) && summary.minSignedClearanceMm >= 0)
    if (full && !software) assert.ok(summary.peakInertiaMm > 1)
  }
  log.actors[role].actions[key] = summary
  await waitForHabitat(p)
  console.log(
    role,
    key,
    summary.samples,
    full
      ? {
          yaw: summary.endAngleDeg,
          airCm: summary.peakClearanceCm,
          slipMm: summary.maxSlipMm,
          maxGapMs: summary.maxSampleGapMs,
        }
      : { fingers: summary.fingers, peakDeg: summary.peakFingerDeg },
    summary.minSignedClearanceMm ?? '',
  )
}
let p
try {
  for (const role of actor ? [actor] : ['gnm', 'pilot']) {
    p = await open(role)
    await play(p, role, 'wave', [[1.5, 'wave-' + role]])
    await play(p, role, 'jump', [
      [1.2, role === 'gnm' ? 'jump-air-gnm' : 'jump-pilot'],
      [1.61, 'jump-land-' + role],
    ])
    await play(p, role, 'turn', [
      [1.13, 'turn-mid-' + role],
      [2.5, 'turn-end-' + role],
    ])
    for (const key of keys)
      assert.equal(
        log.actors[role].requests.filter((x) => x.endsWith('/ajian-' + key + '/clip.vrma')).length,
        1,
      )
    if (role === 'gnm') {
      const [save] = await Promise.all([p.waitForEvent('download'), p.click('#dusk-share')])
      await save.saveAs(file)
      log.bytes = (await stat(file)).size
      assert.ok(log.bytes > 0)
    }
    await close(p, role)
    if (role === 'gnm') {
      p = await open('recipient', true)
      await play(p, 'recipient', 'jump', [[1.2, 'offline-replay']])
      await close(p, 'recipient')
    }
  }
  assert.deepEqual(log.errors, [])
  assert.deepEqual(log.offline, [])
  log.passed = true
} catch (e) {
  console.error('fullbody failure', e.message, log.errors)
  if (p && !p.isClosed())
    await p.screenshot({ path: join(out, 'error.png'), timeout: 2500 }).catch(() => {})
  throw e
} finally {
  await writeFile(join(out, 'browser.json'), JSON.stringify(log, null, 2))
  await b.close()
  await site.close()
}
