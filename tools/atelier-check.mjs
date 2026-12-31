/** Real browser evidence for the coastal atelier. Run after building dist. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { instrumentGL, instrumentLifetime, measureQuiet, waitForHabitat } from './habitat-gpu-check.mjs'
import { servePages } from './pages-static.mjs'

const ci = process.argv.includes('--ci')
const assemblyOnly = process.argv.includes('--assembly')
const output = resolve(assemblyOnly ? 'test-results/assembly' : 'test-results/atelier')
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
await mkdir(output, { recursive: true })
const runtime = await readFile('dist/forma-habitat-runtime.html')
const report = {
  started: new Date().toISOString(),
  source: git('rev-parse', 'HEAD'),
  workingTreeDirty: Boolean(git('status', '--porcelain')),
  runtimeSha256: digest(runtime),
  platform: process.platform + '-' + process.arch,
  node: process.version,
  provenance: 'local_rule',
  pages: {},
  screenshots: {},
  errors: [],
}
let site
let browser

async function open(name, url, mobile = false, worldId = 'seaside-atelier') {
  const offline = url.startsWith('file:')
  const stats = (report.pages[name] = {
    offline,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    touchEmulation: mobile,
    httpRequests: 0,
    externalRequests: 0,
    apiRequests: 0,
  })
  const page = await browser.newPage({
    offline,
    viewport: stats.viewport,
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: mobile && !ci ? 2 : 1,
    locale: 'zh-CN',
    acceptDownloads: true,
  })
  page.setDefaultTimeout(ci ? 90000 : 30000)
  const fail = (message) => report.errors.push(name + ' ' + String(message).slice(0, 500))
  page.on('request', (request) => {
    const address = request.url()
    if (!/^https?:/.test(address)) return
    stats.httpRequests++
    if (/\/api\/|\/chat\/completions/.test(address)) stats.apiRequests++
    if (offline || !address.startsWith(site.url)) {
      stats.externalRequests++
      fail('unexpected request ' + address)
    }
  })
  page.on('response', (response) => {
    if (response.status() >= 400) fail(response.status() + ' ' + response.url())
  })
  page.on('pageerror', (error) => fail(error.message))
  page.on('websocket', (socket) => fail('unexpected websocket ' + socket.url()))
  page.on('console', (message) => {
    if (
      message.type() === 'error' ||
      /INVALID_(ENUM|VALUE|OPERATION)|context lost/i.test(message.text())
    )
      fail(message.text())
  })
  await instrumentLifetime(page)
  await instrumentGL(page)
  await page.goto(url)
  await page.waitForFunction(
    (id) => window.__habitat?.spec?.meta.id === id && window.__habitat?.stage?.metrics?.frames,
    worldId,
    { polling: 100 },
  )
  await waitForHabitat(page)
  await page.locator('#atelier-open').waitFor({ state: 'visible' })
  assert.equal(await page.innerText('#intent-open'), '对话')
  assert.equal(await page.getAttribute('#intent-panel', 'aria-label'), '和设计搭档说话')
  stats.devicePixelRatio = await page.evaluate(() => devicePixelRatio)
  stats.backend = await page.evaluate(() => {
    const gl = document.querySelector('#scene').getContext('webgl2')
    const debug = gl?.getExtension('WEBGL_debug_renderer_info')
    return gl?.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) ?? 'unavailable'
  })
  return page
}

async function state(page) {
  await waitForHabitat(page)
  return page.evaluate(() => {
    const view = window.__habitat
    const widgets = Object.fromEntries(
      view.spec.widgets.filter((w) => ['west', 'east'].includes(w.id)).map((w) => [w.id, w.config]),
    )
    const gl = document.querySelector('#scene').getContext('webgl2')
    return {
      widgets,
      revision: view.revision,
      metrics: view.stage.metrics,
      bill: view.bill,
      pluginErrors: view.pluginErrors,
      glError: gl.getError(),
      readStatus: document.querySelector('#atelier-read')?.dataset.status ?? null,
      widgetsRendered: view.stage.widgets,
      materialMaps: window.__matsynth?.materials.map((m) => m.material).sort(),
      camera: { ...view.stage.navigation, lighting: view.stage.outdoor },
    }
  })
}

async function capture(page, name) {
  await waitForHabitat(page)
  await page.mouse.move(1, 1)
  await page.waitForTimeout(160)
  const stats = await state(page)
  assert.equal(stats.glError, 0, 'WebGL error at ' + name)
  assert.deepEqual(stats.pluginErrors, [], 'plugin errors at ' + name)
  assert.deepEqual(stats.bill, { calls: 0, input: 0, output: 0, unknown: 0 }, 'model bill at ' + name)
  const bytes = await page.screenshot({ path: join(output, name + '.png'), scale: 'css' })
  report.screenshots[name] = {
    bytes: bytes.length,
    sha256: digest(bytes),
    metrics: stats.metrics,
    materialMaps: stats.materialMaps,
    camera: stats.camera,
    objects: stats.widgetsRendered,
    bill: stats.bill,
    gpuTimeMs: null,
  }
  return stats
}

async function selectPart(page, object = 'west') {
  await page.selectOption('#atelier-object', object)
  await page.selectOption('#atelier-part', 'screen')
  await waitForHabitat(page)
}

async function expectStatus(page, status) {
  await page.waitForFunction(
    (expected) => document.querySelector('#atelier-read')?.dataset.status === expected,
    status,
    { polling: 100 },
  )
  assert.equal(await page.locator('#atelier-read').getAttribute('data-status'), status)
}

async function download(page, name = 'Atelier') {
  await page.click('#export')
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#share-download')])
  const path = join(output, name + '.html')
  await file.saveAs(path)
  const bytes = await readFile(path)
  assert.equal(bytes.includes('private-width-canary'), false, 'private table leaked')
  report[name === 'Atelier' ? 'offlineFile' : name] = { bytes: bytes.length, sha256: digest(bytes) }
  return pathToFileURL(path).href + '?diagnostics'
}

async function programs() {
  const app = site.url + 'habitat.html?diagnostics#seaside-atelier'
  const p = await open('programs', app)
  const ask = async (page, request) => {
    if (request) await page.fill('#intent-prompt', request)
    await page.click('#intent-plan')
    await page.waitForFunction(
      () => document.querySelector('#intent-panel').dataset.phase !== 'planning',
    )
    const text = await page.innerText('#intent-result')
    assert.ok(await page.isVisible('#intent-accept'), text)
    return text
  }
  const saved = async (page) => page.evaluate(() => window.__habitat.spec.automation)
  const clock = async (page, value) => page.fill('#intent-time', value)
  await p.click('#intent-open')
  assert.equal(await p.inputValue('#intent-time'), '09:25')
  await clock(p, '16:00')
  const base = await state(p)
  const sentence = '以后太阳从西边照进来，就自动调整这扇窗的格栅角度。不要挡住我坐在长凳上看海的视线。'
  const west = await ask(p, sentence)
  const preview = await capture(p, 'proposal')
  assert.equal(preview.widgetsRendered.west.tilt, -65)
  assert.equal(preview.revision, base.revision)
  await p.click('#intent-cancel')
  assert.equal((await state(p)).widgetsRendered.west.tilt, 0)
  assert.equal(await saved(p), undefined)
  await p.fill('#intent-prompt', '西窗遮阳，保留至少 90% 的视野')
  await p.click('#intent-plan')
  await p.getByText(/没有符合下限的方案/).waitFor()
  assert.equal((await state(p)).revision, base.revision)
  await ask(p, '西窗遮阳，保留至少 80% 的视野')
  await p.click('#intent-accept')
  assert.equal((await state(p)).revision, base.revision + 1)
  const first = await saved(p)
  assert.equal(first.skills.items.length, 1)
  await p.click('#intent-undo')
  assert.equal(await saved(p), undefined)
  await p.click('#intent-redo')
  assert.deepEqual(await saved(p), first)
  assert.equal(await p.getAttribute('#intent-panel', 'data-authorized'), 'false')
  await ask(p)
  await p.click('#intent-accept')
  await clock(p, '09:25')
  await p.waitForFunction(() => window.__habitat.stage.widgets.west.tilt === 0)
  await clock(p, '16:00')
  await p.waitForFunction(() => window.__habitat.stage.widgets.west.tilt === -65)
  await p.selectOption('#intent-object', '1')
  const east = await ask(p, '调节东窗的格栅角度，保留至少 90% 的视野')
  assert.match(await p.innerText('.intent-meter'), /复用/)
  await capture(p, 'reused')
  await p.click('#intent-accept')
  const dual = await saved(p)
  const [a, b] = dual.capabilities.items
  assert.equal(a.definition.digest, b.definition.digest)
  assert.notEqual(a.binding.id, b.binding.id)
  await p.click('#skills-open')
  const row = p.locator('[data-skill-id="' + a.binding.id + '"]')
  await row.locator('[data-skill-action="toggle"]').click()
  assert.equal((await saved(p)).skills.items.find((s) => s.id === a.binding.id).enabled, false)
  await row.locator('[data-skill-action="toggle"]').click()
  await row.locator('summary').click()
  await capture(p, 'library')
  await row.locator('[data-skill-action="delete"]').click()
  assert.equal((await saved(p)).capabilities.items.length, 1)
  await p.click('#intent-undo')
  assert.deepEqual(await saved(p), dual)
  await p.click('#skills-back')
  await p.selectOption('#intent-object', '0')
  await ask(p)
  await p.click('#intent-accept')
  await p.click('#intent-close')
  await p.click('#atelier-open')
  await p.locator('#atelier-benchX').press('End')
  const moved = await state(p)
  await p.click('#atelier-close')
  await p.click('#intent-open')
  assert.equal(await p.getAttribute('#intent-panel', 'data-authorized'), 'false')
  assert.match(await p.innerText('#intent-result'), /依赖已改变/)
  await p.click('#intent-undo')
  assert.equal((await state(p)).revision, moved.revision + 1)
  await p.click('#intent-close')
  report.pages.programs.quiet = await measureQuiet(p)
  const file = await download(p, 'Component-Actions')
  await p.close()
  const offline = await open('recipient', file)
  const restored = await saved(offline)
  assert.equal(restored.capabilities.items.length, 2)
  await offline.click('#intent-open')
  assert.equal(await offline.inputValue('#intent-time'), '09:25')
  assert.equal(await offline.getAttribute('#intent-panel', 'data-authorized'), 'false')
  const start = await state(offline)
  await clock(offline, '17:00')
  assert.equal((await state(offline)).revision, start.revision)
  const recalculated = await ask(offline, '调整格栅，保留 87% 视野')
  await offline.click('#intent-accept')
  await offline.click('#intent-revoke')
  const revoked = await state(offline)
  await clock(offline, '09:25')
  assert.equal((await state(offline)).revision, revoked.revision)
  await offline.click('#intent-undo')
  await offline.click('#intent-redo')
  await offline.click('#intent-close')
  report.pages.recipient.quiet = await measureQuiet(offline)
  const remix = await download(offline, 'Component-Remix')
  await offline.close()
  const phone = await open('receivedAgain', remix, true)
  assert.equal(
    (await saved(phone)).skills.items.find((s) => s.id === a.binding.id).steps[0].params.minimum,
    87,
  )
  await phone.tap('#intent-open')
  assert.equal(await phone.getAttribute('#intent-panel', 'data-authorized'), 'false')
  await clock(phone, '16:00')
  await ask(phone)
  await capture(phone, 'mobile-program')
  assert.ok(
    await phone.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        document.querySelector('#intent-panel').scrollWidth <=
          document.querySelector('#intent-panel').clientWidth + 1,
    ),
  )
  await phone.tap('#intent-accept')
  report.pages.receivedAgain.quiet = await measureQuiet(phone)
  await phone.close()
  report.programs = {
    west,
    east,
    recalculated,
    receipt: a.verification.provenance,
    bytes: a.verification.measuredLimits.wasmBytes,
    sharedDigest: a.definition.digest,
  }
  assert.deepEqual(report.errors, [])
}

async function main() {
  const desktop = await open('desktop', site.url + 'habitat.html?diagnostics#seaside-atelier')
  const initial = await state(desktop)
  assert.equal(initial.camera.lighting.minutes, 565)
  assert.deepEqual(initial.materialMaps, ['brushed_steel', 'drywall', 'oak', 'stone'])
  for (const preset of ['desk', 'corner', 'lounge', 'night']) {
    await desktop.click('[data-atelier-view="' + preset + '"]')
    await capture(desktop, preset)
  }
  await desktop.click('[data-atelier-view="desk"]')
  await waitForHabitat(desktop)
  // Real pointer hits on the western aperture, with no inspection active.
  await desktop.locator('#scene').click({ position: { x: 580, y: 345 } })
  await desktop.locator('#atelier-panel').waitFor({ state: 'visible', timeout: 4000 })
  const viaRay = await desktop.locator('#atelier-part').inputValue()
  assert.ok(['glass', 'frame', 'screen'].includes(viaRay), viaRay)
  assert.equal(await desktop.locator('#atelier-object').inputValue(), 'west')
  assert.equal(await desktop.locator('#atelier-object option').count(), 10)
  await desktop.locator('#atelier-directory summary').click()
  await desktop.fill('#atelier-search', '格栅')
  assert.equal(await desktop.locator('#atelier-results button').count(), 2)
  await desktop.fill('#atelier-search', 'coast-beacon')
  await desktop.locator('#atelier-results button').click()
  assert.equal(await desktop.inputValue('#atelier-object'), 'coast-beacon')
  await desktop.click('#atelier-grant')
  await expectStatus(desktop, 'ok')
  assert.match(await desktop.innerText('#atelier-read'), /-12/)
  await selectPart(desktop)
  const base = await state(desktop)
  assert.equal(base.widgets.west.width, 2400)
  assert.equal(base.widgets.east.width, 1700)
  await expectStatus(desktop, 'unauthorized')
  await desktop.click('#atelier-grant')
  await expectStatus(desktop, 'ok')
  assert.match(await desktop.innerText('#atelier-read'), /格栅数 6/)
  const sheet = desktop.locator('#atelier-sheet')
  await sheet.locator('summary').click()
  await desktop.setInputFiles('#atelier-file', {
    name: 'widths.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('width,private-width-canary\n2400,1\n1900,2\n'),
  })
  await desktop.locator('#atelier-column').waitFor({ state: 'visible' })
  assert.equal(await desktop.getAttribute('#atelier-table-result', 'data-status'), 'unauthorized')
  await desktop.click('#atelier-allow-column')
  assert.match(await desktop.innerText('#atelier-table-result'), /匹配当前宽度 1 行/)
  await capture(desktop, 'authorized')
  await sheet.locator('summary').click()
  const before = Number(await desktop.locator('#atelier-width').inputValue())
  await desktop.locator('#atelier-width').focus()
  await desktop.locator('#atelier-width').press('End')
  await desktop.waitForFunction(
    (previous) => window.__habitat.spec.widgets.find((w) => w.id === 'west')?.config.width !== previous,
    before,
    { polling: 100 },
  )
  const changed = await state(desktop)
  assert.equal(changed.widgetsRendered.west.slats, 7)
  assert.equal(changed.widgetsRendered.east.generation, base.widgetsRendered.east.generation)
  assert.equal(changed.widgets.west.width, 2900)
  assert.match(await desktop.innerText('#atelier-read'), /格栅数 7/)
  assert.match(await desktop.textContent('#atelier-table-result'), /匹配当前宽度 0 行/)
  assert.notEqual(changed.widgets.west.width, base.widgets.west.width)
  assert.deepEqual(changed.widgets.east, base.widgets.east, 'editing west changed east')
  await expectStatus(desktop, 'ok')
  await capture(desktop, 'selected')
  await desktop.click('#undo')
  const undone = await state(desktop)
  assert.equal(undone.widgets.west.width, base.widgets.west.width)
  assert.deepEqual(undone.widgets.east, base.widgets.east)
  await desktop.click('#redo')
  const redone = await state(desktop)
  assert.equal(redone.widgets.west.width, changed.widgets.west.width)
  assert.deepEqual(redone.widgets.east, base.widgets.east)
  await desktop.click('#atelier-grant')
  await expectStatus(desktop, 'unauthorized')
  assert.doesNotMatch(await desktop.textContent('#atelier-table-result'), /匹配当前宽度/)
  await sheet.locator('summary').click()
  await desktop.click('#atelier-allow-column')
  assert.equal(await desktop.getAttribute('#atelier-table-result', 'data-status'), 'unauthorized')
  await sheet.locator('summary').click()
  await selectPart(desktop, 'east')
  assert.equal((await state(desktop)).widgets.east.width, base.widgets.east.width)
  await expectStatus(desktop, 'unauthorized')
  await desktop.selectOption('#atelier-finish', 'stone')
  await desktop.locator('#atelier-radius').press('Home')
  await desktop.uncheck('#atelier-detail')
  const sibling = await state(desktop)
  assert.deepEqual(sibling.widgets.west, changed.widgets.west)
  assert.equal(sibling.widgets.east.finish, 'stone')
  assert.equal(sibling.widgets.east.radius, 0)
  assert.equal(sibling.widgets.east.detail, false)
  for (let i = 0; i < 3; i++) await desktop.click('#undo')
  assert.deepEqual((await state(desktop)).widgets, changed.widgets)
  await selectPart(desktop, 'west')
  report.interaction = {
    viaRay,
    localColumnVerified: true,
    secondObjectReused: true,
    base: base.widgets,
    changed: changed.widgets,
    undone: undone.widgets,
    redone: redone.widgets,
    readAfterGrant: 'ok',
    readAfterRevoke: 'unauthorized',
    secondObjectUnaffected: true,
  }
  await desktop.click('#atelier-close')
  const beforeOrbit = await state(desktop)
  await desktop.mouse.move(540, 163)
  await desktop.mouse.down()
  await desktop.mouse.move(620, 171, { steps: 8 })
  await desktop.mouse.up()
  const afterOrbit = await state(desktop)
  assert.notDeepEqual(afterOrbit.camera.direction, beforeOrbit.camera.direction)
  report.orbitShadowUpdates = afterOrbit.metrics.shadowUpdates - beforeOrbit.metrics.shadowUpdates
  assert.equal(report.orbitShadowUpdates, 0)
  report.pages.desktop.quiet = await measureQuiet(desktop)
  const file = await download(desktop)
  await desktop.close()

  const offline = await open('offline', file)
  const reopened = await state(offline)
  assert.equal(reopened.camera.lighting.minutes, initial.camera.lighting.minutes)
  assert.deepEqual(reopened.materialMaps, initial.materialMaps)
  assert.equal(reopened.widgets.west.width, changed.widgets.west.width)
  assert.deepEqual(reopened.widgets.east, base.widgets.east)
  await offline.click('#atelier-open')
  await selectPart(offline)
  await expectStatus(offline, 'unauthorized')
  assert.equal(await offline.locator('#atelier-column option').count(), 0)
  await offline.click('#atelier-grant')
  await offline.locator('#atelier-width').press('Home')
  assert.match(await offline.innerText('#atelier-read'), /格栅数 3/)
  await offline.click('#undo')
  assert.match(await offline.innerText('#atelier-read'), /格栅数 7/)
  await capture(offline, 'offline')
  await offline.click('#atelier-close')
  report.pages.offline.quiet = await measureQuiet(offline)
  await offline.close()

  const mobile = await open('mobile', site.url + 'habitat.html?diagnostics#seaside-atelier', true)
  await capture(mobile, 'phone')
  await mobile.tap('#atelier-open')
  await selectPart(mobile)
  await mobile.tap('#atelier-grant')
  await expectStatus(mobile, 'ok')
  await mobile.tap('#atelier-grant')
  await expectStatus(mobile, 'unauthorized')
  await mobile.locator('#atelier-panel').evaluate((el) => {
    el.scrollTop = 0
  })
  await capture(mobile, 'mobile')
  assert.equal(
    await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    true,
    'mobile viewport overflow',
  )
  await mobile.tap('#atelier-close')
  report.pages.mobile.quiet = await measureQuiet(mobile)
  await mobile.close()
  assert.deepEqual(site.errors, [])
  for (const page of Object.values(report.pages)) {
    assert.equal(page.externalRequests, 0)
    assert.equal(page.apiRequests, 0)
    if (page.offline) assert.equal(page.httpRequests, 0)
  }
  assert.deepEqual(report.errors, [])
}

try {
  site = await servePages()
  browser = await chromium.launch({
    channel: 'chrome',
    args: ['--mute-audio', ...(ci ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [])],
  })
  report.chrome = browser.version()
  if (assemblyOnly) {
    const { checkAssembly } = await import('./assembly-check.mjs')
    await checkAssembly({ site, open, state, capture, download, report })
  } else {
    if (!process.argv.includes('--programs')) await main()
    await programs()
  }
  report.outcome = 'passed'
  console.log('Verified coastal atelier', output)
} catch (error) {
  report.outcome = 'failed'
  report.failure = String(error?.stack ?? error)
  for (const [index, page] of (browser?.contexts() ?? []).flatMap((ctx) => ctx.pages()).entries())
    await page.screenshot({ path: join(output, 'failure-' + index + '.png') }).catch(() => {})
  throw error
} finally {
  report.finished = new Date().toISOString()
  await browser?.close()
  await site?.close()
  await writeFile(join(output, 'verified.json'), JSON.stringify(report, null, 2) + '\n')
}
