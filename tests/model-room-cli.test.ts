import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { after, before, test } from 'node:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import fixture from '../examples/optics/studio.json'

const root = resolve('.')
const testRoot = resolve('.local/spatial-models/cli')
let sandbox: string
let create: string
let pack: string
let sdk: typeof import('../src/composer/index')
const kit = () => structuredClone(fixture)
const run = (tool: string, args: string[], input?: string) =>
  spawnSync(process.execPath, [tool, ...args], { input, encoding: 'utf8', maxBuffer: 80_000_000 })
const parse = (result: ReturnType<typeof run>) => {
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, '')
  return JSON.parse(result.stdout)
}
const rejected = (result: ReturnType<typeof run>, expected: RegExp) => {
  assert.notEqual(result.status, 0)
  assert.equal(result.stdout, '')
  assert.match(JSON.parse(result.stderr).error, expected)
}
const file = (name: string, value: unknown) => {
  const target = join(sandbox, name)
  writeFileSync(target, JSON.stringify(value))
  return target
}

before(async () => {
  mkdirSync(testRoot, { recursive: true })
  sandbox = mkdtempSync(join(testRoot, 'run-'))
  mkdirSync(join(sandbox, 'dist'))
  mkdirSync(join(sandbox, 'tools'))
  create = join(sandbox, 'tools/create.mjs')
  pack = join(sandbox, 'tools/pack-app.mjs')
  copyFileSync(resolve('tools/create.mjs'), create)
  copyFileSync(resolve('tools/pack-app.mjs'), pack)
  await build({
    entryPoints: [resolve('src/composer/index.ts')],
    outfile: join(sandbox, 'dist/composer.mjs'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    logLevel: 'silent',
  })
  sdk = await import(pathToFileURL(join(sandbox, 'dist/composer.mjs')).href)
  writeFileSync(
    join(sandbox, 'dist/forma-runtime.html'),
    '<!doctype html><html><head><meta name="forma-runtime" content="1"></head><body>' +
      '<script type="application/json" id="portable">null</script>' +
      '<script type="application/json" id="forma-world-resources">null</script></body></html>',
  )
  const app = new sdk.SpatialApplication(sdk.compileRoomKit(kit()).project)
  for (const name of sdk.requiredWorldResources(app.save())) {
    const target = join(sandbox, 'dist', name)
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(join(root, 'public', name), target)
  }
})
after(() => {
  if (sandbox) rmSync(sandbox, { recursive: true, force: true })
})

test('room kit describes its interface and compiles to the shared spatial application', () => {
  const description = parse(run(create, ['describe-kit']))
  assert.equal(description.format, 'forma.room-kit/1')
  assert.ok(description.schema)
  const source = kit()
  const compiled = parse(run(create, ['room', '-'], JSON.stringify(source)))
  assert.equal(compiled.project.kind, 'script')
  assert.equal(compiled.project.script.definition.catalogue.length, 3)
  assert.equal(compiled.project.model.program, undefined)
  assert.deepEqual(source, fixture)
  rejected(run(create, ['room', '-'], '{"format":"forma.room-kit/2"}'), /房间声明/)
  assert.ok(parse(run(create, ['describe'])))
})

test('discovery uses calibration and validates the proposal against held-out examples', () => {
  const source = kit()
  const found = parse(run(create, ['discover', '-'], JSON.stringify(source)))
  assert.equal(found.requiresConfirmation, true)
  assert.equal(found.program.direction, 'min')
  assert.equal(found.program.constraints.length, 1)
  assert.deepEqual(found.verification.independentExamples, { passed: 4, total: 4 })
  assert.deepEqual(found.verification.calibrationExamples, { passed: 5, total: 5 })
  assert.ok(found.examined > 0)
  assert.equal(found.current.current.feasible, false)
  assert.equal(Object.hasOwn(source.model, 'program'), false)

  const poisoned = kit()
  poisoned.model.examples[1].score = 987
  rejected(run(create, ['discover', '-'], JSON.stringify(poisoned)), /独立样例/)
  const missing = kit()
  delete (missing.model as { calibration?: unknown }).calibration
  rejected(run(create, ['discover', '-'], JSON.stringify(missing)), /标定/)
})

test('model verification preserves archived object state and rejects untrusted expressions', () => {
  const original = kit()
  const app = new sdk.SpatialApplication(sdk.compileRoomKit(original).project)
  app.apply({ op: 'set', id: 'i2', fields: { power: 35 } })
  const archive = app.save()
  const path = file('archive.json', archive)
  const program = parse(run(create, ['discover', path])).program
  const result = parse(run(create, ['model', path, '-'], JSON.stringify(program)))
  assert.equal(result.requiresConfirmation, true)
  assert.deepEqual(result.verification.independentExamples, { passed: 4, total: 4 })
  assert.deepEqual(result.archive.actions, archive.actions)
  assert.deepEqual(result.project.model.program, program)
  assert.equal(sdk.SpatialApplication.open(result.archive).state.layout.objects[1].fields.power, 35)
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).project.model.program, undefined)
  rejected(
    run(create, ['model', path, '-'], JSON.stringify({ ...program, objective: 'a+b+3' })),
    /数字|公式|常数/,
  )
  rejected(
    run(create, ['model', path, '-'], JSON.stringify({ ...program, constraints: ['a*k/u/u>=t'] })),
    /独立样例|标定样本/,
  )
  rejected(
    run(create, ['model', path, '-'], JSON.stringify({ ...program, action: 'send' })),
    /格式|unrecognized|Unrecognized/,
  )
  rejected(run(create, ['model', '-', '-']), /Usage/)
})

test('optimum is a proposal and infeasible problems contain no action', () => {
  const source = kit()
  const initial = file('kit.json', source)
  const program = parse(run(create, ['discover', initial])).program
  const proposed = parse(run(create, ['model', initial, '-'], JSON.stringify(program)))
  const currentBefore = sdk.SpatialApplication.open(proposed.archive).state
  const result = parse(run(create, ['optimum', '-'], JSON.stringify(proposed.archive)))
  assert.equal(result.requiresConfirmation, true)
  assert.equal(result.report.result.status, 'optimal')
  assert.equal(result.report.verification.ok, true)
  assert.deepEqual(result.proposal, { op: 'tune', values: result.report.result.best.values })
  const changed = sdk.SpatialApplication.open(proposed.archive)
  assert.deepEqual(changed.state, currentBefore)
  changed.apply(result.proposal)
  assert.equal(changed.state.layout.objects[1].fields.power, result.proposal.values.a)
  assert.equal(changed.state.layout.objects[2].fields.power, result.proposal.values.b)

  source.states.target.value = 1500
  const noRoom = file('infeasible.json', source)
  const installed = parse(run(create, ['model', noRoom, '-'], JSON.stringify(program)))
  const noResult = parse(run(create, ['optimum', '-'], JSON.stringify(installed.archive)))
  assert.equal(noResult.report.result.status, 'infeasible')
  assert.equal(noResult.proposal, undefined)
  rejected(run(create, ['optimum', initial]), /安装模型/)
})

test('kit packs an offline replay with its required resources', () => {
  const source = kit()
  const name = file('pack-kit.json', source)
  const output = run(pack, [name])
  assert.equal(output.status, 0, output.stderr)
  assert.equal(output.stderr, '')
  const portable = /<script type="application\/json" id="portable">([^<]+)<\/script>/.exec(
    output.stdout,
  )
  const resources =
    /<script type="application\/json" id="forma-world-resources">([^<]+)<\/script>/.exec(output.stdout)
  assert.ok(portable && resources)
  const archive = JSON.parse(portable[1])
  assert.equal(archive.format, 'forma.app/1')
  assert.equal(archive.project.model.program, undefined)
  assert.deepEqual(
    Object.keys(JSON.parse(resources[1])).sort(),
    sdk.requiredWorldResources(archive).slice().sort(),
  )
  assert.equal(sdk.SpatialApplication.open(archive).state.layout.objects.length, 3)
  const bad = kit()
  bad.objects[1].light!.field = 'unapproved'
  rejected(run(pack, ['-'], JSON.stringify(bad)), /灯光/)
})
