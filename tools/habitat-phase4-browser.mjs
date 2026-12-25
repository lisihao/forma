import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { instrumentGL, instrumentLifetime, waitForHabitat } from './habitat-gpu-check.mjs'

export const out = resolve('test-results/habitat-phase4')
export const hash = async (file) =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex')
export const state = (page) => page.evaluate(() => window.__habitat)

export async function openPlayer(browser, url, mobile, options = {}) {
  await mkdir(out, { recursive: true })
  const offline = !url.startsWith('http:')
  const context = await browser.newContext({
    offline,
    locale: 'zh-CN',
    isMobile: mobile,
    hasTouch: mobile,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    deviceScaleFactor: mobile ? 3 : 1,
    ...options,
  })
  const page = await context.newPage()
  const failures = []
  const counts = { http: 0, models: 0, errors: 0 }
  const fail = (msg) => {
    counts.errors++
    failures.push(msg.slice(0, 500))
  }
  page.on('pageerror', (e) => fail(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') fail(m.text())
  })
  page.on('crash', () => fail('Browser tab crashed'))
  context.on('request', (req) => {
    const u = new URL(req.url())
    if (u.protocol === 'http:' || u.protocol === 'https:') counts.http++
    if (u.pathname.startsWith('/api/')) counts.models++
  })
  await context.route(/^https?:/, (route) => {
    const u = new URL(route.request().url())
    if (offline || u.origin !== new URL(url).origin || u.pathname.startsWith('/api/')) {
      fail('Unexpected network access: ' + u.pathname)
      return route.abort()
    }
    return route.continue()
  })
  page.setDefaultTimeout(20000)
  await instrumentGL(page)
  await instrumentLifetime(page)
  const load = async () => {
    await page.goto((offline ? pathToFileURL(resolve(url)).href : url) + '?diagnostics')
    await waitForHabitat(page)
    assert.equal(await page.locator('canvas').count(), 1)
    assert.deepEqual(failures, [])
  }
  const finish = async () => {
    await context.close()
    assert.deepEqual(failures, [])
    assert.equal(counts.models, 0)
    if (offline) assert.equal(counts.http, 0)
  }
  return {
    page,
    context,
    load,
    finish,
    counts,
    mobile,
    click: (selector) => (mobile ? page.tap(selector) : page.click(selector)),
  }
}
export async function capture(page, name) {
  await page.mouse.move(1, 1)
  await page.evaluate(() => document.fonts.ready)
  const issues = await page.evaluate(() => {
    const bad = []
    if (document.documentElement.scrollWidth > innerWidth) bad.push('page')
    for (const node of document.querySelectorAll(
      'header,footer,#scene,#portal-ui button,#futures button,#transfer-key,#tour-controls button,#tour-caption',
    )) {
      const b = node.getBoundingClientRect()
      if (!b.width || !b.height) continue
      if (
        b.left < -0.5 ||
        b.right > innerWidth + 0.5 ||
        b.bottom > innerHeight + 0.5 ||
        b.top < -0.5 ||
        node.scrollWidth > node.clientWidth + 1
      )
        bad.push(node.id || node.textContent)
    }
    return bad
  })
  assert.deepEqual(issues, [], name + ' clipped controls: ' + issues.join(', '))
  await page.screenshot({ path: join(out, name + '.jpg'), quality: 91, type: 'jpeg' })
}
