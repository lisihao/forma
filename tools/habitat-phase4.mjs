/** Assemble only the two production downloads and a matching, real browser
 * recording. Independent offline replays run against the files being signed
 * off, including their embedded runtime, never against a development server. */
import assert from 'node:assert/strict'
import { decodeResource } from './bundle-report.mjs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { verifyOffline } from './habitat-offline-verify.mjs'

async function checkPlayback(browser, path, clip) {
  const page = await browser.newPage({ offline: true, viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  try {
    await page.goto(pathToFileURL(path).href)
    await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2)
    const result = await page.evaluate(async (times) => {
      const v = document.querySelector('video')
      v.muted = true
      const start = v.currentTime
      await v.play()
      await new Promise((resolve) => setTimeout(resolve, 1100))
      v.pause()
      const elapsed = v.currentTime - start
      const decoded = []
      for (const t of times) {
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('Seek timed out at ' + t)), 5000)
          v.addEventListener(
            'seeked',
            () => {
              clearTimeout(timeout)
              resolve()
            },
            { once: true },
          )
          v.currentTime = t
        })
        if (v.error || v.readyState < 2) throw Error('Unable to decode at ' + t)
        decoded.push(v.currentTime)
      }
      return { elapsed, decoded, duration: v.duration, width: v.videoWidth, height: v.videoHeight }
    }, clip.contactFrameSeconds)
    assert.deepEqual(errors, [])
    assert.ok(result.elapsed > 0)
    assert.equal(result.width, 1440)
    assert.equal(result.height, 900)
    assert.ok(Math.abs(result.duration - Number(clip.probe.format.duration)) < 0.01)
    assert.equal(result.decoded.length, 12)
    assert.ok(result.decoded.every((t, i) => Math.abs(t - clip.contactFrameSeconds[i]) < 0.04))
    return result
  } finally {
    await page.close()
  }
}
const flags = process.argv.slice(2)
if (flags.length > 1 || flags.some((f) => !['--prepare', '--seal'].includes(f)))
  throw Error('Usage: node tools/habitat-phase4.mjs [--prepare|--seal]')
const folder = resolve('deliverables/Habitat-Phase4')
const captures = resolve('test-results/habitat-phase4')
const tables = resolve('test-results/habitat-tables')
const digest = (data) => createHash('sha256').update(data).digest('hex')
const sha = async (file) => digest(await readFile(file))
const json = async (path) => JSON.parse(await readFile(path, 'utf8'))
const put = async (path, value) => writeFile(path, JSON.stringify(value, null, 2) + '\n')
const record = async (file) => {
  const data = await readFile(join(folder, file))
  return { file, bytes: data.length, sha256: digest(data) }
}
const apps = ['With-Rule', 'Sprint-Board']
const { habitatResourcePaths } = await import('../dist/composer.mjs')
const habitatPaths = habitatResourcePaths()
const htmlSha256 = await sha('dist/habitat.html')
const runtimeSha256 = await sha('dist/forma-habitat-runtime.html')
const exportRun = await json(join(tables, 'tables.json'))
assert.deepEqual(exportRun.errors, [])
await mkdir(folder, { recursive: true })
await mkdir(captures, { recursive: true })
const records = []
for (const name of apps) {
  const file = name + '.html'
  const expected = exportRun.files.find((r) => r.name === name)
  const bytes = await readFile(join(tables, file))
  assert.equal(expected.sha256, digest(bytes), file + ' changed after browser export')
  assert.equal(expected.estimate, bytes.length)
  assert.equal(expected.http + expected.models, 0)
  const stripped = bytes
    .toString('utf8')
    .replace(/(id="(?:portable|forma-world-resources)">)[^<]+</g, '$1null<')
  assert.equal(digest(stripped), runtimeSha256, 'Re-run the browser exports after changing the player')
  const resources = JSON.parse(bytes.toString('utf8').match(/id="forma-world-resources">([^<]+)</)[1])
  assert.deepEqual(Object.keys(resources).sort(), [...habitatPaths].sort())
  for (const path of habitatPaths) {
    const asset = decodeResource(resources[path], path)
    assert.equal(digest(asset), await sha(join('dist', path)), 'Embedded asset changed: ' + path)
  }
  if (flags[0] !== '--seal') await copyFile(join(tables, file), join(folder, file))
  const saved = await record(file)
  assert.equal(saved.sha256, expected.sha256)
  records.push({
    ...saved,
    domain: expected.domain,
    skin: expected.skin,
    estimatedBytes: expected.estimate,
    embeddedAssets: habitatPaths.length,
    base64Bytes: Object.values(resources).reduce((n, value) => n + Buffer.byteLength(value), 0),
  })
}
const recording = await json(join(folder, 'Forma-Demo-recording.json'))
assert.equal(recording.runtimeSha256, runtimeSha256)
assert.equal(recording.htmlSha256, htmlSha256)
assert.equal(recording.finalTour.phase, 'finished')
const film = await record('Forma-Demo.mp4')
assert.equal(film.sha256, recording.sha256)
assert.equal(film.bytes, Number(recording.probe.format.size))
records.push(film, await record('Forma-Demo-contact.jpg'), await record('Forma-Demo-recording.json'))
console.log(
  '✓ Verified recording, player and both exported archives',
  records.map((r) => [r.file, r.bytes]),
)
if (flags[0] === '--prepare') process.exit(0)

const urls = Object.fromEntries(records.map(({ file, sha256 }) => [file, sha256]))
const replayPath = join(captures, 'replay.json')
if (flags[0] !== '--seal') {
  execFileSync(process.execPath, ['tools/habitat-camera-bench.mjs', '--portals'], {
    stdio: 'inherit',
  })
  const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
  try {
    const playback = await checkPlayback(browser, join(folder, film.file), recording)
    const replay = await verifyOffline(browser, folder)
    await put(replayPath, { ...replay, playback, digests: urls })
    assert.ok(replay.passed, 'A file replay failed. See ' + replayPath)
    console.log('✓ Both exports on desktop and mobile, offline, including re-export and skin lifetimes')
  } finally {
    await browser.close()
  }
  for (const suite of ['portal', 'tour', 'handoff']) {
    execFileSync(process.execPath, ['tools/habitat-' + suite + '-check.mjs', folder], {
      stdio: 'inherit',
    })
  }
}
const replay = await json(replayPath)
assert.equal(replay.passed, true)
assert.deepEqual(replay.digests, urls)
assert.equal(replay.items.length, 4)
assert.equal(replay.browser, recording.chrome)
assert.equal(replay.playback.decoded.length, 12)
const handoff = await json(join(captures, 'handoff-offline.json'))
assert.equal(handoff.chrome, recording.chrome)
assert.equal(handoff.sha256, urls['Sprint-Board.html'])
assert.deepEqual(
  handoff.runs.map((r) => [r.mobile, r.cue]),
  [
    [false, 'proof'],
    [true, 'carry'],
  ],
)
for (const { counts, restored, quiet } of handoff.runs) {
  assert.ok(restored && quiet.ms >= 1000)
  assert.equal(quiet.requests + quiet.draws + quiet.frames, 0)
  assert.equal(counts.http + counts.models + counts.errors, 0)
}
const benchmark = await json(join(captures, 'benchmark.json'))
assert.equal(benchmark.chrome, recording.chrome)
assert.equal(benchmark.players['With-Rule'], urls['With-Rule.html'])
assert.deepEqual(benchmark.errors, [])
assert.equal(benchmark.runs.length, 4)
for (const run of benchmark.runs) {
  assert.equal(run.frames, 120)
  assert.equal(run.shadowChanges + run.idleDraws + run.idleFrames, 0)
}

const production = {},
  offline = {}
for (const suite of ['portals', 'tour']) {
  for (const isFile of [false, true]) {
    const data = await json(join(captures, suite + (isFile ? '-offline' : '') + '.json'))
    assert.equal(data.chrome, recording.chrome)
    const expect = isFile ? apps : ['production']
    assert.equal(data.runs.length, expect.length * 2)
    for (const source of expect)
      for (const mobile of [true, false]) {
        const run = data.runs.find((r) => r.mobile === mobile && r.source === source)
        assert.equal(run.sha256, isFile ? urls[source + '.html'] : htmlSha256)
        const { models, errors, http } = run.counts
        assert.equal(models + errors, 0)
        if (isFile) assert.equal(http, 0)
        if (suite === 'portals') {
          assert.equal(run.domains.length, source === 'Sprint-Board' ? 1 : 5)
          const first = run.domains[0]
          for (const m of [first.quietOpen, first.quietClosed]) {
            assert.ok(m.ms >= 1000)
            assert.equal(m.requests + m.draws + m.frames, 0)
          }
          assert.equal(first.orbit.shadowUpdates, 0)
          assert.ok(run.domains.every((d) => d.restored))
          assert.ok(first.cycles.length > 1)
          for (const cycle of first.cycles) assert.deepEqual(cycle, first.cycles[0])
          if (!isFile) assert.equal(run.stale.failures.length, 2)
        } else {
          assert.ok(
            run.takeover.editedAndUndone &&
              run.takeover.replayKeyboardTakeover &&
              run.takeover.restoredOriginalUndo,
          )
          assert.ok(run.tour.durationMs >= 60000 && run.tour.durationMs <= 90000)
          assert.equal(run.tour.sourceLines, 40)
          assert.equal(run.tour.bill.calls, 0)
        }
      }
    const results = isFile ? offline : production
    results[suite] = data
  }
}
const baseline = await json('test-results/habitat/results.json')
const cameras = await json('test-results/habitat-camera/camera.json')
for (const evidence of [baseline, exportRun, cameras]) assert.equal(evidence.chrome, recording.chrome)
assert.ok(baseline.cli.ok)
const clip = recording.probe.streams
const summary = {
  format: 'forma.habitat.phase4/1',
  verifiedAt: new Date().toISOString(),
  source: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  playerCommit: execFileSync(
    'git',
    [
      'log',
      '-1',
      '--format=%H',
      '--',
      'habitat.html',
      'src/habitat',
      'src/spatial',
      'src/composer',
      'vite.config.ts',
    ],
    { encoding: 'utf8' },
  ).trim(),
  runtimeSha256,
  htmlSha256,
  records,
  browser: recording.chrome,
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  gpu: baseline.gpu,
  film: {
    ffmpeg: recording.ffmpeg,
    audioSources: recording.samples[0].audio.sampleSources,
    clock: recording.audioClock,
    duration: recording.probe.format.duration,
    bitRate: recording.probe.format.bit_rate,
    video: clip.find((c) => c.codec_type === 'video'),
    audio: clip.find((c) => c.codec_type === 'audio'),
    volume: recording.volume,
    receivedFrames: recording.receivedFrames,
    encodedFrames: recording.encodedFrames,
    duplicateFrames: recording.duplicateFrames,
    outOfOrderFrames: recording.outOfOrderFrames,
    tourStartMs: recording.tourStartMs,
    contactFrameSeconds: recording.contactFrameSeconds,
  },
  baseline: {
    render: baseline.render,
    rule: baseline.rule,
    checks: baseline.checks,
    skin: baseline.skin,
    cli: baseline.cli.cases,
    compatibility: baseline.compatibility,
    failedImages: baseline.failedImages,
  },
  benchmark: { ...benchmark, runs: benchmark.runs.map(({ trace, ...summary }) => summary) },
  exportRun,
  cameras,
  production,
  offline: { ...offline, replay, handoff },
}
for (const r of records)
  assert.equal(await sha(join(folder, r.file)), r.sha256, 'A file changed during acceptance')
await put(join(folder, 'verified.json'), summary)
const checksums = [...records, await record('verified.json')]
  .map((r) => r.sha256 + '  ' + r.file + '\n')
  .join('')
await writeFile(join(folder, 'SHA256SUMS'), checksums)
console.log('✓ Verified Phase 4 at ' + summary.source)
