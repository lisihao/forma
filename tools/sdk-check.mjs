import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const origin = new URL(process.env.FORMA_TEST_URL || 'http://127.0.0.1:5350').origin
const modulePath = process.env.FORMA_TEST_MODULE || '/forma.mjs'
const zonePath = process.env.FORMA_ZONE_MODULE || '/zones.mjs'
if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(origin))
  throw Error('A loopback HTTP origin is required')
for (const path of [modulePath, zonePath])
  if (!path.startsWith('/') || path.startsWith('//'))
    throw Error('Modules must use absolute same-origin paths')
const out = '.local/sdk-check'
await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--disable-gpu', '--disable-webgl', '--disable-3d-apis'],
})
const blocked = [],
  errors = [],
  results = []
const context = await browser.newContext({
  viewport: { width: 1000, height: 700 },
  deviceScaleFactor: 1,
})
await context.route('**/*', async (route) => {
  const url = new URL(route.request().url())
  if (url.origin !== origin || url.pathname.startsWith('/api/')) {
    blocked.push(url.href)
    return route.abort()
  }
  if (url.pathname === '/sdk-host')
    return route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><meta charset="utf-8"><style>html,body,main{margin:0;width:100%;height:100%}</style><main></main>',
    })
  return route.continue()
})
const page = await context.newPage()
page.on('pageerror', (error) => errors.push(error.message))
page.setDefaultTimeout(10000)
const namespace = 'sdk_parcel_' + Date.now().toString(36)
const setup = async (storage, restore = false) =>
  page.evaluate(
    async ({ modulePath, zonePath, storage, restore }) => {
      const sdk = await import(modulePath),
        zones = await import(zonePath)
      const kit = sdk.createForma({ capabilities: [zones.zoneCapability({ mass: 'gram' })] })
      const spec = {
        title: '邮包称重台',
        sky: 'coast',
        room: {
          width: 6,
          depth: 6,
          stations: [{ key: 'table', label: '称重台', at: [0, 0.8, 0], size: [4, 2] }],
        },
        items: [
          {
            id: 'parcelA',
            kind: 'book',
            name: '小邮包',
            surface: 'table',
            x: 0.4,
            z: 0,
            fields: { mass: 400 },
          },
          {
            id: 'parcelB',
            kind: 'book',
            name: '大邮包',
            surface: 'table',
            x: 1.1,
            z: 0,
            fields: { mass: 800 },
          },
        ],
        extensions: [
          zones.zonesEntry({
            unit: 'gram',
            zones: [
              {
                key: 'scale',
                surface: 'table',
                label: '限重区',
                rect: [-1, 0, 2, 2],
                value: 'mass',
                budget: 1000,
              },
            ],
          }),
        ],
      }
      const defined = kit.define(spec)
      const host = document.querySelector('main')
      const app = kit.mount(host, defined, { storage, restore, planner: false, quality: 'eco' })
      window.testSDK = { sdk, zones, kit, spec, defined, app }
      await app.ready
    },
    { modulePath, zonePath, storage, restore },
  )
const idle = () => page.waitForFunction(() => window.testSDK.app.idle, null, { timeout: 60000 })
const world = () => page.evaluate(() => window.testSDK.app.snapshot())
const fact = () =>
  page.evaluate(() => window.testSDK.app.place.facts.find((f) => f.key === 'zones.scale'))
const patch = (id, x) =>
  page.evaluate(
    async ({ id, x }) => {
      try {
        return { ok: await window.testSDK.app.patch([['put', id, 'table', x, 0, 0]]) }
      } catch (e) {
        return { error: String(e.message || e) }
      }
    },
    { id, x },
  )
async function check(name, fn) {
  try {
    await fn()
    results.push({ name, status: 'passed' })
    console.log('PASS', name)
  } catch (e) {
    results.push({ name, status: 'failed', error: String(e.stack || e) })
    console.error('FAIL', name, String(e.message || e))
    throw e
  }
}
try {
  await page.goto(origin + '/sdk-host')
  await check('public SDK define and mount a data-only parcel scenario', async () => {
    assert.equal(
      await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2')),
      false,
      'WebGL2 unexpectedly available',
    )
    await setup(namespace)
    await idle()
    assert.equal((await world()).items.length, 2)
    assert.equal((await fact()).value, 0)
    assert.match(await page.locator('[data-projection]').innerText(), /限重区[\s\S]*0\s*克/)
  })
  await check('put updates the rendered mass; excess is rejected atomically', async () => {
    assert.deepEqual(await patch('parcelA', -0.6), { ok: true })
    await idle()
    assert.equal((await fact()).value, 400)
    assert.match(await page.locator('[data-projection]').innerText(), /限重区[\s\S]*400\s*克/)
    const before = await world(),
      rev = await page.evaluate(() => window.testSDK.app.place.revision)
    const result = await patch('parcelB', -1.3)
    assert.match(result.error || '', /超出/)
    assert.deepEqual(await world(), before)
    assert.equal(await page.evaluate(() => window.testSDK.app.place.revision), rev)
    assert.equal((await fact()).value, 400)
  })
  await check('undo restores the previous mass and world', async () => {
    await page.evaluate(() => window.testSDK.app.undo())
    await page.waitForFunction(
      () => window.testSDK.app.place.facts.find((f) => f.key === 'zones.scale')?.value === 0,
    )
    await idle()
    assert.equal((await world()).items.find((i) => i.id === 'parcelA').x, 0.4)
    assert.match(await page.locator('[data-projection]').innerText(), /限重区[\s\S]*0\s*克/)
  })
  await check(
    'save and reload preserve a registered instance while namespaces stay isolated',
    async () => {
      assert.deepEqual(await patch('parcelA', -0.6), { ok: true })
      await idle()
      const saved = await world()
      await page.reload()
      await setup(namespace, true)
      await idle()
      assert.deepEqual(await world(), saved)
      assert.equal((await fact()).value, 400)
      const isolation = await page.evaluate(async (namespace) => {
        const { sdk, kit, spec, app } = window.testSDK
        let missing = ''
        try {
          sdk.createForma().define(spec)
        } catch (e) {
          missing = String(e.message || e)
        }
        const same = kit.define(spec)
        app.destroy()
        const other = kit.mount(document.querySelector('main'), same, {
          storage: namespace + '_other',
          restore: true,
          planner: false,
          quality: 'eco',
        })
        window.testSDK.app = other
        await other.ready
        return {
          missing,
          mass: other.place.facts.find((f) => f.key === 'zones.scale')?.value,
          original: JSON.parse(
            localStorage.getItem('forma:places:1:' + namespace),
          ).worlds[0].items.find((i) => i.id === 'parcelA').x,
        }
      }, namespace)
      await idle()
      assert.match(isolation.missing, /能力|版本/)
      assert.equal(isolation.mass, 0)
      assert.equal(isolation.original, -0.6)
    },
  )
  await check('a separate instance registers and updates an independent capability', async () => {
    const data = await page.evaluate(async (namespace) => {
      const { sdk, spec, app, kit } = window.testSDK
      const count = sdk.defineCapability({
        key: 'parcels',
        version: 1,
        describe: '统计在台邮包',
        decode: (data) => {
          if (data?.unit !== '件') throw Error('invalid count settings')
          return data
        },
        project: (world, config) => [
          {
            key: 'parcels.total',
            label: '在台邮包',
            unit: config.unit,
            value: world.items.filter((i) => !i.stored && !i.loaned).length,
          },
        ],
      })
      const custom = sdk.createForma({ capabilities: [count] })
      const data = {
        ...spec,
        title: '独立邮包台',
        extensions: [{ key: 'parcels', version: 1, data: { unit: '件' } }],
      }
      let isolated = ''
      try {
        kit.define(data)
      } catch (e) {
        isolated = String(e.message || e)
      }
      app.destroy()
      const next = custom.mount(document.querySelector('main'), custom.define(data), {
        storage: namespace + '_custom',
        planner: false,
        quality: 'eco',
      })
      window.testSDK.app = next
      await next.ready
      const before = next.place.facts.find((f) => f.key === 'parcels.total')?.value
      const changed = await next.patch([['store', 'parcelA']])
      return {
        isolated,
        before,
        changed,
        after: next.place.facts.find((f) => f.key === 'parcels.total')?.value,
      }
    }, namespace)
    assert.match(data.isolated, /能力|版本/)
    assert.deepEqual(
      { before: data.before, changed: data.changed, after: data.after },
      { before: 2, changed: true, after: 1 },
    )
  })
  assert.deepEqual(errors, [], 'uncaught browser errors')
  assert.deepEqual(blocked, [], 'unexpected external or model requests')
} catch (e) {
  process.exitCode = 1
  await page.screenshot({ path: `${out}/failure.png` }).catch(() => {})
} finally {
  const result = {
    origin,
    modulePath,
    zonePath,
    browser: browser.version(),
    namespace,
    results,
    errors,
    blocked,
  }
  await writeFile(`${out}/result.json`, JSON.stringify(result, null, 2) + '\n')
  await context.close()
  await browser.close()
  if (errors.length || blocked.length) process.exitCode = 1
}
