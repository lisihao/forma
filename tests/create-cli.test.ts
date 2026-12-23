import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, copyFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'

const root = fileURLToPath(new URL('../', import.meta.url))
const temp = mkdtempSync(join(tmpdir(), 'forma-create-cli-'))
mkdirSync(join(temp, 'tools'))
mkdirSync(join(temp, 'dist'))
copyFileSync(join(root, 'tools/create.mjs'), join(temp, 'tools/create.mjs'))
const src = (path: string) => JSON.stringify(join(root, path))
const entries: Record<string, string> = {
  composer: `export {describeBlueprint,compileBlueprint} from ${src('src/composer/scene.ts')}; export {draftScene,editScene} from ${src('src/composer/intent.ts')}; export {draftLanes,compileLanes} from ${src('src/composer/lanes.ts')};`,
  models: `export {solveExperiment,verifyExperiment} from ${src('src/modeling/experiment-plan.ts')}; export {checkExperiment} from ${src('src/modeling/experiment-evidence.ts')}; export {readExperimentIntent} from ${src('src/modeling/experiment-intent.ts')}`,
  spatial: `export {importGlb} from ${src('src/spatial/glb.ts')}; export {openScript} from ${src('src/spatial/script.ts')}`,
}
for (const [name, contents] of Object.entries(entries)) {
  const entry = join(temp, name + '.ts')
  writeFileSync(entry, contents)
  buildSync({
    entryPoints: [entry],
    outfile: join(temp, 'dist', name + '.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    logLevel: 'silent',
  })
}
after(() => rmSync(temp, { recursive: true, force: true }))
const run = (args: string[], input?: string) =>
  spawnSync(process.execPath, [join(temp, 'tools/create.mjs'), ...args], {
    cwd: root,
    encoding: 'utf8',
    input,
    maxBuffer: 8 * 1024 * 1024,
    timeout: 15000,
  })
const parse = (s: string) => JSON.parse(s)
const p = {
  variables: { x: { unit: 'm', min: 0, max: 2, step: 1 } },
  inputs: { cap: { unit: 'm', value: 1 } },
  objective: { direction: 'max', formula: 'x', unit: 'm' },
  constraints: ['x <= cap'],
}
const examples = [
  { values: { x: 0 }, score: 0, feasible: true },
  { values: { x: 2 }, score: 2, feasible: false },
]

test('describe, draft and compile use pure JSON contracts', () => {
  const desc = run(['describe'])
  assert.equal(desc.status, 0, desc.stderr)
  assert.equal(parse(desc.stdout).format, 'forma.blueprint/1')
  const draft = run(['draft', '青松 18、栖霞 26、滨海 35，显示合计'])
  assert.equal(draft.status, 0, draft.stderr)
  const d = parse(draft.stdout)
  assert.ok(d.checks > 0)
  assert.ok(Array.isArray(d.corrections))
  const compiled = run(['compile', '-'], JSON.stringify(d.plan))
  assert.equal(compiled.status, 0, compiled.stderr)
  const script = parse(compiled.stdout)
  assert.equal(script.version, 1)
  assert.ok(script.definition)
  assert.ok(script.changes)
})
test('solve distinguishes numerical verification, missing evidence and failed examples', () => {
  const result = run(['solve', '-'], JSON.stringify(p))
  assert.equal(result.status, 0, result.stderr)
  const value = parse(result.stdout)
  assert.equal(value.result.best.score, 1)
  assert.equal(value.verification.ok, true)
  assert.equal(value.eligibleForReview, false)
  const planPath = join(temp, 'plan.json')
  writeFileSync(planPath, JSON.stringify(p))
  const good = run(['solve', planPath, '-'], JSON.stringify(examples))
  assert.equal(good.status, 0, good.stderr)
  assert.equal(parse(good.stdout).eligibleForReview, true)
  const bad = run(['solve', planPath, '-'], JSON.stringify([{ ...examples[0], score: 3 }, examples[1]]))
  assert.notEqual(bad.status, 0)
  assert.equal(bad.stdout, '')
  assert.equal(parse(bad.stderr).details.examples.examples[0].differences[0], 'score')
})
test('GLB inspection exposes bindings and compile-glb produces a valid movable proxy script', async () => {
  const path = join(root, 'public/objects/forma-console-v1.glb')
  const inspect = run(['inspect', path])
  assert.equal(inspect.status, 0, inspect.stderr)
  const info = parse(inspect.stdout)
  assert.equal(info.parts.length, 6)
  assert.equal(info.binding.parts[0].key, 'deck')
  assert.ok(info.parts[0].primitives[0].vertices > 0)
  const made = run(['compile-glb', path])
  assert.equal(made.status, 0, made.stderr)
  const script = parse(made.stdout)
  assert.equal(script.changes[0].op, 'add')
  assert.equal(script.definition.catalogue[0].parts.length, 6)
  const spatial = await import(new URL('file://' + join(temp, 'dist/spatial.mjs')).href)
  assert.equal(spatial.openScript(script).state.layout.objects.length, 1)
})
test('rejects bad usage, oversize and bad JSON without a partial output', () => {
  for (const r of [
    run(['unknown']),
    run(['compile', '-'], '{'),
    run(['compile', '-'], '{"n":1e999}'),
    run(['compile', '-'], ' '.repeat(2 * 1024 * 1024 + 1)),
    run(['solve', '-', '-'], '{}'),
  ]) {
    assert.notEqual(r.status, 0)
    assert.equal(r.stdout, '')
    assert.equal(parse(r.stderr).ok, false)
  }
})
test('scenario returns compiled script when lanes capability exists', () => {
  const r = run([
    'scenario',
    '做一个图书流转台。分区为待整理、上架、借出。物件有山海经、史记、红楼梦。借出最多2件。',
  ])
  assert.equal(r.status, 0, r.stderr)
  const output = parse(r.stdout)
  assert.equal(output.script.version, 1)
  assert.equal(output.plan.items.length, 3)
})
test('check-intent independently checks a submitted quantitative draft against the request', () => {
  const request =
    '纸箱和木箱各可选0到10个，纸箱每个装4件，成本3元，木箱每个装7件，成本6元。至少装23件，求最低成本。'
  const draft = {
    title: '装箱成本优化',
    labels: {
      paper: '纸箱',
      wood: '木箱',
      costP: '纸箱成本',
      costW: '木箱成本',
      loadP: '纸箱装件',
      loadW: '木箱装件',
      threshold: '最低件数',
    },
    plan: {
      variables: {
        paper: { unit: 'count', min: 0, max: 10, step: 1 },
        wood: { unit: 'count', min: 0, max: 10, step: 1 },
      },
      inputs: {
        costP: { unit: 'CNY/count', value: 3 },
        costW: { unit: 'CNY/count', value: 6 },
        loadP: { unit: 'item/count', value: 12 },
        loadW: { unit: 'item/count', value: 7 },
        threshold: { unit: 'item', value: 23 },
      },
      objective: { direction: 'min', formula: 'paper * costP + wood * costW', unit: 'CNY' },
      constraints: ['paper * loadP + wood * loadW >= threshold'],
    },
  }
  const mismatch = run(['check-intent', request, '-'], JSON.stringify(draft))
  assert.notEqual(mismatch.status, 0)
  assert.equal(mismatch.stdout, '')
  assert.match(parse(mismatch.stderr).error, /矛盾/)
  draft.plan.inputs.loadP.value = 4
  const ok = run(['check-intent', request, '-'], JSON.stringify(draft))
  assert.equal(ok.status, 0, ok.stderr)
  assert.equal(parse(ok.stdout).plan.inputs.loadP.value, 4)
  draft.plan.constraints = []
  const bad = run(['check-intent', request, '-'], JSON.stringify(draft))
  assert.notEqual(bad.status, 0)
  assert.equal(parse(bad.stderr).ok, false)
})
