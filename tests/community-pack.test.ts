import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../tools/community/check-pack.mjs', import.meta.url))
const run = (...directories: string[]) =>
  spawnSync(process.execPath, [cli, ...directories], { encoding: 'utf8' })

test('the documented command checks each installed pack and decodes motion tracks', () => {
  const result = run()
  assert.equal(result.status, 0, result.stderr)
  for (const route of ['aesthetic', 'garment', 'motion', 'showcase'])
    assert.ok(result.stdout.includes('plugins/' + route + '-packs/'))
  assert.match(result.stdout, /[1-9]\d* 条旋转轨道/)
})

test('a broken tutorial names its field and folder and fails without executing code', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'forma-community-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const folder = join(root, 'showcase-packs', 'bad-example')
  mkdirSync(folder, { recursive: true })
  writeFileSync(
    join(folder, 'skill.json'),
    JSON.stringify({
      format: 'forma.showcase-skill/1',
      id: 'bad-example',
      title: '晨雾',
      description: '晨雾',
      author: 'Guest',
      effect: { palette: 'rose', rays: 17, twist: 0.5, seed: 1 },
      script: 'invalid',
    }),
  )
  const result = run(folder)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /bad-example/)
  assert.match(result.stderr, /effect\.rays/)
  assert.match(result.stderr, /未知字段 script/)
})
