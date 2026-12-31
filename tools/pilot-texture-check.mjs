// Decode the source and lossless WebP with the browser used by the actor.
// Run after converting the pinned source with `cwebp -lossless -exact`.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage()
  for (const name of ['coat']) {
    const png = await readFile(`public/plugins/actor-anime-code/${name}.png`)
    const webp = await readFile(`public/plugins/actor-anime-code/${name}.webp`)
    const result = await page.evaluate(
      async ([a, b]) => {
        const bitmap = async (value, type) => {
          const raw = atob(value),
            bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0))
          return createImageBitmap(new Blob([bytes], { type }))
        }
        const [source, result] = await Promise.all([bitmap(a, 'image/png'), bitmap(b, 'image/webp')])
        const canvas = document.createElement('canvas')
        canvas.width = source.width
        canvas.height = source.height
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) throw Error('Canvas unavailable')
        ctx.drawImage(source, 0, 0)
        const one = ctx.getImageData(0, 0, canvas.width, canvas.height).data
        ctx.clearRect(0, 0, canvas.width, canvas.height)
        ctx.drawImage(result, 0, 0)
        const two = ctx.getImageData(0, 0, canvas.width, canvas.height).data
        let differences = 0,
          maximum = 0
        for (let i = 0; i < one.length; i++) {
          const diff = Math.abs(one[i] - two[i])
          differences += Number(diff > 0)
          maximum = Math.max(maximum, diff)
        }
        const equalSize = source.width === result.width && source.height === result.height
        source.close()
        result.close()
        return { equalSize, pixels: canvas.width * canvas.height, differences, maximum }
      },
      [png.toString('base64'), webp.toString('base64')],
    )
    console.log(
      name,
      JSON.stringify({
        ...result,
        png: png.length,
        webp: webp.length,
        pngGzip: gzipSync(png).length,
        webpGzip: gzipSync(webp).length,
      }),
    )
    assert.equal(result.equalSize, true)
    assert.equal(result.differences, 0)
    assert.equal(result.maximum, 0)
  }
} finally {
  await browser.close()
}
