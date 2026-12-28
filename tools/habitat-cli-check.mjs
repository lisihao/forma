#!/usr/bin/env node
/** Run after npm run build. Exercises the public CLI and saves one player for offline browser checks. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const executable = resolve(root, 'tools/habitat.mjs')
const maxBuffer = 128 * 1024 * 1024

function run(args, input, ok = true) {
  const start = performance.now()
  const result = spawnSync(process.execPath, [executable, ...args], {
    cwd: root,
    input,
    encoding: 'utf8',
    maxBuffer,
  })
  if (result.error) throw result.error
  assert.equal(result.status, ok ? 0 : 1, `${args.join(' ')}: ${result.stderr}`)
  if (ok) assert.equal(result.stderr, '', `${args.join(' ')} wrote to stderr`)
  else {
    assert.equal(result.stdout, '', `${args.join(' ')} produced output on failure`)
    const error = JSON.parse(result.stderr)
    assert.equal(error.ok, false)
    assert.ok(typeof error.error === 'string' && error.error.length > 0)
    return error.error
  }
  return { value: result.stdout, wallMs: performance.now() - start }
}
function json(args, input) {
  const result = run(args, input)
  return { value: JSON.parse(result.value), wallMs: result.wallMs }
}
function embedded(html, id) {
  const match = html.match(new RegExp(`<script type="application/json" id="${id}">([^<]*)</script>`))
  assert.ok(match, `missing embedded ${id}`)
  return JSON.parse(match[1])
}

const info = json(['describe']).value
assert.equal(info.protocol, 'forma.habitat/1')
assert.deepEqual(info.commands, [
  'capabilities',
  'install',
  'describe',
  'compile',
  'inspect',
  'switch-skin',
  'diff-futures',
  'pack',
  'init',
  'serve',
  'create-plugin',
  'check-plugin',
  'assets',
])
assert.deepEqual(info.skins, info.schema.skins)
assert.deepEqual(info.cameras, info.schema.cameras)
assert.ok(info.skins.includes('jiangnan-study') && info.skins.includes('modern-studio'))
assert.ok(info.schema?.json)

const cases = []
for (const name of [
  'personal-study',
  'studio-ops',
  'sprint-board',
  'cafe-day',
  'focus-desk',
  'forged-desk',
]) {
  const source = `examples/habitat/${name}.json`
  const raw = await readFile(resolve(root, source), 'utf8')
  const spec = JSON.parse(raw)
  const lines = raw.trimEnd().split('\n').length
  assert.ok(lines < 100, `${source} has ${lines} lines`)
  const compiled = json(['compile', source]).value
  assert.equal(compiled.version, 1)
  assert.equal(compiled.definition.space, spec.meta.id)
  // An empty ledger with a single widget still has the neutral desk platform.
  const items = spec.ledger.length + spec.tasks.length
  assert.equal(compiled.definition.catalogue.length, items || 1)
  if (!items) assert.equal(compiled.definition.catalogue[0].key, 'empty')
  assert.deepEqual(json(['compile', '-'], raw).value, compiled)

  const inspected = json(['inspect', source]).value
  const piped = json(['inspect', '-'], raw).value
  assert.equal(inspected.title, spec.meta.title)
  assert.equal(inspected.skin, spec.meta.skin)
  assert.equal(inspected.facts.budget, spec.meta.budget)
  assert.equal(
    inspected.facts.income,
    spec.meta.measure?.reference ?? spec.meta.monthlyIncome ?? spec.meta.budget,
  )
  assert.equal(inspected.measure.unit, spec.meta.measure?.unit ?? '¥')
  assert.equal(inspected.camera, spec.meta.camera)
  assert.ok(inspected.lines <= 45)
  assert.equal(
    inspected.facts.spent,
    spec.ledger.reduce((n, row) => n + (row.included ? row.amount : 0), 0),
  )
  assert.deepEqual(piped.facts, inspected.facts)
  assert.deepEqual(inspected.tokens, { input: 0, output: 0 })
  assert.ok(Number.isFinite(inspected.ms) && inspected.ms >= 0)

  const target = info.skins.find((skin) => skin !== spec.meta.skin)
  assert.ok(target)
  const original = json(['switch-skin', source, spec.meta.skin]).value
  const switched = json(['switch-skin', '-', target], raw).value
  assert.equal(switched.format, 'forma.habitat/1')
  assert.equal(switched.skin, target)
  assert.deepEqual(switched.app, original.app)
  const reopened = json(['inspect', '-'], JSON.stringify(switched)).value
  assert.equal(reopened.skin, target)
  assert.deepEqual(reopened.facts, inspected.facts)
  const roundTrip = json(['switch-skin', '-', spec.meta.skin], JSON.stringify(switched)).value
  assert.deepEqual(roundTrip, original)

  const futures = json(['diff-futures', source]).value
  assert.equal(futures.length, spec.portals.length || 2)
  for (const future of futures) {
    assert.ok(typeof future.title === 'string' && future.title.length > 0)
    assert.equal(future.budget, spec.meta.budget)
  }
  for (let i = 0; i < spec.portals.length; i++) {
    const choice = spec.portals[i]
    const edited = spec.ledger.map((row) =>
      row.id === choice.ledgerId ? { ...row, included: choice.included } : row,
    )
    assert.equal(futures[i].title, choice.title)
    assert.equal(
      futures[i].spent,
      edited.reduce((n, row) => n + (row.included ? row.amount : 0), 0),
    )
    assert.equal(futures[i].budget, spec.meta.budget)
  }

  const packed = run(['pack', '-'], JSON.stringify(switched))
  assert.match(packed.value, /<!doctype html/i)
  assert.match(packed.value, /name="forma-runtime" content="1"/)
  assert.match(packed.value, /name="forma-habitat" content="1"/)
  const archive = embedded(packed.value, 'portable')
  assert.deepEqual(archive, switched)
  const assets = embedded(packed.value, 'forma-world-resources')
  for (const path of [
    '/habitat/oak.webp',
    '/habitat/art.webp',
    '/habitat/lin.fgp',
    '/habitat/lin.webp',
    '/habitat/wardrobe.webp',
    '/habitat/vase.fgp',
    '/objects/vase.jpg',
    '/objects/vase-normal.jpg',
  ])
    assert.ok(
      typeof assets[path] === 'string' && assets[path].length > 0,
      `missing embedded resource ${path}`,
    )
  for (const key of Object.keys(assets))
    assert.ok(!/^\/(guide|room-textures)\//.test(key), 'Original asset in compact archive: ' + key)
  if (name === 'personal-study') {
    const output = resolve(root, '.local/habitat/checks/cli.html')
    await mkdir(dirname(output), { recursive: true })
    await writeFile(output, packed.value)
  }
  cases.push({
    name,
    lines,
    facts: inspected.facts,
    inspectMs: inspected.ms,
    futureSpent: futures.map((future) => future.spent),
    skin: target,
    packedBytes: Buffer.byteLength(packed.value),
    packWallMs: packed.wallMs,
  })
}

const pluginCases = []
for (const entry of await readdir(resolve(root, 'plugins'), { withFileTypes: true })) {
  if (!entry.isDirectory()) continue
  try {
    await readFile(resolve(root, 'plugins', entry.name, 'plugin.json'))
  } catch (error) {
    if (error.code === 'ENOENT') continue
    throw error
  }
  pluginCases.push(json(['check-plugin', `plugins/${entry.name}`]).value)
}

const invalid = [
  [['unknown'], undefined],
  [['describe', 'examples/habitat/personal-study.json'], undefined],
  [['inspect'], undefined],
  [['inspect', '-'], '{'],
  [['compile', '-'], '{}'],
  [['switch-skin', 'examples/habitat/personal-study.json', 'unknown'], undefined],
  [['inspect', 'examples/habitat/personal-study.json', 'extra'], undefined],
  [['inspect', '-'], ' '.repeat(2_000_001)],
]
for (const [args, input] of invalid) run(args, input, false)
console.log(
  JSON.stringify(
    {
      ok: true,
      commands: info.commands,
      cases,
      pluginCases,
      rejectedCases: invalid.length,
      offlineHtml: '.local/habitat/checks/cli.html',
      note: 'The exported file requires a separate offline browser test.',
    },
    null,
    2,
  ),
)
