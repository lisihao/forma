/** Read-only Studio diagnostics; all mutations go through visible user input. */
import { chromium } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = new URL(process.env.FORMA_URL ?? 'http://127.0.0.1:5350/')
if (!['127.0.0.1', 'localhost', '[::1]'].includes(root.hostname)) throw Error('Use loopback only')
const out = resolve('test-results/studio/lanes')
await mkdir(out, { recursive: true })
const book = '做一个图书流转台。分区为待整理、上架、借出。物件有山海经、史记、红楼梦。借出最多2件。'
const other = '建立一个仓储看板。区域有待检、合格、返工、发货。物品包括齿轮、轴承。返工不超过一件。'
const report = { started: new Date().toISOString(), root: root.origin, results: [] }
const snapshot = (page) =>
  page.evaluate(() => {
    const s = window.__studio
    if (!s) return null
    return {
      project: s.project,
      state: s.state,
      revision: s.revision,
      status: s.status,
      reading: s.reading,
      receipts: s.receipts,
      backend: s.backend,
    }
  })
async function shot(page, name) {
  await page.screenshot({ path: resolve(out, name + '.png') })
}
async function waitReady(page) {
  await page.waitForFunction(
    () =>
      window.__studio?.status === 'idle' &&
      document.querySelector('#space canvas') &&
      window.__studio.state.layout.objects.length > 0,
  )
}
async function create(page, prompt, title) {
  await page.locator('#ask').fill(prompt)
  await page.locator('#go').click()
  await page.waitForFunction(
    (title) => window.__studio?.status === 'preview' && window.__studio.project.plan.title === title,
    title,
  )
  const s = await snapshot(page)
  assert.equal(s.receipts[0].source, '本地规则')
  assert.equal(s.receipts[0].usage, undefined)
  await page.locator('#adopt').click()
  await waitReady(page)
  assert.equal((await snapshot(page)).project.plan.title, title)
}
async function positions(page, id, targetLane) {
  return page.evaluate(
    ({ id, targetLane }) => {
      const a = window.__studio,
        obj = a.state.layout.objects.find((o) => o.id === id),
        plan = a.project.plan
      const canvas = document.querySelector('#space canvas'),
        rect = canvas.getBoundingClientRect()
      if (!obj || !rect.width) throw Error('missing object or canvas')
      let picked
      for (let y = 4; y < rect.height && !picked; y += 4)
        for (let x = 4; x < rect.width; x += 4) {
          const el = document.elementFromPoint(rect.left + x, rect.top + y)
          if (el !== canvas) continue
          const hit = a.hit(x, y)
          if (hit?.id === id) {
            picked = { x, y, hit }
            break
          }
        }
      if (!picked) throw Error('no visible hit for ' + id)
      const n = plan.items.length,
        cols = Math.ceil(Math.sqrt(n)),
        width = cols * 1.6 + 0.4
      const taken = a.state.layout.objects.filter((o) => o.id !== id)
      let goal
      for (let i = 0; i < n; i++) {
        const x = targetLane * width + 0.2 + ((i % cols) + 0.5) * 1.6,
          z = 0.2 + (Math.floor(i / cols) + 0.5) * 1.6
        if (taken.every((o) => Math.abs(o.pose.x - x) >= 1.44 || Math.abs(o.pose.z - z) >= 1.44)) {
          goal = { x, z }
          break
        }
      }
      if (!goal) throw Error('no free target')
      const h = picked.hit.point,
        end = a.projectPoint(h.x + goal.x - obj.pose.x, h.y, h.z + goal.z - obj.pose.z)
      if (!end.visible || end.x < 0 || end.y < 0 || end.x >= rect.width || end.y >= rect.height)
        throw Error('target not visible')
      return {
        start: { x: rect.left + picked.x, y: rect.top + picked.y },
        end: { x: rect.left + end.x, y: rect.top + end.y },
        goal,
        hit: h,
      }
    },
    { id, targetLane },
  )
}
async function drag(page, id, lane, touch) {
  const points = await positions(page, id, lane)
  if (touch) {
    const cdp = await page.context().newCDPSession(page)
    const point = (x, y) => ({ x, y, radiusX: 2, radiusY: 2, force: 1, id: 1 })
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [point(points.start.x, points.start.y)],
    })
    for (let i = 1; i <= 12; i++)
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          point(
            points.start.x + ((points.end.x - points.start.x) * i) / 12,
            points.start.y + ((points.end.y - points.start.y) * i) / 12,
          ),
        ],
      })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await cdp.detach()
  } else {
    await page.mouse.move(points.start.x, points.start.y)
    await page.mouse.down()
    await page.mouse.move(points.end.x, points.end.y, { steps: 15 })
    await page.mouse.up()
  }
  return points
}
async function chooseLane(page, id, lane) {
  await page.locator(`[data-instance="${id}"]`).click()
  await page.locator('#selection').getByRole('button', { name: lane, exact: true }).click()
}
async function checkScenario(name, mobile, cpu, attempt) {
  const result = { name, attempt, steps: [], requests: [], errors: [] }
  let browser, context, page
  const note = (name, data = {}) => result.steps.push({ name, ...data })
  try {
    browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      args: cpu ? ['--disable-gpu', '--disable-webgl', '--disable-3d-apis'] : [],
    })
    result.browser = browser.version()
    context = await browser.newContext({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      hasTouch: mobile,
      isMobile: mobile,
      locale: 'zh-CN',
      acceptDownloads: true,
    })
    page = await context.newPage()
    page.setDefaultTimeout(12000)
    page.on('request', (req) => result.requests.push({ url: req.url(), method: req.method() }))
    page.on('pageerror', (e) => result.errors.push(e.message))
    const url = new URL('studio.html?diagnostics&fresh&persist=off&offline', root)
    if (cpu) url.searchParams.set('cpu', '1')
    await page.goto(url.href, { waitUntil: 'networkidle' })
    await waitReady(page)
    await page.locator('#source').click()
    await page
      .locator('#panel')
      .getByRole('button', { name: /本地规则/ })
      .click()
    await create(page, book, '图书流转台')
    let state = await snapshot(page),
      ids = state.state.layout.objects.map((o) => o.id)
    assert.equal(state.backend, cpu ? 'cpu' : state.backend)
    note('renderer', { backend: state.backend })
    await shot(page, name + '-books')
    const gesture = await drag(page, ids[0], 2, mobile)
    await page.waitForFunction(
      (id) => {
        const s = window.__studio
        return s?.reading === 1 && s.state.layout.objects.find((o) => o.id === id)?.pose.x > 7.2
      },
      ids[0],
      { timeout: 4000 },
    )
    note('drag-to-lane', { gesture, reading: (await snapshot(page)).reading })
    await chooseLane(page, ids[1], '借出')
    await page.waitForFunction(() => window.__studio?.reading === 2)
    note('select-alternative', { reading: (await snapshot(page)).reading })
    const before = await snapshot(page)
    const deniedGesture = await drag(page, ids[2], 2, mobile)
    await page.locator('#feedback').waitFor({ state: 'visible' })
    assert.match(await page.locator('#feedback').innerText(), /最多|上限/)
    assert.deepEqual((await snapshot(page)).state, before.state)
    note('drag-limit-denied', {
      gesture: deniedGesture,
      feedback: await page.locator('#feedback').innerText(),
    })
    await chooseLane(page, ids[2], '借出')
    await page.locator('#feedback').waitFor({ state: 'visible' })
    assert.match(await page.locator('#feedback').innerText(), /最多|上限/)
    const denied = await snapshot(page)
    assert.deepEqual(denied.state, before.state)
    assert.equal(denied.reading, 2)
    note('limit-denied', { feedback: await page.locator('#feedback').innerText() })
    await page.locator('#undo').click()
    assert.equal((await snapshot(page)).reading, 1)
    await page.locator('#redo').click()
    assert.equal((await snapshot(page)).reading, 2)
    note('undo-redo', { reading: (await snapshot(page)).reading })
    await page
      .locator('#ask')
      .fill(
        '不要创建新的图书流转台。分区为待整理、上架、借出。物件有山海经、史记、红楼梦。借出最多2件。',
      )
    await page.locator('#go').click()
    await page.locator('#feedback').waitFor({ state: 'visible' })
    assert.equal((await snapshot(page)).status, 'idle')
    assert.deepEqual((await snapshot(page)).state, before.state)
    assert.deepEqual((await snapshot(page)).project, before.project)
    note('negative-request-retained', { feedback: await page.locator('#feedback').innerText() })
    await page.locator('#file').click()
    const downloadPromise = page.waitForEvent('download', { timeout: 12000 })
    await page.getByRole('button', { name: /导出独立应用/ }).click()
    const download = await downloadPromise,
      file = resolve(out, name + '-export.html')
    await download.saveAs(file)
    note('export', { suggestedFilename: download.suggestedFilename(), file })
    const offline = await browser.newContext({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      hasTouch: mobile,
      isMobile: mobile,
      locale: 'zh-CN',
    })
    const offlineRequests = []
    await offline.route('**/*', async (route) => {
      if (!route.request().url().startsWith('file:')) {
        offlineRequests.push(route.request().url())
        await route.abort()
      } else await route.continue()
    })
    await offline.setOffline(true)
    const app = await offline.newPage()
    app.setDefaultTimeout(12000)
    app.on('request', (req) => {
      if (!req.url().startsWith('file:')) offlineRequests.push(req.url())
    })
    app.on('pageerror', (e) => result.errors.push('offline: ' + e.message))
    const fileUrl = pathToFileURL(file)
    fileUrl.searchParams.set('diagnostics', '1')
    if (cpu) fileUrl.searchParams.set('cpu', '1')
    await app.goto(fileUrl.href, { waitUntil: 'load' })
    await waitReady(app)
    assert.equal((await snapshot(app)).reading, 2)
    const offlineGesture = await drag(app, ids[0], 1, mobile)
    await app.waitForFunction(() => window.__studio?.reading === 1, undefined, { timeout: 4000 })
    assert.deepEqual(offlineRequests, [])
    note('offline-drag', {
      gesture: offlineGesture,
      reading: (await snapshot(app)).reading,
      requests: offlineRequests,
    })
    await shot(app, name + '-offline')
    await offline.close()
    await create(page, other, '仓储看板')
    state = await snapshot(page)
    assert.deepEqual(state.project.plan.lanes, ['待检', '合格', '返工', '发货'])
    assert.deepEqual(
      state.project.plan.items.map((i) => i.name),
      ['齿轮', '轴承'],
    )
    assert.deepEqual(state.project.plan.limit, { lane: 2, max: 1 })
    note('non-book-generated', { project: state.project })
    const otherIds = state.state.layout.objects.map((o) => o.id)
    await chooseLane(page, otherIds[0], '返工')
    state = await snapshot(page)
    assert.ok(state.state.layout.objects.find((o) => o.id === otherIds[0]).pose.x > 7.2)
    const otherBefore = state.state
    await chooseLane(page, otherIds[1], '返工')
    await page.locator('#feedback').waitFor({ state: 'visible' })
    assert.match(await page.locator('#feedback').innerText(), /最多|上限/)
    assert.deepEqual((await snapshot(page)).state, otherBefore)
    note('non-book-limit-denied', { feedback: await page.locator('#feedback').innerText() })
    assert.equal(result.requests.filter((r) => /\/api\/models\//.test(r.url)).length, 0)
    assert.deepEqual(result.errors, [])
    await shot(page, name + '-other')
    result.status = 'pass'
  } catch (e) {
    result.status = 'fail'
    result.failure = e instanceof Error ? (e.stack ?? e.message) : String(e)
    if (page) {
      result.lastState = await snapshot(page).catch(() => null)
      result.feedback = await page
        .locator('#feedback')
        .innerText()
        .catch(() => null)
      await shot(page, name + '-failure-' + attempt).catch(() => {})
    }
  } finally {
    if (context) await context.close()
    if (browser) await browser.close()
  }
  return result
}
for (const [name, mobile, cpu] of [
  ['desktop', false, false],
  ['mobile', true, false],
  ['desktop-cpu', false, true],
]) {
  let r = await checkScenario(name, mobile, cpu, 1)
  report.results.push(r)
  if (r.status === 'fail') {
    const retry = await checkScenario(name, mobile, cpu, 2)
    report.results.push(retry)
    r = retry
  }
  console.log(`${name}: ${r.status}${r.failure ? ' · ' + r.failure.split('\n')[0] : ''}`)
}
report.finished = new Date().toISOString()
await writeFile(resolve(out, 'report.json'), JSON.stringify(report, null, 2))
if (
  ['desktop', 'mobile', 'desktop-cpu'].some(
    (name) => report.results.filter((r) => r.name === name).at(-1)?.status !== 'pass',
  )
)
  process.exitCode = 1
