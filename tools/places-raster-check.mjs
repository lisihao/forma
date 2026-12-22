/** Compare completed, partially reused CPU worker frames with an independent
 * un-clipped invocation of the actual release WASM. Includes picking data. */
import { chromium } from 'playwright-core'
import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const url = new URL(process.env.FORMA_PLACES_URL ?? 'http://127.0.0.1:5350/places.html')
assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname))
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--disable-gpu', '--disable-webgl', '--disable-3d-apis'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1568, height: 892 } })
  await page.goto(url.href)
  const idle = () => page.waitForFunction(() => window.places?.idle)
  await idle()
  await page.locator('[data-item=jar]').click()
  await page.locator('button[data-action=shape]').click()
  await idle()
  await page.evaluate(async () => {
    const { instance } = await WebAssembly.instantiate(
      await fetch('/forma.wasm').then((r) => r.arrayBuffer()),
      {},
    )
    const api = instance.exports,
      handle = api.make_places()
    const records = []
    const data = window.places.stage.painter.displayed
    const set = (id, pic) => {
      const ptr = api.places_map(handle, id, pic.w, pic.h)
      if (!ptr) throw Error('Rejected texture')
      new Uint8ClampedArray(api.memory.buffer, ptr, pic.data.length).set(pic.data)
    }
    set(0, data.sky)
    set(128, data.shot.wood)
    const reference = (f) => {
      const ptr = api.reserve(f.stream.byteLength),
        cfg = api.reserve(56),
        out = api.reserve(f.w * f.h * 8)
      try {
        new Float32Array(api.memory.buffer, ptr, f.stream.length).set(f.stream)
        new Float32Array(api.memory.buffer, cfg, 14).set(f.cam)
        if (!api.places_scene(handle, ptr, f.stream.length) || !api.places_view(handle, cfg))
          throw Error('Cannot reproduce the scene')
        const tests = api.places_band(handle, out, 0, f.h)
        const n = f.w * f.h,
          buf = api.memory.buffer
        const color = new Uint32Array(buf, out, n),
          z = new Uint16Array(buf, out + n * 4, n),
          owner = new Uint16Array(buf, out + n * 6, n)
        const view = new Uint32Array(f.rgba.buffer, f.rgba.byteOffset, n)
        let differentColor = 0,
          differentDepth = 0,
          differentId = 0
        for (let k = 0; k < n; k++) {
          if (color[k] !== view[k]) differentColor++
          if (z[k] !== f.depth[k]) differentDepth++
          if (owner[k] !== f.owner[k]) differentId++
        }
        return { n, tests, differentColor, differentDepth, differentId }
      } finally {
        api.release(ptr, f.stream.byteLength)
        api.release(cfg, 56)
        api.release(out, f.w * f.h * 8)
      }
    }
    const samples = []
    window.addEventListener('forma:frame', (e) => {
      const f = window.places.stage.painter.displayed
      if (e.detail.reused && samples.length < 3) {
        samples.push({
          ...f,
          rgba: f.rgba.slice(),
          depth: f.depth.slice(),
          owner: f.owner.slice(),
          stream: f.stream.slice(),
          cam: f.cam.slice(),
        })
      }
    })
    Object.assign(window, {
      checkReuse: (field) => {
        const selected = samples.splice(0)
        for (const f of selected)
          records.push({
            field,
            id: f.id,
            w: f.w,
            h: f.h,
            reused: f.reused,
            clippedTests: f.tests,
            ...reference(f),
          })
        return records
      },
    })
  })
  let rows
  for (const [handle, dx, dy] of [
    ['lip', 42, 0],
    ['belly', -21, -25],
    ['base', -18, 0],
    ['height', 0, -29],
  ]) {
    const p = await page.locator('[data-grip=' + handle + '] .pearl').boundingBox()
    assert.ok(p)
    const x = p.x + p.width / 2,
      y = p.y + p.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 32 })
    await page.mouse.up()
    await idle()
    rows = await page.evaluate((k) => window.checkReuse(k), handle)
    assert.ok(rows.some((r) => r.field === handle))
  }
  const dir = 'test-results/places/pixels'
  await mkdir(dir, { recursive: true })
  await writeFile(dir + '/result.json', JSON.stringify(rows, null, 2) + '\n')
  assert.ok(
    rows.every(
      (r) =>
        r.reused > 0 &&
        r.tests > r.clippedTests &&
        r.differentColor === 0 &&
        r.differentDepth === 0 &&
        r.differentId === 0,
    ),
  )
  console.log(
    'Identical RGBA, millimetre depth and object owner at',
    rows.reduce((sum, r) => sum + r.n, 0),
    'pixels in',
    rows.length,
    'movement frames',
  )
} finally {
  await browser.close()
}
