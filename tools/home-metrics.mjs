/** Print only the measurements that can be shared. Keep screenshots, browser
 * process identifiers, device details and network receipts out of the report. */
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
const read = async (path) => JSON.parse(await readFile('test-results/home/' + path, 'utf8'))
const digest = async (path) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex')
const bench = await read('bench/benchmark.json'),
  comparison = await read('compare/compare.json')
assert.equal(bench.configuration.smoke, false)
assert.ok(bench.results.length === bench.configuration.rounds * 2 && bench.configuration.rounds >= 3)
assert.equal(comparison.configuration.smoke, false)
const round = (x) => Number(x.toFixed(4))
const median = (values) => {
  if (!values.length || values.includes(null)) return null
  const v = values.slice().sort((a, b) => a - b),
    i = Math.floor(v.length / 2)
  return round(v.length % 2 ? v[i] : (v[i] + v[i - 1]) / 2)
}
const sum = (map) => (map ? round(Object.values(map).reduce((sum, x) => sum + x, 0)) : null)
const coverage = ['gpu', 'cpu'].map((backend) => {
  const group = bench.results.filter((r) => r.backend === backend)
  assert.equal(group.length, bench.configuration.rounds)
  const series = group.map((r) => {
    assert.deepEqual(r.failures, [])
    assert.ok(r.occlusion.verified)
    assert.equal(r.initial.stats.backend, backend)
    if (backend === 'cpu') assert.equal(r.initial.webglAvailable, false)
    const values = {
      firstRoomMs: round(r.cold.value.firstRoom.at),
      firstFigureMs: round(r.cold.value.firstFigure.at),
      occlusionFront: r.occlusion.frontTest.front + r.occlusion.backTest.front,
      occlusionBehind: r.occlusion.frontTest.behind + r.occlusion.backTest.behind,
      occlusionMismatch: r.occlusion.frontTest.mismatch + r.occlusion.backTest.mismatch,
    }
    for (const [label, segment] of Object.entries({
      camera: r.camera.action,
      sofa: r.sofa.action,
      seat: r.seated,
      idle: r.idle,
    })) {
      values[label + 'Ms'] = round(segment.durationMs)
      const q = segment.resources
      values[label + 'CPUSeconds'] = q.completeAtPolls ? sum(q.cpuSecondsByProcessType) : null
      values[label + 'ProcessEnergyJ'] = q.completeAtPolls ? sum(q.processEnergyJByType) : null
      values[label + 'RoomHz'] = round(segment.render.roomDrawsPerSecond)
      values[label + 'FigureHz'] = round(segment.render.figureDrawsPerSecond)
    }
    return values
  })
  const medians = Object.fromEntries(
    Object.keys(series[0]).map((k) => [k, median(series.map((s) => s[k]))]),
  )
  const dimensions = [...new Set(group.flatMap((r) => r.sofa.action.render.dimensions))]
  return { backend, dimensions, medians, series }
})
const comparisons = []
for (const mode of ['list', 'plan', 'room'])
  for (const task of ['select-nondefault-and-basket', 'identify-and-repair-aisle']) {
    const rows = comparison.results.filter((r) => r.mode === mode && r.task === task)
    assert.ok(rows.length === comparison.configuration.rounds && rows.length >= 3)
    if (mode === 'list' && task === 'identify-and-repair-aisle') {
      assert.ok(rows.every((r) => r.requiresViewChange && r.passed === null))
      comparisons.push({ mode, task, requiresViewChange: true })
      continue
    }
    assert.ok(rows.every((r) => r.passed && r.actionCount === 3))
    const elapsed = rows.map((r) => round(r.durationMs))
    comparisons.push({ mode, task, clicks: 3, medianMs: median(elapsed), durationsMs: elapsed })
  }
const model = await read('model-gpu/result.json'),
  video = await read('record/captured.json')
function ledger(rows) {
  return rows.map((r) => ({
    outcome: r.result,
    ms: round(r.ms),
    bytes: r.bytes,
    usage: r.usage,
    ...(r.verification ? { verification: { ...r.verification, ms: round(r.verification.ms) } } : {}),
  }))
}
assert.deepEqual(model.errors, [])
assert.deepEqual(video.errors, [])
assert.equal(model.state.ledger.filter((r) => r.usage).length, 5)
assert.equal(video.calls.length, 2)
console.log(
  JSON.stringify(
    {
      browser: comparison.browser,
      performanceUTC: bench.createdAt,
      viewport: bench.configuration.viewport,
      dpr: bench.configuration.dpr,
      configuration: bench.configuration.order,
      limitations:
        'Draws are completed app paints, not display refreshes. Process counters are not whole-machine energy. Views use scripted actions and the same solver; no human study.',
      coverage,
      comparisons,
      toolSession: { at: model.timestamp, calls: ledger(model.state.ledger) },
      recording: {
        seconds: round(video.events.at(-1)[0]),
        framesReceived: video.frames,
        calls: ledger(video.ledger),
      },
      assets: {
        wasm: await digest('public/forma.wasm'),
        actor: await digest('public/guide/lin.fgm'),
        video: await digest('docs/home-demo.mp4'),
      },
    },
    null,
    2,
  ),
)
