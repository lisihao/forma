import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  capabilitiesSchema,
  loadCapabilities,
  verifyAsset,
  verifyChecksumFile,
} from '../tools/capabilities.mjs'

test('manifest is strictly versioned and all platforms have pinned artifacts', async () => {
  const value = await loadCapabilities()
  assert.equal(Object.keys(value.capabilities.sculta.platforms).length, 5)
  assert.throws(() => capabilitiesSchema.parse({ ...value, formatVersion: 2 }))
  assert.throws(() => capabilitiesSchema.parse({ ...value, unexpected: true }))
})
test('both artifact digest and checksum entry are required', () => {
  const data = Buffer.from('archive')
  const archive = { name: 'sculta.tar.gz', sha256: createHash('sha256').update(data).digest('hex') }
  verifyAsset(data, archive)
  assert.throws(() => verifyAsset(Buffer.from('modified'), archive), /SHA256 mismatch/)
  verifyChecksumFile(Buffer.from(`${archive.sha256}  ${archive.name}\n`), archive)
  assert.throws(() => verifyChecksumFile(Buffer.from(`${archive.sha256}  other.tar.gz\n`), archive))
})
test('Sculta probe honors absolute override and rejects mismatch', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'forma-probe-'))
  try {
    const bin = join(dir, 'sculta')
    const script = (version: string) => `#!/bin/sh\nprintf 'sculta ${version}\\n'\n`
    await writeFile(bin, script('0.5.1'), { mode: 0o755 })
    const probe = () => {
      const r = spawnSync(process.execPath, ['tools/habitat.mjs', 'capabilities', '--json'], {
        cwd: resolve('.'),
        encoding: 'utf8',
        env: { ...process.env, FORMA_SCULTA: bin },
      })
      assert.equal(r.status, 0, r.stderr)
      return JSON.parse(r.stdout).find((v: { name: string }) => v.name === 'sculta')
    }
    assert.equal(probe().status, 'available')
    await writeFile(bin, script('0.5.0'), { mode: 0o755 })
    const mismatch = probe()
    assert.equal(mismatch.status, 'missing')
    assert.equal(mismatch.version, '0.5.0')
    assert.equal(mismatch.path, bin)
    const relative = spawnSync(process.execPath, ['tools/habitat.mjs', 'capabilities', '--json'], {
      cwd: resolve('.'),
      encoding: 'utf8',
      env: { ...process.env, FORMA_SCULTA: 'sculta' },
    })
    assert.equal(JSON.parse(relative.stdout)[0].status, 'missing')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('JSON inventory exposes five capabilities, actual adapter version and roadmap', () => {
  const r = spawnSync(process.execPath, ['tools/habitat.mjs', 'capabilities', '--json'], {
    cwd: resolve('.'),
    encoding: 'utf8',
    env: { ...process.env, FORMA_SCULTA: '/nonexistent/sculta' },
  })
  assert.equal(r.status, 0, r.stderr)
  const values = JSON.parse(r.stdout)
  assert.deepEqual(
    values.map((v: { name: string }) => v.name),
    ['sculta', 'blender', 'matsynth', 'openai-compat', 'mote'],
  )
  assert.equal(values[0].status, 'missing')
  assert.match(values[0].next, /install sculta/)
  assert.equal(values[3].version, '0.1.0')
  assert.equal(values[3].connection, 'not_checked')
  assert.equal(values[4].status, 'missing')
})
test('manifest rejects changed types, licenses, protocol and roadmap constraints', async () => {
  const manifest = await loadCapabilities()
  for (const [name, field, value] of [
    ['sculta', 'type', 'adapter'],
    ['blender', 'license', 'MIT'],
    ['matsynth', 'license', 'MIT'],
    ['openai-compat', 'protocol', 'other'],
    ['mote', 'scale', 'room'],
    ['mote', 'runtime', 'WebGL'],
  ]) {
    const key = name as keyof typeof manifest.capabilities
    const capabilities = {
      ...manifest.capabilities,
      [key]: { ...manifest.capabilities[key], [field]: value },
    }
    assert.throws(() => capabilitiesSchema.parse({ ...manifest, capabilities }))
  }
  const pair = manifest.capabilities.sculta.platforms['darwin-arm64']
  pair.archive.url = pair.checksum.url
  assert.throws(() => capabilitiesSchema.parse(manifest))
})
test('help identifies inventory and optional install commands', () => {
  const r = spawnSync(process.execPath, ['tools/habitat.mjs', '--help'], {
    cwd: resolve('.'),
    encoding: 'utf8',
  })
  assert.equal(r.status, 0)
  assert.match(r.stdout, /capabilities \[--json\]/)
  assert.match(r.stdout, /install sculta/)
})
