import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
const root = new URL('workshop.html', process.env.FORMA_URL ?? 'http://127.0.0.1:5350/')
if (root.hostname !== '127.0.0.1') throw Error('请使用本机应用地址')
const dest = resolve('test-results/home/workshop')
await mkdir(dest, { recursive: true })
const errors = []
const browser = await chromium.launch({ channel: 'chrome' })
try {
  for (const [width, height] of [
    [1280, 800],
    [390, 844],
  ]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(root.href)
    await page.waitForSelector('#meter b')
    await page.screenshot({ path: resolve(dest, 'first-' + width + '.png'), fullPage: true })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    const by = (s) => page.locator(s)
    assert.match(await by('#meter').innerText(), /5 loadunit/)
    const before = await by('#meter').innerText()
    const text = await by('#script').inputValue()
    await by('#script').fill('{"version":99}')
    await by('#run').click()
    await by('#result.bad').waitFor()
    assert.equal(await by('#meter').innerText(), before)
    await by('#script').fill(text)
    await by('#fields input').fill('-4')
    await by('#fields button').click()
    await page.waitForFunction(() => document.querySelector('#meter').innerText.includes('1 loadunit'))
    await by('#undo').click()
    assert.match(await by('#meter').innerText(), /5 loadunit/)
    await by('#redo').click()
    await by('#restore').click()
    await by('[data-mode="plan"]').click()
    await page.waitForFunction(() => document.querySelector('#chip').innerText.includes('9 次编辑'))
    await page.screenshot({ path: resolve(dest, 'updated-' + width + '.png'), fullPage: true })
    await by('#pair').click()
    await page.waitForFunction(() => document.querySelector('#meter').innerText.includes('30 ppm'))
    await page.screenshot({ path: resolve(dest, 'pair-' + width + '.png'), fullPage: true })
    if (width > 1000) {
      const box = await by('#scene').boundingBox()
      const aspect = box.width / box.height,
        f = Math.min(0.91 / 12, 0.83 / (aspect * 8))
      await page.mouse.move(
        box.x + box.width * (0.5 + 3 * f),
        box.y + box.height * (0.49 - 0.2 * f * aspect),
      )
      await page.mouse.down()
      await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * (0.49 - 0.2 * f * aspect), {
        steps: 16,
      })
      await page.mouse.up()
      await page.waitForFunction(() => document.querySelector('#meter').innerText.includes('恢复 1'))
      const output = await by('#meter').innerText()
      assert.match(output, /57(?:\.\d+)? ppm/)
      assert.match(output, /上次 30/)
      await page.screenshot({ path: resolve(dest, 'pair-after-' + width + '.png'), fullPage: true })
    }
    await by('#board').click()
    await page.waitForFunction(() => document.querySelector('#meter').textContent.includes('偏离分数'))
    await by('#scene svg polygon').waitFor()
    await page.screenshot({ path: resolve(dest, 'board-' + width + '.png'), fullPage: true })
    if (width > 1000) {
      const box = await by('#scene').boundingBox()
      const aspect = box.width / box.height,
        unit = box.width * Math.min(0.91 / 12, 0.83 / (10 * aspect))
      const point = (x, z) => [
        box.x + box.width * 0.5 + unit * (x - 6),
        box.y + box.height * 0.49 - unit * (z - 5),
      ]
      const drag = async (a, b) => {
        await page.mouse.move(...point(...a))
        await page.mouse.down()
        await page.mouse.move(...point(...b), { steps: 12 })
        await page.mouse.up()
      }
      const score = async (n, good) => {
        await page.waitForFunction(
          ([n, good]) =>
            document.querySelector('#meter b').innerText.trim() === String(n) &&
            document.querySelector('#chip').innerText.includes(good ? '布局可行' : '存在冲突'),
          [n, good],
        )
      }
      const restore = by('#meter button')
      await restore.click()
      assert.match(await by('#result').textContent(), /没有与当前/)
      await drag([2, 2], [3, 3])
      await score(5, true)
      await drag([3, 3], [5, 3])
      await score(11, false)
      await page.screenshot({ path: resolve(dest, 'board-invalid.png') })
      await page.mouse.click(...point(8, 2))
      await page.waitForFunction(() => document.querySelector('#chip').innerText.includes('卡片 B'))
      await by('#fields input').fill('4.5')
      await by('#fields button').click()
      assert.match(await by('#result').textContent(), /声明范围/)
      await by('#fields input').fill('4')
      await by('#fields button').click()
      await score(11, false)
      await restore.click()
      await score(5, true)
      assert.equal(await by('#fields input').inputValue(), '4')
      await page.screenshot({ path: resolve(dest, 'board-restored.png') })
      await drag([3, 3], [0.9, 2])
      await score(3.3, false)
    }
    await page.close()
  }
  assert.deepEqual(errors, [])
  console.log('Workshop checked at desktop and phone widths, including recovery from invalid data.')
} finally {
  await browser.close()
}
