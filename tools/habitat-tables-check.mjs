/** Exercise the shipped DOM, domain sessions, file packer and Chromium WebGL.
 * Run after npm run build. Never send table text or prompts to a provider. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { waitForHabitat as ready, instrumentGL } from './habitat-gpu-check.mjs'

const out = resolve('test-results/habitat-tables')
await mkdir(out, { recursive: true })
const server = await preview({ preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
const origin = 'http://127.0.0.1:' + server.httpServer.address().port
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const report = {
  time: new Date().toISOString(),
  chrome: browser.version(),
  node: process.version,
  examples: {},
  files: [],
  imports: [],
  checks: [],
  errors: [],
}
const csv =
  '观测目标,波段,积分时长(min),处理状态,优先级\n"M42, 核心",Ha,32.1,blocked,P0\nM81,OIII,50.35,open,P2\nM31,Ha,13.25,done,P1'
const tsv =
  '区域\t托盘\t余量(升)\t校验\n东仓\t玫瑰萃取\t3.75\topen\n北仓\t甜橙\t1.25\topen\n东仓\t雪松\t2\tblocked'
const state = (p) => p.evaluate(() => window.__habitat)
const click = (p, id) => p.locator('#' + id).click()
const check = (s) => {
  report.checks.push(s)
  console.log('✓', s)
}
async function open(file, phone = false) {
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    isMobile: phone,
    hasTouch: phone,
    deviceScaleFactor: phone ? 3 : 1,
    offline: !!file,
  })
  const p = await context.newPage()
  p.setDefaultTimeout(15000)
  const requests = { http: 0, models: 0 }
  p.on('pageerror', (e) => report.errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') report.errors.push(m.text().slice(0, 500))
  })
  context.on('request', (q) => {
    const u = new URL(q.url())
    if (u.protocol.startsWith('http')) requests.http++
    if (u.pathname.startsWith('/api/')) requests.models++
  })
  await context.route(/^https?:/, (route) => {
    const u = new URL(route.request().url())
    if (file || u.origin !== origin || u.pathname.startsWith('/api/')) {
      report.errors.push('Unexpected network request ' + u.pathname)
      return route.abort()
    }
    return route.continue()
  })
  await instrumentGL(p)
  await p.goto((file ? pathToFileURL(file).href : origin + '/habitat.html') + '?diagnostics')
  await ready(p)
  return { p, context, requests }
}
async function shot(p, name) {
  await p.evaluate(() => document.fonts.ready)
  const problems = await p.evaluate(() => {
    const nodes = document.querySelectorAll(
      'button, header, footer, aside, dialog, .samples, #shape-preview, #numbers, h1, h2, .package-info',
    )
    return [...nodes].flatMap((e) => {
      const r = e.getBoundingClientRect()
      return r.width && (r.x < -0.5 || r.right > innerWidth + 0.5 || e.scrollWidth > e.clientWidth + 1)
        ? [e.id || e.textContent.slice(0, 30)]
        : []
    })
  })
  await p.screenshot({ path: resolve(out, name + '.png'), scale: 'css' })
  assert.deepEqual(problems, [], name + ' clips ' + problems)
}
async function tap(p, key) {
  await ready(p)
  const loc = (await state(p)).stage.coords[key]
  assert.ok(loc?.visible, key)
  const box = await p.locator('#scene').boundingBox()
  if (await p.evaluate(() => navigator.maxTouchPoints > 0))
    await p.touchscreen.tap(box.x + loc.x, box.y + loc.y)
  else await p.mouse.click(box.x + loc.x, box.y + loc.y)
  await ready(p)
}
async function inspect(p) {
  if (await p.isHidden('#inspector')) await click(p, 'inspect')
  await p.waitForSelector('#estimate[data-bytes]')
  await ready(p)
  const text = await p.inputValue('#source')
  assert.equal(await p.innerText('#lines'), text.split('\n').length + ' 行')
  assert.deepEqual(JSON.parse(text), (await state(p)).spec)
  return Number(await p.getAttribute('#estimate', 'data-bytes'))
}
async function pack(p, name) {
  const estimate = await inspect(p)
  const [download] = await Promise.all([p.waitForEvent('download'), click(p, 'pack')])
  const filename = resolve(out, name + '.html')
  await download.saveAs(filename)
  const bytes = await readFile(filename)
  assert.equal(estimate, bytes.length, 'predicted and actual output bytes')
  const before = await state(p)
  assert.equal(before.bill.calls, 0)
  const rec = {
    name,
    bytes: bytes.length,
    estimate,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    domain: before.spec.meta.id,
    skin: before.stage.skin,
    unit: before.spec.meta.measure?.unit ?? '¥',
    spent: before.facts.spent,
  }
  await click(p, 'hide')
  const replay = await open(filename)
  const after = await state(replay.p)
  assert.deepEqual(after.archive, before.archive)
  assert.deepEqual(after.workspace, before.workspace)
  assert.equal(after.stage.skin, rec.skin)
  assert.equal(after.stage.metrics.camera, before.stage.metrics.camera)
  const focus =
    after.spec.ledger.find((r) => r.id === after.spec.portals[0]?.ledgerId) ?? after.spec.ledger.at(-1)
  if (focus) {
    await tap(replay.p, 'entry/' + focus.id)
    const live = await state(replay.p)
    assert.equal(live.spec.ledger.find((t) => t.id === focus.id).included, !focus.included)
    if (name === 'Sprint-Board' || name === 'With-Rule') {
      assert.equal(live.environment.weather, 1)
      assert.equal(live.environment.lampGlow, 0)
      if (name === 'With-Rule') assert.equal(live.environment.fruitCount, 1)
    }
    await click(replay.p, 'undo')
    assert.deepEqual((await state(replay.p)).archive, after.archive)
  }
  await click(replay.p, 'skin')
  await ready(replay.p)
  assert.deepEqual((await state(replay.p)).archive, after.archive)
  assert.notEqual((await state(replay.p)).stage.skin, rec.skin)
  await click(replay.p, 'law')
  assert.equal(await replay.p.locator('#channel option').count(), 1)
  await click(replay.p, 'close')
  assert.equal((await state(replay.p)).bill.calls, 0)
  assert.deepEqual(replay.requests, { http: 0, models: 0 })
  report.files.push({ ...rec, ...replay.requests })
  await replay.context.close()
  check(name + ' export, byte estimate, offline workspace, tap, undo and skin')
}
async function law(p) {
  await click(p, 'law')
  await click(p, 'test-law')
  await p.waitForSelector('#accept-law,#panel [role="alert"]')
  assert.equal(await p.locator('#accept-law').count(), 1, await p.innerText('#panel'))
  assert.equal(await p.locator('.cases > div').count(), 3)
  await click(p, 'accept-law')
  await ready(p)
}
async function examples() {
  const { p, context, requests } = await open()
  await inspect(p)
  const initial = (await state(p)).archive
  for (const [id, name, expected] of [
    ['domain', 'personal-study', 11400],
    ['sprint', 'sprint-board', 25],
    ['cafe', 'cafe-day', 1790],
    ['example', 'studio-ops', 55800],
  ]) {
    await click(p, id)
    await ready(p)
    const v = await state(p)
    assert.equal(v.spec.meta.id, name)
    assert.equal(v.facts.spent, expected)
    const bytes = await inspect(p)
    const lines = (await p.inputValue('#source')).split('\n').length
    assert.ok(lines <= 45)
    report.examples[name] = {
      lines,
      bytes,
      spent: v.facts.spent,
      budget: v.facts.budget,
      over: v.facts.over,
      unit: v.spec.meta.measure?.unit ?? '¥',
    }
    if (id === 'sprint') {
      assert.doesNotMatch(await p.innerText('#numbers'), /¥|预算|支出/)
      await p.waitForFunction(() => document.querySelector('#idle').textContent === '0')
      await shot(p, 'sprint-inspector')
      await pack(p, 'Sprint-Board')
      await ready(p)
      await shot(p, 'sprint')
      await tap(p, 'entry/report')
      const light = await state(p)
      assert.equal(light.facts.spent, 17)
      assert.equal(light.environment.weather, 1)
      assert.ok(light.stage.tilt * v.stage.tilt < 0)
      await tap(p, 'task/api')
      assert.equal((await state(p)).facts.pending, 2)
      await click(p, 'undo')
      await click(p, 'undo')
      await ready(p)
      assert.deepEqual((await state(p)).archive, v.archive)
      await law(p)
      assert.equal((await state(p)).environment.deskFog, 1)
      await click(p, 'undo')
      await inspect(p)
    }
    if (id === 'cafe') {
      await click(p, 'hide')
      await ready(p)
      await shot(p, 'cafe')
      await tap(p, 'entry/special')
      assert.equal((await state(p)).facts.surplus, 860)
      await tap(p, 'task/order_beans')
      assert.equal((await state(p)).facts.pending, 2)
      await click(p, 'table')
      assert.match(await p.innerText('#summary'), /当日营收/)
      await shot(p, 'cafe-table')
      await click(p, 'enter')
      await inspect(p)
    }
  }
  await click(p, 'domain')
  await click(p, 'hide')
  await ready(p)
  assert.deepEqual((await state(p)).archive, initial)
  await law(p)
  await pack(p, 'With-Rule')
  await click(p, 'choose-domain')
  await p.locator('[data-world="cafe-day"]').click()
  assert.equal((await state(p)).facts.surplus, 860)
  assert.equal(requests.models, 0)
  await context.close()
  check('all four declarations, independent histories, warnings and environment bindings')
}
async function paste(p, text) {
  await p.evaluate((data) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', data)
    document.body.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    )
  }, text)
}
async function drop(p, text) {
  await p.evaluate((data) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File([data], 'unknown.tsv', { type: 'text/tab-separated-values' }))
    document
      .querySelector('#scene')
      .dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
  }, text)
}
async function tables(phone) {
  const { p, context, requests } = await open(undefined, phone)
  const before = await state(p)
  const name = phone ? 'phone-tsv' : 'desktop-csv'
  await click(p, 'shape-open')
  await p.waitForSelector('#shape-source', { state: 'visible', timeout: 30_000 })
  assert.ok(await p.isVisible('#shape-source'))
  await click(p, 'close')
  await click(p, phone ? 'toggle-view' : 'table')
  await shot(p, name + '-table')
  await click(p, 'shape')
  await p.fill('#shape-source', '名称,金额\n坏值,0.001')
  assert.equal(await p.isDisabled('#shape-confirm'), true)
  assert.match(await p.innerText('#shape-error'), /小数/)
  await p.fill('#shape-source', phone ? tsv : csv)
  await p.fill('#shape-threshold', '0')
  assert.ok(await p.isDisabled('#shape-confirm'))
  await click(p, 'close')
  await click(p, 'enter')
  await ready(p)
  assert.deepEqual((await state(p)).archive, before.archive)
  if (phone) {
    await drop(p, tsv)
    await p.waitForSelector('#shape-confirm:enabled')
    assert.equal(await p.inputValue('#shape-source'), tsv)
    await click(p, 'shape-confirm')
    await ready(p)
    assert.equal((await state(p)).facts.spent, 7)
    await click(p, 'undo')
    await ready(p)
    assert.deepEqual((await state(p)).archive, before.archive)
    await click(p, 'choose-domain')
    // Optional studios precede the built-ins. After undo the imported fork has
    // the same world ID as its source, but only the fork is active.
    await p.locator(`.domain-list [data-world="${before.spec.meta.id}"][aria-pressed="false"]`).click()
    await ready(p)
    const restored = await state(p)
    assert.equal(restored.domain, before.domain)
    assert.equal(restored.revision, before.revision)
    assert.deepEqual(restored.archive, before.archive)
    check('file drop, auto threshold, undo, return to the exact original session')
  } else {
    await click(p, 'choose-domain')
    await p.getByText('拖入或粘贴新表格', { exact: true }).click()
    await p
      .locator('#shape-file')
      .setInputFiles({ name: 'damaged.csv', mimeType: 'text/csv', buffer: Buffer.from([0xfe, 0x80]) })
    await p.waitForFunction(() => document.querySelector('#shape-error')?.textContent.includes('UTF-8'))
    assert.ok(await p.isDisabled('#shape-confirm'))
    // A late file read must not overwrite a later paste in the same dialog.
    await p.evaluate(() => {
      const input = document.querySelector('#shape-file'),
        file = new File(['old'], 'old.csv')
      const dt = new DataTransfer()
      dt.items.add(file)
      input.files = dt.files
      Object.defineProperty(input.files[0], 'arrayBuffer', {
        value: () =>
          new Promise((resolve) => {
            window.finishOld = () => resolve(new TextEncoder().encode('名称,金额\n迟到,499').buffer)
          }),
      })
      input.dispatchEvent(new Event('change'))
    })
    await p.fill('#shape-source', csv)
    await p.evaluate(() => window.finishOld())
    assert.equal(await p.inputValue('#shape-source'), csv)
    await p.selectOption('#shape-statusColumn', 'none')
    assert.match(await p.innerText('#shape-preview'), /95.7 min/)
    await click(p, 'close')
    check('strict UTF-8, stale file callback and editable mapping')
  }
  await paste(p, phone ? tsv : csv)
  await p.waitForSelector('#shape-confirm:enabled')
  await p.fill('#shape-threshold', phone ? '6.5' : '80')
  await shot(p, name + '-preview')
  const confirmation = await p.locator('#shape-confirm').boundingBox()
  assert.ok(confirmation.y >= 0 && confirmation.y + confirmation.height <= p.viewportSize().height)

  assert.deepEqual((await state(p)).archive, before.archive)
  assert.equal((await state(p)).revision, before.revision)
  await click(p, 'shape-confirm')
  await ready(p)
  const adopted = await state(p)
  assert.equal(adopted.mode, 'space')
  assert.equal(adopted.facts.spent, phone ? 7 : 82.45)
  assert.equal(adopted.facts.over, phone ? 0.5 : 2.45)
  assert.equal(adopted.facts.pending, 1)
  assert.equal(adopted.spec.ledger[0].category, phone ? '东仓' : 'Ha')
  assert.equal(adopted.spec.meta.measure.unit, phone ? '升' : 'min')
  assert.equal(adopted.environment.lampGlow, 1)
  assert.equal(adopted.bill.calls, 0)
  assert.equal(adopted.stage.metrics.dpr, phone ? 2 : 1)
  assert.ok(adopted.stage.metrics.sceneCalls > 0)
  assert.doesNotMatch(await p.innerText('#numbers'), /¥|支出/)
  await shot(p, name + '-space')
  await click(p, 'undo')
  await ready(p)
  assert.deepEqual((await state(p)).archive, before.archive)
  assert.deepEqual((await state(p)).workspace, before.workspace)
  await click(p, 'redo')
  assert.deepEqual((await state(p)).archive, adopted.archive)
  await inspect(p)
  const editor = p.locator('#source')
  const edited = JSON.parse(await editor.inputValue())
  edited.meta.skin = 'modern-studio'
  edited.meta.camera = 'cinema'
  edited.envBindings[1].value = '0.35'
  await editor.fill(JSON.stringify(edited, null, 2))
  await click(p, 'preview')
  await ready(p)
  const proposed = await state(p)
  assert.equal(proposed.stage.skin, 'modern-studio')
  assert.equal(proposed.stage.metrics.camera, 'cinema')
  assert.equal(proposed.stage.frame.lampGlow, 0.35)
  assert.deepEqual(proposed.archive, adopted.archive)
  assert.ok(await p.isDisabled('#pack'))
  await click(p, 'adopt')
  await ready(p)
  assert.equal((await state(p)).environment.lampGlow, 0.35)
  await click(p, 'undo')
  await click(p, 'hide')
  await ready(p)
  assert.deepEqual((await state(p)).archive, adopted.archive)
  await law(p)
  const withRule = await state(p)
  assert.equal(withRule.environment.deskFog, 1)
  await click(p, 'skin')
  await ready(p)
  const swapped = await state(p)
  assert.deepEqual(swapped.workspace, withRule.workspace)
  assert.notEqual(swapped.stage.skin, adopted.stage.skin)
  await pack(p, name)
  report.imports.push({
    name,
    unit: adopted.spec.meta.measure.unit,
    totals: adopted.facts,
    drawCalls: adopted.stage.metrics.sceneCalls,
    requests: requests.models,
  })
  assert.equal(requests.models, 0)
  await context.close()
  check(name + ' preview, malformed inputs, one undo, redo, mapping, rules and skin')
}
try {
  await examples()
  await tables(false)
  await tables(true)
  assert.deepEqual(report.errors, [])
  await writeFile(resolve(out, 'tables.json'), JSON.stringify(report, null, 2) + '\n')
} catch (error) {
  for (const c of browser.contexts())
    for (const p of c.pages()) {
      console.error(
        await p
          .locator('body')
          .innerText()
          .catch(() => ''),
        report.errors,
      )
      await p.screenshot({ path: resolve(out, 'failure.png') }).catch(() => {})
    }
  throw error
} finally {
  await browser.close()
  await server.close()
}
