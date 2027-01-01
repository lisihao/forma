// Opt-in local Apple evidence only. The automated pack test is model-free.
import { chromium } from 'playwright-core'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const url = process.env.FORMA_DEV_ORIGIN || 'http://127.0.0.1:5173'
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/)
assert.ok(process.argv.includes('--apple') && !process.env.CI, 'Pass --apple from a local session')
const out = process.env.OUT || '.local/motion-community'
await mkdir(out, { recursive: true })
const b = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const records = []
try {
  for (const [name, actor] of [
    ['Pilot', 'anime-code'],
    ['GNM', 'gnm-real'],
  ]) {
    const p = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 })
    p.setDefaultTimeout(20000)
    const errors = [],
      requests = []
    const click = (id) => p.click('#' + id)
    await p.route('**/*', (route) => {
      const target = new URL(route.request().url())
      if (target.pathname.endsWith('.vrma')) requests.push(target.pathname)
      return target.origin === url || target.protocol === 'data:' ? route.continue() : route.abort()
    })
    p.on('pageerror', (e) => errors.push(e.message))
    try {
      await p.goto(url + '/habitat.html?diagnostics#seaside-residence')
      await p.waitForFunction(() => window.__habitat?.stage?.guide?.ready)
      const route = await p.evaluate(async () => {
        const r = await fetch('/api/compute', {
          method: 'POST',
          headers: { 'X-Forma-Studio': '1', 'Content-Type': 'application/json' },
          body: JSON.stringify({ op: 'read' }),
        })
        return (await r.json()).routes?.planning
      })
      assert.equal(route, 'apple', 'Requires an existing local Apple planning route')
      if (actor !== 'anime-code') {
        await click('companion')
        await click('select-gnm-real')
        await p.waitForFunction(
          () => window.__habitat?.stage?.guide?.format === 'GNR1' && window.__habitat.stage.guide.ready,
        )
        await click('companion-close')
      }
      await click('room-apps-open')
      await click('apps-motion')
      await p.waitForSelector('#motion-pack-horizon')
      // Same chair-side standing mark and framing. No action is selected for the planner.
      await click('motion-walk')
      await p.waitForFunction(() => {
        const m = window.__habitat.stage.motion
        return m.frame?.phase === 'standing' && !m.pending && !m.active
      })
      await click('motion-full')
      assert.ok(!requests.some((q) => q.includes('/motion-packs/')))
      const text = '阳光有点刺眼，抬手挡一挡，看看远处的海面吧。'
      const start = await p.evaluate(() => window.__habitat.roomApps.log.length)
      await p.fill('#apps-request', text)
      await click('apps-send')
      await p.waitForFunction(
        (n) =>
          window.__habitat.roomApps.log.length > n &&
          document.querySelector('#studio-apps').dataset.phase === 'idle',
        start,
        { timeout: 45000 },
      )
      const events = await p.evaluate((n) => window.__habitat.roomApps.log.slice(n), start)
      const selection = events.find((e) => e.type === 'selection')
      console.log(
        name,
        selection?.tool,
        events.map((e) => e.type),
      )
      assert.equal(selection?.tool, 'motion-horizon.play')
      assert.ok(
        selection.turns.length &&
          selection.turns.every((t) => t.source === 'real_model' && t.provider === 'apple'),
      )
      assert.ok(selection.turns[0].candidates.includes(selection.tool))
      assert.ok(events.some((e) => e.type === 'invoked' && e.tool === selection.tool))
      await p.waitForFunction(() =>
        window.__habitat.stage.motion?.frame?.layers.some(
          (l) => l.id.startsWith('vrma:') && l.tS > 1.78,
        ),
      )
      await p.screenshot({ path: join(out, name + '-tool.png') })
      const hidden = await p.addStyleTag({
        content:
          '.studio-dock,#design-tools,#atelier,.room-tools,#tour,#home-shots,.tool-strip,#shape-open,#world-open,#apps-status,#studio-apps{opacity:0!important}',
      })
      const live = await p.evaluate(() => {
        const h = window.__habitat,
          m = h.stage.motion
        return {
          actor: h.spec.character.actor,
          layer: m.frame.layers[0],
          joints: m.report.wrists,
          epoch: m.frame.epoch,
        }
      })
      assert.equal(live.actor, actor)
      assert.ok(live.layer?.weight > 0.8 && live.joints[1][1] > 1.45)
      await p.locator('#scene').screenshot({ path: join(out, name + '.png') })
      await p.waitForFunction(() => !window.__habitat.stage.motion?.pending)
      const receipt = await p.evaluate(() => window.__habitat.stage.motion.events.at(-1))
      assert.equal(receipt.event, 'completed')
      assert.equal(receipt.epoch, live.epoch)
      assert.equal(requests.filter((q) => q.includes('/motion-packs/')).length, 1)
      assert.deepEqual(errors, [])
      records.push({ name, text, events, live, receipt, requests, errors })
      await writeFile(join(out, 'ai.json'), JSON.stringify(records, null, 2))
      await hidden.evaluate((el) => el.remove())
    } catch (error) {
      console.error(
        await p.evaluate(() => [
          document.querySelector('#apps-status')?.textContent,
          window.__habitat?.roomApps?.log.slice(-3),
          window.__habitat?.pluginErrors,
        ]),
      )
      throw error
    } finally {
      await p.close()
    }
  }
} finally {
  await b.close()
}
