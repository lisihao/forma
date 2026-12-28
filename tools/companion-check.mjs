/** Run after npm run build. --deliver keeps the real browser download and unedited Chrome shots. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { Vector3 } from 'three'
import { servePages } from './pages-static.mjs'
import { instrumentGL, instrumentLifetime, measureQuiet, waitForHabitat } from './habitat-gpu-check.mjs'

const deliver = process.argv.includes('--deliver')
const out = resolve('deliverables/Habitat-Q4A-Companion')
const photos = resolve('docs/habitat/companion-q4a')
await mkdir(out, { recursive: true })
const scratch = await mkdtemp(join(out, '.chrome-'))
const island = 'Companion-Island.html'
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
const site = await servePages()
const report = { chrome: browser.version(), shots: [], errors: [], offlineRequests: [], quiet: {} }
const click = (p, sel) => p.locator(sel).first().click()
const read = (p) =>
  p.evaluate(() => {
    const { stage, facts, spec, pluginErrors } = window.__habitat
    const { guide, metrics, interaction } = stage
    return {
      guide,
      cue: metrics.presence,
      calls: metrics.drawCalls,
      triangles: metrics.triangles,
      line: document.querySelector('#line').textContent,
      selected: document.querySelector('#project-panel').dataset.selected,
      stream: interaction?.stream,
      facts,
      actor: spec.character.actor,
      pluginErrors,
      gl: document.querySelector('#scene').getContext('webgl2').getError(),
    }
  })
async function page(mobile = false, offline = false) {
  const p = await browser.newPage({
    locale: 'zh-CN',
    acceptDownloads: true,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile,
    hasTouch: mobile,
  })
  p.setDefaultTimeout(20000)
  p.on('pageerror', (e) => report.errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') report.errors.push(m.text().slice(0, 300))
  })
  p.on('request', (r) => {
    if (offline && /^https?:/.test(r.url())) report.offlineRequests.push(r.url().slice(0, 140))
  })
  p.on('websocket', (s) => report.errors.push('Unexpected socket ' + s.url().slice(0, 140)))
  if (offline) await p.context().setOffline(true)
  await instrumentGL(p)
  await instrumentLifetime(p)
  return p
}
async function open(p, url) {
  await p.goto(url)
  await p.waitForFunction(
    () =>
      window.__habitat?.stage?.guide?.ready &&
      Object.values(window.__habitat.stage.widgets).every((w) => w.phase === 'ready'),
  )
  await waitForHabitat(p)
  const state = await read(p)
  assert.equal(state.actor, 'anime-code')
  assert.equal(state.gl, 0)
  assert.deepEqual(state.pluginErrors, [])
}
async function shot(p, name) {
  const layout = await p.evaluate(() => {
    const panel = document.querySelector('#companion-panel')
    const visible = [...document.querySelectorAll('button,input,select')].filter(
      (el) => el.getClientRects().length,
    )
    return {
      viewport: [innerWidth, innerHeight],
      document: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
      outside: visible
        .filter((el) => {
          const box = el.getBoundingClientRect()
          return box.left < -0.5 || box.right > innerWidth + 0.5
        })
        .map((el) => el.id || el.textContent),
      overflow: panel.hidden ? 0 : panel.scrollWidth - panel.clientWidth,
    }
  })
  assert.deepEqual(layout.document, layout.viewport, name)
  assert.deepEqual(layout.outside, [], name)
  assert.equal(layout.overflow, 0, name)
  if (deliver) {
    await p.screenshot({ path: join(scratch, name + '.png'), scale: 'css', animations: 'disabled' })
    report.shots.push(name + '.png')
  }
}
async function tap(p, id) {
  const { x, y } = await p.evaluate((id) => {
    const box = document.getElementById('scene').getBoundingClientRect()
    const point = window.__habitat.stage.coords['widget/' + id]
    return { x: box.x + point.x, y: box.y + point.y }
  }, id)
  if (p.viewportSize().width === 390) await p.touchscreen.tap(x, y)
  else await p.mouse.click(x, y)
}
async function save(p, name) {
  await click(p, '#export')
  assert.ok(await p.isChecked('#share-ir'))
  const [download] = await Promise.all([p.waitForEvent('download'), click(p, '#share-download')])
  await download.saveAs(join(scratch, name))
  const bytes = await readFile(join(scratch, name))
  return {
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    snapshot: JSON.parse(bytes.toString('utf8').match(/id="portable">([^<]+)</)[1]),
  }
}
const local = (name) => pathToFileURL(join(scratch, name)).href + '?diagnostics'
const live = (id) => site.url + 'habitat.html?diagnostics#' + id
const waitPoint = (p, id) =>
  p.waitForFunction((id) => {
    const s = window.__habitat.stage
    return (
      s.metrics.presence?.targetId === id && Math.abs(s.guide?.point) > 0.999 && s.guide.jawOpen > 0.16
    )
  }, id)
async function pointing(p, id) {
  await waitPoint(p, id)
  const { cue, guide: g, line, selected } = await read(p)
  assert.equal(cue.mood, 'concerned')
  assert.equal(line, cue.line)
  assert.ok(g.brow[0] > 0.9 && g.gaze[1] < 0)
  const hand = new Vector3().fromArray(g.wrist)
  const error =
    (new Vector3()
      .fromArray(g.finger)
      .sub(hand)
      .angleTo(new Vector3().fromArray(cue.target).sub(hand)) *
      180) /
    Math.PI
  assert.ok(error < 2, 'finger ray missed target by ' + error + '°')
  if (id !== 'oven') assert.equal(selected, id)
  return {
    id: cue.id,
    line,
    target: cue.target,
    part: cue.partName,
    angleErrorDeg: +error.toFixed(3),
    jawOpen: g.jawOpen,
  }
}
async function studio(p) {
  await click(p, '#companion')
  const frame = async (name, button) => {
    if (button) await click(p, button)
    await p.mouse.move(8, 82)
    await waitForHabitat(p)
    await shot(p, name)
    const { guide, triangles, calls } = await read(p)
    if (guide.bones) {
      assert.equal(triangles, guide.submitted)
      assert.ok(guide.triangles >= 250000 && guide.triangles <= 300000)
    }
    return { model: guide.triangles, triangles, calls, bones: guide.bones }
  }
  report.ocean = await frame('portrait-front')
  await frame('portrait-three-quarter', '[data-angle="37"]')
  await frame('portrait-profile', '[data-angle="90"]')
  await click(p, '[data-angle="0"]')
  await p.locator('#companion-iris').fill('#9b6be8')
  await frame('iris-violet')
  assert.equal((await read(p)).guide.iris, '#9b6be8')
  await click(p, '#undo')
  assert.equal((await read(p)).guide.iris, '#4f86f7')
  await frame('full-length', '[data-frame="full"]')
  report.amber = await frame('amber', '[data-preset=amber]')
  await click(p, '[data-frame=half]')
  await click(p, '[data-angle="37"]')
  report.mint = await frame('mint-half', '[data-preset=mint]')
  await click(p, '[data-actor=turntable]')
  await p.waitForFunction(() => window.__habitat?.stage.guide?.frame)
  report.turntable = await frame('turntable', '[data-angle="37"]')
  assert.equal(report.turntable.calls, 1)
  assert.equal(report.turntable.triangles, 4)
  const guide = (await read(p)).guide
  assert.equal(guide.frame.angle, 45)
  report.turntable.tile = guide.tile
  await frame('turntable-detail', '[data-frame=face]')
  assert.equal((await read(p)).guide.frame.portrait, true)
  const card = JSON.parse(await readFile('public/plugins/actor-turntable/companion.json', 'utf8'))
  card.attribution.creator = 'Forma local replay'
  await p.locator('[data-import-actor=turntable]').setInputFiles({
    name: 'local.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(card)),
  })
  const imported = () =>
    p.waitForFunction(
      () =>
        window.__habitat.stage.guide?.ready &&
        window.__habitat.stage.guide.attribution?.creator === 'Forma local replay',
    )
  await imported()
  await click(p, '[data-actor=anime-code]')
  await p.waitForFunction(
    () => window.__habitat.stage.guide?.ready && window.__habitat.stage.guide.preset === 'mint',
  )
  assert.equal((await read(p)).guide.preset, 'mint')
  await click(p, '[data-actor=turntable]')
  await imported()
  await click(p, '#companion-close')
  await waitForHabitat(p)
  await tap(p, 'beacon')
  await p.waitForFunction(() => window.__habitat.stage.guide.frame?.pose === 'point')
  await p.waitForTimeout(900)
  await shot(p, 'turntable-point')
  report.quiet.turntable = await measureQuiet(p)
  assert.equal((await read(p)).guide.frame.expression, 'neutral')
}
async function projects(p, mobile) {
  await tap(p, 'beacon')
  const focus = await pointing(p, 'visual')
  assert.match(focus.line, /岛屿布光.*延期/)
  await p.waitForTimeout(320)
  await shot(p, mobile ? 'mobile-island' : 'island-point')
  if (mobile) {
    await click(p, '#companion')
    await waitForHabitat(p)
    await shot(p, 'mobile-studio')
    report.quiet.mobile = await measureQuiet(p)
    return
  }
  report.focus = focus
  await click(p, '#project-advance')
  const lift = await read(p)
  assert.equal(lift.cue.targetId, 'teapot')
  await p.waitForFunction(() => window.__habitat.stage.interaction?.stream?.length > 0.06)
  await p.waitForTimeout(260)
  const pour = await read(p)
  assert.equal(pour.cue.targetId, 'teapot')
  assert.notDeepEqual(pour.cue.target, lift.cue.target)
  assert.ok(pour.stream && pour.facts.completed === 6)
  report.teapot = { start: lift.cue.target, stream: pour.cue.target }
  await shot(p, 'island-pour')
  report.next = await pointing(p, 'mobile')
  assert.match(report.next.line, /窄屏布局.*阻塞/)
  await p.waitForTimeout(280)
  await shot(p, 'island-next')
  await click(p, '#undo')
  report.restored = await pointing(p, 'visual')
  assert.equal((await read(p)).facts.completed, 5)
}
async function workshop(p) {
  await click(p, '#mechanics-open')
  await p.waitForFunction(
    () =>
      window.__habitat.stage.widgets?.oven?.phase === 'ready' &&
      window.__habitat.stage.widgets?.cup?.phase === 'ready',
  )
  await waitForHabitat(p)
  assert.equal((await read(p)).cue, null)
  await tap(p, 'cup')
  report.blocked = await pointing(p, 'oven')
  assert.equal(report.blocked.part, 'door_handle')
  assert.equal(report.blocked.line, '请先打开箱门')
  assert.equal((await read(p)).facts.oven_slot, 0)
  await shot(p, 'workshop-handle')
  const rest = () => p.waitForSelector('#physics-panel[data-sleeping=true]')
  await click(p, '#joint-oven_door')
  await rest()
  await tap(p, 'cup')
  await rest()
  assert.equal((await read(p)).facts.oven_slot, 1)
  await click(p, '#joint-oven_door')
  await rest()
  await p.waitForFunction(() => window.__habitat.stage.guide?.mouthSmile > 0.95)
  const warm = await read(p)
  assert.equal(warm.cue?.mood, 'happy')
  assert.equal(warm.facts.oven_slot_closed, 1)
  const light = await p.evaluate(
    () => window.__habitat.stage.widgets.oven.parts.find((x) => x.name === 'cavity_light').glow,
  )
  assert.notEqual(light, '000000')
  await shot(p, 'workshop-warm')
  await p.waitForTimeout(280)
  const nod = (await read(p)).guide.pitch
  assert.ok(Math.abs(warm.guide.pitch - nod) > 0.006)
  report.warm = { light, smile: warm.guide.mouthSmile, pitch: [warm.guide.pitch, nod] }
  report.quiet.workshop = await measureQuiet(p)
  const end = await read(p)
  assert.equal(end.gl, 0)
  assert.deepEqual(end.pluginErrors, [])
}
function stats(values) {
  const v = values.slice().sort((a, b) => a - b)
  const pick = (q) => +v[Math.ceil(q * v.length) - 1].toFixed(3)
  return { n: v.length, median: pick(0.5), p95: pick(0.95) }
}
async function offline() {
  const p = await page(false, true)
  // Observe the host's own rAF callbacks. Never schedule a measurement loop.
  await p.addInitScript(() => {
    const original = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (cb) =>
      original((t) => {
        const before = window.draws,
          start = performance.now()
        cb(t)
        if (window.samples && window.draws > before) window.samples.push([t, performance.now() - start])
      })
  })
  await open(p, local(island))
  assert.equal(await p.evaluate(() => navigator.onLine), false)
  report.renderer = await p.evaluate(() => {
    const gl = document.getElementById('scene').getContext('webgl2')
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      name: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      dpr: window.__habitat.stage.metrics.dpr,
      buffer: [gl.drawingBufferWidth, gl.drawingBufferHeight],
    }
  })
  await p.evaluate(() => {
    window.samples = []
  })
  await tap(p, 'beacon')
  await p.waitForTimeout(1150)
  const spoken = await read(p)
  assert.equal(spoken.cue?.targetId, 'visual')
  assert.ok(spoken.guide.point > 0.95)
  report.quiet.offline = await measureQuiet(p)
  const samples = await p.evaluate(() => {
    const s = window.samples
    window.samples = null
    return s
  })
  assert.ok(samples.length > 5)
  report.frameIntervalMs = stats(
    samples
      .slice(1)
      .map(([t], i) => t - samples[i][0])
      .filter((t) => t > 0),
  )
  report.callbackMs = stats(samples.map(([, ms]) => ms))
  await click(p, '#project-advance')
  await p.waitForFunction(() => window.__habitat.stage.interaction?.stream)
  await click(p, '#undo')
  const interrupted = await read(p)
  // Q4C-1 interrupts manipulation synchronously. A new cue belongs to
  // the next explicit interaction, never to the interrupted pour.
  assert.equal(interrupted.cue, null)
  assert.equal(interrupted.stream, null)
  assert.equal(interrupted.facts.completed, 5)
  assert.equal(interrupted.selected, 'visual')
  report.quiet.interrupted = await measureQuiet(p)
  await click(p, '#project-back')
  await waitForHabitat(p)
  await tap(p, 'beacon')
  report.offlineRestore = await pointing(p, 'visual')
  await waitForHabitat(p)
  await click(p, '#companion')
  await click(p, '[data-preset=mint]')
  await click(p, '[data-outfit=maple]')
  await p.locator('#companion-iris').fill('#9b6be8')
  await p.locator('#companion-hair').fill('#674479')
  const customized = { preset: 'mint', outfit: 'maple', iris: '#9b6be8', hair: '#674479' }
  await click(p, '#undo')
  assert.equal((await read(p)).guide.hair, '#386268')
  await click(p, '#redo')
  const state = await read(p)
  for (const [key, value] of Object.entries(customized)) assert.equal(state.guide[key], value)
  await click(p, '#companion-close')
  const { snapshot } = await save(p, 'replay.html')
  assert.deepEqual(snapshot.worldIR.world.character.appearance, customized)
  await open(p, local('replay.html'))
  const again = await read(p)
  for (const [key, value] of Object.entries(customized)) assert.equal(again.guide[key], value)
  report.reopened = customized
  await click(p, '#companion')
  await click(p, '[data-actor=turntable]')
  await p.waitForFunction(() => window.__habitat?.stage.guide?.frame)
  await click(p, '[data-angle="90"]')
  report.quiet.reopened = await measureQuiet(p)
  const final = await read(p)
  assert.equal(final.guide.frame.angle, 90)
  assert.equal(final.gl, 0)
  assert.deepEqual(final.pluginErrors, [])
  await p.close()
}
try {
  const p = await page()
  await p.goto(site.url)
  await p.waitForLoadState('networkidle')
  await open(p, live('project-island'))
  const { bytes, sha256, snapshot } = await save(p, island)
  assert.equal(snapshot.worldIR.world.character.actor, 'anime-code')
  report.file = { bytes, sha256 }
  console.log('Static browser export', report.file)
  await p.locator('#feedback').waitFor({ state: 'hidden' })
  await projects(p, false)
  await workshop(p)
  console.log('World interactions', report.focus, report.next, report.blocked, report.warm)
  // In-app navigation leaves the entry hash intact. Reset the document so
  // returning to that same URL cannot reuse the workshop's live session.
  await p.goto('about:blank')
  await open(p, live('project-island'))
  await studio(p)
  await p.close()
  const phone = await page(true)
  await open(phone, live('project-island'))
  await projects(phone, true)
  await phone.close()
  console.log('Portrait, import, mobile', report.ocean, report.turntable)
  await offline()
  report.staticPaths = site.requests.size
  assert.deepEqual(site.errors, [])
  assert.deepEqual(report.offlineRequests, [])
  assert.deepEqual(report.errors, [])
  if (deliver) {
    await mkdir(photos, { recursive: true })
    for (const file of report.shots) await rename(join(scratch, file), join(photos, file))
    await rename(join(scratch, island), join(out, island))
    await mkdir('.local/q4a', { recursive: true })
    await writeFile('.local/q4a/verified.json', JSON.stringify(report, null, 2) + '\n')
  }
  console.log(JSON.stringify(report, null, 2))
} catch (e) {
  console.error('Browser errors', report.errors, site.errors, report.offlineRequests)
  throw e
} finally {
  await browser.close()
  await site.close()
  await rm(scratch, { recursive: true, force: true })
}
