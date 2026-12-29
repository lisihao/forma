/** Local acceptance only. No credentials, provider, external asset or application patch. */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { register } from 'tsx/esm/api'

register()
const { createCapabilityDevService } = await import('./capability-dev/service.ts')
const { capabilityDevMiddleware } = await import('./capability-dev/middleware.ts')
const { demoProjection, demoReplay } = await import('./capability-dev/fixtures.ts')
const { capabilityPackageSchema } = await import('./capability-dev/contract.ts')
const { reverifyPackage } = await import('./capability-dev/verifier.ts')
const { createCapabilityDevClient, evaluateCandidateAdoption } =
  await import('../src/habitat/capability-dev-client.ts')
const { publicHub } = await import('./world-compiler.ts')
const { assembleAssets } = await import('../src/world-ir/compiler.ts')
const { parseWorldIR } = await import('../src/world-ir/ir.ts')
const { openHabitat } = await import('../src/composer/habitat-session.ts')
const { readHabitat } = await import('../src/composer/habitat.ts')
const { roomRegistry, runHomeAction } = await import('../src/habitat/home-runtime.ts')

const world = JSON.parse(
  await readFile(new URL('../examples/habitat/co-built-home.world.json', import.meta.url), 'utf8'),
)
const { session } = openHabitat((await assembleAssets(parseWorldIR(world), publicHub)).spec)
function project() {
  const view = readHabitat(session.current)
  const registry = roomRegistry(view)
  const rows = registry.snapshot().entities
  const publicRow = ({ id, kind, labels, state, relations }) => ({
    id,
    kind,
    label: labels.zh,
    state,
    relations,
  })
  const book = rows.find((e) => e.id === 'desk_book')
  return {
    ...demoProjection(),
    worldId: view.spec.meta.id,
    worldRevision: session.revision,
    entityRevision: registry.revision,
    target: { ...publicRow(book), instanceOf: book.instanceOf, generation: 1 },
    entities: rows
      .filter((e) => ['desk_book', 'desk_cup'].includes(e.id))
      .map((e) => ({ ...publicRow(e), capabilities: e.capabilities })),
  }
}

const workspaceRoot = await mkdtemp(join(tmpdir(), 'forma-dev-check-'))
const service = createCapabilityDevService({ workspaceRoot, generator: demoReplay() })
const handler = capabilityDevMiddleware(service)
const server = createServer((req, res) =>
  handler(req, res, () => {
    if (req.url === '/')
      return res
        .writeHead(200, { 'Content-Type': 'text/html' })
        .end('<!doctype html><title>Local capability check</title>')
    res.writeHead(404).end()
  }),
)
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const route = '/api/capability-dev/jobs'
const local = (path, init) =>
  fetch(origin + path, {
    ...init,
    headers: { ...init?.headers, Origin: origin },
  })
const client = createCapabilityDevClient(local)
const trusted = [
  { name: 'new input', input: [25, 5, 10, 6], expectedStatus: 'ok', expectedCost: 21 },
  { name: 'new refusal', input: [20, 5, 10, 6], expectedStatus: 'infeasible' },
]
const report = { workspaceRoot }
const readTests = async (owner, id, round) =>
  JSON.parse(await readFile(join(owner.workspace(id), 'attempt-' + round + '.tests.json'), 'utf8'))

async function running(id) {
  for (;;) {
    const job = await client.get(id)
    assert.ok(['queued', 'running'].includes(job.status), 'Expected an in-flight job')
    if (job.status === 'running' && job.provenance.attempts.initial) return
    await pause(2)
  }
}

// Optional second host runs the same client and re-verification in browser Web Workers.
async function chrome(id, projection) {
  const { build } = await import('esbuild')
  const { chromium } = await import('playwright-core')
  const bundle = await build({
    stdin: {
      contents: `
      export { createCapabilityDevClient } from './src/habitat/capability-dev-client'
      export { reverifyPackage } from './tools/capability-dev/verifier'
    `,
      resolveDir: process.cwd(),
    },
    platform: 'browser',
    bundle: true,
    format: 'iife',
    globalName: 'dev',
    write: false,
  })
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage()
    const workers = []
    page.on('worker', (worker) => workers.push(worker.url()))
    await page.route('**/*', (route) => {
      if (new URL(route.request().url()).origin === origin) return route.continue()
      return route.abort()
    })
    await page.goto(origin)
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    const result = await page.evaluate(
      async ({ id, projection, trusted }) => {
        const client = dev.createCapabilityDevClient()
        const candidate = await client.candidate(id)
        const pkg = await dev.reverifyPackage(candidate.package, trusted)
        return { decision: client.evaluate(candidate, projection), digest: pkg.definition.digest }
      },
      { id, projection, trusted },
    )
    assert.equal(result.decision, 'eligible')
    assert.equal(result.digest, service.candidate(id).package.definition.digest)
    assert.ok(workers.length > 0)
    return { ...result, version: browser.version(), workers: workers.length }
  } finally {
    await browser.close()
  }
}

try {
  const sentinel = 'private-sentinel-58139'
  const sensitive = [
    'apiKey',
    'sharedMemory',
    'earned',
    'wardrobe',
    'capabilityState',
    'privateInputRows',
    'rows',
    'credentials',
  ]
  for (const key of sensitive) {
    const raw = project()
    raw.entities[0].state[key] = key === 'rows' ? [123456, 666666] : sentinel
    const response = await local(route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(raw),
    })
    assert.equal(response.status, 400)
    assert.ok(!(await response.text()).includes(sentinel))
  }
  assert.deepEqual(await readdir(workspaceRoot), [])
  const before = project()
  const job = await client.submit(before)
  assert.equal(job.status, 'queued')
  const id = job.jobId
  await running(id)
  const moved = runHomeAction(session, {
    target: 'desk_cup',
    action: 'move_to_surface',
    params: { surfaceId: 'window_shelf' },
  })
  assert.equal(moved.status, 'ok')
  assert.equal(session.status, 'idle')
  assert.equal(service.get(id).status, 'running')
  let ticks = 0
  const interval = setInterval(() => {
    if (service.get(id).status === 'running' && session.status === 'idle') ticks++
  }, 2)
  try {
    await service.wait(id)
  } finally {
    clearInterval(interval)
  }
  assert.ok(ticks > 0)
  const ready = await client.get(id)
  assert.equal(ready.status, 'ready')
  const candidate = await client.candidate(id)
  const first = await readTests(service, id, 0)
  const second = await readTests(service, id, 1)
  assert.equal(first.passed, false)
  assert.equal(first.cases.find((c) => c.expectedStatus === 'infeasible').actualStatus, 'ok')
  assert.equal(second.passed, true)
  const retained = (r) =>
    r.cases.map(({ name, input, expectedStatus, expectedCost }) => ({
      name,
      input,
      expectedStatus,
      expectedCost,
    }))
  assert.deepEqual(retained(first), retained(second))
  const pkg = await reverifyPackage(candidate.package, trusted)
  assert.equal(pkg.verification.provenance.source, 'fixed_replay')
  assert.equal(pkg.verification.provenance.usage.calls, 0)
  assert.equal(pkg.verification.provenance.attempts.repairs, 1)
  const packagePath = join(workspaceRoot, 'capped-total.capability.json')
  await writeFile(packagePath, JSON.stringify(pkg, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  await capabilityPackageSchema.parseAsync(JSON.parse(await readFile(packagePath, 'utf8')))
  const latest = project()
  assert.ok(latest.worldRevision > before.worldRevision)
  assert.equal(
    latest.entities.find((e) => e.id === 'desk_cup').relations.find((r) => r.kind === 'on').targetId,
    'window_shelf',
  )
  assert.equal(evaluateCandidateAdoption(candidate, latest), 'eligible')
  for (const target of [
    null,
    { ...latest.target, generation: 2 },
    { ...latest.target, instanceOf: 'asset://another/book@1' },
  ])
    assert.equal(evaluateCandidateAdoption(candidate, { ...latest, target }), 'stale_target')
  const { definition: d, verification: v } = pkg
  const installed = {
    id: d.id,
    version: d.version,
    digest: d.digest,
    targetId: latest.target.id,
    targetGeneration: 1,
    verbs: d.verbs,
  }
  assert.equal(
    evaluateCandidateAdoption(candidate, { ...latest, installedCapabilities: [installed] }),
    'already_installed',
  )
  assert.equal(
    evaluateCandidateAdoption(candidate, { ...latest, capturedAt: candidate.expiresAt }),
    'expired',
  )
  assert.equal(session.revision, latest.worldRevision)
  report.repaired = {
    packagePath,
    digest: d.digest,
    cases: v.cases.length,
    measuredLimits: v.measuredLimits,
    provenance: v.provenance,
  }
  report.room = {
    ticks,
    cupOn: 'window_shelf',
    revision: latest.worldRevision,
    eligible: true,
    staleTargetsRejected: 3,
  }
  if (process.argv.includes('--browser')) report.browser = await chrome(id, latest)

  const saved = session.save()
  const other = await client.submit(latest)
  await running(other.jobId)
  const stopped = await client.cancel(other.jobId)
  assert.equal(stopped.status, 'cancelled')
  assert.equal((await service.wait(other.jobId)).status, 'cancelled')
  assert.equal((await local(route + '/' + other.jobId + '/candidate')).status, 410)
  assert.equal(service.candidate(other.jobId), undefined)

  // Hold a successful HTTP reply until after cancellation to exercise the actual client race.
  const gate = Promise.withResolvers()
  const fetched = Promise.withResolvers()
  const slow = createCapabilityDevClient(async (url, init) => {
    const response = await local(url, init)
    if (url.endsWith('/candidate')) {
      fetched.resolve()
      await gate.promise
    }
    return response
  })
  const late = slow.candidate(id)
  await fetched.promise
  await slow.cancel(id)
  gate.resolve()
  await assert.rejects(late, /job_cancelled/)
  assert.equal(slow.evaluate(candidate, latest), 'cancelled')
  assert.deepEqual(session.save(), saved)
  report.http = { submitted: true, polled: true, candidate: true, cancelled: true, lateWrites: 0 }

  const broken = createCapabilityDevService({ workspaceRoot, generator: demoReplay(false) })
  const failed = await broken.wait(broken.submit(latest).jobId)
  assert.equal(failed.status, 'failed')
  assert.equal(failed.provenance.attempts.repairs, 2)
  assert.match(failed.gap, /expected infeasible/)
  assert.equal(broken.candidate(failed.jobId), undefined)
  assert.equal((await readTests(broken, failed.jobId, 2)).passed, false)
  report.unrepaired = { gap: failed.gap, attempts: failed.provenance.attempts }

  const forbidden = [sentinel, '[123456,666666]', ...sensitive.map((key) => '"' + key + '"')]
  const scan = (text) => forbidden.forEach((marker) => assert.ok(!text.includes(marker), marker))
  scan(JSON.stringify(candidate))
  let files = 0
  for (const path of await readdir(workspaceRoot, { recursive: true, withFileTypes: true })) {
    if (!path.isFile()) continue
    scan(await readFile(join(path.parentPath, path.name), 'utf8'))
    files++
  }
  report.privacy = { rejected: sensitive.length, filesScanned: files, leaks: 0 }
  console.log(JSON.stringify(report, null, 2))
} finally {
  server.close()
  await once(server, 'close')
}
