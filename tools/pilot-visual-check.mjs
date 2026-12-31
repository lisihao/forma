// Local screenshot experiment. Start the Vite server on port 5538 first.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
const b = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] }),
  root = 'http://127.0.0.1:5538/habitat.html?diagnostics#seaside-residence'
try {
  const images = new Map()
  for (const [name, pilot, coat, legs] of [
    [
      'original',
      '.local/startup/before/plugins/actor-anime-code/pilot.glb',
      'public/plugins/actor-anime-code/coat.png',
      'public/plugins/actor-anime-code/legs.png',
    ],
    [
      'current',
      'public/plugins/actor-anime-code/pilot.glb',
      'public/plugins/actor-anime-code/coat.webp',
      'public/plugins/actor-anime-code/legs.png',
    ],
    [
      'quant',
      '.local/startup/actor/pilot-quant.glb',
      'public/plugins/actor-anime-code/coat.webp',
      'public/plugins/actor-anime-code/legs.png',
    ],
  ]) {
    const p = await b.newPage({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
    })
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('console', (m) => {
      if (m.type() === 'error') console.log(name, 'console', m.text().slice(0, 140))
    })
    for (const [url, path, type] of [
      ['**/actor-anime-code/pilot.glb', pilot, 'model/gltf-binary'],
      ['**/actor-anime-code/coat.webp', coat, 'application/octet-stream'],
      ['**/actor-anime-code/legs.png', legs, 'application/octet-stream'],
    ]) {
      const data = await readFile(path)
      await p.route(url, (r) =>
        r.fulfill({ status: 200, headers: { 'Content-Type': type }, body: data }),
      )
    }
    await p.goto(root)
    await p.waitForFunction(() => window.__habitat?.stage?.guide?.ready === true, null, {
      timeout: 45000,
    })
    await p.waitForTimeout(1700)
    images.set(name, await p.screenshot({ path: '.local/startup/actor/' + name + '.png' }))
    await p.waitForTimeout(900)
    images.set(
      name + '-repeat',
      await p.screenshot({ path: '.local/startup/actor/' + name + '-repeat.png' }),
    )
    assert.deepEqual(errors, [])
    console.log(
      name,
      JSON.stringify(
        await p.evaluate(() => ({
          guide: window.__habitat.stage.guide.ready,
          errors: window.__habitat.pluginErrors,
        })),
      ),
    )
    await p.close()
  }
  const p = await b.newPage()
  for (const [name, png] of images) {
    const metric = await p.evaluate(
      async ([left, right]) => {
        const bitmap = async (s) =>
          createImageBitmap(
            new Blob([Uint8Array.from(atob(s), (c) => c.charCodeAt(0))], { type: 'image/png' }),
          )
        const [a, b] = await Promise.all([bitmap(left), bitmap(right)])
        if (a.width !== b.width || a.height !== b.height) throw Error('Different screenshot dimensions')
        const c = document.createElement('canvas')
        c.width = a.width
        c.height = a.height
        const ctx = c.getContext('2d', { willReadFrequently: true })
        if (!ctx) throw Error('No canvas')
        ctx.drawImage(a, 0, 0)
        const one = ctx.getImageData(0, 0, c.width, c.height).data
        ctx.clearRect(0, 0, c.width, c.height)
        ctx.drawImage(b, 0, 0)
        const two = ctx.getImageData(0, 0, c.width, c.height).data
        let total = 0,
          max = 0,
          changed = 0
        for (let i = 0; i < one.length; i += 4) {
          let pixel = false
          for (let j = 0; j < 3; j++) {
            const n = Math.abs(one[i + j] - two[i + j])
            total += n
            max = Math.max(max, n)
            pixel ||= n !== 0
          }
          changed += Number(pixel)
        }
        a.close()
        b.close()
        return { changed, max, mae: total / (c.width * c.height * 3), pixels: c.width * c.height }
      },
      [images.get('original').toString('base64'), png.toString('base64')],
    )
    console.log('pixels', name, JSON.stringify(metric))
  }
  await p.close()
} finally {
  await b.close()
}
