import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const example = 'examples/workcell.json'
const built = existsSync(new URL('../dist/spatial.mjs', import.meta.url))
const call = (args: string[], input?: string) =>
  spawnSync(process.execPath, ['tools/space.mjs', ...args], {
    cwd: root,
    input,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
    timeout: 15000,
  })
const parsed = (out: string) => JSON.parse(out)
const sample = () =>
  JSON.parse(readFileSync(new URL('../examples/workcell.json', import.meta.url), 'utf8'))

test('new prints the standalone JSON example without requiring dist', () => {
  const r = call(['new'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(parsed(r.stdout), sample())
  assert.equal(r.stderr, '')
})
test('bad usage has no stdout and a structured next step', () => {
  const r = call(['not-an-operation'])
  assert.notEqual(r.status, 0)
  assert.equal(r.stdout, '')
  assert.equal(parsed(r.stderr).ok, false)
  assert.match(parsed(r.stderr).next, /Usage:/)
})
test(
  'describe, check, inspect and replay the example',
  { skip: !built && 'dist/spatial.mjs has not been built' },
  () => {
    const desc = call(['describe'])
    assert.equal(desc.status, 0, desc.stderr)
    assert.equal(parsed(desc.stdout).version, 1)
    const check = call(['check', example])
    assert.equal(check.status, 0, check.stderr)
    assert.equal(parsed(check.stdout).steps, 5)
    assert.equal(parsed(check.stdout).summary.objects, 1)
    const inspect = call(['inspect', example])
    assert.equal(inspect.status, 0, inspect.stderr)
    const x = parsed(inspect.stdout)
    assert.equal(x.catalogue[0].priceFen, null)
    assert.equal(x.instances[0].id, 'i1')
    assert.equal(x.instances[0].parts[1].id, 'i1:1')
    assert.equal(x.instances[0].parts[1].placement.host, null)
    assert.equal(x.instances[0].measurements.load, 3.5)
    assert.equal(x.tools[0].reading, 5)
    assert.equal(x.tools[0].id, 't2')
    const replay = call(['replay', example])
    assert.equal(replay.status, 0, replay.stderr)
    assert.equal(parsed(replay.stdout).reopened, true)
  },
)
test(
  'patch previews, replays and returns an updated script without editing source',
  { skip: !built && 'dist/spatial.mjs has not been built' },
  () => {
    const before = readFileSync(new URL('../examples/workcell.json', import.meta.url), 'utf8')
    const changes = [{ op: 'set', id: 'i1', fields: { load: -1 } }]
    const r = call(['patch', example, '-'], JSON.stringify(changes))
    assert.equal(r.status, 0, r.stderr)
    const output = parsed(r.stdout)
    assert.equal(output.script.changes.length, 6)
    assert.equal(output.reviews[0].step, 6)
    assert.equal(readFileSync(new URL('../examples/workcell.json', import.meta.url), 'utf8'), before)
    const verify = call(['inspect', '-'], JSON.stringify(output.script))
    assert.equal(verify.status, 0, verify.stderr)
    assert.equal(parsed(verify.stdout).instances[0].measurements.load, -1)
    assert.equal(parsed(verify.stdout).tools[0].reading, 4)
    const failure = call(
      ['patch', example, '-'],
      JSON.stringify([...changes, { op: 'remove', id: 'i999' }]),
    )
    assert.notEqual(failure.status, 0)
    assert.equal(failure.stdout, '')
    assert.match(parsed(failure.stderr).error, /第 2 步/)
    assert.equal(readFileSync(new URL('../examples/workcell.json', import.meta.url), 'utf8'), before)
  },
)
test(
  'shot is standalone schematic SVG and escapes imported text',
  { skip: !built && 'dist/spatial.mjs has not been built' },
  () => {
    const x = sample()
    x.definition.catalogue[0].name = '</text><script>alert(1)</script> & "x"'
    const r = call(['shot', '-'], JSON.stringify(x))
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /^<svg xmlns=/)
    assert.match(r.stdout, /SCHEMATIC TOP VIEW/)
    assert.match(r.stdout, /&lt;script&gt;/)
    assert.ok(!r.stdout.includes('<script>'))
    assert.match(r.stdout, /&amp;/)
    assert.match(r.stdout, /<\/svg>\n$/)
  },
)
test(
  'invalid data, nonfinite JSON numbers and oversized input fail as structured errors',
  { skip: !built && 'dist/spatial.mjs has not been built' },
  () => {
    for (const input of ['{', '{"version":1e999}', ' '.repeat(2 * 1024 * 1024 + 1)]) {
      const r = call(['check', '-'], input)
      assert.notEqual(r.status, 0)
      assert.equal(r.stdout, '')
      assert.equal(parsed(r.stderr).ok, false)
    }
    const x = sample()
    x.changes.push({ op: 'not-a-command' })
    const r = call(['check', '-'], JSON.stringify(x))
    assert.notEqual(r.status, 0)
    assert.match(parsed(r.stderr).error, /changes\.5|第 ?6 ?步/)
    const unsafe = sample()
    unsafe.changes.push({
      op: 'install',
      tool: {
        title: 'unsafe',
        event: 'change',
        when: '1',
        action: 'show',
        value: 'globalThis.process.exit(1)',
        unit: '',
        limit: 1,
        anchor: 'wall',
      },
    })
    const refused = call(['check', '-'], JSON.stringify(unsafe))
    assert.notEqual(refused.status, 0)
    assert.equal(refused.stdout, '')
    assert.equal(parsed(refused.stderr).ok, false)
    const missing = call(['check', '/this/does/not/exist'])
    assert.notEqual(missing.status, 0)
    assert.ok(!missing.stderr.includes('/this/does/not/exist'))
  },
)
