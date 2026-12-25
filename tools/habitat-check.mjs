/** Run against the production build. No model request unless --device is explicit. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const device = process.argv.includes('--device')
const out = resolve('test-results/habitat')
await mkdir(out, { recursive: true })
const cli = JSON.parse(
  execFileSync(process.execPath, ['tools/habitat-cli-check.mjs'], { encoding: 'utf8' }),
)
const server = await preview({ preview: { port: 0, host: '127.0.0.1' }, logLevel: 'error' })
const origin = 'http://127.0.0.1:' + server.httpServer.address().port
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
const report = {
  time: new Date().toISOString(),
  chrome: browser.version(),
  node: process.version,
  cli,
  render: {},
  offline: [],
  checks: [],
}
const errors = []
const check = (label) => {
  console.log('✓', label)
  report.checks.push(label)
}
const state = (p) => p.evaluate(() => window.__habitat)
const click = (p, id) => p.locator('#' + id).click()
async function ready(p) {
  await p.waitForFunction(
    () =>
      window.__habitat?.stage.metrics.frames > 0 &&
      !window.__habitat.stage.animated &&
      !window.__habitat.stage.metrics.queued,
  )
}
async function open({ mobile = false, file, model = false } = {}) {
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    isMobile: mobile,
    hasTouch: mobile,
    offline: !!file,
  })
  const p = await context.newPage()
  p.setDefaultTimeout(12000)
  const http = [],
    calls = []
  p.on('pageerror', (e) => errors.push(e.stack))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 500))
  })
  context.on('request', (req) => {
    const url = new URL(req.url())
    if (url.protocol.startsWith('http')) http.push(url.href)
    if (url.pathname === '/api/models/author') calls.push(req.postDataJSON())
  })
  await context.route(/^https?:/, (route) => {
    const url = new URL(route.request().url())
    if (file || url.origin !== origin || (url.pathname.startsWith('/api/') && !model)) {
      errors.push('unexpected request ' + url.href)
      return route.abort()
    }
    return route.continue()
  })
  // Independently meter Chrome WebGL submissions, including instanced and shadow draws.
  await p.addInitScript(() => {
    window.draws = 0
    const proto = WebGL2RenderingContext.prototype
    for (const method of [
      'drawArrays',
      'drawElements',
      'drawArraysInstanced',
      'drawElementsInstanced',
      'drawRangeElements',
    ]) {
      const draw = proto[method]
      proto[method] = function (...args) {
        window.draws++
        return draw.apply(this, args)
      }
    }
  })
  await p.goto((file ? pathToFileURL(resolve(file)).href : origin + '/habitat.html') + '?diagnostics')
  await ready(p)
  assert.ok(await p.evaluate(() => window.draws > 0))
  return { p, context, http, calls }
}
async function shot(p, name) {
  await p.mouse.move(1, 1)
  await p.evaluate(() => document.fonts.ready)
  const layout = await p.evaluate(() => {
    const issues = []
    if (document.documentElement.scrollWidth > innerWidth) issues.push('document')
    for (const el of document.querySelectorAll(
      'button,h1,h2,h3,#numbers,.row,footer,dialog,aside,header',
    )) {
      const box = el.getBoundingClientRect()
      if (!box.width) continue
      if (box.left < -0.5 || box.right > innerWidth + 0.5 || el.scrollWidth > el.clientWidth + 1)
        issues.push(el.id || el.textContent.slice(0, 32))
    }
    return issues
  })
  assert.deepEqual(layout, [], name + ' clipped a control: ' + layout.join(', '))
  await p.screenshot({ path: resolve(out, name + '.png') })
}
async function point(p, key) {
  const pos = (await state(p)).stage.coords[key]
  assert.ok(pos?.visible, key + ' must be visible')
  const rect = await p.locator('#scene').boundingBox()
  return { x: rect.x + pos.x, y: rect.y + pos.y }
}
async function touch(p, key, mobile = false) {
  await ready(p)
  const c = await point(p, key)
  if (mobile) await p.touchscreen.tap(c.x, c.y)
  else await p.mouse.click(c.x, c.y)
  await ready(p)
}
async function drag(p, from, to) {
  await ready(p)
  const a = await point(p, from),
    b = await point(p, to)
  await p.mouse.move(a.x, a.y)
  await p.mouse.down()
  await p.mouse.move(b.x, b.y, { steps: 14 })
  await p.mouse.up()
  await ready(p)
}
async function measure(p, name) {
  await ready(p)
  const before = await p.evaluate(() => ({
    time: performance.now(),
    draws: window.draws,
    stage: window.__habitat.stage,
  }))
  // No polling inside the quiet interval.
  await p.waitForTimeout(1030)
  const after = await p.evaluate(() => ({
    time: performance.now(),
    draws: window.draws,
    stage: window.__habitat.stage,
  }))
  const { stage } = after,
    m = stage.metrics
  assert.ok(!m.queued && m.idleRedraws === 0)
  assert.equal(m.frames - before.stage.metrics.frames, 0)
  assert.equal(after.draws - before.draws, 0)
  assert.ok(
    stage.settledMs >= 0 && stage.settledMs <= 1200,
    name + ' settled in ' + stage.settledMs + ' ms',
  )
  assert.equal(m.probes, 1)
  await shot(p, name)
  const box = await p.locator('#scene').boundingBox(),
    x = box.width * 0.44,
    y = box.y + box.height * 0.25
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x + 44, y + 6, { steps: 10 })
  await p.mouse.up()
  await p.mouse.wheel(0, -40)
  await p.waitForFunction(
    () => window.__habitat.stage.zoom > 1 && !window.__habitat.stage.metrics.queued,
  )
  const orbit = (await state(p)).stage
  assert.ok(Math.abs(orbit.yaw) > 0.1 && orbit.metrics.frames > m.frames)
  assert.equal(orbit.metrics.shadowUpdates - m.shadowUpdates, 0)
  assert.equal(orbit.metrics.drawCalls, orbit.metrics.totalCalls)
  await click(p, 'home')
  await ready(p)
  const head = await p.evaluate(() => window.draws)
  await click(p, 'home')
  await ready(p)
  const still = (await state(p)).stage.metrics
  assert.equal((await p.evaluate(() => window.draws)) - head, still.drawCalls)
  assert.ok(still.drawCalls <= 25 && still.drawCalls > 0 && still.triangles > 0)
  assert.equal(still.shadowUpdates, m.shadowUpdates)
  report.render[name] = {
    browser: p.viewportSize(),
    canvas: still.viewport,
    dpr: still.dpr,
    renderer: m.renderer,
    drawCalls: still.drawCalls,
    triangles: still.triangles,
    transitionMs: stage.settledMs,
    quietMs: after.time - before.time,
    idleFrames: m.frames - before.stage.metrics.frames,
    idleGpuDraws: after.draws - before.draws,
    idleRedraws: m.idleRedraws,
    orbitFrames: orbit.metrics.frames - m.frames,
    orbitShadowUpdates: orbit.metrics.shadowUpdates - m.shadowUpdates,
    lastTransitionFrameCalls: m.totalCalls,
    lastTransitionShadowDraws: m.shadowDraws,
  }
  check(name + ' settled, idle and orbit')
}
async function prepareLaw(p, useModel = false) {
  const before = await state(p)
  await click(p, 'law')
  if (useModel) await p.selectOption('#channel', 'device')
  await p.fill('#prompt', '月结余超过 3000 时，窗外雨停天晴，院里柿子树多结一颗果子')
  await click(p, 'test-law')
  await p.waitForSelector('#accept-law,#panel [role=alert]', { timeout: 95000 })
  assert.equal(await p.locator('#panel [role=alert]').count(), 0, await p.locator('#panel').innerText())
  const draft = await state(p)
  assert.equal(draft.status, 'preview')
  assert.deepEqual(draft.archive, before.archive)
  assert.deepEqual(await p.locator('.cases span').allTextContents(), ['不触发', '不触发', '触发'])
  assert.deepEqual(await p.locator('.cases strong').allTextContents(), ['¥2,700', '¥3,000', '¥3,300'])
  assert.match(await p.innerText('#proof code'), /surplus > 3000.*weather = 1.*fruitCount \+= 1/)
  if (useModel) assert.ok(draft.last.usage.input > 0 && draft.last.usage.output > 0)
  else assert.equal(draft.bill.calls, 0)
  if (useModel) await shot(p, 'apple')
  await click(p, 'accept-law')
  await ready(p)
  const final = await state(p)
  assert.equal(final.status, 'idle')
  assert.equal(final.spec.envBindings.length, before.spec.envBindings.length + 2)
  return draft.last
}
async function save(p, name) {
  const downloaded = p.waitForEvent('download', { timeout: 20000 })
  await click(p, 'export')
  const file = resolve(out, name + '.html')
  await (await downloaded).saveAs(file)
  return file
}
async function tables(p) {
  await click(p, 'table')
  const base = await state(p)
  const bill = p.locator('#ledger-table tr[data-id=rent] input[type=number]')
  await bill.fill('3199.95')
  await bill.press('Enter')
  assert.equal((await state(p)).facts.spent, 11399.95)
  await click(p, 'undo')
  await p.getByRole('button', { name: '添加待办' }).click()
  assert.equal((await state(p)).facts.pending, 5)
  await p.getByLabel('删除待办5').click()
  assert.equal((await state(p)).facts.pending, 4)
  await click(p, 'import')
  const csv = p.getByLabel('粘贴 CSV 或表格')
  await csv.fill('名称,金额\n坏账,0.001')
  await p.getByText('替换表格', { exact: true }).click()
  assert.match(await p.innerText('#panel [role=alert]'), /金额/)
  assert.deepEqual((await state(p)).archive, base.archive)
  await csv.fill('名称,金额,类别,计入\n车票,120.50,出行,是\n餐食,50,食品,否')
  await p.getByText('替换表格', { exact: true }).click()
  assert.equal((await state(p)).facts.spent, 120.5)
  await click(p, 'undo')
  await click(p, 'import')
  await p.getByLabel('导入内容').selectOption('tasks')
  await p.locator('#panel input[type=file]').setInputFiles({
    name: 'tasks.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('名称,紧急度,标签,完成\n装订,3,印刷|书,是'),
  })
  await p.waitForFunction(() => document.querySelector('#panel textarea').value.includes('装订'))
  await p.getByText('替换表格', { exact: true }).click()
  assert.equal((await state(p)).facts.completed, 1)
  assert.deepEqual((await state(p)).spec.tasks[0].tags, ['印刷', '书'])
  await click(p, 'undo')
  await p.locator('#ledger-table [data-id=camera] input[type=checkbox]').uncheck()
  assert.equal((await state(p)).facts.spent, 4600)
  await shot(p, 'table')
  await click(p, 'enter')
  await ready(p)
  assert.ok((await state(p)).stage.tilt > 0)
  check(
    'direct edits, add/delete, pasted ledger, rejected bad cents, imported tasks, undo and materialize',
  )
}
async function desktop() {
  const { p, context, calls } = await open()
  report.gpu = await p.evaluate(() => {
    const gl = document.querySelector('#scene').getContext('webgl2'),
      ext = gl.getExtension('WEBGL_debug_renderer_info')
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unavailable'
  })
  await tables(p)
  await drag(p, 'entry/camera', 'pan')
  const wet = await state(p)
  assert.equal(wet.facts.over, 3400)
  assert.ok(wet.stage.tilt < 0)
  assert.ok(wet.stage.guide.live && wet.stage.guide.name === '林岚')
  assert.match(wet.line, /3400.*相机/)
  await measure(p, 'rain')
  await touch(p, 'task/edit')
  assert.ok((await state(p)).spec.tasks[0].done)
  assert.ok((await state(p)).stage.coords['task/edit'].y < wet.stage.coords['task/edit'].y)
  await click(p, 'undo')
  assert.equal((await state(p)).facts.completed, 0)
  await click(p, 'redo')
  assert.equal((await state(p)).facts.completed, 1)
  await click(p, 'table')
  assert.ok(await p.locator('#tasks-table [data-id=edit] input[type=checkbox]').isChecked())
  assert.ok(await p.locator('#ledger-table [data-id=camera] input[type=checkbox]').isChecked())
  await click(p, 'undo')
  await click(p, 'enter')
  await ready(p)
  check('tray drag, warning, guide line, shelve, undo/redo, 3D to table')
  await touch(p, 'player')
  await p.waitForFunction(() => window.__habitat.audio.contextState === 'running')
  assert.equal((await state(p)).audio.scene.rain, 1)
  report.rule = await prepareLaw(p)
  await drag(p, 'entry/camera', 'desk')
  const sun = await state(p)
  assert.equal(sun.facts.surplus, 7400)
  assert.equal(sun.stage.frame.weather, 1)
  assert.equal(sun.stage.frame.fruitCount, 1)
  assert.ok(sun.stage.tilt > 0)
  assert.equal(sun.audio.scene.birds, 1)
  assert.equal(sun.audio.scene.rain, 0)
  assert.match(sun.line, /柿子/)
  await measure(p, 'sun')
  await click(p, 'audio')
  await p.waitForFunction(() => window.__habitat.audio.contextState === 'suspended')
  await click(p, 'undo')
  await click(p, 'undo')
  assert.equal((await state(p)).spec.envBindings.length, 2)
  await touch(p, 'entry/camera')
  assert.equal((await state(p)).stage.frame.weather, 0)
  await click(p, 'undo')
  await ready(p)
  report.ruleRepeat = await prepareLaw(p)
  check('verified local law, rollback, phonograph and audio suspension')
  const base = await state(p)
  await click(p, 'compare')
  assert.deepEqual(
    (await state(p)).futures.map((f) => [f.surplus, f.weather, f.fruitCount]),
    [
      [600, 0, 0],
      [7400, 1, 1],
    ],
  )
  const choose = (i) => p.locator('#choices button').nth(i).click()
  await choose(1)
  await ready(p)
  assert.equal((await state(p)).stage.frame.weather, 1)
  await touch(p, 'task/edit')
  await choose(0)
  await ready(p)
  assert.equal((await state(p)).facts.completed, 0)
  assert.equal((await state(p)).stage.frame.weather, 0)
  assert.deepEqual((await state(p)).reality, base.archive)
  await choose(1)
  await ready(p)
  assert.equal((await state(p)).facts.completed, 1)
  await shot(p, 'futures')
  await click(p, 'live')
  const reality = await state(p)
  assert.equal(reality.facts.completed, 1)
  assert.equal(reality.facts.spent, 4600)
  await click(p, 'undo')
  assert.deepEqual((await state(p)).archive, base.archive)
  await click(p, 'redo')
  assert.deepEqual((await state(p)).archive, reality.archive)
  await click(p, 'undo')
  await ready(p)
  await touch(p, 'entry/camera')
  check('two editable isolated futures and atomic adoption, undo and redo')
  const jp = await state(p)
  await click(p, 'skin')
  await ready(p)
  const modern = await state(p)
  assert.equal(modern.stage.skin, 'modern-studio')
  assert.deepEqual(modern.archive, jp.archive)
  assert.deepEqual(modern.workspace, jp.workspace)
  assert.equal(modern.integrity, Buffer.byteLength(JSON.stringify(jp.workspace)))
  report.skin = { workspaceBytes: modern.integrity, changedBytes: 0 }
  await measure(p, 'modern')
  await click(p, 'undo')
  assert.equal((await state(p)).facts.over, 3400)
  await click(p, 'redo')
  assert.deepEqual((await state(p)).archive, jp.archive)
  await ready(p)
  await click(p, 'inspect')
  const editor = p.locator('#source'),
    original = await editor.inputValue()
  assert.ok(original.split('\n').length < 100)
  const edited = original.replace('"budget": 8000', '"budget": 6000')
  await editor.fill(edited)
  await click(p, 'example')
  await click(p, 'example')
  assert.equal(await editor.inputValue(), edited)
  await click(p, 'preview')
  const editing = await state(p)
  assert.equal(editing.facts.budget, 8000)
  assert.equal(editing.shown.meta.budget, 6000)
  await click(p, 'adopt')
  assert.equal((await state(p)).facts.budget, 6000)
  await click(p, 'undo')
  assert.deepEqual((await state(p)).archive, jp.archive)
  await editor.fill(edited)
  await touch(p, 'task/cover')
  await click(p, 'preview')
  assert.match(await p.innerText('#changes'), /最新声明/)
  assert.equal((await state(p)).status, 'idle')
  await click(p, 'revert')
  await click(p, 'undo')
  assert.deepEqual((await state(p)).archive, jp.archive)
  await click(p, 'example')
  await ready(p)
  const other = await state(p)
  assert.equal(other.spec.meta.id, 'studio-ops')
  assert.equal(other.facts.budget, 50000)
  assert.ok((await editor.inputValue()).split('\n').length < 100)
  await touch(p, 'entry/rig')
  assert.equal((await state(p)).facts.spent, 33300)
  await p.waitForTimeout(1030)
  await shot(p, 'inspector')
  await click(p, 'domain')
  await click(p, 'hide')
  await ready(p)
  assert.deepEqual((await state(p)).archive, jp.archive)
  check('skin invariance, preserved history, live source preview, second domain and return')
  await touch(p, 'entry/camera')
  await touch(p, 'task/cover')
  const file = await save(p, 'habitat')
  const exported = await state(p)
  report.exportBytes = (await stat(file)).size
  assert.ok(report.exportBytes <= 8_000_000)
  assert.deepEqual(calls, [])
  await context.close()
  return { file, exported }
}
async function offline(file, expected) {
  const { p, context, http, calls } = await open({ file })
  const prior = await state(p)
  assert.equal(prior.stage.skin, 'modern-studio')
  assert.equal(prior.facts.over, 3400)
  if (expected) {
    assert.deepEqual(prior.archive, expected.archive)
    assert.deepEqual(prior.workspace, expected.workspace)
    assert.equal(prior.facts.completed, 1)
  }
  await click(p, 'skin')
  await ready(p)
  await drag(p, 'entry/camera', 'desk')
  const changed = await state(p)
  assert.equal(changed.facts.surplus, 7400)
  if (expected) {
    assert.equal(changed.stage.frame.weather, 1)
    assert.equal(changed.stage.frame.fruitCount, 1)
  }
  await click(p, 'undo')
  assert.deepEqual((await state(p)).archive, prior.archive)
  await click(p, 'redo')
  assert.deepEqual((await state(p)).archive, changed.archive)
  await click(p, 'law')
  assert.equal(await p.locator('#channel option').count(), 1)
  await click(p, 'close')
  if (expected) {
    const copy = await save(p, 'repacked')
    const html = await readFile(copy, 'utf8')
    assert.ok(html.includes('id="forma-world-resources"'))
    assert.deepEqual(JSON.parse(html.match(/id="portable">([^<]+)</)[1]).app, changed.archive)
  } else {
    await prepareLaw(p)
    assert.equal((await state(p)).environment.weather, 1)
  }
  assert.deepEqual(http, [])
  assert.deepEqual(calls, [])
  report.offline.push({
    source: expected ? 'browser' : 'cli',
    bytes: (await stat(file)).size,
    http: http.length,
    model: calls.length,
  })
  await context.close()
  check('offline ' + (expected ? 'browser export' : 'CLI export') + ' under file://')
}
async function phone() {
  const { p, context } = await open({ mobile: true })
  await click(p, 'toggle-view')
  await shot(p, 'phone-table')
  await click(p, 'enter')
  await ready(p)
  await prepareLaw(p)
  await touch(p, 'entry/camera', true)
  assert.equal((await state(p)).environment.weather, 1)
  await measure(p, 'phone')
  await click(p, 'inspect')
  await ready(p)
  await p.waitForFunction(() => document.querySelector('#idle').textContent === '0')
  await shot(p, 'phone-inspector')
  await context.close()
}
async function apple() {
  const { p, context, calls } = await open({ model: true })
  report.apple = await prepareLaw(p, true)
  await touch(p, 'entry/camera')
  assert.equal((await state(p)).stage.frame.fruitCount, 1)
  await touch(p, 'entry/camera')
  assert.equal((await state(p)).stage.frame.weather, 0)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].mode, 'environment')
  assert.equal((await state(p)).bill.calls, 1)
  await context.close()
  check('one real Apple request, verified examples, subsequent interactions local')
}
try {
  const { file, exported } = await desktop()
  await offline(file, exported)
  await offline(cli.offlineHtml)
  await phone()
  if (device) await apple()
  assert.deepEqual(errors, [])
  const json = JSON.stringify(report, null, 2) + '\n'
  await writeFile(resolve(out, 'results.json'), json)
  console.log(json)
} catch (e) {
  console.error(errors)
  for (const ctx of browser.contexts())
    for (const p of ctx.pages())
      await p.screenshot({ path: resolve(out, 'failure.png') }).catch(() => {})
  throw e
} finally {
  await browser.close()
  await server.close()
}
