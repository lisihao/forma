// Run after build. Pass a downloaded .forma-template.json to replay another
// creator's design. This receiver has no model service and no external store.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile, mkdir, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { servePages } from '../pages-static.mjs'
import {
  instrumentGL,
  instrumentLifetime,
  measureQuiet,
  waitForHabitat,
} from '../habitat-gpu-check.mjs'
import { describeTemplate } from '../../src/assets-hub/template-store.ts'
import { verifyTemplatePackage } from '../../src/world-ir/design-template.ts'

const dir = resolve('test-results/template-exchange')
await mkdir(dir, { recursive: true })
const file = process.argv[2] ?? 'public/assets/hub/templates/forma/walnut-monitor@1.json'
const { pkg } = await verifyTemplatePackage(JSON.parse(await readFile(file, 'utf8')))
const descriptor = describeTemplate(pkg),
  routes = [],
  errors = []
const site = await servePages()
const market = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  routes.push(url)
  res.writeHead(200, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': new URL(site.url).origin,
    'Cache-Control': 'no-store',
  })
  res.end(
    JSON.stringify(
      url.pathname === '/templates/search'
        ? [descriptor]
        : url.pathname === '/templates/fetch' && url.searchParams.get('uri') === descriptor.uri
          ? pkg
          : null,
    ),
  )
})
await new Promise((done) => market.listen(0, '127.0.0.1', done))
const endpoint = 'http://127.0.0.1:' + market.address().port
const b = await chromium.launch({ channel: 'chrome' })
const downloads = async (p, id, name) => {
  const [d] = await Promise.all([p.waitForEvent('download'), p.click(id)])
  const path = resolve(dir, name)
  await d.saveAs(path)
  return path
}
const config = (p) =>
  p.evaluate(() => window.__habitat.spec.widgets.find((w) => w.type === 'assembly').config)
async function open(url, offline = false) {
  const p = await b.newPage({ offline, viewport: { width: 1320, height: 860 } })
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    if (
      /^https?:/.test(r.url()) &&
      (offline || (!r.url().startsWith(site.url) && !r.url().startsWith(endpoint + '/')))
    )
      errors.push('unexpected HTTP ' + r.url())
  })
  await instrumentGL(p)
  await instrumentLifetime(p)
  await p.goto(url)
  await p.waitForFunction(
    () => window.__habitat?.stage?.guide?.ready && window.__habitat.stage.outdoor?.mapped,
  )
  await waitForHabitat(p)
  return p
}
async function finish(p, label) {
  const idle = await measureQuiet(p)
  await p.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })),
  )
  await p.waitForTimeout(1200)
  const handles = await p.evaluate(() => window.liveGL)
  console.log(label, { idle, handles })
  assert.equal(Object.keys(handles).length, 10)
  assert.ok(Object.values(handles).every((n) => n === 0))
  await p.close()
}
try {
  for (const [id, name] of [
    ['seaside-residence', 'Rule'],
    ['seaside-speaker', 'Store'],
  ]) {
    const remote = name === 'Store'
    const p = await open(site.url + 'habitat.html?diagnostics#' + id)
    const before = await config(p)
    await p.click('#design-templates')
    await p.waitForSelector('[data-template]')
    if (remote) {
      await p.selectOption('#template-store', 'remote')
      await p.fill('#template-endpoint', endpoint)
      await p.fill('#template-query', descriptor.title)
      await p.click('.template-body summary')
      await p.fill('#template-category', descriptor.category)
      await p.fill('#template-style', descriptor.style)
      await p.selectOption('#template-origin', descriptor.source)
      assert.equal(routes.length, 0)
      await p.click('#template-search')
    }
    await p.click('[data-template]')
    await p.waitForSelector('#template-accept')
    if (remote) {
      assert.deepEqual(
        routes.map((u) => u.pathname),
        ['/templates/search', '/templates/fetch'],
      )
      assert.equal(routes[0].searchParams.get('source'), descriptor.source)
      await p.click('#template-discard')
      assert.deepEqual(await config(p), before)
      await p.click('#design-templates')
      await p.selectOption('#template-store', 'local')
      await p.click('[data-template]')
    }
    const field = p.locator('[id^=template-value-]').first()
    const { key, change, min } = await field.evaluate((e) => ({
      key: e.id.slice('template-value-'.length),
      change: e.valueAsNumber === Number(e.min) ? e.max : e.min,
      min: e.min,
    }))
    await field.fill(change)
    await field.press('Enter')
    await p.click('#template-accept')
    const after = await config(p)
    assert.equal(after.values[key], Number(change))
    assert.equal(after.template.via, remote ? 'store_imported' : 'builtin_rule')
    if (remote) assert.equal(after.template.sha256, pkg.sha256)
    await p.click('#undo')
    assert.deepEqual(await config(p), before)
    await p.click('#redo')
    assert.deepEqual(await config(p), after)
    if (remote) {
      await p.click('#design-templates')
      await p.selectOption('#template-store', 'local')
      await p.click('[data-remove]')
      assert.equal(await p.locator('[data-remove]').count(), 0)
      await p.click('#template-close')
      assert.deepEqual(await config(p), after)
    } else {
      await p.click('.interior-visit-button')
      await p.waitForSelector('#room[data-interior-visit]')
      await p.click('.interior-visit-button')
    }
    await p.click('#atelier-open')
    const glb = await readFile(await downloads(p, '.atelier-export-glb', name + '.glb'))
    assert.equal(glb.toString('ascii', 0, 4), 'glTF')
    assert.equal(glb.readUInt32LE(8), glb.length)
    await p.click('#atelier-close')
    for (const role of ['Author', 'Viewer']) {
      await p.click('#export')
      const out = await downloads(
        p,
        role === 'Author' ? '#share-download' : '#share-customer',
        name + '-' + role + '.html',
      )
      console.log(
        name,
        role,
        (await stat(out)).size,
        'bytes',
        after.template.source,
        after.template.via,
        'GLB',
        glb.length,
      )
      const q = await open(pathToFileURL(out).href + '?diagnostics', true)
      assert.deepEqual(await config(q), after)
      await q.screenshot({ path: resolve(dir, name + '-' + role + '.png') })
      if (role === 'Author') {
        await q.click('#atelier-open')
        await q.locator('#atelier-' + key).press(change === min ? 'End' : 'Home')
        await q.click('#atelier-close')
        assert.notDeepEqual(await config(q), after)
        await q.click('#undo')
        assert.deepEqual(await config(q), after)
      } else assert.equal(await q.isVisible('#export'), false)
      await finish(q, name + '-' + role)
    }
    await finish(p, name)
  }
  assert.deepEqual(errors, [])
  assert.equal(routes.length, 2)
  console.log('PASS', pkg.sha256, 'Offline HTTP 0, model calls 0')
} finally {
  await b.close()
  market.close()
  await site.close()
}
