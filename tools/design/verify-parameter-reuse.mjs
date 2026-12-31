// node --import tsx tools/design/verify-parameter-reuse.mjs [http://127.0.0.1:port/]
// External recipe, not an installed planner prompt. Exercise the actual UI twice.
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { buildActionPackage } from '../../src/world-capabilities/parametric-package.ts'
import { servePages } from '../pages-static.mjs'
// --recorded replays the unmodified package from a local model invocation.
// No model is called here, and the fresh measurement vectors are not public cases.
const recorded = process.argv.includes('--recorded')
const dir = resolve(recorded ? 'test-results/parameter-recorded' : 'test-results/parameter-reuse')
await mkdir(dir, { recursive: true })
const file = resolve(dir, recorded ? 'measure-allowance.json' : 'snap-to-module.json')
const recipe = JSON.parse(await readFile('examples/design/snap-to-module.json', 'utf8'))
const pkg = recorded
  ? JSON.parse(await readFile('examples/design/measure-allowance.capability.json', 'utf8'))
  : await buildActionPackage(recipe)
assert.equal(pkg.verification.provenance.source, recorded ? 'real_model' : 'human_supplied')
await writeFile(file, JSON.stringify(pkg))
const dev = process.argv.slice(2).find((a) => a.startsWith('http'))
const site = dev ? null : await servePages()
const base = site?.url ?? dev
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(base).hostname))
const browser = await chromium.launch({ channel: 'chrome' })
const result = []
try {
  for (const [world, part, key, scale, step, value] of [
    ['seaside-residence', 'window', 'window_width', 10, recorded ? 6 : 5, recorded ? 8.5 : 8],
    ['seaside-speaker', '', 'cabinet_width', 100, recorded ? 4 : 8, 0.96],
  ]) {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (r) => {
      if (r.url().includes('/api/')) errors.push(r.url())
    })
    try {
      await p.goto(new URL('habitat.html?diagnostics#' + world, base).href)
      await p.waitForFunction(() => window.__habitat?.stage.guide?.ready)
      await p.click('#intent-open')
      await p.click('#parameter-binding > summary')
      await p.waitForSelector('#parameter-package-file:visible')
      await p.setInputFiles('#parameter-package-file', file)
      await p.waitForSelector('#parameter-preview:enabled', { state: 'visible' })
      await p.selectOption('#parameter-part', part)
      await p.selectOption('#parameter-field', key)
      await p.fill('#parameter-scale', String(scale))
      await p.fill('#parameter-input', (recorded ? '1,value,' : 'value,') + step)
      const current = () => p.evaluate((k) => window.__habitat.spec.widgets[0].config.values?.[k], key)
      const previous = await current()
      await p.click('#parameter-preview')
      await p.waitForSelector('#parameter-revoke')
      await p.click('#parameter-revoke')
      assert.equal(await current(), previous)
      await p.click('#parameter-preview')
      await p.waitForSelector('#parameter-revoke')
      await p.click('#intent-accept')
      assert.equal(await current(), value)
      await p.screenshot({ path: resolve(dir, world + '.png') })
      await p.click('#intent-close')
      await p.click('#undo')
      assert.equal(await current(), previous)
      await p.click('#redo')
      assert.equal(await current(), value)
      assert.deepEqual(errors, [])
      result.push({ world, key, value, digest: pkg.definition.digest })
    } catch (e) {
      console.log('Failure', world, errors, (await p.locator('body').innerText()).slice(-700))
      throw e
    } finally {
      await p.close()
    }
  }
  console.log(JSON.stringify(result))
} finally {
  await browser.close()
  await site?.close()
}
