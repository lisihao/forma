import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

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
