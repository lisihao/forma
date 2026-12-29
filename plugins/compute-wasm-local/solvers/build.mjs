// Rebuild from structured source without a Wasm compiler or network access.
// Output is a local test artifact and is ignored by Git.
import { tsImport } from 'tsx/esm/api'
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const { schedulerBinary, schedulerDigest, shelfBinary, shelfDigest } = await tsImport(
  './index.ts',
  import.meta.url,
)
const expected = [
  [
    'scheduler',
    schedulerBinary,
    schedulerDigest,
    '08351f3292044c35a66c00470f5946522d08a70e650b2473ccdaee86aaeb44d4',
  ],
  [
    'shelf-fit',
    shelfBinary,
    shelfDigest,
    '29f2af313ccc2056c1fa151114669c311d8f103739a34add9768d8eee6932c5b',
  ],
]
const output = resolve('test-results/world-capabilities-solvers')
await mkdir(output, { recursive: true })
for (const [name, binary, digest, pinned] of expected) {
  const sha = createHash('sha256').update(binary).digest('hex')
  assert.equal(sha, pinned, name + ' binary digest changed')
  assert.equal(digest, pinned, name + ' declared digest changed')
  const module = await WebAssembly.compile(binary)
  assert.deepEqual(WebAssembly.Module.imports(module), [])
  assert.deepEqual(
    WebAssembly.Module.exports(module)
      .map(({ name, kind }) => [name, kind])
      .sort(),
    [
      ['memory', 'memory'],
      ['run', 'function'],
    ],
  )
  const instance = await WebAssembly.instantiate(module)
  const memory = instance.exports.memory
  assert.ok(memory instanceof WebAssembly.Memory)
  assert.equal(memory.buffer.byteLength, 65536)
  assert.ok(!(memory.buffer instanceof SharedArrayBuffer))
  assert.throws(() => memory.grow(1), RangeError)
  await writeFile(resolve(output, name + '.wasm'), binary)
  console.log(name, binary.length, sha)
}
