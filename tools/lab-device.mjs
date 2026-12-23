/** Live, opt-in device acceptance. This does not contact a cloud model. */
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { mkdir, writeFile } from 'node:fs/promises'
const root = new URL(process.env.FORMA_URL || 'http://127.0.0.1:5350/')
if (root.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(root.hostname))
  throw Error('需要本机服务')
const out = 'test-results/lab/device'
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome' })
const receipts = [],
  issues = []
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  page.setDefaultTimeout(15000)
  page.on('pageerror', (e) => issues.push(e.message))
  await page.route('**/*', (route) => {
    const u = new URL(route.request().url())
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.origin === root.origin)
      return route.continue()
    issues.push('外部请求')
    return route.abort()
  })
  const el = (s) => page.locator(s)
  const click = (s) => el(s).click()
  const call = async (button, purpose) => {
    const start = performance.now()
    const [r] = await Promise.all([
      page.waitForResponse((r) => new URL(r.url()).pathname === '/api/models/author', {
        timeout: 95000,
      }),
      click(button),
    ])
    const answer = await r.json()
    const receipt = { purpose, ms: Math.round(performance.now() - start), status: r.status(), answer }
    receipts.push(receipt)
    console.log(JSON.stringify(receipt))
    await writeFile(out + '/live.json', JSON.stringify(receipts, null, 2))
    assert.equal(r.ok(), true)
    assert.ok(answer.usage.input > 0 && answer.usage.output > 0)
    return answer
  }
  const probe = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/models/status')
  await page.goto(new URL('lab.html', root).href)
  const state = await (await probe).json()
  if (!state.available) throw Error(state.error || '本机模型不可用')
  await page.waitForSelector('#busy[hidden]', { state: 'attached' })
  await page.waitForFunction(() => document.querySelector('#device').title.includes('Apple'))
  await click('#device')
  assert.equal(await el('#device').getAttribute('aria-pressed'), 'true')
  for (const [request, want] of [
    ['把左画调到 380 lx，右画调到 220 lx', [380, 220]],
    ['两幅都再加 20 lx', [400, 240]],
  ]) {
    await el('#prompt').fill(request)
    const r = await call('#send', request)
    assert.deepEqual(r.targets, { left: want[0], right: want[1] })
    await page.waitForFunction(() => document.querySelector('#prompt').value === '')
    assert.equal(await el('#action').innerText(), '应用灯光')
    assert.equal(await el('#undo').isDisabled(), true)
  }
  await click('#action')
  await click('#openDesk')
  await page.getByRole('button', { name: '生成新指标', exact: true }).click()
  const author = '#body button:has-text("用本机模型生成")'
  await el('#body input[type=number]').first().fill('7.5')
  await el('#body input[type=number]').last().fill('0.92')
  await call(author, '每日电费 7.5 小时 × 0.92 元')
  await page.waitForFunction(() => !document.querySelector('#body .actions button').disabled)
  await page.screenshot({ path: out + '/indicator.jpg', quality: 94 })
  const note = await el('#body .result').innerText()
  console.log(note)
  assert.ok(note.includes('8 组样本通过'), note)
  await page.getByRole('button', { name: '放进画廊', exact: true }).click()
  const before = await el('#caption').textContent()
  await click('#device')
  await el('#prompt').fill('左画 300，右画 260')
  await click('#send')
  const after = await el('#caption').textContent()
  assert.notEqual(before, after)
  assert.ok(after.includes('0.0793'), after)
  await click('#openDesk')
  assert.ok((await el('#body').innerText()).includes('3 次'))
  assert.deepEqual(issues, [])
  console.log('PASS', receipts.length, 'live requests and deterministic recalculation')
} finally {
  await browser.close()
}
