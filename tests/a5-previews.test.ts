import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { chromium, type Browser, type Page } from 'playwright-core'
import { chromeWebGLArgs } from './chrome-webgl'

// Explicit opt-in: uses the existing local Vite server and a local Chrome.
const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const skip = !process.env.FORMA_PREVIEW_TEST || !existsSync(chrome)
async function open(forceCpu: boolean): Promise<{ browser: Browser; page: Page }> {
  const browser = await chromium.launch({
    executablePath: chrome,
    headless: true,
    args: chromeWebGLArgs,
  })
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } })
  if (forceCpu)
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        type: string,
        ...args: unknown[]
      ) {
        if (type === 'webgl2') return null
        return (original as Function).call(this, type, ...args)
      } as typeof HTMLCanvasElement.prototype.getContext
    })
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== 'http://127.0.0.1:5527') return route.abort()
    if (url.pathname === '/__previews_test__')
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><title>Preview test</title>',
      })
    return route.continue()
  })
  await page.goto('http://127.0.0.1:5527/__previews_test__')
  return { browser, page }
}

test(
  'preview queue produces bounded WebP, cancels and cleans up',
  { skip, timeout: 60000 },
  async (t) => {
    const { browser, page } = await open(false)
    try {
      const result = await page.evaluate(async () => {
        const load = new Function('p', 'return import(p)')
        const { productPreviews } = await load('/src/spatial/previews.ts')
        const { samples } = await load('/src/home/selection.ts')
        const { assemble } = await load('/src/spatial/upholstery.ts')
        const models = samples().map((x: { model: unknown }) => x.model)
        const service = productPreviews()
        const urls = await Promise.all(models.slice(0, 3).map((m: unknown) => service.render(m)))
        const bitmaps = await Promise.all(
          urls.map(async (u: string) => createImageBitmap(await (await fetch(u)).blob())),
        )
        const dimensions = bitmaps.map((b: ImageBitmap) => [b.width, b.height])
        bitmaps.forEach((b: ImageBitmap) => b.close())
        const imported = assemble({
          name: 'Imported sofa',
          description: 'linen',
          color: 'beige',
          material: 'linen',
          width: 1.73,
          depth: 0.91,
          height: 0.82,
        })
        const importedUrl = await service.render(imported)
        const activeCanvases = document.querySelectorAll('body > canvas').length
        const gl = document.querySelector<HTMLCanvasElement>('body > canvas')?.getContext('webgl2')
        const debug = gl?.getExtension('WEBGL_debug_renderer_info')
        const gpuRenderer =
          gl && (debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER))
        service.stop()
        const remaining = document.querySelectorAll('body > canvas').length
        const afterStop = await service.render(models[0]).then(
          () => false,
          () => true,
        )
        const invalid = structuredClone(models[0])
        invalid.pieces[0].w = -1
        const recovery = productPreviews()
        const invalidRejected = await recovery.render(invalid).then(
          () => false,
          () => true,
        )
        const validAfterInvalid = (await recovery.render(models[0])).startsWith('data:image/webp;')
        recovery.stop()
        const visibilityService = productPreviews()
        ;(window as Window & { previewHidden?: boolean }).previewHidden = true
        Object.defineProperty(document, 'hidden', {
          configurable: true,
          get: new Function('return window.previewHidden') as () => boolean,
        })
        let finished = false
        const waiting = visibilityService.render(models[0]).then((v: string) => {
          finished = true
          return v
        })
        await new Promise((r) => setTimeout(r, 120))
        const paused = !finished
        ;(window as Window & { previewHidden?: boolean }).previewHidden = false
        document.dispatchEvent(new Event('visibilitychange'))
        const resumed = (await waiting).startsWith('data:image/webp;')
        visibilityService.stop()
        Reflect.deleteProperty(document, 'hidden')
        const bounded = productPreviews()
        Object.defineProperty(document, 'hidden', {
          configurable: true,
          get: new Function('return true') as () => boolean,
        })
        const requests = Array.from({ length: 33 }, () =>
          bounded.render(models[0]).then(
            () => 'ok',
            (e: Error) => e.message,
          ),
        )
        await new Promise((r) => setTimeout(r, 100))
        bounded.stop()
        const statuses = await Promise.all(requests)
        Reflect.deleteProperty(document, 'hidden')
        return {
          valid: urls.every((u: string) => u.startsWith('data:image/webp;')),
          imported: importedUrl.startsWith('data:image/webp;') && !urls.includes(importedUrl),
          unique: new Set(urls).size,
          dimensions,
          activeCanvases,
          gpuRenderer,
          remaining,
          afterStop,
          invalidRejected,
          validAfterInvalid,
          paused,
          resumed,
          full: statuses.filter((s: string) => s.includes('队列已满')).length,
          stopped: statuses.filter((s: string) => s.includes('已停止')).length,
          finalCanvases: document.querySelectorAll('body > canvas').length,
        }
      })
      assert.equal(result.valid, true)
      assert.equal(result.imported, true)
      assert.equal(result.unique, 3)
      assert.deepEqual(result.dimensions, [
        [260, 136],
        [260, 136],
        [260, 136],
      ])
      assert.equal(result.activeCanvases, 1)
      assert(result.gpuRenderer)
      if (process.env.FORMA_CI_SWIFTSHADER === '1') assert.match(result.gpuRenderer, /SwiftShader/i)
      t.diagnostic(`GPU renderer: ${result.gpuRenderer}`)
      assert.equal(result.remaining, 0)
      assert.equal(result.afterStop, true)
      assert.equal(result.invalidRejected, true)
      assert.equal(result.validAfterInvalid, true)
      assert.equal(result.paused, true)
      assert.equal(result.resumed, true)
      assert.equal(result.full, 1)
      assert.equal(result.stopped, 32)
      assert.equal(result.finalCanvases, 0)
    } finally {
      await browser.close()
    }
  },
)

test(
  'preview falls back to the actual CPU renderer when WebGL2 is unavailable',
  { skip, timeout: 90000 },
  async () => {
    const { browser, page } = await open(true)
    try {
      const result = await page.evaluate(async () => {
        const load = new Function('p', 'return import(p)')
        const { productPreviews } = await load('/src/spatial/previews.ts')
        const { samples } = await load('/src/home/selection.ts')
        const service = productPreviews()
        try {
          const value = await service.render(samples()[0].model)
          const image = await createImageBitmap(await (await fetch(value)).blob())
          const size = [image.width, image.height]
          const output = document.createElement('canvas')
          output.width = image.width
          output.height = image.height
          const ctx = output.getContext('2d')!
          ctx.drawImage(image, 0, 0)
          const pixels = ctx.getImageData(0, 0, image.width, image.height).data
          let colored = 0
          for (let i = 0; i < pixels.length; i += 4)
            if (pixels[i] > pixels[i + 2] + 15 && pixels[i] < 235) colored++
          image.close()
          return {
            valid: value.startsWith('data:image/webp;'),
            size,
            colored,
            backendCanvas: document.querySelectorAll('body > canvas').length,
          }
        } finally {
          service.stop()
        }
      })
      assert.equal(result.valid, true)
      assert.deepEqual(result.size, [260, 136])
      assert.equal(result.backendCanvas, 1)
      assert(result.colored > 1000)
      assert.equal(await page.locator('body > canvas').count(), 0)
    } finally {
      await browser.close()
    }
  },
)
