import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { mkdir } from 'node:fs/promises'
const site = new URL('scale.html', process.env.FORMA_URL || 'http://127.0.0.1:5350/')
assert.ok(['localhost', '127.0.0.1'].includes(site.hostname))
const b = await chromium.launch({
  channel: 'chrome',
  args: ['--disable-gpu', '--disable-webgl', '--disable-3d-apis'],
})
const out = 'test-results/scale',
  errors = []
await mkdir(out, { recursive: true })
const p = await b.newPage({ viewport: { width: 1280, height: 800 } })
p.setDefaultTimeout(9000)
p.on('pageerror', (e) => errors.push(e.message))
await p.route('**/*', (r) => {
  const url = new URL(r.request().url())
  if (url.origin !== site.origin || url.pathname.startsWith('/api/')) {
    errors.push(url.pathname)
    return r.abort()
  }
  return r.continue()
})
async function move(from, to) {
  await p.mouse.move(...from)
  await p.mouse.down()
  await p.mouse.move(...to, { steps: 24 })
  await p.waitForTimeout(170)
  await p.mouse.up()
}
const pic = (name) => p.screenshot({ path: out + '/' + name + '.jpg', quality: 90 })
try {
  await p.goto(site.href)
  const reading = p.locator('[data-projection]')
  await reading.waitFor()
  await p.locator('[data-item=tea]:visible').waitFor()
  await p.waitForTimeout(440)
  assert.match(await reading.innerText(), /左侧称重区[\s\S]*0\s*克/)
  assert.equal(await p.locator('.keyhint:visible').count(), 0)
  await pic('ready')
  await move([790, 450], [315, 467])
  await p.getByText('380 克', { exact: true }).waitFor()
  await p.waitForTimeout(400)
  await pic('tea')
  await move([948, 400], [538, 477])
  await p.getByText(/超出/).first().waitFor({ state: 'visible' })
  assert.match(await reading.innerText(), /380\s*克/)
  await pic('over')
  await p.keyboard.press('Escape')
  await p.locator('[data-action=undo]:visible').first().click()
  await p.getByText('0 克', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS independent scale.html with two real drags, capacity refusal and undo')
} catch (e) {
  await pic('error')
  console.error(
    'Scale host:',
    await p
      .locator('main')
      .innerText()
      .catch(() => ''),
    errors,
  )
  throw e
} finally {
  await b.close()
}
