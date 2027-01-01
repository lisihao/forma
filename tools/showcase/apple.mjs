// Opt-in, loopback only. The CI/browser harness never opens a planner.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { resolve, join } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { waitForHabitat } from '../habitat-gpu-check.mjs'
const origin = process.env.FORMA_DEV_ORIGIN ?? 'http://127.0.0.1:5173'
assert.ok(
  !process.env.CI && process.argv.includes('--apple') && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin),
)
const out = resolve(process.env.OUT || '.local/showcase-apple')
await mkdir(out, { recursive: true })
const b = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const p = await b.newPage({ viewport: { width: 1280, height: 800 } })
const results = [],
  errors = []
p.on('pageerror', (e) => errors.push(e.message))
await p.route('**/*', async (r) => {
  const req = r.request()
  if (new URL(req.url()).origin !== origin) return r.abort()
  if (
    req.url().endsWith('/api/compute') &&
    !['read', 'approve', 'planning'].includes(req.postDataJSON().op)
  )
    return r.abort()
  return r.continue()
})
try {
  p.setDefaultTimeout(45000)
  await p.goto(origin + '/habitat.html?diagnostics#dusk-showcase')
  await p.waitForFunction(() => document.getElementById('dusk')?.dataset.ready)
  await waitForHabitat(p)
  for (const [text, tool] of [
    ['换一套晚宴玫瑰造型。', 'finish-rose-soiree.preview'],
    ['帮我施放一个金色星芒魔法阵。', 'vfx-nixie.cast'],
  ]) {
    const provider = await p.evaluate(async () => {
      const response = await fetch('/api/compute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forma-Studio': '1' },
        body: JSON.stringify({ op: 'read' }),
      })
      return (await response.json()).routes.planning
    })
    assert.equal(provider, 'apple')
    const cursor = await p.evaluate(() => window.__habitat.showcase.attempts.length)
    await p.fill('#dusk input', text)
    await p.press('#dusk input', 'Enter')
    await p.waitForFunction((n) => window.__habitat.showcase.attempts.length > n, cursor)
    const record = await p.evaluate(() => {
      const h = window.__habitat
      return {
        invocation: h.showcase.attempts.at(-1),
        look: h.stage.guide.aesthetic.values,
        effect: h.showcase.sample,
      }
    })
    results.push({ text, ...record })
    console.log(text, JSON.stringify(record))
    await writeFile(join(out, 'ai.json'), JSON.stringify({ results, errors }, null, 2))
    const actual = record.invocation
    assert.equal(actual.source, 'real_model')
    assert.equal(actual.id, tool)
    assert.equal(actual.turns[0].provider, 'apple')
    assert.equal(actual.turns[0].result.tool, tool)
    assert.ok(actual.turns[0].candidates.includes(tool) && actual.result.completed)
    if (tool.startsWith('finish-')) assert.equal(record.look.hosiery, 'sheer15')
    else assert.ok(record.effect.peak > 0)
  }
  assert.deepEqual(errors, [])
} finally {
  await b.close()
}
