/** Deterministic lifecycle tests. Synthetic responses never count as model evidence. */
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
const base = new URL(process.env.FORMA_URL || 'http://127.0.0.1:5350/')
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname))
const b = await chromium.launch({
  channel: 'chrome',
  args: ['--disable-gpu', '--disable-webgl', '--disable-3d-apis'],
})
const p = await b.newPage({ viewport: { width: 1280, height: 800 } })
const errors = [],
  delayed = []
let asset = 'pass'
p.on('pageerror', (e) => errors.push(e.message))
p.setDefaultTimeout(11000)
await p.route('**/*', (r) => {
  const u = new URL(r.request().url())
  if (u.origin !== base.origin) {
    errors.push('External request')
    return r.abort()
  }
  if (u.pathname === '/api/forma/status') return r.fulfill({ json: { available: true } })
  if (u.pathname === '/api/forma/plan' || (u.pathname === '/objects/jug.mesh' && asset === 'hold')) {
    delayed.push(r)
    return
  }
  if (u.pathname === '/objects/jug.mesh' && asset === 'fail')
    return r.fulfill({ status: 404, body: 'missing' })
  return r.continue()
})
const idle = () =>
  p.waitForFunction(
    () =>
      window.forma?.idle &&
      window.forma.frame?.phase === 'clear' &&
      window.forma.frame.worldRevision === window.forma.revision,
  )
const summary = () =>
  p.evaluate(() => ({
    statement: window.forma.statement(),
    save: localStorage.getItem('forma:counter:v1'),
  }))
const submit = async (text, local = false) => {
  await p.locator('#request').fill(text)
  await p.locator('#request').press(local ? 'Shift+Enter' : 'Enter')
}
const apply = async () => p.locator('[data-apply]').click()
const cancel = async () => {
  await p.getByRole('button', { name: '取消', exact: true }).click()
  await idle()
}
async function deferred() {
  for (let i = 0; i < 120 && !delayed.length; i++) await p.waitForTimeout(40)
  assert.ok(delayed.length, 'expected a held request')
  return delayed.shift()
}
const answer = (r, side, label, percent) =>
  r.fulfill({
    json: {
      draft: { side, label, percent, limit: 0, extra: 0 },
      usage: { input: 1, output: 1, cached: 0 },
    },
  })
const show = async () => {
  await p.goto(base.pathname.endsWith('/') ? new URL('table.html', base).href : base.href)
  await idle()
  await p.waitForFunction(() => document.querySelector('#model').innerText.includes('AI'))
}
try {
  await show()
  const original = await summary()
  await submit('左盘改成寄存，费率 13%')
  const old = await deferred()
  await cancel()
  await submit('右盘改成租借，费率 17%')
  const next = await deferred()
  await answer(old, 'left', '寄存', 13).catch(() => {})
  await p.waitForTimeout(85)
  assert.equal(await p.evaluate(() => window.forma.state), 'planning')
  await answer(next, 'right', '租借', 17)
  await p.locator('[data-apply]').waitFor()
  assert.match(await p.locator('#preview').innerText(), /17%/)
  assert.deepEqual(await summary(), original)
  await p.locator('[data-apply]').evaluate((el) => {
    el.click()
    el.click()
  })
  await idle()
  const adopted = await summary()
  assert.equal(adopted.statement.revision, original.statement.revision + 1)
  assert.equal(adopted.statement.zones[1].value, 'price*17/100')
  assert.equal(adopted.statement.zones[0].value, original.statement.zones[0].value)
  console.log(
    'PASS cancelled model request cannot replace a newer preview; duplicate confirmation commits once',
  )
  const studio = '画室，亚麻布台阶上展示陶壶、罗盘和铜鲸'
  asset = 'hold'
  await submit(studio, true)
  await apply()
  const blocked = await deferred()
  assert.deepEqual(await summary(), adopted)
  await cancel()
  await blocked.continue().catch(() => {})
  await p.waitForTimeout(160)
  assert.deepEqual(await summary(), adopted)
  asset = 'fail'
  await submit(studio, true)
  await apply()
  await p.waitForFunction(() => document.querySelector('#notice').innerText.includes('无法读取'))
  await idle()
  assert.deepEqual(await summary(), adopted)
  await p.locator('#undo').click()
  await idle()
  assert.deepEqual((await summary()).statement.world, original.statement.world)
  await p.locator('#redo').click()
  await idle()
  assert.deepEqual((await summary()).statement.world, adopted.statement.world)
  console.log(
    'PASS cancelled or failed resource staging preserves the previous world, receipt and history',
  )
  asset = 'pass'
  await submit(studio, true)
  await apply()
  await idle()
  assert.equal((await summary()).statement.world.sky, 'grove')
  const corrupt = JSON.stringify({
    version: 1,
    world: { title: 'Unsupported', extensions: [{ key: 'unknown', version: 2 }] },
  })
  await p.evaluate((raw) => localStorage.setItem('forma:counter:v1', raw), corrupt)
  await p.reload()
  await idle()
  assert.deepEqual((await summary()).statement.world, original.statement.world)
  await p.locator('[data-id=vase]').click()
  await idle()
  await p.locator('[data-move=left]').click()
  await idle()
  assert.equal((await summary()).save, corrupt)
  assert.equal((await summary()).statement.total, 13600)
  console.log(
    'PASS successful retry uses the requested assets; an unreadable saved document survives subsequent edits',
  )
  assert.deepEqual(errors, [])
} catch (e) {
  await mkdir('test-results/intent', { recursive: true })
  await p.screenshot({ path: 'test-results/intent/error.jpg' })
  console.error(
    'Request lifecycle',
    await p.evaluate(() => [window.forma?.state, document.querySelector('#notice')?.innerText]),
    errors,
  )
  throw e
} finally {
  await b.close()
}
