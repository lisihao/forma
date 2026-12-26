/** Four predeclared inputs. Report raw slot accuracy separately from the
 * browser's deterministic reconciliation. No remote model or retries. */
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
const root = new URL(process.env.FORMA_URL ?? 'http://127.0.0.1:5350/')
assert.ok(['localhost', '127.0.0.1'].includes(root.hostname))
const tests = [
  [
    '黄昏的威尼斯码头，在石台上把海螺、木雕象和青花瓶摆成半圆',
    { setting: 'sunset', layout: 'arc', material: 'stone', items: ['海螺', '木雕象', '青花瓶'] },
  ],
  [
    '画室，亚麻布台阶上展示陶壶、罗盘和铜鲸',
    { setting: 'studio', layout: 'steps', material: 'linen', items: ['陶壶', '罗盘', '铜鲸'] },
  ],
  [
    '左盘改成寄存，按标价的 15% 收费，每件另加 8 元，最多 2 件',
    { side: 'left', label: '寄存', percent: 15, limit: 2, extra: 8 },
  ],
  [
    '右盘改为租借，押金 30%，最多 3 件',
    { side: 'right', label: '租借', percent: 30, limit: 3, extra: 0 },
  ],
]
const dest = process.env.FORMA_MODEL_OUT ?? 'test-results/device'
await mkdir(dest, { recursive: true })
const b = await chromium.launch({
  channel: 'chrome',
  args: ['--disable-gpu', '--disable-webgl', '--disable-3d-apis'],
})
const calls = [],
  errors = []
const p = await b.newPage({ viewport: { width: 1440, height: 900 } })
const raw = []
p.on('pageerror', (e) => errors.push(e.message))
await p.route('**/*', (route) => {
  const u = new URL(route.request().url())
  if (['http:', 'https:'].includes(u.protocol) && u.origin !== root.origin) {
    errors.push('nonlocal request')
    return route.abort()
  }
  if (u.pathname === '/api/forma/plan') calls.push(route.request().postDataJSON().prompt)
  return route.continue()
})
const idle = () =>
  p.waitForFunction(
    () =>
      window.forma?.idle &&
      window.forma?.frame?.phase === 'clear' &&
      window.forma?.frame?.worldRevision === window.forma?.revision,
  )
const snapshot = () => p.evaluate(() => window.forma.snapshot())
try {
  await p.goto(root.pathname.endsWith('/') ? new URL('table.html', root).href : root.href)
  await idle()
  await p.waitForFunction(() => document.querySelector('#model')?.innerText?.includes('AI'), null, {
    timeout: 8000,
  })
  for (const [i, [prompt, expected]] of tests.entries()) {
    const before = await snapshot()
    await p.locator('#request').fill(prompt)
    const start = performance.now()
    const [response] = await Promise.all([
      p.waitForResponse((r) => new URL(r.url()).pathname === '/api/forma/plan', { timeout: 95000 }),
      p.locator('#send').click(),
    ])
    const answer = await response.json(),
      wallMs = Math.round(performance.now() - start)
    await p.waitForFunction(() => window.forma.state !== 'planning')
    const observation = answer.world ?? answer.draft
    const mismatch = Object.keys(expected).filter(
      (key) => JSON.stringify(observation?.[key]) !== JSON.stringify(expected[key]),
    )
    const receipt = await p.evaluate(() => window.forma.receipts.at(-1))
    const record = {
      i: i + 1,
      prompt,
      expected,
      answer,
      status: response.status(),
      mismatch,
      receipt,
      wallMs,
      verified: false,
    }
    raw.push(record)
    await writeFile(dest + '/cases.json', JSON.stringify(raw, null, 2))
    assert.deepEqual(await snapshot(), before)
    if (await p.locator('[data-apply]').count()) {
      await p.screenshot({ path: dest + '/preview-' + (i + 1) + '.jpg', quality: 93 })
      await p.locator('[data-apply]').click()
      await idle()
      const world = await snapshot()
      if (i < 2) {
        record.verified =
          world.sky === (i === 0 ? 'dusk' : 'grove') &&
          world.room.stations.length === (i === 0 ? 2 : 4) &&
          world.room.stations[1].finish === (i === 0 ? 'stone' : 'matte') &&
          world.items.map((t) => t.name).join('|') === expected.items.join('|')
      } else {
        const zone = world.extensions.find((e) => e.key === 'zones').data.zones[i - 2]
        record.verified =
          zone.key === expected.side &&
          zone.value === (i === 2 ? 'price*15/100+800' : 'price*30/100') &&
          zone.limit === expected.limit &&
          zone.label.includes(expected.label)
        assert.deepEqual(before.items, world.items)
      }
      await p.screenshot({ path: dest + '/applied-' + (i + 1) + '.jpg', quality: 90 })
    }
    console.log(
      i + 1,
      'raw mismatch',
      mismatch.join(',') || 'none',
      'applied checks',
      record.verified,
      'usage',
      answer.usage,
      wallMs + 'ms',
    )
  }
  if (raw.every((x) => x.verified)) {
    // These are real gestures after the final model reply, with no further inference.
    await p.locator('[data-id=jug]').click()
    await idle()
    await p.locator('[data-move=left]').click()
    await idle()
    assert.equal(await p.evaluate(() => window.forma.statement().total), 5600)
    await p.locator('#undo').click()
    await idle()
    await p.locator('#redo').click()
    await idle()
    assert.equal(await p.evaluate(() => window.forma.statement().total), 5600)
  }
  assert.equal(calls.length, tests.length)
  assert.deepEqual(errors, [])
  const summary = {
    rawMatches: raw.filter((r) => !r.mismatch.length).length,
    appliedVerified: raw.filter((r) => r.verified).length,
    count: tests.length,
    input: raw.reduce((n, r) => n + (r.answer.usage?.input ?? 0), 0),
    output: raw.reduce((n, r) => n + (r.answer.usage?.output ?? 0), 0),
    missingUsage: raw.filter((r) => !r.answer.usage).length,
    modelRequests: calls.length,
  }
  console.log(summary)
  await writeFile(dest + '/summary.json', JSON.stringify(summary, null, 2))
  assert.ok(summary.appliedVerified >= 1, 'No model-generated change passed end to end')
} finally {
  await writeFile(dest + '/cases.json', JSON.stringify(raw, null, 2))
  await b.close()
}
