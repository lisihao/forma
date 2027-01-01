import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { access, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PluginRegistry, manifestSchema } from '../src/plugins/registry'
import type { FormaPlugin, Port } from '../src/plugins/types'

const ports: Port[] = [
  'widgets',
  'worlds',
  'importers',
  'models',
  'lenses',
  'actors',
  'physics',
  'navigation',
  'affordances',
]
const dir = resolve(process.argv[2] ?? '')
const raw: unknown = JSON.parse(await readFile(resolve(dir, 'plugin.json'), 'utf8'))
const manifest = manifestSchema.parse(raw)
const plugin: FormaPlugin = (await import(pathToFileURL(resolve(dir, 'index.ts')).href)).default
assert.ok(plugin && typeof plugin.register === 'function', 'default export must be a FormaPlugin')
for (const key of ['id', 'apiVersion', 'version', 'title', 'description'] as const)
  assert.equal(plugin[key], manifest[key], `manifest mismatch: ${key}`)
const registry = new PluginRegistry()
assert.equal(
  registry.install(plugin),
  true,
  registry.errors.at(-1)?.message ?? 'plugin registration failed',
)
const record = registry.list().find((entry) => entry.id === manifest.id)
assert.ok(record?.enabled && record.extensions.length, 'plugin must register at least one extension')
const extensions = record.extensions
for (const { port, id } of extensions) assert.ok(registry[port].get(id), `missing ${port}/${id}`)
assert.equal(registry.errors.length, 0, 'plugin registration reported errors')

// A failed registration must not retain its partial contribution or disturb this plugin.
let failId = 'check-failure'
while (failId === manifest.id || registry.lenses.get(failId)) failId += 'x'
const failing: FormaPlugin = {
  id: failId,
  apiVersion: 1,
  version: '0.1.0',
  title: 'failure probe',
  description: 'Failure isolation probe',
  register(host) {
    host.lenses.register({ id: failId, title: 'failure probe', mode: 0, barrel: 0 })
    throw Error('expected registration failure')
  },
}
assert.equal(registry.install(failing), false, 'throwing plugin must fail')
assert.equal(registry.lenses.get(failId), undefined, 'failed registration leaked a contribution')
for (const { port, id } of extensions)
  assert.ok(registry[port].get(id), 'failure affected another plugin')
const disposed: string[] = []
const expected: string[] = []
for (const { port, id } of extensions) {
  for (let i = 0; i < 2; i++) {
    const label = `${port}/${id}/${i}`
    expected.unshift(label)
    assert.ok(
      registry[port].mount(id, () => ({
        dispose() {
          disposed.push(label)
        },
      })),
    )
  }
}
const assertPluginClean = (phase: string) => {
  const errors = registry.errors.filter((entry) => entry.pluginId === manifest.id)
  assert.equal(
    errors.length,
    0,
    `${phase}: ${errors.map((entry) => `${entry.phase}: ${entry.message}`).join('; ')}`,
  )
}
assert.equal(registry.disable(manifest.id), true, 'disable failed')
assertPluginClean('disable')
assert.deepEqual(disposed, expected, 'resources must dispose in reverse registration order')
for (const { port, id } of extensions)
  assert.equal(registry[port].get(id), undefined, `disable leaked ${port}/${id}`)
assert.equal(registry.enable(manifest.id), true, 'enable failed')
assertPluginClean('enable')
assert.deepEqual(
  registry.list().find((entry) => entry.id === manifest.id)?.extensions,
  extensions,
  'restart changed registrations',
)
for (const { port, id } of extensions) assert.ok(registry[port].get(id), `enable lost ${port}/${id}`)
assert.equal(registry.uninstall(manifest.id), true, 'uninstall failed')
assertPluginClean('uninstall')
for (const port of ports) assert.equal(registry[port].list().length, 0, `uninstall leaked ${port}`)
assert.deepEqual(registry.list(), [], 'uninstall leaked manifest')
assert.deepEqual(registry.resources(), [], 'uninstall leaked resources')
for (const { port, id } of extensions) {
  assert.equal(registry.knows(port, id), false, `uninstall retained ${port}/${id}`)
  if (port === 'widgets') assert.equal(registry.widgetCodec(id), undefined, 'uninstall leaked codec')
}

const selftest = resolve(dir, 'selftest.test.ts')
await access(selftest).catch((error) => {
  if (error.code === 'ENOENT')
    throw Error('selftest.test.ts is required to verify plugin behavior and real mounts')
  throw error
})
const env = { ...process.env }
delete env.NODE_TEST_CONTEXT
// Run the file directly. With --test, Node counts an empty file as a
// passing file-level test, even if the plugin never ran an assertion.
const run = spawnSync(process.execPath, ['--import', 'tsx', '--test-reporter=tap', selftest], {
  encoding: 'utf8',
  env,
  timeout: 15000,
  maxBuffer: 1024 * 1024,
})
if (run.error) {
  // A timed-out child can already have completed tests. Preserve its bounded
  // output so CI identifies the last completed case instead of only ETIMEDOUT.
  const tail = (text: string | null) => (text ? text.slice(-16384) : '(empty)')
  throw Error(
    `${manifest.id} selftest could not complete (signal: ${run.signal ?? 'none'}): ${run.error.message}\n` +
      `selftest stdout (last 16384 characters):\n${tail(run.stdout)}\n` +
      `selftest stderr (last 16384 characters):\n${tail(run.stderr)}`,
    { cause: run.error },
  )
}
assert.equal(
  run.status,
  0,
  `${manifest.id} selftest failed (status: ${run.status}, signal: ${run.signal ?? 'none'}): ${run.stderr}\n${run.stdout}`,
)
assert.match(
  run.stdout,
  /^# pass [1-9]\d*\s*$/m,
  `${manifest.id} selftest must run at least one passing node:test case`,
)
process.stdout.write(JSON.stringify({ ok: true, id: manifest.id, extensions, selftest: true }) + '\n')
