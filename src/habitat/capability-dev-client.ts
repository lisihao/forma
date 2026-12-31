import {
  candidateSchema,
  developmentTaskSchema,
  jobSnapshotSchema,
  worldProjectionSchema,
  type Candidate,
  type DevelopmentTask,
  type JobSnapshot,
  type ProvenanceAccounting,
  type WorldProjection,
} from '../../tools/capability-dev/contract'

export type CandidateAdoption =
  'eligible' | 'stale_target' | 'already_installed' | 'cancelled' | 'expired' | 'unverified'

export type CapabilityDevProviderInfo = {
  id: string
  title: string
  mode: string
  model?: string
  available: boolean
  external?: boolean
  estimatedCostUsd: number | null
  note?: string
  reason?: string
}

export type CapabilityDevStatus = {
  available: boolean
  mode: string
  providers: CapabilityDevProviderInfo[]
}

export type DraftBrief = {
  titleZh: string
  titleEn: string
  summary: string
  verbs: string[]
  metricZh: string
  metricEn: string
  inputFormat: string
  okName: string
  okInput: number[]
  okExpected: number
  failName: string
  failInput: number[]
  failStatus: 'infeasible' | 'invalid_input' | 'missing_data'
}

export type DraftResponse = {
  brief: DraftBrief
  provider: string
  model: string
  usage?: { input: number; output: number; cached?: number }
  elapsedMs?: number
  estimatedCostUsd: number
}

/** Freshness and receipt checks only. The host must independently reverify the package in a Worker. */
export function evaluateCandidateAdoption(
  candidate: Candidate,
  latestProjection: WorldProjection,
): CandidateAdoption {
  if (candidate.status === 'cancelled') return 'cancelled'
  if (
    candidate.status === 'expired' ||
    Date.parse(latestProjection.capturedAt) >= Date.parse(candidate.expiresAt)
  )
    return 'expired'
  const target = latestProjection.target
  if (
    candidate.worldId !== latestProjection.worldId ||
    !target ||
    target.id !== candidate.target.id ||
    target.kind !== candidate.target.kind ||
    target.generation !== candidate.target.generation ||
    target.instanceOf !== candidate.target.instanceOf
  )
    return 'stale_target'
  if (
    latestProjection.installedCapabilities.some(
      (item) =>
        item.id === candidate.package.definition.id &&
        item.digest === candidate.package.definition.digest,
    )
  )
    return 'already_installed'
  if (!candidate.package.verification.passed) return 'unverified'
  return 'eligible'
}

const base = '/api/capability-dev'
const root = `${base}/jobs`
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function path(id: string): string {
  if (!uuid.test(id)) throw Error('invalid_job_id')
  return `${root}/${id}`
}

/** The client owns local cancellation state, including in-flight candidate reads. */
export function createCapabilityDevClient(fetcher: typeof fetch = fetch) {
  const terminal = new Map<string, 'cancelled' | 'expired'>()
  const expires = new Map<string, number>()
  function state(id: string): 'cancelled' | 'expired' | undefined {
    const existing = terminal.get(id)
    if (existing) return existing
    const expiry = expires.get(id)
    if (expiry !== undefined && Date.now() >= expiry) {
      terminal.set(id, 'expired')
      return 'expired'
    }
    return undefined
  }
  function remember(snapshot: JobSnapshot): JobSnapshot {
    expires.set(
      snapshot.jobId,
      Math.min(expires.get(snapshot.jobId) ?? Infinity, Date.parse(snapshot.expiresAt)),
    )
    if (snapshot.status === 'cancelled' || snapshot.status === 'expired')
      terminal.set(snapshot.jobId, terminal.get(snapshot.jobId) ?? snapshot.status)
    const current = state(snapshot.jobId)
    return current ? { ...snapshot, status: current } : snapshot
  }
  async function request(url: string, options?: RequestInit): Promise<unknown> {
    const response = await fetcher(url, { credentials: 'same-origin', ...options })
    if (!response.ok) {
      let detail = ''
      try {
        const body = (await response.json()) as { error?: unknown; detail?: unknown }
        if (typeof body.detail === 'string') detail = body.detail
        else if (typeof body.error === 'string') detail = body.error
      } catch {}
      throw Error(
        detail
          ? `capability_dev_http_${response.status}: ${detail}`
          : `capability_dev_http_${response.status}`,
      )
    }
    return response.json()
  }
  const json = (value: unknown): RequestInit => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  })
  function assertLive(id: string) {
    const current = state(id)
    if (current) throw Error(`job_${current}`)
  }
  return {
    async status(signal?: AbortSignal): Promise<CapabilityDevStatus> {
      return (await request(`${base}/status`, { signal })) as CapabilityDevStatus
    },
    async draft(
      payload: { prompt: string; target: { id: string; kind: string; label: string } },
      signal?: AbortSignal,
    ): Promise<DraftResponse> {
      return (await request(`${base}/draft`, { ...json(payload), signal })) as DraftResponse
    },
    async submit(projection: WorldProjection): Promise<JobSnapshot> {
      const safe = worldProjectionSchema.parse(projection)
      return remember(jobSnapshotSchema.parse(await request(root, json(safe))))
    },
    async submitTask(payload: {
      projection: WorldProjection
      task: DevelopmentTask
      provider?: string
      model?: string
      draftAccounting?: ProvenanceAccounting['draft']
      fixedInputCount?: number
    }): Promise<JobSnapshot> {
      const safeProjection = worldProjectionSchema.parse(payload.projection)
      const safeTask = developmentTaskSchema.parse(payload.task)
      return remember(
        jobSnapshotSchema.parse(
          await request(
            root,
            json({
              projection: safeProjection,
              task: safeTask,
              ...(payload.provider ? { provider: payload.provider } : {}),
              ...(payload.fixedInputCount === undefined
                ? {}
                : { fixedInputCount: payload.fixedInputCount }),
              ...(payload.model ? { model: payload.model } : {}),
              ...(payload.draftAccounting ? { draftAccounting: payload.draftAccounting } : {}),
            }),
          ),
        ),
      )
    },
    async get(id: string): Promise<JobSnapshot> {
      const job = jobSnapshotSchema.parse(await request(path(id)))
      if (job.jobId !== id) throw Error('job_id_mismatch')
      return remember(job)
    },
    async cancel(id: string): Promise<JobSnapshot> {
      const url = path(id)
      terminal.set(id, state(id) ?? 'cancelled')
      const job = jobSnapshotSchema.parse(await request(`${url}/cancel`, { method: 'POST' }))
      if (job.jobId !== id) throw Error('job_id_mismatch')
      return remember(job)
    },
    async candidate(id: string): Promise<Candidate> {
      const url = path(id)
      assertLive(id)
      const raw = await request(`${url}/candidate`)
      assertLive(id)
      const value = await candidateSchema.parseAsync(raw)
      if (value.jobId !== id) throw Error('job_id_mismatch')
      expires.set(id, Math.min(expires.get(id) ?? Infinity, Date.parse(value.expiresAt)))
      if (value.status === 'cancelled' || value.status === 'expired') terminal.set(id, value.status)
      assertLive(id)
      return value
    },
    /** Use this entry point for a previously fetched candidate after a local cancellation. */
    evaluate(candidate: Candidate, projection: WorldProjection): CandidateAdoption {
      const current = state(candidate.jobId)
      if (current) return current
      if (Date.now() >= Date.parse(candidate.expiresAt)) {
        terminal.set(candidate.jobId, 'expired')
        return 'expired'
      }
      return evaluateCandidateAdoption(candidate, projection)
    },
  }
}
