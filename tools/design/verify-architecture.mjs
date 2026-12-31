// Local, opt-in Apple visual assessment. Pass two authorized image files explicitly.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const [base, ...images] = process.argv.slice(2)
if (images.length !== 2 || !['localhost', '127.0.0.1'].includes(new URL(base).hostname))
  throw Error('Pass localhost URL and two authorized images')
const dir = resolve('.local/design-workflow-' + Date.now())
console.log(dir)
await mkdir(dir, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const reports = []
try {
  for (const [number, input] of images.entries()) {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
    p.setDefaultTimeout(30000)
    const errors = [],
      calls = [],
      external = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (r) => {
      if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== new URL(base).origin)
        external.push(new URL(r.url()).origin)
      if (r.url().endsWith('/api/design')) calls.push(r.postDataJSON().op)
    })
    const shot = async (key) => p.screenshot({ path: dir + '/' + number + '-' + key + '.png' })
    try {
      await p.goto(new URL('habitat.html?diagnostics#seaside-residence', base).href)
      await p.waitForFunction(() => window.__habitat?.stage?.guide?.ready)
      await p.click('#design-open')
      await p.selectOption('#design-provider', 'building')
      await p.setInputFiles('#design-file', resolve(input))
      await p.locator('.design-reference img').waitFor()
      await p.fill('#design-width', String(11 + number))
      await p.check('#design-consent')
      await shot('input')
      const reply = p.waitForResponse(
        (r) => r.url().endsWith('/api/design') && r.request().postDataJSON().op === 'brief',
        { timeout: 95000 },
      )
      await p.click('#design-submit')
      const response = await reply
      const body = await response.json()
      await writeFile(dir + '/' + number + '-observation.json', JSON.stringify(body, null, 2))
      assert.equal(response.status(), 200, body.error)
      assert.equal(body.evidence.vision, true)
      await p.waitForSelector('#design-accept:enabled', { timeout: 9000 })
      await p.waitForTimeout(350)
      await shot('review')
      const storeys = await p.inputValue('#design-storeys')
      await p.fill('#design-storeys', '2')
      await p.fill('#design-depth', '8.65')
      assert.equal(await p.isDisabled('#design-accept'), true)
      await p.click('#design-revise')
      await p.waitForSelector('#design-accept:enabled')
      assert.equal(calls.filter((op) => op === 'brief').length, 1)
      await p.setViewportSize({ width: 390, height: 844 })
      await shot('phone')
      assert.equal(
        await p.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            document.querySelector('#sheet').scrollWidth <=
              document.querySelector('#sheet').clientWidth + 1,
        ),
        true,
      )
      await p.setViewportSize({ width: 1440, height: 900 })
      await p.click('#design-accept')
      await p.waitForFunction(() => window.__habitat?.spec?.meta.id === 'image-design')
      const values = () =>
        p.evaluate(() =>
          Object.fromEntries(
            window.__habitat.spec.widgets[0].config.design.parameters.map((v) => [v.key, v.initial]),
          ),
        )
      const actual = await values()
      assert.equal(actual.width, 11 + number)
      assert.equal(actual.depth, 8.65)
      await p.waitForTimeout(250)
      await shot('placed')
      await p.click('#undo')
      await p.waitForFunction(() => window.__habitat.spec.meta.id === 'seaside-residence')
      await p.click('#redo')
      await p.waitForFunction(() => window.__habitat.spec.meta.id === 'image-design')
      assert.deepEqual(await values(), actual)
      await p.click('.interior-visit-button')
      await p.waitForSelector('#room[data-interior-visit]', { timeout: 5000 })
      await p.waitForTimeout(400)
      await shot('inside')
      await p.click('.interior-visit-button')
      await p.click('#export')
      const download = p.waitForEvent('download')
      await p.click('#share-download')
      const output = dir + '/' + number + '-author.html'
      await (await download).saveAs(output)
      const preview = await browser.newPage({ viewport: { width: 1440, height: 900 } })
      const requests = []
      preview.on('request', (r) => {
        if (/^https?:/.test(r.url())) requests.push(r.url())
      })
      preview.on('pageerror', (e) => errors.push('file: ' + e.message))
      await preview.context().setOffline(true)
      await preview.goto(pathToFileURL(output).href + '?diagnostics')
      await preview.waitForFunction(
        () =>
          window.__habitat?.spec.meta.id === 'image-design' && window.__habitat?.stage?.guide?.ready,
      )
      await preview.selectOption('#assembly-step', '1')
      await preview.waitForFunction(() => window.__habitat.spec.widgets[0].config.progress === 1)
      await preview.click('#undo')
      await preview.waitForFunction(() => window.__habitat.spec.widgets[0].config.progress !== 1)
      assert.deepEqual(requests, [])
      await preview.close()
      assert.deepEqual(external, [])
      assert.deepEqual(errors, [])
      const report = {
        number,
        actual,
        calls,
        errors,
        external,
        evidence: body.evidence,
        offlineHttp: requests.length,
      }
      reports.push(report)
      console.log(JSON.stringify(report))
    } catch (e) {
      await shot('failure')
      console.log(
        'Failure',
        errors,
        await p
          .locator('#design-status')
          .textContent({ timeout: 300 })
          .catch(() => ''),
        await p
          .locator('.interior-visit-message')
          .textContent({ timeout: 300 })
          .catch(() => ''),
      )
      throw e
    } finally {
      await p.close()
    }
  }
  await writeFile(dir + '/result.json', JSON.stringify(reports, null, 2))
} finally {
  await browser.close()
}
