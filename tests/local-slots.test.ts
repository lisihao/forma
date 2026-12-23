import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, writeFile, chmod, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { createLocal } from '../tools/local.mjs'

test('local API validates origin and input, exposes receipts and enforces concurrency and timeout', async () => {
  await mkdir(join(process.cwd(), '.local/slot-dev'), { recursive: true })
  const dir = await mkdtemp(join(process.cwd(), '.local/slot-dev/test-'))
  const bin = join(dir, 'model')
  await writeFile(
    bin,
    `#!/usr/bin/env node\nlet s=''; process.stdin.on('data',x=>s+=x); process.stdin.on('end',()=>{const d=JSON.parse(s); if(d.prompt==='broken') console.log(JSON.stringify({available:true,draft:{side:'other'},usage:{input:1,output:2,cached:0},ms:1})); else if(d.prompt==='slow') setTimeout(()=>console.log(JSON.stringify({available:true})),9000); else console.log(JSON.stringify(d.mode==='status'?{available:true}:{available:true,draft:{side:'left',label:'寄存',percent:15,limit:2,extra:0},usage:{input:1,output:2,cached:0},ms:1}));});\n`,
  )
  await chmod(bin, 0o755)
  // Allow a real Node process to start alongside the rendering suites. The
  // slow fixture still outlives this deadline and must get a 504, never a 200.
  const handler = createLocal({ plannerPath: bin, timeoutMs: 4000 })
  const server = createServer((req, res) =>
    handler(req, res, () => {
      res.statusCode = 404
      res.end()
    }),
  )
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert(address && typeof address !== 'string')
  const origin = `http://127.0.0.1:${address.port}`
  const post = (body: unknown, from = origin) =>
    fetch(`${origin}/api/forma/plan`, {
      method: 'POST',
      headers: { origin: from, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  try {
    assert.deepEqual(await (await fetch(`${origin}/api/forma/status`)).json(), { available: true })
    assert.equal((await fetch(`${origin}/other`)).status, 404)
    assert.equal(
      (await post({ mode: 'rule', prompt: 'hi', items: ['壶'] }, 'http://evil.example')).status,
      403,
    )
    assert.equal((await post({ mode: 'rule', prompt: 'hi', items: [] })).status, 400)
    assert.equal((await post({ mode: 'rule', prompt: 'hi', items: ['壶'] })).status, 200)
    const bad = await post({ mode: 'rule', prompt: 'broken', items: ['壶'] })
    assert.equal(bad.status, 502)
    const receipt = await bad.json()
    assert.deepEqual(receipt.draft, { side: 'other' })
    assert.equal(receipt.usage.input, 1)
    const pending = post({ mode: 'rule', prompt: 'slow', items: ['壶'] })
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.equal((await post({ mode: 'rule', prompt: 'hi', items: ['壶'] })).status, 429)
    const timed = await pending
    assert.equal(timed.status, 504)
    assert.match((await timed.json()).error, /超时/)
    await new Promise((resolve) => setTimeout(resolve, 100))
    const abort = new AbortController()
    const cancelled = fetch(`${origin}/api/forma/plan`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'rule', prompt: 'slow', items: ['壶'] }),
      signal: abort.signal,
    })
    await new Promise((resolve) => setTimeout(resolve, 150))
    abort.abort()
    await assert.rejects(cancelled)
    await new Promise((resolve) => setTimeout(resolve, 150))
    assert.equal((await fetch(`${origin}/api/forma/status`)).status, 200)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await rm(dir, { recursive: true, force: true })
  }
})
