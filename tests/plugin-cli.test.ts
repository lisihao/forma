import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'

const root = process.cwd()
const cli = resolve(root, 'tools/habitat.mjs')
const run = (...args: string[]) =>
  spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' })

test(
  'all plugin templates create, check, self-test and reject invalid plugins',
  { timeout: 180000 },
  async () => {
    const prefix = `cli-test-${process.pid}-${Date.now()}`
    const names = ['widget', 'world', 'importer', 'model', 'lens', 'actor'].map(
      (kind) => `${prefix}-${kind}`,
    )
    try {
      for (const [i, kind] of ['widget', 'world', 'importer', 'model', 'lens', 'actor'].entries()) {
        const name = names[i]
        const created = run('create-plugin', kind, name)
        assert.equal(created.status, 0, created.stderr)
        const manifest = JSON.parse(
          await readFile(resolve(root, 'plugins', name, 'plugin.json'), 'utf8'),
        )
        assert.deepEqual(Object.keys(manifest), ['id', 'apiVersion', 'version', 'title', 'description'])
        const checked = run('check-plugin', `plugins/${name}`)
        assert.equal(checked.status, 0, checked.stderr)
        assert.equal(JSON.parse(checked.stdout).selftest, true)
        assert.notEqual(run('create-plugin', kind, name).status, 0)
      }
      const typecheck = spawnSync(
        resolve(root, 'node_modules/.bin/tsc'),
        [
          '--ignoreConfig',
          '--noEmit',
          '--target',
          'ES2023',
          '--module',
          'ESNext',
          '--moduleResolution',
          'Bundler',
          '--skipLibCheck',
          '--strict',
          '--resolveJsonModule',
          '--esModuleInterop',
          '--allowImportingTsExtensions',
          '--types',
          'node,vite/client',
          ...names.flatMap((name) => [
            resolve(root, 'plugins', name, 'index.ts'),
            resolve(root, 'plugins', name, 'selftest.test.ts'),
          ]),
        ],
        { cwd: root, encoding: 'utf8' },
      )
      assert.equal(typecheck.status, 0, typecheck.stdout + typecheck.stderr)
      const dir = resolve(root, 'plugins', names[0])
      const index = resolve(dir, 'index.ts')
      const source = await readFile(index, 'utf8')
      await writeFile(
        index,
        source.replace('...manifest, apiVersion: 1', `...manifest, apiVersion: 1, title: 'mismatch'`),
      )
      assert.notEqual(run('check-plugin', dir).status, 0)
      await writeFile(
        index,
        source.replace('register(host) {', `register(host) { throw Error('registration failed')`),
      )
      assert.notEqual(run('check-plugin', dir).status, 0)
      await writeFile(
        index,
        source.replace(
          'dispose() { block.removeFromParent()',
          `dispose() { throw Error('mount cleanup failed'); block.removeFromParent()`,
        ),
      )
      const mountDisposal = run('check-plugin', dir)
      assert.notEqual(mountDisposal.status, 0)
      assert.match(mountDisposal.stderr, /mount cleanup failed/)
      const close = '    })\n  },'
      assert.ok(source.includes(close))
      await writeFile(
        index,
        source.replace(close, `    })\n    return () => { throw Error('bad cleanup') }\n  },`),
      )
      const disposal = run('check-plugin', dir)
      assert.notEqual(disposal.status, 0)
      assert.match(disposal.stderr, /bad cleanup/)
      await writeFile(
        index,
        `let count = 0\n` +
          source.replace(
            'register(host) {',
            `register(host) { if (++count > 1) throw Error('restart failed')`,
          ),
      )
      assert.notEqual(run('check-plugin', dir).status, 0)
      await writeFile(
        index,
        `import manifest from './plugin.json'\nexport default { ...manifest, register() {} }\n`,
      )
      assert.notEqual(run('check-plugin', dir).status, 0)
      await writeFile(index, source)
      for (const inert of ['', "import { test } from 'node:test'\ntest.skip('skipped', () => {})\n"]) {
        await writeFile(resolve(dir, 'selftest.test.ts'), inert)
        const empty = run('check-plugin', dir)
        assert.notEqual(empty.status, 0)
        assert.match(empty.stderr, /at least one passing/)
      }
      await writeFile(resolve(dir, 'selftest.test.ts'), `throw Error('failed selftest')\n`)
      assert.notEqual(run('check-plugin', dir).status, 0)
      await writeFile(resolve(dir, 'selftest.test.ts'), `setInterval(() => {}, 1000)\n`)
      const timeout = run('check-plugin', dir)
      assert.notEqual(timeout.status, 0)
      assert.match(timeout.stderr, /timed out|ETIMEDOUT/i)
      assert.notEqual(run('create-plugin', 'bad-kind', `${prefix}-bad`).status, 0)
      assert.notEqual(run('create-plugin', 'world', '../escape').status, 0)
    } finally {
      for (const name of names)
        await rm(resolve(root, 'plugins', name), { recursive: true, force: true })
    }
  },
)

test('plugin commands do not load the SDK for init and reject missing arguments', async () => {
  const area = resolve(root, '.local')
  await mkdir(area, { recursive: true })
  const dir = await mkdtemp(resolve(area, 'plugin-cli-'))
  try {
    assert.equal(run('init', resolve(dir, 'app.json')).status, 0)
    assert.notEqual(run('check-plugin').status, 0)
    assert.notEqual(run('create-plugin', 'widget').status, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

// The copied entry point must only load plugin machinery for plugin commands.
test('copied CLI exposes live SDK catalogues and routes named imports', async () => {
  const area = resolve(root, '.local')
  await mkdir(area, { recursive: true })
  const dir = await mkdtemp(resolve(area, 'plugin-cli-copy-'))
  try {
    await mkdir(resolve(dir, 'tools'), { recursive: true })
    await mkdir(resolve(dir, 'dist'), { recursive: true })
    await mkdir(resolve(dir, 'examples/habitat'), { recursive: true })
    await copyFile(cli, resolve(dir, 'tools/habitat.mjs'))
    await copyFile(
      resolve(root, 'examples/habitat/hello-world.json'),
      resolve(dir, 'examples/habitat/hello-world.json'),
    )
    await writeFile(
      resolve(dir, 'dist/composer.mjs'),
      `
export const describeHabitat = () => ({ skins: ['one', 'two', 'plugin-world'], cameras: ['plugin-lens'] });
export const importHabitat = (base, text, name) => ({ text, name, imported: true });
export const openHabitat = (spec) => ({ session: { current: spec }, skin: 'one' });
export const readHabitat = (spec) => ({ spec });
export const compileHabitat = (spec) => spec;
export const saveHabitat = (session, skin) => ({ app: session.current, skin });
`,
    )
    const copied = (...args: string[]) =>
      spawnSync(process.execPath, [resolve(dir, 'tools/habitat.mjs'), ...args], {
        cwd: dir,
        encoding: 'utf8',
      })
    const info = JSON.parse(copied('describe').stdout)
    assert.deepEqual(info.skins, ['one', 'two', 'plugin-world'])
    assert.deepEqual(info.cameras, ['plugin-lens'])
    for (const ext of ['csv', 'tsv', 'md', 'other']) {
      const name = resolve(dir, `data.${ext}`)
      await writeFile(name, 'example table')
      const result = copied('compile', name)
      assert.equal(result.status, 0, result.stderr)
      assert.deepEqual(JSON.parse(result.stdout), { text: 'example table', name, imported: true })
    }
    const json = resolve(dir, 'data.json')
    await writeFile(json, '{"id":"original"}')
    assert.deepEqual(JSON.parse(copied('compile', json).stdout), { id: 'original' })
    assert.equal(JSON.parse(copied('switch-skin', json, 'plugin-world').stdout).skin, 'plugin-world')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
