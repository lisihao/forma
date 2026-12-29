import assert from 'node:assert/strict'
import { createServer, request, type Server } from 'node:http'
import { once } from 'node:events'
import test from 'node:test'
import {
  capabilityDevMiddleware,
  type CapabilityDevHttpService,
} from '../tools/capability-dev/middleware'

const firstId = 'aa011111-aaaa-4aaa-aaaa-aaaaaaaaaaaa'
const secondId = 'bb011111-bbbb-4bbb-bbbb-bbbbbbbbbbbb'
const thirdId = 'cc011111-cccc-4ccc-cccc-cccccccccccc'

async function start() {
  const jobs = new Map([
    [firstId, { jobId: firstId, status: 'ready' as const }],
    [secondId, { jobId: secondId, status: 'running' as const }],
    [thirdId, { jobId: thirdId, status: 'expired' as const }],
  ])
  const service: CapabilityDevHttpService = {
    submit(raw) {
      if (!raw || typeof raw !== 'object' || !('worldId' in raw)) throw Error('private diagnostic')
      return { jobId: firstId, status: 'queued' }
    },
    get(id) {
      return jobs.get(id)
    },
    cancel(id) {
      const existing = jobs.get(id)
      if (!existing) return undefined
      return { jobId: id, status: 'cancelled' }
    },
    candidate(id) {
      return id === firstId ? { format: 'candidate' } : undefined
    },
  }
  const handler = capabilityDevMiddleware(service)
  const server = createServer((req, res) =>
    handler(req, res, () => {
      res.writeHead(404)
      res.end('unhandled')
    }),
  )
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const port = address.port
  const host = `127.0.0.1:${port}`
  async function send(
    path: string,
    options: {
      method?: string
      origin?: string | null
      host?: string
      site?: string
      contentType?: string | null
      body?: string
    } = {},
  ) {
    const headers: Record<string, string> = { host: options.host ?? host }
    if (options.origin !== null) headers.origin = options.origin ?? `http://${host}`
    if (options.site) headers['sec-fetch-site'] = options.site
    if (options.contentType !== null)
      headers['content-type'] = options.contentType ?? 'application/json'
    return new Promise<{
      status: number
      body: string
      headers: import('node:http').IncomingHttpHeaders
    }>((resolve, reject) => {
      const req = request(
        { host: '127.0.0.1', port, path, method: options.method ?? 'GET', headers },
        (res) => {
          let body = ''
          res.setEncoding('utf8')
          res.on('data', (chunk: string) => {
            body += chunk
          })
          res.on('end', () => resolve({ status: res.statusCode!, body, headers: res.headers }))
        },
      )
      req.on('error', reject)
      req.end(options.body)
    })
  }
  return { server, send }
}

async function stop(server: Server) {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  )
}

test('capability middleware enforces local same-origin, bounded JSON and stable errors', async () => {
  const { server, send } = await start()
  const root = '/api/capability-dev/jobs'
  try {
    const cases = [
      [await send(root, { method: 'POST', body: '{"worldId":"x"}' }), 202, 'queued'],
      [await send(root, { method: 'POST', origin: null, body: '{}' }), 403, 'forbidden'],
      [await send(root, { method: 'POST', origin: 'http://evil.test', body: '{}' }), 403, 'forbidden'],
      [await send(root, { method: 'POST', host: 'evil.test:1234', body: '{}' }), 403, 'forbidden'],
      [await send(root, { method: 'POST', site: 'cross-site', body: '{}' }), 403, 'forbidden'],
      [
        await send(root, { method: 'POST', contentType: 'text/plain', body: '{}' }),
        415,
        'unsupported_media_type',
      ],
      [await send(root, { method: 'POST', body: '{' }), 400, 'invalid_json'],
      [await send(root, { method: 'POST', body: '{}' }), 400, 'invalid_request'],
      [
        await send(root, { method: 'POST', body: 'x'.repeat(256 * 1024 + 1) }),
        413,
        'request_too_large',
      ],
      [await send(root), 405, 'method_not_allowed'],
      [await send(root + '/broken'), 404, 'not_found'],
      [await send(root + '/../../evil'), 404, 'not_found'],
    ] as const
    for (const [result, status, expected] of cases) {
      assert.equal(result.status, status)
      assert.match(result.body, new RegExp(expected))
      assert.equal(result.headers['cache-control'], 'no-store')
      assert.ok(!result.body.includes('private diagnostic'))
    }
  } finally {
    await stop(server)
  }
})

test('capability middleware maps job, cancellation and candidate states', async () => {
  const { server, send } = await start()
  const root = '/api/capability-dev/jobs/'
  try {
    assert.equal((await send(root + firstId)).status, 200)
    assert.deepEqual(JSON.parse((await send(root + firstId + '/candidate')).body), {
      format: 'candidate',
    })
    assert.equal((await send(root + secondId + '/candidate')).status, 409)
    assert.equal((await send(root + thirdId + '/candidate')).status, 410)
    assert.equal((await send(root + secondId + '/cancel', { method: 'POST' })).status, 200)
    assert.equal((await send(root + secondId + '/cancel')).status, 405)
    assert.equal((await send(root + 'dd011111-dddd-4ddd-addd-dddddddddddd')).status, 404)
    assert.equal((await send('/another-path')).body, 'unhandled')
  } finally {
    await stop(server)
  }
})
