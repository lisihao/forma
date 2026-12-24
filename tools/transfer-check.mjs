import { writeFile, mkdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { studioBrowser } from './studio-browser.mjs'
const out = resolve(process.env.FORMA_OUT ?? 'test-results/transfer')
await mkdir(out, { recursive: true })
let failures = 0
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
for (const id of ['A', 'B']) {
  const path = join(out, id + '.html')
  const html = execFileSync(
    process.execPath,
    ['tools/pack-app.mjs', 'examples/spatial-trial/' + id + '.json'],
    { maxBuffer: 64000000 },
  )
  await writeFile(path, html)
  const u = pathToFileURL(path)
  u.search = '?diagnostics'
  const p = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    offline: true,
    locale: 'zh-CN',
  })
  const report = { id, steps: [], errors: [], network: [], observations: [] }
  p.setDefaultTimeout(15000)
  p.on('pageerror', (e) => report.errors.push(e.message))
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) report.network.push(r.url().slice(0, 78))
  })
  const { adopt, snapshot, settle, drag, fire, editVariable, changeState } = studioBrowser(p)
  const snap = async (key) => {
    await p.screenshot({ path: join(out, id + '-' + key + '.jpg'), quality: 91 })
  }
  const oracle = (s) => {
    const xyz = s.state.layout.objects
    const get = (k) => xyz.find((o) => o.id === s.frame.controls[k].id)
    const center = xyz.find((o) => !Object.values(s.frame.controls).some((c) => c.id === o.id))
    const distances = Object.keys(s.frame.controls).map((k) =>
      Math.hypot(get(k).pose.x - center.pose.x, get(k).pose.z - center.pose.z),
    )
    const input = s.frame.inputs,
      cap = (input.cap ?? input.t).value,
      lower = (input.lower ?? input.n).value
    let best = null,
      feasible = 0
    for (let a = 0; a <= 12; a++)
      for (let b = 0; b <= 12; b++) {
        if (a + b >= lower && a + b + distances[0] * 2 + distances[1] * 2 <= cap) {
          best = Math.max(best ?? 0, a + b)
          feasible++
        }
      }
    return { distances, cap, lower, best, feasible }
  }
  const optimal = async (s) => {
    const expected = oracle(s)
    await fire('#modelSolve')
    const r = await snapshot()
    report.observations.push({
      expected,
      status: r.status,
      revision: r.revision,
      displayed: r.frame.current.score,
      feasible: r.receipts[0]?.evidence?.result?.feasible,
    })
    assert.equal(r.receipts[0].evidence.result.feasible, expected.feasible)
    assert.equal(r.revision, s.revision)
    if (expected.best === null) {
      assert.equal(r.status, 'idle')
      assert.deepEqual(s.state, r.state)
    } else {
      assert.equal(r.status, 'preview')
      assert.equal(r.frame.current.score, expected.best)
    }
    return r
  }
  try {
    await p.goto(u.href)
    const start = await snapshot()
    assert.equal(start.backend, 'gpu')
    await snap('initial')
    report.steps.push('offline start, GPU canvas')
    assert.equal(oracle(start).best, 14)
    const suggested = await optimal(start)
    await snap('preview')
    report.steps.push('initial optimum')
    await fire('#discard')
    assert.deepEqual((await snapshot()).state, start.state)
    report.steps.push('cancel')
    for (const [k, n] of Object.entries(suggested.frame.values))
      if (start.frame.values[k] === n) await editVariable(k, n === 0 ? 'End' : 'Home')
    const original = await snapshot()
    const proposed = await optimal(original)
    for (const [k, n] of Object.entries(proposed.frame.values))
      assert.notEqual(original.frame.values[k], n)
    await adopt()
    assert.deepEqual((await snapshot()).state, proposed.state)
    await fire('#undo')
    assert.deepEqual((await snapshot()).state, original.state)
    report.steps.push('two writes, one undo')
    const [a, b] = Object.values(start.frame.controls)
    await drag(a.id, 2.82, 3)
    const moved = await snapshot()
    assert.ok(Math.abs(oracle(moved).distances[0] - 1.18) < 0.025)
    await optimal(moved)
    await adopt()
    await snap('moved')
    report.steps.push('move first physical object, recompute')
    await drag(b.id, 5.28, 3)
    const both = await snapshot()
    assert.ok(Math.abs(oracle(both).distances[1] - 1.28) < 0.025)
    report.steps.push('move second physical object')
    await changeState(id === 'A' ? 'n' : 'lower', 25)
    await optimal(await snapshot())
    await snap('invalid')
    await fire('#undo')
    await changeState(id === 'A' ? 't' : 'cap', 1)
    await optimal(await snapshot())
    await fire('#undo')
    report.steps.push('no proposal at target 25 or available capacity 1')
    await settle()
    const saved = await snapshot()
    await fire('#file')
    const downloaded = p.waitForEvent('download')
    await fire(p.getByRole('button', { name: /保存当前操作/ }))
    const file = join(out, id + '-export.json')
    await (await downloaded).saveAs(file)
    await p.reload()
    await settle()
    await fire('#file')
    const choose = p.waitForEvent('filechooser')
    await fire(p.getByRole('button', { name: /打开已保存的操作/ }))
    await (await choose).setFiles(file)
    await adopt()
    assert.deepEqual((await snapshot()).state, saved.state)
    report.steps.push('offline save, reload and reopen')
    assert.deepEqual(report.network, [])
    assert.deepEqual(report.errors, [])
    report.complete = true
  } catch (e) {
    failures++
    report.failure = String(e.stack || e)
    report.rendered = await p.evaluate(() => ({
      canvas: document.querySelectorAll('canvas').length,
      title: document.title,
      interactive: !!window.__studio,
    }))
    await snap('fail')
  } finally {
    console.log(id, report.complete, report.steps, report.failure?.slice(0, 220), report.rendered)
    await writeFile(join(out, id + '.json'), JSON.stringify(report, null, 2) + '\n')
    await p.close()
  }
}
await browser.close()
assert.equal(failures, 0)
