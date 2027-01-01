// Real production UI. No external assets, model calls or licence acceptance.
// Run after npm run build. With --photos, also retain full-size local views.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { chromium } from 'playwright-core'
import { servePages } from './pages-static.mjs'
import { instrumentGL, instrumentLifetime, measureQuiet, waitForHabitat } from './habitat-gpu-check.mjs'
import { privateFixture } from './humanoit/fixture.mjs'

const shots = process.argv.includes('--photos')
const ci = process.argv.includes('--ci')
const dir = resolve(shots ? 'deliverables/Companion-Real' : 'test-results/gnm-real')
const out = join(dir, 'photos')
await mkdir(out, { recursive: true })
const site = await servePages()
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--mute-audio', ...(ci ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [])],
})
const report = {
  browser: browser.version(),
  platform: process.platform,
  viewports: {},
  images: {},
  errors: [],
  exports: {},
  projections: {},
}
const real = 'gnm-real',
  packPath = '/plugins/actor-gnm-real/gnm-bg3-pack.bin'
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const pack = await readFile('public' + packPath)
const vrm = await readFile('public/plugins/actor-vrm/atelier.vrm')
const canary = 'local-only-7194.glb'
const click = (p, id) => p.locator(id).click()
const guide = (p) => p.evaluate(() => window.__habitat.stage.guide)
const began = async (p, actor, format) => {
  await p.waitForFunction(
    ({ actor, format }) => {
      const h = window.__habitat
      return (
        h?.spec.character.actor === actor &&
        h.stage?.guide?.ready &&
        (!format || h.stage.guide.format === format)
      )
    },
    { actor, format },
  )
  await waitForHabitat(p)
}
const stable = async (p) => {
  await p.waitForTimeout(110)
  await waitForHabitat(p)
}
async function open(name, url, phone = false) {
  const offline = url.startsWith('file:')
  const viewport = phone
    ? { width: 390, height: 844 }
    : { width: shots ? 1776 : 1400, height: shots ? 1180 : 900 }
  const p = await browser.newPage({
    viewport,
    isMobile: phone,
    hasTouch: phone,
    deviceScaleFactor: shots && !phone ? 1.5 : 1,
  })
  p.setDefaultTimeout(ci ? 90000 : 35000)
  const info = (report.viewports[name] = {
    viewport,
    offline,
    http: 0,
    pack: 0,
    errors: [],
    requests: [],
  })
  const issue = (e) => {
    const message = String(e).slice(0, 950)
    info.errors.push(message)
    report.errors.push(message)
    console.log('ERROR', message)
  }
  p.on('pageerror', (e) => issue(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') issue(m.text())
  })
  p.on('request', (r) => {
    const x = r.url()
    if (!/^https?:/.test(x)) return
    info.http++
    if (x.endsWith(packPath)) info.pack++
    if (offline || !x.startsWith(site.url) || x.includes('/api/')) issue(x)
    info.requests.push(new URL(x).pathname)
  })
  await instrumentGL(p)
  await instrumentLifetime(p)
  if (offline) await p.context().setOffline(true)
  await p.goto(url)
  if (offline) assert.equal(await p.evaluate(() => navigator.onLine), false)
  return { p, info }
}
async function end(p, info) {
  await stable(p)
  info.quiet = await measureQuiet(p)
  await p.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })),
  )
  await p.waitForTimeout(950)
  info.handles = await p.evaluate(() => window.liveGL)
  assert.equal(Object.keys(info.handles).length, 10)
  assert.ok(
    Object.values(info.handles).every((n) => n === 0),
    JSON.stringify(info.handles),
  )
  if (info.offline) assert.equal(info.http, 0)
  assert.deepEqual(info.errors, [])
  await p.close()
}
async function capture(p, name, ui = false, live = false) {
  if (!shots) return
  if (!live) await stable(p)
  const path = join(out, name + '.png')
  const img = ui ? await p.screenshot({ path }) : await p.locator('#scene').screenshot({ path })
  report.images[name] = { sha256: sha(img), width: img.readUInt32BE(16), height: img.readUInt32BE(20) }
  console.log('photo', name)
}
const scene = site.url + 'habitat.html?diagnostics#seaside-residence'
const ui = async (p) => {
  await click(p, '#companion')
  await p.locator('#companion-close').waitFor({ state: 'visible' })
}
const switchTo = async (p, id) => {
  await click(p, '#select-' + id)
  await began(p, id, id === real ? 'GNR1' : undefined)
}
const shot = async (p, key, angle = false) => {
  await click(p, key.startsWith('#') ? key : '[data-angle="' + key + '"]')
  await stable(p)
  if (angle) await capture(p, angle)
}
async function download(p, title, kind = 'share-download') {
  await click(p, '#export')
  const wait = p.waitForEvent('download')
  await click(p, '#' + kind)
  const file = join(dir, title + '.html')
  await (await wait).saveAs(file)
  const data = await readFile(file)
  report.exports[title] = { bytes: data.length, sha256: sha(data) }
  const html = data.toString()
  assert.ok(!html.includes(canary) && !html.includes('private-canary-7194'))
  const resources = JSON.parse(html.match(/id="forma-world-resources">([^<]+)</)[1])
  function decode(value) {
    return value.startsWith('gzip:')
      ? gunzipSync(Buffer.from(value.split(':')[2], 'base64'))
      : Buffer.from(value, 'base64')
  }
  if (title.startsWith('GNM')) {
    assert.deepEqual(decode(resources[packPath]), pack)
    assert.equal(Object.keys(resources).filter((x) => x.includes('/actor-anime-code/')).length, 0)
  } else {
    // Exact decoded bytes, not merely a filename or string scan.
    assert.deepEqual(decode(resources['/plugins/actor-vrm/atelier.vrm']), vrm)
    assert.ok(!resources[packPath])
  }
  console.log('export', title, data.length)
  return pathToFileURL(file).href + '?diagnostics'
}
const move = async (p, x, y) => {
  const r = await p.locator('#scene').boundingBox()
  const sx = r.x + r.width * 0.56,
    sy = r.y + r.height * 0.14
  await p.mouse.move(sx, sy)
  await p.mouse.down()
  await p.mouse.move(sx + x, sy + y, { steps: 14 })
  await p.mouse.up()
  await stable(p)
}
async function portraits(p) {
  for (const id of ['flax', 'ember', 'moss', 'slate']) {
    await click(p, '#companion-preset-' + id)
    await shot(p, '#companion-view-face')
    const g = await guide(p)
    assert.ok(g.morphs.eyeSpacing < 0 && g.morphs.noseBridge > 0 && g.morphs.eyeSize > 0)
    assert.equal(g.outfit, 'evening')
    assert.ok(
      g.focusDegrees.every((v) => v < 0.4),
      JSON.stringify(g.focusDegrees),
    )
    report.projections[id] = g
    await capture(p, id + '-face')
    await shot(p, '37', id + '-angle')
    await shot(p, '#companion-view-full', id + '-full')
    await shot(p, '37', id + '-three-quarter')
    await shot(p, '90', id + '-side')
    if (id === 'flax') await shot(p, '#companion-view-back', 'flax-back')
    await click(p, '#look-apply')
    await click(p, '#companion-close')
    await stable(p)
    await capture(p, id + '-home', true)
    if (id === 'flax') await capture(p, 'coastal-hero')
    // Use normal pointer input to orbit to the unobstructed side of the desk.
    const zoom = () => p.evaluate(() => window.__habitat.stage.zoom)
    const initial = await zoom()
    const adjust = async (goal) => {
      for (let j = 0; j < 5; j++) {
        const dy = Math.log((await zoom()) / goal) / 0.0015
        if (Math.abs(dy) < 1) break
        await p.mouse.wheel(0, Math.max(-230, Math.min(230, dy)))
        await stable(p)
      }
    }
    await move(p, -430, 3)
    await adjust(0.82)
    await capture(p, id + '-coast', true)
    await move(p, 430, -3)
    await adjust(initial)
    await stable(p)
    await ui(p)
  }
  await click(p, '#companion-preset-flax')
  await shot(p, '#companion-view-face')
  await click(p, '#look-apply')
  await stable(p)
  await capture(p, 'editor', true)
  await click(p, '#garment-day')
  await shot(p, '#companion-view-full', 'casual')
  assert.equal((await guide(p)).outfit, 'day')
  await click(p, '#look-cancel')
  await shot(p, '#companion-view-face')
  const r = await p.locator('#scene').boundingBox()
  await p.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
  await p.mouse.wheel(0, -124)
  await stable(p)
  await click(p, '#garment-plain')
  await stable(p)
  const before = await guide(p)
  assert.equal(before.finish, 'plain')
  await capture(p, 'ordinary')
  await click(p, '#look-cancel')
  await stable(p)
  const after = await guide(p)
  assert.equal(after.finish, 'silk')
  assert.deepEqual(after.morphs, before.morphs)
  assert.ok(after.head.every((v, i) => Math.abs(v - before.head[i]) < 0.0002))
  await capture(p, 'enhanced')
  for (const id of ['smile', 'focus', 'wonder']) {
    await click(p, '[data-expression="' + id + '"]')
    await p.waitForFunction((id) => window.__habitat.stage.metrics.presence?.id === id, id)
    await p.waitForTimeout(476)
    await capture(p, id, false, true)
    await waitForHabitat(p)
  }
  report.emotions = await guide(p)
  await click(p, '#look-gesture')
  await p.waitForTimeout(630)
  await capture(p, 'greeting', false, true)
  await waitForHabitat(p)
}
async function check() {
  const { p, info } = await open('workshop', scene)
  await began(p, 'anime-code')
  assert.equal(info.pack, 0)
  assert.equal(info.requests.filter((x) => /actor-gnm-real|gnm-bg3-pack|lin\.webp/.test(x)).length, 0)
  await ui(p)
  assert.equal(info.pack, 0)
  await switchTo(p, real)
  assert.equal(info.pack, 1)
  assert.equal(await p.locator('[data-morph]').count(), 21)
  const original = await guide(p)
  assert.equal(original.bones, 88)
  assert.equal(original.expressions, 21)
  await portraits(p)
  await switchTo(p, 'anime-code')
  assert.equal(await p.locator('[data-morph]').count(), 5)
  await switchTo(p, real)
  assert.deepEqual((await guide(p)).morphs, original.morphs)
  await click(p, '#companion-close')
  await stable(p)
  const file = await download(p, 'GNM-Companion')
  await end(p, info)
  const offline = await open('offline', file)
  await began(offline.p, real, 'GNR1')
  await ui(offline.p)
  await click(offline.p, '#companion-preset-moss')
  await click(offline.p, '#look-apply')
  await click(offline.p, '#companion-close')
  await stable(offline.p)
  assert.deepEqual((await guide(offline.p)).morphs, report.projections.moss.morphs)
  await click(offline.p, '#undo')
  await stable(offline.p)
  assert.deepEqual((await guide(offline.p)).morphs, original.morphs)
  await click(offline.p, '#redo')
  await stable(offline.p)
  assert.deepEqual((await guide(offline.p)).morphs, report.projections.moss.morphs)
  const child = await download(offline.p, 'GNM-Remix')
  await end(offline.p, offline.info)
  const second = await open('second', child)
  await began(second.p, real, 'GNR1')
  assert.deepEqual((await guide(second.p)).morphs, report.projections.moss.morphs)
  await end(second.p, second.info)
}
async function touchCheck() {
  const { p, info } = await open('touch', site.url + 'habitat.html?diagnostics#seaside-speaker', true)
  await began(p, 'anime-code')
  assert.equal(info.pack, 0)
  assert.ok(!info.requests.some((x) => /actor-gnm-real|gnm-bg3-pack|lin\.webp/.test(x)))
  await ui(p)
  await switchTo(p, real)
  await click(p, '#companion-preset-ember')
  await stable(p)
  assert.deepEqual((await guide(p)).morphs, report.projections.ember.morphs)
  await capture(p, 'phone', true)
  info.layout = await p.evaluate(() => {
    const el = document.getElementById('companion-panel')
    const canvas = document.getElementById('scene').getBoundingClientRect()
    return { overflow: el.scrollWidth - el.clientWidth, portrait: canvas.height, screen: innerHeight }
  })
  assert.ok(info.layout.overflow <= 1 && info.layout.portrait > 200, JSON.stringify(info.layout))
  await click(p, '#look-cancel')
  await click(p, '#look-nav-actors')
  await p.locator('#private-import-vrm').scrollIntoViewIfNeeded()
  await capture(p, 'phone-library', true)
  await end(p, info)
}
async function privateCheck() {
  const { p, info } = await open('private', scene)
  await began(p, 'anime-code')
  await ui(p)
  const label = p.locator('#private-import-vrm')
  assert.equal(await label.count(), 1)
  const picker = p.locator('input[data-private-actor="vrm"]')
  await picker.setInputFiles({ name: canary, mimeType: 'model/gltf-binary', buffer: privateFixture() })
  await began(p, 'vrm', 'rigged-glb')
  const rig = await guide(p)
  assert.ok(Math.abs(rig.footY) < 0.0001 && Math.abs(rig.height - 1.72) < 0.0001)
  for (const key of ['head', 'neck', 'spine', 'rightEye', 'right-index-3', 'leftHand'])
    assert.ok(rig.mapped.includes(key), key)
  report.private = { source: 'Forma Atelier local fixture, remapped rig, no Epic assets', rig }
  await p.waitForFunction(
    () =>
      document.querySelector('[data-companion-use]') && document.querySelector('[data-state="ready"]'),
  )
  await capture(p, 'private-rig', true)
  await p.reload()
  await began(p, 'vrm', 'rigged-glb')
  await stable(p)
  assert.deepEqual((await guide(p)).mapped, rig.mapped)
  const exported = await download(p, 'Public-Stock')
  const customer = await download(p, 'Customer-Stock', 'share-customer')
  await end(p, info)
  for (const [id, url] of [
    ['public', exported],
    ['customer', customer],
  ]) {
    const receiver = await open(id, url)
    await began(receiver.p, 'vrm')
    const s = await guide(receiver.p)
    assert.notEqual(s.format, 'rigged-glb')
    assert.ok(!s.private)
    await end(receiver.p, receiver.info)
  }
}
try {
  if (!process.argv.includes('--only-gnm')) await privateCheck()
  if (!process.argv.includes('--only-private')) {
    await check()
    await touchCheck()
  }
  assert.deepEqual(report.errors, [])
  console.log('PASS', Object.keys(report.viewports))
} catch (error) {
  console.error(error)
  for (const ctx of browser.contexts())
    for (const p of ctx.pages())
      if (!p.isClosed()) {
        console.log(
          'current state',
          await p
            .evaluate(() => [
              document.body.innerText.slice(-610),
              window.__habitat?.pluginErrors,
              window.__habitat?.stage?.guide,
            ])
            .catch(() => null),
        )
      }
  process.exitCode = 1
} finally {
  await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  await browser.close()
  await site.close()
}
