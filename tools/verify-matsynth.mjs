import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const crate = 'third_party/matsynth/'
const out = 'public/plugins/material-matsynth/'
const entries = new Map()
for (const line of readFileSync(crate + 'SHA256SUMS', 'utf8')
  .trim()
  .split('\n')) {
  const [sha, file] = line.split('  ')
  const bytes = readFileSync(file)
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    sha,
    file + ' changed. Review and rebuild with sh tools/matsynth.sh',
  )
  entries.set(file, bytes)
}
const wasm = entries.get(out + 'matsynth.wasm')
assert.ok(wasm && entries.has(out + 'source.zip') && entries.has(crate + 'src/lib.rs'))
const module = new WebAssembly.Module(wasm)
assert.deepEqual(WebAssembly.Module.imports(module), [])
const exports = WebAssembly.Module.exports(module)
for (const name of ['memory', 'synthesize']) assert.ok(exports.some((e) => e.name === name))
assert.doesNotMatch(wasm.toString('latin1'), /\/(?:Users|home)\/[^/]+\/|[A-Z]:\\Users\\[^\\]+\\/i)
const notices = readFileSync('public/NOTICES.txt', 'utf8')
assert.ok(notices.includes(entries.get(crate + 'LICENSE-MPL-2.0').toString()))
assert.ok(notices.includes('/plugins/material-matsynth/source.zip'))
console.log('Verified Matsynth WASM (' + wasm.byteLength + ' bytes), sources and MPL-2.0 notice')
