/** npm run build first. Test the production /forma/ tree, then the exact
 * downloaded file with networking disabled. --deliver also keeps four photos. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile, mkdtemp, rename, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { instrumentGL, instrumentLifetime, waitForHabitat, measureQuiet } from './habitat-gpu-check.mjs'
import { servePages } from './pages-static.mjs'

const deliver = process.argv.includes('--deliver')
const directory = resolve('deliverables/Habitat-Q3.5-Physics')
const photos = resolve('docs/habitat/physics-articulation')
await mkdir(directory, { recursive: true })
const out = await mkdtemp(resolve(directory, '.check-'))
if (deliver) await mkdir(photos, { recursive: true })
const html = resolve(out, 'Living-Mechanics.html')
const site = await servePages()
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const errors = [],
  network = [],
  api = []
const report = { chrome: browser.version(), errors, network, api, photos: [] }
const digest = (b) => createHash('sha256').update(b).digest('hex')
async function open({ mobile = false, offline = false } = {}) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    locale: 'zh-CN',
    deviceScaleFactor: mobile ? 2 : 1.5,
    hasTouch: mobile,
    isMobile: mobile,
    offline,
    acceptDownloads: true,
  })
  const page = await context.newPage()
  page.setDefaultTimeout(25000)
  await instrumentGL(page)
  await instrumentLifetime(page)
  context.on('request', (r) => {
    if (!/^https?:/.test(r.url())) return
    if (offline) network.push(r.url())
    if (r.url().includes('/api/') || !r.url().startsWith(site.url)) api.push(r.url())
  })
  context.on('response', (r) => {
    if (r.status() >= 400) errors.push([r.url(), r.status()])
  })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text().slice(0, 280))
  })
  return page
}
async function ready(p) {
  await p.waitForFunction(() => {
    const v = window.__habitat?.stage
    return (
      v?.physics?.observation.sleeping && Object.values(v.widgets).every((w) => w.phase === 'ready')
    )
  })
  await waitForHabitat(p)
}
async function read(p) {
  await ready(p)
  const data = await p.evaluate(() => {
    const { stage, pluginErrors, revision, facts, line, environment } = window.__habitat
    const { observation, id } = stage.physics
    const panel = document.querySelector('#physics-panel')
    return {
      id,
      revision,
      joints: observation.joints,
      slots: observation.slots,
      lit: stage.widgets.oven.litParts,
      light: environment.lampGlow,
      stored: facts.drawer_slot,
      line,
      display: panel.innerText,
      pluginErrors,
      gl: document.querySelector('#scene').getContext('webgl2').getError(),
      size: [innerWidth, innerHeight],
      overflow: document.documentElement.scrollWidth - innerWidth,
      panelOverflow: panel.scrollWidth - panel.clientWidth,
    }
  })
  assert.deepEqual(data.pluginErrors, [])
  assert.deepEqual([data.overflow, data.panelOverflow, data.gl], [0, 0, 0])
  return data
}
async function tap(p, id, dy = 0) {
  const point = await p.evaluate((id) => window.__habitat.stage.coords['widget/' + id], id)
  const box = await p.locator('#scene').boundingBox()
  assert.ok(point?.visible, id)
  await p.mouse.click(box.x + point.x, box.y + point.y + dy)
}
async function photo(p, name) {
  if (!deliver) return
  await p.mouse.move(0, 0)
  await p.evaluate(() => document.fonts.ready)
  const png = await p.screenshot({ animations: 'disabled' })
  const bytes = execFileSync('cwebp', ['-quiet', '-sharp_yuv', '-q', '93', '-o', '-', '--', '-'], {
    input: png,
    maxBuffer: 12_000_000,
  })
  await writeFile(resolve(out, name + '.webp'), bytes)
  report.photos.push({ name, sha256: digest(bytes) })
}
async function exportHTML(p) {
  await p.click('#export')
  assert.equal(await p.isChecked('#share-ir'), true)
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('#share-download')])
  return d
}
async function downloadURDF(p) {
  const [file] = await Promise.all([p.waitForEvent('download'), p.click('#export-urdf')])
  assert.equal(file.suggestedFilename(), 'living-mechanics.urdf')
  const xml = await readFile(await file.path(), 'utf8')
  const model = await p.evaluate((xml) => {
    const doc = new DOMParser().parseFromString(xml, 'application/xml')
    return {
      root: doc.documentElement.localName,
      links: doc.querySelectorAll('link').length,
      joints: [...doc.querySelectorAll('joint:not([type="fixed"])')].map((j) => [
        j.getAttribute('type'),
        Number(j.querySelector('limit').getAttribute('upper')),
      ]),
      boxes: doc.querySelectorAll('collision geometry box').length,
    }
  }, xml)
  assert.equal(model.root, 'robot')
  assert.deepEqual(model.joints, [
    ['revolute', 105 * (Math.PI / 180)],
    ['revolute', 105 * (Math.PI / 180)],
    ['prismatic', 0.26],
  ])
  await file.saveAs(resolve(out, file.suggestedFilename()))
  report.urdf = { ...model, bytes: Buffer.byteLength(xml), sha256: digest(xml) }
}
const live = site.url + 'habitat.html?diagnostics#living-mechanics'
try {
  const p = await open()
  await p.goto(site.url)
  await p.click('#play a[href$="#living-mechanics"]')
  await p.waitForSelector('#physics-panel:not([hidden])')
  await p.goto(live)
  const initial = await read(p)
  assert.equal(initial.id, 'kinematic-ecs')
  const download = await exportHTML(p)
  await download.saveAs(html)
  const bytes = await readFile(html)
  const packed = JSON.parse(bytes.toString().match(/id="portable">([^<]*)<\/script>/)[1])
  assert.equal(packed.worldIR.world.id, 'living-mechanics')
  assert.equal(Object.keys(packed.models).length, 3)
  report.file = { bytes: bytes.length, sha256: digest(bytes) }
  await p.click('#choose-domain')
  await p.locator('[data-world]').first().click()
  await p.click('#mechanics-open')
  assert.deepEqual((await read(p)).joints, initial.joints)
  await p.context().close()

  const f = await open({ offline: true })
  await f.goto(pathToFileURL(html).href + '?diagnostics')
  assert.equal(await f.evaluate(() => navigator.onLine), false)
  assert.deepEqual((await read(f)).slots, initial.slots)
  await tap(f, 'cup')
  assert.match(await f.locator('#feedback').innerText(), /请先打开箱门/)
  assert.equal((await read(f)).revision, initial.revision)
  await tap(f, 'oven')
  assert.equal((await read(f)).joints.oven_door, 105)
  await tap(f, 'cup')
  const openCup = await read(f)
  assert.equal(openCup.slots.oven_slot, 'cup')
  assert.equal(openCup.light, 0)
  await f.click('#joint-oven_door')
  const closed = await read(f)
  assert.equal(closed.light, 1)
  assert.match(closed.line, /暖杯灯已亮/)
  assert.ok(closed.lit.includes('cavity_light'))
  await photo(f, 'warming')
  await f.click('#slot-oven_slot')
  assert.match(await f.locator('#feedback').innerText(), /请先打开箱门/)
  assert.equal((await read(f)).revision, closed.revision)
  await tap(f, 'drawer', 20)
  const drawer = await read(f)
  assert.equal(drawer.joints.drawer_slide, 0.26)
  report.l1 = await measureQuiet(f)
  await f.click('#provider-physics-dynamics')
  const switched = await read(f)
  assert.equal(switched.id, 'physics-dynamics')
  assert.deepEqual(
    [switched.joints, switched.slots, switched.revision],
    [drawer.joints, drawer.slots, drawer.revision],
  )
  await f.click('#undo')
  const undo = await read(f)
  assert.equal(undo.id, 'physics-dynamics')
  assert.deepEqual([undo.joints, undo.slots, undo.lit], [closed.joints, closed.slots, closed.lit])
  report.undo = await measureQuiet(f)
  await f.click('#redo')
  assert.deepEqual((await read(f)).joints, drawer.joints)
  await f.click('#joint-oven_dial')
  assert.equal((await read(f)).joints.oven_dial, 105)
  await downloadURDF(f)
  await photo(f, 'dynamics')
  await tap(f, 'ink')
  assert.equal((await read(f)).stored, 1)
  await f.click('#joint-oven_door')
  const both = await read(f)
  assert.deepEqual(both.slots, { oven_slot: 'cup', drawer_slot: 'ink' })
  assert.equal(both.light, 0)
  report.l2 = await measureQuiet(f)
  await f.click('#provider-kinematic-ecs')
  assert.deepEqual((await read(f)).joints, both.joints)
  await photo(f, 'open')
  await f.selectOption('#part-object', 'oven')
  await f.click('#explode')
  await f.waitForFunction(() => window.__habitat.stage.widgets.oven.explosion === 1)
  await f.click('#part-close')
  await f.waitForFunction(() => window.__habitat.stage.widgets.oven.explosion === 0)
  assert.deepEqual((await read(f)).joints, both.joints)
  const again = await exportHTML(f)
  const mobile = await open({ offline: true, mobile: true })
  const reopened = resolve(out, 'reopen.html')
  await again.saveAs(reopened)
  await mobile.goto(pathToFileURL(reopened).href + '?diagnostics')
  const restored = await read(mobile)
  assert.deepEqual([restored.joints, restored.slots], [both.joints, both.slots])
  assert.deepEqual(restored.size, [390, 844])
  await mobile.tap('#joint-oven_door')
  assert.equal((await read(mobile)).light, 1)
  await photo(mobile, 'phone')
  await mobile.tap('#slot-drawer_slot')
  assert.equal((await read(mobile)).stored, 0)
  report.mobile = await measureQuiet(mobile)
  report.static = { prefix: '/forma/', paths: site.requests.size, missing: site.errors }
  assert.deepEqual([errors, network, api, site.errors], [[], [], [], []])
  if (deliver) {
    for (const { name } of report.photos)
      await rename(resolve(out, name + '.webp'), resolve(photos, name + '.webp'))
    for (const file of ['Living-Mechanics.html', 'living-mechanics.urdf'])
      await rename(resolve(out, file), resolve(directory, file))
  }
  console.log(JSON.stringify(report, null, 2))
} catch (error) {
  console.error({ errors, network, api, missing: site.errors })
  throw error
} finally {
  await browser.close()
  await site.close()
  await rm(out, { recursive: true, force: true })
}
