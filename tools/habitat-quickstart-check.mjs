/** The loopback preview runs the same strict, self-contained document as file://.
 * A successful HTTP response alone cannot tell us that WebGL or textures work. */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { waitForHabitat } from './habitat-gpu-check.mjs'

const folder = await mkdtemp(join(tmpdir(), 'forma-habitat-'))
const browser = await chromium.launch({ channel: 'chrome' })
const cli = 'tools/habitat.mjs'
const run = (...args) => execFileSync(process.execPath, [cli, ...args], { maxBuffer: 32_000_000 })
const errors = []
async function check(url, spent, coffee) {
  const offline = url.startsWith('file:')
  const page = await browser.newPage({ offline, locale: 'zh-CN' })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  const allowed = url + '?diagnostics'
  page.on('request', (req) => {
    if (/^https?:/.test(req.url()) && req.url() !== allowed) errors.push(req.url())
  })
  try {
    await page.goto(allowed)
    await waitForHabitat(page)
    const state = await page.evaluate(() => window.__habitat)
    assert.equal(state.facts.spent, spent)
    assert.equal(state.stage.metrics.camera, 'handheld-real')
    assert.ok(state.stage.metrics.sceneTriangles > 0)
    if (coffee) {
      assert.equal(state.stage.frame.weather, Number(spent <= 50))
      assert.equal(Math.sign(state.stage.tilt), Math.sign(50 - spent))
    }
    await page.click('#law')
    assert.equal(await page.locator('#channel option').count(), 1)
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}
try {
  for (const coffee of [true, false]) {
    const file = join(folder, coffee ? 'my-space.json' : 'my-table.csv')
    if (coffee) run('init', file)
    else await writeFile(file, 'name,amount,category\nCoffee,30,Daily\nBooks,60,Study\n')
    const server = spawn(process.execPath, [cli, 'serve', file], {
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    const stopped = once(server, 'exit')
    try {
      const url = await Promise.race([
        once(server.stdout, 'data').then(([chunk]) => String(chunk).trim()),
        stopped.then(() => {
          throw Error('Preview exited before listening')
        }),
      ])
      assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/)
      await check(url, coffee ? 30 : 90, coffee)
      if (coffee) {
        await writeFile(file, (await readFile(file, 'utf8')).replace('"amount": 30', '"amount": 60'))
        await check(url, 60, coffee)
      }
    } finally {
      server.kill()
      await stopped
    }
    const packed = join(folder, 'export.html')
    await writeFile(packed, run('pack', file))
    await check(pathToFileURL(packed).href, coffee ? 60 : 90, coffee)
  }
  console.log('✓ JSON edit, CSV preview and both standalone exports rendered with embedded resources')
} finally {
  await browser.close()
  await rm(folder, { recursive: true, force: true })
}
