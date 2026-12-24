/** Paired trial driver. Use npm run compare:field -- <new output folder>.
 * Reads fixed tasks up front, never calls a model or writes app state. */
import { chromium } from 'playwright-core'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { strict as assert } from 'node:assert'
import { cpus, release, platform } from 'node:os'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { studyTasks, scoreStudy, summarizeStudy } from '../src/field/study.ts'
import { solveStack } from '../src/spatial/stack-solver.ts'
import { stackMove, checkStack } from '../src/spatial/stacks.ts'
const args = process.argv.slice(2),
  file = args.includes('--file'),
  pilot = args.includes('--pilot')
const out = args.find((s) => !s.startsWith('--'))
if (!out) throw Error('请指定新的结果目录')
const target = file
  ? pathToFileURL(resolve('deliverables/Forma/Forma-Field.html'))
  : new URL('field.html', process.env.FORMA_URL ?? 'http://127.0.0.1:5350/')
if (
  !file &&
  (target.hostname !== '127.0.0.1' || target.username || target.password || target.protocol !== 'http:')
)
  throw Error('仅可在本机比较')
await mkdir(out, { recursive: false })
const dump = (f, value) =>
  writeFile(join(out, f), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
const a = studyTasks(0).slice(0, 3)
const paths = a.map((task) => {
  const answer = solveStack(task.spec)
  assert.equal(answer.status, 'solved')
  assert.equal(answer.steps.length, task.minimum)
  return answer.steps
})
function routeFor(task) {
  const path = paths[task.pair - 1]
  if (task.variant === 'A') return path
  return path.map((step) => ({
    id: task.spec.items[a[task.pair - 1].spec.items.findIndex((r) => r.id === step.id)].id,
    dest: step.dest === -1 ? -1 : task.spec.slots.length - 1 - step.dest,
  }))
}
function checkedPlan(task) {
  const steps = routeFor(task)
  const bound = task.spec
  let state = bound
  const full = bound.slots.findIndex(
    (slot) => slot.length === bound.plan.tiers && !slot.includes(steps[0].id),
  )
  assert.ok(full >= 0)
  assert.throws(() => stackMove(state, steps[0].id, full))
  for (const step of steps) state = stackMove(state, step.id, step.dest)
  assert.ok(checkStack(state).complete)
  return { task, steps, full }
}
const jobs = (pilot ? [0] : [0, 1, 2, 3]).flatMap((group) =>
  (group % 2 ? ['recovery', 'direct'] : ['direct', 'recovery']).map((condition) => ({
    group,
    condition,
    tasks: studyTasks(group).map(checkedPlan),
  })),
)
const viewport = { width: 1440, height: 900 }
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const start = new Date().toISOString()
const environment = {
  createdUTC: start,
  chrome: browser.version(),
  mode: file ? 'file' : 'server',
  headless: true,
  viewport,
  deviceScaleFactor: 1,
  system: [platform(), release(), cpus()[0].model],
  version: 1,
}
const files = [
  'docs/field-protocol.md',
  'docs/field-automation.md',
  'examples/field/brief.json',
  'tools/field-compare.mjs',
  'src/field/study.ts',
  'src/field/trial-controller.ts',
  'src/spatial/stacks.ts',
  'src/spatial/stack-solver.ts',
]
const inputs = Object.fromEntries(
  await Promise.all(files.map(async (f) => [f, hash(await readFile(f))])),
)
const groupRecords = { direct: [], recovery: [] }
const deliveryFiles = new Map()
try {
  await dump('settings.json', {
    ...environment,
    inputs,
    pilot,
    order: jobs.map((j) => [j.group, j.condition]),
  })
  for (const { group, condition, tasks } of jobs) {
    const c = await browser.newContext({
      viewport,
      deviceScaleFactor: 1,
      locale: 'zh-CN',
      offline: file,
    })
    const p = await c.newPage()
    const errors = [],
      pending = []
    p.setDefaultTimeout(8000)
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text().slice(0, 400))
    })
    p.on('request', (r) => {
      const u = new URL(r.url())
      if (
        u.protocol.startsWith('http') &&
        (file || u.origin !== target.origin || u.pathname.startsWith('/api/'))
      )
        errors.push('unexpected request ' + u.pathname)
    })
    p.on('response', (r) => {
      const u = new URL(r.url())
      if (
        ['stylesheet', 'script', 'document'].includes(r.request().resourceType()) &&
        (u.protocol === 'file:' || u.origin === target.origin)
      ) {
        const name = file ? 'Forma-Field.html' : u.pathname
        pending.push(
          r
            .body()
            .then((buf) => {
              const sha = hash(buf)
              if (deliveryFiles.has(name) && deliveryFiles.get(name) !== sha)
                errors.push('Build changed during comparison')
              else deliveryFiles.set(name, sha)
            })
            .catch((e) => errors.push('No asset receipt: ' + name + ' ' + e.message.slice(0, 180))),
        )
      }
    })
    const stem = condition + '-' + group
    try {
      const url = new URL(target)
      url.search = 'fresh&diagnostics&study&automation&group=' + group
      await p.goto(url.href, { waitUntil: 'load' })
      await Promise.all(pending)
      await p.evaluate(() => document.fonts.ready)
      await p.locator('#sheet[open]').waitFor()
      const button = (label) => p.getByRole('button', { name: label, exact: true })
      for (const [{ task, steps, full }, index] of tasks.map((t, i) => [t, i])) {
        await button(index === 0 ? '同意并开始' : '开始下一项').click()
        const actual = await p.evaluate(() => ({
          id: window.__field.task.id,
          mode: window.__field.mode,
          phase: window.__field.phase,
        }))
        assert.deepEqual(actual, { id: task.id, mode: task.mode, phase: 'running' })
        const to = (slot) =>
          p.locator(
            (task.mode === '3d' ? '.dock-label' : '.flat-plan__header') + '[data-slot="' + slot + '"]',
          )
        for (const [i, step] of steps.entries()) {
          const from = p.locator('#manifest [data-cargo="' + step.id + '"]')
          await from.click()
          if (!i && condition === 'recovery') {
            const before = await p.evaluate(() => window.__field.revision)
            await to(full).click()
            assert.equal(await p.evaluate(() => window.__field.revision), before)
            assert.match(await p.locator('#toast').innerText(), /已满/)
          }
          await to(step.dest).click()
        }
        await p.locator('#submit').click()
        await p.locator('#sheet[open]').waitFor()
        const count = await p.evaluate(() => window.__field.record.trials.length)
        assert.equal(count, index + 1)
      }
      const dl = p.waitForEvent('download')
      await button('导出操作记录').click()
      const download = await dl
      await download.saveAs(join(out, stem + '.json'))
      const record = JSON.parse(await readFile(join(out, stem + '.json'), 'utf8'))
      const score = scoreStudy(record)
      assert.equal(record.participant, 'automation')
      assert.equal(record.group, group)
      assert.equal(score.rows.length, 6)
      for (const row of score.rows) {
        assert.equal(row.outcome, 'passed')
        assert.equal(row.interrupted, false)
        assert.equal(row.moves, a[row.pair - 1].minimum)
        assert.equal(row.invalid, Number(condition === 'recovery'))
        assert.equal(row.selections, row.moves)
        assert.equal(row.submits, 1)
      }
      await Promise.all(pending)
      assert.deepEqual(errors, [])
      await dump(stem + '-score.json', score)
      groupRecords[condition].push(record)
      console.log(stem, 'verified', score.rows.map((r) => r.elapsedMs).join('/'))
    } catch (error) {
      await p.screenshot({ path: join(out, stem + '-failed.jpg'), quality: 92 }).catch(() => {})
      await dump(stem + '-failure.json', {
        error: String(error),
        errors,
        record: await p.evaluate(() => window.__field?.record).catch(() => null),
      })
      throw error
    } finally {
      await c.close()
    }
  }
  await dump('build.json', Object.fromEntries(deliveryFiles))
  const data = Object.entries(groupRecords).map(([condition, records]) => {
    const sessions = records.map(scoreStudy)
    const total = summarizeStudy(records).automation
    const metrics = ['2d', '3d'].map((mode) => {
      const rows = sessions.flatMap((s) => s.rows).filter((r) => r.mode === mode)
      const ms = rows.map((r) => r.elapsedMs).sort((a, b) => a - b)
      const sum = (key) => rows.reduce((count, r) => count + r[key], 0)
      return {
        mode,
        n: rows.length,
        success: rows.filter((r) => r.outcome === 'passed').length,
        ms: sum('elapsedMs'),
        medianMs: (ms[Math.floor((ms.length - 1) / 2)] + ms[Math.floor(ms.length / 2)]) / 2,
        moves: sum('moves'),
        selections: sum('selections'),
        invalid: sum('invalid'),
        submits: sum('submits'),
        undos: sum('undos'),
        redos: sum('redos'),
        overheadMoves: sum('extra'),
        observations: sum('observations'),
        inferenceRequests: 0,
      }
    })
    return { condition, metrics, total, sessions }
  })
  await dump('summary.json', { environment, inputs, assets: Object.fromEntries(deliveryFiles), data })
  console.log(
    'COMPLETE',
    data.map((c) => [c.condition, c.metrics.map((m) => m.medianMs)]),
  )
} finally {
  await browser.close()
}
