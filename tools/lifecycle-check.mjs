import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const origin = new URL(process.env.FORMA_TEST_URL || 'http://127.0.0.1:5350').origin
const modulePath = process.env.FORMA_TEST_MODULE || '/forma.mjs'
if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(origin))
  throw Error('A loopback HTTP origin is required')
if (!modulePath.startsWith('/') || modulePath.startsWith('//'))
  throw Error('Module must be an absolute same-origin path')
const out = '.local/lifecycle-qa'
await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--disable-gpu', '--disable-webgl', '--disable-3d-apis'],
})
const results = [],
  blocked = []
const html = `<!doctype html><meta charset="utf-8"><style>html,body,main{margin:0;width:100%;height:100%}</style><main></main><script type="module">
try {
 const sdk = await import(${JSON.stringify(modulePath)});
 const spec = {title:'生命周期验收',sky:'coast',layout:'pavilion',seed:13,items:[{id:'mug',kind:'cup',name:'杯子',tone:'ink',x:0,z:0}]};
 window.calls=[]; window.events=[]; window.changes=[];
 const planner={name:'受控适配器',available:async()=>true,plan:(input,signal)=>new Promise((resolve,reject)=>window.calls.push({input,signal,resolve,reject}))};
 window.app=sdk.mountPlace(document.querySelector('main'),spec,{planner,quality:'eco',onChange:(world,event)=>window.changes.push({world,event})});
 document.querySelector('main').addEventListener('forma:change', e=>window.events.push(e.detail));
 await window.app.ready; window.initialized=true;
} catch(e) { window.bootError=String(e.stack||e) }
</script>`
async function session() {
  const context = await browser.newContext({
    viewport: { width: 1000, height: 700 },
    deviceScaleFactor: 1,
  })
  const errors = []
  await context.route('**/*', async (route) => {
    const u = new URL(route.request().url())
    if (u.origin !== origin) {
      blocked.push(u.href)
      return route.abort()
    }
    if (u.pathname === '/review-host')
      return route.fulfill({ status: 200, contentType: 'text/html', body: html })
    if (u.pathname.startsWith('/api/')) {
      blocked.push(u.href)
      return route.abort()
    }
    return route.continue()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(origin + '/review-host')
  await page.waitForFunction(() => window.initialized || window.bootError, null, { timeout: 60000 })
  const err = await page.evaluate(() => window.bootError)
  if (err) {
    await context.close()
    throw Error(err)
  }
  const gpu = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'))
  if (gpu) {
    await context.close()
    throw Error('WebGL2 unexpectedly available')
  }
  await page.waitForFunction(() => window.app.idle, null, { timeout: 60000 })
  return { context, page, errors }
}
const wait = (p) => p.waitForFunction(() => window.app.idle, null, { timeout: 60000 })
const action = (p, n) => p.locator(`[data-action="${n}"]:visible`).first()
const prompt = async (p, text) => {
  await p.getByLabel('描述需求').fill(text)
  await action(p, 'send').click()
}
const patch = (p, ops) => p.evaluate((ops) => window.app.patch(ops), ops)
const snapshot = (p) => p.evaluate(() => window.app.snapshot())
const yaw = (w) => w.items.find((i) => i.id === 'mug')?.yaw
const resolve = (p, n = 0) =>
  p.evaluate(
    (n) =>
      window.calls[n].resolve({
        world: {
          title: '旧规划结果',
          sky: 'coast',
          layout: 'pavilion',
          items: [{ id: 'other', kind: 'cup', name: '旧杯', tone: 'ink' }],
        },
        usage: { input: 0, output: 0, cached: 0 },
      }),
    n,
  )
async function test(name, fn) {
  let s
  try {
    s = await session()
    await fn(s.page, s.errors)
    assert.deepEqual(s.errors, [], 'uncaught browser errors')
    results.push({ name, status: 'passed' })
    console.log('PASS', name)
  } catch (e) {
    results.push({ name, status: 'failed', error: String(e.stack || e), pageErrors: s?.errors })
    console.error('FAIL', name, String(e.message || e))
    if (s)
      await s.page
        .screenshot({
          path: `${out}/failure-${new URL(origin).port || 'default'}-${results.length}.png`,
        })
        .catch(() => {})
  } finally {
    await s?.context.close()
  }
}
try {
  await test('pending planner invalidated by host patch', async (p) => {
    await prompt(p, '海边有一只杯子')
    await p.waitForFunction(() => window.calls.length === 1)
    assert.equal(await patch(p, [['turn', 'mug', 0.48]]), true)
    const waitingEnded = await p
      .waitForFunction(
        () => !document.querySelector('main').shadowRoot.querySelector('[data-action="cancel-model"]'),
        null,
        { timeout: 2500 },
      )
      .then(
        () => true,
        () => false,
      )
    await resolve(p)
    await p.waitForTimeout(250)
    assert.equal(yaw(await snapshot(p)), 0.48)
    assert.equal(await action(p, 'accept').count(), 0)
    assert.ok(waitingEnded, 'waiting UI remained after host patch')
  })
  await test('pressed removed item cannot select stale target', async (p, errors) => {
    await patch(p, [['spawn', 'vase', '新增花瓶', 'jade']])
    await wait(p)
    const id = await p.evaluate(() => window.app.snapshot().items.at(-1).id)
    const xy = await p.evaluate((id) => {
      const a = window.app,
        f = a.stage.painter.displayed,
        c = a.capture,
        r = c.getBoundingClientRect()
      if (!f) return null
      for (let y = 4; y < f.h - 4; y += 2)
        for (let x = 4; x < f.w - 4; x += 2) {
          const px = (x + 0.5) / f.w,
            py = (y + 0.5) / f.h
          if (a.stage.painter.hit({ x: px, y: py })?.id !== id) continue
          const xx = r.left + px * r.width,
            yy = r.top + py * r.height
          if (a.root.elementFromPoint(xx, yy) === c) return { x: xx, y: yy }
        }
      return null
    }, id)
    assert.ok(xy, 'no clickable rendered vase pixel')
    await p.mouse.move(xy.x, xy.y)
    await p.mouse.down()
    await p.evaluate(() => window.app.undo())
    await p.waitForFunction((id) => !window.app.snapshot().items.some((i) => i.id === id), id)
    await wait(p)
    await p.mouse.up()
    await p.waitForTimeout(300)
    assert.equal(
      (await snapshot(p)).items.some((i) => i.id === id),
      false,
    )
    assert.notEqual(await p.evaluate(() => window.app.selectedId), id)
    assert.deepEqual(errors, [])
    assert.equal(await patch(p, [['turn', 'mug', 0.23]]), true)
    assert.equal(yaw(await snapshot(p)), 0.23)
  })
  await test('selected item removed by host', async (p) => {
    await p.evaluate(() => window.app.select('mug'))
    assert.equal(await patch(p, [['remove', 'mug']]), true)
    assert.equal(
      (await snapshot(p)).items.some((i) => i.id === 'mug'),
      false,
    )
    assert.notEqual(await p.evaluate(() => window.app.selectedId), 'mug')
  })
  await test('preview invalidated by host change and cannot apply twice', async (p) => {
    await prompt(p, '海边有一只杯子')
    await p.waitForFunction(() => window.calls.length === 1)
    await resolve(p)
    await action(p, 'accept').waitFor()
    await patch(p, [['turn', 'mug', 0.48]])
    const accept = action(p, 'accept')
    if (await accept.count()) await accept.click()
    await p.waitForTimeout(300)
    const first = await snapshot(p)
    assert.equal(yaw(first), 0.48)
    if (await accept.count()) await accept.click()
    await p.waitForTimeout(200)
    assert.deepEqual(await snapshot(p), first)
  })
  await test('accepted preview cannot be applied twice', async (p) => {
    await prompt(p, '海边有一只杯子')
    await p.waitForFunction(() => window.calls.length === 1)
    await resolve(p)
    const accept = action(p, 'accept')
    await accept.waitFor()
    const stale = await accept.elementHandle()
    await accept.click()
    await wait(p)
    const first = await snapshot(p)
    assert.equal(first.title, '旧规划结果')
    const revision = await p.evaluate(() => window.app.place.revision)
    await stale.evaluate((node) => node.click())
    await p.waitForTimeout(400)
    assert.deepEqual(await snapshot(p), first)
    assert.equal(await p.evaluate(() => window.app.place.revision), revision)
  })
  await test('late old intent cannot disturb newer input', async (p) => {
    await prompt(p, '第一处海边空间')
    await p.waitForFunction(() => window.calls.length === 1)
    await action(p, 'cancel-model').click()
    await prompt(p, '第二处林间空间')
    await p.waitForFunction(() => window.calls.length === 2)
    await p.evaluate(() => window.calls[0].reject(Error('old request failed')))
    await p.waitForTimeout(200)
    assert.equal(await action(p, 'cancel-model').count(), 1)
    await resolve(p, 1)
    await action(p, 'accept').waitFor()
    assert.equal(await action(p, 'accept').count(), 1)
  })
  await test('reentrant notifications preserve each snapshot', async (p) => {
    await p.evaluate(() => {
      let once = false
      document.querySelector('main').addEventListener('forma:change', () => {
        if (!once) {
          once = true
          window.reentry = window.app.patch([['turn', 'mug', 0.72]], 'second')
        }
      })
    })
    await patch(p, [['turn', 'mug', 0.48]])
    await p.evaluate(() => window.reentry)
    const data = await p.evaluate(() => ({
      changes: window.changes.map((x) => ({
        yaw: x.world.items.find((i) => i.id === 'mug').yaw,
        revision: x.event.revision,
      })),
      events: window.events.map((x) => ({
        yaw: x?.snapshot?.items?.find((i) => i.id === 'mug')?.yaw,
        revision: x?.revision,
      })),
    }))
    assert.deepEqual(
      data.changes.map((x) => x.yaw),
      [0.48, 0.72],
    )
    assert.ok(
      data.changes.every((x) => Number.isInteger(x.revision)),
      'revision missing from notification',
    )
    assert.ok(data.changes[0].revision < data.changes[1].revision)
  })
  await test('failed history resource preparation leaves snapshot and revision intact', async (p) => {
    await patch(p, [['turn', 'mug', 0.48]])
    const before = await snapshot(p)
    const rev = await p.evaluate(() => window.app.place.revision)
    await p.evaluate(() => {
      window.app.stage.canShow = () => false
      window.app.stage.prepare = () =>
        new Promise((resolve, reject) => {
          window.rejectPreparation = reject
        })
      window.app.undo()
    })
    await p.waitForFunction(() => window.rejectPreparation)
    const during = await snapshot(p)
    const duringRev = await p.evaluate(() => window.app.place.revision)
    await p.evaluate(() => window.rejectPreparation(Error('injected prepare failure')))
    await p.waitForTimeout(400)
    assert.deepEqual(during, before, 'snapshot drifted while preparation pending')
    assert.deepEqual(await snapshot(p), before)
    assert.equal(duringRev, rev)
    assert.equal(await p.evaluate(() => window.app.place.revision), rev)
    assert.equal(typeof rev, 'number', 'public revision unavailable')
  })
} finally {
  await browser.close()
  const result = { origin, modulePath, browser: browser.version(), results, blocked }
  await writeFile(
    `${out}/result-${new URL(origin).port || 'default'}.json`,
    JSON.stringify(result, null, 2) + '\n',
  )
  if (results.some((r) => r.status === 'failed') || blocked.length) process.exitCode = 1
}
