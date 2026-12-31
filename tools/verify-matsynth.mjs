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
const architecture = entries.get(out + 'architecture.wasm')
assert.ok(wasm && architecture && entries.has(out + 'source.zip') && entries.has(crate + 'src/lib.rs'))
assert.ok(
  entries.has(crate + 'architecture/src/lib.rs') && entries.has(crate + 'architecture/src/solid.rs'),
)
const module = new WebAssembly.Module(wasm)
assert.deepEqual(WebAssembly.Module.imports(module), [])
const exports = WebAssembly.Module.exports(module)
for (const name of ['memory', 'synthesize']) assert.ok(exports.some((e) => e.name === name))
assert.doesNotMatch(wasm.toString('latin1'), /\/(?:Users|home)\/[^/]+\/|[A-Z]:\\Users\\[^\\]+\\/i)
// The subset is an optimization only: every returned byte must match the full
// implementation, including normals, roughness and normalized height.
const restricted = new WebAssembly.Module(architecture)
assert.deepEqual(WebAssembly.Module.imports(restricted), [])
const full = new WebAssembly.Instance(module).exports
const small = new WebAssembly.Instance(restricted).exports
const ids = [1, 6, 7, 19, 25]
for (const id of ids) {
  for (const [size, seed] of [
    [512, 7],
    [64, 0],
    [63, 1234567],
  ]) {
    const a = full.synthesize(id, size, seed)
    const b = small.synthesize(id, size, seed)
    assert.ok(a && b)
    const count = size * size * 10
    assert.deepEqual(
      Buffer.from(full.memory.buffer.slice(a, a + count)),
      Buffer.from(small.memory.buffer.slice(b, b + count)),
      `Matsynth subset pixel mismatch: id=${id} size=${size} seed=${seed}`,
    )
  }
}
for (let id = 0; id < 27; id++) if (!ids.includes(id)) assert.equal(small.synthesize(id, 1, 7), 0)
assert.equal(small.synthesize(27, 1, 7), 0)
assert.equal(small.synthesize(1, 0, 7), 0)
const notices = readFileSync('public/NOTICES.txt', 'utf8')
assert.ok(notices.includes(entries.get(crate + 'LICENSE-MPL-2.0').toString()))
assert.ok(notices.includes('/plugins/material-matsynth/source.zip'))
console.log(
  'Verified Matsynth full (' +
    wasm.byteLength +
    ' B) and architectural subset (' +
    architecture.byteLength +
    ' B), 15 matching pixel cases, sources and MPL-2.0 notice',
)
