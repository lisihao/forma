/** One immutable receipt per attempt. Run from a checkout with a built SDK.
 * Model calls use only the local Swift adapter and never contain sample rows. */
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { evaluate } from '../examples/spatial-trial/questions/oracle.mjs'
const read = (p) => JSON.parse(readFileSync(p, 'utf8'))
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
const root = resolve(import.meta.dirname, '..')
const questions = join(root, 'examples/spatial-trial/questions')
const sdk = resolve(process.env.FORMA_SDK ?? root)
const load = (file) => import(pathToFileURL(join(sdk, file)).href)
const composer = await load('dist/composer.mjs')
const { inspectExperimentPoint } = await load('dist/models.mjs')
const { validateModelInput, validateModelResult } = await load('tools/model-planner.mjs')
const modelPath = resolve(process.env.FORMA_MODEL_PLANNER ?? join(root, '.local/model-planner'))
const modes = ['full', 'objective', 'framework']
const output = process.argv[2]
if (!output) throw Error('传入一个不存在的输出目录。可用 --replay <首次输出目录> 离线复核')
const replay = process.argv.includes('--replay')
  ? resolve(process.argv[process.argv.indexOf('--replay') + 1])
  : undefined
if (!replay && !process.argv.includes('--device')) throw Error('选择 --device 或 --replay')
mkdirSync(output, { recursive: false })
const store = (file, data) =>
  writeFileSync(join(output, file), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
const formatUnit = (u) => (u === 'scalar' ? '1' : u)
const map = (o, fn) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fn(v, k)]))
const primary = (id) => id === 'A' || id === 'B'
function questionRoom(q) {
  const variables = Object.keys(q.variables)
  return {
    format: 'forma.room-kit/1',
    title: q.title,
    widthM: 6,
    depthM: 5,
    measurements: map(q.variables, (v) => ({
      unit: v.unit === '1' ? 'scalar' : v.unit,
      min: 0,
      max: 10,
      integer: true,
    })),
    objects: variables.map((k, i) => ({
      key: k,
      name: q.variables[k].label,
      asset: 'plinth',
      pose: { x: 1.5 + i * 2.25, z: 2, yaw: 0 },
      fields: { [k]: 2 },
    })),
    model: {
      format: 'forma.model/1',
      title: q.title,
      prompt: q.fullRequest,
      assumption: q.assumption,
      goal: {
        direction: q.direction,
        unit: formatUnit(q.objectiveUnit),
        label: q.objectiveLabel,
        request: q.shortRequest,
      },
      variables: map(q.variables, (v, k) => ({ key: k, field: k, label: v.label, step: 1 })),
      inputs: map(q.inputs, (v) => ({
        source: 'constant',
        label: v.label,
        unit: formatUnit(v.unit),
        value: v.value,
      })),
      limits: [{ ...q.limit, unit: formatUnit(q.limit.unit) }],
      calibration: q.calibration,
      examples: q.examples,
    },
  }
}
function oracle(id, values, inputs) {
  if (!primary(id)) {
    const { score, feasible, left } = evaluate(id, values, inputs)
    return { score, feasible, readings: [left] }
  }
  const { a, b } = values
  const [u, v, rate, capacity, min] =
    id === 'A'
      ? [inputs.u, inputs.v, inputs.k, inputs.t, inputs.n]
      : [inputs.da, inputs.db, inputs.rate, inputs.cap, inputs.lower]
  const cost = a + b + rate * (u + v)
  return { score: a + b, feasible: cost <= capacity && a + b >= min, readings: [cost, a + b] }
}
const near = (a, b) => Math.abs(a - b) <= 1e-8 * Math.max(1, Math.abs(a), Math.abs(b))
function everyPoint(id, app, q) {
  const m = app.project.model,
    p = m.program,
    frame = composer.readModelFrame(m, app)
  const [x, y] = Object.keys(frame.variables)
  const settings = [map(frame.inputs, (v) => v.value)]
  settings.push(
    primary(id) ? { ...settings[0], [id === 'A' ? 'u' : 'da']: 1 } : map(q.inputs, (v) => v.alternate),
  )
  let points = 0
  const grids = []
  for (const values of settings) {
    const plan = {
      variables: frame.variables,
      inputs: map(frame.inputs, (v, k) => ({ ...v, value: values[k] })),
      objective: { formula: p.objective, direction: p.direction, unit: m.goal.unit },
      constraints: p.constraints,
    }
    let feasible = 0,
      best = null
    for (let a = 0; a <= frame.variables[x].max; a++)
      for (let b = 0; b <= frame.variables[y].max; b++) {
        const pair = { [x]: a, [y]: b }
        const expected = oracle(id, pair, values),
          actual = inspectExperimentPoint(plan, pair)
        if (
          !near(expected.score, actual.score) ||
          expected.feasible !== actual.feasible ||
          expected.readings.some((z, i) => !near(z, actual.terms[i].left))
        )
          throw Error('独立检查失败 ' + JSON.stringify({ pair, values, expected, actual }))
        if (expected.feasible) {
          feasible++
          if (best === null || (p.direction === 'min' ? expected.score < best : expected.score > best))
            best = expected.score
        }
        points++
      }
    grids.push({ feasible, best })
  }
  const solved = composer.solveSpatialModel(m, app, (pair, inputs) => oracle(id, pair, inputs))
  if (
    !solved.verification.oracleChecked ||
    solved.result.feasible !== grids[0].feasible ||
    (solved.result.best?.score ?? null) !== grids[0].best
  )
    throw Error('初始求解结果不一致')
  return { points, grids }
}
const manifest = {
  createdUTC: new Date().toISOString(),
  kind: replay ? 'offline-replay' : 'first-device',
  sdkSha: sha(join(sdk, 'dist/composer.mjs')),
  solverSha: sha(join(sdk, 'dist/models.mjs')),
  adapterSha: sha(join(sdk, 'tools/model-planner.mjs')),
  binarySha: replay ? null : sha(modelPath),
  toolSha: sha(import.meta.filename),
}
store('manifest.json', manifest)
for (const [index, id] of [...'ABCDEF'].entries()) {
  const q = read(join(questions, id + '.json'))
  const order = index % 2 ? [modes[1], modes[0], modes[2]] : modes
  for (const mode of order) {
    const name = id + '-' + mode + '.json'
    const row = {
      id,
      mode,
      success: false,
      stage: 'prepare',
      modelCalls: 0,
      usage: { input: 0, output: 0, cached: 0 },
      modelMs: 0,
    }
    const start = performance.now()
    try {
      const kit = primary(id) ? read(join(questions, id + '.room.json')) : questionRoom(q)
      delete kit.model.program
      const { project } = composer.compileRoomKit(kit)
      const session = new composer.StudioSession(project)
      const app = session.current,
        m = app.project.model
      let reply
      if (mode !== 'framework') {
        row.stage = 'request'
        row.input = validateModelInput(
          mode === 'full'
            ? composer.modelRequest(m, app, q.fullRequest)
            : composer.objectiveRequest(m, app, q.shortRequest),
        )
        if (replay) {
          const original = read(join(replay, name))
          if (JSON.stringify(row.input) !== JSON.stringify(original.input))
            throw Error('请求与首轮不一致')
          row.raw = original.raw
          row.recordedUsage = original.usage
        } else {
          row.stage = 'author'
          row.usage = null
          row.modelCalls = 1
          const t0 = performance.now()
          const child = spawnSync(modelPath, [], {
            input: JSON.stringify(row.input),
            encoding: 'utf8',
            timeout: 90000,
            maxBuffer: 256 * 1024,
          })
          row.modelMs = Math.round(performance.now() - t0)
          if (child.error) throw child.error
          if (child.status !== 0) throw Error('adapter exit ' + child.status)
          row.raw = JSON.parse(child.stdout)
          row.usage = row.raw.usage ?? null
        }
        row.stage = 'adapter'
        reply = validateModelResult(row.raw, row.input)
        if (!reply.available || reply.error) throw Error(reply.error ?? '本机模型不可用')
      }
      row.stage = 'derive'
      if (mode === 'full') row.program = reply.optimize
      else {
        const candidate = composer.discoverModel(m, app, reply?.relation?.expression)
        row.candidates = candidate.examined
        row.program = candidate.program
      }
      row.stage = 'review'
      session.installModel(session.begin(), row.program)
      row.stage = 'independent'
      row.check = everyPoint(id, session.shown, q)
      row.success = true
      row.stage = 'passed'
    } catch (error) {
      row.error = error.message
    }
    row.wallMs = +(performance.now() - start).toFixed(2)
    store(name, row)
    console.log(
      id,
      mode,
      row.stage,
      row.modelMs,
      row.usage?.input,
      row.usage?.output,
      row.error?.slice(0, 86) ?? row.program,
    )
  }
}
