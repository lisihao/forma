/** Default: replay the published synthetic outputs without using a model.
 * --device: one live run of the public development brief, no intercepted reply.
 * --record additionally captures the local demo and tries a second, outdoor site. */
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { prepareStackPrompt, stackReceiptSchema } from '../src/composer/stack-plan.ts'
import { openStackScript } from '../src/spatial/stacks.ts'

const device = process.argv.includes('--device'),
  record = process.argv.includes('--record')
if ((record && !device) || process.argv.slice(2).some((a) => !['--record', '--device'].includes(a)))
  throw Error('Use [--device [--record]]')
const base = new URL(process.env.FORMA_URL || 'http://127.0.0.1:5350')
if (base.hostname !== '127.0.0.1' || base.protocol !== 'http:' || base.username || base.password)
  throw Error('需要本机服务')
const out = process.env.FORMA_OUT || (device ? 'test-results/field-local' : 'test-results/field-replay')
await mkdir(out, { recursive: true })
const read = async (p) => JSON.parse(await readFile(p, 'utf8'))
const brief = await read('examples/field/brief.json')
const source = 'examples/field/trial/'
const viewport = { width: 1440, height: 900 }
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const errors = [],
  requests = [],
  rows = []
const report = {
  mode: device ? 'on-device' : 'intercepted-synthetic-replay',
  browser: browser.version(),
  viewport,
  rows,
  requests,
  errors,
  completed: false,
}
const context = await browser.newContext({
  viewport,
  deviceScaleFactor: 1,
  locale: 'zh-CN',
  ...(record ? { recordVideo: { dir: out, size: viewport } } : {}),
})
const p = await context.newPage(),
  film = p.video()
p.setDefaultTimeout(6000)
p.on('pageerror', (e) => errors.push(e.message))
p.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text().slice(0, 300))
})
let fixture
await context.route('**/*', async (route) => {
  const req = route.request(),
    u = new URL(req.url())
  if (u.origin !== base.origin) {
    errors.push('non-local URL')
    return route.abort()
  }
  if (!u.pathname.startsWith('/api/')) return route.continue()
  if (u.pathname !== '/api/models/author' || req.method() !== 'POST') {
    errors.push('unexpected API')
    return route.abort()
  }
  const data = req.postDataJSON()
  requests.push(data)
  if (device) return route.continue()
  if (!fixture || fixture.sent !== data.prompt) {
    errors.push('unexpected replay')
    return route.abort()
  }
  return route.fulfill({ json: fixture.body, status: fixture.status })
})
const snapshot = () => p.evaluate(() => window.__field)
const pause = (ms) => (record ? p.waitForTimeout(ms) : Promise.resolve())
const shot = (name) => p.screenshot({ path: join(out, name + '.jpg'), quality: 95 })
const click = (id) => p.locator('#' + id).click()
const button = (name) => p.getByRole('button', { name, exact: true })
async function boot() {
  await p.goto(new URL('/field.html?fresh&diagnostics', base).href)
  await p.waitForFunction(() => !!window.__field?.inspection)
  await p.evaluate(() => document.fonts.ready)
}
async function download(el) {
  const [d] = await Promise.all([p.waitForEvent('download'), el.click()])
  return read(await d.path())
}
async function generate(id, prompt, expected) {
  const before = await snapshot(),
    start = requests.length
  await p.locator('#ask').fill(prompt)
  await pause(1500)
  const began = await p.evaluate(() => performance.now())
  await click('generate')
  await p.waitForFunction(
    () =>
      document.querySelector('#sheet').open &&
      document.querySelector('#sheetTitle').textContent !== '正在本机生成',
    null,
    { timeout: 97000 },
  )
  const title = await p.locator('#sheetTitle').textContent()
  const row = { id, title, edits: [] }
  rows.push(row)
  assert.deepEqual(requests.slice(start), [{ mode: 'stack', prompt: prepareStackPrompt(prompt) }])
  if (title === '待澄清' && (await p.locator('#repairPlan').count())) {
    assert.deepEqual((await snapshot()).spec, before.spec)
    await click('repairPlan')
    assert.ok(await p.locator('#adoptPlan').isDisabled())
    await p.locator('#acceptPlan').check()
    assert.ok(await p.locator('#adoptPlan').isDisabled())
    await shot('invalid-' + id)
  } else if (title !== '预览装载应用') {
    assert.deepEqual((await snapshot()).spec, before.spec)
    assert.equal(await p.locator('#adoptPlan').count(), 0)
    row.initial = title === '待澄清' ? 'clarify' : title === '已拒绝外部操作' ? 'reject' : 'error'
    if (expected.expect === 'apply' || row.initial === 'error')
      throw Error(await p.locator('#panel').innerText())
    row.firstPass = row.initial === expected.expect
    await click('dismiss')
    return
  }
  assert.equal(expected.expect, 'apply')
  assert.ok(await p.locator('#adoptPlan').isDisabled())
  const plan = expected.plan
  const reviewed = { kind: 'stack', site: await p.locator('#panel select').inputValue() }
  for (const key of ['columns', 'tiers', 'cellLimitT', 'balanceT', 'order', 'heavyBelow']) {
    const control = p.locator('#panel input[name="' + key + '"]')
    reviewed[key] =
      typeof plan[key] === 'boolean' ? await control.isChecked() : Number(await control.inputValue())
  }
  row.initial = title === '预览装载应用' ? 'apply' : 'clarify'
  row.draft = reviewed
  row.firstPass = Object.keys(plan).every((k) => reviewed[k] === plan[k]) && row.initial === 'apply'
  if (device) await shot(id + '-review')
  await pause(1250)
  // A known answer is a measurement aid, never sent to the model or product.
  const correctionStart = performance.now()
  for (const key of Object.keys(plan)) {
    if (reviewed[key] === plan[key]) continue
    const control = p.locator(key === 'site' ? '#panel select' : '#panel input[name="' + key + '"]')
    if (key === 'site') await control.selectOption(plan[key])
    else if (typeof plan[key] === 'boolean') await control.setChecked(plan[key])
    else await control.fill(String(plan[key]))
    row.edits.push(key)
    assert.ok(!(await p.locator('#acceptPlan').isChecked()))
    assert.ok(await p.locator('#adoptPlan').isDisabled())
  }
  if (row.edits.length) row.automatedEditMs = +(performance.now() - correctionStart).toFixed(1)
  const preview = await snapshot()
  assert.deepEqual(preview.spec.plan, plan)
  assert.deepEqual(preview.spec.items, before.spec.items)
  assert.deepEqual(preview.source, before.source)
  await p.locator('#acceptPlan').check()
  await pause(550)
  await click('adoptPlan')
  await p.evaluate(
    () =>
      new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)))),
  )
  const after = await snapshot()
  row.requestToAdoptMs = Math.round((await p.evaluate(() => performance.now())) - began)
  const receipt = stackReceiptSchema.parse(after.source.receipt)
  assert.deepEqual(after.spec, preview.spec)
  assert.deepEqual(after.source.edits?.length, row.edits.length)
  if (!device) assert.deepEqual(receipt, fixture.body)
  assert.equal(after.source.outcome, '已采用')
  assert.equal(after.mode, '3d')
  row.usage = receipt.usage
  row.raw = receipt.stack
  row.compileMs = +after.source.compileMs.toFixed(2)
  row.readyMs = after.source.readyMs === undefined ? null : Math.round(after.source.readyMs)
  row.transportMs = Math.round(after.source.ms)
  row.stats = after.stats
  row.buffer = after.buffer
  row.verified = true
  assert.equal(requests.length, start + 1)
  if (device) await pause(1700)
  if (device || row.edits.length) await shot(id + '-adopted')
  // The separate replay gate exercises undo, redo and script round trips
  // for every accepted policy. Keep the live film continuous.
  if (record) return
  await click('undo')
  assert.deepEqual((await snapshot()).spec, before.spec)
  assert.deepEqual((await snapshot()).source, before.source)
  await click('redo')
  assert.deepEqual((await snapshot()).spec, preview.spec)
  await click('files')
  const script = await download(p.getByRole('button', { name: /导出可运行脚本/ }))
  assert.deepEqual(openStackScript(script).spec, preview.spec)
  await click('dismiss')
  assert.equal(requests.length, start + 1)
}
async function dragTo(id, slot) {
  const a = await p.locator('#manifest [data-cargo="' + id + '"]').boundingBox()
  const b = (await snapshot()).inspection.centers[slot]
  await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await p.mouse.down()
  await p.mouse.move(b.x, b.y, { steps: record ? 38 : 8 })
  await pause(380)
  await p.mouse.up()
  assert.equal((await snapshot()).spec.slots[slot].at(-1), id)
  await pause(1150)
}
async function useLiveApp() {
  const ready = await snapshot()
  assert.equal(ready.source.source, '本机生成')
  await click('history')
  const txt = await p.locator('#panel').innerText()
  assert.ok(txt.includes('框架编译与检查') && txt.includes('本机推理与传输'))
  await pause(2300)
  const log = await download(p.getByRole('button', { name: /导出本次生成记录/ }))
  assert.deepEqual(log.history[0], ready.source)
  await click('dismiss')
  // Rotate in open space, return to the framing chosen from the inventory.
  await p.mouse.move(236, 202)
  await p.mouse.down()
  await p.mouse.move(397, 112, { steps: record ? 45 : 12 })
  await p.mouse.up()
  await pause(920)
  await click('fit')
  await pause(550)
  if (record) {
    // Deliberately try an occupied stack before finding a legal placement.
    await p.locator('#manifest [data-cargo="VN93"]').click()
    await pause(650)
    await p.locator('.dock-label[data-slot="0"]').click()
    assert.match(await p.locator('#toast').textContent(), /已满/)
    assert.deepEqual((await snapshot()).spec, ready.spec)
    await pause(1450)
    await p.keyboard.press('Escape')
  }
  await dragTo('VN93', 7)
  await dragTo('HL06', 3)
  assert.ok((await snapshot()).assessment.complete)
  await click('mode2')
  await pause(1600)
  await shot('delivered-plan')
  await click('submit')
  await pause(1500)
  const manifest = await download(p.getByRole('button', { name: /导出配载单/ }))
  assert.equal(manifest.assessment.complete, true)
  assert.deepEqual(manifest.slots, (await snapshot()).spec.slots)
  await button('完成').click()
  await click('mode3')
  await pause(1400)
  await shot('delivered-deck')
  const idle = (await snapshot()).draws
  await p.waitForTimeout(1000)
  report.idleDraws = (await snapshot()).draws - idle
  assert.equal(report.idleDraws, 0)
  assert.equal(requests.length, 1)
  report.motionModelCalls = 0
}
try {
  if (device) {
    await boot()
    if (record) {
      // Start at a different site using only the visible manual editor.
      // The two model calls below must actually change the environment.
      await click('editRules')
      await p.locator('#panel select').selectOption('rail')
      await p.locator('#acceptPlan').check()
      await click('adoptPlan')
      assert.equal((await snapshot()).spec.plan.site, 'rail')
      assert.equal(requests.length, 0)
      await pause(1800)
      await shot('rail-manual')
    }
    await pause(1100)
    await generate('demo', brief.prompt, { expect: 'apply', plan: brief.plan })
    await useLiveApp()
    if (record) {
      await click('examples')
      await pause(1100)
      await p.getByRole('button', { name: /^露天堆场/ }).click()
      const text = await p.locator('#ask').inputValue()
      await generate('yard', text, {
        expect: 'apply',
        plan: {
          kind: 'stack',
          site: 'yard',
          columns: 5,
          tiers: 3,
          cellLimitT: 36,
          balanceT: 0,
          order: true,
          heavyBelow: false,
        },
      })
      await pause(1000)
      await click('hint')
      await p.getByRole('button', { name: '保留原布局' }).waitFor()
      await pause(1600)
      await button('采用第一步').click()
      await pause(1300)
      await click('undo')
      await pause(600)
      await click('redo')
      await pause(1200)
      assert.equal(requests.length, 2)
    }
  } else {
    const entries = await read(source + 'prompts.json'),
      expected = await read(source + 'expected.json')
    const all = (await readFile(source + 'first/receipts.jsonl', 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    assert.equal(all.length, entries.length + 1)
    for (const [i, q] of entries.entries()) {
      fixture = all[i + 1]
      assert.equal(fixture.id, q.id)
      assert.equal(expected[i].id, q.id)
      assert.equal(fixture.sent, prepareStackPrompt(q.prompt))
      await boot()
      await generate(q.id, q.prompt, expected[i])
    }
    report.editedFields = rows.reduce((n, r) => n + r.edits.length, 0)
    report.correctedPlans = rows.filter((r) => r.edits.length && r.verified).length
    assert.equal(requests.length, entries.length)
    report.liveModelCalls = 0
  }
  assert.deepEqual(errors, [])
  report.completed = true
} catch (e) {
  await shot('failure').catch(() => {})
  report.failure = String(e)
  throw e
} finally {
  await context.close()
  if (film) await film.saveAs(join(out, 'screen.webm'))
  await browser.close()
  await writeFile(join(out, 'result.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(
    report.mode,
    'complete',
    report.completed,
    'calls',
    device ? requests.length : 0,
    'rows',
    rows.map((r) => r.id + ' ' + (r.firstPass ? 'first' : r.edits.join('+') || r.initial)).join(', '),
  )
}
