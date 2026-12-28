/** Run after npm run build. Only --deliver replaces the finished offline file and unedited shots. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { servePages } from './pages-static.mjs'
import { instrumentGL, instrumentLifetime, waitForHabitat, measureQuiet } from './habitat-gpu-check.mjs'

const deliver = process.argv.includes('--deliver')
const folder = resolve('deliverables/Habitat-Q4B-Meadow')
const scratch = join(folder, '.checks')
const photos = resolve('docs/habitat/golden-meadow')
const html = 'Golden-Meadow.html'
await mkdir(scratch, { recursive: true })
const site = await servePages()
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
const report = { chrome: browser.version(), shots: [], quiet: {}, offlineRequests: [], errors: [] }
const click = (p, id) => p.locator(id).click()
const state = (p) =>
  p.evaluate(() => {
    const h = window.__habitat,
      s = h.stage
    return {
      env: h.environment,
      risks: h.facts.project_risks,
      over: h.facts.over,
      nav: s.viewpoint,
      sky: s.outdoor,
      lens: s.metrics.camera,
      mode: s.renderMode,
      live: window.liveGL,
      gl: document.querySelector('#scene').getContext('webgl2').getError(),
      errors: h.pluginErrors,
    }
  })
async function open(url, mobile = false, offline = false) {
  const p = await browser.newPage({
    locale: 'zh-CN',
    viewport: mobile ? { width: 390, height: 844 } : { width: 1920, height: 1080 },
    deviceScaleFactor: mobile ? 2 : 1,
    hasTouch: mobile,
    isMobile: mobile,
    acceptDownloads: true,
  })
  p.setDefaultTimeout(30000)
  p.on('pageerror', (e) => report.errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error' || /INVALID_OPERATION|context lost/i.test(m.text()))
      report.errors.push(m.text().slice(0, 650))
  })
  p.on('request', (r) => {
    if (offline && /^https?:/i.test(r.url())) report.offlineRequests.push(r.url().slice(0, 130))
  })
  p.on('websocket', (s) => report.errors.push(s.url().slice(0, 130)))
  if (offline) await p.context().setOffline(true)
  await instrumentGL(p)
  await instrumentLifetime(p)
  await p.addInitScript(() => {
    const raf = window.requestAnimationFrame
    window.samples = []
    window.requestAnimationFrame = (callback) =>
      raf((t) => {
        const probe = window.timeGPU
        const query = probe && probe.gl.createQuery()
        if (query) probe.gl.beginQuery(probe.ext.TIME_ELAPSED_EXT, query)
        const count = window.draws,
          start = performance.now()
        try {
          callback(t)
        } finally {
          const calls = window.draws - count
          if (calls > 0 && window.sampling) window.samples.push([t, performance.now() - start, calls])
          if (query) {
            probe.gl.endQuery(probe.ext.TIME_ELAPSED_EXT)
            if (calls > 0) probe.queries.push(query)
            else probe.gl.deleteQuery(query)
          }
        }
      })
  })
  await p.goto(url)
  await p.waitForFunction(
    () => {
      const s = window.__habitat?.stage
      return (
        s?.guide?.ready &&
        s.outdoor?.mapped &&
        Object.values(s.widgets).every((w) => w.phase === 'ready')
      )
    },
    null,
    { polling: 90 },
  )
  await settled(p)
  return p
}
async function settled(p) {
  await waitForHabitat(p)
  const s = await state(p)
  assert.equal(s.gl, 0)
  assert.deepEqual(s.errors, [])
  return s
}
async function shot(p, name) {
  const lossless = [
    'golden-hour',
    'mobile',
    'storm-risk-flash',
    'inspect-wireframe',
    'trampled',
    'recovered',
  ].includes(name)
  const file = name + (lossless ? '.png' : '.jpg')
  const encoded = await p.screenshot({
    path: join(scratch, file),
    scale: 'css',
    ...(lossless ? { type: 'png' } : { type: 'jpeg', quality: 96 }),
  })
  // Measure encoded sRGB output, without changing any captured pixels.
  const saturation = await p.evaluate(async (b64) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.fromBase64(b64)]))
    const c = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')
    c.drawImage(bitmap, 0, 0)
    bitmap.close()
    const { data } = c.getImageData(0, 0, c.canvas.width, c.canvas.height)
    const bins = new Uint32Array(1001)
    for (let i = 0; i < data.length; i += 4) {
      const hi = Math.max(data[i], data[i + 1], data[i + 2])
      const lo = Math.min(data[i], data[i + 1], data[i + 2])
      bins[Math.round((1000 * (hi - lo)) / Math.max(1, hi))]++
    }
    let total = 0
    return bins.findIndex((n) => (total += n) >= data.length / 8) / 10
  }, encoded.toString('base64'))
  if (!name.startsWith('inspect-'))
    assert.ok(saturation >= 15 && saturation <= 25, file + ' median saturation ' + saturation)
  report.shots.push({ file, saturation })
  console.log('Chrome', file, saturation)
  return createHash('sha256').update(encoded).digest('hex')
}
async function save(p, file) {
  await click(p, '#export')
  assert.ok(await p.isChecked('#share-ir'))
  const [download] = await Promise.all([p.waitForEvent('download'), click(p, '#share-download')])
  await download.saveAs(join(scratch, file))
  const bytes = await readFile(join(scratch, file))
  return { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
}
async function sunlight(p, minute) {
  const input = p.locator('#solar-minute')
  await input.fill(String(minute))
  const s = await settled(p)
  assert.equal(s.sky.minutes, minute)
  return s.sky.elevation
}
const percentiles = (a) => {
  a.sort((x, y) => x - y)
  return [0.5, 0.95].map((q) => Number(a[Math.floor(q * (a.length - 1))].toFixed(3)))
}
// Query a separate interval, so any driver overhead cannot bias frame cadence.
// Never wait on a query synchronously or include the query handles in leak counts.
async function gpuTime(p) {
  const supported = await p.evaluate(() => {
    const gl = document.querySelector('#scene').getContext('webgl2')
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
    if (!ext) return false
    gl.getParameter(ext.GPU_DISJOINT_EXT)
    window.timeGPU = { gl, ext, queries: [] }
    return true
  })
  if (!supported) return { reason: 'Unavailable' }
  await p.waitForTimeout(1750)
  const result = await p.evaluate(async () => {
    const { gl, ext, queries } = window.timeGPU
    delete window.timeGPU
    const values = [],
      deadline = performance.now() + 2000
    try {
      for (const q of queries) {
        while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
          if (performance.now() > deadline) return { reason: 'Timeout' }
          await new Promise((resolve) => setTimeout(resolve, 16))
        }
        values.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6)
      }
      if (gl.getParameter(ext.GPU_DISJOINT_EXT)) return { reason: 'Disjoint' }
      return { values }
    } finally {
      for (const q of queries) gl.deleteQuery(q)
    }
  })
  if (result.reason) return result
  if (!result.values?.length || result.values.every((n) => n === 0))
    return { reason: 'No valid elapsed time' }
  return { n: result.values.length, ms: percentiles(result.values) }
}
async function sample(p) {
  await p.evaluate(() => {
    window.samples = []
    window.sampling = true
    document.querySelector('#breeze').click()
  })
  await p.waitForTimeout(3400)
  const frames = await p.evaluate(() => {
    window.sampling = false
    const gl = document.querySelector('#scene').getContext('webgl2')
    const debug = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      drawingBuffer: [gl.drawingBufferWidth, gl.drawingBufferHeight],
      renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      timerAvailable: !!gl.getExtension('EXT_disjoint_timer_query_webgl2'),
      samples: window.samples.slice(6),
    }
  })
  const { samples, ...info } = frames
  assert.ok(samples.length > 15)
  const gpu = await gpuTime(p)
  await p.evaluate(() => document.querySelector('#breeze').click())
  await settled(p)
  return {
    ...info,
    gpu,
    n: samples.length,
    interval: percentiles(samples.slice(1).map(([t], i) => t - samples[i][0])),
    cpu: percentiles(samples.map((row) => row[1])),
    calls: percentiles(samples.map((row) => row[2])),
  }
}
async function risks(p) {
  await click(p, '#field-projects')
  await click(p, '#project-panel [data-project="visual"]')
  const field = p.locator('[data-risk="visual_2"]')
  await field.selectOption('late')
  await p.waitForFunction(() => window.__habitat.stage.outdoor.flash > 0.52)
  const peak = await state(p)
  assert.equal(peak.risks, 1)
  assert.equal(peak.env.weather, 0)
  assert.equal(peak.sky.lightning, false)
  await shot(p, 'storm-risk-flash')
  const storm = await settled(p)
  await shot(p, 'storm-clouds')
  assert.equal(storm.sky.storm, 1)
  assert.equal(storm.sky.flash, 0)
  report.quiet.storm = await measureQuiet(p)
  await field.selectOption('')
  const clear = await settled(p)
  assert.equal(clear.risks, 0)
  assert.equal(clear.env.weather, 1)
  assert.equal(clear.sky.storm, 0)
  assert.deepEqual(clear.nav, storm.nav)
  await shot(p, 'risk-cleared')
  await click(p, '#field-projects')
  await click(p, '#lightning')
  await p.waitForFunction(() => window.__habitat.stage.outdoor.flash > 0.2)
  const demo = await state(p)
  assert.equal(demo.sky.lightning, true)
  assert.equal(demo.risks, 0)
  await click(p, '#lightning')
  assert.equal((await settled(p)).sky.storm, 0)
  report.weather = {
    risk: peak.risks,
    weather: peak.env.weather,
    flash: peak.sky.flash,
    cleared: clear.env.weather,
    demo: demo.sky.flash,
  }
}
async function inspect(p) {
  await click(p, '#inspect')
  await settled(p)
  await p.locator('#feedback').waitFor({ state: 'hidden' })
  await p.mouse.move(1, 1)
  const before = await state(p)
  const image = async () =>
    createHash('sha256')
      .update(await p.locator('#scene').screenshot({ scale: 'css' }))
      .digest('hex')
  const reference = await image()
  const modes = ['normal', 'depth', 'ao', 'wireframe', 'final']
  const primitives = {}
  for (const mode of modes) {
    await click(p, '[data-render="' + mode + '"]')
    const actual = await settled(p)
    assert.equal(actual.mode, mode)
    await p.mouse.move(1, 1)
    await p.waitForFunction(() => document.querySelector('#idle').textContent === '0', null, {
      polling: 100,
    })
    const label = await p.locator('#primitive-label').innerText()
    assert.equal(label, mode === 'wireframe' ? 'Lines' : 'Triangles')
    const count = Number((await p.locator('#triangles').innerText()).replaceAll(',', ''))
    assert.ok(count > 10000)
    primitives[mode] = { label, count }
    await shot(p, 'inspect-' + mode)
  }
  const after = await state(p)
  assert.deepEqual(after.live, before.live)
  assert.equal(await image(), reference, 'Final pixels must be restored')
  report.inspection = {
    modes,
    primitives,
    liveBefore: before.live,
    liveAfter: after.live,
    finalMatch: true,
  }
  report.tokens = await p.locator('#cost').innerText()
  assert.match(report.tokens, /输入 0.*输出 0/)
  await click(p, '#hide')
  await settled(p)
}
async function overspend(p) {
  // Edit an actual portable declaration through Preview and Adopt. Keep the
  // project risks clear, so only the overrun law can darken the coast.
  await click(p, '#inspect')
  const editor = p.locator('#source')
  const board = JSON.parse(await editor.inputValue())
  assert.equal(board.meta.budget, 12)
  assert.equal(board.ledger.length, 0)
  board.ledger.push({ id: 'extra', name: '临时排期', amount: 13, included: true, category: '研发' })
  await editor.fill(JSON.stringify(board))
  await click(p, '#preview')
  await click(p, '#adopt')
  const crisis = await settled(p)
  assert.equal(crisis.risks, 0)
  assert.equal(crisis.over, 1)
  assert.equal(crisis.env.weather, 0)
  assert.equal(crisis.sky.storm, 1)
  await click(p, '#undo')
  const recovered = await settled(p)
  assert.equal(recovered.over, 0)
  assert.equal(recovered.sky.storm, 0)
  await click(p, '#hide')
  await settled(p)
  report.overrun = {
    budget: board.meta.budget,
    spent: 13,
    over: crisis.over,
    risks: crisis.risks,
    weather: crisis.env.weather,
    undo: recovered.env.weather,
  }
}
async function leaveDeck(p) {
  // Start on the real wooden platform facing the east gate. A browser click
  // intersects the hillside, then W must continue the climb without teleporting.
  await p.evaluate(() => {
    location.hash = 'at=7,1.65,2.55,-1.5707963267948966,-.286,1&sun=1172&by=walk'
  })
  await p.waitForFunction(() => window.__habitat.stage.viewpoint?.at[0] === 7)
  const start = await settled(p)
  assert.equal(start.nav.at[1], 1.65)
  const canvas = await p.locator('#scene').boundingBox()
  await p.mouse.click(canvas.x + canvas.width * 0.5, canvas.y + canvas.height * 0.5)
  await p.waitForFunction(() => window.__habitat.stage.navigation.moving, null, { polling: 55 })
  const accelerating = await state(p)
  assert.ok(accelerating.nav.at[0] < 7.75)
  await p.waitForFunction(() => !window.__habitat.stage.navigation.moving, null, { polling: 75 })
  const arrival = await state(p)
  assert.ok(arrival.nav.at[0] > 9.6 && Math.abs(arrival.nav.at[2] - 2.55) < 0.04)
  assert.ok(arrival.sky.tracks > 0)
  await p.keyboard.down('w')
  await p.waitForTimeout(1100)
  await p.keyboard.up('w')
  const released = await state(p)
  await p.waitForFunction(() => !window.__habitat.stage.navigation.moving, null, { polling: 55 })
  const slope = await state(p)
  assert.ok(released.nav.at[0] > arrival.nav.at[0] + 0.65)
  assert.ok(slope.nav.at[0] > released.nav.at[0] && slope.nav.at[1] > 1.65)
  report.deckWalk = {
    start: start.nav.at.slice(0, 3),
    afterTap: arrival.nav.at.slice(0, 3),
    afterW: slope.nav.at.slice(0, 3),
    stamps: slope.sky.tracks,
  }
  await settled(p)
}
async function trail(p) {
  await click(p, '#walk')
  await settled(p)
  await p.evaluate(() => {
    location.hash = 'at=16,3,3.6,0.12,-0.62,1&sun=1172&by=walk'
  })
  await p.waitForFunction(() => Math.abs(window.__habitat.stage.navigation.position[0] - 16) < 0.01)
  await settled(p)
  await p.locator('#feedback').waitFor({ state: 'hidden' })
  await p.keyboard.press('h')
  await settled(p)
  await p.keyboard.down('s')
  await p.waitForTimeout(2900)
  await p.keyboard.up('s')
  await p.waitForFunction(() => !window.__habitat.stage.navigation.moving, null, { polling: 70 })
  const pressed = await state(p)
  assert.ok(pressed.sky.tracks > 10)
  assert.ok(pressed.nav.at[2] > 7)
  const a = await shot(p, 'trampled')
  const recovered = await settled(p)
  assert.equal(recovered.sky.tracks, 0)
  assert.deepEqual(recovered.nav, pressed.nav)
  const b = await shot(p, 'recovered')
  assert.notEqual(a, b)
  report.trample = { stamps: pressed.sky.tracks, after: recovered.sky.tracks, pose: recovered.nav }
  report.quiet.recovered = await measureQuiet(p)
  await p.keyboard.press('h')
  await click(p, '#orbit')
  await settled(p)
  await click(p, '#walk')
  await settled(p)
  assert.equal((await state(p)).nav.by, 'walk')
}
async function compareSky(p) {
  await click(p, '#bird')
  await settled(p)
  await p.locator('#feedback').waitFor({ state: 'hidden' })
  report.solar = {}
  for (const [minute, name] of [
    [720, 'noon'],
    [1172, 'golden'],
    [1215, 'blue'],
  ]) {
    report.solar[name] = await sunlight(p, minute)
    await p.locator('#scene').focus()
    await p.keyboard.press('h')
    await settled(p)
    await shot(p, 'drone-' + name)
    await p.keyboard.press('h')
    await settled(p)
  }
  await sunlight(p, 1172)
  await click(p, '#framing')
  await settled(p)
}
async function desktop(url) {
  const p = await open(url, false, true)
  report.desktop = (await state(p)).sky
  assert.equal(report.desktop.storm, 0)
  assert.ok(Math.abs(report.desktop.elevation - 15) < 0.01)
  report.quiet.offline = await measureQuiet(p)
  await p.keyboard.press('h')
  await settled(p)
  await shot(p, 'golden-hour')
  report.desktopFrames = await sample(p)
  const original = (await state(p)).nav
  async function frame(at) {
    await p.evaluate((at) => {
      location.hash = 'at=' + at.join(',') + '&sun=1172&by=drone'
    }, at)
    await p.waitForFunction((x) => window.__habitat.stage.viewpoint?.at[0] === x, at[0])
    await settled(p)
  }
  await frame([21.6, 3.38, 7.35, 0.576, -0.033, 1.22])
  await shot(p, 'wildflowers')
  await frame(original.at)
  await p.keyboard.press('h')
  await settled(p)
  report.quiet.breeze = await measureQuiet(p)
  await risks(p)
  await inspect(p)
  await compareSky(p)
  report.finishes = []
  for (const id of ['film', 'natural', 'clean', 'cinema']) {
    await p.locator('#outdoor-lens').selectOption(id)
    const s = await settled(p)
    assert.equal(s.lens, id)
    report.finishes.push(s.lens)
  }
  await sunlight(p, 1050)
  await click(p, '#share-view')
  await p.waitForFunction(() => location.hash.startsWith('#at='))
  const saved = (await state(p)).nav
  await p.reload()
  await p.waitForFunction(() => window.__habitat?.stage?.outdoor?.mapped)
  const restored = await settled(p)
  assert.equal(restored.sky.minutes, 1050)
  assert.equal(restored.nav.by, saved.by)
  assert.ok(saved.at.every((n, i) => Math.abs(n - restored.nav.at[i]) < 1e-8))
  report.share = new URL(p.url()).hash
  await leaveDeck(p)
  await trail(p)
  await overspend(p)
  await p.close()
}
async function phone(url) {
  const p = await open(url, true, true)
  const first = await state(p)
  report.mobile = first.sky
  assert.equal(first.sky.mobile, true)
  assert.ok(first.sky.blade < report.desktop.blade)
  const overflow = await p.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    toolbar:
      document.querySelector('#outdoor').scrollWidth - document.querySelector('#outdoor').clientWidth,
  }))
  assert.deepEqual(overflow, { width: 390, toolbar: 0 })
  await shot(p, 'mobile')
  report.mobileFrames = await sample(p)
  await p.locator('#walk').tap()
  const walk = await settled(p)
  const box = await p.locator('#stick').boundingBox()
  const touch = await p.context().newCDPSession(p)
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2
  for (const [type, dy] of [
    ['touchStart', 0],
    ['touchMove', -29],
  ])
    await touch.send('Input.dispatchTouchEvent', { type, touchPoints: [{ x, y: y + dy }] })
  await p.waitForTimeout(790)
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  const active = await state(p)
  assert.ok(active.nav.at[2] < walk.nav.at[2] - 0.38)
  assert.ok(active.sky.tracks > 0)
  report.mobileTouch = { stamps: active.sky.tracks, deltaZ: active.nav.at[2] - walk.nav.at[2] }
  report.quiet.mobile = await measureQuiet(p)
  await p.close()
}
try {
  const route = site.url + 'habitat.html?diagnostics#'
  const base = await open(route + 'project-island')
  const risk = await state(base)
  assert.equal(risk.risks, 2)
  assert.equal(risk.sky.storm, 1)
  report.island = await save(base, 'project-island.html')
  await base.close()
  const start = await open(route + 'golden-meadow')
  report.file = await save(start, html)
  await start.close()
  // Same project, same editable export options at origin/main 624f64b.
  // Re-check the local sample if retained. No baseline HTML enters Git.
  const baseline = 12921066
  const old = await readFile(join(scratch, '624f64b-project-island.html')).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
  if (old) assert.equal(old.length, baseline)
  report.byteDelta = {
    baseline,
    island: report.island.bytes - baseline,
    meadow: report.file.bytes - baseline,
  }
  assert.ok(Math.max(report.byteDelta.island, report.byteDelta.meadow) < 1500000)
  console.log('Files', report.island, report.file, report.byteDelta)
  await site.close()
  report.pages = { paths: site.requests.size, errors: site.errors }
  assert.deepEqual(site.errors, [])
  const url = pathToFileURL(join(scratch, html)).href + '?diagnostics'
  await desktop(url)
  await phone(url)
  assert.deepEqual(report.errors, [])
  assert.deepEqual(report.offlineRequests, [])
  if (deliver) {
    await mkdir(photos, { recursive: true })
    for (const { file } of report.shots) await rename(join(scratch, file), join(photos, file))
    await rename(join(scratch, html), join(folder, html))
  }
  await writeFile(join(scratch, 'evidence.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify(report, null, 2))
} catch (error) {
  console.error(report.errors, report.offlineRequests, site.errors)
  throw error
} finally {
  await browser.close()
  await site.close()
}
