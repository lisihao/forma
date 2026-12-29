import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { compileCapability } from '../tools/capability-dev/compiler'
import type { Candidate, JobSnapshot } from '../tools/capability-dev/contract'
import { demoProjection, demoTask, totalSource } from '../tools/capability-dev/fixtures'
import { verifyCases } from '../tools/capability-dev/verifier'
import {
  createCapabilityDevClient,
  evaluateCandidateAdoption,
} from '../src/habitat/capability-dev-client'

const id = '01234567-89ab-4cde-8fab-0123456789ab'
const future = new Date(Date.now() + 60_000).toISOString()
const past = new Date(Date.now() - 60_000).toISOString()
const bytes = compileCapability(totalSource())
const brief = demoTask()
const digest = createHash('sha256').update(bytes).digest('hex')
const provenance = {
  source: 'local_rule' as const,
  attempts: { initial: 1, repairs: 0, maxRepairs: 2 },
  usage: { calls: 0, inputTokens: 0, outputTokens: 0, unknownUsageCalls: 0 },
  timingsMs: { total: 0, model: 0, build: 0, verify: 0 },
  estimatedCostUsd: 0,
}
const definition = { ...brief.definition, digest }
const result = await verifyCases(definition, bytes, brief.cases)
const candidate = (): Candidate => ({
  jobId: id,
  status: 'ready',
  worldId: 'co-built-home',
  target: {
    id: 'desk_book',
    kind: 'book',
    instanceOf: 'asset://co-built-home/desk-book@1',
    generation: 1,
  },
  expiresAt: future,
  package: {
    format: 'forma.capability-package/1',
    definition,
    artifact: { encoding: 'wasm-base64', wasmBase64: Buffer.from(bytes).toString('base64') },
    verification: {
      format: 'forma.capability-verification/1',
      capabilityId: definition.id,
      version: definition.version,
      digest,
      hostVersion: 'forma.habitat/1 + compute/1',
      testVersion: 'world-capabilities/2',
      ...result,
      counterexample: brief.counterexample,
      provenance,
      verifiedAt: past,
    },
  },
})
const projection = () => ({ ...demoProjection(), capturedAt: past })
const job = (status: JobSnapshot['status']): JobSnapshot => ({
  jobId: id,
  status,
  expiresAt: future,
  provenance,
})
const response = (data: unknown) =>
  new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })

test('adoption keeps unrelated movement and rejects stale, duplicate and terminal cases', () => {
  const p = projection()
  const c = candidate()
  p.worldRevision++
  p.entityRevision++
  p.entities[1].relations[0].targetId = 'window_shelf'
  assert.equal(evaluateCandidateAdoption(c, p), 'eligible')
  for (const replacement of [
    null,
    { ...p.target!, generation: 2 },
    { ...p.target!, instanceOf: 'asset:other' },
    { ...p.target!, kind: 'shelf' },
  ]) {
    assert.equal(evaluateCandidateAdoption(c, { ...p, target: replacement }), 'stale_target')
  }
  assert.equal(evaluateCandidateAdoption(c, { ...p, worldId: 'another' }), 'stale_target')
  p.installedCapabilities.push({
    id: c.package.definition.id,
    version: '1.0.0',
    digest,
    targetId: 'desk_book',
    targetGeneration: 1,
    verbs: ['example'],
  })
  assert.equal(evaluateCandidateAdoption(c, p), 'already_installed')
  assert.equal(evaluateCandidateAdoption({ ...c, status: 'cancelled' }, p), 'cancelled')
  assert.equal(evaluateCandidateAdoption({ ...c, status: 'expired' }, p), 'expired')
  assert.equal(evaluateCandidateAdoption(c, { ...projection(), capturedAt: future }), 'expired')
  c.package.verification.passed = false
  assert.equal(evaluateCandidateAdoption(c, projection()), 'unverified')
})

test('cancel blocks a late candidate response and a previously fetched candidate', async () => {
  let resolveCandidate!: (value: Response) => void
  let requests = 0
  const fetcher: typeof fetch = async (input) => {
    const url = String(input)
    if (url.endsWith('/candidate')) {
      requests++
      if (requests === 1) return response(candidate())
      return new Promise<Response>((resolve) => {
        resolveCandidate = resolve
      })
    }
    if (url.endsWith('/cancel')) return response(job('cancelled'))
    return response(job('ready'))
  }
  const client = createCapabilityDevClient(fetcher)
  const p = projection()
  const first = await client.candidate(id)
  assert.equal(client.evaluate(first, p), 'eligible')
  const pending = client.candidate(id)
  const cancellation = client.cancel(id)
  resolveCandidate(response(candidate()))
  await cancellation
  await assert.rejects(pending, /job_cancelled/)
  assert.equal(client.evaluate(first, p), 'cancelled')
  await assert.rejects(client.candidate(id), /job_cancelled/)
})

test('client validates response identities, expiry and submitted projection', async () => {
  const calls: Array<{ url: string; options?: RequestInit }> = []
  const client = createCapabilityDevClient(async (url, options) => {
    calls.push({ url: String(url), options })
    return response(job('queued'))
  })
  assert.equal((await client.submit(projection())).status, 'queued')
  assert.equal(calls[0].url, '/api/capability-dev/jobs')
  assert.equal(calls[0].options?.method, 'POST')
  assert.deepEqual(JSON.parse(String(calls[0].options?.body)), projection())
  const invalid = { ...projection(), apiKey: 'do-not-send' }
  await assert.rejects(client.submit(invalid))
  assert.equal(calls.length, 1)
  const other = '01234567-89ab-4cde-8fab-0123456789ac'
  await assert.rejects(client.get(other), /job_id_mismatch/)
  await assert.rejects(client.get('bad/path'), /invalid_job_id/)
  const expiredClient = createCapabilityDevClient(async () =>
    response({ ...job('ready'), expiresAt: past }),
  )
  assert.equal((await expiredClient.get(id)).status, 'expired')
  await assert.rejects(expiredClient.candidate(id), /job_expired/)
})

test('candidate returned after expiry is discarded and a later response cannot extend the deadline', async () => {
  let release!: (value: Response) => void
  const client = createCapabilityDevClient(async (input) => {
    if (String(input).endsWith('/candidate'))
      return new Promise<Response>((resolve) => {
        release = resolve
      })
    return response(job('ready'))
  })
  const pending = client.candidate(id)
  release(response({ ...candidate(), expiresAt: past }))
  await assert.rejects(pending, /job_expired/)
  assert.equal((await client.get(id)).status, 'expired')
  assert.equal(client.evaluate(candidate(), projection()), 'expired')
})
