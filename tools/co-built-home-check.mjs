/** Real Chrome, built site, user gestures and isolated file: recipients. No model calls or injected rewards. */
import assert from 'node:assert/strict'
import { decodeResource } from './bundle-report.mjs'
import { requiredHabitatResources } from '../dist/composer.mjs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { servePages } from './pages-static.mjs'
import { instrumentGL, instrumentLifetime, waitForHabitat, measureQuiet } from './habitat-gpu-check.mjs'
import { localModel, waitForRig } from './pages-actor-check.mjs'
import { galleryPage } from './co-built-home-gallery.mjs'

const deliver = process.argv.includes('--deliver')
const ci = process.argv.includes('--ci')
const output = resolve(deliver ? 'deliverables/Habitat-Q4C2-CoBuiltHome' : 'test-results/co-built-home')
await mkdir('test-results', { recursive: true })
// Keep a failed attempt separate from the last successful downloads and report.
const dir = await mkdtemp(resolve('test-results/co-built-home-'))
const photos = join(dir, 'screenshots')
await mkdir(photos, { recursive: true })
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const site = await servePages()
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--mute-audio', ...(ci ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [])],
})
const report = {
  started: new Date().toISOString(),
  source: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  node: process.version,
  inputs: Object.fromEntries(
    await Promise.all(
      [
        'tools/co-built-home-check.mjs',
        'tools/co-built-home-video.mjs',
        'tools/co-built-home-gallery.mjs',
        'tools/habitat-gpu-check.mjs',
        'examples/habitat/co-built-home.world.json',
        'public/assets/hub/catalog.json',
        'package-lock.json',
      ].map(async (file) => [file, sha(await readFile(file))]),
    ),
  ),
  chrome: browser.version(),
  platform: process.platform + '-' + process.arch,
  runtime: sha(await readFile('dist/forma-habitat-runtime.html')),
  images: {},
  files: {},
  pages: {},
  quiet: {},
  errors: [],
}
const url = site.url + 'habitat.html?diagnostics#co-built-home'
const pageLogs = new WeakMap()
const star = 'asset://forma/star-lantern@1',
  moon = 'asset://forma/moon-chime@1'
const click = (p, selector) => p.locator(selector).click()
const home = (p) => p.evaluate(() => window.__habitat.home)
const handles = (p) => p.evaluate(() => ({ ...window.liveGL }))
const current = (p) =>
  p.evaluate(() => {
    const { spec, shown, status, facts, environment, home, stage, revision, pluginErrors, bill } =
      window.__habitat
    return {
      config: spec.widgets[0].config,
      object: spec.widgets.find((w) => w.id === 'window_hook')?.asset,
      preview: shown.widgets.find((w) => w.id === 'window_hook')?.asset,
      law: spec.envBindings.find((b) => b.id === 'window-night'),
      night: facts.home_console_night,
      glow: environment.lampGlow,
      home,
      stage: stage.widgets.window_hook,
      room: stage.outdoor,
      revision,
      status,
      pluginErrors,
      bill,
    }
  })

async function page(id, address, mobile = false) {
  const offline = address.startsWith('file:')
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }
  const p = await browser.newPage({
    locale: 'zh-CN',
    viewport,
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: mobile && !ci ? 2 : 1,
    acceptDownloads: true,
    offline,
  })
  const log = (report.pages[id] = { viewport, offline, http: 0, models: 0, notFound: 0, errors: 0 })
  pageLogs.set(p, log)
  if (ci) p.setDefaultTimeout(60_000)
  const issue = (text) => {
    log.errors++
    report.errors.push(id + ' ' + text.slice(0, 500))
  }
  p.on('pageerror', (e) => issue(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error' || /INVALID_(ENUM|VALUE|OPERATION)|context lost/i.test(m.text()))
      issue(m.text())
  })
  p.on('response', (r) => {
    if (r.status() === 404) log.notFound++
    if (r.status() >= 400) issue(r.status() + ' ' + r.url())
  })
  p.on('request', (r) => {
    const u = r.url()
    if (!/^https?:/.test(u)) return
    log.http++
    if (u.includes('/api/') || u.includes('/chat/completions')) log.models++
    if (offline || !u.startsWith(site.url)) issue('unexpected request ' + u)
  })
  p.on('websocket', (s) => issue('socket ' + s.url()))
  await instrumentLifetime(p)
  await instrumentGL(p)
  // Sample only callbacks which actually submitted GL draws. Cadence is a
  // separate measure from CPU wall time, neither is a GPU timer.
  await p.addInitScript(() => {
    const raf = window.requestAnimationFrame
    window.requestAnimationFrame = (cb) =>
      raf((t) => {
        const gpu = window.homeGpu
        const query = gpu?.gl.createQuery()
        if (query) gpu.gl.beginQuery(gpu.ext.TIME_ELAPSED_EXT, query)
        const started = performance.now(),
          count = window.draws
        try {
          cb(t)
        } finally {
          if (window.frameSamples && window.draws > count)
            window.frameSamples.push([t, performance.now() - started])
          if (query) {
            gpu.gl.endQuery(gpu.ext.TIME_ELAPSED_EXT)
            if (window.draws > count) gpu.queries.push(query)
            else gpu.gl.deleteQuery(query)
          }
        }
      })
  })
  await p.goto(address)
  await p.waitForFunction(
    () => window.__habitat?.stage?.guide?.ready && window.__habitat.stage.outdoor?.panorama,
    null,
    { polling: 100 },
  )
  await settled(p)
  console.log(id, browser.version(), viewport.width, 'ready')
  return p
}
async function fit(p) {
  const box = await p.evaluate(() => [
    innerWidth,
    document.documentElement.scrollWidth,
    document.body.scrollWidth,
  ])
  assert.ok(box[1] <= box[0] && box[2] <= box[0], 'overflow ' + box)
}
async function settled(p) {
  await waitForHabitat(p)
  const s = await current(p)
  assert.deepEqual(s.pluginErrors, [])
  assert.deepEqual(s.bill, { input: 0, output: 0, unknown: 0, calls: 0 })
  if (s.home.receipt) {
    assert.equal(s.home.receipt.source, '本地离线提案器')
    assert.deepEqual(s.home.receipt.usage, { input: 0, output: 0 })
  }
  pageLogs.get(p).tokens =
    s.bill.input +
    s.bill.output +
    (s.home.receipt?.usage.input ?? 0) +
    (s.home.receipt?.usage.output ?? 0)
  assert.equal(
    await p.evaluate(() => document.querySelector('#scene').getContext('webgl2').getError()),
    0,
  )
  await fit(p)
  return s
}
async function shot(p, id, caption) {
  await fit(p)
  if (!id.endsWith('guide')) {
    await p.mouse.move(3, 3)
    await p.waitForTimeout(180)
  }
  const bytes = await p.screenshot({ path: join(photos, id + '.png'), scale: 'css' })
  report.images[id] = { caption, sha256: sha(bytes), bytes: bytes.length }
  if (
    deliver &&
    ['start', 'win', 'return', 'intent', 'preview', 'day', 'night', 'undo', 'redo'].includes(id)
  )
    await p.waitForTimeout(id === 'preview' ? 1600 : 850)
}
async function select(p, attr, value) {
  await click(p, '[data-' + attr + '="' + value + '"]')
  const s = await settled(p)
  assert.equal(s.home[attr], value)
  return s
}
async function loop(p, asset, prefix = '', touch = false) {
  const before = await current(p)
  const screen = await p.locator('#scene').boundingBox()
  const { x, y, visible } = await p.evaluate(() => window.__habitat.stage.coords['widget/home_console'])
  assert.ok(visible)
  const start = p.locator('[data-ferry="action"]')
  const input = touch ? p.touchscreen.tap.bind(p.touchscreen) : p.mouse.click.bind(p.mouse)
  // The controller is deliberately opened by picking the actual screen.
  if (deliver && !touch) {
    await p.mouse.move(screen.x + x, screen.y + y)
    await p.waitForTimeout(650)
  }
  await input(screen.x + x, screen.y + y)
  await start.waitFor()
  const cast = await home(p)
  assert.equal(cast.place, 'ferry')
  assert.equal(cast.userAvatar.id, before.home.userAvatar.id)
  assert.equal(cast.aiCompanion.id, before.home.aiCompanion.id)
  assert.equal(cast.userAvatar.appearance, 'boat')
  assert.equal(cast.aiCompanion.appearance, 'beacon')
  await shot(p, prefix + 'start', '从电视进入卡带')
  await (touch ? start.tap() : start.click())
  const guide = p.locator('[data-ferry="guide"]')
  await (touch ? guide.tap() : guide.click())
  assert.equal((await home(p)).control, 'companion-guided')
  // Follow the visible signal. No private game API advances a round or awards a point.
  const route = []
  for (let i = 0; i < 8; i++) {
    await p.waitForFunction(
      (i) => {
        const g = window.__habitat.home.game
        return g.round === i && !g.caught
      },
      i,
      { polling: 60, timeout: 5200 },
    )
    const lane = p.locator('[data-ferry-lane].is-guided')
    const key = Number(await lane.getAttribute('data-ferry-lane'))
    route.push(key)
    if (i === 1) {
      await p.waitForTimeout(420)
      await shot(p, prefix + 'guide', '林岚举灯指路，玩家控制小舟')
    }
    if (i === 3) {
      await guide.click()
      assert.equal((await home(p)).control, 'user')
      assert.equal(await lane.count(), 0)
    }
    // For the recording let the star travel along the beam before catching it.
    if (deliver && !touch) await p.waitForTimeout(i === 1 ? 450 : 960)
    if (touch) await p.locator('[data-ferry-lane="' + key + '"]').tap()
    else if (i % 2) await p.keyboard.press(String(key + 1))
    else await p.locator('[data-ferry-lane="' + key + '"]').click()
    assert.equal((await home(p)).game.score, i + 1, 'round ' + (i + 1) + ' did not accept the input')
    if (i === 3) await guide.click()
  }
  await p.waitForFunction(() => window.__habitat.home.game.phase === 'won', null, {
    polling: 80,
    timeout: 5000,
  })
  const won = (await home(p)).game
  assert.equal(won.score, 8)
  await shot(p, prefix + 'win', '八盏星灯全部接住')
  if (touch) await p.locator('[data-ferry="close"]').tap()
  else await start.click()
  const result = await settled(p)
  assert.equal(result.home.place, 'home')
  assert.equal(result.home.control, 'user')
  assert.deepEqual(result.home.earned, [asset])
  assert.equal(result.object, undefined)
  assert.equal(result.revision, before.revision)
  await shot(p, prefix + 'return', '带回纪念物，收藏保存在本机')
  return {
    route,
    score: won.score,
    ms: won.lastAt - won.startedAt,
    control: result.home.control,
    earned: result.home.earned,
  }
}

async function install(p, asset, prefix = '') {
  const baseline = await handles(p)
  await click(p, '#home-build')
  await settled(p)
  for (const id of ['undo', 'world-open', 'inspect', 'export']) assert.ok(await p.isDisabled('#' + id))
  if (asset === star)
    assert.equal(await p.inputValue('#home-request'), '把刚才捡到的星星挂到窗边，以后天黑就亮')
  else assert.match(await p.inputValue('#home-request'), /月光风铃/)
  await shot(p, prefix + 'intent', '选择把刚获得的纪念物挂到窗边')
  await click(p, '#home-preview')
  await p.locator('#home-adopt').waitFor({ timeout: ci ? 30_000 : 6000 })
  const draft = await settled(p)
  assert.equal(draft.status, 'preview')
  assert.equal(draft.object, undefined)
  assert.equal(draft.law, undefined)
  assert.equal(draft.preview, asset)
  assert.deepEqual(draft.stage.topAttach, draft.room.hook)
  assert.equal(draft.home.receipt.source, '本地离线提案器')
  assert.deepEqual(draft.home.receipt.usage, { input: 0, output: 0 })
  assert.ok((await p.innerText('#home-diff')).includes(asset))
  await shot(p, prefix + 'preview', '挂放预览与规则变更，尚未采纳')
  await click(p, '#home-adopt')
  const adopted = await settled(p)
  assert.equal(adopted.revision, draft.revision + 1)
  assert.equal(adopted.object, asset)
  assert.equal(adopted.law.target, 'lampGlow')
  assert.equal(adopted.stage.lit, false)
  assert.equal(adopted.glow, 0)
  await shot(p, prefix + 'day', '白天挂在窗边，灯芯待机')
  const night = await select(p, 'time', 'night')
  assert.equal(night.glow, 1)
  assert.equal(night.night, 1)
  assert.ok(night.stage.lit && night.stage.lightIntensity > 0)
  assert.deepEqual(night.stage.topAttach, night.room.hook)
  await shot(p, prefix + 'night', '入夜自动发光，手动切换时段')
  const mounted = await handles(p)
  await click(p, '#undo')
  const removed = await settled(p)
  assert.equal(removed.object, undefined)
  assert.equal(removed.law, undefined)
  assert.equal(removed.stage, undefined)
  assert.deepEqual(removed.home.earned, [asset])
  await shot(p, prefix + 'undo', '撤销移除挂件和规则，保留个人收藏')
  const released = await handles(p)
  await click(p, '#redo')
  const redone = await settled(p)
  assert.equal(redone.object, asset)
  assert.deepEqual(redone.law, adopted.law)
  assert.equal(redone.glow, 1)
  await shot(p, prefix + 'redo', '重做恢复挂件与规则')
  return { baseline, mounted, released, light: night.stage, proposal: draft.home.receipt }
}

async function download(p, id, expected) {
  await click(p, '#export')
  const [transfer] = await Promise.all([p.waitForEvent('download'), click(p, '#share-download')])
  const path = join(dir, id + '.html')
  await transfer.saveAs(path)
  const bytes = await readFile(path)
  const html = bytes.toString('utf8')
  const read = (id) => JSON.parse(html.match(new RegExp('id="' + id + '">([^<]+)<'))[1])
  const snapshot = read('portable'),
    ir = snapshot.worldIR
  const resources = read('forma-world-resources')
  assert.equal(ir.world.character.actor, 'anime-code')
  assert.equal(ir.world.character.appearance, undefined)
  assert.equal(ir.objects.find((o) => o.id === 'window_hook')?.asset, expected)
  assert.equal(
    ir.laws.some((l) => l.id === 'window-night'),
    !!expected,
  )
  assert.equal(read('forma-remote-companion'), null)
  assert.ok(!html.includes('id="forma-stock-vrm">'))
  const paths = requiredHabitatResources(snapshot, html)
  assert.deepEqual(Object.keys(resources).sort(), [...paths].sort())
  for (const key of paths) {
    const original = await readFile('public' + key)
    const value = resources[key]
    assert.ok(decodeResource(value, key).equals(original), key + ' must match its public bytes')
    if (value.startsWith('gzip:')) assert.ok(value.length < 4 * Math.ceil(original.length / 3), key)
  }
  for (const key of ['/plugins/actor-anime-code/pilot.glb', '/plugins/actor-turntable/companion.json'])
    assert.match(resources[key], /^gzip:/, key)
  assert.ok(!resources['/plugins/actor-vrm/atelier.vrm'], 'unselected actor is not embedded')
  assert.ok(resources['/plugins/world-co-built-home/lagoon.webp'])
  assert.ok(html.includes('Copyright (c) 2026 Andrew DiZenzo'))
  assert.doesNotMatch(
    JSON.stringify(snapshot),
    /Local fabric|private-fixture|sharedMemory|earned|apiKey|#123456|个人密钥/,
  )
  assert.doesNotMatch(
    html,
    /private-fixture|Local fabric|fixture-configuration-only|private-model-placeholder/,
  )
  report.files[id] = {
    bytes: bytes.length,
    sha256: sha(bytes),
    resourceCount: Object.keys(resources).length,
    reward: ir.objects[0].config.cartridges[0].reward,
    mounted: expected,
    privateRecords: false,
    includesPrivateVRM: false,
  }
  return pathToFileURL(path).href + '?diagnostics'
}
async function drag(p) {
  const rect = await p.locator('#scene').boundingBox()
  const x = rect.x + rect.width * 0.54,
    y = rect.y + rect.height * 0.22
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x + 125, y + 18, { steps: 42 })
  await p.mouse.move(x, y, { steps: 42 })
  await p.mouse.up()
  await settled(p)
}
async function benchmark(p) {
  await p.evaluate(() => {
    window.frameSamples = []
  })
  await drag(p)
  const samples = await p.evaluate(() => {
    const result = window.frameSamples
    delete window.frameSamples
    return result
  })
  assert.ok(samples.length > 5)
  const stats = (array) => {
    const a = array.slice().sort((x, y) => x - y)
    const at = (q) => +a[Math.floor(q * (a.length - 1))].toFixed(3)
    return { count: a.length, p50: at(0.5), p95: at(0.95) }
  }
  const renderer = await p.evaluate(() => {
    const gl = document.querySelector('#scene').getContext('webgl2')
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      adapter: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      timerQueryAvailable: !!gl.getExtension('EXT_disjoint_timer_query_webgl2'),
      metrics: window.__habitat.stage.metrics,
    }
  })
  // Match the same gesture in a separate interval, so the timer queries
  // cannot bias the CPU or cadence samples. Disjoint results are unusable.
  let gpuMs = { reason: 'Timer queries unavailable' }
  if (renderer.timerQueryAvailable) {
    const before = await handles(p)
    await p.evaluate(() => {
      const gl = document.querySelector('#scene').getContext('webgl2')
      const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
      gl.getParameter(ext.GPU_DISJOINT_EXT)
      window.homeGpu = { gl, ext, queries: [] }
    })
    await drag(p)
    const gpu = await p.evaluate(async () => {
      const { gl, ext, queries } = window.homeGpu
      delete window.homeGpu
      const values = [],
        deadline = performance.now() + 3000
      try {
        for (const query of queries) {
          while (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
            if (performance.now() > deadline) return { reason: 'Timer read timeout' }
            await new Promise((done) => setTimeout(done, 16))
          }
          values.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6)
        }
        if (gl.getParameter(ext.GPU_DISJOINT_EXT)) return { reason: 'Disjoint GPU clock' }
        if (!values.length || values.some((v) => !Number.isFinite(v) || v <= 0))
          return { reason: 'Invalid timer samples' }
        return { values }
      } finally {
        for (const query of queries) gl.deleteQuery(query)
      }
    })
    gpuMs = gpu.values ? stats(gpu.values) : gpu
    assert.equal((await handles(p)).Query, before.Query)
  }
  return {
    ...renderer,
    gpuMs,
    cpuCallbackMs: stats(samples.map((a) => a[1])),
    cadenceMs: stats(samples.slice(1).map(([time], i) => time - samples[i][0])),
  }
}
async function replay(id, file, asset, mobile) {
  const p = await page(id, file, mobile)
  const start = await current(p)
  assert.deepEqual(start.home.earned, [])
  assert.equal(start.object, asset)
  assert.equal(start.glow, 1)
  assert.equal((await select(p, 'time', 'day')).glow, 0)
  assert.equal((await select(p, 'time', 'dusk')).glow, 0)
  assert.equal((await select(p, 'time', 'night')).glow, 1)
  await select(p, 'shot', '窗边')
  await shot(p, id, '断网文件中的夜间窗灯')
  report.quiet[id] = await measureQuiet(p)
  assert.equal((await current(p)).bill.calls, 0)
  await p.close()
}
async function main() {
  const p = await page('desktop', url)
  const initial = await current(p)
  assert.deepEqual(initial.home.earned, [])
  assert.equal(initial.home.style, 'anime')
  await shot(p, 'anime', '赛璐璐，同机位')
  for (const style of ['cinema', 'glamour']) {
    const result = await select(p, 'style', style)
    assert.deepEqual(result.home.earned, [])
    await shot(p, style, style === 'cinema' ? '电影，同机位' : '写真，同机位')
  }
  await click(p, '#undo')
  assert.equal((await settled(p)).home.style, 'cinema')
  await click(p, '#redo')
  assert.equal((await settled(p)).home.style, 'glamour')
  await select(p, 'style', 'anime')
  await select(p, 'time', 'dusk')
  await shot(p, 'dusk', '暮色与室内暖灯')
  await select(p, 'time', 'night')
  await shot(p, 'empty-night', '未挂灯的夜晚')
  await select(p, 'time', 'day')
  for (const [id, title] of [
    ['desk', '书桌'],
    ['face', '近颜'],
    ['back', '背面'],
    ['hook', '窗边'],
  ]) {
    await select(p, 'shot', title)
    await shot(p, id, title)
  }
  await select(p, 'shot', '全景')
  // Keep the timing run on native hardware, outside the software CI renderer.
  if (!ci) report.performance = await benchmark(p)
  await select(p, 'shot', '全景')
  await click(p, '#home-play')
  await p.locator('[data-ferry=action]').waitFor()
  await p.keyboard.press('Escape')
  assert.deepEqual((await settled(p)).home.earned, [])
  report.quiet.empty = await measureQuiet(p)
  const baseline = await handles(p)
  const finish = deliver ? await (await import('./co-built-home-video.mjs')).record(p, dir) : undefined
  report.star = await loop(p, star)
  const { mounted, released, light, proposal } = await install(p, star)
  await select(p, 'shot', '全景')
  await shot(p, 'night-room', '两个人的房间，夜晚')
  if (finish) {
    report.movie = await finish()
    report.movie.sha256 = sha(await readFile(join(dir, 'CoBuilt-Home.mp4')))
  }
  report.handles = { baseline, mounted, released }
  console.log('GL before, hung, undone', report.handles)
  report.star.light = light
  report.star.proposal = proposal
  report.quiet.hung = await measureQuiet(p)
  // Keep a second, playable file with an empty hook. The sender still owns a
  // lantern, and a test-only model configuration is active but never submitted.
  await click(p, '#undo')
  await settled(p)
  await click(p, '#home-build')
  await click(p, '#home-provider')
  await p.fill('#home-model-baseUrl', 'https://example.invalid/v1')
  await p.fill('#home-model-model', 'private-model-placeholder')
  await p.fill('#home-model-apiKey', 'fixture-configuration-only')
  await p.getByRole('button', { name: '使用模型', exact: true }).click()
  assert.match(await p.innerText('#home-credit'), /private-model-placeholder/)
  await p.keyboard.press('Escape')
  assert.equal((await settled(p)).home.proposal, undefined)
  const blank = await download(p, 'Star-Cartridge', undefined)
  await click(p, '#redo')
  assert.equal((await settled(p)).glow, 1)
  await p.reload()
  await p.waitForFunction(
    () => window.__habitat?.stage?.guide?.ready && window.__habitat.stage.outdoor?.panorama,
  )
  const persisted = await settled(p)
  assert.deepEqual(persisted.home.earned, [star])
  assert.equal(persisted.glow, 1)
  assert.equal(persisted.object, star)
  await shot(p, 'reopened', '刷新恢复房间和本机收藏')
  await click(p, '#companion')
  await click(p, '#companion-outfit-maple')
  await click(p, '#select-vrm')
  await waitForRig(p)
  const fixture = await localModel(p)
  await p.locator('input[data-import-actor=vrm]').setInputFiles({
    name: 'private-fixture.vrm',
    mimeType: 'application/octet-stream',
    buffer: fixture,
  })
  await waitForRig(p, 'Local fabric')
  await p.waitForSelector('#companion-library-status[data-state=ready]', { state: 'attached' })
  await click(p, '#companion-close')
  await settled(p)
  const live = await current(p)
  assert.equal(live.home.aiCompanion.appearance, 'vrm')
  assert.deepEqual(live.home.earned, [star])
  assert.equal(live.glow, 1)
  await shot(p, 'vrm', '换用本机 VRM 后规则和收藏不变')
  await click(p, '#world-open')
  const editable = JSON.parse(await p.inputValue('#world-ir'))
  assert.equal(editable.world.character.actor, 'anime-code')
  assert.equal(editable.world.character.appearance, undefined)
  assert.equal(editable.objects.find((o) => o.id === 'window_hook').asset, star)
  await p.keyboard.press('Escape')
  await p.waitForSelector('#sheet', { state: 'hidden' })
  const file = await download(p, 'CoBuilt-Home', star)
  assert.equal((await home(p)).aiCompanion.appearance, 'vrm')
  await p.close()
  const fresh = await page('star-cartridge', blank)
  assert.deepEqual((await home(fresh)).earned, [])
  assert.equal((await current(fresh)).object, undefined)
  await click(fresh, '#home-play')
  await fresh.locator('[data-ferry=action]').waitFor()
  await fresh.keyboard.press('Escape')
  assert.deepEqual((await settled(fresh)).home.earned, [])
  await fresh.close()
  await replay('offline', file, star, false)
  await replay('offline-mobile', file, star, true)

  // A second author works only through the public World IR editor. The
  // recipient gets the blank installation, never the author's personal save.
  const author = await page('author', url)
  await click(author, '#companion')
  await click(author, '#companion-outfit-maple')
  await click(author, '#companion-close')
  await settled(author)
  const wardrobe = () => author.evaluate(() => window.__habitat.spec.character.appearance?.outfit)
  assert.equal(await wardrobe(), 'maple')
  await click(author, '#world-open')
  const ir = JSON.parse(await author.inputValue('#world-ir'))
  assert.equal(ir.world.character.appearance, undefined)
  const [blueprint] = await Promise.all([
    author.waitForEvent('download'),
    click(author, '#world-download'),
  ])
  const downloaded = JSON.parse(await readFile(await blueprint.path(), 'utf8'))
  assert.equal(downloaded.world.character.appearance, undefined)
  assert.equal(downloaded.world.character.actor, 'anime-code')
  const card = ir.objects[0].config.cartridges[0]
  const original = structuredClone(card)
  card.reward = moon
  card.id = 'moon-ferry'
  card.title = '月铃渡口'
  await author.fill('#world-ir', JSON.stringify(ir, null, 2))
  await click(author, '#world-compile')
  await author.waitForSelector('#sheet', { state: 'hidden' })
  assert.equal((await settled(author)).config.cartridges[0].reward, moon)
  assert.equal(await wardrobe(), 'maple')
  report.blueprint = {
    actor: downloaded.world.character.actor,
    personalAppearance: false,
    localWardrobeRetained: true,
  }
  const newWorld = await download(author, 'Moon-Cartridge')
  // Changing the list also works through the same public declaration. Picking
  // a second card and exiting early must not award either object.
  await click(author, '#world-open')
  ir.objects[0].config.cartridges.unshift(original)
  await author.fill('#world-ir', JSON.stringify(ir, null, 2))
  await click(author, '#world-compile')
  await author.waitForSelector('#sheet', { state: 'hidden' })
  await settled(author)
  await click(author, '#home-play')
  const list = author.locator('#sheet')
  for (const c of [original, card])
    assert.ok(await list.getByRole('button', { name: c.title, exact: true }).isVisible())
  await list.getByRole('button', { name: card.title, exact: true }).click()
  await author.locator('[data-ferry=action]').waitFor()
  assert.match(await author.innerText('#home-game'), /月光风铃/)
  await author.keyboard.press('Escape')
  assert.deepEqual((await settled(author)).home.earned, [])
  report.cartridges = [original, card]
  await author.close()
  const recipient = await page('recipient', newWorld, true)
  assert.deepEqual((await home(recipient)).earned, [])
  await shot(recipient, 'mobile', '390 × 844，接收者打开改装卡带')
  await select(recipient, 'shot', '窗边')
  await select(recipient, 'shot', '全景')
  report.moon = await loop(recipient, moon, 'moon-', true)
  report.moon.install = await install(recipient, moon, 'moon-')
  assert.deepEqual(report.moon.install.released, report.moon.install.baseline)
  console.log('Mobile handles', report.moon.install.baseline, report.moon.install.released)
  const second = await download(recipient, 'Moon-Chime-Home', moon)
  await recipient.close()
  await replay('moon-offline', second, moon, false)
  assert.equal(Object.keys(baseline).length, 10)
  assert.deepEqual(released, baseline)
  assert.deepEqual(report.errors, [])
  assert.deepEqual(site.errors, [])
  for (const log of Object.values(report.pages)) {
    assert.equal(log.models, 0)
    assert.equal(log.tokens, 0)
    assert.equal(log.notFound, 0)
    if (log.offline) assert.equal(log.http, 0)
  }
}
try {
  await main()
  report.finished = new Date().toISOString()
  await writeFile(join(dir, 'verified.json'), JSON.stringify(report, null, 2) + '\n')
  if (deliver) await writeFile(join(dir, 'index.html'), galleryPage(report))
  await cp(dir, output, { recursive: true })
  await rm(dir, { recursive: true, force: true })
  console.log('Verified', output, report.quiet, report.files)
} catch (e) {
  console.error('Evidence for this attempt:', dir)
  for (const p of browser.contexts().flatMap((c) => c.pages())) {
    console.error(
      p.url(),
      await p
        .locator('#feedback')
        .textContent()
        .catch(() => ''),
      await current(p).catch(() => null),
    )
    await p.screenshot({ path: join(dir, 'failure.png'), scale: 'css' }).catch(() => {})
  }
  console.error(report.errors)
  throw e
} finally {
  await browser.close()
  await site.close()
}
