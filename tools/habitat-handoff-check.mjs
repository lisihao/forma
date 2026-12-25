/** Interrupt two high-consequence moments in the exported player. A pending
 * preview must not become a rule and an in-flight tile must not move by itself. */
import { join, resolve } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { openPlayer, state, hash, out } from './habitat-phase4-browser.mjs'
import { waitForHabitat as ready, measureQuiet } from './habitat-gpu-check.mjs'
const directory = resolve(process.argv[2] ?? 'deliverables/Habitat-Phase4')
const file = join(directory, 'Sprint-Board.html')
const sha256 = await hash(file)
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
async function probe(mobile) {
  const r = await openPlayer(browser, file, mobile)
  const { page: p, click } = r
  try {
    await r.load()
    const original = await state(p)
    await click('#tour')
    const cue = mobile ? 'carry' : 'proof'
    await p.waitForFunction((c) => window.__habitat.tour.cue === c, cue, {
      polling: 120,
      timeout: 64000,
    })
    await p.waitForTimeout(920)
    const inFlight = await state(p),
      area = await p.locator('#scene').boundingBox()
    if (!mobile) assert.equal(await p.locator('#proof .cases>div').count(), 3)
    else
      assert.deepEqual(
        inFlight.futures.map((v) => v.spent),
        [11400, 4600],
      )
    const pt = [area.x + area.width * 0.6, area.y + area.height * 0.2]
    if (mobile) await p.touchscreen.tap(...pt)
    else await p.mouse.click(area.x + area.width * 0.24, area.y + area.height * 0.25)
    const takeover = await state(p)
    assert.equal(takeover.tour.phase, 'interrupted')
    await ready(p)
    await p.waitForTimeout(4100)
    const later = await state(p)
    assert.deepEqual(later.tour, takeover.tour)
    if (mobile) {
      assert.deepEqual(
        later.futures.map((v) => v.pending),
        [4, 3],
      )
      assert.deepEqual(
        later.futures.map((v) => v.spent),
        [11400, 4600],
      )
      await click('#transfer-0')
      await ready(p)
      const hybrid = await state(p)
      assert.deepEqual(
        hybrid.futures.map((v) => v.spent),
        [11400, 11400],
      )
      await p.setViewportSize({ width: 844, height: 390 })
      await ready(p)
      const rotated = await state(p)
      assert.equal(rotated.stage.portals.panes[1].viewport.x, 422)
      assert.deepEqual(rotated.archive, hybrid.archive)
      await p.setViewportSize({ width: 390, height: 844 })
      await ready(p)
      assert.equal((await state(p)).stage.portals.panes[1].viewport.x, 0)
      await click('[data-adopt="1"]')
      await ready(p)
      assert.deepEqual((await state(p)).archive, hybrid.archive)
      await click('#undo')
      await ready(p)
      assert.deepEqual((await state(p)).archive, hybrid.reality)
    } else {
      assert.equal(await p.isVisible('#sheet'), false)
      assert.deepEqual(later.archive, inFlight.archive)
      assert.equal(later.status, 'idle')
    }
    await click('#tour-exit')
    await ready(p)
    const returned = await state(p)
    assert.deepEqual(returned.archive, original.archive)
    assert.deepEqual(returned.workspace, original.workspace)
    const quiet = await measureQuiet(p)
    return { mobile, cue, atMs: takeover.tour.elapsed, restored: true, quiet, counts: r.counts }
  } finally {
    await r.finish()
  }
}
try {
  const runs = []
  for (const mobile of [false, true]) {
    const run = await probe(mobile)
    runs.push(run)
    console.log('✓ Offline takeover', run)
  }
  assert.equal(await hash(file), sha256)
  await writeFile(
    join(out, 'handoff-offline.json'),
    JSON.stringify(
      {
        time: new Date().toISOString(),
        chrome: browser.version(),
        sha256,
        runs,
      },
      null,
      2,
    ) + '\n',
  )
} finally {
  await browser.close()
}
