/** Frozen semantic routing test. The model sees the request and menu only. */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { validateModelInput, validateModelResult } from './model-planner.mjs'
import { goalOptions, goalRequest } from '../src/composer/goal-choice.ts'
const output = process.argv[2]
if (!output || !process.argv.includes('--device'))
  throw Error('node --import tsx tools/goal-trial.mjs <新目录> --device')
const path = 'examples/spatial-trial/questions/goals.json'
const cases = JSON.parse(readFileSync(path, 'utf8'))
const planner = '.local/model-planner'
const hash = (f) => createHash('sha256').update(readFileSync(f)).digest('hex')
if (
  !Array.isArray(cases) ||
  cases.length !== 12 ||
  hash(path) !== 'e7bc0f28b623da0d9cf7c6817d5b26f299c27590c3c4e0e148f896d5ca39d033'
)
  throw Error('题目与封存记录不符')
mkdirSync(output, { recursive: false })
const receipt = (key, row) =>
  writeFileSync(join(output, key + '.json'), JSON.stringify(row, null, 2) + '\n', { flag: 'wx' })
receipt('manifest', {
  createdUTC: new Date().toISOString(),
  questions: hash(path),
  author: hash(planner),
  adapter: hash('tools/model-planner.mjs'),
  options: hash('src/composer/goal-choice.ts'),
  runner: hash(import.meta.filename),
})
for (const task of cases) {
  const { prompt, id, labels, expected } = task
  if (!/^G[0-9]{2}$/.test(id) || !Array.isArray(labels) || labels.length !== 2)
    throw Error('unexpected question')
  const controls = { a: { label: labels[0], unit: '1' }, b: { label: labels[1], unit: '1' } }
  const options = goalOptions(controls, '1')
  const row = { id, expected }
  try {
    const input = validateModelInput(goalRequest(controls, '1', prompt))
    row.input = input
    const t0 = performance.now()
    const result = spawnSync(planner, [], {
      input: JSON.stringify(input),
      encoding: 'utf8',
      timeout: 90000,
      maxBuffer: 65536,
    })
    row.ms = Math.round(performance.now() - t0)
    if (result.error) throw result.error
    if (result.status !== 0) throw Error('local author exit ' + result.status)
    row.raw = JSON.parse(result.stdout)
    const parsed = validateModelResult(row.raw, input)
    if (parsed.error === '无法确定目标，请补充说明。') row.answer = 'unknown'
    else if (parsed.error) row.error = parsed.error
    else row.answer = options.find((o) => o.id === parsed.choose?.id)?.key
  } catch (e) {
    row.error = e.message
  }
  row.success = row.answer === expected
  receipt(id, row)
  console.log(
    id,
    expected,
    row.answer ?? row.error,
    row.ms,
    row.raw?.usage?.input,
    row.raw?.usage?.output,
  )
}
