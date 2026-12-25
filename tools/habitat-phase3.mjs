/** Build and independently replay the Phase 3 deliverables from captured
 * production runs. This command never authors a rule or invokes a model. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { createComparison, verifyComparison } from './habitat-compare.mjs'
import { verifyOffline } from './habitat-offline-verify.mjs'

const captures = 'test-results/habitat-camera'
const examples = 'test-results/habitat-tables'
const results = 'test-results/habitat'
const out = resolve('deliverables/Habitat-Phase3')
const screens = join(out, 'screens')
const evidence = join(out, 'evidence')
for (const dir of [out, screens, evidence]) await mkdir(dir, { recursive: true })
const files = new Set()
const hash = (data) => createHash('sha256').update(data).digest('hex')
const json = async (file) => JSON.parse(await readFile(file, 'utf8'))
const record = async (filename) => {
  const data = await readFile(join(out, filename))
  return { filename, bytes: data.length, sha256: hash(data) }
}
const save = async (name, value) => {
  await writeFile(join(out, name), JSON.stringify(value, null, 2) + '\n')
  files.add(name)
}
const copy = async (source, name) => {
  await copyFile(source, join(out, name))
  files.add(name)
}
const tables = await json(join(examples, 'tables.json'))
assert.deepEqual(tables.errors, [])
const run = await json(join(results, 'results.json'))
const camera = await json(join(captures, 'camera.json'))
const baseline = await json(join(captures, 'baseline.json'))
const bench = await json(join(captures, 'benchmark.json'))
const player = await readFile('dist/forma-habitat-runtime.html', 'utf8')
assert.equal(bench.players.phase3, hash(await readFile(join(captures, 'Personal.html'))))
assert.equal(
  bench.players.phase2,
  hash(await readFile('deliverables/Habitat-Phase2/Forma-Habitat.html')),
)
const expected = (await json('docs/habitat/phase2/verified.json')).records.find(
  (r) => r.filename === 'Forma-Habitat.html',
)
assert.equal(bench.players.phase2, expected.sha256)
const version = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const apps = []
for (const name of ['With-Rule', 'Sprint-Board']) {
  const file = name + '.html'
  const source = join(examples, file)
  const data = await readFile(source)
  const entry = tables.files.find((r) => r.name === name)
  assert.equal(hash(data), entry.sha256)
  assert.equal(data.length, entry.estimate)
  assert.equal(entry.http + entry.models, 0)
  const text = data.toString('utf8')
  const runtime = text.replace(/(id="(?:portable|forma-world-resources)">)[^<]+</g, '$1null<')
  assert.equal(hash(runtime), hash(player), 'runtime changed since capture')
  const encoded = JSON.parse(text.match(/id="forma-world-resources">([^<]+)</)[1])
  const sizes = Object.fromEntries(
    Object.entries(encoded).map(([key, value]) => [key, Buffer.byteLength(value)]),
  )
  assert.deepEqual(sizes, run.embedded)
  await copy(source, file)
  apps.push({
    ...(await record(file)),
    domain: entry.domain,
    skin: entry.skin,
    estimate: entry.estimate,
    resourceBytes: run.base64Bytes,
    nonResourceBytes: data.length - run.base64Bytes,
  })
}
const ruler = []
for (const [key, shot] of Object.entries({ ...baseline.shots, ...camera.shots })) {
  const file = key + '.png'
  await copy(join(captures, file), 'screens/' + file)
  ruler.push({ file: 'screens/' + file, metrics: shot.stats })
}
await save('evidence/ruler.json', { version: 1, results: ruler })
for (const [dir, names] of [
  [results, ['rain', 'sun', 'modern', 'phone', 'phone-retina', 'phone-inspector', 'futures', 'table']],
  [
    examples,
    [
      'sprint',
      'sprint-inspector',
      'cafe',
      'cafe-table',
      'desktop-csv-preview',
      'desktop-csv-space',
      'phone-tsv-preview',
      'phone-tsv-space',
    ],
  ],
])
  for (const name of names) await copy(join(dir, name + '.png'), 'screens/' + name + '.png')
for (const [name, data] of Object.entries({
  baseline,
  camera,
  tables,
  benchmark: bench,
  results: run,
})) {
  await save('evidence/' + name + '.json', data)
}
const audio = JSON.parse(
  execFileSync(process.execPath, ['tools/habitat-audio-check.mjs'], { encoding: 'utf8' }),
)
await save('evidence/audio.json', audio)
const compare = 'Compare.html'
const comparison = await createComparison(captures, join(out, compare))
files.add(compare)
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
try {
  for (const receipt of [tables, run, camera, baseline, bench])
    assert.equal(receipt.chrome, browser.version())
  const checks = await verifyComparison(browser, join(out, compare), screens)
  for (const view of ['compare', 'compare-face', 'compare-ae'])
    for (const suffix of ['', '-phone']) files.add('screens/' + view + suffix + '.png')
  const replay = await verifyOffline(browser, out)
  if (!replay.passed) {
    for (const item of replay.items)
      for (const test of item.checks) if (!test.passed) console.error(item.file, item.device, test)
    throw Error('Offline acceptance failed')
  }
  // Bind the report to the actual files after replay, not only to the inputs.
  for (const app of apps) assert.equal((await record(app.filename)).sha256, app.sha256)
  const manifest = {
    time: new Date().toISOString(),
    source: version,
    runtimeSha256: hash(player),
    reference: expected,
    node: process.version,
    chrome: browser.version(),
    host: bench.host,
    gpu: run.gpu,
    records: [...apps, { ...(await record(compare)), ...comparison }],
    offline: replay.items,
    comparison: checks,
    render: run.render,
    cameraIdle: camera.idle,
    benchmark: bench.runs.map(({ trace, ...row }) => row),
    tools: await Promise.all(
      [
        'tools/habitat-camera-check.mjs',
        'tools/habitat-camera-bench.mjs',
        'tools/habitat-tables-check.mjs',
        'tools/habitat-check.mjs',
        'tools/habitat-offline-verify.mjs',
        'tools/habitat-compare.mjs',
        'tools/habitat-phase3.mjs',
        'tools/photoreal-ruler.mjs',
        'tools/habitat-comparison.html',
        'tools/habitat-gpu-check.mjs',
        'tools/habitat-audio-check.mjs',
      ].map(async (filename) => ({ filename, sha256: hash(await readFile(filename)) })),
    ),
  }
  await save('verified.json', manifest)
  console.log(
    JSON.stringify(
      {
        source: version,
        records: manifest.records,
        offlineChecks: replay.items.map((i) => i.checks.length),
        comparisons: checks.map((c) => c.pairs),
      },
      null,
      2,
    ),
  )
} finally {
  await browser.close()
}
const lines = []
for (const name of [...files].sort()) lines.push((await record(name)).sha256 + '  ' + name)
await writeFile(join(out, 'SHA256SUMS'), lines.join('\n') + '\n')
