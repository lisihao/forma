// Manual only. Run against a local studio whose planning route is already Apple.
import { chromium } from 'playwright-core'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const url = process.env.FORMA_DEV_ORIGIN || 'http://127.0.0.1:5173'
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/)
assert.ok(process.argv.includes('--apple') && !process.env.CI, 'Local Apple opt-in required')
const out = process.env.OUT || '.local/motion-gnm'
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const results = []
try {
  for (const [label, actor] of [
    ['Pilot', 'anime-code'],
    ['GNM', 'gnm-real'],
  ]) {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await p.route('**/*', (r) => {
      const u = new URL(r.request().url())
      return u.origin === url || u.protocol === 'data:' ? r.continue() : r.abort()
    })
    await p.goto(url + '/habitat.html?diagnostics#seaside-residence')
    await p.waitForFunction(() => window.__habitat?.stage?.guide?.ready)
    const provider = await p.evaluate(async () => {
      const r = await fetch('/api/compute', {
        method: 'POST',
        headers: { 'X-Forma-Studio': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'read' }),
      })
      return (await r.json()).routes?.planning
    })
    assert.equal(provider, 'apple')
    if (actor !== 'anime-code') {
      await p.click('#companion')
      await p.click('#select-' + actor)
      await p.waitForFunction(
        () => window.__habitat.stage.guide?.format === 'GNR1' && window.__habitat.stage.guide.ready,
      )
      await p.click('#companion-close')
    }
    await p.click('#room-apps-open')
    await p.click('#apps-motion')
    await p.waitForSelector('#motion-sit')
    const text = '坐到窗边椅子上，跷起左腿，双手叠放在膝上'
    await p.fill('#apps-request', text)
    await p.click('#apps-send')
    await p.waitForFunction(
      () =>
        window.__habitat.roomApps.log.length &&
        document.querySelector('#studio-apps').dataset.phase === 'idle',
      null,
      { timeout: 45000 },
    )
    await p.waitForFunction(() => !window.__habitat.stage.motion.pending)
    const row = await p.evaluate(() => {
      const h = window.__habitat,
        m = h.stage.motion
      return {
        actor: h.spec.character.actor,
        events: h.roomApps.log,
        posture: m.posture,
        phase: m.frame?.phase,
        receipt: m.events.at(-1),
      }
    })
    results.push({ label, text, ...row })
    await p.screenshot({ path: join(out, label + '-AI.png') })
    await writeFile(join(out, 'ai.json'), JSON.stringify(results, null, 2))
    console.log(
      actor,
      row.events.map((e) => [e.type, e.tool, e.calls]),
      row.posture,
    )
    const selected = row.events.find((e) => e.type === 'selection')
    assert.equal(selected?.tool, 'motion.sit')
    assert.ok(
      selected.turns.length &&
        selected.turns.every(
          (t) => t.provider === 'apple' && t.source === 'real_model' && t.candidates.length,
        ),
    )
    assert.ok(row.events.some((e) => e.type === 'invoked' && e.tool === selected.tool))
    assert.equal(row.receipt.event, 'settled')
    assert.deepEqual(row.posture, { seat: 'window-chair', pose: 'crossL', hands: 'stack' })
    assert.equal(row.actor, actor)
    await p.close()
  }
} finally {
  await browser.close()
}
