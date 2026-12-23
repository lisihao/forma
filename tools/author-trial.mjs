/** Run only explicit, local, synthetic briefs. The model never receives the
 * answer key. The same raw proposal feeds both reviewed and unreviewed paths. */
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
const sdk = resolve(process.env.FORMA_SDK || '.')
const save = resolve(process.env.FORMA_TRIAL || 'test-results/studio/requests')
const url = new URL('/api/models/author', process.env.FORMA_URL || 'http://127.0.0.1:5350/')
if (url.hostname !== '127.0.0.1' || url.protocol !== 'http:' || url.username || url.password)
  throw Error('loopback only')
const api = await import(pathToFileURL(join(sdk, 'dist/composer.mjs')).href)
const digest = (f) => createHash('sha256').update(f).digest('hex')
const device = process.argv.includes('--device')
const sample = await readFile(process.argv[2] || 'examples/studio-trial/cases.json')
const cases = JSON.parse(sample.toString('utf8'))
if (
  !Array.isArray(cases) ||
  cases.length > 32 ||
  !cases.length ||
  new Set(cases.map((x) => x.id)).size !== cases.length ||
  cases.some(
    (x) =>
      !/^[a-zA-Z]\d{1,3}$/.test(x.id) ||
      typeof x.request !== 'string' ||
      x.request.length > 500 ||
      Object.keys(x).some((k) => !['id', 'request'].includes(k)),
  )
)
  throw Error('Invalid trial inputs')
await mkdir(save, { recursive: true })
const log = []
const msg = (e) => (e instanceof Error ? e.message : 'Unknown error')
function run(build) {
  const t = performance.now()
  try {
    const r = build()
    const app = new api.SpatialApplication(r.project)
    return {
      project: app.project,
      reading: app.reading ?? null,
      solution: app.result ?? null,
      corrections: r.corrections ?? [],
      elapsed: performance.now() - t,
    }
  } catch (e) {
    return { error: msg(e), elapsed: performance.now() - t }
  }
}
for (const { id, request } of cases) {
  const row = { id, request, rule: run(() => api.authorProject(request)) }
  if (device) {
    try {
      const mode = api.modeFor(request)
      const t = performance.now()
      const response = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        headers: { origin: url.origin, 'content-type': 'application/json' },
        body: JSON.stringify({ mode, prompt: request }),
        signal: AbortSignal.timeout(96000),
      })
      const data = await response.json()
      row.device = {
        mode,
        status: response.status,
        ms: performance.now() - t,
        usage: data.usage ?? null,
        raw: data[mode],
        error: data.error,
      }
      if (!response.ok || !data[mode]) throw Error(data.error || 'Invalid local response')
      const draft = data[mode]
      // Read-only comparisons: a lane extractor without the host provides no limit.
      row.raw = run(() => ({
        project:
          mode === 'lanes'
            ? {
                kind: mode,
                plan: {
                  title: draft.title,
                  lanes: draft.lanes,
                  items: draft.names.map((name) => ({ name, lane: 0 })),
                },
              }
            : { kind: mode, plan: draft },
      }))
      row.reviewed = run(() => api.authorProject(request, draft))
    } catch (e) {
      row.reviewed = { error: msg(e) }
    }
  }
  log.push(row)
  await writeFile(
    join(save, 'trial.json'),
    JSON.stringify({ format: 1, inputs: digest(sample), rows: log }, null, 2),
  )
  console.log(
    id,
    row.rule.error ? 'rule declined' : 'rule draft',
    row.device?.status ?? 'no call',
    row.reviewed?.error || '',
  )
}
