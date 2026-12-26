import { chromium } from 'playwright-core'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
const standalone = process.argv.includes('--file')
const base = standalone
  ? pathToFileURL('deliverables/Forma/Forma.html')
  : new URL(process.env.FORMA_URL ?? 'http://127.0.0.1:5350/')
if (!standalone && !['127.0.0.1', 'localhost'].includes(base.hostname))
  throw Error('Only loopback verification is supported')
const out = process.env.FORMA_OUT ?? (standalone ? 'test-results/standalone' : 'test-results/table')
await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--disable-gpu', '--disable-webgl', '--disable-3d-apis'],
})
const issues = [],
  results = []
const hash = (b) => createHash('sha256').update(b).digest('hex')
const pass = (name, extra = {}) => {
  results.push({ name, ...extra })
  console.log('PASS', name, JSON.stringify(extra))
}
let page, context
async function open(width, height) {
  context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
    hasTouch: width < 500,
    acceptDownloads: true,
  })
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (!['http:', 'https:'].includes(url.protocol)) return route.continue()
    if (url.origin !== base.origin) {
      issues.push('external fetch ' + url.origin)
      return route.abort()
    }
    if (url.pathname === '/api/forma/status')
      return route.fulfill({ status: 200, json: { available: false } })
    if (url.pathname.endsWith('/plan')) {
      issues.push('unexpected model call')
      return route.abort()
    }
    return route.continue()
  })
  page = await context.newPage()
  page.setDefaultTimeout(11000)
  page.on('pageerror', (e) => issues.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) issues.push('HTTP ' + r.status() + ' ' + new URL(r.url()).pathname)
  })
  await page.goto(base.pathname.endsWith('/') ? new URL('table.html', base).href : base.href)
  await idle()
  assert.equal(
    await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2')),
    false,
  )
  assert.equal(await page.evaluate(() => document.body.scrollWidth), width)
}
const waitFor = (fn) => page.waitForFunction(fn, null, { timeout: 16000 })
const idle = () =>
  waitFor(
    () =>
      window.forma?.idle &&
      window.forma.frame?.phase === 'clear' &&
      window.forma.frame?.worldRevision === window.forma.revision,
  )
const state = () => page.evaluate(() => window.forma.statement())
const shot = (name) => page.screenshot({ path: out + '/' + name + '.jpg', quality: 92 })
const click = async (id) => {
  await page.locator(id).first().click()
  await idle()
}
async function describe(text) {
  await page.locator('#request').fill(text)
  await page.locator('#send').click()
  await page.locator('[data-apply]').waitFor()
}
async function point(id) {
  const p = await page.evaluate((id) => window.forma.center(id), id)
  return pixel(p)
}
async function pixel(p) {
  const r = await page.locator('canvas#counter').boundingBox()
  assert.ok(p && p.z > 0 && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1)
  return { x: r.x + r.width * p.x, y: r.y + r.height * p.y }
}
async function target(x, z = 0) {
  return pixel(await page.evaluate(([x, z]) => window.forma.surfacePoint('table', x, z), [x, z]))
}
async function drag(from, to) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 12 })
  await page.mouse.up()
  await idle()
}
async function pick(id, where) {
  await click('[data-id="' + id + '"]')
  assert.equal(await page.evaluate(() => window.forma.view), 'inspect')
  await click('[data-move="' + where + '"]')
}
try {
  await open(1440, 900)
  const start = await state()
  assert.equal(start.total, 0)
  assert.equal(start.world.items.length, 5)
  await shot('counter')
  const at = await point('vase')
  await page.mouse.click(at.x, at.y)
  await idle()
  assert.equal(await page.evaluate(() => window.forma.view), 'inspect')
  const before = await shot('inspect')
  await drag({ x: 686, y: 420 }, { x: 930, y: 512 })
  await page.mouse.wheel(0, -135)
  await page.waitForTimeout(70)
  await idle()
  const after = await shot('inspect-turned')
  assert.notEqual(hash(before), hash(after))
  await page.keyboard.press('Escape')
  await idle()
  pass('Pick on real geometry, rotate, zoom and put back')
  await drag(await point('vase'), await target(-0.4))
  let s = await state()
  assert.equal(s.total, 13600)
  assert.equal(s.zones[0].items[0]?.id, 'vase')
  const prior = s.world.items
  await describe('左盘改成寄存，按标价的 15% 收费，每件另加 8 元，最多 2 件')
  assert.deepEqual(await state(), s)
  assert.match(await page.locator('#preview').innerText(), /¥136 → ¥110/)
  await shot('trial')
  await click('[data-apply]')
  s = await state()
  assert.equal(s.total, 11000)
  assert.deepEqual(s.world.items, prior)
  await click('#undo')
  assert.equal((await state()).total, 13600)
  await click('#redo')
  assert.equal((await state()).total, 11000)
  pass('Physical tray, preview before mutation, configure without moving, undo and redo')
  await click('#above')
  await shot('above')
  await pick('compass', 'left')
  const atCap = await state()
  assert.equal(atCap.total, 19900)
  await page.locator('[data-id=brass]').click()
  await idle()
  await page.locator('[data-move=left]').click()
  await waitFor(() => document.querySelector('#notice')?.innerText.includes('最多'))
  assert.deepEqual(await state(), atCap)
  await page.keyboard.press('Escape')
  await idle()
  await click('#undo')
  await click('#undo')
  await click('#undo')
  assert.equal((await state()).total, 0)
  pass('Third item refused with no state change')
  await click('#reset')
  await describe('右盘的两件铜器相距 32 厘米以内，都打八折')
  await click('[data-apply]')
  await pick('brass', 'right')
  await pick('whale', 'right')
  s = await state()
  assert.equal(s.total, 102400)
  const [a, b] = s.zones[1].items
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) <= 0.32)
  await shot('pair')
  await drag(await point('brass'), await target(0.145))
  s = await state()
  if (s.total === 102400) await drag(await point('whale'), await target(0.623))
  s = await state()
  assert.equal(s.total, 128000)
  await shot('apart')
  pass('Same two objects and same tray, changing distance changes the result', {
    near: 102400,
    far: 128000,
  })
  await click('#basket')
  const download = page.waitForEvent('download')
  await page.getByText('导出清单和场景', { exact: true }).click()
  const file = await download
  assert.deepEqual(JSON.parse(await readFile(await file.path(), 'utf8')), s)
  await page.keyboard.press('Escape')
  await page.reload()
  await idle()
  assert.deepEqual((await state()).world, s.world)
  assert.equal((await state()).total, s.total)
  pass('Download a reconciled statement and restore the validated scene')
  const beforeSwap = (await state()).world
  await describe('换成装箱台，左盘限重 900 克，右盘限重 2500 克')
  await click('[data-apply]')
  const cargo = await state()
  assert.equal(cargo.unit, 'gram')
  assert.equal(cargo.total, 2490)
  assert.deepEqual(cargo.world.items, beforeSwap.items)
  await shot('weight')
  await click('[data-id=vase]')
  await page.locator('[data-move=left]').click()
  await waitFor(() => document.querySelector('#notice')?.innerText.includes('超出'))
  assert.deepEqual(await state(), cargo)
  await page.keyboard.press('Escape')
  await idle()
  pass('Data-only switch to weight, reject an overweight load')
  await describe('画室，亚麻布台阶上展示陶壶、罗盘和铜鲸')
  await click('[data-apply]')
  s = await state()
  assert.equal(s.world.room.stations.length, 4)
  assert.equal(s.world.sky, 'grove')
  assert.deepEqual(
    s.world.items.map((i) => i.id),
    ['jug', 'compass', 'whale'],
  )
  await shot('studio')
  await click('#undo')
  assert.equal((await state()).total, 2490)
  await click('#redo')
  assert.equal((await state()).world.sky, 'grove')
  pass('Generate a different space, reversible including asset readiness')
  s = await state()
  const startFrames = await page.evaluate(() => window.forma.frames)
  await page.waitForTimeout(1000)
  assert.equal(await page.evaluate(() => window.forma.frames), startFrames)
  await click('#dev')
  const text = page.locator('#rule-source')
  const policy = JSON.parse(await text.inputValue())
  policy.zones[1].value = 'mass + 27 * size'
  await text.fill(JSON.stringify(policy))
  await page.getByText('校验并试算', { exact: true }).click()
  await page.locator('[data-problem]').waitFor()
  assert.match(await page.locator('[data-problem]').innerText(), /量纲/)
  assert.deepEqual(await state(), s)
  policy.zones[1].value = 'mass + max(27,ceil(mass*0.06))'
  await text.fill(JSON.stringify(policy))
  await page.getByText('校验并试算', { exact: true }).click()
  await click('[data-apply]')
  await pick('compass', 'right')
  assert.equal((await state()).total, 422)
  await click('#dev')
  await shot('developer')
  pass('Change an unseeded expression and validate on an existing item; idle produces no extra frames')
  await context.close()
  await open(390, 844)
  await shot('phone')
  await page.locator('[data-id=vase]').tap()
  await idle()
  await shot('phone-inspect')
  await page.locator('[data-move=left]').tap()
  await idle()
  assert.equal((await state()).total, 13600)
  await page.locator('#basket').tap()
  await page.getByLabel('取回青花瓶', { exact: true }).tap()
  assert.equal((await state()).total, 0)
  pass('390px touch inspection, charge and removal')
  assert.deepEqual(issues, [])
} catch (e) {
  if (page && !page.isClosed()) await shot('error').catch(() => {})
  console.error('Page errors', issues)
  throw e
} finally {
  await writeFile(
    out + '/checks.json',
    JSON.stringify({ browser: browser.version(), results, issues }, null, 2),
  )
  await browser.close()
}
