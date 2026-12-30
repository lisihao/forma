import type { IncomingMessage, ServerResponse } from 'node:http'
import { createCapabilityDevService } from './service'
import type { JobSnapshot } from './contract'

export type CapabilityJobSnapshot = Pick<JobSnapshot, 'jobId' | 'status'>

/** Minimal synchronous service boundary. Jobs themselves run independently. */
export type CapabilityDevHttpService = {
  submit(raw: unknown): CapabilityJobSnapshot
  get(id: string): CapabilityJobSnapshot | undefined
  cancel(id: string): CapabilityJobSnapshot | undefined
  candidate(id: string): unknown | undefined
  status?(): Promise<unknown>
  draft?(raw: unknown, signal?: AbortSignal): Promise<unknown>
}

type Next = (error?: unknown) => void
const root = '/api/capability-dev'
const prefix = `${root}/jobs`
const bodyLimit = 256 * 1024
const jobId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function allowedRequest(req: IncomingMessage): boolean {
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '')) return false
  const host = req.headers.host
  if (typeof host !== 'string' || !/^(?:localhost|127\.0\.0\.1|\[::1\]):\d+$/i.test(host)) return false
  if (Number(host.slice(host.lastIndexOf(':') + 1)) !== req.socket.localPort) return false
  const site = req.headers['sec-fetch-site']
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return false
  const origin = req.headers.origin
  if (origin !== undefined && origin !== `http://${host}`) return false
  return req.method !== 'POST' || origin === `http://${host}`
}

function send(res: ServerResponse, status: number, body: unknown): void {
  if (res.destroyed || res.writableEnded) return
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(JSON.stringify(body))
}

class RequestError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string) {
    super(code)
    this.status = status
    this.code = code
  }
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] ?? ''))
    throw new RequestError(415, 'unsupported_media_type')
  const chunks: Buffer[] = []
  let size = 0
  let tooLarge = false
  // Continue draining a large body so the response can be delivered without
  // keeping attacker-controlled data in memory.
  for await (const chunk of req) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += data.byteLength
    if (size > bodyLimit) tooLarge = true
    if (!tooLarge) chunks.push(data)
  }
  if (tooLarge) throw new RequestError(413, 'request_too_large')
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
  } catch {
    throw new RequestError(400, 'invalid_json')
  }
}

/** Connect/Vite middleware. Mount only on a local HTTP server. */
export function capabilityDevMiddleware(
  service: CapabilityDevHttpService = createCapabilityDevService(),
) {
  return (req: IncomingMessage, res: ServerResponse, next: Next): void => {
    const path = req.url?.split('?')[0] ?? ''
    if (path !== root && !path.startsWith(root + '/')) return next()
    void (async () => {
      if (!allowedRequest(req)) throw new RequestError(403, 'forbidden')
      if (path === `${root}/status`) {
        if (req.method !== 'GET') throw new RequestError(405, 'method_not_allowed')
        if (!service.status) throw new RequestError(404, 'not_found')
        return send(res, 200, await service.status())
      }
      if (path === `${root}/draft`) {
        if (req.method !== 'POST') throw new RequestError(405, 'method_not_allowed')
        if (!service.draft) throw new RequestError(404, 'not_found')
        const raw = await readJson(req)
        const controller = new AbortController()
        res.once('close', () => {
          if (!res.writableEnded) controller.abort()
        })
        try {
          return send(res, 200, await service.draft(raw, controller.signal))
        } catch {
          throw new RequestError(400, 'invalid_draft_request')
        }
      }
      if (path === prefix) {
        if (req.method !== 'POST') throw new RequestError(405, 'method_not_allowed')
        const raw = await readJson(req)
        try {
          return send(res, 202, service.submit(raw))
        } catch (error) {
          if (error instanceof Error && 'status' in error && error.status === 429)
            throw new RequestError(429, 'job_capacity_reached')
          throw new RequestError(400, 'invalid_request')
        }
      }
      if (!path.startsWith(prefix + '/')) throw new RequestError(404, 'not_found')
      const parts = path.slice(prefix.length + 1).split('/')
      if (
        parts.length > 2 ||
        !jobId.test(parts[0]) ||
        (parts[1] && !['cancel', 'candidate'].includes(parts[1])) ||
        (parts.length === 2 && !parts[1])
      )
        throw new RequestError(404, 'not_found')
      const [id, action] = parts
      if (req.method !== (action === 'cancel' ? 'POST' : 'GET'))
        throw new RequestError(405, 'method_not_allowed')
      const job = action === 'cancel' ? service.cancel(id) : service.get(id)
      if (!job) throw new RequestError(404, 'not_found')
      if (action !== 'candidate') return send(res, 200, job)
      if (job.status === 'cancelled' || job.status === 'expired')
        throw new RequestError(410, 'job_unavailable')
      if (job.status !== 'ready') throw new RequestError(409, 'candidate_not_ready')
      const candidate = service.candidate(id)
      if (candidate === undefined) throw new RequestError(409, 'candidate_not_ready')
      return send(res, 200, candidate)
    })().catch((error: unknown) => {
      if (error instanceof RequestError) send(res, error.status, { error: error.code })
      else send(res, 500, { error: 'internal_error' })
    })
  }
}
