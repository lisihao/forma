/** Exercise the shipped app and exact packed bytes. Run after npm run build.
 * --deliver also records the project screenshots and checksummed offline kit. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import {
  instrumentGL,
  instrumentLifetime,
  measureQuiet,
  waitForHabitat as ready,
} from './habitat-gpu-check.mjs'

const deliver = process.argv.includes('--deliver') || process.env.FORMA_S0_DELIVER === '1'
const output = resolve(deliver ? 'deliverables/Habitat-S0' : 'test-results/habitat-s0')
const images = deliver ? resolve('docs/habitat/s0') : output
await mkdir(output, { recursive: true })
await mkdir(images, { recursive: true })
const sha = (data) => createHash('sha256').update(data).digest('hex')
const name = 'Focus-Atelier.html'
const file = resolve(output, name)
const example = 'examples/habitat/focus-desk.json'
const player = execFileSync(process.execPath, ['tools/habitat.mjs', 'pack', example], {
  maxBuffer: 128 * 1024 * 1024,
})
await writeFile(file, player)
const artifact = await readFile(file)
assert.equal(sha(artifact), sha(player))
const cliArgs = ['tools/habitat.mjs', 'describe']
const catalog = JSON.parse(execFileSync(process.execPath, cliArgs))
assert.ok(catalog.skins.includes('night-atelier') && catalog.schema.widgets.includes('focus-dial'))
const server = await preview({ preview: { port: 0, host: '127.0.0.1' }, logLevel: 'error' })
const origin = 'http://127.0.0.1:' + server.httpServer.address().port
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
const report = {
  verifiedAt: new Date().toISOString(),
  node: process.version,
  platform: process.platform + '-' + process.arch,
  chrome: browser.version(),
  source: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  file: name,
  bytes: artifact.length,
  sha256: sha(artifact),
  runtimeSha256: sha(await readFile('dist/forma-habitat-runtime.html')),
  example: {
    file: example,
    sha256: sha(await readFile(example)),
    lines: (await readFile(example, 'utf8')).trim().split('\n').length,
  },
  checks: [],
  images: {},
}
assert.ok(report.example.lines <= 45)
const state = (p) => p.evaluate(() => window.__habitat)
const capture = async (p, label, clip) => {
  const png = await p.screenshot({ type: 'png', ...(clip ? { clip } : {}) })
  if (deliver) {
    const bytes = execFileSync('cwebp', ['-quiet', '-q', '88', '-o', '-', '--', '-'], {
      input: png,
      maxBuffer: 10 * 1024 * 1024,
    })
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP')
    await writeFile(resolve(images, label + '.webp'), bytes)
    report.images[label + '.webp'] = { bytes: bytes.length, sha256: sha(bytes) }
  } else await writeFile(resolve(images, label + '.png'), png)
}
const toggle = (p, id) => p.locator('[data-toggle="' + id + '"]').click()
const layers = ['widget-focus-dial', 'world-night-atelier']
async function checkHandles(p, repeats) {
  const history = []
  const base = await state(p)
  const workspace = JSON.stringify(base.workspace)
  for (let round = 0; round < 2 + repeats; round++) {
    const sample = {}
    for (const [id, key] of [
      [layers[0], 'withoutDial'],
      [layers[0], 'both'],
      [layers[1], 'withoutAtelier'],
      [layers[1], 'restored'],
    ]) {
      await toggle(p, id)
      await ready(p)
      const observed = await p.evaluate(() => ({
        skin: window.__habitat.stage.skin,
        dial: !!window.__habitat.stage.coords['widget/focus'],
        workspace: JSON.stringify(window.__habitat.workspace),
        gl: window.liveGL,
        draws: window.__habitat.stage.metrics.sceneCalls,
        error: document.querySelector('#scene').getContext('webgl2').getError(),
      }))
      assert.equal(observed.dial, key !== 'withoutDial')
      assert.equal(observed.skin, key === 'withoutAtelier' ? 'jiangnan-study' : 'night-atelier')
      assert.equal(observed.workspace, workspace)
      assert.equal(observed.error, 0)
      sample[key] = observed.gl
      if (key === 'withoutDial') assert.ok(observed.draws < base.stage.metrics.sceneCalls)
    }
    assert.ok(
      sample.withoutDial.Buffer < sample.both.Buffer &&
        sample.withoutDial.Texture < sample.both.Texture,
    )
    if (round >= 2) history.push(sample)
  }
  for (const sample of history.slice(1))
    assert.deepEqual(sample, history[0], 'WebGL handle drift after two warm-up cycles')
  return {
    warmups: 2,
    cycles: history.length,
    toggles: 4 * (history.length + 2),
    live: history[0],
    end: history.at(-1).restored,
  }
}
async function orbit(p, mobile) {
  const before = (await state(p)).stage
  const b = await p.locator('#scene').boundingBox()
  const x = b.x + b.width * 0.46,
    y = b.y + b.height * 0.33
  if (mobile) {
    const cdp = await p.context().newCDPSession(p)
    for (let i = 0; i < 10; i++)
      await cdp.send('Input.dispatchTouchEvent', {
        type: i ? 'touchMove' : 'touchStart',
        touchPoints: [{ x: x + 6 * i, y: y + i }],
      })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await cdp.detach()
  } else {
    await p.mouse.move(x, y)
    await p.mouse.down()
    await p.mouse.move(x + 60, y + 7, { steps: 10 })
    await p.mouse.up()
  }
  await ready(p)
  const after = (await state(p)).stage
  assert.ok(Math.abs(after.yaw - before.yaw) > 0.1)
  assert.ok(after.metrics.frames > before.metrics.frames)
  const shadowUpdates = after.metrics.shadowUpdates - before.metrics.shadowUpdates
  assert.equal(shadowUpdates, 0)
  await p.click('#home')
  await ready(p)
  return { frames: after.metrics.frames - before.metrics.frames, shadowUpdates }
}

/** Existing apps can opt in without editing a declaration or starting a new session. */
async function composeFromInspector(p) {
  const initial = await state(p)
  assert.equal(initial.spec.meta.id, 'personal-study')
  await p.click('#inspect')
  await p.click('#plugins')
  const control = p.locator('[data-toggle="widget-focus-dial"]')
  await control.focus()
  for (const next of ['false', 'true']) {
    await p.keyboard.press('Space')
    assert.equal(await control.getAttribute('aria-checked'), next)
    assert.ok(await control.evaluate((el) => el === document.activeElement))
  }
  await p.click('[data-use="focus-dial"]')
  await ready(p)
  const added = await state(p)
  const dial = added.spec.widgets.find((widget) => widget.type === 'focus-dial')
  assert.ok(added.stage.coords['widget/' + dial.id]?.visible)
  assert.equal(added.revision, initial.revision + 1)
  assert.notDeepEqual(added.workspace, initial.workspace)
  await p.click('[data-use="night-atelier"]')
  await ready(p)
  const switched = await state(p)
  assert.equal(switched.stage.skin, 'night-atelier')
  assert.deepEqual(switched.workspace, added.workspace)
  await p.click('#undo')
  await ready(p)
  assert.deepEqual((await state(p)).archive, initial.archive)
  await p.click('#redo')
  await ready(p)
  assert.deepEqual((await state(p)).archive, added.archive)
  await p.click('#undo')
  await p.click('#plugins')
  await p.click('#hide')
  await ready(p)
  assert.deepEqual((await state(p)).pluginErrors, [])
  report.composition = {
    base: initial.spec.meta.id,
    keyboard: true,
    add: true,
    changeWorld: true,
    undoRedo: true,
  }
}
async function checkReplacedPress(p) {
  const initial = await state(p)
  const position = initial.stage.coords['widget/focus']
  const box = await p.locator('#scene').boundingBox()
  await p.mouse.move(box.x + position.x, box.y + position.y)
  await p.mouse.down()
  const toggle = p.locator('[data-toggle="widget-focus-dial"]')
  for (const value of ['false', 'true']) {
    await toggle.focus()
    await p.keyboard.press('Space')
    await ready(p)
    assert.equal(await toggle.getAttribute('aria-checked'), value)
  }
  await p.mouse.up()
  await ready(p)
  const final = await state(p)
  assert.equal(final.revision, initial.revision, 'the replaced widget still owned the old press')
  assert.deepEqual(final.archive, initial.archive)
}

async function checkClosingPanes(p) {
  for (const index of [0, 1]) {
    const initial = await state(p)
    await p.click('#compare')
    await ready(p)
    await p.click('[data-adopt="' + index + '"]')
    // Sample a real, moving aperture. No synthetic time or direct state writes.
    await p.waitForTimeout(36)
    const target = await p.evaluate((i) => {
      const { stage, revision } = window.__habitat
      const bounds = document.querySelector('#scene').getBoundingClientRect()
      const pane = stage.portals?.panes[i]
      const dial = pane?.coords['widget/focus']
      if (!dial?.visible || stage.portals.phase !== 'closing') return
      return { x: bounds.left + dial.x, y: bounds.top + dial.y, revision }
    }, index)
    assert.ok(target, 'the expanding pane lost its widget')
    await p.mouse.click(target.x, target.y)
    await ready(p)
    const edited = await state(p)
    assert.equal(edited.revision, target.revision + 1, 'the closing pane dropped the click')
    assert.equal(edited.spec.widgets[0].config.minutes, 45)
    await p.click('#undo')
    await p.click('#undo')
    await ready(p)
    assert.deepEqual((await state(p)).archive, initial.archive)
  }
}

async function run(mode) {
  const mobile = mode === 'phone-file'
  const portable = mode !== 'production'
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 1024 }
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport,
    deviceScaleFactor: mobile ? 3 : 1,
    hasTouch: mobile,
    isMobile: mobile,
    offline: portable,
    acceptDownloads: true,
  })
  const p = await context.newPage()
  p.setDefaultTimeout(18000)
  const errors = [],
    requests = { http: 0, models: 0 }
  p.on('pageerror', (error) => errors.push(error.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 300))
  })
  context.on('request', (request) => {
    const u = new URL(request.url())
    if (/^https?:$/.test(u.protocol)) requests.http++
    if (u.pathname.startsWith('/api/') || u.pathname.endsWith('/chat/completions')) requests.models++
  })
  await context.route(/^https?:/, (route) => {
    const u = new URL(route.request().url())
    if (portable || u.origin !== origin || u.pathname.startsWith('/api/')) return route.abort()
    return route.continue()
  })
  await instrumentGL(p)
  await instrumentLifetime(p)
  try {
    await p.goto((portable ? pathToFileURL(file).href : origin + '/habitat.html') + '?diagnostics')
    await ready(p)
    if (!portable) {
      await composeFromInspector(p)
      await p.click('#choose-domain')
      await p.locator('[data-world="focus-desk"]').click()
      await ready(p)
    }
    await p.evaluate(() => document.fonts.ready)
    const start = await state(p),
      m = start.stage.metrics
    assert.equal(start.spec.meta.id, 'focus-desk')
    assert.equal(start.stage.skin, 'night-atelier')
    assert.deepEqual(start.pluginErrors, [])
    assert.equal(start.stage.metrics.camera, 'handheld-real')
    assert.ok(start.stage.coords['widget/focus']?.visible && m.sceneTriangles > 0)
    assert.ok(
      start.plugins.some((p) => p.id === 'world-night-atelier' && p.extensions[0].scale === 'desk'),
    )
    assert.deepEqual(
      new Set(start.plugins.flatMap((p) => p.extensions.map((e) => e.port))),
      new Set([
        'widgets',
        'worlds',
        'models',
        'lenses',
        'actors',
        'importers',
        'physics',
        'navigation',
        'affordances',
      ]),
    )
    if (mode === 'desktop-file') {
      await capture(p, 'night-atelier')
      const box = await p.locator('#scene').boundingBox()
      await p.mouse.move(box.width * 0.44, box.y + box.height * 0.26)
      for (let j = 1; j <= 2; j++) {
        await p.mouse.wheel(0, -210)
        await p.waitForFunction((n) => window.__habitat.stage.zoom > n, 1 + 0.36 * j)
      }
      await ready(p)
      const center = (await state(p)).stage.coords['widget/focus']
      const w = Math.min(box.width, box.height * 1.04),
        h = Math.min(box.height, box.height * 0.81)
      await capture(p, 'focus-dial', {
        x: Math.min(box.width - w, Math.max(0, box.x + center.x - w / 2)),
        y: Math.min(box.y + box.height - h, Math.max(box.y, box.y + center.y - h / 2)),
        width: w,
        height: h,
      })
      await p.click('#home')
      await ready(p)
    }
    const hit = async (rim = false) => {
      const b = await p.locator('#scene').boundingBox(),
        pos = (await state(p)).stage.coords['widget/focus']
      assert.ok(pos.visible)
      const x = b.x + pos.x + (rim ? b.width * 0.054 : 0),
        y = b.y + pos.y
      if (mobile) await p.touchscreen.tap(x, y)
      else await p.mouse.click(x, y)
      await ready(p)
    }
    await hit()
    const shifted = await state(p)
    assert.equal(shifted.spec.widgets[0].config.minutes, 45)
    assert.equal(shifted.environment.weather, 1)
    assert.equal(shifted.revision, start.revision + 1)
    assert.notDeepEqual(shifted.workspace, start.workspace)
    await p.click(mobile ? '#toggle-view' : '#table')
    const panel = p.locator('[data-widget=focus]')
    assert.equal(await panel.locator('output').innerText(), '45:00')
    await panel.locator('[data-action=cycle]').click()
    assert.equal((await state(p)).spec.widgets[0].config.minutes, 15)
    await p.click('#undo')
    assert.deepEqual((await state(p)).workspace, shifted.workspace)
    await p.click('#redo')
    assert.equal(await panel.locator('output').innerText(), '15:00')
    await panel.locator('[data-action=toggle]').click()
    await p.waitForFunction(
      () => document.querySelector('[data-widget=focus] output').textContent !== '15:00',
    )
    const live = await state(p)
    assert.equal(live.environment.lampGlow, 1)
    await panel.locator('[data-action=toggle]').click()
    const paused = (await state(p)).spec.widgets[0].config
    assert.equal(paused.deadline, null)
    assert.ok(paused.remainingMs > 0 && paused.remainingMs < 900000)
    await panel.locator('[data-action=cycle]').click()
    await p.click('#enter')
    await ready(p)
    assert.equal((await state(p)).spec.widgets[0].config.minutes, 25)
    await hit(true)
    assert.equal((await state(p)).environment.lampGlow, 1, '3D rim must start the clock')
    await hit(true)
    assert.equal((await state(p)).environment.lampGlow, 0, '3D rim must stop the clock')
    await p.click('#undo')
    await p.click('#undo')
    await ready(p)
    const reference = await state(p)
    assert.deepEqual(reference.workspace, start.workspace)
    const bytes = Buffer.byteLength(JSON.stringify(reference.workspace))
    const skins = []
    for (let i = 0; i < catalog.skins.length; i++) {
      await p.click('#skin')
      await ready(p)
      const switched = await state(p)
      assert.equal(switched.integrity, bytes)
      assert.equal(JSON.stringify(switched.workspace), JSON.stringify(reference.workspace))
      assert.equal(JSON.stringify(switched.archive), JSON.stringify(reference.archive))
      skins.push(switched.stage.skin)
    }
    assert.deepEqual(skins, [
      'jiangnan-study',
      'modern-studio',
      'coastal-valley',
      'co-built-home',
      'night-atelier',
    ])
    await p.click('#inspect')
    await p.click('#plugins')
    await ready(p)
    assert.equal(await p.locator('[data-plugin]').count(), start.plugins.length)
    const clips = await p.evaluate(
      () =>
        [...document.querySelectorAll('#plugin-list button, #plugin-list, #inspector')].filter(
          (el) =>
            el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth + 1,
        ).length,
    )
    assert.equal(clips, 0)
    if (portable) await capture(p, mobile ? 'phone-plugins' : 'plugins-inspector')
    const handles = await checkHandles(p, mobile ? 3 : 4)
    if (mode === 'desktop-file') await checkReplacedPress(p)
    await toggle(p, 'model-openai-compat')
    assert.equal((await state(p)).plugins.find((p) => p.id === 'model-openai-compat').enabled, false)
    await toggle(p, 'model-openai-compat')
    await p.click('#hide')
    await ready(p)
    const motion = await orbit(p, mobile)
    const quiet = await measureQuiet(p)
    await p.click('#law')
    if (portable) assert.deepEqual(await p.locator('#channel option').allTextContents(), ['离线规则'])
    await p.click('#close')
    if (mode === 'desktop-file') {
      await checkClosingPanes(p)
      report.ownership = { stalePressRejected: true, closingPaneClicks: ['left', 'right'] }
    }
    const final = await state(p)
    assert.deepEqual(final.pluginErrors, [])
    assert.equal(final.bill.calls, 0)
    if (portable) assert.equal(requests.http, 0)
    assert.equal(requests.models, 0)
    assert.deepEqual(errors, [])
    const result = {
      mode,
      viewport,
      deviceScaleFactor: mobile ? 3 : 1,
      dpr: m.dpr,
      sceneCalls: m.sceneCalls,
      sceneTriangles: m.sceneTriangles,
      controls: {
        dialMinutes: [25, 45],
        panelMinutes: [45, 15],
        undoRedo: true,
        elapsedBeforePauseMs: 900000 - paused.remainingMs,
        rimStartStop: true,
      },
      skins,
      workspaceBytes: bytes,
      differentBytes: 0,
      handles,
      orbit: motion,
      idle: quiet,
      requests,
      scriptErrors: errors.length,
    }
    report.checks.push(result)
    console.log('✓', mode, quiet, motion, handles.end)
  } catch (error) {
    console.error(mode, errors)
    await p.screenshot({ path: resolve('test-results', 's0-failure.png') }).catch(() => {})
    throw error
  } finally {
    await context.close()
  }
}
try {
  for (const mode of ['desktop-file', 'phone-file', 'production']) await run(mode)
  await checkModel()
  report.finishedAt = new Date().toISOString()
  const receipt = JSON.stringify(report, null, 2) + '\n'
  if (deliver) await writeFile(resolve(images, 'verified.json'), receipt)
  await writeFile(resolve(output, 'verified.json'), receipt)
  await writeFile(
    resolve(output, 'SHA256SUMS'),
    report.sha256 + '  ' + name + '\n' + sha(receipt) + '  verified.json\n',
  )
} finally {
  await browser.close()
  await server.close()
}

/** A real browser POST to loopback. Never send a model request off this machine. */
async function checkModel() {
  const observed = []
  const mock = createServer(async (request, response) => {
    response.setHeader('Access-Control-Allow-Origin', origin)
    response.setHeader('Access-Control-Allow-Headers', 'authorization,content-type')
    response.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS')
    response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
    if (request.method === 'OPTIONS') {
      response.writeHead(204).end()
      return
    }
    let data = ''
    for await (const chunk of request) data += chunk
    const body = JSON.parse(data)
    observed.push({
      method: request.method,
      path: request.url,
      model: body.model,
      authorized: request.headers.authorization === 'Bearer synthetic-check-only',
    })
    if (body.model === 'timeout') return
    if (body.model === 'malformed') {
      response.end('not json')
      return
    }
    const slot = {
      metric: 'surplus',
      op: body.model === 'wrong' ? '<' : '>',
      threshold: 3000,
      weather: 'sunny',
      fruitDelta: 1,
      fog: false,
      blockNewTasks: false,
    }
    response.setHeader('Content-Type', 'application/json')
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(slot) } }] }))
  })
  await new Promise((resolve, reject) => {
    mock.once('error', reject)
    mock.listen(0, '127.0.0.1', resolve)
  })
  const endpoint = 'http://127.0.0.1:' + mock.address().port
  const p = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 900 } })
  p.setDefaultTimeout(15000)
  const errors = []
  p.on('pageerror', (error) => errors.push(error.message))
  await p.route(/^https?:/, (route) => {
    const url = new URL(route.request().url())
    if ((url.origin === origin && !url.pathname.startsWith('/api/')) || url.origin === endpoint)
      return route.continue()
    errors.push(url.origin + url.pathname)
    return route.abort()
  })
  try {
    await p.goto(origin + '/habitat.html?diagnostics')
    await ready(p)
    const before = await state(p)
    await p.click('#law')
    await p.selectOption('#channel', 'openai-compat')
    const inputs = p.locator('.model-settings input')
    await inputs.nth(0).fill(endpoint + '/v1')
    await inputs.nth(2).fill('synthetic-check-only')
    for (const model of ['wrong', 'malformed', 'timeout', 'valid']) {
      await inputs.nth(1).fill(model)
      await inputs.nth(3).fill(model === 'timeout' ? '180' : '3000')
      await p.click('#test-law')
      if (model !== 'valid') {
        await p.waitForSelector('#panel [role=alert]')
        assert.equal(await p.locator('#accept-law').count(), 0)
        assert.ok(await p.isEnabled('#test-law'))
        assert.equal((await state(p)).status, 'idle')
        assert.deepEqual((await state(p)).archive, before.archive)
      }
    }
    await p.waitForSelector('#accept-law')
    assert.deepEqual(await p.locator('.cases span').allTextContents(), ['不触发', '不触发', '触发'])
    assert.equal((await state(p)).status, 'preview')
    assert.deepEqual((await state(p)).workspace, before.workspace)
    await p.click('#accept-law')
    await ready(p)
    assert.notDeepEqual((await state(p)).archive, before.archive)
    await p.click('#undo')
    await ready(p)
    assert.deepEqual((await state(p)).archive, before.archive)
    await p.waitForFunction(() => !document.querySelector('.model-settings input'))
    await p.click('#export')
    const [download] = await Promise.all([p.waitForEvent('download'), p.click('#share-download')])
    const bytes = await readFile(await download.path())
    assert.equal(bytes.includes('synthetic-check-only'), false)
    assert.equal(bytes.includes(endpoint), false)
    assert.deepEqual(
      observed.map((o) => o.model),
      ['wrong', 'malformed', 'timeout', 'valid'],
    )
    assert.ok(
      observed.every((o) => o.path === '/v1/chat/completions' && o.authorized && o.method === 'POST'),
    )
    assert.deepEqual(errors, [])
    report.model = {
      transport: 'loopback mock',
      requests: observed.length,
      proofCases: 3,
      rejected: ['wrong comparator', 'malformed response', 'timeout'],
      undo: true,
      credentialsExported: false,
    }
    console.log(
      '✓ model preview, hostile response, invalid JSON, timeout, approval, undo, credential-free export',
    )
  } finally {
    await p.close()
    mock.closeAllConnections()
    await new Promise((resolve) => mock.close(resolve))
  }
}
