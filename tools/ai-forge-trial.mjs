// Explicit local benchmark. Never part of npm test or the web player.
// The input file is read once before sending any request. Preserve failures.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { cpus, release } from 'node:os'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { generateSculta } from './sculta-ai.mjs'
import { probeSculta } from './capabilities.mjs'
import { createLibrary, schema } from '../plugins/forge-sculta/artifact.ts'
import { openHabitat, editWidget, dispatchWidget } from '../src/composer/habitat-session.ts'
import { readHabitat, measureOf } from '../src/composer/habitat.ts'

if (process.argv.length !== 4 || process.argv[2] !== '--device')
  throw Error('node --import tsx tools/ai-forge-trial.mjs --device NEW_OUTPUT_DIR')
const target = resolve(process.argv[3])
const digest = (b) => createHash('sha256').update(b).digest('hex')
const json = async (file) => JSON.parse(await readFile(file, 'utf8'))
const prompts = await json('tests/fixtures/ai-forge-requests.json')
assert.equal(new Set(prompts).size, 3)
assert.ok(
  prompts.length === 3 && prompts.every((p) => typeof p === 'string' && p.trim() && p.length <= 500),
)
const sample = await json('examples/habitat/personal-study.json')
const { amount, over, surplus, tasks, unit } = measureOf(sample)
const workspace = { amount, over, surplus, tasks, unit }
const path = '.local/model-planner'
const files = [
  'ModelPlanner',
  'SceneSchema',
  'ExperimentSchema',
  'AppSchema',
  'StackSchema',
  'OptimizeSchema',
  'LaneSchema',
  'HabitatSchema',
  'ForgeSchema',
]
const fingerprint = digest(
  Buffer.concat(await Promise.all(files.map((f) => readFile('native/' + f + '.swift')))),
)
assert.equal(
  (await readFile(path + '.source', 'utf8')).trim(),
  fingerprint,
  'Run npm run native and resolve any Swift compiler errors first',
)
const status = JSON.parse(
  execFileSync(path, [], {
    input: JSON.stringify({ mode: 'status' }),
    encoding: 'utf8',
    timeout: 15000,
  }),
)
assert.equal(status.available, true, status.error)
const probe = await probeSculta()
assert.equal(probe.status, 'available', probe.next)
const sourceFiles = [
  'tools/sculta-ai.mjs',
  'plugins/forge-sculta/prompt.ts',
  'plugins/forge-sculta/proposal.ts',
  'native/ForgeSchema.swift',
  'native/ModelPlanner.swift',
  'tools/sculta-forge.mjs',
  'src/engine/expression.ts',
  'package-lock.json',
]
const hashes = Object.fromEntries(
  await Promise.all(sourceFiles.map(async (f) => [f, digest(await readFile(f))])),
)
await mkdir(target)
const report = {
  started: new Date().toISOString(),
  host: {
    cpu: cpus()[0].model,
    platform: process.platform,
    arch: process.arch,
    kernel: release(),
    node: process.version,
  },
  provider: 'Apple Foundation Models',
  plannerSha256: digest(await readFile(path)),
  nativeSources: (await readFile(path + '.source', 'utf8')).trim(),
  sculta: { version: probe.version, sha256: digest(await readFile(probe.path)) },
  hashes,
  workspace,
  prompts,
  results: [],
}
const save = async () => writeFile(join(target, 'apple.json'), JSON.stringify(report, null, 2) + '\n')
await save()
for (const [i, prompt] of prompts.entries()) {
  const events = []
  const start = new Date().toISOString()
  const { session } = openHabitat(sample)
  const before = session.save()
  const value = await generateSculta(
    { provider: 'device', prompt, workspace },
    { observe: (e) => events.push(e) },
  )
  assert.deepEqual(session.save(), before)
  const receipt = value.ok ? value.app.receipt : value.receipt
  assert.deepEqual(
    events.map((e) => e.attempt),
    receipt.attempts,
  )
  const result = { start, prompt, ok: value.ok, events, elapsedMs: receipt.elapsedMs }
  if (value.ok) {
    const { app, design, checks } = value
    const review = await createLibrary().verify(value)
    assert.equal(review.receipt.source, events.findLast((e) => e.draft?.source)?.draft.source)
    const config = schema.parse({ app, design })
    editWidget(session, 'forge', config)
    const placed = session.save()
    assert.equal(readHabitat(session.current).spec.widgets[0].config.design, design)
    dispatchWidget(session, 'forge', 'turn')
    assert.equal(session.current.state.states.forge_turn, 1)
    assert.ok(session.undo())
    assert.deepEqual(session.save(), placed)
    assert.ok(session.undo())
    assert.deepEqual(session.save(), before)
    Object.assign(result, {
      checks,
      geometry: review.receipt,
      placement: 'adopted, clicked, undo click and undo placement verified',
      recordSha256: digest(JSON.stringify(value)),
    })
    await writeFile(join(target, 'result-' + (i + 1) + '.json'), JSON.stringify(value))
  } else {
    result.error = value.error
    assert.equal(session.revision, 0)
  }
  report.results.push(result)
  await save()
  console.log(
    i + 1,
    prompt,
    value.ok,
    events.map((e) => e.attempt.stage),
    receipt.elapsedMs + ' ms',
  )
}
report.completed = new Date().toISOString()
report.passed = report.results.filter((x) => x.ok).length
report.repairs = report.results.reduce((n, x) => n + x.events.length - 1, 0)
await save()
