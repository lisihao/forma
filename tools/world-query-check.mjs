/** Built site + isolated Chrome downloads. No injected state, model response or fake renderer. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { instrumentGL, instrumentLifetime, measureQuiet, waitForHabitat } from './habitat-gpu-check.mjs'
import { servePages } from './pages-static.mjs'

const deliver = process.argv.includes('--deliver')
const ci = process.argv.includes('--ci')
await mkdir('test-results', { recursive: true })
const dir = await mkdtemp(resolve('test-results/world-query-'))
const out = resolve(deliver ? 'deliverables/Habitat-Q4E1-WorldQuery' : 'test-results/world-query')
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const site = await servePages()
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--mute-audio', ...(ci ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [])],
})
const report = {
  started: new Date().toISOString(),
  source: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  runtime: sha(await readFile('dist/forma-habitat-runtime.html')),
  chrome: browser.version(),
  platform: process.platform + '-' + process.arch,
  node: process.version,
  pages: {},
  quiet: {},
  files: {},
  photos: {},
  errors: [],
}
const shot = async (p, name) => {
  await waitForHabitat(p)
  await p.mouse.move(1, 1)
  await p.waitForTimeout(160)
  const png = await p.screenshot({ scale: 'css', path: join(dir, name + '.png') })
  report.photos[name] = { bytes: png.length, sha256: sha(png) }
}
async function open(name, url, mobile = false) {
  const offline = url.startsWith('file:')
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }
  const stats = (report.pages[name] = { viewport, offline, http: 0, models: 0, errors: 0 })
  const p = await browser.newPage({
    offline,
    viewport,
    locale: 'zh-CN',
    acceptDownloads: true,
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: mobile && !ci ? 2 : 1,
  })
  p.setDefaultTimeout(ci ? 90000 : 30000)
  function error(text) {
    stats.errors++
    report.errors.push(name + ' ' + text.slice(0, 400))
  }
  p.on('request', (request) => {
    const address = request.url()
    if (!/^https?:/.test(address)) return
    stats.http++
    if (address.includes('/api/') || address.includes('/chat/completions')) stats.models++
    if (offline || !address.startsWith(site.url)) error(address)
  })
  p.on('response', (r) => {
    if (r.status() >= 400) error(r.status() + ' ' + r.url())
  })
  p.on('pageerror', (e) => error(e.message))
  p.on('websocket', (socket) => error(socket.url()))
  p.on('console', (m) => {
    if (m.type() === 'error' || /INVALID_(ENUM|VALUE|OPERATION)|context lost/i.test(m.text()))
      error(m.text())
  })
  await instrumentLifetime(p)
  await instrumentGL(p)
  // Observe real scene node and mesh identities through Three's public devtools event.
  await p.addInitScript(() => {
    const scenes = []
    window.__THREE_DEVTOOLS__ = new EventTarget()
    window.__THREE_DEVTOOLS__.addEventListener('observe', ({ detail }) => {
      if (detail.isScene) scenes.push(new WeakRef(detail))
    })
    window.propIds = () => {
      const ids = { desk_book: [], desk_cup: [], phonograph: [], leafBatches: [] }
      for (const ref of scenes)
        ref.deref()?.traverse((o) => {
          if (Object.hasOwn(ids, o.name)) ids[o.name].push(o.uuid)
          if (o.name.startsWith('plant-leaves-')) ids.leafBatches.push(o.geometry.uuid)
        })
      return ids
    }
  })
  await p.goto(url)
  await ready(p)
  const { bill, gl } = await state(p)
  assert.deepEqual(bill, { calls: 0, input: 0, output: 0, unknown: 0 })
  stats.bill = bill
  stats.adapter = gl
  console.log(name, report.chrome, viewport.width, gl)
  return p
}
async function ready(p) {
  await p.waitForFunction(
    () => window.__habitat?.stage?.guide?.ready && window.__habitat?.stage?.outdoor?.panorama,
    null,
    { polling: 100 },
  )
  await waitForHabitat(p)
}
async function state(p) {
  await waitForHabitat(p)
  const s = await p.evaluate(() => {
    const { home, stage, pluginErrors, bill, revision } = window.__habitat
    const gl = document.querySelector('#scene').getContext('webgl2')
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      query: home?.query,
      revision,
      entities: stage.outdoor?.entities,
      practical: stage.outdoor?.practical,
      ids: window.propIds(),
      handles: { ...window.liveGL },
      calls: stage.metrics.sceneCalls,
      gl: gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
      error: gl.getError(),
      fits: [
        document.documentElement,
        document.body,
        document.querySelector('#world-query-panel'),
      ].every((e) => e.scrollWidth <= e.clientWidth + 1),
      bill,
      pluginErrors,
    }
  })
  assert.equal(s.error, 0)
  assert.equal(s.fits, true)
  assert.deepEqual(s.pluginErrors, [])
  assert.deepEqual(s.bill, { calls: 0, input: 0, output: 0, unknown: 0 })
  return s
}
const click = async (p, id) => {
  await p.click('#' + id)
  return state(p)
}
async function pickPlayer(p) {
  const { x, y, visible } = await p.evaluate(() => window.__habitat.stage.coords.player)
  const box = await p.locator('#scene').boundingBox()
  assert.ok(visible && box)
  await p.mouse.click(box.x + x, box.y + y)
  return state(p)
}
async function select(p, text, id) {
  await p.fill('#world-query-search', text)
  const { query } = await state(p)
  assert.equal(query.selected, id)
  assert.deepEqual(
    query.results.map((e) => e.id),
    [id],
  )
  return query.results[0]
}
async function download(p, name) {
  await p.click('#export')
  const [file] = await Promise.all([p.waitForEvent('download'), p.click('#share-download')])
  const path = join(dir, name + '.html')
  await file.saveAs(path)
  const bytes = await readFile(path)
  const snapshot = JSON.parse(bytes.toString('utf8').match(/id="portable">([^<]+)</)[1])
  const ir = snapshot.worldIR
  const room = ir.objects.find((e) => e.id === 'home_console').config.entities
  assert.equal(ir.objects.length, 1)
  assert.equal(ir.world.character.actor, 'anime-code')
  assert.equal(ir.world.character.appearance, undefined)
  assert.doesNotMatch(JSON.stringify(snapshot), /apiKey|sharedMemory|earned|private-fixture/)
  report.files[name] = {
    bytes: bytes.length,
    sha256: sha(bytes),
    irBytes: Buffer.byteLength(JSON.stringify(ir)),
    room,
  }
  return pathToFileURL(path).href + '?diagnostics'
}
async function switchTo(p, id) {
  await p.click('#choose-domain')
  await p.click('[data-world="' + id + '"]')
  await p.waitForFunction((id) => window.__habitat.spec.meta.id === id, id, { polling: 100 })
  if (id === 'co-built-home') await ready(p)
  else await waitForHabitat(p)
  return p.evaluate(() => ({ ...window.liveGL }))
}

async function main() {
  const p = await open('site', site.url + 'habitat.html?diagnostics#co-built-home')
  const control = await switchTo(p, 'personal-study')
  await switchTo(p, 'co-built-home')
  const cold = await state(p)
  // Warm the existing room's first edit/shadow pass *without* the query drawer.
  await p.click('[data-time=dusk]')
  await waitForHabitat(p)
  await p.click('[data-time=day]')
  const daylight = await state(p)
  // The seated view sees the existing right-wall painting for the first time.
  // Prime that camera as well, then undo the walk and seat before taking the same-room baseline.
  await click(p, 'world-query-open')
  await select(p, '休闲椅', 'reading_chair')
  await click(p, 'wq-approach')
  await click(p, 'wq-sit')
  await click(p, 'world-query-undo')
  await click(p, 'world-query-undo')
  const base = await click(p, 'world-query-close')
  assert.deepEqual(base.entities, cold.entities)
  assert.equal(Object.keys(base.handles).length, 10)
  for (const id of ['desk_book', 'desk_cup', 'phonograph']) assert.equal(base.ids[id].length, 1)
  assert.equal(base.ids.leafBatches.length, 2)
  await shot(p, 'room')
  const opened = await click(p, 'world-query-open')
  assert.equal(opened.query.results.length, 10)
  assert.equal(opened.revision, base.revision)
  await shot(p, 'entities')
  const cup = await select(p, 'mug', 'desk_cup')
  assert.equal(cup.relations.find((r) => r.kind === 'on').targetId, 'study_desk')
  await p.selectOption('#world-query-filter', 'can/move_to_surface')
  await p.fill('#world-query-search', '')
  assert.deepEqual(
    (await state(p)).query.results.map((e) => e.id),
    ['desk_book', 'desk_cup'],
  )
  await shot(p, 'movable')
  await select(p, '杯子', 'desk_cup')
  const moved = await click(p, 'wq-move_to_surface')
  const after = moved.query.results[0]
  assert.equal(moved.revision, base.revision + 1)
  assert.deepEqual(moved.ids, base.ids)
  assert.equal(after.id, cup.id)
  assert.equal(after.instanceOf, cup.instanceOf)
  assert.deepEqual(after.position, moved.entities.cup)
  assert.deepEqual(after.position, [5.93, 0.89, 0.55])
  assert.equal(after.relations.find((r) => r.kind === 'on').targetId, 'window_shelf')
  await p.selectOption('#world-query-filter', 'on/study_desk')
  assert.equal((await state(p)).query.results.length, 0)
  await p.selectOption('#world-query-filter', 'on/window_shelf')
  assert.deepEqual((await state(p)).query.results, [after])
  await p.locator('.wq-properties summary').click()
  await shot(p, 'shelf')
  report.move = {
    before: cup,
    after,
    instances: moved.ids.desk_cup.length,
    sliceBytes: Buffer.byteLength(JSON.stringify([after])),
  }
  await p.selectOption('#world-query-filter', '')
  const undone = await click(p, 'world-query-undo')
  assert.deepEqual(undone.entities.cup, cup.position)
  assert.deepEqual(undone.query.results, [cup])
  await shot(p, 'undo')
  const redone = await click(p, 'world-query-redo')
  assert.deepEqual(redone.entities.cup, after.position)
  assert.deepEqual(redone.query.results, [after])
  await shot(p, 'redo')
  const bound = await click(p, 'wq-attach')
  assert.ok(bound.query.results[0].capabilities.includes('lamp_remote'))
  assert.deepEqual(bound.ids, base.ids)
  await p.selectOption('#world-query-filter', 'can/lamp_remote')
  const dark = await click(p, 'wq-lamp_remote')
  assert.equal(dark.practical, 0)
  assert.equal(dark.entities.shade, 0)
  assert.equal(dark.entities.bulb, 0)
  await shot(p, 'remote')
  assert.ok((await click(p, 'world-query-undo')).practical > 0)
  assert.equal((await click(p, 'world-query-redo')).practical, 0)
  report.quiet.shelf = await measureQuiet(p)
  await p.selectOption('#world-query-filter', '')
  await select(p, '台灯', 'desk_lamp')
  assert.ok(await p.isDisabled('#wq-toggle_light'))
  await click(p, 'wq-approach')
  await shot(p, 'lamp-off')
  const lit = await click(p, 'wq-toggle_light')
  assert.ok(lit.practical > 0 && lit.entities.bulb > 0 && lit.entities.shade > 0)
  await shot(p, 'lamp-on')
  await select(p, '笔记本', 'desk_book')
  if (await p.isVisible('#wq-approach')) await click(p, 'wq-approach')
  assert.ok(await p.isDisabled('#wq-move_to_surface'))
  assert.ok((await click(p, 'wq-open_book')).entities.cover > 1.5)
  await shot(p, 'book')
  assert.equal((await click(p, 'wq-close_book')).entities.cover, 0)
  await select(p, '椅子', 'reading_chair')
  assert.ok(await p.isDisabled('#wq-sit'))
  await click(p, 'wq-approach')
  const seated = await click(p, 'wq-sit')
  assert.equal(seated.query.results[0].state.occupied, true)
  await shot(p, 'seated')
  assert.equal((await click(p, 'wq-stand')).query.results[0].state.occupied, false)
  const distant = await click(p, 'world-query-close')
  const picked = await pickPlayer(p)
  assert.equal(picked.query.selected, 'turntable_player')
  assert.equal(picked.revision, distant.revision)
  assert.ok(await p.isDisabled('#wq-toggle_turntable'))
  await select(p, '唱片机', 'turntable_player')
  const nearby = await click(p, 'wq-approach')
  const active = await pickPlayer(p)
  assert.equal(active.revision, nearby.revision + 1)
  assert.equal(await p.getAttribute('#audio', 'aria-pressed'), 'false')
  assert.ok(active.query.results[0].state.playing)
  assert.notEqual(active.entities.player.arm, base.entities.player.arm)
  assert.notEqual(active.entities.player.led, base.entities.player.led)
  await shot(p, 'player')
  report.quiet.playing = await measureQuiet(p)
  assert.deepEqual((await click(p, 'wq-toggle_turntable')).entities.player, base.entities.player)
  const savedCup = await select(p, 'desk_cup', 'desk_cup')
  report.savedSliceBytes = Buffer.byteLength(JSON.stringify([savedCup]))
  await p.keyboard.press('Escape')
  const closed = await state(p)
  assert.equal(closed.query, undefined)
  assert.deepEqual(closed.ids, base.ids)
  assert.deepEqual(closed.handles, base.handles)
  assert.equal(closed.calls, base.calls)
  report.quiet.closed = await measureQuiet(p)
  const file = await download(p, 'World-Query')
  assert.ok(report.savedSliceBytes < report.files['World-Query'].irBytes)
  assert.equal(report.files['World-Query'].room.cupOn, 'window_shelf')
  assert.deepEqual(report.files['World-Query'].room.remotes, ['desk_cup'])
  await click(p, 'world-query-open')
  const released = await switchTo(p, 'personal-study')
  assert.equal(await p.isVisible('#world-query-panel'), false)
  assert.equal(await p.isVisible('#world-query-open'), false)
  assert.deepEqual(released, control)
  report.lifetime = {
    cold: cold.handles,
    daylight: daylight.handles,
    warm: base.handles,
    closed: closed.handles,
    control,
    released,
    sceneCalls: [base.calls, closed.calls],
    ids: base.ids,
  }
  console.log('Handles and object identity verified', report.lifetime)
  await p.close()

  const mobile = await open('recipient', file, true)
  await mobile.tap('#world-query-open')
  await select(mobile, 'Tea\tcup', 'desk_cup')
  const saved = await select(mobile, '茶杯', 'desk_cup')
  assert.deepEqual(saved, savedCup)
  assert.ok(saved.capabilities.includes('lamp_remote'))
  await mobile.tap('#wq-approach')
  await mobile.tap('#wq-lamp_remote')
  assert.equal((await state(mobile)).practical, 0)
  await shot(mobile, 'offline')
  await mobile.tap('#wq-move_to_surface')
  assert.deepEqual((await state(mobile)).entities.cup, cup.position)
  await mobile.tap('#world-query-undo')
  assert.deepEqual((await state(mobile)).entities.cup, after.position)
  await mobile.tap('#world-query-redo')
  assert.deepEqual((await state(mobile)).entities.cup, cup.position)
  await select(mobile, '书本', 'desk_book')
  await mobile.tap('#wq-move_to_surface')
  await mobile.tap('#wq-attach')
  const book = await click(mobile, 'wq-open_book')
  assert.deepEqual(book.entities.book, after.position)
  assert.ok(book.query.results[0].capabilities.includes('lamp_remote'))
  await shot(mobile, 'offline-book')
  report.quiet.offline = await measureQuiet(mobile)
  await mobile.tap('#world-query-close')
  const next = await download(mobile, 'World-Query-Remix')
  await mobile.close()
  const replay = await open('remix', next)
  await click(replay, 'world-query-open')
  const copy = await select(replay, 'desk_book', 'desk_book')
  assert.deepEqual(copy.position, after.position)
  assert.ok(copy.state.open && copy.capabilities.includes('lamp_remote'))
  assert.ok((await click(replay, 'wq-lamp_remote')).practical > 0)
  await shot(replay, 'remix')
  report.quiet.remix = await measureQuiet(replay)
  await replay.close()
  assert.deepEqual(report.errors, [])
  assert.deepEqual(site.errors, [])
  for (const stats of Object.values(report.pages)) {
    assert.equal(stats.models, 0)
    if (stats.offline) assert.equal(stats.http, 0)
  }
}
try {
  await main()
  report.finished = new Date().toISOString()
  await writeFile(join(dir, 'verified.json'), JSON.stringify(report, null, 2) + '\n')
  await cp(dir, out, { recursive: true })
  if (deliver) {
    const docs = resolve('docs/habitat/world-query')
    await mkdir(docs, { recursive: true })
    for (const id of ['entities', 'shelf', 'movable', 'lamp-on', 'remote', 'offline-book', 'player']) {
      execFileSync('cwebp', [
        '-quiet',
        '-q',
        '90',
        join(dir, id + '.png'),
        '-o',
        join(docs, id + '.webp'),
      ])
    }
  }
  console.log('Verified', out, report.quiet, report.files)
} catch (error) {
  console.error('Evidence for failed attempt', dir, report.errors)
  for (const p of browser.contexts().flatMap((ctx) => ctx.pages())) {
    console.error(await state(p).catch(() => null))
    await p.screenshot({ path: join(dir, 'failure.png') }).catch(() => {})
  }
  throw error
} finally {
  await browser.close()
  await site.close()
}
