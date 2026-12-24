/** Exercise modelling, measurement and a reversible multi-object solve using the
 * same Studio as a blank project, a model-authored application and a file export. */
import { strict as assert } from 'node:assert'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { studioBrowser } from './studio-browser.mjs'
const flag = (name) => process.argv.includes('--' + name)
const file = flag('file'),
  cpu = flag('cpu'),
  mobile = flag('mobile'),
  device = flag('device'),
  record = flag('video')
const variant = [
  device ? 'device' : file ? 'file' : 'data',
  cpu ? 'cpu' : 'gpu',
  mobile ? 'mobile' : 'desktop',
].join('-')
const out = resolve(process.env.FORMA_OUT ?? 'test-results/spatial-models', variant)
await mkdir(out, { recursive: true })
const target = file
  ? pathToFileURL(resolve(process.env.FORMA_FILE ?? 'deliverables/Forma/Forma-Optics.html'))
  : new URL('studio.html', process.env.FORMA_URL ?? 'http://127.0.0.1:5350/')
if (
  !file &&
  (target.hostname !== '127.0.0.1' || target.username || target.password || target.protocol !== 'http:')
)
  throw Error('仅用本机服务')
if (file && device) throw Error('独立应用不请求模型')
target.search =
  '?fresh&persist=off&diagnostics&optics' + (device ? '&blank' : file ? '&offline' : '&blank&offline')
const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--mute-audio', ...(cpu ? ['--disable-gpu', '--disable-webgl', '--disable-3d-apis'] : [])],
})
const context = await browser.newContext({
  viewport,
  deviceScaleFactor: 1,
  isMobile: mobile,
  hasTouch: mobile,
  locale: 'zh-CN',
  offline: file,
  acceptDownloads: true,
  ...(record ? { recordVideo: { dir: out, size: viewport } } : {}),
})
const page = await context.newPage()
page.setDefaultTimeout(cpu ? 30000 : 17000)
const { fire, settle, snapshot, adopt, drag, changeState, editVariable } = studioBrowser(page, {
  mobile,
  record,
})
const errors = [],
  attempts = [],
  steps = []
let result = { variant, steps, attempts, errors }
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text().slice(0, 240))
})
page.on('request', (req) => {
  const u = new URL(req.url())
  if (!['file:', 'blob:', 'data:'].includes(u.protocol) && (file || u.origin !== target.origin))
    errors.push('unexpected origin ' + u.origin)
  if (u.pathname === '/api/models/author') attempts.push(req.postDataJSON())
})
const hold = (ms) => (record ? page.waitForTimeout(ms) : Promise.resolve())
async function shot(name) {
  await settle()
  await page.screenshot({ path: join(out, name + '.jpg'), quality: 94, animations: 'disabled' })
  await hold(1000)
}
function summarize(s) {
  return {
    distance: s.frame.inputs.u.value,
    other: s.frame.inputs.v.value,
    values: s.frame.values,
    lux: s.frame.current?.terms[0].left,
    score: s.frame.current?.score,
    met: s.frame.current?.feasible,
  }
}
function check(s) {
  const { a, b } = s.frame.values
  const { u, v, k, t } = s.frame.inputs
  const demand = (x, y) => k.value * (x / u.value ** 2 + y / v.value ** 2)
  assert.ok(Math.abs(demand(a, b) - s.frame.current.terms[0].left) < 1e-6)
  assert.equal(s.frame.current.score, a + b)
  assert.equal(s.frame.current.feasible, demand(a, b) >= t.value)
  assert.equal(s.lights.length, 2)
  for (const [name, c] of Object.entries(s.frame.controls)) {
    const l = s.lights.find((l) => l.id === c.id)
    assert.equal(l.intensity, c.value * 24)
    const subject = s.state.layout.objects.find((o) => o.key === 'subject')
    const distance = Math.hypot(
      subject.pose.x - l.position.x,
      subject.pose.z - l.position.z,
      0.76 - l.position.y,
    )
    assert.ok(Math.abs(distance - (name === 'a' ? u : v).value) < 1e-7)
  }
  let cost = Infinity,
    feasible = 0
  for (let x = 0; x <= 80; x += 5)
    for (let y = 0; y <= 80; y += 5)
      if (demand(x, y) >= t.value) {
        cost = Math.min(cost, x + y)
        feasible++
      }
  return { cost, feasible }
}
try {
  await page.goto(target.href)
  await settle()
  if (!file) {
    if (device)
      await page.waitForFunction(
        () => document.querySelector('#source').textContent.includes('本机模型'),
        null,
        { timeout: 35000 },
      )
    await shot('01-start')
    const blank = await snapshot()
    assert.equal(blank.program, undefined)
    await fire('#modelAuthor')
    await shot('02-author')
    await fire(device ? '#modelHybrid' : '#modelCalibrate')
    await page.waitForFunction(() => window.__studio.status !== 'awaiting', null, { timeout: 95000 })
    const draft = await snapshot()
    result.author = draft.receipts[0]
    assert.equal(draft.status, 'preview', draft.message)
    assert.equal(draft.revision, blank.revision)
    assert.equal(draft.receipts[0].checks, 4)
    if (device) {
      assert.ok(draft.receipts[0].usage?.input > 0 && draft.receipts[0].usage.output > 0)
      assert.deepEqual(Object.keys(attempts[0]).sort(), ['mode', 'prompt', 'variables'])
      assert.equal(attempts[0].mode, 'relation')
    }
    await shot('03-preview')
    await fire('#details')
    await shot('04-receipt')
    await fire('#close')
    await adopt()
    steps.push('installed after four independent checks')
  }
  const original = await snapshot()
  assert.equal(original.backend, cpu ? 'cpu' : 'gpu')
  assert.equal(original.frame.current.score, 45)
  assert.deepEqual(check(original), { cost: 100, feasible: 69 })
  result.initial = summarize(original)
  await shot('05-under')
  await fire('#modelSolve')
  const proposal = await snapshot()
  assert.equal(proposal.revision, original.revision)
  assert.equal(proposal.frame.current.score, 100)
  assert.equal(proposal.receipts[0].checks, 289)
  check(proposal)
  await shot('06-solution')
  await fire('#discard')
  assert.deepEqual((await snapshot()).state, original.state)
  await fire('#modelSolve')
  await adopt()
  const tuned = await snapshot()
  assert.equal(tuned.frame.current.score, 100)
  assert.ok(tuned.frame.current.feasible)
  assert.notEqual(tuned.frame.values.b, original.frame.values.b)
  assert.notEqual(tuned.frame.values.a, original.frame.values.a)
  result.solution = summarize(tuned)
  await fire('#undo')
  assert.deepEqual((await snapshot()).state, original.state)
  await fire('#redo')
  assert.deepEqual((await snapshot()).state, tuned.state)
  steps.push('289 grid points, cancellation, one adoption and one undo for both fields')
  await editVariable('b', 'ArrowRight')
  const adjusted = await snapshot()
  assert.equal(adjusted.frame.values.b, tuned.frame.values.b + 5)
  check(adjusted)
  await shot('07-tune')
  await fire('#undo')
  await settle()
  const id = tuned.frame.controls.a.id
  if (!mobile) {
    await drag(id, 1.8, 2.6)
    const moved = await snapshot()
    assert.ok(moved.frame.inputs.u.value < tuned.frame.inputs.u.value - 0.2, '拖动没有缩短距离')
    const expected = check(moved)
    assert.ok(expected.cost < 100)
    result.moved = summarize(moved)
    await shot('08-relocated')
    await fire('#modelSolve')
    const better = await snapshot()
    assert.equal(better.frame.current.score, expected.cost)
    check(better)
    assert.equal(better.receipts[0].evidence.result.feasible, expected.feasible)
    result.recomputed = summarize(better)
    await shot('09-recomputed')
    await adopt()
    steps.push('physical picking changes distance, measured lighting and optimal power')
  }
  await changeState('t', 1500)
  const high = await snapshot()
  assert.equal(check(high).feasible, 0)
  await fire('#modelSolve')
  const impossible = await snapshot()
  assert.equal(impossible.status, 'idle')
  assert.equal(impossible.receipts[0].checks, 289)
  assert.deepEqual(high.state, impossible.state)
  assert.match(impossible.message, /0 组可行/)
  await shot('10-impossible')
  await fire('#undo')
  steps.push('infeasible target does not publish a solution')
  const before = await snapshot()
  await fire('#modelAuthor')
  await page.getByText('导入编程代理的公式', { exact: true }).click()
  await page.getByLabel('导入公式 JSON').fill(JSON.stringify({ ...before.program, objective: 'a' }))
  await fire('#modelManual')
  const rejected = await snapshot()
  assert.equal(rejected.status, 'idle')
  assert.match(rejected.receipts[0].outcome, /独立样例/)
  assert.deepEqual(rejected.state, before.state)
  steps.push('counterexample rejected a wrong proposal')
  const revise = await snapshot()
  await fire('#modelAuthor')
  await shot('11-choose')
  if (device) {
    await fire('#modelSwitch')
    await page.waitForFunction(() => window.__studio.status !== 'awaiting', null, { timeout: 95000 })
    const comparison = await snapshot()
    result.comparison = comparison.receipts[0]
    assert.equal(comparison.status, 'preview', comparison.message)
    assert.equal(comparison.receipts[0].raw.id, 'c1')
    assert.equal(attempts.at(-1).mode, 'choose')
    assert.deepEqual(Object.keys(attempts.at(-1)).sort(), ['mode', 'options', 'prompt'])
    assert.equal(await page.locator('#adopt').isDisabled(), true)
    await shot('12-confirm')
    await page.locator('#acknowledge').check()
  } else await fire('[data-objective=peak]')
  await adopt()
  const peak = await snapshot()
  assert.deepEqual(peak.program, revise.program)
  assert.deepEqual(peak.state, revise.state)
  assert.equal(peak.frame.formula, 'max(a,b)')
  const terms = peak.frame.inputs
  let optimum = Infinity
  for (let a = 0; a <= 80; a += 5)
    for (let b = 0; b <= 80; b += 5)
      if (24 * (a / terms.u.value ** 2 + b / terms.v.value ** 2) >= terms.t.value)
        optimum = Math.min(optimum, Math.max(a, b))
  await fire('#modelSolve')
  const peakSolution = await snapshot()
  assert.equal(peakSolution.frame.current.score, optimum)
  assert.equal(peakSolution.frame.current.feasible, true)
  result.peak = summarize(peakSolution)
  await shot('13-peak')
  await adopt()
  await fire('#undo')
  await fire('#undo')
  const restored = await snapshot()
  assert.deepEqual(restored.state, revise.state)
  assert.deepEqual(restored.frame.current, revise.frame.current)
  steps.push('change objective, solve independently, undo both decisions')
  await fire('#fit')
  await settle()
  const baseline = await snapshot()
  await page.waitForTimeout(700)
  const idle = await snapshot()
  assert.equal(idle.draws, baseline.draws)
  await fire('#in')
  const zoom = await snapshot()
  assert.ok(zoom.draws > idle.draws)
  assert.deepEqual(zoom.lighting, idle.lighting)
  if (!cpu) assert.equal(zoom.lighting.probeBuilds, 1)
  result.graphics = {
    ...zoom.lighting,
    idleMs: 700,
    idleDraws: idle.draws - baseline.draws,
    zoomDraws: zoom.draws - idle.draws,
  }
  steps.push('idle stops, camera changes reuse shadows and room probe')
  assert.equal(attempts.length, device ? 2 : 0)
  assert.deepEqual(errors, [])
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport.width)
  result.complete = true
} catch (e) {
  result.failure = String(e.stack ?? e)
  await page.screenshot({ path: join(out, 'failure.jpg') }).catch(() => {})
  throw e
} finally {
  const video = page.video()
  await context.close()
  if (video) await video.saveAs(join(out, 'studio.webm'))
  await browser.close()
  await writeFile(join(out, 'result.json'), JSON.stringify(result, null, 2) + '\n')
  console.log(
    JSON.stringify({
      variant,
      success: result.complete,
      steps,
      errors,
      graphics: result.graphics,
      author: result.author?.usage,
      solution: result.solution,
      recomputed: result.recomputed,
    }),
  )
}
