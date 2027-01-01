// Local opt-in evidence. CI and portable players never request inference.
import { chromium } from 'playwright-core'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { waitForHabitat } from '../habitat-gpu-check.mjs'
const origin = process.env.FORMA_DEV_ORIGIN || 'http://127.0.0.1:5173'
assert.ok(
  process.argv.includes('--apple') && !process.env.CI && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin),
)
const out = process.env.OUT || '.local/aesthetic-apple'
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
const click = (id) => page.click('#' + id)
const reports = []
const errors = []
const log = () => page.evaluate(() => window.__habitat.roomApps.log)
page.on('pageerror', (e) => errors.push(e.message))
await page.route('**/*', (r) =>
  new URL(r.request().url()).origin === origin ? r.continue() : r.abort(),
)
try {
  page.setDefaultTimeout(25000)
  await page.goto(origin + '/habitat.html?diagnostics#seaside-residence')
  await page.waitForFunction(() => window.__habitat?.stage?.guide?.ready)
  const provider = () =>
    page.evaluate(async () => {
      const r = await fetch('/api/compute', {
        method: 'POST',
        headers: { 'X-Forma-Studio': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'read' }),
      })
      return (await r.json()).routes?.planning
    })
  assert.equal(await provider(), 'apple')
  await click('companion')
  await click('select-gnm-real')
  await page.waitForFunction(() => window.__habitat.stage.guide?.format === 'GNR1')
  await click('companion-close')
  await click('room-apps-open')
  await click('apps-mirror')
  const recipe = await page.locator('[id^=apps-finish-pack-]').first().innerText()
  for (const text of [
    '把唇妆换成柔雾，黑色丝袜改成 40D。',
    '请给我试用社区的整套「' + recipe + '」造型。',
  ]) {
    assert.equal(await provider(), 'apple')
    const cursor = (await log()).length
    await page.fill('#apps-request', text)
    await click('apps-send')
    await page.waitForFunction(() => window.__habitat.roomApps.phase !== 'running', null, {
      timeout: 55000,
    })
    await waitForHabitat(page)
    const events = (await log()).slice(cursor)
    const observed = await page.evaluate(() => {
      const h = window.__habitat
      return {
        phase: h.roomApps.phase,
        status: document.querySelector('#apps-status').textContent,
        values: h.stage.guide.aesthetic.values,
        revision: h.revision,
      }
    })
    const selection = events.find((e) => e.type === 'selection')
    console.log(text, selection?.tool, JSON.stringify(selection?.turns.map((t) => t.result)), observed)
    reports.push({ text, events, observed })
    await page.screenshot({ path: join(out, 'apple-' + reports.length + '.png') })
    if (observed.phase === 'preview') {
      await click('apps-adopt')
      await waitForHabitat(page)
      reports.at(-1).adopted = await page.evaluate(() => ({
        revision: window.__habitat.revision,
        values: window.__habitat.stage.guide.aesthetic.values,
      }))
    }
    await writeFile(join(out, 'ai.json'), JSON.stringify({ reports, errors }, null, 2))
  }
  for (const { events, observed, adopted } of reports) {
    const choice = events.find((e) => e.type === 'selection')
    assert.ok(
      choice?.turns?.length &&
        choice.turns.every((t) => t.source === 'real_model' && t.provider === 'apple'),
    )
    assert.ok(choice.turns[0].candidates.includes(choice.tool))
    assert.equal(observed.phase, 'preview')
    assert.deepEqual(adopted.values, observed.values)
    assert.ok(
      events.some((e) => e.type === 'invoked' && e.result.patch.format === 'forma.aesthetic-patch/1'),
    )
  }
  assert.equal(reports[0].observed.values.lipFinish, 'matte')
  assert.equal(reports[0].observed.values.hosiery, 'silk40')
  assert.ok(reports[1].events.some((e) => e.tool?.startsWith('finish-')))
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
