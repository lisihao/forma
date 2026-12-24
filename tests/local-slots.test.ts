import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { watch } from 'node:fs'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, writeFile, chmod, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { createLocal } from '../tools/local.mjs'

test('local API validates origin and input, exposes receipts and enforces concurrency and timeout', async () => {
  await mkdir(join(process.cwd(), '.local/slot-dev'), { recursive: true })
  const dir = await mkdtemp(join(process.cwd(), '.local/slot-dev/test-'))
  const bin = join(dir, 'model')
  const ready = join(dir, 'ready')
  await writeFile(
    bin,
    `#!/usr/bin/env node
import {writeFileSync} from 'node:fs'
let s=''
process.stdin.on('data',x=>s+=x)
process.stdin.on('end',()=>{
  const d=JSON.parse(s)
  if(d.prompt==='cancel'||d.prompt==='slow'){
    if(d.prompt==='cancel')writeFileSync(${JSON.stringify(ready)},'ready')
    setTimeout(()=>console.log(JSON.stringify({available:true})),45000)
    return
  }
  const draft=d.prompt==='broken'?{side:'other'}:{side:'left',label:'寄存',percent:15,limit:2,extra:0}
  console.log(JSON.stringify(d.mode==='status'?{available:true}:{available:true,draft,usage:{input:1,output:2,cached:0},ms:1}))
})
`,
  )
  await chmod(bin, 0o755)
  // Do not make normal child startup race the deliberately short timeout.
  let handler = createLocal({ plannerPath: bin, timeoutMs: 30000 })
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
    const abort = new AbortController()
    const watcher = watch(dir)
    try {
      // A readiness event proves the first child is running before the 429
      // assertion. No dependency on scheduler timing across parallel suites.
      const started = once(watcher, 'change', { signal: AbortSignal.timeout(20000) })
      const cancelled = fetch(origin + '/api/forma/plan', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'rule', prompt: 'cancel', items: ['壶'] }),
        signal: abort.signal,
      })
      const [, filename] = await started
      assert.equal(filename, 'ready')
      assert.equal((await post({ mode: 'rule', prompt: 'hi', items: ['壶'] })).status, 429)
      abort.abort()
      await assert.rejects(cancelled, { name: 'AbortError' })
    } finally {
      abort.abort()
      watcher.close()
    }
    const available = async () => {
      const deadline = AbortSignal.timeout(20000)
      for (;;) {
        const check = await fetch(origin + '/api/forma/status', { signal: deadline })
        const result = await check.json()
        if (check.status === 429) {
          await new Promise((resolve) => setTimeout(resolve, 25))
          continue
        }
        assert.equal(check.status, 200)
        assert.deepEqual(result, { available: true })
        return
      }
    }
    await available()
    // A genuinely hung process must time out, and its slot must be reusable.
    handler = createLocal({ plannerPath: bin, timeoutMs: 4000 })
    const timed = await post({ mode: 'rule', prompt: 'slow', items: ['壶'] })
    assert.equal(timed.status, 504)
    assert.match((await timed.json()).error, /超时/)
    await available()
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await rm(dir, { recursive: true, force: true })
  }
})
