import { chromium } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { resolve } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

// Each argument is an already-packaged standalone HTML file. No server is used.
const files = process.argv.slice(2)
const out = resolve('test-results/studio/print')
await mkdir(out, { recursive: true })
if (!files.length) {
  for (const price of [5, 7]) {
    const html = execFileSync(
      process.execPath,
      ['tools/pack-app.mjs', 'examples/studio/print-' + price + '.json'],
      { maxBuffer: 5_000_000 },
    )
    const file = out + '/print-' + price + '.html'
    await writeFile(file, html)
    files.push(file)
  }
}
const browser = await chromium.launch({ channel: 'chrome', headless: true })
let failed = false
try {
  for (const file of files)
    for (const width of [1440, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : 900 },
        locale: 'zh-CN',
        offline: true,
      })
      const page = await context.newPage()
      const problems = []
      page.on('pageerror', (e) => problems.push('pageerror: ' + e.message))
      page.on('request', (r) => {
        if (/^https?:/.test(r.url())) problems.push('network request: ' + r.url())
      })
      const check = (condition, description) => {
        if (!condition) problems.push(description)
      }
      const snap = () =>
        page.evaluate(() => ({
          status: window.__studio.status,
          score: window.__studio.reading,
          assessment: window.__studio.assessment,
          best: window.__studio.result?.best,
          examples: window.__studio.project.examples,
          fields: window.__studio.state.layout.objects.map((x) => x.fields),
          pins: [...document.querySelectorAll('.pin')].map((x) => ({
            id: x.dataset.instance,
            text: x.innerText,
            label: x.querySelector('span')?.innerText,
            labelWidth: x.querySelector('span')?.clientWidth,
            labelScrollWidth: x.querySelector('span')?.scrollWidth,
            value: x.querySelector('b')?.innerText,
            visible: !x.hidden && !!x.getClientRects().length,
          })),
          body: document.body.innerText,
        }))
      const set = async (id, value) => {
        await page.locator(`[data-instance="${id}"]`).click()
        const field = page.locator('#selection input')
        await field.fill(String(value))
        await field.press('Enter')
        await page.locator('[aria-label="取消选择"]').click()
      }
      try {
        await page.goto(pathToFileURL(resolve(file)).href + '?diagnostics', { waitUntil: 'load' })
        await page.waitForSelector('.pin')
        let v = await snap()
        const layout = await page.evaluate(() => {
          const summary = document.querySelector('#summary').getBoundingClientRect()
          const related = document.querySelector('#related').getBoundingClientRect()
          return {
            summary: {
              left: summary.left,
              right: summary.right,
              top: summary.top,
              bottom: summary.bottom,
            },
            related: {
              left: related.left,
              right: related.right,
              top: related.top,
              bottom: related.bottom,
            },
          }
        })
        const assumptionText = await page
          .locator('#related button')
          .filter({ hasText: '双层每份积分' })
          .innerText()
        check(
          /(?:5|7) 分\/份/.test(assumptionText),
          `incorrect editable assumption unit: ${assumptionText}`,
        )
        const a = layout.summary,
          b = layout.related
        check(
          !(a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom),
          `summary/related overlap: ${JSON.stringify(layout)}`,
        )
        assert.equal(v.pins.length, 4)
        for (const pin of v.pins) check(pin.visible, `projected label hidden: ${pin.id} ${pin.text}`)
        for (const [i, label] of ['小幅拓印', '双层套印', '总纸张消耗', '总工时'].entries())
          check(v.pins[i].text.includes(label), `missing projected label: ${label}`)
        await set('i1', 15)
        v = await snap()
        assert.equal(v.score, 60)
        assert.deepEqual(v.assessment.checks, [true, false])
        check(v.pins[2].value === '30 张', 'paper reading must visibly show 30 张')
        check(v.pins[3].value === '45 分钟', 'time reading must visibly show 45 分钟')
        check(v.pins[0].value === '15 份', 'quantity must visibly show 15 份')
        const checkPin = (pin, label, state) => {
          check(pin.visible, `hidden ${label}`)
          check(pin.label === `${label} · ${state}`, `expected ${label} · ${state}, got ${pin.label}`)
          check(
            pin.labelScrollWidth <= pin.labelWidth,
            `truncated ${label} · ${state} (${pin.labelScrollWidth} > ${pin.labelWidth})`,
          )
        }
        checkPin(v.pins[2], '总纸张消耗', '未满足')
        checkPin(v.pins[3], '总工时', '满足')
        if (file === files[0]) await page.screenshot({ path: resolve(out, `result-${width}.png`) })
        const firstJudgments = v.pins.slice(2).map((pin) => ({
          label: pin.label,
          width: pin.labelWidth,
          scrollWidth: pin.labelScrollWidth,
        }))
        if (width === 390 && problems.length)
          await page.screenshot({ path: resolve(out, 'mobile-paper.png') })
        await set('i1', 0)
        await set('i2', 15)
        v = await snap()
        assert.deepEqual(v.assessment.checks, [false, true])
        checkPin(v.pins[2], '总纸张消耗', '满足')
        checkPin(v.pins[3], '总工时', '未满足')
        const secondJudgments = v.pins.slice(2).map((pin) => ({
          label: pin.label,
          width: pin.labelWidth,
          scrollWidth: pin.labelScrollWidth,
        }))
        if (width === 390 && problems.length)
          await page.screenshot({ path: resolve(out, 'mobile-time.png') })
        await set('i2', 0)
        const before = await snap()
        await page.locator('#solve').click()
        v = await snap()
        assert.equal(v.status, 'preview')
        assert.equal(v.score, v.best.score)
        await page.locator('#discard').click()
        v = await snap()
        assert.equal(v.score, before.score)
        assert.equal(v.status, 'idle')
        await page.locator('#solve').click()
        await page.locator('#adopt').click()
        v = await snap()
        assert.equal(v.score, v.best.score)
        const initialScore = v.score
        await page.locator('#undo').click()
        assert.equal((await snap()).score, before.score)
        await page.locator('#solve').click()
        await page.locator('#adopt').click()
        if (initialScore === 80) {
          await page.locator('#related button').filter({ hasText: '双层每份积分' }).click()
          check(
            (await page.locator('#panel .assumption span').innerText()) === '分/份',
            'incorrect assumption editor unit',
          )
          await page.locator('#panel input').fill('7')
          await page.locator('#panel button').filter({ hasText: '重新求解' }).click()
          v = await snap()
          assert.equal(v.status, 'preview')
          assert.equal(v.best.score, 98)
          assert.equal(v.examples, undefined)
          await page.locator('#adopt').click()
          await page.locator('#solve').click()
          v = await snap()
          assert.equal(v.score, 98)
          await page.locator('#adopt').click()
          await page.locator('#undo').click()
          await page.locator('#undo').click()
          assert.equal((await snap()).score, 80)
        }
        console.log(
          JSON.stringify({
            file,
            width,
            layout,
            initialScore,
            firstJudgments,
            secondJudgments,
            problems,
          }),
        )
      } catch (e) {
        problems.push(e.stack || String(e))
        console.log(JSON.stringify({ file, width, problems }))
      }
      if (problems.length) failed = true
      await context.close()
    }
} finally {
  await browser.close()
}
if (failed) process.exitCode = 1
