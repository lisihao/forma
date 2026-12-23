import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

// Vite must already be running. Route every request so this process cannot
// fetch catalogue images or any other remote resource.
const origin = process.env.FORMA_PREVIEW_ORIGIN || 'http://127.0.0.1:5527'
const url = new URL(origin)
if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.port !== '5527')
  throw new Error('Preview baking requires the existing 127.0.0.1:5527 Vite server')
const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({
  executablePath: chrome,
  headless: true,
  args: ['--enable-gpu'],
})
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 })
  await page.route('**/*', async (route) => {
    const request = new URL(route.request().url())
    if (request.origin !== url.origin) return route.abort()
    if (request.pathname === '/__forma_preview_bake__')
      return route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><title>Local preview bake</title>',
      })
    return route.continue()
  })
  page.on('pageerror', (e) => console.error('Browser:', e.message))
  await page.goto(origin + '/__forma_preview_bake__')
  const images = await page.evaluate(async () => {
    const { productPreviews } = await import('/src/spatial/previews.ts')
    const { samples } = await import('/src/home/selection.ts')
    const choices = samples(),
      previews = productPreviews(),
      result = []
    try {
      for (const { item, model } of choices) {
        if (!model || !/^[a-zA-Z0-9_-]+$/.test(item.id)) throw new Error(`Invalid sample: ${item.name}`)
        const data = await previews.render(model)
        result.push({ id: item.id, name: item.name, data })
      }
      return result
    } finally {
      previews.stop()
    }
  })
  if (images.length !== 10 || new Set(images.map((x) => x.id)).size !== 10)
    throw new Error('Expected ten unique sample products')
  const output = resolve('public/home/views')
  await mkdir(output, { recursive: true })
  for (const { id, name, data } of images) {
    if (!data.startsWith('data:image/webp;base64,')) throw new Error(`Invalid WebP: ${id}`)
    const bytes = Buffer.from(data.slice('data:image/webp;base64,'.length), 'base64')
    if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP')
      throw new Error(`Invalid WebP data: ${id}`)
    await writeFile(resolve(output, `${id}.webp`), bytes)
    console.log(`${id} ${name}: ${bytes.length} bytes`)
  }
} finally {
  await browser.close()
}
