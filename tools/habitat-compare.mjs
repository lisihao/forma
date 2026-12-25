/** Emit a self-contained image comparison. Readings always come from the
 * original browser PNGs. WebP is only the transport for full-room views. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { measureFile } from './photoreal-ruler.mjs'

const views = ['rain', 'sun', 'modern', 'face', 'portrait', 'desk', 'sweep', 'window']
const pose = ({ yaw, zoom, clip, metrics }) => [yaw, zoom, clip, metrics.dpr, metrics.pixels]
export async function createComparison(directory, output) {
  const load = async (name) => JSON.parse(await readFile(join(directory, name + '.json'), 'utf8'))
  const [original, current] = await Promise.all([load('baseline'), load('camera')])
  assert.equal(original.chrome, current.chrome)
  const photos = { ...original.shots, ...current.shots }
  assert.deepEqual(pose(photos['handheld-real-sweep']), pose(photos['handheld-real-window']))
  assert.equal(photos['handheld-real-sweep'].metrics.ae.state, 'metering')
  assert.equal(photos['handheld-real-window'].metrics.ae.state, 'locked')
  const frames = {}
  const encoded = new Map()
  for (const view of views) {
    for (const preset of ['phase2', 'clean', 'handheld-real']) {
      const key = preset + '-' + view
      const shot = photos[key]
      assert.deepEqual(pose(shot), pose(photos['phase2-' + view]), 'matched pose ' + key)
      const file = join(directory, key + '.png')
      const { stats, metrics } = shot
      assert.deepEqual(await measureFile(file), stats, 'ruler receipt differs for ' + key)
      const bytes = await readFile(file)
      const [w, h] = view === 'face' ? [500, 600] : [1440, 745]
      assert.equal(bytes.readUInt32BE(16), w)
      assert.equal(bytes.readUInt32BE(20), h)
      const uri =
        view === 'face'
          ? 'data:image/png;base64,' + bytes.toString('base64')
          : 'data:image/webp;base64,' +
            execFileSync('cwebp', ['-quiet', '-sharp_yuv', '-q', '96', file, '-o', '-'], {
              maxBuffer: bytes.length * 2,
            }).toString('base64')
      const { d40, p50, S50 } = stats
      // The clean and earlier camera have identical initial and settled frames.
      const same = encoded.get(uri)
      frames[key] = {
        d40,
        p50,
        S50,
        ev: preset === 'handheld-real' ? metrics.ae.ev : null,
        ...(same ? { same } : { uri }),
      }
      if (!same) encoded.set(uri, key)
    }
  }
  const template = await readFile(new URL('./habitat-comparison.html', import.meta.url), 'utf8')
  const mark = await readFile('public/forma.svg', 'utf8')
  const slot = /(<script type="application\/json" id="frames">)\s*null\s*<\/script>/
  assert.ok(slot.test(template))
  const html = template
    .replace('<!--FORMA_MARK-->', () => mark.trim())
    .replace(slot, (_, opener) => opener + JSON.stringify(frames) + '</script>')
  await writeFile(output, html)
  return { files: Object.keys(frames).length, unique: encoded.size, bytes: Buffer.byteLength(html) }
}

export async function verifyComparison(browser, file, screens) {
  const checks = []
  for (const mobile of [false, true]) {
    const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }
    const context = await browser.newContext({
      viewport,
      offline: true,
      locale: 'zh-CN',
      hasTouch: mobile,
      isMobile: mobile,
      deviceScaleFactor: mobile ? 2 : 1,
    })
    try {
      const page = await context.newPage()
      const errors = []
      let http = 0,
        models = 0,
        pairs = 0
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text().slice(0, 300))
      })
      context.on('request', (r) => {
        if (/^https?:/.test(r.url())) http++
        if (new URL(r.url()).pathname.startsWith('/api/')) models++
      })
      await context.route(/^https?:/, (r) => r.abort())
      await page.goto(pathToFileURL(resolve(file)).href)
      const pick = async (selector) => (mobile ? page.tap(selector) : page.click(selector))
      async function pair(a, b) {
        const info = await page.evaluate(async () => {
          const imgs = Array.from(document.images)
          await Promise.all(imgs.map((i) => i.decode()))
          const box = document.querySelector('#compare').getBoundingClientRect()
          const problems = Array.from(document.querySelectorAll('button,.side,.tag,header,nav,footer'))
            .filter(
              (el) =>
                el.clientWidth &&
                (el.getBoundingClientRect().right > innerWidth + 1 ||
                  el.scrollWidth > el.clientWidth + 1),
            )
            .map((el) => el.textContent.slice(0, 40))
          return {
            keys: imgs.map((i) => i.dataset.key).sort(),
            sizes: imgs.map((i) => [i.naturalWidth, i.naturalHeight]),
            ratio: box.width / box.height,
            overflow: document.documentElement.scrollWidth - innerWidth,
            problems,
          }
        })
        assert.deepEqual(info.keys, [a, b].sort())
        const size = a.endsWith('-face') ? [500, 600] : [1440, 745]
        assert.deepEqual(info.sizes, [size, size])
        assert.ok(Math.abs(info.ratio - size[0] / size[1]) < 0.001)
        assert.equal(info.overflow, 0)
        assert.deepEqual(info.problems, [])
        pairs++
      }
      const shot = async (name) => {
        await page.mouse.move(0, 0)
        await page.screenshot({
          path: join(screens, name + (mobile ? '-phone' : '') + '.png'),
          fullPage: true,
        })
      }
      for (const mode of ['phase', 'isp']) {
        await pick('[data-mode="' + mode + '"]')
        for (const view of views) {
          await pick('[data-view="' + view + '"]')
          await pair((mode === 'phase' ? 'phase2-' : 'clean-') + view, 'handheld-real-' + view)
          if (mode === 'phase' && view === 'rain') await shot('compare')
          if (mode === 'isp' && view === 'face') await shot('compare-face')
        }
      }
      await pick('[data-mode="ae"]')
      await pair('handheld-real-sweep', 'handheld-real-window')
      await shot('compare-ae')
      const range = page.locator('#split')
      const read = () =>
        range.evaluate((r) => [
          r.value,
          document.querySelector('#compare').style.getPropertyValue('--split'),
        ])
      for (const pct of [100, 0, 50]) {
        await pick('[data-pct="' + pct + '"]')
        assert.deepEqual(await read(), [String(pct), pct + '%'])
      }
      await range.focus()
      await range.press('ArrowRight')
      assert.deepEqual(await read(), ['51', '51%'])
      const box = await range.boundingBox()
      const move = { x: box.x + box.width * 0.25, y: box.y + box.height * 0.5 }
      if (mobile) await page.touchscreen.tap(move.x, move.y)
      else {
        await page.mouse.move(box.x + box.width * 0.5, move.y)
        await page.mouse.down()
        await page.mouse.move(move.x, move.y, { steps: 6 })
        await page.mouse.up()
      }
      const portion = Number((await read())[0])
      assert.ok(portion > 20 && portion < 30, 'range input must follow the pointer')
      assert.deepEqual(errors, [])
      assert.equal(http + models, 0)
      checks.push({
        viewport,
        pairs,
        http,
        models,
        errors,
        slider: mobile ? 'touch and keyboard' : 'drag and keyboard',
      })
    } finally {
      await context.close()
    }
  }
  return checks
}
