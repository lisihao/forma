/** Compare the same user-visible goals in three views of the served application.
 * Diagnostics are read-only; every state change is a real pointer or button action. */
import { chromium } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { createHash } from 'node:crypto'

const smoke = process.argv.includes('--smoke')
const rounds = smoke ? 1 : Number(process.env.FORMA_HOME_ROUNDS ?? 3)
if (!Number.isInteger(rounds) || rounds < (smoke ? 1 : 3) || rounds > 20)
  throw Error('FORMA_HOME_ROUNDS must be 3..20 outside --smoke')
const url = new URL(
  process.env.FORMA_HOME_URL ?? new URL('home.html', process.env.FORMA_URL ?? 'http://127.0.0.1:5350/'),
)
if (
  url.protocol !== 'http:' ||
  !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
  url.username ||
  url.password
)
  throw Error('FORMA_HOME_URL must be a credential-free loopback HTTP URL')
url.search = '?diagnostics&fresh&persist=off'
const out = resolve('.local/closure/matched/views')
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const products = [
  { key: '49640252', name: 'LANDSKRONA', priceFen: 409900 },
  { key: '79443373', name: 'VISKAFORS', priceFen: 499900 },
  { key: '19443050', name: 'KIVIK', priceFen: 249900 },
]
let product = products[0]
const results = []
const read = (page) => page.evaluate(() => window.formaRoom.inspect())
const settled = (page) =>
  page.waitForFunction(
    () => {
      const s = window.formaRoom?.inspect()
      return s?.frame && s.frame.revision === s.issued && !s.frame.motion
    },
    null,
    { timeout: 60000 },
  )
async function context() {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    locale: 'zh-CN',
  })
  const external = [],
    apis = [],
    errors = []
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url())
    if (u.protocol === 'data:' || u.protocol === 'blob:') return route.continue()
    if (u.origin !== url.origin) {
      external.push(u.origin)
      return route.abort('blockedbyclient')
    }
    if (u.pathname.startsWith('/api/')) {
      apis.push({ path: u.pathname, method: route.request().method() })
      return route.abort('blockedbyclient')
    }
    return route.continue()
  })
  const page = await ctx.newPage()
  const resources = [],
    pending = []
  page.on('response', (response) => {
    const u = new URL(response.url())
    if (u.origin !== url.origin || response.request().method() !== 'GET') return
    pending.push(
      response
        .body()
        .then((body) =>
          resources.push({
            path: u.pathname,
            status: response.status(),
            sha256: createHash('sha256').update(body).digest('hex'),
          }),
        )
        .catch((e) => resources.push({ path: u.pathname, error: String(e) })),
    )
  })
  page.setDefaultTimeout(15000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(url.href, { waitUntil: 'load', timeout: 60000 })
  await settled(page)
  return { ctx, page, external, apis, errors, resources, pending }
}
async function setView(page, mode) {
  if (mode !== 'room') await page.locator('#' + mode).click()
  await page.waitForFunction((mode) => window.formaRoom?.inspect().mode === mode, mode)
  if (mode !== 'list') await settled(page)
}
function actionLog(page) {
  const actions = []
  return {
    actions,
    async click(locator, name) {
      await locator.click()
      actions.push({ type: 'click', target: name })
    },
    async drag(point, dx, dy) {
      await page.mouse.move(point.x, point.y)
      await page.mouse.down()
      try {
        await page.mouse.move(point.x + dx, point.y + dy, { steps: 16 })
      } finally {
        await page.mouse.up()
      }
      actions.push({ type: 'drag', from: { x: point.x, y: point.y }, dx, dy, moveSteps: 16 })
    },
  }
}
async function shop(mode, round) {
  const setupStarted = performance.now()
  const { ctx, page, external, apis, errors, resources, pending } = await context()
  const log = actionLog(page)
  const record = { mode, round, task: 'select-nondefault-and-basket', actions: log.actions }
  try {
    await setView(page, mode)
    assert.equal((await read(page)).view.totalFen, 0)
    record.setupMs = performance.now() - setupStarted
    record.product = product
    const start = performance.now()
    if (mode === 'list') {
      const row = page.locator('#comparison tbody tr').filter({ hasText: product.name })
      assert.equal(await row.count(), 1)
      record.listRow = await row.innerText()
      await log.click(row.getByRole('button', { name: '试摆', exact: true }), 'comparison row 试摆')
    } else await log.click(page.locator(`[data-product="${product.key}"]`), 'shelf ' + product.name)
    await settled(page)
    const selected = await read(page)
    assert.equal(selected.view.focus.item.key, product.key)
    const selectedPrice = await page.locator('#price').innerText()
    assert.ok(selectedPrice.includes((product.priceFen / 100).toLocaleString('en-US')))
    await log.click(page.locator('#buy'), '加入购物篮')
    await settled(page)
    await log.click(page.locator('#basket'), '购物篮')
    const basketText = await page.locator('#contents').innerText()
    const s = await read(page)
    assert.equal(s.view.totalFen, product.priceFen)
    assert.equal(s.world.layout.focus, s.focus)
    assert.deepEqual(
      s.world.basket.map((x) => x.key),
      [product.key],
    )
    assert.ok(basketText.includes(product.name))
    assert.ok(basketText.includes((product.priceFen / 100).toLocaleString('en-US')))
    record.durationMs = performance.now() - start
    record.result = {
      key: product.key,
      selectedPrice,
      totalFen: s.view.totalFen,
      basket: s.world.basket.map((x) => ({ key: x.key })),
      basketText,
      modeAfterSelection: selected.mode,
    }
    record.limitation =
      mode === 'list' && selected.mode !== 'list'
        ? '列表的试摆按钮自动切到实景；购物篮操作在切换后的实景完成，不能称为全程列表完成。'
        : '货架和购物篮是共享控件；脚本计时包含渲染等待和自动化开销。'
    record.passed = true
  } catch (e) {
    record.passed = false
    record.error = e.stack ?? String(e)
    await page.screenshot({ path: resolve(out, `r${round}-${mode}-shop-failure.png`) }).catch(() => {})
  }
  record.actionCount = log.actions.length
  record.externalBlocked = external
  record.apiRequestsBlocked = apis
  record.pageErrors = errors
  if (errors.length || external.length || apis.length) record.passed = false
  await Promise.all(pending)
  record.resources = resources
  if (resources.some((r) => r.error)) record.passed = false
  await ctx.close()
  return record
}
async function obstruction(page) {
  return page.evaluate(() => {
    const api = window.formaRoom,
      s = api.inspect(),
      row = s.view.focus,
      rect = document.querySelector('#viewport').getBoundingClientRect()
    const actor = row.actor,
      center = api.project({ x: actor.pose.x, y: actor.model.height * 0.4, z: actor.pose.z }),
      choices = []
    for (let y = 8; y < 96; y++)
      for (let x = 1; x < 99; x++) {
        const q = { x: x / 100, y: y / 100 },
          hit = api.pick(q)
        if (!hit || hit.owner !== actor.owner) continue
        const client = { x: rect.x + q.x * rect.width, y: rect.y + q.y * rect.height }
        if (document.elementFromPoint(client.x, client.y)?.id !== 'viewport') continue
        choices.push({ client, q, hit, d: (q.x - center.x) ** 2 + (q.y - center.y) ** 2 })
      }
    choices.sort((a, b) => a.d - b.d)
    if (!choices.length) throw Error('no unobstructed visible sofa pixel')
    const start = api.project({ x: actor.pose.x, y: 0, z: actor.pose.z })
    const room = s.view.room,
      target = {
        x: Math.min(
          room.w - actor.model.shape.w * 0.5 - 0.2,
          (room.route[0].x + room.route.at(-1).x) / 2,
        ),
        z: room.d / 2,
      }
    const end = api.project({ ...target, y: 0 })
    return {
      point: choices[0].client,
      hit: choices[0].hit,
      start,
      target,
      dx: (end.x - start.x) * rect.width,
      dy: (end.y - start.y) * rect.height,
    }
  })
}
async function aisle(mode, round) {
  const setupStarted = performance.now()
  const { ctx, page, external, apis, errors, resources, pending } = await context()
  const fixture = actionLog(page),
    task = actionLog(page)
  const record = {
    mode,
    round,
    task: 'identify-and-repair-aisle',
    fixture: fixture.actions,
    actions: task.actions,
  }
  try {
    await setView(page, mode)
    if (mode === 'list') {
      const s = await read(page)
      record.result = {
        mode: s.mode,
        comparisonHeaders: await page.locator('#comparison th').allTextContents(),
        statusVisible: await page.locator('#status').isVisible(),
      }
      assert.equal(record.result.statusVisible, false)
      record.passed = null
      record.requiresViewChange = true
      record.limitation =
        '列表显示单件试摆余量，但隐藏当前布局通道状态与拖动操作；须切换实景或俯视后才能完成本项。'
    } else {
      await page.locator(`[data-product="${product.key}"]`).click()
      await settled(page)
      assert.equal((await read(page)).view.focus.item.key, product.key)
      record.product = product
      assert.equal((await read(page)).view.clear, true)
      const target = await obstruction(page)
      await fixture.drag(target.point, target.dx, target.dy)
      await settled(page)
      const blocked = await read(page)
      assert.equal(blocked.view.focus.blocked, true, 'dragged furniture must block aisle')
      assert.equal(blocked.view.clear, false)
      record.setupMs = performance.now() - setupStarted
      const start = performance.now()
      const beforeStatus = await page.locator('#status').innerText()
      assert.match(beforeStatus, /挡住通道/)
      record.fixtureResult = {
        target,
        pose: blocked.view.focus.object.pose,
        margin: blocked.view.focus.margin,
        clear: blocked.view.clear,
        status: beforeStatus,
      }
      await task.click(page.locator('#status'), '挡住通道')
      const panelText = await page.locator('#contents').innerText()
      assert.match(panelText, /挡住通道/)
      await task.click(
        page.locator('#panel').getByRole('button', { name: '多留 10 cm', exact: true }),
        '多留 10 cm',
      )
      await settled(page)
      const preview = await read(page)
      assert.ok(preview.proposals, 'recommendation is a preview')
      assert.ok(preview.view.focus.margin >= 0.1 - 1e-6, 'preview must meet 10 cm clearance')
      await task.click(page.locator('#adopt'), '采纳方案')
      await settled(page)
      const done = await read(page)
      assert.equal(done.view.clear, true)
      assert.ok(done.view.focus.margin >= 0.1 - 1e-6)
      record.durationMs = performance.now() - start
      record.result = {
        clear: done.view.clear,
        blocked: done.view.focus.blocked,
        margin: done.view.focus.margin,
        pose: done.view.focus.object.pose,
        status: await page.locator('#status').innerText(),
        panelText,
      }
      record.passed = true
      record.limitation =
        '摆出阻挡场景的真实拖动作为前置准备，耗时未计入识别与修复；诊断只用于坐标、等待及结果断言。'
    }
  } catch (e) {
    record.passed = false
    record.error = e.stack ?? String(e)
    await page.screenshot({ path: resolve(out, `r${round}-${mode}-aisle-failure.png`) }).catch(() => {})
  }
  record.fixtureActions = fixture.actions.length
  record.actionCount = task.actions.length
  record.externalBlocked = external
  record.apiRequestsBlocked = apis
  record.pageErrors = errors
  if (errors.length || external.length || apis.length) record.passed = false
  await Promise.all(pending)
  record.resources = resources
  if (resources.some((r) => r.error)) record.passed = false
  await ctx.close()
  return record
}
try {
  for (let round = 1; round <= rounds; round++) {
    product = products[(round - 1) % products.length]
    const order = round % 2 ? ['list', 'plan', 'room'] : ['room', 'plan', 'list']
    for (const mode of order) {
      console.log(`round ${round}/${rounds} ${mode} shopping`)
      results.push(await shop(mode, round))
    }
    for (const mode of order) {
      console.log(`round ${round}/${rounds} ${mode} aisle`)
      results.push(await aisle(mode, round))
    }
    const shopping = results.filter(
      (r) => r.round === round && r.task === 'select-nondefault-and-basket',
    )
    const spatial = results.filter(
      (r) => r.round === round && r.task === 'identify-and-repair-aisle' && r.mode !== 'list',
    )
    const samePose = (a, b) =>
      !!a && !!b && ['x', 'z', 'yaw'].every((key) => Math.abs(a[key] - b[key]) < 0.001)
    const fixtureSame =
      spatial.length === 2 && samePose(spatial[0].fixtureResult?.pose, spatial[1].fixtureResult?.pose)
    const repairedPoseSame =
      spatial.length === 2 && samePose(spatial[0].result?.pose, spatial[1].result?.pose)
    const outcomes = {
      round,
      fixtureSame,
      repairedPoseSame,
      shoppingSame:
        shopping.length === 3 &&
        shopping.every(
          (r) =>
            r.passed &&
            r.result?.key === product.key &&
            r.result?.totalFen === product.priceFen &&
            JSON.stringify(r.result?.basket) === JSON.stringify([{ key: product.key }]),
        ),
      aisleSame:
        spatial.length === 2 &&
        fixtureSame &&
        repairedPoseSame &&
        spatial.every(
          (r) => r.passed && r.result?.clear && !r.result.blocked && r.result.margin >= 0.1 - 1e-6,
        ),
    }
    results.push({
      task: 'cross-view-assertions',
      ...outcomes,
      passed: outcomes.shoppingSame && outcomes.aisleSame,
    })
    await writeFile(
      resolve(out, smoke ? 'smoke.json' : 'compare.json'),
      JSON.stringify(
        {
          createdAt: new Date().toISOString(),
          url: url.href,
          browser: browser.version(),
          configuration: {
            smoke,
            rounds,
            viewport: [1440, 900],
            dpr: 1,
            products,
            order: 'alternating view order; fresh isolated context per task',
            measurement:
              'Scripted wall time, separate setupMs including local load and fixture; not human efficiency. No live collection or calibration.',
          },
          results,
        },
        null,
        2,
      ) + '\n',
    )
  }
} finally {
  await browser.close()
}
console.log(
  JSON.stringify(
    {
      output: resolve(out, smoke ? 'smoke.json' : 'compare.json'),
      results: results.map(
        ({ mode, task, passed, error, requiresViewChange, durationMs, actionCount }) => ({
          mode,
          task,
          passed,
          error,
          requiresViewChange,
          durationMs,
          actionCount,
        }),
      ),
    },
    null,
    2,
  ),
)
if (results.some((r) => r.passed === false)) process.exitCode = 1
