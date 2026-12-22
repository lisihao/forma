import assert from 'node:assert/strict'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const target = new URL(process.env.FORMA_PLACES_URL || 'http://127.0.0.1:5350/places.html')
if (!['http:', 'https:'].includes(target.protocol)) throw Error('Expected HTTP(S) URL')
const output = 'test-results/places/life'
await mkdir(output, { recursive: true })
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--disable-gpu', '--disable-webgl', '--disable-3d-apis'],
})
const contexts = [],
  errors = [],
  blocked = [],
  completed = []
let page,
  step = 'startup'
async function session(mobile = false) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1344, height: 832 },
    deviceScaleFactor: 1,
    hasTouch: mobile,
    isMobile: mobile,
    acceptDownloads: true,
  })
  contexts.push(context)
  await context.route('**/*', async (route) => {
    const u = new URL(route.request().url())
    if (u.origin !== target.origin) {
      blocked.push('external request')
      return route.abort()
    }
    if (u.pathname === '/api/places/engine')
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"local":false}' })
    if (u.pathname.startsWith('/api/')) {
      blocked.push(u.pathname)
      return route.abort()
    }
    return route.continue()
  })
  const p = await context.newPage()
  p.setDefaultTimeout(15000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await p.goto(target.href, { waitUntil: 'domcontentloaded' })
  await p.waitForFunction(() => window.places?.idle, null, { timeout: 60000 })
  return p
}
const act = (p, name) => p.locator(`[data-action="${name}"]:visible`).first()
const click = async (p, name) => act(p, name).click()
const idle = async (p) => p.waitForFunction(() => window.places?.idle, null, { timeout: 60000 })
const snap = (p) => p.evaluate(() => window.places.snapshot())
const done = (s) => {
  completed.push(s)
  console.log('PASS', s)
}
async function world(p, name) {
  await click(p, 'places')
  await p.locator('[data-action="world"]').filter({ hasText: name }).click()
  await p.waitForFunction((name) => window.places?.snapshot().title === name, name, { timeout: 30000 })
  await idle(p)
}
async function locate(p, id) {
  await click(p, 'stuff')
  await p.locator(`[data-action="locate"][data-id="${id}"]`).click()
  await idle(p)
}
async function tapAction(p, name) {
  await act(p, name).tap()
}
async function pixel(p, id, person = false) {
  const xy = await p.evaluate((id) => {
    const app = window.places,
      c = app.capture,
      f = app.stage.painter.displayed,
      r = c.getBoundingClientRect(),
      n = f.names.indexOf(id),
      out = []
    for (let y = 8; y < f.h - 8; y += 3)
      for (let x = 8; x < f.w - 8; x += 3) {
        const i = y * f.w + x
        if (f.owner[i] !== n || !f.depth[i]) continue
        const xx = r.left + ((x + 0.5) * r.width) / f.w,
          yy = r.top + ((y + 0.5) * r.height) / f.h
        if (app.root.elementFromPoint(xx, yy) === c) out.push({ x: xx, y: yy })
      }
    return out.length ? out[Math.floor(out.length / 2)] : null
  }, id)
  assert.ok(xy, `no unobstructed rendered pixels for ${id}`)
  await p.mouse.click(xy.x, xy.y)
  if (person) await p.waitForFunction(() => window.places?.status.view === 'chat')
  else await p.waitForFunction((id) => window.places?.selectedId === id, id)
}
try {
  page = await session()
  assert.equal(await page.evaluate(() => document.createElement('canvas').getContext('webgl2')), null)
  assert.equal((await snap(page)).title, '潮汐陶坊')
  step = 'add local drinking counter to cup'
  await locate(page, 'cup')
  await click(page, 'pick')
  assert.equal(await act(page, 'drop').isVisible(), true)
  await click(page, 'cancel')
  await idle(page)
  await click(page, 'tool')
  await page.getByLabel('描述需求').fill('每次喝 200 毫升，目标 1600 毫升')
  await click(page, 'send')
  await act(page, 'accept').waitFor()
  await click(page, 'accept')
  await idle(page)
  await page.locator('[data-action="invoke"][data-label="增加200毫升"]').click()
  await idle(page)
  let source = await snap(page),
    cup = source.items.find((i) => i.id === 'cup')
  const metric = cup.metrics.find((m) => m.label === '饮水'),
    key = metric.value
  assert.equal(source.state[key], 200)
  assert.ok(cup.actions.some((a) => a.label === '增加200毫升'))
  await click(page, 'more')
  await click(page, 'store')
  await idle(page)
  assert.equal((await snap(page)).items.find((i) => i.id === 'cup').stored, true)
  done('create local drinking tool, count and store cup')

  step = 'copy cup between saved spaces'
  await world(page, '林间借阅室')
  await click(page, 'bag')
  await page.locator('[data-action="bring"][data-owner="cup"]').click()
  await idle(page)
  let library = await snap(page),
    copy = library.items.find((i) => i.name === cup.name),
    newKey = copy.metrics.find((m) => m.label === '饮水').value
  assert.equal(library.state[newKey], 200)
  assert.ok(copy.actions.some((a) => a.label === '增加200毫升'))
  await page.locator('[data-action="invoke"][data-label="增加200毫升"]').click()
  await idle(page)
  assert.equal((await snap(page)).state[newKey], 400)
  await world(page, '潮汐陶坊')
  source = await snap(page)
  assert.equal(source.state[key], 200)
  assert.equal(source.items.find((i) => i.id === 'cup').stored, true)
  await world(page, '林间借阅室')
  assert.equal((await snap(page)).state[newKey], 400)
  done('copied cup preserves action and independent values')

  step = 'import local text, read, annotate and persist'
  const text = '海边的灯光落在纸上，旅人沿着长路慢慢走过。'.repeat(65)
  assert.ok(text.length > 900)
  await click(page, 'add')
  await page
    .getByLabel('选择本机文本')
    .setInputFiles({ name: '自造长篇.txt', mimeType: 'text/plain', buffer: Buffer.from(text) })
  await page.waitForFunction(() => window.places?.status.view === 'read', null, { timeout: 30000 })
  await idle(page)
  const imported = (await snap(page)).items.find((i) => i.name === '自造长篇')
  assert.ok(imported)
  assert.equal(imported.pages.join(''), text)
  const before = await page.locator('.pages').innerText()
  await click(page, 'next')
  await idle(page)
  assert.notEqual(await page.locator('.pages').innerText(), before)
  await click(page, 'write')
  await page.getByLabel('添加一段书页').fill('这是验收时写下的读书笔记。')
  await click(page, 'save-note')
  await idle(page)
  assert.equal(
    (await snap(page)).items
      .find((i) => i.id === imported.id)
      .pages.at(-1)
      .trim(),
    '这是验收时写下的读书笔记。',
  )
  await page.reload({ waitUntil: 'domcontentloaded' })
  await idle(page)
  assert.equal(
    (await snap(page)).items
      .find((i) => i.id === imported.id)
      .pages.at(-1)
      .trim(),
    '这是验收时写下的读书笔记。',
  )
  done('import long text, turn page, append and restore note')

  step = 'select gallery works by rendered pixels and export statement'
  await world(page, '三件展廊')
  await pixel(page, 'tide')
  await page.locator('[data-action="invoke"][data-label="选一件"]').click()
  await idle(page)
  await pixel(page, 'rose')
  await page.locator('[data-action="invoke"][data-label="选一件"]').click()
  await idle(page)
  assert.deepEqual((await snap(page)).state, { a: 1, b: 1, c: 0 })
  await click(page, 'statement')
  assert.match(await page.locator('[data-panel="statement"]').innerText(), /940\s*元/)
  const [download] = await Promise.all([page.waitForEvent('download'), click(page, 'export-statement')])
  await download.saveAs(join(output, 'statement.txt'))
  const statement = await readFile(join(output, 'statement.txt'), 'utf8')
  assert.match(statement, /潮生/)
  assert.match(statement, /山茶/)
  assert.match(statement, /940\s*元/)
  done('two rendered gallery objects produce and export 940 yuan statement')

  step = 'invite curator and send back'
  await click(page, 'close')
  const actor = () =>
    page.evaluate(() => window.places.stage.actorPoses.find((a) => a.id === 'host').at)
  const initial = await actor()
  await pixel(page, 'host', true)
  await act(page, 'come').waitFor()
  await click(page, 'come')
  await idle(page)
  const near = await actor()
  assert.ok(Math.hypot(near[0] - initial[0], near[2] - initial[2]) > 0.1)
  await pixel(page, 'host', true)
  assert.equal(await act(page, 'come').getAttribute('aria-label'), '请回原位')
  await click(page, 'come')
  await idle(page)
  const back = await actor()
  assert.ok(Math.hypot(back[0] - initial[0], back[2] - initial[2]) < 0.08)
  done('curator walks to visitor and returns home')

  step = 'mobile touch reading and wall thickness'
  page = await session(true)
  await tapAction(page, 'places')
  await page.locator('[data-action="world"]').filter({ hasText: '林间借阅室' }).tap()
  await idle(page)
  await tapAction(page, 'menu')
  await page.getByRole('button', { name: '物件', exact: true }).tap()
  await page.locator('[data-action="locate"][data-id="lake"]').tap()
  await idle(page)
  await tapAction(page, 'read')
  await idle(page)
  const mobilePage = await page.locator('.pages').innerText()
  assert.match(mobilePage, /^1\s*\//)
  await tapAction(page, 'next')
  await idle(page)
  assert.match(await page.locator('.pages').innerText(), /^2\s*\//)
  await tapAction(page, 'back')
  await idle(page)
  await tapAction(page, 'places')
  await page.locator('[data-action="world"]').filter({ hasText: '潮汐陶坊' }).tap()
  await idle(page)
  await tapAction(page, 'menu')
  await page.getByRole('button', { name: '物件', exact: true }).tap()
  await page.locator('[data-action="locate"][data-id="jar"]').tap()
  await page.waitForFunction(() => window.places?.selectedId === 'jar')
  await idle(page)
  await tapAction(page, 'shape')
  await idle(page)
  const oldWall = (await snap(page)).items.find((i) => i.id === 'jar').vessel.wall
  await tapAction(page, 'thicker')
  await idle(page)
  assert.ok(
    Math.abs((await snap(page)).items.find((i) => i.id === 'jar').vessel.wall - oldWall - 0.0005) <
      1e-9,
  )
  done('390x844 touch: single-page reading and wall thickness')

  assert.deepEqual(blocked, [])
  assert.deepEqual(errors, [])
  await unlink(join(output, 'failure.png')).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
  await writeFile(
    join(output, 'result.json'),
    JSON.stringify(
      { status: 'passed', browser: browser.version(), completed, errors, blocked },
      null,
      2,
    ) + '\n',
  )
  console.log('PASS complete')
} catch (error) {
  if (page) await page.screenshot({ path: join(output, 'failure.png') }).catch(() => {})
  await writeFile(
    join(output, 'result.json'),
    JSON.stringify(
      { status: 'failed', step, error: String(error), completed, errors, blocked },
      null,
      2,
    ) + '\n',
  )
  console.error('FAILED', step, error)
  process.exitCode = 1
} finally {
  for (const c of contexts) await c.close()
  await browser.close()
}
