/** Prove that third-party code can use all six ports in a single offline app.
 * Uses a disposable archive of the current commit, never edits the checkout. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import {
  waitForHabitat as ready,
  instrumentGL,
  instrumentLifetime,
  measureQuiet,
} from './habitat-gpu-check.mjs'

const source = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const out = resolve('test-results/habitat-s0')
mkdirSync(out, { recursive: true })
const dir = mkdtempSync(resolve(out, 'author-'))
const kinds = ['widget', 'world', 'importer', 'model', 'lens', 'actor']
const cli = (...args) =>
  execFileSync(process.execPath, ['tools/habitat.mjs', ...args], {
    cwd: dir,
    maxBuffer: 128 * 1024 * 1024,
  })
const sha = (data) => createHash('sha256').update(data).digest('hex')
function fingerprint() {
  const entries = readdirSync(resolve(dir, 'src'), { recursive: true, withFileTypes: true })
  const files = entries
    .filter((f) => f.isFile())
    .map((f) => {
      const path = resolve(f.parentPath, f.name)
      return [path.slice(dir.length + 1), sha(readFileSync(path))]
    })
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return { files: files.length, sha256: sha(JSON.stringify(files)) }
}
try {
  const archive = resolve(dir, 'source.tar')
  execFileSync('git', ['archive', '--format=tar', '--output=' + archive, source])
  execFileSync('tar', ['-xf', archive, '-C', dir])
  rmSync(archive)
  symlinkSync(resolve('node_modules'), resolve(dir, 'node_modules'), 'dir')
  const before = fingerprint()
  for (const kind of kinds) {
    const name = 'sample-' + kind
    assert.ok(JSON.parse(cli('create-plugin', kind, name)).ok)
    assert.ok(JSON.parse(cli('check-plugin', 'plugins/' + name)).selftest)
  }
  const entry = resolve(dir, 'plugins/index.ts')
  const imports = kinds.map((kind) => 'import p_' + kind + " from './sample-" + kind + "'").join('\n')
  const names = kinds.map((kind) => 'p_' + kind).join(', ')
  const original = readFileSync(entry, 'utf8')
  assert.ok(original.includes('export default ['))
  writeFileSync(
    entry,
    original.replace('export default [', imports + '\nexport default [' + names + ', '),
  )
  const app = JSON.parse(readFileSync(resolve(dir, 'examples/habitat/hello-world.json')))
  app.meta.skin = 'sample-world'
  app.meta.camera = 'sample-lens'
  app.character.actor = 'sample-actor'
  app.widgets = [{ type: 'sample-widget', id: 'signal', config: { on: false } }]
  app.ledger = []
  writeFileSync(resolve(dir, 'app.json'), JSON.stringify(app))
  execFileSync('npm', ['run', 'build'], { cwd: dir, stdio: ['ignore', 'pipe', 'inherit'] })
  const player = cli('pack', 'app.json')
  writeFileSync(resolve(dir, 'Six.html'), player)
  writeFileSync(resolve(dir, 'list.txt'), '- Read\n- Write\n')
  assert.equal(JSON.parse(cli('inspect', 'list.txt')).facts.pending, 2)
  const after = fingerprint()
  assert.deepEqual(after, before, 'authoring changed the framework')
  const result = {
    source,
    framework: before,
    unchanged: true,
    playerBytes: player.length,
    sha256: sha(player),
    ...(await replay()),
  }
  writeFileSync(resolve(out, 'authoring.json'), JSON.stringify(result, null, 2) + '\n')
  console.log(result)
} finally {
  rmSync(dir, { recursive: true, force: true })
}

async function replay() {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
  const p = await browser.newPage({ viewport: { width: 1440, height: 1024 }, offline: true })
  let errors = [],
    http = 0
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 250))
  })
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) http++
  })
  p.setDefaultTimeout(7500)
  await instrumentLifetime(p)
  await instrumentGL(p)
  const state = () => p.evaluate(() => window.__habitat)
  try {
    await p.goto(pathToFileURL(dir + '/Six.html').href + '?diagnostics')
    await ready(p)
    const start = await state()
    const list = start.plugins.filter((p) => p.id.startsWith('sample-'))
    assert.equal(list.length, 6)
    assert.equal(start.stage.skin, 'sample-world')
    assert.equal(start.stage.metrics.camera, 'sample-lens')
    assert.ok(start.stage.coords.host.visible && start.stage.coords['widget/signal'].visible)

    const position = start.stage.coords['widget/signal'],
      bb = await p.locator('#scene').boundingBox()
    await p.mouse.click(position.x + bb.x, position.y + bb.y)
    await ready(p)
    assert.equal((await state()).spec.widgets[0].config.on, true)
    await p.click('#undo')
    await ready(p)
    assert.deepEqual((await state()).workspace, start.workspace)
    await p.click('#law')
    await p.selectOption('#channel', 'sample-model')
    await p.click('#test-law')
    await p.waitForSelector('#accept-law')
    assert.deepEqual(await p.locator('.cases span').allTextContents(), ['不触发', '不触发', '触发'])
    await p.click('#accept-law')
    await ready(p)
    assert.notDeepEqual((await state()).archive, start.archive)
    await p.click('#undo')
    await ready(p)
    assert.deepEqual((await state()).archive, start.archive)
    await p.click('#shape-open')
    await p
      .locator('#shape-file')
      .setInputFiles({
        name: 'list.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('- Read\n- Write\n'),
      })
    await p.waitForSelector('#shape-confirm:enabled')
    assert.deepEqual((await state()).workspace, start.workspace)
    await p.click('#shape-confirm')
    await ready(p)
    assert.deepEqual(
      (await state()).spec.tasks.map((t) => t.name),
      ['Read', 'Write'],
    )
    await p.click('#undo')
    await ready(p)
    assert.deepEqual((await state()).workspace, start.workspace)
    await p.click('#inspect')
    await p.click('#plugins')
    for (const a of list) {
      for (const expected of [false, true]) {
        await p.click('[data-toggle="' + a.id + '"]')
        await ready(p)
        const current = await state()
        assert.equal(current.plugins.find((v) => v.id === a.id)?.enabled, expected)
        assert.deepEqual(current.workspace, start.workspace)
        if (a.id === 'sample-actor') assert.equal(!!current.stage.coords.host, expected)
        if (a.id === 'sample-widget') assert.equal(!!current.stage.coords['widget/signal'], expected)
        if (a.id === 'sample-world') assert.equal(current.stage.skin === 'sample-world', expected)
        if (a.id === 'sample-lens')
          assert.equal(current.stage.metrics.camera === 'sample-lens', expected)
      }
    }
    await p.click('#hide')
    await ready(p)
    const end = await state(),
      idle = await measureQuiet(p)
    assert.deepEqual(errors, [])
    assert.equal(http, 0)
    assert.deepEqual(end.pluginErrors, [])
    assert.equal(end.bill.calls, 0)
    return {
      chrome: browser.version(),
      modules: list.map((p) => p.id),
      models: end.bill.calls,
      http,
      errors,
      registered: start.plugins.length,
      idle,
    }
  } finally {
    await browser.close()
  }
}
