import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile, copyFile } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { once } from 'node:events'
import { test } from 'node:test'
import { habitatResourcePaths } from '../src/composer/index'

// Isolated CLI fixture imports the actual source; no shared dist or build is required.
test(
  'quickstart creates safely and previews and packages JSON and CSV',
  { timeout: 30000 },
  async () => {
    const root = process.cwd()
    const area = resolve(root, '.local/phase4-cli')
    await mkdir(area, { recursive: true })
    const dir = await mkdtemp(resolve(area, 'test-'))
    const cli = resolve(dir, 'tools/habitat.mjs')
    const template = resolve(dir, 'examples/habitat/hello-world.json')
    const dist = resolve(dir, 'dist')
    let server: ReturnType<typeof spawn> | undefined
    try {
      await mkdir(dirname(cli), { recursive: true })
      await mkdir(dirname(template), { recursive: true })
      await mkdir(dist, { recursive: true })
      await copyFile(resolve(root, 'tools/habitat.mjs'), cli)
      await copyFile(resolve(root, 'examples/habitat/hello-world.json'), template)
      await writeFile(
        resolve(dist, 'composer.mjs'),
        `export * from ${JSON.stringify(pathToFileURL(resolve(root, 'src/composer/index.ts')).href)}\n`,
      )
      await writeFile(
        resolve(dist, 'forma-habitat-runtime.html'),
        '<!doctype html><head><meta name="forma-runtime" content="1"><meta name="forma-habitat" content="1"></head><script type="application/json" id="portable">null</script><script type="application/json" id="forma-world-resources">null</script>',
      )
      for (const path of habitatResourcePaths()) {
        const asset = resolve(dist, '.' + path)
        await mkdir(dirname(asset), { recursive: true })
        await writeFile(asset, 'fixture')
      }
      const run = (...args: string[]) =>
        spawnSync(process.execPath, ['--import', 'tsx', cli, ...args], {
          cwd: root,
          encoding: 'utf8',
          maxBuffer: 20_000_000,
        })
      const source = resolve(dir, 'my-space.json')
      assert.equal(run('init', source).status, 0)
      const original = await readFile(source, 'utf8')
      assert.ok(original.trimEnd().split('\n').length <= 30)
      assert.equal(run('init', source).status, 1)
      assert.equal(await readFile(source, 'utf8'), original)
      assert.equal(run('inspect', source).status, 0)
      const csv = resolve(dir, 'data.csv')
      await writeFile(csv, 'name,amount,category\nCoffee,30,Daily\nBooks,60,Study\n')
      const packed = run('pack', csv)
      assert.equal(packed.status, 0, packed.stderr)
      assert.match(packed.stdout, /Coffee/)
      assert.match(packed.stdout, /forma-world-resources/)
      server = spawn(process.execPath, ['--import', 'tsx', cli, 'serve', csv], {
        cwd: root,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let stderr = ''
      server.stderr!.on('data', (chunk) => {
        stderr += chunk
      })
      const address = await Promise.race([
        once(server.stdout!, 'data').then(([chunk]) => String(chunk).trim()),
        once(server, 'exit').then(() => {
          throw Error(`server exited: ${stderr}`)
        }),
      ])
      assert.match(address, /^http:\/\/127\.0\.0\.1:\d+\/$/)
      let response = await fetch(address)
      assert.equal(response.status, 200)
      assert.match(await response.text(), /Coffee/)
      await writeFile(csv, 'name,amount\nTea,12\n')
      response = await fetch(address)
      assert.match(await response.text(), /Tea/)
      await writeFile(csv, 'name,amount\nTea,not-a-number\n')
      response = await fetch(address)
      assert.equal(response.status, 500)
      assert.ok((await response.text()).length > 0)
      assert.equal(run('pack', csv).status, 1)
    } finally {
      if (server && server.exitCode === null) {
        server.kill()
        await once(server, 'exit')
      }
      await rm(dir, { recursive: true, force: true })
    }
  },
)
