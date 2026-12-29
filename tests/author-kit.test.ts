import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const world = 'examples/author-kit/amber-home.world.json'
const asset = 'examples/author-kit/amber-chime.asset.json'
function run(...args: string[]) {
  const result = spawnSync(process.execPath, ['tools/author-kit.mjs', ...args], { encoding: 'utf8' })
  if (result.error) throw result.error
  return result
}

test('author kit verifies a public reward and World IR, fails on bad or missing inputs', () => {
  for (const args of [
    ['world', world],
    ['asset', asset],
  ]) {
    const r = run('verify', ...args)
    assert.equal(r.status, 0, r.stderr)
    assert.equal(JSON.parse(r.stdout).ok, true)
  }
  assert.notEqual(run('verify', 'world', 'missing.json').status, 0)
  const dir = mkdtempSync(join(tmpdir(), 'forma-author-'))
  try {
    const file = join(dir, 'bad.html')
    writeFileSync(file, '<html>no snapshot</html>')
    assert.notEqual(run('verify', 'html', file).status, 0)
    assert.notEqual(run('verify', 'plugin', dir).status, 0)
    assert.notEqual(run('verify', 'unknown', file).status, 0)
    const bad = JSON.parse(readFileSync(asset, 'utf8'))
    bad.entry.widget.config.anchor = 'invalid'
    writeFileSync(file, JSON.stringify(bad))
    assert.match(run('verify', 'asset', file).stderr, /吊环/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('standalone kit pairs cartridge and catalog, protects previous work and detects a missing reward', () => {
  const dir = mkdtempSync(join(tmpdir(), 'forma-reward-'))
  try {
    const file = join(dir, 'amber.html')
    const wrong = run('pack', 'examples/habitat/co-built-home.world.json', asset, file)
    assert.notEqual(wrong.status, 0)
    assert.match(wrong.stderr, /reward/)
    const packed = run('pack', world, asset, file)
    assert.equal(packed.status, 0, packed.stderr)
    assert.deepEqual(JSON.parse(packed.stdout).rewards, ['asset://local/amber-chime@1'])
    const html = readFileSync(file, 'utf8')
    assert.ok(html.includes('琥珀风铃'))
    assert.match(run('pack', world, asset, file).stderr, /EEXIST/)
    const edited = html.replace(
      /(<script type="application\/json" id="forma-asset-catalog">)[^<]*/,
      '$1[]',
    )
    const bad = join(dir, 'missing-reward.html')
    writeFileSync(bad, edited)
    assert.match(run('verify', 'html', bad).stderr, /离线目录缺少奖励/)
    assert.equal(readFileSync(file, 'utf8'), html)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

const sample = 'examples/author-kit/last-page.skills.json'

test('task 4 packs author-edited v1 data and rejects missing qualifiers or a stale blueprint', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'forma-rule-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'mine.skills.json')
  const output = join(dir, 'mine.html')
  const skills = JSON.parse(readFileSync(sample, 'utf8'))
  const rule = skills.items[0]
  rule.id = 'after_reading'
  writeFileSync(file, JSON.stringify(skills))
  const checked = run('verify', 'rule', file)
  assert.equal(checked.status, 0, checked.stderr)
  assert.deepEqual(JSON.parse(checked.stdout).skills, skills)
  const packed = run('pack-rule', file, output)
  assert.equal(packed.status, 0, packed.stderr)
  assert.deepEqual(JSON.parse(packed.stdout).rules, [
    { id: 'after_reading', enabled: true, timeGuard: 'night' },
  ])
  assert.match(run('pack-rule', file, output).stderr, /EEXIST/)
  const html = readFileSync(output, 'utf8')
  const source = html.match(/id="portable">([^<]+)</)![1]
  const archive = JSON.parse(source)
  const config = archive.worldIR.objects[0].config
  assert.deepEqual(config.skills, skills)
  assert.deepEqual(config.entities.remotes, ['desk_cup'])
  assert.deepEqual(config, archive.app.project.plan.habitat.widgets[0].config)
  config.skills.items[0].timeGuard = 'dusk'
  writeFileSync(
    output,
    html.replace(source, () => JSON.stringify(archive)),
  )
  assert.match(run('verify', 'html', output).stderr, /规则与导出的蓝图不一致/)

  for (const bad of [
    { version: 2 },
    { items: [{ ...rule, trigger: { ...rule.trigger, actor: undefined } }] },
    { items: [{ ...rule, timeGuard: undefined }] },
    { items: [{ ...rule, executor: undefined }] },
    { items: [{ ...rule, executor: 'userAvatar' }] },
    { items: [{ ...rule, steps: [{ op: 'attach_capability', target: 'desk_cup' }] }] },
  ]) {
    writeFileSync(file, JSON.stringify({ ...skills, ...bad }))
    const r = run('verify', 'rule', file)
    assert.equal(r.status, 1)
    assert.match(r.stderr, /任务 4|World IR/)
  }
})

test('task 4 in desktop Chrome isolates two file recipients and preserves the edited rule', async (t) => {
  const { replayRule } = await import(new URL('../tools/author-kit.mjs', import.meta.url).href)
  const dir = mkdtempSync(join(tmpdir(), 'forma-rule-chrome-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { sessions, checks } = await replayRule(dir)
  assert.equal(sessions.length, 2)
  for (const session of sessions) {
    assert.equal(session.httpRequests, 0)
    for (const bill of [session.bill, session.intentBill])
      assert.deepEqual(bill, { calls: 0, input: 0, output: 0, unknown: 0 })
  }
  assert.deepEqual(
    checks.map(
      (r: { time: string; actor: string; enabled: boolean; attempts: number; lampOn: boolean }) => [
        r.time,
        r.actor,
        r.enabled,
        r.attempts,
        r.lampOn,
      ],
    ),
    [
      ['day', 'userAvatar', true, 0, true],
      ['night', 'aiCompanion', true, 0, true],
      ['night', 'userAvatar', true, 1, false],
      ['night', 'userAvatar', false, 0, true],
      ['night', 'userAvatar', true, 0, true],
      ['dusk', 'userAvatar', true, 1, false],
    ],
  )
})

test('verify all retires a previous success before the first task can fail', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'forma-kit-missing-project-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const out = join(dir, 'test-results/author-kit')
  mkdirSync(out, { recursive: true })
  const file = join(out, 'all.json')
  writeFileSync(file, JSON.stringify({ ok: true, started: 'previous' }))
  // A directory without the project cannot create the task 2 plugin.
  const r = spawnSync(process.execPath, [resolve('tools/author-kit.mjs'), 'verify', 'all'], {
    cwd: dir,
  })
  assert.equal(r.status, 1)
  const report = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(report.ok, false)
  assert.notEqual(report.started, 'previous')
})
