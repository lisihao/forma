/** Real Chrome integration; start Vite on 127.0.0.1:5570 before running. */
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'
const base = new URL(process.env.FORMA_URL || 'http://127.0.0.1:5570/')
if (!['127.0.0.1', 'localhost'].includes(base.hostname)) throw Error('Expected a local preview')
await mkdir('.local/assembly-review', { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const errors = []
try {
  let page = await browser.newPage({ acceptDownloads: true, viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(60000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(new URL('habitat.html?diagnostics#seaside-speaker', base).href)
  await page.waitForFunction(
    () =>
      window.__habitat?.spec?.meta?.id === 'seaside-speaker' &&
      window.__habitat?.stage?.metrics?.frames,
  )
  const launch = page.locator('.assembly-review-launch:visible')
  await launch.click()
  try {
    await page.locator('.assembly-review').waitFor({ state: 'visible' })
  } catch (e) {
    console.log(
      'review error',
      errors,
      'feedback',
      (await page.locator('#feedback').count()) ? await page.locator('#feedback').textContent() : '',
      'launch',
      await page.locator('.assembly-review-launch').count(),
    )
    throw e
  }
  assert.match(await page.locator('.assembly-review-size').innerText(), /0\.92/)
  await page.click('#atelier-open')
  await page.locator('#atelier-cabinet_width').press('Home')
  await page.waitForFunction(() =>
    document.querySelector('.assembly-review-size')?.textContent?.includes('0.72'),
  )
  await page.click('#atelier-close')
  await page.selectOption('.assembly-review-step', 'woofer')
  assert.match(await page.locator('.assembly-review-size').innerText(), /0\.336/)
  await page.screenshot({ path: '.local/assembly-review/speaker.png' })
  await page.click('.assembly-review [data-action="toggle"]')
  assert.match(await page.locator('.assembly-review-status').innerText(), /已暂停/)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('.assembly-review [data-action="save"]'),
  ])
  const record = resolve('.local/assembly-review/review.json')
  await download.saveAs(record)
  await page.click('.assembly-review [data-action="close"]')
  await page.locator('.assembly-review-launch:visible').click()
  await page.locator('.assembly-review [data-action="load"]').setInputFiles(record)
  await page.waitForFunction(() =>
    document.querySelector('.assembly-review-status')?.textContent?.includes('已暂停'),
  )
  await page.click('.assembly-review [data-action="toggle"]')
  assert.equal(await page.inputValue('.assembly-review-step'), 'woofer')
  await page.click('.assembly-review [data-action="close"]')
  console.log('speaker lifecycle passed')
  await page.close()
  page = await browser.newPage({ acceptDownloads: true, viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(60000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(new URL('habitat.html?diagnostics#seaside-residence', base).href)
  try {
    await page.waitForFunction(
      () =>
        window.__habitat?.spec?.meta?.id === 'seaside-residence' &&
        window.__habitat?.stage?.metrics?.frames,
    )
  } catch (e) {
    console.log('loading:', await page.locator('#loading').innerText(), 'errors:', errors)
    throw e
  }
  console.log('residence loaded')
  await page.click('#atelier-open')
  await page.locator('#atelier-door_angle').press('End')
  await page.click('#atelier-close')
  await page.locator('.assembly-review-launch:visible').click()
  await page.locator('.assembly-review').waitFor({ state: 'visible' })
  assert.match(await page.locator('.assembly-review-size').innerText(), /14/)
  assert.equal(await page.locator('.interior-visit-button').isDisabled(), true)
  await page.screenshot({ path: '.local/assembly-review/residence.png' })
  await page.click('.assembly-review [data-action="toggle"]')
  console.log('review paused')
  await page.click('.interior-visit-button')
  assert.equal(await page.locator('#room').getAttribute('data-interior-visit'), '')
  await page.click('.assembly-review [data-action="toggle"]')
  assert.match(await page.locator('.assembly-review-status').innerText(), /先退出/)
  await page.click('.interior-visit-button')
  await page.click('.assembly-review [data-action="toggle"]')
  assert.equal(await page.locator('.interior-visit-button').isDisabled(), true)
  await page.click('.assembly-review [data-action="close"]')
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify(
      { outcome: 'passed', worlds: ['seaside-speaker', 'seaside-residence'], errors },
      null,
      2,
    ),
  )
} finally {
  await browser.close()
}
