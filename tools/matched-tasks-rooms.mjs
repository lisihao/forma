/** Paired local-room and price-only pilot. Never writes application state outside fresh browser contexts. */
import { chromium } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { createHash } from 'node:crypto'

const smoke = process.argv.includes('--smoke')
const url = new URL(
  process.env.FORMA_HOME_URL ?? new URL('home.html', process.env.FORMA_URL ?? 'http://127.0.0.1:5350/'),
)
if (
  url.protocol !== 'http:' ||
  !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
  url.username ||
  url.password
)
  throw Error('expected credential-free loopback HTTP URL')
url.search = '?diagnostics&fresh&persist=off'
const out = resolve('.local/closure/matched/rooms')
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const scenarios = [
  {
    id: 'A',
    w: 5.6,
    d: 3.4,
    start: 4.22,
    end: 5.12,
    product: { key: '49640252', name: 'LANDSKRONA', priceFen: 409900 },
  },
  {
    id: 'B',
    w: 6.2,
    d: 4.0,
    start: 4.3,
    end: 5.3,
    product: { key: '79443373', name: 'VISKAFORS', priceFen: 499900 },
  },
  {
    id: 'C',
    w: 5.0,
    d: 3.6,
    start: 3.6,
    end: 4.6,
    product: { key: '19443050', name: 'KIVIK', priceFen: 249900 },
  },
]
const products = scenarios.map((s) => s.product)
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

// The same built-in photo and lens markers are retained; only room and route dimensions vary.
// Each field is entered through the actual calibration dialog and timed as setup.
async function configure(page, scenario) {
  const t = performance.now()
  await page.locator('#photo').click()
  await page.getByRole('button', { name: '调整标定和通道', exact: true }).click()
  for (const [label, value] of [
    ['后墙宽度（米）', scenario.w],
    ['房间进深（米）', scenario.d],
    ['入口中心（距左墙，米）', scenario.start],
    ['出口中心（距左墙，米）', scenario.end],
  ]) {
    const field = page.getByLabel(label, { exact: true })
    await field.fill(String(value))
    await field.press('Tab')
  }
  await page.getByRole('button', { name: '按实测尺寸生成', exact: true }).click()
  await page.waitForFunction(
    (s) => {
      const r = window.formaRoom?.inspect().view.room
      return r?.w === s.w && r?.d === s.d && r.route[0].x === s.start && r.route.at(-1).x === s.end
    },
    scenario,
    { timeout: 20000 },
  )
  await settled(page)
  const r = (await read(page)).view.room
  assert.equal(r.clearance, 0.9)
  return {
    ms: performance.now() - t,
    room: r,
    actions: [
      'open room',
      'open calibration',
      'enter width',
      'enter depth',
      'enter entrance',
      'enter exit',
      'generate',
    ],
  }
}
async function finalize(env, record) {
  record.externalBlocked = env.external
  record.apiRequestsBlocked = env.apis
  record.pageErrors = env.errors
  await Promise.all(env.pending)
  record.resources = env.resources
  if (env.external.length || env.apis.length || env.errors.length || env.resources.some((x) => x.error))
    record.passed = false
  await env.ctx.close()
  return record
}
async function repair(scenario, mode, round) {
  const begun = performance.now(),
    env = await context(),
    page = env.page,
    rec = { scenario: scenario.id, mode, round, task: 'aisle', product: scenario.product }
  rec.pageSetupMs = performance.now() - begun
  try {
    rec.calibration = await configure(page, scenario)
    const viewStart = performance.now()
    await setView(page, mode)
    await page.locator(`[data-product="${scenario.product.key}"]`).click()
    await settled(page)
    assert.equal((await read(page)).view.focus.item.key, scenario.product.key)
    rec.viewAndProductMs = performance.now() - viewStart
    const fixture = actionLog(page),
      fixtureStart = performance.now(),
      initial = await read(page)
    assert.equal(initial.view.clear, true)
    const target = await obstruction(page)
    await fixture.drag(target.point, target.dx, target.dy)
    await settled(page)
    const blocked = await read(page)
    assert.equal(blocked.view.focus.blocked, true)
    assert.equal(blocked.view.clear, false)
    rec.fixtureMs = performance.now() - fixtureStart
    rec.fixtureActions = fixture.actions
    rec.fixturePose = blocked.view.focus.object.pose
    rec.fixtureMargin = blocked.view.focus.margin
    rec.target = target
    const task = actionLog(page),
      taskStart = performance.now()
    const status = await page.locator('#status').innerText()
    assert.match(status, /挡住通道/)
    await task.click(page.locator('#status'), '挡住通道')
    await task.click(
      page.locator('#panel').getByRole('button', { name: '多留 10 cm', exact: true }),
      '多留 10 cm',
    )
    await settled(page)
    const preview = await read(page)
    assert.ok(preview.proposals)
    assert.ok(preview.view.focus.margin >= 0.1 - 1e-6)
    await task.click(page.locator('#adopt'), '采纳方案')
    await settled(page)
    const done = await read(page)
    assert.equal(done.view.clear, true)
    assert.equal(done.view.focus.blocked, false)
    assert.ok(done.view.focus.margin >= 0.1 - 1e-6)
    rec.repairMs = performance.now() - taskStart
    rec.actions = task.actions
    rec.result = {
      pose: done.view.focus.object.pose,
      margin: done.view.focus.margin,
      clear: done.view.clear,
    }
    rec.totalMs = performance.now() - begun
    rec.passed = true
  } catch (e) {
    rec.passed = false
    rec.error = e.stack ?? String(e)
    await page
      .screenshot({ path: resolve(out, `${scenario.id}-${round}-${mode}-failure.png`) })
      .catch(() => {})
  }
  return finalize(env, rec)
}
async function priceOnly(scenario) {
  const begun = performance.now(),
    env = await context(),
    page = env.page,
    rec = { scenario: scenario.id, task: 'price-only', mode: 'list' }
  rec.pageSetupMs = performance.now() - begun
  try {
    rec.calibration = await configure(page, scenario)
    const t = performance.now()
    await page.locator('#list').click()
    await page.locator('#comparison tbody tr').first().waitFor({ state: 'visible' })
    // Read only visible table cells. No basket, trial, or purchase action is requested; the app may compute layout values while rendering the list.
    const rows = []
    for (const p of products) {
      const row = page.locator('#comparison tbody tr').filter({ hasText: p.name })
      assert.equal(await row.count(), 1)
      const cells = await row.locator('td').allTextContents()
      assert.equal(cells.length, 6)
      const raw = cells[1]
      assert.match(raw, /¥/)
      const value = Number(raw.replace(/[^0-9.]/g, ''))
      assert.equal(Math.round(value * 100), p.priceFen)
      rows.push({ name: p.name, displayPrice: raw, priceFen: Math.round(value * 100) })
    }
    rows.sort((a, b) => a.priceFen - b.priceFen)
    assert.equal(rows[0].name, 'KIVIK')
    rec.compareMs = performance.now() - t
    rec.actions = [{ type: 'click', target: 'list' }]
    rec.result = { rows, cheapest: rows[0].name }
    rec.totalMs = performance.now() - begun
    rec.passed = true
  } catch (e) {
    rec.passed = false
    rec.error = e.stack ?? String(e)
    await page.screenshot({ path: resolve(out, `${scenario.id}-price-failure.png`) }).catch(() => {})
  }
  return finalize(env, rec)
}
const samePose = (a, b) => !!a && !!b && ['x', 'z', 'yaw'].every((k) => Math.abs(a[k] - b[k]) < 0.001)
try {
  for (const scenario of smoke ? scenarios.slice(0, 1) : scenarios) {
    results.push(await priceOnly(scenario))
    for (let round = 1; round <= 2; round++) {
      const order = round === 1 ? ['plan', 'room'] : ['room', 'plan']
      for (const mode of order) {
        console.log(`${scenario.id} round ${round} ${mode}`)
        results.push(await repair(scenario, mode, round))
      }
      const p = results.find(
          (x) => x.scenario === scenario.id && x.round === round && x.mode === 'plan',
        ),
        r = results.find((x) => x.scenario === scenario.id && x.round === round && x.mode === 'room')
      results.push({
        scenario: scenario.id,
        round,
        task: 'paired-assertions',
        fixtureSame: samePose(p.fixturePose, r.fixturePose),
        resultSame: samePose(p.result?.pose, r.result?.pose),
        passed: !!(
          p.passed &&
          r.passed &&
          samePose(p.fixturePose, r.fixturePose) &&
          samePose(p.result?.pose, r.result?.pose)
        ),
      })
    }
    await writeFile(
      resolve(out, smoke ? 'smoke.json' : 'rooms.json'),
      JSON.stringify(
        {
          createdAt: new Date().toISOString(),
          url: url.href,
          browser: browser.version(),
          configuration: {
            scenarios,
            viewport: [1440, 900],
            dpr: 1,
            order: 'two paired runs, order reversed; fresh isolated context per task',
            scope:
              'same built-in photo and lens markers, manually entered assumed room and route values; no real measurements or network collection',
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
      output: resolve(out, smoke ? 'smoke.json' : 'rooms.json'),
      results: results.map(
        ({
          scenario,
          round,
          mode,
          task,
          passed,
          error,
          pageSetupMs,
          calibration,
          viewAndProductMs,
          fixtureMs,
          repairMs,
          compareMs,
          totalMs,
          result,
        }) => ({
          scenario,
          round,
          mode,
          task,
          passed,
          error,
          pageSetupMs,
          calibrationMs: calibration?.ms,
          viewAndProductMs,
          fixtureMs,
          repairMs,
          compareMs,
          totalMs,
          result,
        }),
      ),
    },
    null,
    2,
  ),
)
if (results.some((r) => r.passed === false)) process.exitCode = 1
