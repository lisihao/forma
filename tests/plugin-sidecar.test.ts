import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import {
  encodeSidecar,
  parseSidecarRequest,
  parseSidecarResponse,
  SidecarError,
  type SidecarRequest,
} from '../src/plugins/sidecar'
import { postSidecar, runSidecar } from '../tools/sidecar'

const request = (): SidecarRequest => ({
  version: 1,
  id: 'job-1',
  operation: 'render',
  expiresAt: Date.now() + 5000,
  payload: { input: '场景' },
})
const ok = (r: SidecarRequest) => ({
  version: 1,
  id: r.id,
  operation: r.operation,
  status: 'ok',
  result: { path: 'mesh.glb' },
})
const code = (expected: string) => (error: unknown) =>
  error instanceof SidecarError && error.code === expected

test('strict envelopes, correlation, deadlines and UTF-8 size', () => {
  const r = request()
  assert.deepEqual(parseSidecarRequest(r), r)
  assert.deepEqual(parseSidecarResponse(ok(r), r), ok(r))
  assert.throws(() => parseSidecarRequest({ ...r, version: 2 }), code('invalid'))
  assert.throws(() => parseSidecarRequest({ ...r, extra: true }), code('invalid'))
  assert.throws(() => parseSidecarRequest({ ...r, expiresAt: 1 }), code('expired'))
  assert.throws(() => parseSidecarResponse({ ...ok(r), id: 'other' }, r), code('mismatch'))
  assert.throws(() => parseSidecarResponse({ ...ok(r), operation: 'other' }, r), code('mismatch'))
  assert.throws(() => parseSidecarResponse(ok(r), r, r.expiresAt), code('expired'))
  assert.throws(() => parseSidecarResponse({ ...ok(r), result: undefined }, r), code('invalid'))
  assert.throws(() => encodeSidecar('中', 4), code('too_large'))
})

test('real child process uses JSON stdin/stdout and enforces errors and lifecycle', async () => {
  const r = request()
  const script = `let s='';process.stdin.on('data',c=>s+=c);process.stdin.on('end',()=>{const r=JSON.parse(s);process.stdout.write(JSON.stringify({version:1,id:r.id,operation:r.operation,status:'ok',result:r.payload}))})`
  const response = await runSidecar(process.execPath, ['-e', script], r)
  assert.equal(response.status, 'ok')
  if (response.status === 'ok') assert.deepEqual(response.result, r.payload)
  await assert.rejects(
    runSidecar(process.execPath, ['-e', 'process.stdout.write("bad")'], request()),
    code('invalid'),
  )
  await assert.rejects(
    runSidecar(process.execPath, ['-e', 'process.stdout.write("x".repeat(500))'], request(), {
      maxBytes: 256,
    }),
    code('too_large'),
  )
  await assert.rejects(
    runSidecar(process.execPath, ['-e', 'setInterval(()=>{},1000)'], request(), { timeoutMs: 30 }),
    code('timeout'),
  )
  const controller = new AbortController()
  const pending = runSidecar(process.execPath, ['-e', 'setInterval(()=>{},1000)'], request(), {
    signal: controller.signal,
  })
  controller.abort()
  await assert.rejects(pending, code('cancelled'))
  await assert.rejects(runSidecar('/nonexistent/forma-sidecar', [], request()), code('transport'))
})

test('loopback HTTP handles validated replies, invalid data, limits and cancellation', async () => {
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
    })
    req.on('end', () => {
      const r = JSON.parse(body) as SidecarRequest
      if (req.url === '/slow') return setTimeout(() => res.end(JSON.stringify(ok(r))), 200)
      if (req.url === '/big') return res.end('x'.repeat(1024))
      if (req.url === '/bad') return res.end(JSON.stringify({ ...ok(r), id: 'wrong' }))
      if (req.url === '/error')
        return res.end(
          JSON.stringify({
            version: 1,
            id: r.id,
            operation: r.operation,
            status: 'error',
            error: { code: 'failed', message: 'failed safely' },
          }),
        )
      res.end(JSON.stringify(ok(r)))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert(address && typeof address !== 'string')
  const url = `http://127.0.0.1:${address.port}`
  try {
    const r = request()
    assert.deepEqual(await postSidecar(url, r), ok(r))
    await assert.rejects(postSidecar(url + '/bad', request()), code('mismatch'))
    await assert.rejects(postSidecar(url + '/error', request()), code('remote'))
    await assert.rejects(postSidecar(url + '/big', request(), { maxBytes: 256 }), code('too_large'))
    await assert.rejects(postSidecar(url + '/slow', request(), { timeoutMs: 30 }), code('timeout'))
    const controller = new AbortController()
    const pending = postSidecar(url + '/slow', request(), { signal: controller.signal })
    controller.abort()
    await assert.rejects(pending, code('cancelled'))
    await assert.rejects(postSidecar('http://example.com', request()), code('invalid'))
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
