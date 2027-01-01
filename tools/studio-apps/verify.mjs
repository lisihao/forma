// Local opt-in smoke test. Uses the installed Apple model and a fresh
// browser profile. Does not install assets, consent to terms or call a paid API.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { waitForHabitat } from '../habitat-gpu-check.mjs'
const base = process.env.FORMA_DEV_ORIGIN ?? 'http://127.0.0.1:5567'
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/)
if (!process.argv.includes('--apple')) throw Error('Use --apple to run a real on-device session')
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const click = (id) => page.click('#' + id)
  const read = () => page.evaluate(() => window.__habitat.roomApps)
  await page.route('**/*', (r) => {
    const url = new URL(r.request().url())
    return !/^https?:$/.test(url.protocol) || url.origin === base ? r.continue() : r.abort()
  })
  await page.goto(base + '/habitat.html?diagnostics#seaside-residence')
  await page.waitForFunction(() => window.__habitat?.stage?.guide?.ready)
  await waitForHabitat(page)
  await click('design-templates')
  await page.selectOption('#template-store', 'forma')
  await click('template-search')
  await page.click('[data-template="asset://forma/cove@1"]')
  await click('template-accept')
  const design = () => page.evaluate(() => window.__habitat.spec.widgets[0].config)
  const initial = await design()
  await click('room-apps-open')
  async function say(request) {
    await page.fill('#apps-request', request)
    await click('apps-send')
    await page.waitForSelector('#apps-adopt:visible', { timeout: 70000 })
    await click('apps-adopt')
  }
  await say('把潮汐悬庭二楼落地窗换成暖光日式茶室内景')
  const tea = await read()
  assert.equal(tea.log.find((l) => l.type === 'selection').tool, 'depth-interior.attach')
  assert.ok(tea.slots.some(([, floor, uri]) => floor === 2 && uri === 'depth-interior://warm-tea-room'))
  await click('apps-undo')
  assert.deepEqual(await design(), initial)
  await say('做一个带暖光落地灯和书架的复古爵士书房内景，挂到一楼大窗上')
  const study = await read()
  const fresh = study.log.find((l) => l.type === 'bake')
  assert.ok(fresh.persisted && study.slots.some(([, floor, uri]) => floor === 1 && uri === fresh.uri))
  assert.ok(
    study.log
      .filter((l) => l.type === 'selection')
      .every(
        (l) =>
          l.turns.length && l.turns.every((t) => t.source === 'real_model' && t.provider === 'apple'),
      ),
  )
  console.log(JSON.stringify(study.log, null, 2))
} finally {
  await browser.close()
}
