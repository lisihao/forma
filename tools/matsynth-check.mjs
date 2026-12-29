/** Run on a production build. --deliver keeps the browser download, its
 * independent offline replays, four WebPs and three matched comparisons. */
import assert from 'node:assert/strict'
import { decodeResource } from './bundle-report.mjs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { cpus } from 'node:os'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { servePages } from './pages-static.mjs'
import {
  instrumentGL,
  instrumentLifetime,
  measureQuiet,
  waitForHabitat as ready,
} from './habitat-gpu-check.mjs'
import { installMaterialProbe, auditMaterials } from './matsynth-lifecycle.mjs'

const deliver = process.argv.includes('--deliver')
const scratch = resolve('test-results/matsynth')
const app = 'Matsynth-Atelier.html'
const comparison = 'Compare.html'
const surfaces = ['brushed_steel', 'floorboard', 'granite', 'leather', 'linen', 'porcelain', 'stone']
const path = (name) => resolve(scratch, name)
const fileURL = (name) => pathToFileURL(path(name)).href
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const node = (...argv) => execFileSync(process.execPath, argv, { maxBuffer: 128 * 1024 * 1024 })
const imageNames = ['atelier-before', 'atelier-after', 'closeup-before', 'closeup-512', 'closeup-after']
const special = ['compare-before-after', 'closeup-wood-brass', 'atelier-full', 'phone-matsynth']
const materialPath = '/plugins/material-matsynth/'
const wasm = materialPath + 'matsynth.wasm'
const source = materialPath + 'source.zip'
const toggle = '[data-toggle="material-matsynth"]'
const quality = '[data-matsynth="size"]'
const desktop = { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 }
const phone = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 3,
}
await mkdir(scratch, { recursive: true })
node('tools/verify-matsynth.mjs')
const assets = {}
for (const key of [wasm, source]) {
  const binary = await readFile('public' + key)
  assert.deepEqual(await readFile('dist' + key), binary, 'Run npm run build after changing assets')
  assets[key] = { bytes: binary.length, sha256: sha(binary) }
}
const site = await servePages()
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const report = {
  started: new Date().toISOString(),
  source: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  node: process.version,
  chrome: browser.version(),
  cpu: cpus()[0].model,
  platform: process.platform + '-' + process.arch,
  lock: sha(await readFile('package-lock.json')),
  runtime: sha(await readFile('dist/forma-habitat-runtime.html')),
  assets,
  runs: [],
  frames: {},
  images: {},
}
const read = (p) => p.evaluate(() => window.__matsynth)
const frameState = (p) => p.evaluate(() => window.__habitat.stage)
async function openControls(p) {
  if (!(await p.locator('#inspector').isVisible())) await p.click('#inspect')
  if (!(await p.locator('#plugin-list').isVisible())) await p.click('#plugins')
  await p.locator(toggle).waitFor()
  await ready(p)
}
async function settled(p, size = 512, seed = 7) {
  await ready(p)
  const s = await read(p)
  assert.equal(s?.phase, 'ready', JSON.stringify(s))
  assert.equal(s.seed, seed)
  assert.equal(s.size, size)
  assert.deepEqual(s.materials.map((m) => m.material).sort(), surfaces)
  assert.ok(s.materials.every((m) => m.seed === seed && m.size === size && m.ms > 0))
  return s
}
function webp(name, png) {
  const bytes = execFileSync('cwebp', ['-quiet', '-sharp_yuv', '-q', '94', '-o', '-', '--', '-'], {
    input: png,
    maxBuffer: 24 * 1024 * 1024,
  })
  assert.equal(bytes.toString('ascii', 8, 12), 'WEBP')
  report.images[name + '.webp'] = { bytes: bytes.length, sha256: sha(bytes) }
  return writeFile(path(name + '.webp'), bytes)
}

// Capture the ISP output before UI compositing. As in habitat-camera-check,
// a zero-delta wheel requests one new resolve on a settled camera.
async function capture(p, name) {
  await ready(p)
  const { image, ...pose } = await p.evaluate(
    () =>
      new Promise((resolve) => {
        const c = document.querySelector('#scene')
        c.dispatchEvent(new WheelEvent('wheel', { deltaY: 0 }))
        requestAnimationFrame(() => {
          const { yaw, elevation, zoom, metrics } = window.__habitat.stage
          resolve({
            yaw,
            elevation,
            zoom,
            dpr: metrics.dpr,
            camera: metrics.camera,
            pixels: metrics.pixels,
            image: c.toDataURL('image/png').split(',')[1],
          })
        })
      }),
  )
  assert.equal(pose.camera, 'handheld-real')
  const png = Buffer.from(image, 'base64')
  assert.ok(png.length > 50000, 'Blank screenshot')
  await writeFile(path(name + '.png'), png)
  report.frames[name] = { pose, sha256: sha(png) }
  if (deliver) await webp(name, png)
  return png
}
async function orbit(p) {
  const before = await frameState(p)
  const b = await p.locator('#scene').boundingBox()
  const x = b.x + b.width * 0.5,
    y = b.y + b.height * 0.28
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x + 64, y + 12, { steps: 10 })
  await p.mouse.up()
  await ready(p)
  const after = await frameState(p)
  assert.ok(Math.abs(after.yaw - before.yaw) > 0.1)
  const frames = after.metrics.frames - before.metrics.frames
  const shadowUpdates = after.metrics.shadowUpdates - before.metrics.shadowUpdates
  assert.ok(frames > 0)
  assert.equal(shadowUpdates, 0)
  await p.click('#home')
  await ready(p)
  return { frames, shadowUpdates }
}

async function run(mode, device, exercise, filename = app) {
  const offline = mode !== 'pages'
  const swatch = mode === 'swatch-file'
  const context = await browser.newContext({
    ...device,
    offline,
    locale: 'zh-CN',
    acceptDownloads: true,
  })
  const p = await context.newPage()
  p.setDefaultTimeout(45000)
  const counts = { http: 0, model: 0, notFound: 0, scriptErrors: 0, consoleErrors: 0, workers: 0 }
  const errors = []
  context.on('request', (r) => {
    const u = r.url()
    if (!/^https?:/.test(u)) return
    counts.http++
    if (u.includes('/api/') || u.includes('/chat/completions')) counts.model++
    if (offline || !u.startsWith(site.url)) errors.push('Unexpected URL ' + u)
  })
  context.on('response', (r) => {
    if (r.status() === 404) counts.notFound++
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  context.on('requestfailed', (r) => errors.push(r.failure()?.errorText + ' ' + r.url()))
  p.on('pageerror', (e) => {
    counts.scriptErrors++
    errors.push(e.message)
  })
  p.on('console', (m) => {
    if (m.type() === 'error') {
      counts.consoleErrors++
      errors.push(m.text().slice(0, 512))
    }
  })
  p.on('worker', (w) => {
    if (w.url().startsWith('blob:')) counts.workers++
  })
  try {
    await instrumentLifetime(p)
    await instrumentGL(p)
    if (!offline || swatch) await installMaterialProbe(p)
    await p.goto((offline ? fileURL(filename) : site.url + 'habitat.html') + '?diagnostics')
    await ready(p)
    if (!offline) {
      assert.equal((await read(p)).phase, 'idle')
      assert.ok(!site.requests.has('/forma' + wasm), 'WASM fetched before a consumer mounted')
      await p.click('#choose-domain')
      await p.click('[data-world="focus-desk"]')
    }
    const first = swatch ? await read(p) : await settled(p)
    assert.equal((await frameState(p)).skin, swatch ? 'jiangnan-study' : 'night-atelier')
    await p.evaluate(() => document.fonts.ready)
    const result = await exercise(p, first)
    const end = await p.evaluate(() => ({
      modelCalls: window.__habitat.bill.calls,
      pluginErrors: window.__habitat.pluginErrors,
      gl: document.querySelector('#scene').getContext('webgl2').getError(),
    }))
    assert.deepEqual(end, { modelCalls: 0, pluginErrors: [], gl: 0 })
    if (offline) assert.equal(counts.http, 0)
    assert.equal(counts.model, 0)
    assert.ok(counts.workers > 0)
    assert.deepEqual(errors, [])
    report.runs.push({ mode, ...device, counts, ...end, ...result })
    console.log('✓', mode, counts, result.idle)
  } catch (error) {
    console.error(mode, errors, await read(p).catch(() => undefined))
    await p.screenshot({ path: path('failure-' + mode + '.png') }).catch(() => {})
    throw error
  } finally {
    await context.close()
  }
}

async function verifyPacked(p) {
  await p.click('#export')
  const [download] = await Promise.all([p.waitForEvent('download'), p.click('#share-download')])
  await download.saveAs(path(app))
  const packed = await readFile(path(app))
  const text = packed.toString('utf8')
  const files = JSON.parse(text.match(/id="forma-world-resources">([^<]+)</)[1])
  for (const [key, info] of Object.entries(assets))
    assert.equal(sha(decodeResource(files[key], key)), info.sha256)
  const credits = JSON.parse(text.match(/id="credits">([^<]+)</)[1])
  assert.ok(credits.includes('Andreas Xirtus') && credits.includes(source))
  assert.ok(credits.includes(await readFile('third_party/matsynth/LICENSE-MPL-2.0', 'utf8')))
  const cli = node('tools/habitat.mjs', 'pack', 'examples/habitat/focus-desk.json')
  assert.equal(sha(cli), sha(packed), 'Browser and CLI players must match')
  report.player = { name: app, bytes: packed.length, sha256: sha(packed), browserMatchesCLI: true }
}
async function proof(p) {
  await openControls(p)
  const [download] = await Promise.all([p.waitForEvent('download'), p.click('[data-matsynth=source]')])
  await download.saveAs(path('source.zip'))
  assert.equal(sha(await readFile(path('source.zip'))), assets[source].sha256)
  const seed = await read(p)
  // A timer inside the page must run while the high-res batch is computing.
  const response = await p.evaluate(async (selector) => {
    const start = performance.now()
    const menu = document.querySelector(selector)
    menu.value = '1024'
    menu.dispatchEvent(new Event('change', { bubbles: true }))
    let ticks = 0
    while (window.__matsynth?.phase === 'loading') {
      await new Promise((r) => setTimeout(r, 50))
      ticks++
      if (performance.now() - start > 45000) throw Error('Worker timed out')
    }
    return { ticks, wallMs: performance.now() - start }
  }, quality)
  assert.ok(response.ticks >= 2, 'Main thread did not service timers during synthesis')
  const high = await settled(p, 1024)
  await p.click('#hide')
  await settled(p, 1024)
  if (deliver) await webp('atelier-full', await p.screenshot())
  await capture(p, 'atelier-after')
  await openControls(p)
  await p.click(toggle)
  await p.click('#hide')
  await capture(p, 'atelier-before')
  await openControls(p)
  await p.click(toggle)
  await settled(p, 1024)
  await p.click('[data-matsynth=detail]')
  await ready(p)
  assert.ok((await frameState(p)).zoom >= 6)
  await p.selectOption(quality, '512')
  await settled(p)
  await p.click('#hide')
  await capture(p, 'closeup-512')
  await openControls(p)
  await p.selectOption(quality, '1024')
  await settled(p, 1024)
  await p.click('#hide')
  const macro = await capture(p, 'closeup-after')
  assert.deepEqual(report.frames['closeup-512'].pose, report.frames['closeup-after'].pose)
  assert.notEqual(report.frames['closeup-512'].sha256, report.frames['closeup-after'].sha256)
  if (deliver) await webp('closeup-wood-brass', macro)
  await openControls(p)
  await p.click(toggle)
  await p.click('#hide')
  await capture(p, 'closeup-before')
  for (const shot of ['atelier', 'closeup']) {
    const before = report.frames[shot + '-before'],
      after = report.frames[shot + '-after']
    assert.deepEqual(before.pose, after.pose)
    assert.notEqual(before.sha256, after.sha256)
  }
  await openControls(p)
  await p.click(toggle)
  await settled(p, 1024)
  await p.selectOption(quality, '512')
  await settled(p)
  await p.click('#hide')
  await ready(p)
  assert.equal((await frameState(p)).zoom, report.frames['closeup-after'].pose.zoom)
  await p.click('#home')
  await ready(p)
  return {
    cold512: seed.materials,
    high1024: high.materials,
    response,
    sourceDownload: true,
    orbit: await orbit(p),
    idle: await measureQuiet(p),
  }
}
async function mobile(p) {
  await openControls(p)
  const fit = await p.evaluate(() =>
    Array.from(document.querySelectorAll('.matsynth-options, .matsynth-options *')).every(
      (el) =>
        el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1,
    ),
  )
  assert.ok(fit, 'Material tools overflow the phone')
  await p.click('[data-matsynth=next]')
  await ready(p)
  const next = await read(p)
  assert.notEqual(next.seed, 7)
  await settled(p, 512, next.seed)
  await p.click('[data-matsynth=detail]')
  await p.click('#hide')
  await ready(p)
  assert.ok((await frameState(p)).zoom >= 6)
  const macroZoom = (await frameState(p)).zoom
  await openControls(p)
  const input = p.locator('[data-matsynth=seed]')
  await input.fill('7')
  await input.dispatchEvent('change')
  await p.selectOption(quality, '1024')
  await settled(p, 1024)
  await p.click('#hide')
  await p.click('#home')
  await ready(p)
  // Use a real two-contact gesture to frame the whole instrument on a phone.
  const cdp = await p.context().newCDPSession(p)
  for (let i = 0; i <= 10; i++) {
    const dx = 40 + 9 * i
    await cdp.send('Input.dispatchTouchEvent', {
      type: i ? 'touchMove' : 'touchStart',
      touchPoints: [
        { x: 195 - dx, y: 330, id: 1 },
        { x: 195 + dx, y: 330, id: 2 },
      ],
    })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await cdp.detach()
  await ready(p)
  const zoom = (await frameState(p)).zoom
  assert.ok(zoom > 3.1 && zoom < 3.4, 'pinch did not frame the dial')
  if (deliver) await webp('phone-matsynth', await p.screenshot())
  return {
    fit,
    switchedSeed: next.seed,
    captureSeed: 7,
    size: 1024,
    macroZoom,
    zoom,
    idle: await measureQuiet(p),
  }
}

async function draftProof(p) {
  const b = await p.locator('#scene').boundingBox()
  const pos = (await frameState(p)).coords['widget/focus']
  await p.mouse.click(b.x + pos.x + b.width * 0.054, b.y + pos.y)
  await openControls(p)
  const input = p.locator('[data-matsynth=seed]')
  await input.fill('51687')
  assert.ok(await p.evaluate(() => window.__habitat.spec.widgets[0].config.deadline !== null))
  await p.waitForFunction(() => window.__habitat.spec.widgets[0].config.remainingMs === 0)
  assert.equal(await input.inputValue(), '51687')
  assert.ok(await input.evaluate((el) => el === document.activeElement))
  assert.equal((await read(p)).seed, 7, 'draft applied during an unrelated refresh')
  await input.press('Tab')
  await settled(p, 512, 51687)
  return { draftKept: true, focusKept: true, commitOnBlur: true, idle: await measureQuiet(p) }
}

// A different world has no material consumers until its user adds a sample.
// Fail one worker launch, then exercise the real offline retry, pick and undo.
async function swatchProof(p, initial) {
  assert.equal(initial.phase, 'idle')
  const snapshot = () =>
    p.evaluate(() => ({
      archive: window.__habitat.archive,
      revision: window.__habitat.revision,
      widget: window.__habitat.spec.widgets?.find((w) => w.type === 'matsynth-swatch'),
      uploads: window.__materialProbe.snapshot().map((t) => t.id),
      textures: window.liveGL.Texture,
      jobs: window.__materialProbe.jobs,
    }))
  const before = await snapshot()
  assert.equal(before.jobs.compiled, 0)
  await openControls(p)
  await p.evaluate(() => {
    const Native = window.Worker
    window.Worker = class extends Native {
      constructor(url, options) {
        if (options?.name === 'Matsynth') {
          window.Worker = Native
          throw Error('fixture: blocked first worker launch')
        }
        super(url, options)
      }
    }
  })
  await p.click('[data-use=matsynth-swatch]')
  await ready(p)
  const failed = await read(p)
  assert.equal(failed.phase, 'error')
  assert.match(failed.error, /blocked first worker launch/)
  assert.deepEqual((await snapshot()).uploads, [])
  await p.click('[data-matsynth=retry]')
  await ready(p)
  await p.click('#hide')
  await ready(p)
  const added = await snapshot()
  assert.equal(added.revision, before.revision + 1)
  assert.equal(added.uploads.length, 3)
  assert.equal((await read(p)).materials[0].material, 'granite')
  const b = await p.locator('#scene').boundingBox()
  const center = (await frameState(p)).coords['widget/' + added.widget.id]
  assert.ok(center.visible)
  await p.mouse.click(b.x + center.x, b.y + center.y)
  await ready(p)
  const changed = await snapshot()
  assert.equal(changed.revision, added.revision + 1)
  assert.equal(changed.widget.config.material, 'quartz')
  assert.equal((await read(p)).materials[0].material, 'quartz')
  assert.equal(changed.uploads.length, 3)
  assert.ok(changed.uploads.every((id) => !added.uploads.includes(id)))
  await p.click('#undo')
  await ready(p)
  assert.equal((await read(p)).materials[0].material, 'granite')
  await p.click('#undo')
  await ready(p)
  const end = await snapshot()
  assert.deepEqual(end.archive, before.archive)
  assert.deepEqual(end.uploads, [])
  assert.equal(end.textures, before.textures)
  assert.equal((await read(p)).phase, 'idle')
  assert.deepEqual(end.jobs, { compiled: 1, created: 3, terminated: 3, peak: 1 })
  return {
    skin: 'jiangnan-study',
    failedLaunchRecovered: true,
    picked: ['granite', 'quartz'],
    restored: true,
    jobs: end.jobs,
    idle: await measureQuiet(p),
  }
}

async function compareScreen(device) {
  const context = await browser.newContext({ ...device, offline: true, acceptDownloads: true })
  const p = await context.newPage()
  const issues = []
  p.on('pageerror', (e) => issues.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') issues.push(m.text())
  })
  context.on('request', (r) => {
    if (/^https?:/.test(r.url())) issues.push(r.url())
  })
  try {
    await p.goto(fileURL(comparison))
    await p.waitForSelector('#save:enabled')
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    const stage = p.locator('#stage')
    if (!device.isMobile) await webp('compare-before-after', await stage.screenshot())
    const b = await stage.boundingBox()
    await p.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.5)
    await p.mouse.down()
    await p.mouse.move(b.x + b.width * 0.28, b.y + b.height * 0.5, { steps: 5 })
    await p.mouse.up()
    assert.ok(Math.abs(Number(await p.inputValue('#split')) - 28) <= 1)
    await p.click('[data-view=closeup]')
    await p.waitForSelector('#save:enabled')
    await p.locator('#split').focus()
    const prior = Number(await p.inputValue('#split'))
    await p.keyboard.press('ArrowRight')
    assert.equal(Number(await p.inputValue('#split')), prior + 1)
    if (device.isMobile) {
      const spot = await stage.boundingBox()
      await p.touchscreen.tap(spot.x + spot.width * 0.75, spot.y + spot.height * 0.5)
      assert.ok(Math.abs(Number(await p.inputValue('#split')) - 75) <= 1)
    }
    const macroSrc = await p.locator('#after').getAttribute('src')
    await p.click('[data-view=resolution]')
    await p.waitForSelector('#save:enabled')
    assert.equal(await p.locator('.before').innerText(), '标准 512²')
    assert.equal(await p.locator('.after').innerText(), '特写 1024²')
    assert.ok((await p.locator('#after').getAttribute('src')) === macroSrc)
    assert.ok((await p.locator('#before').getAttribute('src')) !== macroSrc)
    await p.click('#zoom-in')
    assert.equal(await p.locator('#zoom-value').innerText(), '125%')
    const [saved] = await Promise.all([p.waitForEvent('download'), p.click('#save')])
    await saved.saveAs(path('cut.webp'))
    assert.equal((await readFile(path('cut.webp'))).toString('ascii', 8, 12), 'WEBP')
    assert.deepEqual(issues, [])
    return {
      width: device.viewport.width,
      drag: true,
      keyboard: true,
      resolutionComparison: true,
      zoom: true,
      export: true,
      issues,
    }
  } finally {
    await context.close()
  }
}
try {
  await run('pages', desktop, async (p) => {
    assert.ok(site.requests.has('/forma' + wasm))
    await verifyPacked(p)
    await openControls(p)
    const gpu = await auditMaterials(p)
    await p.click('#hide')
    await settled(p)
    return { gpu, orbit: await orbit(p), idle: await measureQuiet(p) }
  })
  assert.deepEqual(site.errors, [])
  report.static = { prefix: '/forma/', uniquePaths: site.requests.size, errors: site.errors }
  await run('file', { ...desktop, deviceScaleFactor: 1.5 }, proof)
  await run('phone-file', phone, mobile)
  // A separate fixture shortens the countdown only, preserving the handout.
  const fixture = JSON.parse(await readFile('examples/habitat/focus-desk.json', 'utf8'))
  fixture.widgets[0].config.remainingMs = 3000
  await writeFile(path('timer.json'), JSON.stringify(fixture))
  await writeFile(path('timer.html'), node('tools/habitat.mjs', 'pack', path('timer.json')))
  await run('timer-fixture', desktop, draftProof, 'timer.html')
  await writeFile(
    path('sample.html'),
    node('tools/habitat.mjs', 'pack', 'examples/habitat/personal-study.json'),
  )
  await run('swatch-file', desktop, swatchProof, 'sample.html')
  const ruler = JSON.parse(
    node('tools/photoreal-ruler.mjs', ...imageNames.map((n) => path(n + '.png'))),
  )
  for (const [i, { metrics }] of ruler.results.entries()) {
    assert.ok(metrics && metrics.p95 > metrics.p5)
    report.frames[imageNames[i]].ruler = metrics
  }
  if (deliver) {
    node('tools/matsynth-compare.mjs', '--input', scratch, '--out', path(comparison))
    report.comparison = {
      name: comparison,
      sha256: sha(await readFile(path(comparison))),
      checks: [await compareScreen(desktop), await compareScreen(phone)],
    }
  }
  report.completed = new Date().toISOString()
  await writeFile(path('verified.json'), JSON.stringify(report, null, 2) + '\n')
  if (deliver) {
    const docs = resolve('docs/habitat/matsynth'),
      out = resolve('deliverables/Habitat-Matsynth')
    await mkdir(docs, { recursive: true })
    await mkdir(out, { recursive: true })
    for (const name of [...special.map((n) => n + '.webp'), comparison, 'verified.json'])
      await copyFile(path(name), resolve(docs, name))
    const files = [app, comparison, 'verified.json', 'source.zip']
    const sums = []
    for (const name of files) {
      const target = resolve(out, name)
      await copyFile(path(name), target)
      sums.push(sha(await readFile(target)) + '  ' + name)
    }
    await writeFile(resolve(out, 'SHA256SUMS'), sums.join('\n') + '\n')
  }
  console.log('✓', report.player, report.static, report.completed)
} finally {
  await browser.close()
  await site.close()
}
