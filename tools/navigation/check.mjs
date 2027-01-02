// Drive the built studio through its actual controls. No simulated provider,
// actor position writes, remote model calls, or network on the recipient.
import assert from 'node:assert/strict'
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { chromium } from 'playwright-core'
import { REVISION } from 'three'
import { servePages } from '../pages-static.mjs'
import {
  instrumentGL,
  instrumentLifetime,
  measureQuiet,
  waitForHabitat,
} from '../habitat-gpu-check.mjs'

const software = process.env.FORMA_CI_SWIFTSHADER === '1'
const delivery = !software && !process.env.CI && process.argv.includes('--deliver')
// Each CI lane runs on a fresh machine. Keep the real export, its source
// obstacle data and the offline recipient together. Direct also tests closure.
const groups = {
  all: ['static', 'dynamic', 'direct', 'disabled', 'offline'],
  routes: ['dynamic', 'direct', 'disabled'],
  offline: ['static', 'offline'],
}
const lane = process.argv.find((arg) => arg.startsWith('--lane='))?.slice(7) ?? 'all'
assert.ok(Object.hasOwn(groups, lane), 'Unknown navigation lane: ' + lane)
const out = resolve(process.env.OUT || '.local/navigation')
const file = join(out, 'Forma-Studio.html')
await mkdir(out, { recursive: true })
const site = await servePages()
const browser = await chromium.launch({
  channel: 'chrome',
  args: [
    '--mute-audio',
    '--disable-features=WebGPU',
    ...(software ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : []),
  ],
})
const log = {
  chrome: browser.version(),
  software,
  three: REVISION,
  errors: [],
  offlineHttp: [],
  cases: {},
}
const nav =
  /^(?:nav-raysynapse|raysynapse-navigation|walkmesh|route-panel|room|provider)-[\w-]{8}\.(?:js|wasm)$/
const renderer = /^raysynapse(?:-[\w-]{8})?\.wasm$/
const mm = (a, b) => 1e3 * Math.hypot(...a.map((v, i) => v - b[i]))

// A footfall, not an animation cycle boundary, defines each held contact.
function footLock(samples) {
  const holds = new Map()
  for (const s of samples)
    for (const i of [0, 1])
      if (s.support?.[i]) {
        const id =
          i +
          '-' +
          Math.floor(s.travel / s.stride + (s.base === 'mesh-walk-female' ? 0.5 : 0) + i * 0.5)
        if (!holds.has(id)) holds.set(id, { anchor: s.feet[i], frames: 0, driftMm: 0 })
        const lock = holds.get(id)
        lock.frames++
        lock.driftMm = Math.max(lock.driftMm, mm(lock.anchor, s.feet[i]))
      }
  return {
    footfalls: holds.size,
    heldSamples: Array.from(holds.values()).reduce((n, f) => n + f.frames, 0),
    maxSlipMm: Math.max(0, ...Array.from(holds.values(), (h) => h.driftMm)),
  }
}

// Independent swept disc vs oriented rectangle. Evaluate the whole path,
// including between frames. On each interval of the segment split by side
// planes, distance squared to the box is a convex quadratic.
function gap(a, b, box, radius) {
  const {
    center: [cx, , cz],
    size: [w, , d],
    yaw,
  } = box
  const x = Math.cos(yaw),
    z = Math.sin(yaw)
  const local = ([px, , pz]) => [(px - cx) * x - (pz - cz) * z, (px - cx) * z + (pz - cz) * x]
  const p = local(a),
    v = local(b).map((end, k) => end - p[k]),
    h = [w / 2, d / 2]
  const ticks = [0, 1]
  for (const k of [0, 1])
    if (v[k])
      for (const edge of [-h[k], h[k]]) {
        const t = (edge - p[k]) / v[k]
        if (t > 0 && t < 1) ticks.push(t)
      }
  ticks.sort((a, b) => a - b)
  const dist = (t) => Math.hypot(...p.map((c, k) => Math.max(0, Math.abs(c + t * v[k]) - h[k])))
  let best = Math.min(...ticks.map(dist))
  for (let i = 1; i < ticks.length; i++) {
    const from = ticks[i - 1],
      to = ticks[i]
    let slope = 0,
      norm = 0
    for (const k of [0, 1]) {
      const mid = p[k] + (v[k] * (from + to)) / 2
      if (Math.abs(mid) > h[k]) {
        slope += v[k] * (p[k] - Math.sign(mid) * h[k])
        norm += v[k] * v[k]
      }
    }
    if (norm) best = Math.min(best, dist(Math.max(from, Math.min(to, -slope / norm))))
  }
  return (best - radius) * 1e3
}
async function room(key, offline = false) {
  const p = await browser.newPage({
    offline,
    viewport: delivery ? { width: 1920, height: 1080 } : { width: 1280, height: 800 },
    deviceScaleFactor: software ? 0.34 : 1,
  })
  p.setDefaultTimeout(software ? 67000 : 33000)
  await p.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
  await instrumentGL(p)
  await instrumentLifetime(p)
  const requests = []
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) {
      if (offline) log.offlineHttp.push(r.url().slice(0, 130))
      requests.push(basename(new URL(r.url()).pathname))
    }
  })
  p.on('pageerror', (e) => log.errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') log.errors.push(m.text().slice(0, 210))
  })
  await p.goto(
    offline ? pathToFileURL(file).href + '?diagnostics' : site.url + 'habitat.html?diagnostics#' + key,
  )
  if (key === 'seaside-residence') await p.waitForFunction(() => window.__habitat?.stage?.guide?.ready)
  else await p.waitForSelector('#dusk[data-ready=true]')
  await waitForHabitat(p)
  const state = await p.evaluate(() => {
    const gl = document.querySelector('#scene').getContext('webgl2'),
      info = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      renderer: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'unknown',
      webgl2: !!gl,
      webgpu: !!navigator.gpu,
    }
  })
  assert.ok(state.webgl2 && !state.webgpu)
  if (software) assert.match(state.renderer, /SwiftShader/i)
  log.environment = state
  const boot = requests.filter((x) => nav.test(x) || renderer.test(x))
  assert.deepEqual(boot, [], key + ' startup fetched ' + boot.join(','))
  if (key === 'seaside-residence') {
    log.residenceStartup = boot
    await p.close()
    return
  }
  if (!offline) log.showcaseStartup = boot
  if (!offline) {
    await p.click('#dusk-more')
    for (let i = 0; i < 5 && !(await p.isVisible('#dusk-dress-garnet')); i++)
      await p.click('#dusk-more')
    await p.click('#dusk-dress-garnet')
    await p.waitForFunction(
      () =>
        window.__habitat.stage.guide?.garment?.id === 'garnet' &&
        document.querySelector('#dusk').dataset.phase === 'idle',
    )
    await waitForHabitat(p)
    await p.click('#dusk-poses')
    await p.click('#dusk-routes')
    await p.waitForSelector('#route-tools')
    await p.click('#route-top')
    assert.deepEqual(
      requests.filter((x) => /^(?:walkmesh-|raysynapse-navigation-)/.test(x)),
      [],
    )
  } else {
    const restored = await p.evaluate(() => window.__habitat.showcase.arrangement)
    assert.deepEqual(restored.boxes, log.cases.static.boxes)
    assert.equal(await p.isVisible('#route-tools'), false)
  }
  return { p, requests }
}
async function dispose(p) {
  const quiet = await measureQuiet(p)
  const handles = await p.evaluate(() => {
    dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
    return { ...window.liveGL }
  })
  assert.equal(Object.keys(handles).length, 10)
  assert.ok(
    Object.values(handles).every((n) => n === 0),
    JSON.stringify(handles),
  )
  await p.close()
  return { quiet, handles }
}

async function freeze(p) {
  // Do not replace the page clock while a native render is still queued
  // after camera, panel or obstacle changes.
  await waitForHabitat(p)
  const origin = await p.evaluate(() => performance.timeOrigin)
  await p.clock.install({ time: new Date(origin) })
  await p.clock.pauseAt(new Date(Date.now() + 3800))
  await p.evaluate(() => {
    const request = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (cb) => {
      window.frameRequests++
      return request(cb)
    }
  })
}
async function track(p, kind) {
  const stepping = software && kind !== 'blocked'
  if (stepping) await freeze(p)
  await p.evaluate((kind) => {
    const count = window.__habitat.showcase.attempts.length
    const motion = (window.navProof = { count, samples: [], changes: [], done: false })
    let prev,
      placed = false
    function sample() {
      const { stage, showcase } = window.__habitat
      const { route, frame, report } = stage.motion
      if (route && frame?.phase === 'approach') {
        if (motion.changes.at(-1)?.route.replans !== route.replans) {
          motion.changes.push({ route, at: frame.root, previous: prev })
        }
        const g = stage.guide.garment
        motion.samples.push({
          p: frame.root,
          travel: frame.travel,
          owner: frame.rootOwner,
          base: frame.base?.id,
          stride: frame.stride,
          feet: report?.feet,
          support: report?.support,
          clearance: g?.minSignedClearanceMm,
        })
        prev = frame.root
        if (kind === 'dynamic' && !placed && frame.travel >= 1.3) {
          placed = true
          const el = document.querySelector('#route-position')
          el.value = '74'
          el.dispatchEvent(new Event('input', { bubbles: true }))
          motion.atTravelM = frame.travel
        }
      }
      motion.done = showcase.attempts.length > count
      if (!motion.done) requestAnimationFrame(sample)
    }
    sample()
    if (kind === 'offline') {
      const input = document.querySelector('#dusk input')
      input.value = '绕开花箱，去观海椅上坐下'
      input.form.requestSubmit()
    } else document.getElementById('route-go').click()
  }, kind)
  if (stepping) {
    for (let i = 0; i < 230; i++) {
      const state = await p.evaluate(() => {
        const { motion, metrics, animated } = window.__habitat.stage
        return {
          running: motion?.events.at(-1)?.event === 'started',
          done: window.navProof.done && !animated && !metrics.queued,
        }
      })
      if (state.done) break
      await p.clock.fastForward(state.running ? (kind === 'direct' ? 162 : 274) : 64)
      if (!state.running) await p.waitForTimeout(40)
    }
    assert.equal(await p.evaluate(() => window.navProof.done), true, 'motion never finished: ' + kind)
    await p.clock.resume()
  } else await p.waitForFunction(() => window.navProof.done)
  await waitForHabitat(p)
  const { samples, changes, atTravelM, receipt, event, posture, boxes, profile, route, actor, dress } =
    await p.evaluate(() => {
      const h = window.__habitat,
        m = h.stage.motion
      return {
        ...window.navProof,
        receipt: h.showcase.attempts.at(-1),
        event: m.events.at(-1),
        posture: m.posture,
        boxes: h.showcase.arrangement.boxes,
        profile: h.showcase.arrangement.body,
        route: m.route,
        actor: h.spec.character.actor,
        dress: h.stage.guide.garment?.id,
      }
    })
  const result = (log.cases[kind] = {
    actor,
    dress,
    receipt,
    event,
    posture,
    route,
    boxes,
    profile,
    frames: samples.length,
  })
  assert.equal(actor, 'gnm-real')
  assert.equal(dress, 'garnet')
  if (kind === 'blocked') {
    assert.ok(!route.reachable && !route.waypoints.length && !samples.length)
    assert.equal(event.event, 'blocked')
    assert.equal(event.reason, 'unreachable')
    assert.ok(receipt.error && !posture)
    console.log('sealed', event.event, event.reason)
    return
  }
  assert.ok(route.reachable && receipt.result?.completed, JSON.stringify(receipt))
  assert.equal(event.event, 'settled')
  assert.equal(posture.seat, kind === 'direct' ? 'window-chair' : 'bay-chair')
  assert.equal(posture.pose, kind === 'offline' ? 'closed' : 'crossL')
  assert.equal(posture.hands, kind === 'offline' ? 'separate' : 'stack')
  assert.equal(route.provider, kind === 'disabled' ? 'direct' : 'raysynapse')
  assert.ok(
    samples.length >= 6 &&
      samples.every((v) => v.owner === 'navigation' && v.base === 'accad-walk-cycle'),
  )
  assert.equal(new Set(samples.map((v) => v.stride)).size, 1)
  result.footLock = footLock(samples)
  if (!software)
    assert.ok(
      result.footLock.footfalls >= 2 && result.footLock.maxSlipMm < 0.1,
      JSON.stringify(result.footLock),
    )
  const points = route.waypoints
  result.directM = mm(changes[0].route.waypoints[0], points.at(-1)) / 1000
  result.travelM = route.startTravelM + route.lengthM
  result.minGarmentClearanceMm = Math.min(...samples.map((s) => s.clearance))
  assert.ok(result.minGarmentClearanceMm >= 0)
  if (!boxes.length) {
    assert.equal(points.length, 2)
    assert.ok(Math.abs(result.travelM - result.directM) < 1e-6)
  } else {
    assert.ok(result.travelM > result.directM && points.length > 2)
    result.minObstacleClearanceMm = Math.min(
      ...boxes.flatMap((o) => points.slice(1).map((b, i) => gap(points[i], b, o, profile.radius))),
    )
    result.minSampleClearanceMm = Math.min(
      ...boxes.flatMap((o) =>
        samples
          .filter((s) => s.travel >= route.startTravelM)
          .map((s) => gap(s.p, s.p, o, profile.radius)),
      ),
    )
    assert.ok(
      result.minObstacleClearanceMm > 0 && result.minSampleClearanceMm > 0,
      JSON.stringify(result),
    )
  }
  if (kind === 'dynamic') {
    const join = changes[1]
    assert.equal(changes.length, 2)
    assert.equal(route.replans, 1)
    assert.ok(route.previousInvalid)
    result.original = changes[0].route
    result.insertedAtM = atTravelM
    result.joinMm = mm(join.previous, route.waypoints[0])
    result.firstFrameStepMm = mm(join.previous, join.at)
    assert.ok(result.joinMm < 0.001 && result.firstFrameStepMm < 0.001)
  }
  if (kind === 'offline') assert.equal(receipt.source, 'local_rule')
  console.log(
    kind,
    result.frames,
    result.travelM.toFixed(3) + 'm',
    result.minObstacleClearanceMm ?? '',
    result.joinMm ?? '',
    posture.pose,
  )
}
let active
try {
  if (!software && lane !== 'offline') await room('seaside-residence')
  const files = await readdir('dist/assets')
  assert.ok(!files.some((f) => renderer.test(f)))
  const bytes = await Promise.all(
    files
      .filter((f) => nav.test(f))
      .map(async (name) => {
        const data = await readFile('dist/assets/' + name)
        return { name, bytes: data.byteLength, gzip: gzipSync(data).byteLength }
      }),
  )
  const chunk = bytes.find((f) => f.name.startsWith('walkmesh-'))
  const wasm = bytes.find((f) => f.name.endsWith('.wasm'))
  assert.ok(chunk && wasm)
  log.bundle = {
    chunk,
    wasm,
    files: bytes,
    rendererWasm: files.filter((f) => renderer.test(f)),
    raySynapse: '0.1.0-alpha.14',
  }
  for (const kind of groups[lane]) {
    const { p, requests } = await room('dusk-showcase', kind === 'offline')
    active = p
    if (kind === 'static') {
      await p.click('#route-add')
      const [download] = await Promise.all([p.waitForEvent('download'), p.click('#dusk-share')])
      await download.saveAs(file)
      log.portableBytes = (await stat(file)).size
      assert.ok(log.portableBytes > 0)
      await waitForHabitat(p)
      assert.ok(!requests.includes(wasm.name))
    }
    if (kind === 'direct') {
      await p.click('#route-barrier')
      await track(p, 'blocked')
      if (delivery) {
        await p.click('#route-level')
        await p.screenshot({ path: join(out, 'blocked.png') })
        await p.click('#route-top')
      }
      await p.click('#route-clear')
      // The near seat has a fully open approach. The far approach grazes
      // the other chair's voxel boundary even without the added planter.
      await p.selectOption('#route-destination', 'window-chair')
    }
    if (kind === 'disabled') {
      await p.click('#route-toggle')
      assert.equal(
        await p.evaluate(() =>
          window.__habitat.showcase.tools.some((id) => id.startsWith('navigation.')),
        ),
        false,
      )
    }
    await track(p, kind)
    if (kind === 'disabled') {
      await p.click('#route-toggle')
      assert.equal(
        await p.evaluate(() =>
          window.__habitat.showcase.tools.some((id) => id.startsWith('navigation.')),
        ),
        true,
      )
      log.cases.disabled.reEnabled = true
    }
    if (delivery)
      await p.screenshot({
        path: join(out, kind === 'offline' ? 'offline-replay.png' : kind + '-finish.png'),
      })
    const row = log.cases[kind]
    row.requests = requests.filter((f) => nav.test(f))
    if (!['disabled', 'offline'].includes(kind)) {
      for (const asset of [chunk, wasm])
        assert.equal(requests.filter((f) => f === asset.name).length, 1)
    } else assert.ok(!requests.includes(wasm.name))
    assert.ok(!requests.some((f) => renderer.test(f)))
    Object.assign(row, await dispose(p))
    active = undefined
  }
  assert.deepEqual(log.offlineHttp, [])
  assert.deepEqual(log.errors, [])
  log.passed = true
  console.log('passed', lane, Object.keys(log.cases), log.portableBytes ?? '')
} catch (error) {
  if (active && !active.isClosed()) {
    console.log(
      await active
        .evaluate(() => [
          window.__habitat?.stage?.motion?.events?.slice(-2),
          document.getElementById('route-status')?.innerText,
          document.querySelector('.dusk-hint')?.innerText,
        ])
        .catch(() => null),
    )
    await active.screenshot({ path: join(out, 'failure.png'), timeout: 3000 }).catch(() => {})
  }
  throw error
} finally {
  await writeFile(join(out, 'metrics.json'), JSON.stringify(log, null, 2))
  await browser.close()
  await site.close()
}
