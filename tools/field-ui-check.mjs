#!/usr/bin/env node
import assert from 'node:assert/strict'
import { mkdir, writeFile, readFile, access } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const root = resolve(import.meta.dirname, '..')
const output = resolve(process.env.FORMA_OUT || join(root, 'test-results/field-ui'))
const fileMode = process.argv.includes('--file')
if (process.argv.slice(2).some((arg) => arg !== '--file'))
  throw Error('Usage: node tools/field-ui-check.mjs [--file]')
let address
if (fileMode) {
  const file = join(root, 'deliverables/Forma/Forma-Field.html')
  await access(file)
  address = pathToFileURL(file)
} else {
  address = new URL(process.env.FORMA_URL || 'http://127.0.0.1:5350')
  if (
    !['http:', 'https:'].includes(address.protocol) ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(address.hostname) ||
    address.username ||
    address.password
  )
    throw Error('FORMA_URL must be an unauthenticated loopback HTTP(S) URL')
  if (address.pathname === '/' || !address.pathname) address.pathname = '/field.html'
}
address.search = '?fresh&diagnostics'
await mkdir(output, { recursive: true })
const summary = {
  url: address.href,
  mode: fileMode ? 'file' : 'loopback',
  steps: [],
  errors: [],
  expectedCpuErrors: [],
  screenshots: [],
  complete: false,
}
const executablePath =
  process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--use-gl=angle', '--use-angle=metal', '--enable-webgl', '--ignore-gpu-blocklist'],
})
const contexts = []
let currentPage
function monitor(page, label, cpu = false) {
  page.on('pageerror', (error) =>
    summary.errors.push(`${label}: pageerror: ${error.stack || error.message}`),
  )
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const text = message.text()
    if (cpu && /WebGLRenderer: Error creating WebGL context/i.test(text))
      summary.expectedCpuErrors.push(`${label}: ${text}`)
    else summary.errors.push(`${label}: console: ${text}`)
  })
  page.on('crash', () => summary.errors.push(`${label}: page crashed`))
}
async function context(options = {}, cpu = false, setup = {}) {
  const ctx = await browser.newContext({ acceptDownloads: true, ...options })
  contexts.push(ctx)
  await ctx.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (['data:', 'blob:'].includes(url.protocol)) return route.continue()
    if (!fileMode && url.origin === address.origin && !url.pathname.startsWith('/api/'))
      return route.continue()
    if (fileMode && url.protocol === 'file:') return route.continue()
    summary.errors.push(`blocked unexpected request: ${url.origin}${url.pathname}`)
    return route.abort()
  })
  if (cpu)
    await ctx.addInitScript(() => {
      const getContext = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
        if (['webgl', 'webgl2', 'experimental-webgl'].includes(kind)) return null
        return getContext.call(this, kind, ...args)
      }
    })
  if (setup.ignoreAbort)
    await ctx.addInitScript(() => {
      // Emulate a transport whose result may arrive after cancellation. This
      // deliberately ignores AbortSignal only for the intercepted fixture.
      const original = window.fetch
      window.fetch = (input, init) => {
        const request =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        if (!request.endsWith('/api/models/author')) return original(input, init)
        const { signal: _ignored, ...rest } = init ?? {}
        return original(input, rest).then((response) => {
          const json = response.json.bind(response)
          response.json = async () => {
            const value = await json()
            window.__fixtureConsumed = true
            return value
          }
          return response
        })
      }
    })
  const page = await ctx.newPage()
  monitor(page, cpu ? 'cpu' : options.isMobile ? 'mobile' : 'desktop', cpu)
  currentPage = page
  const target = new URL(address.href)
  if (setup.group !== undefined) {
    target.searchParams.set('group', String(setup.group))
    target.searchParams.set('automation', '')
  }
  await page.goto(target.href, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => !!window.__field?.spec, null, { timeout: 20000 })
  assert.equal((await snapshot(page)).phase, 'free')
  return page
}
const snapshot = (page) => page.evaluate(() => structuredClone(window.__field))
const slots = (state) => state.spec.slots
const button = (page, name) => page.getByRole('button', { name, exact: true })
async function step(name, action) {
  await action()
  summary.steps.push({ name, ok: true })
  console.log(`PASS ${name}`)
}
async function shot(page, name) {
  const target = join(output, name + '.png')
  await page.screenshot({ path: target })
  summary.screenshots.push(target)
}
async function closeDialog(page) {
  await button(page, '关闭').click()
}
async function reset(page) {
  await button(page, '更多操作').click()
  await page.getByRole('button', { name: /恢复最初清单/ }).click()
  await page.waitForFunction(() => !document.querySelector('#sheet').open)
}
async function selectPending(page, smallest = false, touch = false) {
  const state = await snapshot(page)
  const pending = [...state.assessment.pending]
  if (smallest)
    pending.sort(
      (a, b) =>
        state.spec.items.find((item) => item.id === a).massT -
        state.spec.items.find((item) => item.id === b).massT,
    )
  for (const id of pending) {
    const cargo = page.locator('#manifest [data-cargo]').filter({ hasText: id }).first()
    if (await cargo.count()) {
      await cargo.scrollIntoViewIfNeeded()
      if (touch) await cargo.tap()
      else await cargo.click()
      return id
    }
  }
  throw Error('No pending cargo button found')
}
async function findSlot(page, predicate) {
  const headers = page.locator('#two .flat-plan__header')
  for (let i = 0; i < (await headers.count()); i++) {
    const item = headers.nth(i)
    const label = (await item.getAttribute('aria-label')) || ''
    if (predicate(label)) return { index: Number(await item.getAttribute('data-slot')), label }
  }
  return undefined
}
async function slot(page, index) {
  const node = page.locator(`#two .flat-plan__header[data-slot="${index}"]`)
  await node.scrollIntoViewIfNeeded()
  return node
}
async function drag(page, source, target) {
  await source.scrollIntoViewIfNeeded()
  await target.scrollIntoViewIfNeeded()
  const a = await source.boundingBox(),
    b = await target.boundingBox()
  assert.ok(a && b, 'Both drag endpoints must have visible bounds')
  const ax = a.x + a.width / 2,
    ay = a.y + a.height / 2
  const bx = b.x + b.width / 2,
    by = b.y + b.height / 2
  await page.mouse.move(ax, ay)
  await page.mouse.down()
  await page.mouse.move(ax + (bx - ax) * 0.3, ay + (by - ay) * 0.3, { steps: 5 })
  await page.mouse.move(bx, by, { steps: 14 })
  await page.mouse.up()
}
try {
  const page = await context({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
  let initial
  await step('initial real 3D scene and inventory', async () => {
    await page.waitForFunction(
      () =>
        window.__field.mode === '3d' && window.__field.draws > 0 && window.__field.stats?.triangles > 0,
      null,
      { timeout: 20000 },
    )
    initial = await snapshot(page)
    assert.equal(initial.spec.items.length, 10)
    assert.equal(initial.spec.plan.site, 'vessel')
    assert.ok(initial.buffer[0] > 0 && initial.buffer[1] > 0)
    assert.equal(await page.locator('#three canvas').count(), 1)
    await shot(page, 'desktop-initial-3d')
  })
  await step('drag a pending item onto a visible 3D slot and undo', async () => {
    const id = await selectPending(page, true)
    const candidate = page.locator('#three .dock-label.available[data-flag="open"]').first()
    await candidate.waitFor({ state: 'visible' })
    const index = Number(await candidate.getAttribute('data-slot'))
    await page.locator(`#manifest [data-cargo="${id}"]`).click()
    await drag(
      page,
      page.locator(`#manifest [data-cargo="${id}"]`),
      page.locator(`#three .dock-label[data-slot="${index}"]`),
    )
    await page.waitForFunction(({ id, index }) => window.__field.spec.slots[index].includes(id), {
      id,
      index,
    })
    await shot(page, 'desktop-3d-after-drag')
    await button(page, '撤销').click()
    assert.deepEqual((await snapshot(page)).spec, initial.spec)
  })
  await step('2D and 3D share the same manifest and positions', async () => {
    await button(page, '二维货位').click()
    let state = await snapshot(page)
    assert.equal(state.mode, '2d')
    assert.deepEqual(state.spec, initial.spec)
    assert.equal(await page.locator('#two .flat-plan__cell').count(), initial.spec.slots.length)
    await button(page, '三维场景').click()
    state = await snapshot(page)
    assert.equal(state.mode, '3d')
    assert.deepEqual(state.spec, initial.spec)
    await button(page, '二维货位').click()
    await shot(page, 'desktop-initial-2d')
  })
  let afterDrag
  await step('drag one pending cargo onto an allowed slot', async () => {
    const id = await selectPending(page, true)
    const target = await findSlot(
      page,
      (text) => text.includes('0 /') && text.includes('可放入') && !text.includes('不可放入'),
    )
    assert.ok(target, 'A permitted target should be visible for selected cargo')
    await page.locator(`#manifest [data-cargo="${id}"]`).click()
    await drag(page, page.locator(`#manifest [data-cargo="${id}"]`), await slot(page, target.index))
    await page.waitForFunction(({ id, index }) => window.__field.spec.slots[index].includes(id), {
      id,
      index: target.index,
    })
    afterDrag = await snapshot(page)
    assert.equal(afterDrag.assessment.pending.length, initial.assessment.pending.length - 1)
    assert.ok(afterDrag.spec.slots[target.index].includes(id))
    await shot(page, 'desktop-after-drag')
  })
  await step('undo and redo restore exact slot arrangements', async () => {
    await button(page, '撤销').click()
    assert.deepEqual(slots(await snapshot(page)), slots(initial))
    await button(page, '重做').click()
    assert.deepEqual(slots(await snapshot(page)), slots(afterDrag))
  })
  await step('overweight drop is rejected; click selection can place another cargo', async () => {
    const before = await snapshot(page)
    const id = await selectPending(page)
    const bad = await findSlot(
      page,
      (text) => /不可放入/.test(text) && /(?:限重|承重|重量|超重)/.test(text),
    )
    assert.ok(bad, 'A visible overweight target with a reason is required')
    await (await slot(page, bad.index)).click()
    assert.deepEqual(slots(await snapshot(page)), slots(before))
    await page.locator('#toast').waitFor({ state: 'visible' })
    assert.match(await page.locator('#toast').innerText(), /(?:限重|承重|重量|超重)/)
    const good = await findSlot(page, (text) => text.includes('可放入') && !text.includes('不可放入'))
    assert.ok(good, 'An allowed target remains available')
    await (await slot(page, good.index)).click()
    await page.waitForFunction(({ id, index }) => window.__field.spec.slots[index].includes(id), {
      id,
      index: good.index,
    })
    assert.equal((await snapshot(page)).assessment.pending.length, before.assessment.pending.length - 1)
  })
  await step('submit reports the actual assessment', async () => {
    const state = await snapshot(page)
    assert.equal(state.assessment.complete, false, 'This arrangement should fail the balance check')
    await page.locator('#submit').click()
    await page.locator('#sheet[open]').waitFor()
    assert.equal(
      await page.locator('#sheetTitle').innerText(),
      state.assessment.complete ? '核验通过' : '还有问题需要处理',
    )
    await closeDialog(page)
  })
  await step('reset restores initial positions and inventory', async () => {
    await reset(page)
    assert.deepEqual((await snapshot(page)).spec, initial.spec)
  })
  let savedState
  await step('run local solver and adopt its first proposed move', async () => {
    const before = await snapshot(page)
    await button(page, '试算').click()
    const adopt = button(page, '采用第一步')
    await adopt.waitFor({ state: 'visible', timeout: 30000 })
    const text = await page.locator('#panel').innerText()
    assert.match(text, /0 tokens/)
    const proposed = text.match(/1\.\s+([^\s]+)\s+.+?\s+→\s+([AB]\d+|待装)/)
    assert.ok(proposed, 'Visible proposal must identify the first move and destination')
    await adopt.click()
    savedState = await snapshot(page)
    assert.notDeepEqual(slots(savedState), slots(before))
    const [id, dest] = proposed.slice(1)
    const index =
      dest === '待装'
        ? -1
        : (dest[0] === 'B' ? savedState.spec.plan.columns : 0) + Number(dest.slice(1)) - 1
    assert.equal(
      savedState.spec.slots.findIndex((s) => s.includes(id)),
      index,
    )
  })
  await step('export and reimport a replayable JSON archive through file controls', async () => {
    await button(page, '更多操作').click()
    const pending = page.waitForEvent('download')
    await page.getByRole('button', { name: /导出可运行脚本/ }).click()
    const download = await pending
    const filename = join(output, 'exported-stack.json')
    await download.saveAs(filename)
    await closeDialog(page)
    await reset(page)
    assert.notDeepEqual(slots(await snapshot(page)), slots(savedState))
    await button(page, '更多操作').click()
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: /导入应用或清单/ }).click()
    await (await chooser).setFiles(filename)
    await page.getByRole('heading', { name: '检查导入的应用' }).waitFor()
    await button(page, '采用导入').click()
    assert.deepEqual((await snapshot(page)).spec, savedState.spec)
    assert.deepEqual((await snapshot(page)).assessment, savedState.assessment)
  })
  await step('complete the proposed moves and submit a valid manifest', async () => {
    for (let count = 0; count < 12 && !(await snapshot(page)).assessment.complete; count++) {
      const before = slots(await snapshot(page))
      await button(page, '试算').click()
      await button(page, '采用第一步').waitFor({ state: 'visible', timeout: 30000 })
      await button(page, '采用第一步').click()
      assert.notDeepEqual(
        slots(await snapshot(page)),
        before,
        'The adopted step must change the placement',
      )
    }
    assert.equal(
      (await snapshot(page)).assessment.complete,
      true,
      'The visible solver steps should reach a valid arrangement',
    )
    await page.locator('#submit').click()
    assert.equal(await page.locator('#sheetTitle').innerText(), '核验通过')
    assert.equal(await page.getByRole('button', { name: /导出配载单/ }).isVisible(), true)
    await closeDialog(page)
  })
  for (const [value, title] of [
    ['yard', '露天堆场'],
    ['rail', '铁路平车'],
  ]) {
    await step(`edit rules and adopt ${title}`, async () => {
      const before = await snapshot(page)
      await button(page, '改规则').click()
      await page.locator('#sheet select').selectOption(value)
      await page.locator('#acceptPlan').check()
      await page.locator('#adoptPlan').click()
      const after = await snapshot(page)
      assert.equal(after.spec.plan.site, value)
      assert.deepEqual(after.spec.items, before.spec.items)
      assert.match(await page.locator('#sceneTitle').innerText(), new RegExp(title))
    })
  }
  const mobile = await context({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
  })
  await step('mobile 390×844 tap selects and places pending cargo', async () => {
    await button(mobile, '二维货位').tap()
    const before = await snapshot(mobile)
    const id = await selectPending(mobile, false, true)
    const good = await findSlot(mobile, (text) => text.includes('可放入') && !text.includes('不可放入'))
    assert.ok(good)
    await (await slot(mobile, good.index)).tap()
    await mobile.waitForFunction(({ id, index }) => window.__field.spec.slots[index].includes(id), {
      id,
      index: good.index,
    })
    assert.equal(
      (await snapshot(mobile)).assessment.pending.length,
      before.assessment.pending.length - 1,
    )
    await shot(mobile, 'mobile-after-placement')
  })
  const cpu = await context({ viewport: { width: 1440, height: 900 } }, true)
  await step('blocked WebGL automatically falls back to interactive 2D', async () => {
    const before = await snapshot(cpu)
    assert.equal(before.mode, '2d')
    assert.equal(await button(cpu, '三维场景').isDisabled(), true)
    const id = await selectPending(cpu)
    const good = await findSlot(cpu, (text) => text.includes('可放入') && !text.includes('不可放入'))
    assert.ok(good)
    await (await slot(cpu, good.index)).click()
    await cpu.waitForFunction(({ id, index }) => window.__field.spec.slots[index].includes(id), {
      id,
      index: good.index,
    })
    await shot(cpu, 'cpu-fallback-2d')
  })
  await step('WebGL context loss archives the active trial and restores interactive 2D', async () => {
    const trial = await context({ viewport: { width: 1440, height: 900 } }, false, { group: 2 })
    await button(trial, '二维货位').click()
    const id = await selectPending(trial)
    const good = await findSlot(trial, (text) => text.includes('可放入') && !text.includes('不可放入'))
    assert.ok(good)
    await (await slot(trial, good.index)).click()
    const before = await snapshot(trial)
    assert.ok(before.spec.slots[good.index].includes(id))
    await button(trial, '计时对照').click()
    assert.match(await trial.locator('#panel').innerText(), /先使用\s*三维/)
    await button(trial, '同意并开始').click()
    await trial.waitForFunction(
      () => window.__field.phase === 'running' && window.__field.mode === '3d',
    )
    const lost = await trial.locator('#three canvas').evaluate((canvas) => {
      const gl = canvas.getContext('webgl2')
      const ext = gl?.getExtension('WEBGL_lose_context')
      if (!ext) return false
      ext.loseContext()
      return true
    })
    assert.equal(lost, true, 'The browser must expose WEBGL_lose_context')
    await trial.getByRole('heading', { name: '对照结果' }).waitFor()
    assert.match(await trial.locator('#panel').innerText(), /绘制中断/)
    assert.equal((await snapshot(trial)).phase, 'done')
    const downloadPromise = trial.waitForEvent('download')
    await button(trial, '导出操作记录').click()
    const exported = await downloadPromise
    const filename = join(output, 'render-error-study.json')
    await exported.saveAs(filename)
    const record = JSON.parse(await readFile(filename, 'utf8'))
    assert.equal(record.participant, 'automation')
    assert.equal(record.group, 2)
    assert.equal(record.trials.length, 1)
    assert.equal(record.trials[0].events.at(-1).event.type, 'renderError')
    assert.deepEqual((await snapshot(trial)).latest, record)
    await button(trial, '回到自由操作').click()
    const after = await snapshot(trial)
    assert.equal(after.phase, 'free')
    assert.equal(after.mode, '2d')
    assert.deepEqual(after.spec, before.spec)
    assert.equal(await button(trial, '三维场景').isDisabled(), true)
    const pending = await selectPending(trial)
    const target = await findSlot(
      trial,
      (text) => text.includes('可放入') && !text.includes('不可放入'),
    )
    assert.ok(target)
    await (await slot(trial, target.index)).click()
    await trial.waitForFunction(
      ({ pending, target }) => window.__field.spec.slots[target].includes(pending),
      {
        pending,
        target: target.index,
      },
    )
    await shot(trial, 'context-loss-recovered-2d')
  })
  if (!fileMode)
    await step('cancelled generation ignores a delayed intercepted fixture', async () => {
      const page = await context({ viewport: { width: 1440, height: 900 } }, false, {
        ignoreAbort: true,
      })
      const replay = JSON.parse(await readFile(join(root, 'examples/field/replay.json'), 'utf8'))
      let release, responded
      const gate = new Promise((resolve) => {
        release = resolve
      })
      const settled = new Promise((resolve, reject) => {
        responded = { resolve, reject }
      })
      let calls = 0
      await page.route('**/api/models/author', async (route) => {
        try {
          calls++
          await gate
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(replay.receipt),
          })
          responded.resolve()
        } catch (error) {
          responded.reject(error)
        }
      })
      await page.locator('#ask').fill(replay.prompt)
      const incoming = page.waitForRequest((request) => request.url().endsWith('/api/models/author'))
      await button(page, '本机生成').click()
      await incoming
      await page.getByRole('heading', { name: '正在本机生成' }).waitFor()
      await button(page, '停止生成').click()
      assert.equal(await page.locator('#sheet').isVisible(), false)
      await button(page, '二维货位').click()
      const id = await selectPending(page)
      const good = await findSlot(page, (text) => text.includes('可放入') && !text.includes('不可放入'))
      assert.ok(good)
      await (await slot(page, good.index)).click()
      const beforeLateResponse = await snapshot(page)
      assert.ok(beforeLateResponse.spec.slots[good.index].includes(id))
      const incomingResponse = page.waitForResponse((response) =>
        response.url().endsWith('/api/models/author'),
      )
      release()
      await settled
      // Wait until browser-side fetch has received and parsed the response.
      await incomingResponse
      await page.waitForFunction(() => window.__fixtureConsumed === true)
      assert.equal(calls, 1)
      assert.deepEqual((await snapshot(page)).spec, beforeLateResponse.spec)
      assert.deepEqual((await snapshot(page)).source, beforeLateResponse.source)
      assert.equal(await page.locator('#sheet').isVisible(), false)
      assert.equal((await snapshot(page)).phase, 'free')
      await button(page, '生成记录').click()
      assert.match(await page.locator('#panel').innerText(), /已取消，未采用/)
      await shot(page, 'cancelled-fixture-late-response')
    })
  assert.deepEqual(summary.errors, [], 'Unexpected browser errors or blocked requests')
  summary.complete = true
} catch (error) {
  summary.errors.push(error?.stack || String(error))
  if (currentPage) await shot(currentPage, 'failure').catch(() => {})
  process.exitCode = 1
} finally {
  for (const ctx of contexts) await ctx.close().catch(() => {})
  await browser.close()
  await writeFile(join(output, 'result.json'), JSON.stringify(summary, null, 2) + '\n')
  console.log(JSON.stringify(summary, null, 2))
}
