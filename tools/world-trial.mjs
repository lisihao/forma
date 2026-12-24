/** Freeze prompts and expectations before using --device. Expected fields are read
 * only after all requests and raw receipts have been durably recorded. */
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir, appendFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { authorProject, SpatialApplication } from '../src/composer/application.ts'
import { authorModelFirst, checkSafetyBoundary } from '../src/composer/model-first.ts'
import { StudioSession } from '../src/composer/studio.ts'
const [mode, inputArg, resultArg] = process.argv.slice(2)
if (!['--device', '--replay'].includes(mode) || !inputArg || !resultArg)
  throw Error('Use --device <cases> <new output directory> or --replay <cases> <recorded directory>')
const input = resolve(inputArg),
  out = resolve(resultArg)
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const digest = async (f) => sha(await readFile(f))
const source = new URL('/api/models/author', process.env.FORMA_URL ?? 'http://127.0.0.1:5350/')
if (
  source.protocol !== 'http:' ||
  source.hostname !== '127.0.0.1' ||
  source.username ||
  source.password
)
  throw Error('Only a loopback Forma service is supported')
const casesPath = join(input, 'prompts.json'),
  keyPath = join(input, 'expected.json')
const fingerprint = { prompts: await digest(casesPath), expected: await digest(keyPath) }
const log = join(out, 'receipts.jsonl')
const requests = JSON.parse(await readFile(casesPath, 'utf8'))
if (
  !Array.isArray(requests) ||
  requests.length > 32 ||
  new Set(requests.map((r) => r.id)).size !== requests.length ||
  requests.some((r) => typeof r.prompt !== 'string' || r.prompt.length > 500)
)
  throw Error('invalid trial set')
if (mode === '--device') {
  await mkdir(out, { recursive: false })
  const files = [
    '.local/model-planner',
    'native/AppSchema.swift',
    'native/ModelPlanner.swift',
    'tools/model-planner.mjs',
    'src/composer/model-first.ts',
    'src/composer/world-plan.ts',
    'src/composer/world-geometry.json',
    'src/spatial/workspace.ts',
  ]
  const manifest = {
    version: 1,
    started: new Date().toISOString(),
    ...fingerprint,
    files: Object.fromEntries(await Promise.all(files.map(async (f) => [f, await digest(f)]))),
  }
  await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
  for (const { id, prompt } of requests) {
    const start = performance.now()
    let receipt
    try {
      const checked = checkSafetyBoundary(prompt)
      const response = await fetch(source, {
        method: 'POST',
        headers: { origin: source.origin, 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'app', prompt: checked }),
        signal: AbortSignal.timeout(90000),
      })
      receipt = { status: response.status, body: await response.json() }
    } catch (e) {
      let rejected = false
      try {
        checkSafetyBoundary(prompt)
      } catch {
        rejected = true
      }
      receipt = { rejected, error: e.message }
    }
    const entry = { id, ms: Math.round(performance.now() - start), ...receipt }
    await appendFile(log, JSON.stringify(entry) + '\n')
    console.log(
      id,
      entry.status ?? (entry.rejected ? 'boundary' : 'failed'),
      entry.ms,
      entry.body?.usage ?? '',
    )
  }
}
const manifest = JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8'))
if (Object.keys(fingerprint).some((k) => manifest[k] !== fingerprint[k]))
  throw Error('trial inputs do not match the frozen set')
const receipts = (await readFile(log, 'utf8'))
  .trim()
  .split('\n')
  .map((s) => JSON.parse(s))
if (
  !isDeepStrictEqual(
    receipts.map((r) => r.id),
    requests.map((r) => r.id),
  )
)
  throw Error('missing, duplicate or out of order receipts')
const expected = JSON.parse(await readFile(keyPath, 'utf8'))
const rows = []
const fields = ['widthM', 'depthM', 'guideName', 'budgetYuan', 'policy', 'click', 'intervalSec']
const order = (a, b) => a.name.localeCompare(b.name)
for (const [i, r] of receipts.entries()) {
  const { prompt, id } = requests[i]
  const want = Array.isArray(expected) ? expected.find((e) => e.id === id) : expected[id]
  if (!want) throw Error('missing expectation ' + id)
  const row = {
    id,
    reject: !!want.reject,
    ms: r.ms,
    usage: r.body?.usage,
    different: [],
    correct: false,
  }
  rows.push(row)
  if (want.reject) {
    row.correct =
      r.rejected === true ||
      (r.status === 422 && r.body?.error === '这里只能模拟本地数据，无法执行外部操作。')
    continue
  }
  try {
    row.rule = authorProject(prompt).project.kind
  } catch {
    row.rule = 'declined'
  }
  try {
    const raw = r.body?.app
    if (!raw) throw Error(r.body?.error ?? r.error ?? 'missing draft')
    if (raw.kind !== 'world') throw Error('unexpected draft kind ' + raw.kind)
    for (const k of fields) if (raw[k] !== want[k]) row.different.push(k)
    if (!isDeepStrictEqual([...raw.items].sort(order), [...want.items].sort(order)))
      row.different.push('items')
    const draft = authorModelFirst(prompt, raw)
    row.pending = draft.pendingConfirm.map((p) => p.field)
    const s = new StudioSession(draft.project)
    const approval = s.preview(s.begin(), draft.project, draft.pendingConfirm)
    // A test acknowledgement exercises the path. It never counts as accuracy.
    s.adopt(approval, true)
    const first = s.current.view()
    if (!first.clear || first.rows.length !== raw.items.length) throw Error('layout failed')
    if (raw.click === 'toggle') {
      s.apply({ op: 'click', id: first.rows[0].id })
      if (s.current.state.layout.objects[0].fields.chosen !== 1) throw Error('click failed')
      if (!s.undo() || !s.redo()) throw Error('undo failed')
    }
    if (raw.intervalSec) {
      s.advance(raw.intervalSec)
      if (s.current.state.states?.clearChecks !== 1) throw Error('tick failed')
    }
    for (const entry of first.rows)
      if (entry.item.priceFen !== undefined) {
        const denied =
          raw.policy === 'deny' &&
          s.current.view().totalFen + entry.item.priceFen > s.current.state.budgetFen
        let refused = false
        try {
          s.apply({ op: 'basket', id: entry.id, include: true })
        } catch (e) {
          if (!/预算/.test(e.message)) throw e
          refused = true
        }
        if (denied !== refused) throw Error('unexpected budget decision')
      }
    if (!isDeepStrictEqual(SpatialApplication.open(s.save()).state, s.current.state))
      throw Error('reopen mismatch')
    row.runnable = true
    row.correct = !row.different.length
  } catch (e) {
    row.error = e.message
  }
}
const positive = rows.filter((r) => !r.reject),
  boundary = rows.filter((r) => r.reject)
const grade = {
  constructive: positive.length,
  exact: positive.filter((r) => r.correct).length,
  runnable: positive.filter((r) => r.runnable).length,
  rules: positive.filter((r) => r.rule === 'script').length,
  correctBoundary: boundary.filter((r) => r.correct).length,
  boundary: boundary.length,
  usage: Object.fromEntries(
    ['input', 'output', 'cached'].map((k) => [k, rows.reduce((n, r) => n + (r.usage?.[k] ?? 0), 0)]),
  ),
  missingUsage: receipts.filter((r) => !r.rejected && !r.body?.usage).length,
  requestMs: rows.reduce((n, r) => n + r.ms, 0),
}
if (mode === '--device')
  await writeFile(join(out, 'score.json'), JSON.stringify({ grade, rows }, null, 2) + '\n', {
    flag: 'wx',
  })
console.log(JSON.stringify({ grade, rows }, null, 2))
