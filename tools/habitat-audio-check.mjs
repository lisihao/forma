import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const output = await build({
  entryPoints: ['src/spatial/habitat-audio.ts'],
  bundle: true,
  format: 'iife',
  globalName: 'habitatAudio',
  write: false,
})
const layers = ['rain', 'birds', 'wind']
const encoded = Object.fromEntries(
  await Promise.all(
    layers.map(async (name) => [
      name,
      (await readFile(`public/habitat/audio/${name}.opus`)).toString('base64'),
    ]),
  ),
)
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage()
  await page.setContent('<button id="unlock">unlock</button>')
  await page.addScriptTag({ content: output.outputFiles[0].text })
  const measurements = await page.evaluate(async (encoded) => {
    const layers = ['rain', 'birds', 'wind']
    const recordings = Object.fromEntries(
      layers.map((name) => [name, Uint8Array.from(atob(encoded[name]), (c) => c.charCodeAt(0))]),
    )
    const result = {}
    for (const name of layers) {
      const decoder = new OfflineAudioContext(2, 1, 48000)
      const buffer = await decoder.decodeAudioData(recordings[name].slice().buffer)
      // Render the entire decoded recording, preserving its channel count.
      const ctx = new OfflineAudioContext(buffer.numberOfChannels, buffer.length, buffer.sampleRate)
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(ctx.destination)
      source.start()
      const rendered = await ctx.startRendering()
      let energy = 0,
        peak = 0,
        count = 0
      for (let channel = 0; channel < rendered.numberOfChannels; channel++) {
        for (const sample of rendered.getChannelData(channel)) {
          if (!Number.isFinite(sample)) throw new Error(`${name} has non-finite audio`)
          energy += sample * sample
          peak = Math.max(peak, Math.abs(sample))
          count++
        }
      }
      result[name] = {
        duration: buffer.duration,
        channels: buffer.numberOfChannels,
        rms: Math.sqrt(energy / count),
        peak,
        bytes: recordings[name].byteLength,
      }
    }
    window.loadCount = 0
    window.audio = habitatAudio.createHabitatAudio({
      recordings: async () => {
        window.loadCount++
        return recordings
      },
    })
    document.querySelector('#unlock').onclick = () => {
      window.unlockResult = window.audio.unlock()
    }
    window.audio.set({ enabled: true, skin: 'jiangnan-study', rain: 1, birds: 1, wind: 1 })
    return result
  }, encoded)
  for (const [name, value] of Object.entries(measurements)) {
    assert.ok(value.duration >= 10 && value.duration <= 22, `${name} duration`)
    assert.ok(value.rms > 0.00001 && value.peak > 0 && value.peak <= 1.1, `${name} levels`)
  }
  await page.click('#unlock')
  await page.evaluate(() => window.unlockResult)
  assert.equal(await page.evaluate(() => window.audio.diagnostics().contextState), 'running')
  assert.deepEqual(await page.evaluate(() => window.audio.diagnostics().sampleSources), {
    rain: 'recording',
    birds: 'recording',
    wind: 'recording',
  })
  assert.equal(await page.evaluate(() => window.loadCount), 1)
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
  assert.equal(await page.evaluate(() => window.loadCount), 1)
  await page.evaluate(() => window.audio.dispose())
  assert.equal(await page.evaluate(() => window.audio.diagnostics().disposed), true)
  console.log(
    JSON.stringify(
      {
        offline: measurements,
        lifecycle:
          'loaded once -> running -> rapid off/on -> suspended -> running -> delayed suspend/on race -> disposed',
      },
      null,
      2,
    ),
  )
} finally {
  await browser.close()
}
