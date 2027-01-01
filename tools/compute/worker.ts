import { randomUUID, createHash } from 'node:crypto'
import { z } from 'zod'
import { gpuCaps, handshake, jobId, jobState, pose, type JobInput } from '../../src/compute/contract'
import { exchange, json, secret, validateFile } from './transport'
import { inspectGlb } from '../../src/spatial/embedded-glb'

const session = z.strictObject({ accessToken: secret, ttlSeconds: z.int().positive().max(900) })
const auth = (token: string) => ({ Authorization: 'Bearer ' + token })
// Capability discovery is metadata-only. A one-use pairing code never travels with a job.
export async function pairWorker(base: string, code: string, signal: AbortSignal) {
  const start = Date.now()
  const grant = await json(base, '/v1/session', session, {
    method: 'POST',
    headers: auth(code),
    body: { protocol: handshake },
    signal,
  })
  if (grant.accessToken === code) throw Error('节点没有轮换一次性凭证。')
  const headers = auth(grant.accessToken)
  const expires = start + grant.ttlSeconds * 1000
  const caps = await json(base, '/v1/capabilities', gpuCaps, { headers, signal })
  const revoked = new AbortController()
  const jobs = new Map<string, { path: string; pose: boolean }>()
  const stop = () => {
    if (revoked.signal.aborted) return
    revoked.abort()
    clearTimeout(timer)
    jobs.clear()
    void exchange(base, '/v1/session', { method: 'DELETE', headers, timeout: 2500 }).catch(() => {})
  }
  const timer = setTimeout(stop, Math.max(0, expires - Date.now()))
  timer.unref()
  function active(s: AbortSignal) {
    if (Date.now() >= expires || revoked.signal.aborted) throw Error('节点授权已失效，请重新配对。')
    return AbortSignal.any([s, revoked.signal])
  }
  function release(id: string) {
    const job = jobs.get(id)
    if (!job) return
    jobs.delete(id)
    void exchange(base, job.path, { method: 'DELETE', headers, timeout: 2500 }).catch(() => {})
  }
  return {
    stop,
    release,
    status: () => (expires > Date.now() && !revoked.signal.aborted ? { caps, expires } : undefined),
    async start(input: JobInput, s: AbortSignal) {
      if (!caps.primitives.includes(input.primitive)) throw Error('节点未启用此能力。')
      if (input.input) validateFile(input.input, Math.min(caps.maxInputBytes, 8 * 1024 * 1024))
      const signal = active(s)
      const reply = await json(base, '/v1/jobs', z.strictObject({ id: jobId }), {
        method: 'POST',
        headers,
        signal,
        timeout: 60_000,
        body: input,
      })
      signal.throwIfAborted()
      const id = randomUUID()
      jobs.set(id, { path: '/v1/jobs/' + reply.id, pose: input.method === 'gpu3d.extract_body_pose' })
      return { id }
    },
    async poll(id: string, s: AbortSignal) {
      const job = jobs.get(id)
      if (!job) throw Error('任务已结束，或节点授权已撤销。')
      const signal = active(s)
      const state = await json(base, job.path, jobState, { headers, signal })
      if (state.status === 'running' || state.status === 'queued') return state
      if (state.status !== 'succeeded') {
        release(id)
        return state
      }
      try {
        if ((state.kind === 'pose') !== job.pose) throw Error('结果格式不符合委托。')
        const b = await exchange(base, job.path + '/result', {
          headers,
          signal,
          timeout: 60000,
          max: state.bytes,
        })
        signal.throwIfAborted()
        if (
          !jobs.has(id) ||
          b.length !== state.bytes ||
          createHash('sha256').update(b).digest('hex') !== state.sha256
        )
          throw Error('产物校验失败。')
        if (job.pose) return { ...state, data: pose.parse(JSON.parse(b.toString())) }
        inspectGlb(new Uint8Array(b).buffer)
        return { ...state, data: b.toString('base64') }
      } finally {
        release(id)
      }
    },
  }
}
export type WorkerSession = Awaited<ReturnType<typeof pairWorker>>
