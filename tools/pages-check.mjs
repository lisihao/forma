/** Run after npm run build. No Vite, no service routes, no cloud credentials.
 * --deliver preserves the exact browser download and the four documentation images. */
import assert from 'node:assert/strict'
import { decodeResource } from './bundle-report.mjs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import {
  instrumentGL,
  instrumentLifetime,
  waitForHabitat as ready,
  measureQuiet,
  checkLighting,
} from './habitat-gpu-check.mjs'
import { servePages } from './pages-static.mjs'
import { reviewImages, visionServer, mockKey, selectImage } from './pages-import-check.mjs'
import { actorPanel, waitForRig, checkRig, useVRM, localFileCheck } from './pages-actor-check.mjs'

const ci = process.argv.includes('--ci')
const deliver = process.argv.includes('--deliver') || process.env.FORMA_AB_DELIVER === '1'
// Keep both CSS viewports and every assertion with smaller software drawing buffers.
const software = process.env.FORMA_CI_SWIFTSHADER === '1' || ci
const scratch = resolve('test-results/habitat-ab/pages')
// An interrupted browser run must not mix a new download with the
// previous verification receipt. Publish only after both offline replays.
await mkdir(scratch, { recursive: true })
const sha = (value) => createHash('sha256').update(value).digest('hex')
const name = 'With-VRM.html',
  file = resolve(scratch, name)
const state = (p) => p.evaluate(() => window.__habitat)
const devices = [
  {
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: software ? 0.5 : 1,
    isMobile: false,
    hasTouch: false,
  },
  {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: software ? 1 : 3,
    isMobile: true,
    hasTouch: true,
  },
]
const report = {
  started: new Date().toISOString(),
  source: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  node: process.version,
  platform: process.platform + '-' + process.arch,
  dependencies: Object.fromEntries(
    await Promise.all(
      ['three', '@pixiv/three-vrm', 'playwright-core'].map(async (pkg) => [
        pkg,
        JSON.parse(await readFile('node_modules/' + pkg + '/package.json', 'utf8')).version,
      ]),
    ),
  ),
  inputs: Object.fromEntries(
    await Promise.all(
      [
        'package-lock.json',
        'tools/pages-check.mjs',
        'tools/pages-static.mjs',
        'tools/pages-actor-check.mjs',
        'tools/pages-import-check.mjs',
        'tools/habitat-gpu-check.mjs',
      ].map(async (path) => [path, sha(await readFile(path))]),
    ),
  ),
  runtimeSha256: sha(await readFile('dist/forma-habitat-runtime.html')),
  demoSha256: sha(await readFile('dist/plugins/actor-vrm/atelier.vrm')),
  file: name,
  images: {},
  pages: [],
  offline: [],
}
const site = await servePages()
const mock = await visionServer(new URL(site.url).origin)
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: [
    '--mute-audio',
    ...(software ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : []),
  ],
})
report.chrome = browser.version()

async function capture(p, label) {
  const png = await p.screenshot({ scale: 'css' })
  const bytes = deliver
    ? execFileSync('cwebp', ['-quiet', '-q', '89', '-o', '-', '--', '-'], {
        input: png,
        maxBuffer: 10 * 1024 * 1024,
      })
    : png
  const filename = label + (deliver ? '.webp' : '.png')
  await writeFile(resolve(scratch, filename), bytes)
  report.images[filename] = { bytes: bytes.length, sha256: sha(bytes) }
}

// Count every attempt, including failed requests, with an independent server log.
// Only the declared mock URL may receive the image. No interception serves assets.
async function run(device, offline, exercise) {
  const context = await browser.newContext({
    ...device,
    locale: 'zh-CN',
    offline,
    acceptDownloads: true,
  })
  const p = await context.newPage()
  p.setDefaultTimeout(software ? 60_000 : 20_000)
  const errors = [],
    counts = { http: 0, model: 0, notFound: 0, consoleErrors: 0, scriptErrors: 0 }
  const network = /^https?:/
  context.on('request', (r) => {
    const url = r.url()
    if (!network.test(url)) return
    counts.http++
    if (url.startsWith(mock.url + '/') || url.includes('/api/')) counts.model++
    if (offline || !(url.startsWith(site.url) || url === mock.url + '/chat/completions'))
      errors.push('unexpected request ' + url)
  })
  p.on('pageerror', (error) => {
    counts.scriptErrors++
    errors.push(error.message)
  })
  p.on('console', (m) => {
    if (m.type() === 'error') {
      counts.consoleErrors++
      errors.push(m.text().slice(0, 500))
    }
  })
  context.on('response', (r) => {
    if (r.status() === 404) counts.notFound++
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  context.on('requestfailed', (r) => {
    const failure = r.failure()?.errorText
    if (failure !== 'net::ERR_ABORTED') errors.push(failure + ' ' + r.url())
  })
  await instrumentLifetime(p)
  await instrumentGL(p)
  try {
    const result = await exercise(p)
    assert.deepEqual(errors, [])
    if (offline)
      assert.deepEqual(counts, { http: 0, model: 0, notFound: 0, consoleErrors: 0, scriptErrors: 0 })
    return { ...device, counts, ...result }
  } catch (e) {
    console.error(
      p.url(),
      errors,
      await p
        .locator('#feedback')
        .textContent({ timeout: 300 })
        .catch(() => ''),
    )
    await p.screenshot({ path: resolve(scratch, 'failure.png'), scale: 'css' }).catch(() => {})
    throw e
  } finally {
    await context.close()
  }
}
async function frontDoor(p, mobile) {
  await p.goto(site.url, { waitUntil: 'networkidle' })
  assert.match(await p.title(), /Forma/)
  const entries = await p.locator('.pathways a[href*="habitat.html"]').evaluateAll((links) =>
    links.map((link) => {
      const { x, y, right, bottom } = link.getBoundingClientRect()
      return {
        path: new URL(link.href).pathname + new URL(link.href).hash,
        x,
        y,
        right,
        bottom,
        fits: x >= 0 && y >= 0 && right <= innerWidth && bottom > y,
      }
    }),
  )
  assert.deepEqual(
    entries.map((e) => e.path),
    [
      '#co-built-home',
      '#golden-meadow',
      '#living-mechanics',
      '#project-island',
      '#island-beacon',
      '#jiangnan',
      '#world',
      '#assets',
    ].map((h) => '/forma/habitat.html' + h),
  )
  assert.ok(entries.every((e) => e.fits))
  assert.ok(
    await p.locator('.primary-action').evaluate((a) => a.getBoundingClientRect().bottom <= innerHeight),
  )
  assert.ok(
    await p.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        [...document.images].every((img) => img.naturalWidth > 0),
    ),
  )
  const frames = await p.evaluate(() => window.frameRequests)
  await p.waitForTimeout(1100)
  const idleRequests = (await p.evaluate(() => window.frameRequests)) - frames
  assert.equal(idleRequests, 0)
  if (!mobile) await capture(p, 'pages-home')
  // A valid HTTP response alone would also accept a misspelled hash that opens the default room.
  for (const [selector, id] of [
    ['.primary-action', 'seaside-residence'],
    ['.workbench a[href$="#seaside-atelier"]', 'seaside-atelier'],
    ['.workbench a[href$="#seaside-speaker"]', 'seaside-speaker'],
  ]) {
    await p.locator(selector).click()
    await p.waitForSelector('#loading[hidden]', { state: 'attached' })
    assert.equal(p.url(), site.url + 'habitat.html#' + id)
    assert.ok(await p.isVisible(id === 'seaside-atelier' ? '#atelier-open' : '#assembly-toggle'))
    await p.goto(site.url)
  }
  const pages = await p
    .locator('.more-links a:not([href*="#"])')
    .evaluateAll((links) => links.map((a) => a.href))
  assert.ok(pages.includes(site.url + 'studio.html') && pages.includes(site.url + 'field.html'))
  for (const url of [...pages, site.url + 'scale.html']) {
    await p.goto(url, { waitUntil: 'networkidle' })
    assert.ok(await p.evaluate(() => !!document.title))
    if (url.endsWith('/studio.html')) {
      await p.click('#file')
      const [download] = await Promise.all([
        p.waitForEvent('download'),
        p.getByText('导出独立应用', { exact: true }).click(),
      ])
      await download.saveAs(resolve(scratch, mobile ? 'phone-studio.html' : 'studio.html'))
    }
  }
  for (const [hash, selector] of [
    ['#co-built-home', 'body[data-home] #loading[hidden]'],
    ['#golden-meadow', '#field-projects'],
    ['#project-island', '#project-panel:not([hidden])'],
    ['#living-mechanics', '#physics-panel:not([hidden])'],
    ['#jiangnan', '#loading[hidden]'],
    ['#shape', '#shape-source'],
    ['#assets', '#asset-source option[value="nvidia-simready"]'],
    ['#plugins', '#plugin-list:not([hidden])'],
  ]) {
    await p.goto(site.url)
    await p.locator('a[href$="habitat.html' + hash + '"]').click()
    await p.waitForSelector(selector, { state: 'attached' })
    if (hash === '#co-built-home') {
      assert.ok(await p.isVisible('#home-play'))
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
    assert.equal(p.url(), site.url + 'habitat.html' + hash)
  }
  return { entries, otherPages: pages.map((url) => new URL(url).pathname), idleRequests }
}
async function play(p) {
  await p.goto(site.url)
  // SwiftShader can block the first locator until after a short cue has
  // finished. Observe the actual DOM publications from navigation onward.
  await p.addInitScript(() => {
    const events = (window.tourEvents = [])
    new MutationObserver(() => {
      const body = document.body
      const { tour, cue } = body.dataset
      if (!cue) return
      const { width, height } = body.getBoundingClientRect()
      events.push({
        tour,
        cue,
        at: performance.now(),
        visible: width > 0 && height > 0 && getComputedStyle(body).visibility === 'visible',
      })
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-cue'] })
  })
  await p.click('.more-links a[href$="#tour"]')
  await p.waitForSelector('body[data-tour=playing]')
  await p.waitForSelector('body[data-tour=finished], body[data-tour=interrupted]', { timeout: 130000 })
  const events = await p.evaluate(() => window.tourEvents)
  const required = ['table', 'enter', 'proof', 'doors', 'mix', 'sprint', 'end']
  const cues = events.filter((event) => required.includes(event.cue))
  assert.deepEqual(
    cues.map((event) => event.cue),
    required,
    JSON.stringify(events),
  )
  assert.equal(events.at(-1).tour, 'finished')
  for (const [i, event] of cues.entries()) {
    assert.ok(event.visible, event.cue)
    if (i) assert.ok(event.at - cues[i - 1].at < 35000, JSON.stringify(cues))
  }
  const elapsedMs = Math.round(cues.at(-1).at - cues[0].at)
  assert.ok(elapsedMs >= 80000 && elapsedMs < 100000, JSON.stringify(cues))
  await p.click('#tour-exit')
  await p.waitForSelector('body[data-tour=idle]')
  return { elapsedMs, complete: true, cues }
}
async function save(p, path) {
  await p.waitForSelector('#estimate[data-bytes]', { state: 'attached' })
  const estimate = Number(await p.getAttribute('#estimate', 'data-bytes'))
  await p.click('#export')
  const [download] = await Promise.all([p.waitForEvent('download'), p.click('#share-download')])
  await download.saveAs(path)
  const bytes = await readFile(path)
  assert.equal(bytes.length, estimate)
  assert.ok(!bytes.includes(mockKey) && !bytes.includes(mock.url))
  assert.ok(bytes.includes('Copyright (c) 2019-2026 pixiv Inc.'))
  // The standard download must not carry the unused GNM companion. Exercise
  // that optional second actor in a separate explicit two-actor delivery.
  const resources = (data) =>
    JSON.parse(data.toString('utf8').match(/id="forma-world-resources">([^<]+)</)[1])
  assert.ok(!Object.hasOwn(resources(bytes), '/habitat/lin.fgp'))
  await p.click('#export')
  await p.check('#share-guide')
  const [pair] = await Promise.all([p.waitForEvent('download'), p.click('#share-download')])
  await pair.saveAs(path)
  const expanded = await readFile(path)
  assert.ok(expanded.length > bytes.length)
  assert.ok(Object.hasOwn(resources(expanded), '/habitat/lin.fgp'))
  assert.ok(!expanded.includes(mockKey) && !expanded.includes(mock.url))
  return expanded
}
async function staticRun(p, mobile) {
  console.log('Checking static entries', p.viewportSize())
  const home = await frontDoor(p, mobile)
  await p.goto(site.url + 'habitat.html?diagnostics')
  await ready(p)
  const first = await state(p)
  const lighting = await checkLighting(p)
  const gpu = await p.evaluate(() => {
    const gl = document.querySelector('#scene').getContext('webgl2')
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
  })
  const idle = await measureQuiet(p)
  for (const id of ['sprint-board', 'personal-study']) {
    await p.click('#choose-domain')
    await p.click('[data-world="' + id + '"]')
    await ready(p)
    assert.equal((await state(p)).spec.meta.id, id)
  }
  assert.deepEqual((await state(p)).archive, first.archive)
  await actorPanel(p)
  await p.click('[data-toggle=importer-screenshot]')
  await p.click('#hide')
  await p.click('#shape-open')
  assert.equal(await p.locator('[data-importer=screenshot]').count(), 0)
  await p.click('#close')
  await actorPanel(p)
  await p.click('[data-toggle=importer-screenshot]')
  await p.click('#hide')
  const imports = await reviewImages(p, mock, mobile ? async () => {} : capture)
  console.log('Checked both screenshot channels', p.viewportSize())
  // A live override must not supersede an explicitly reviewed default.
  if ((await state(p)).stage.skin === 'jiangnan-study') {
    await p.click('#skin')
    await ready(p)
  }
  // The shipped artifact is a reviewed local example, never mock output.
  await p.click('#shape-open')
  await p.click('[data-importer=screenshot]')
  await p.click('[data-shot-example="0"]')
  await p.waitForSelector('#shape-confirm:enabled')
  await p.selectOption('[data-shot-skin]', 'jiangnan-study')
  await p.selectOption('[data-shot-camera]', 'handheld-real')
  await p.click('#shape-confirm')
  await ready(p)
  assert.equal((await state(p)).stage.skin, 'jiangnan-study')
  await useVRM(p)
  await capture(p, mobile ? 'phone-vrm' : 'vrm-actor')
  const actor = await checkRig(p, mobile, 3, software)
  await actorPanel(p)
  const record = await state(p)
  assert.equal(record.facts.spent, 1280)
  const path = mobile ? resolve(scratch, 'phone-export.html') : file
  const download = await save(p, path)
  const snapshot = JSON.parse(download.toString('utf8').match(/id="portable">([^<]+)</)[1])
  assert.deepEqual(snapshot.app, record.archive)
  assert.equal(snapshot.skin, record.stage.skin)
  const hash = sha(download)
  if (!mobile) {
    report.bytes = download.length
    report.sha256 = hash
  }
  console.log('Checked VRM handles, orbit, export', p.viewportSize(), download.length, hash)
  await p.goto(site.url + 'habitat.html?diagnostics&local-model#plugins')
  await ready(p)
  const custom = await localFileCheck(p, (p) =>
    save(p, resolve(scratch, mobile ? 'mobile-model.html' : 'desktop-model.html')),
  )
  console.log('Playing the live tour', p.viewportSize())
  const tour = await play(p)
  return {
    home,
    gpu,
    lighting,
    idle,
    imports,
    actor,
    custom,
    download: { sha256: hash, bytes: download.length },
    tour,
  }
}
async function offlineRun(p, mobile) {
  await p.goto(
    pathToFileURL(resolve(scratch, mobile ? 'phone-studio.html' : 'studio.html')).href + '?diagnostics',
  )
  await p.waitForFunction(() => window.__studio?.state && document.querySelector('#pins .pin'))
  assert.equal(await p.isVisible('#composer'), false)
  const open = async (path, name) => {
    await p.goto(pathToFileURL(path).href + '?diagnostics')
    await waitForRig(p, name)
    assert.equal((await state(p)).bill.calls, 0)
  }
  await open(resolve(scratch, mobile ? 'mobile-model.html' : 'desktop-model.html'), 'Local fabric')
  const customIdle = await measureQuiet(p)
  if (mobile) await open(resolve(scratch, 'phone-export.html'), 'Atelier')
  await open(file, 'Atelier')
  const start = await state(p)
  assert.equal(start.facts.spent, 1280)
  assert.equal(start.stage.skin, 'jiangnan-study')
  assert.equal(start.spec.meta.title, '个人消费账单')
  assert.equal(start.spec.character.actor, 'vrm')
  const local = await p.evaluate(() => {
    const e = document.querySelector('#forma-world-resources')
    return JSON.parse(e.textContent)['/plugins/actor-vrm/atelier.vrm']
  })
  assert.equal(sha(decodeResource(local, 'atelier.vrm')), report.demoSha256)
  const actor = await checkRig(p, mobile, 2, software)
  await p.click('#shape-open')
  await p.click('[data-importer=screenshot]')
  const localImage = await selectImage(p, 'image/webp', '#152331', true)
  assert.equal(localImage.skin, 'night-atelier')
  await p.click('[data-shot-example="1"]')
  await p.waitForSelector('#shape-confirm:enabled')
  assert.equal(await p.isDisabled('[data-shot-vision]'), true)
  await p.click('#shape-confirm')
  await waitForRig(p)
  assert.equal((await state(p)).facts.pending, 3)
  await p.click('#undo')
  await waitForRig(p)
  assert.deepEqual((await state(p)).archive, start.archive)
  await p.click('#skin')
  await ready(p)
  assert.deepEqual((await state(p)).workspace, start.workspace)
  assert.equal((await state(p)).bill.calls, 0)
  assert.deepEqual((await state(p)).pluginErrors, [])
  return { actor, customIdle, localImage, offlineReviewAndUndo: true }
}
try {
  for (const device of devices) {
    report.pages.push(await run(device, false, (p) => staticRun(p, device.isMobile)))
    assert.deepEqual(site.errors, [])
    assert.deepEqual(mock.errors, [])
    console.log('Static page passed', device.viewport)
  }
  for (const path of [
    'forma.wasm',
    'habitat/basis.wasm.gzip',
    'habitat/jiangnan-study.ktx2',
    'habitat/modern-studio.ktx2',
    'habitat/audio/birds.opus',
    'objects/forma-console-v2.glb',
    'plugins/actor-vrm/atelier.vrm',
    'forma-habitat-runtime.html',
    'forma-runtime.html',
  ])
    assert.ok(site.requests.has('/forma/' + path), 'Not exercised: ' + path)
  report.assets = [...site.requests].sort()
  for (const device of devices) {
    console.log('Replaying disconnected file', device.viewport)
    report.offline.push(await run(device, true, (p) => offlineRun(p, device.isMobile)))
  }
  assert.equal(sha(await readFile(file)), report.sha256)
  report.finished = new Date().toISOString()
  const evidence = JSON.stringify(report, null, 2) + '\n'
  await writeFile(resolve(scratch, 'verified.json'), evidence)
  await writeFile(
    resolve(scratch, 'SHA256SUMS'),
    report.sha256 + '  ' + name + '\n' + sha(evidence) + '  verified.json\n',
  )
  if (deliver) {
    const out = resolve('deliverables/Habitat-AB')
    const images = resolve('docs/habitat/ab')
    for (const dir of [out, images]) await mkdir(dir, { recursive: true })
    for (const filename of [name, 'verified.json', 'SHA256SUMS'])
      await copyFile(resolve(scratch, filename), resolve(out, filename))
    for (const filename of Object.keys(report.images))
      await copyFile(resolve(scratch, filename), resolve(images, filename))
    assert.equal(sha(await readFile(resolve(out, name))), report.sha256)
    console.log('Delivered', resolve(out, name))
  }
  console.log('Verified', file, report.sha256)
} finally {
  await browser.close()
  await mock.close()
  await site.close()
}
