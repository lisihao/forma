import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const output = await build({
  entryPoints: ['src/spatial/habitat-audio.ts'],
  bundle: true,
  format: 'iife',
  globalName: 'habitatAudio',
  write: false,
})
const browser = await chromium.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
})
try {
  const page = await browser.newPage()
  await page.setContent('<button id="unlock">unlock</button>')
  await page.addScriptTag({ content: output.outputFiles[0].text })
  const measurements = await page.evaluate(async () => {
    const offline = new OfflineAudioContext(1, 48000 * 4, 48000)
    const buffers = habitatAudio.synthesizeHabitatBuffers(offline)
    const measurements = {}
    for (const [name, buffer] of Object.entries(buffers)) {
      const ctx = new OfflineAudioContext(1, 48000 * 4, 48000)
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(ctx.destination)
      source.start()
      const samples = (await ctx.startRendering()).getChannelData(0)
      let energy = 0,
        peak = 0
      for (const s of samples) {
        energy += s * s
        peak = Math.max(peak, Math.abs(s))
      }
      measurements[name] = { rms: Math.sqrt(energy / samples.length), peak }
    }
    window.audio = habitatAudio.createHabitatAudio()
    document.querySelector('#unlock').onclick = () => window.audio.unlock()
    window.audio.set({ enabled: true, skin: 'jiangnan-study', rain: 1, birds: 1, wind: 1 })
    return measurements
  })
  await page.click('#unlock')
  assert.equal(await page.evaluate(() => window.audio.diagnostics().contextState), 'running')
  await page.evaluate(() => {
    window.audio.set({ enabled: false, skin: 'jiangnan-study', rain: 0, birds: 0, wind: 0 })
    window.audio.set({ enabled: true, skin: 'modern-studio', rain: 0, birds: 0, wind: 1 })
    window.audio.impact(0.5)
    window.audio.orient(1)
  })
  await page.waitForTimeout(1100)
  assert.equal(await page.evaluate(() => window.audio.diagnostics().contextState), 'running')
  await page.evaluate(() =>
    window.audio.set({ enabled: false, skin: 'modern-studio', rain: 0, birds: 0, wind: 0 }),
  )
  await page.waitForTimeout(1200)
  assert.equal(await page.evaluate(() => window.audio.diagnostics().contextState), 'suspended')
  await page.evaluate(() =>
    window.audio.set({ enabled: true, skin: 'jiangnan-study', rain: 1, birds: 0, wind: 0 }),
  )
  await page.waitForTimeout(100)
  assert.equal(await page.evaluate(() => window.audio.diagnostics().contextState), 'running')
  // Delay a real suspend to exercise an enable arriving while it is in flight.
  await page.evaluate(() => {
    const original = AudioContext.prototype.suspend
    AudioContext.prototype.suspend = function () {
      return new Promise((resolve) => {
        window.releaseSuspend = () => resolve(original.call(this))
      })
    }
    window.audio.set({ enabled: false, skin: 'jiangnan-study', rain: 0, birds: 0, wind: 0 })
  })
  await page.waitForFunction(() => typeof window.releaseSuspend === 'function')
  await page.evaluate(() => {
    window.audio.set({ enabled: true, skin: 'jiangnan-study', rain: 1, birds: 0, wind: 0 })
    window.releaseSuspend()
  })
  await page.waitForTimeout(150)
  assert.equal(await page.evaluate(() => window.audio.diagnostics().contextState), 'running')
  await page.evaluate(() => window.audio.dispose())
  const result = {
    offline: measurements,
    lifecycle:
      'running -> rapid off/on running -> off suspended -> on running -> delayed suspend/on race running -> disposed',
  }
  await mkdir('.local/habitat/audio', { recursive: true })
  await writeFile('.local/habitat/audio/verification.json', JSON.stringify(result, null, 2) + '\n')
  console.log(JSON.stringify(result, null, 2))
} finally {
  await browser.close()
}
