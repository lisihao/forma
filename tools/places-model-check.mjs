/** Opt in explicitly. Only a new local Chrome profile, loopback and the native
 * Places adapter. No state from an existing browser or user files is used. */
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
const url = new URL(process.env.FORMA_PLACES_URL ?? 'http://127.0.0.1:5350/places.html')
assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname) && url.protocol === 'http:')
const dir = process.env.FORMA_PLACES_MODEL_OUT ?? 'test-results/places/model'
await mkdir(dir, { recursive: true })
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--disable-gpu', '--disable-webgl', '--disable-3d-apis'],
})
const page = await browser.newPage({ viewport: { width: 1344, height: 832 } })
const logs = [],
  faults = [],
  steps = []
await page.route('**/*', (route) => {
  if (new URL(route.request().url()).origin === url.origin) return route.continue()
  faults.push('Nonlocal request blocked')
  return route.abort()
})
page.on('pageerror', (e) => faults.push(e.message))
page.setDefaultTimeout(12000)
const action = (s) => page.locator('[data-action="' + s + '"]:visible').first()
const click = (s) => action(s).click()
const idle = () => page.waitForFunction(() => window.places?.idle, null, { timeout: 40000 })
async function shot(name) {
  await idle()
  await page.waitForTimeout(100)
  await page.screenshot({ path: join(dir, name + '.png') })
}
async function send(mode, prompt) {
  const form = page.locator('.bottom .inputline input')
  await form.fill(prompt)
  const t = performance.now()
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url() === url.origin + '/api/places/plan', { timeout: 40000 }),
    form.press('Enter'),
  ])
  const raw = await response.json()
  const ms = performance.now() - t
  const request = response.request().postDataJSON()
  logs.push({ mode, prompt, status: response.status(), ms, request, raw })
  console.log(mode, Math.round(ms) + ' ms', JSON.stringify(raw))
  assert.equal(request.mode, mode)
  assert.ok(response.ok(), raw.error)
  assert.ok(Number.isInteger(raw.usage?.input) && raw.usage.input > 0 && raw.usage.output > 0)
  await idle()
  return raw
}
const snapshot = () => page.evaluate(() => window.places.snapshot())
try {
  await page.goto(url.href)
  await idle()
  await page.waitForFunction(() => window.places.plannerEnabled)
  assert.equal(await page.evaluate(() => document.createElement('canvas').getContext('webgl2')), null)
  await page.locator('[data-item=cup]').click()
  await click('tool')
  const before = await snapshot()
  const { tool } = await send('tool', '给这个杯子加一个喝水记录，每次喝 200 毫升，目标 1600 毫升')
  assert.deepEqual(await snapshot(), before)
  assert.deepEqual([tool.start, tool.step, tool.goal], [0, 200, 1600])
  assert.match(tool.unit, /毫升|ml/i)
  await shot('tool-preview')
  await click('accept')
  await idle()
  const current = await snapshot(),
    i = current.items.find((i) => i.id === 'cup'),
    metric = i.metrics[0]
  const count = () => page.evaluate((k) => window.places.snapshot().state[k], metric.value)
  assert.equal(await count(), 0)
  await click('invoke')
  assert.equal(await count(), 200)
  await click('invoke')
  assert.equal(await count(), 400)
  await shot('tool-used')
  for (let n = 0; n < 6; n++) await click('invoke')
  assert.equal(await count(), 1600)
  assert.equal(await action('invoke').isDisabled(), true)
  await click('undo')
  assert.equal(await count(), 1400)
  await click('redo')
  assert.equal(await count(), 1600)
  assert.equal(logs.length, 1)
  steps.push('local tool, guarded approval, eight updates, goal, undo and redo')
  await click('clear')
  await click('home')
  await idle()
  await page.locator('[data-item=jar]').click()
  await page.locator('[data-person=host]').click()
  await idle()
  const old = await snapshot()
  const { reply } = await send('talk', '帮我把瓶口收窄一点，可以怎么做？')
  assert.ok(reply.text.length > 0)
  assert.deepEqual(await snapshot(), old)
  const allowed = logs.at(-1).request.actions
  assert.ok(reply.action === 'none' || allowed.includes(reply.action))
  await shot('conversation')
  if (reply.action === '收窄瓶口') {
    await click('accept-suggestion')
    assert.ok(
      (await snapshot()).items.find((i) => i.id === 'jar').vessel.lip <
        old.items.find((i) => i.id === 'jar').vessel.lip,
    )
    steps.push('accepted narrowing suggestion changed actual geometry')
  } else await click('back')
  await click('home')
  await idle()
  steps.push('dialogue limited to explicit whitelist; did not mutate state')
  const original = await snapshot()
  const { world } = await send(
    'build',
    '黄昏的庭院，一位陶艺师，桌上放一只青色花瓶、一个白碗和一盏灯。',
  )
  assert.equal(world.sky, 'dusk')
  assert.equal(world.layout, 'court')
  assert.equal(world.style, 'potter')
  assert.ok(world.items.length >= 1 && world.items.length <= 5)
  assert.deepEqual(await snapshot(), original)
  await shot('world-preview')
  await click('accept')
  await page.waitForFunction((title) => window.places.snapshot().title === title, world.title)
  await shot('world')
  const built = await snapshot()
  const expected = { vase: 'jade', bowl: 'milk' }
  for (const [kind, tone] of Object.entries(expected))
    assert.ok(built.items.some((i) => i.kind === kind && i.tone === tone))
  assert.ok(built.items.some((i) => i.kind === 'lamp'))
  for (const item of built.items) {
    const proposed = world.items.find((i) => i.name === item.name && i.kind === item.kind)
    if (proposed) assert.equal(item.tone, expected[proposed.kind] ?? proposed.tone)
  }
  assert.equal(built.resident, world.resident)
  await click('developer')
  await click('dev-usage')
  const receipt = await page.locator('.panelBody').innerText()
  const sum = (k) => logs.reduce((total, r) => total + r.raw.usage[k], 0)
  assert.ok(
    receipt.includes(sum('input').toLocaleString('zh-CN')) &&
      receipt.includes(sum('output').toLocaleString('zh-CN')),
  )
  await shot('receipts')
  steps.push('approved model scene rendered, usage counters equal HTTP responses')
  await click('close')
  await click('undo')
  await idle()
  assert.deepEqual(await snapshot(), original)
  steps.push('switching worlds is reversible')
  assert.deepEqual(faults, [])
} finally {
  const receipts = await page.evaluate(() => window.places?.receipts).catch(() => [])
  await writeFile(
    join(dir, 'model.json'),
    JSON.stringify(
      { date: new Date().toISOString(), url: url.href, steps, logs, faults, receipts },
      null,
      2,
    ) + '\n',
  )
  await browser.close()
}
