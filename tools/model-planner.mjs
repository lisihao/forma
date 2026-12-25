import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const defaultPlanner = fileURLToPath(new URL('../.local/model-planner', import.meta.url))
const record = (x) => x !== null && typeof x === 'object' && !Array.isArray(x)
const only = (x, keys) => Object.keys(x).every((k) => keys.includes(k))
const clean = (s, max, empty = false) =>
  typeof s === 'string' && (empty || !!s.trim()) && s.length <= max && !/[\x00-\x1f\x7f]/.test(s)
const choiceId = (s) => typeof s === 'string' && /^c[0-9]{1,2}$/.test(s)
const choiceLabel = (s) => clean(s, 112) && !/[\u2028\u2029]/u.test(s)
const usageValid = (u) =>
  record(u) &&
  only(u, ['input', 'output', 'cached']) &&
  ['input', 'output', 'cached'].every((k) => Number.isSafeInteger(u[k]) && u[k] >= 0) &&
  u.cached <= u.input
const variableName = (s) =>
  typeof s === 'string' &&
  /^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(s) &&
  !Object.hasOwn(Object.prototype, s) &&
  !['constructor', 'prototype'].includes(s)
// Units follow experiment-plan's symbolic grammar. Parsing dimensions and
// compiling generated expressions remain the domain compiler's responsibility.
const symbolicUnit = (s) =>
  clean(s, 48) &&
  (s === '1' ||
    /^[A-Za-z][A-Za-z0-9]{0,31}(?:\^-?[1-9][0-9]?)?(?:[*/][A-Za-z][A-Za-z0-9]{0,31}(?:\^-?[1-9][0-9]?)?)*$/.test(
      s,
    ))
const optimizerSymbol = (x) =>
  record(x) &&
  Object.keys(x).length === 3 &&
  only(x, ['name', 'label', 'unit']) &&
  variableName(x.name) &&
  !['abs', 'round', 'ceil', 'floor', 'min', 'max'].includes(x.name) &&
  clean(x.label, 48) &&
  symbolicUnit(x.unit)
// Structural filter only: the canonical compiler checks syntax, identifiers,
// dimensions, comparison count and all runtime arithmetic before acceptance.
const optimizerExpression = (s) =>
  clean(s, 256) && /^[A-Za-z0-9_+*/().,\s<>=!-]+$/.test(s) && !/(?:^|[^A-Za-z0-9_])(?:\d|\.\d)/.test(s)
const lx = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 800
const toolVariables = new Set([
  'clear',
  'margin',
  'width',
  'depth',
  'price',
  'budget',
  'total',
  'count',
  'items',
  'x',
  'z',
])
const toolExpression = (text, comparison = false) => {
  if (!clean(text, 256)) return false
  const tokens = text.match(/(?:\d+(?:\.\d+)?|[A-Za-z][A-Za-z0-9_]*|>=|<=|==|!=|[()+*/<>-])/g) || []
  if (tokens.join('') !== text.replace(/\s/g, '')) return false
  return (
    tokens.every((token) => !/^[A-Za-z]/.test(token) || toolVariables.has(token)) &&
    (comparison || !tokens.some((token) => /^(?:>=|<=|==|!=|>|<)$/.test(token)))
  )
}
export function validateModelInput(v) {
  if (!record(v) || !clean(v.prompt, 500)) throw Error('请求格式无效')
  if (
    ['tool', 'scene', 'experiment', 'lanes', 'app', 'stack', 'environment'].includes(v.mode) &&
    only(v, ['mode', 'prompt'])
  )
    return v
  if (v.mode === 'targets' && only(v, ['mode', 'prompt', 'left', 'right']) && lx(v.left) && lx(v.right))
    return v
  if (
    v.mode === 'choose' &&
    Object.keys(v).length === 3 &&
    only(v, ['mode', 'prompt', 'options']) &&
    Array.isArray(v.options) &&
    v.options.length >= 2 &&
    v.options.length <= 12 &&
    v.options.every(
      (option) =>
        record(option) &&
        Object.keys(option).length === 2 &&
        only(option, ['id', 'label']) &&
        choiceId(option.id) &&
        choiceLabel(option.label),
    ) &&
    new Set(v.options.map((option) => option.id)).size === v.options.length
  )
    return v
  if (
    v.mode === 'optimize' &&
    Object.keys(v).length === 5 &&
    only(v, ['mode', 'prompt', 'variables', 'inputs', 'objectiveUnit']) &&
    Array.isArray(v.variables) &&
    v.variables.length >= 1 &&
    v.variables.length <= 3 &&
    Array.isArray(v.inputs) &&
    v.inputs.length <= 12 &&
    v.variables.concat(v.inputs).every(optimizerSymbol) &&
    new Set(v.variables.concat(v.inputs).map((x) => x.name)).size ===
      v.variables.length + v.inputs.length &&
    symbolicUnit(v.objectiveUnit)
  )
    return v
  if (
    v.mode === 'relation' &&
    only(v, ['mode', 'prompt', 'variables']) &&
    Array.isArray(v.variables) &&
    v.variables.length >= 1 &&
    v.variables.length <= 12 &&
    v.variables.every(
      (x) =>
        record(x) &&
        only(x, ['name', 'unit', 'label']) &&
        variableName(x.name) &&
        clean(x.unit, 12, true) &&
        clean(x.label, 32),
    ) &&
    new Set(v.variables.map((x) => x.name)).size === v.variables.length
  )
    return v
  throw Error('请求格式无效')
}
// An echoed named equation is still untrusted data. The composer resolves
// names from measured inputs and checks dimensions before compiling it.
function sceneFormulaAllowed(value, prompt) {
  if (/^[a-zA-Z0-9_+*/().,\s-]+$/.test(value)) return true
  if (!/^[\p{Script=Han}a-zA-Z0-9_+*/×÷().\s-]+$/u.test(value) || typeof prompt !== 'string')
    return false
  const original = prompt
    .normalize('NFKC')
    .match(/(?:公式|表达式|算式)(?:改成|改为|为|是)?\s*[:=]?\s*([^,;。!?]+)/u)?.[1]
  const normalized = (s) => s.replace(/\s+/g, '').replaceAll('×', '*').replaceAll('÷', '/')
  return !!original && /\p{Script=Han}/u.test(original) && normalized(original) === normalized(value)
}

const finiteRange = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max
function validateScene(result, prompt, app = false) {
  if (
    !record(result) ||
    !only(result, [
      'kind',
      'title',
      'style',
      'layout',
      'metric',
      'unit',
      'items',
      'readout',
      'formula',
      'formulaSlot',
      'aggregation',
      'weights',
      'constant',
      'include',
      'mode',
    ]) ||
    (app && result.kind !== 'scene') ||
    (!app && 'kind' in result) ||
    ('mode' in result && !['measure', 'tally', 'pick'].includes(result.mode)) ||
    !clean(result.title, 64) ||
    !['row', 'arc', 'grid'].includes(result.layout) ||
    !['tower', 'vessel', 'stack', 'grove', 'exhibit'].includes(result.style) ||
    !clean(result.metric, 40) ||
    !clean(result.unit, 12, true) ||
    !clean(result.readout, 48) ||
    !Array.isArray(result.items) ||
    result.items.length < 1 ||
    result.items.length > 8 ||
    !result.items.every(
      (item) =>
        record(item) &&
        only(item, ['name', 'amount']) &&
        clean(item.name, 48) &&
        finiteRange(item.amount, -1e9, 1e9),
    )
  )
    throw Error('场景物件无效')
  if (
    app &&
    (!Object.hasOwn(result, 'aggregation') ||
      !Array.isArray(result.weights) ||
      !finiteRange(result.constant, -1e9, 1e9) ||
      'formula' in result ||
      'formulaSlot' in result)
  )
    throw Error('应用场景槽位无效')
  const slot =
    result.formulaSlot ??
    (result.aggregation !== undefined
      ? {
          aggregation: result.aggregation,
          weights: result.weights,
          constant: result.constant,
          include: result.include,
        }
      : undefined)
  if (slot !== undefined) {
    if (
      !record(slot) ||
      !only(slot, ['aggregation', 'weights', 'constant', 'include']) ||
      !['sum', 'avg', 'min', 'max', 'spread', 'linear'].includes(slot.aggregation) ||
      (slot.weights !== undefined &&
        (!Array.isArray(slot.weights) ||
          slot.weights.length > 8 ||
          !slot.weights.every((v) => finiteRange(v, -1e6, 1e6)))) ||
      (slot.aggregation === 'linear' &&
        (!slot.weights || slot.weights.length !== result.items.length)) ||
      (slot.constant !== undefined && !finiteRange(slot.constant, -1e9, 1e9)) ||
      (slot.include !== undefined &&
        (!Array.isArray(slot.include) ||
          !slot.include.length ||
          slot.include.length > 8 ||
          !slot.include.every((v) => Number.isInteger(v) && v >= 0 && v < result.items.length)))
    )
      throw Error('场景公式槽位无效')
  } else if (!clean(result.formula, 256) || !sceneFormulaAllowed(result.formula, prompt))
    throw Error('场景公式无效')
  if (
    result.formula !== undefined &&
    (!clean(result.formula, 256) || !sceneFormulaAllowed(result.formula, prompt))
  )
    throw Error('场景公式无效')
}
// The model chooses a complete threshold behavior. The compiler owns the
// direction of the rejection predicate; it never re-parses the user's words.
const operators = new Map([
  ['无限制', ['无条件', 'none']],
  ['合计超出提醒', ['合计提醒', '>']],
  ...['超过', '达到', '低于', '小于等于'].map((comparison, i) => [
    '单项' + comparison + '标红',
    ['单项标记', ['>', '>=', '<', '<='][i]],
  ]),
  ...['合计', '单项'].flatMap((basis) =>
    ['不能超过', '必须低于', '不能少于', '必须高于'].map((limit, i) => [
      basis + limit,
      ['拒绝' + basis, ['>', '>=', '<', '<='][i]],
    ]),
  ),
])
const sceneModes = new Map([
  ['点选', 'pick'],
  ['计数', 'tally'],
  ['数值', 'measure'],
])
const arrangements = new Map([
  ['直排', 'row'],
  ['弧形', 'arc'],
  ['网格', 'grid'],
])
function interactionSlots(scene) {
  if (Object.hasOwn(scene, 'condition')) {
    const { condition, mode, layout, ...rest } = scene
    if (
      !operators.has(condition) ||
      !sceneModes.has(mode) ||
      !arrangements.has(layout) ||
      'op' in rest ||
      'rule' in rest
    )
      throw Error('未知或冲突的应用交互')
    const [rule, op] = operators.get(condition)
    if (op === 'none' && rest.value !== 0) throw Error('无阈值的应用不应包含限制值')
    return interactionSlots({
      ...rest,
      mode: sceneModes.get(mode),
      layout: arrangements.get(layout),
      rule,
      op,
    })
  }
  if (!Object.hasOwn(scene, 'rule')) return scene
  const rules = new Map([
    ['无条件', ['none', 'none']],
    ['单项标记', ['item', 'warn']],
    ['合计提醒', ['sum', 'warn']],
    ['拒绝单项', ['item', 'deny']],
    ['拒绝合计', ['sum', 'deny']],
  ])
  const { rule, ...raw } = scene
  if (!rules.has(rule) || 'effect' in raw || 'thresholdBasis' in raw) throw Error('应用规则槽位不一致')
  const [thresholdBasis, effect] = rules.get(rule)
  return { ...raw, thresholdBasis, effect }
}
function mapAppScene(raw) {
  const scene = interactionSlots(raw)
  const { thresholdBasis, effect, op, value, memory, ...plan } = scene
  if (
    !['measure', 'tally', 'pick'].includes(plan.mode) ||
    !['item', 'sum', 'none'].includes(thresholdBasis) ||
    !['warn', 'deny', 'none'].includes(effect) ||
    !['>', '>=', '<', '<=', 'none'].includes(op) ||
    !finiteRange(value, -1e9, 1e9) ||
    !Number.isInteger(memory) ||
    memory < 0 ||
    memory > 6
  )
    throw Error('应用交互槽位无效')
  if (effect === 'none') {
    if (thresholdBasis !== 'none' || op !== 'none') throw Error('应用阈值槽位不一致')
  } else {
    if (thresholdBasis === 'none' || op === 'none') throw Error('应用阈值槽位不一致')
    if (effect === 'deny') plan.guard = { basis: thresholdBasis, op, value }
    else if (thresholdBasis === 'item') plan.alert = { op, value }
    else if (op === '>') plan.summaryLimit = value
    else throw Error('合计提醒暂不支持此比较条件')
  }
  if (memory) plan.memory = memory
  return plan
}
function validateApp(app, input, usage) {
  if (!record(app)) throw Error('应用草案无效')
  if (app.kind === 'scene') {
    const { thresholdBasis, effect, op, value, memory, ...base } = interactionSlots(app)
    validateScene(base, input.prompt, true)
    mapAppScene(app)
    return
  }
  if (app.kind === 'experiment') {
    if (!only(app, ['kind', 'plan'])) throw Error('应用草案无效')
    return validateModelResult(
      { available: true, usage, experiment: app.plan },
      { mode: 'experiment', prompt: input.prompt },
    )
  }
  if (app.kind === 'lanes') {
    if (
      !only(app, ['kind', 'title', 'lanes', 'items', 'limit']) ||
      !clean(app.title, 48) ||
      !Array.isArray(app.lanes) ||
      app.lanes.length < 2 ||
      app.lanes.length > 4 ||
      !app.lanes.every((v) => clean(v, 46)) ||
      !Array.isArray(app.items) ||
      app.items.length < 1 ||
      app.items.length > 6 ||
      !app.items.every(
        (v) =>
          record(v) &&
          only(v, ['name', 'lane']) &&
          clean(v.name, 48) &&
          Number.isInteger(v.lane) &&
          v.lane >= 0 &&
          v.lane < app.lanes.length,
      ) ||
      (app.limit !== undefined &&
        (!record(app.limit) ||
          !only(app.limit, ['lane', 'max']) ||
          !Number.isInteger(app.limit.lane) ||
          app.limit.lane < 0 ||
          app.limit.lane >= app.lanes.length ||
          !Number.isInteger(app.limit.max) ||
          app.limit.max < 0 ||
          app.limit.max > 1000))
    )
      throw Error('分区草案无效')
    return
  }
  if (app.kind === 'world') {
    if (
      !only(app, [
        'kind',
        'title',
        'widthM',
        'depthM',
        'budgetYuan',
        'policy',
        'click',
        'intervalSec',
        'guideName',
        'guideRole',
        'items',
      ]) ||
      !clean(app.title, 64) ||
      !finiteRange(app.widthM, 0, 18) ||
      !finiteRange(app.depthM, 0, 14) ||
      !finiteRange(app.budgetYuan, 0, 1e7) ||
      !['deny', 'warn', 'none'].includes(app.policy) ||
      !['toggle', 'none'].includes(app.click) ||
      !finiteRange(app.intervalSec, 0, 300) ||
      !clean(app.guideName, 48, true) ||
      !clean(app.guideRole, 48, true) ||
      !Array.isArray(app.items) ||
      app.items.length > 8 ||
      !app.items.every(
        (v) =>
          record(v) &&
          only(v, ['name', 'asset', 'priceYuan', 'zone']) &&
          clean(v.name, 48) &&
          ['sofa', 'table', 'shelf', 'bench', 'console', 'plinth', 'lamp'].includes(v.asset) &&
          finiteRange(v.priceYuan, 0, 1e6) &&
          ['left', 'center', 'right', 'front', 'back', 'auto'].includes(v.zone),
      )
    )
      throw Error('空间草案无效')
    return
  }
  throw Error('应用类型无效')
}

export function validateModelResult(v, input) {
  if (!record(v) || typeof v.available !== 'boolean') throw Error('模型回执无效')
  if ('error' in v) {
    if (
      !only(v, ['available', 'error', 'usage']) ||
      !clean(v.error, 1000) ||
      (['optimize', 'choose', 'environment'].includes(input.mode) &&
        v.available &&
        !usageValid(v.usage)) ||
      ('usage' in v && !usageValid(v.usage))
    )
      throw Error('模型回执无效')
    return v
  }
  if (input.mode === 'status') {
    if (!only(v, ['available'])) throw Error('模型回执无效')
    return v
  }
  if (!v.available || !usageValid(v.usage)) throw Error('模型用量无效')
  if (input.mode === 'environment') {
    const e = v.environment
    if (
      !only(v, ['available', 'usage', 'environment']) ||
      !record(e) ||
      Object.keys(e).length !== 7 ||
      !only(e, ['metric', 'op', 'threshold', 'weather', 'fruitDelta', 'fog', 'blockNewTasks']) ||
      !['surplus', 'spent', 'pending'].includes(e.metric) ||
      !['>', '>=', '<', '<='].includes(e.op) ||
      !finiteRange(e.threshold, 0, 1e9) ||
      (e.metric === 'pending' && !Number.isSafeInteger(e.threshold)) ||
      !['sunny', 'rain', 'keep'].includes(e.weather) ||
      !Number.isInteger(e.fruitDelta) ||
      e.fruitDelta < 0 ||
      e.fruitDelta > 3 ||
      typeof e.fog !== 'boolean' ||
      typeof e.blockNewTasks !== 'boolean' ||
      (e.weather === 'keep' && e.fruitDelta === 0 && !e.fog && !e.blockNewTasks)
    )
      throw Error('环境规则回执无效')
  } else if (input.mode === 'choose') {
    const result = v.choose
    if (
      !only(v, ['available', 'usage', 'choose']) ||
      !record(result) ||
      Object.keys(result).length !== 1 ||
      !only(result, ['id']) ||
      !choiceId(result.id) ||
      !Array.isArray(input.options) ||
      !input.options.some((option) => option.id === result.id)
    )
      throw Error('候选选择回执无效')
  } else if (input.mode === 'optimize') {
    const result = v.optimize
    if (
      !only(v, ['available', 'usage', 'optimize']) ||
      !record(result) ||
      Object.keys(result).length !== 3 ||
      !only(result, ['direction', 'objective', 'constraints']) ||
      !['min', 'max'].includes(result.direction) ||
      !optimizerExpression(result.objective) ||
      /[<>=!]/.test(result.objective) ||
      !Array.isArray(result.constraints) ||
      result.constraints.length > 6 ||
      !result.constraints.every((s) => optimizerExpression(s) && /[<>=]/.test(s))
    )
      throw Error('建模关系回执无效')
  } else if (input.mode === 'stack') {
    const raw = v.stack
    const numeric = ['columns', 'tiers', 'cellLimitT', 'balanceT']
    if (
      !only(v, ['available', 'stack', 'usage']) ||
      !record(raw) ||
      !only(raw, ['scope', 'site', ...numeric, 'order', 'heavyBelow']) ||
      !['本地模拟', '外部操作'].includes(raw.scope) ||
      !['船舶', '露天场地', '列车', '未知'].includes(raw.site) ||
      !['先取在上', '不限', '未知'].includes(raw.order) ||
      !['重在下', '不限', '未知'].includes(raw.heavyBelow) ||
      !numeric.every((k) => Number.isSafeInteger(raw[k]))
    )
      throw Error('放置规则回执无效')
  } else if (input.mode === 'app') {
    if (!only(v, ['available', 'usage', 'app'])) throw Error('应用回执无效')
    validateApp(v.app, input, v.usage)
  } else if (input.mode === 'lanes') {
    const l = v.lanes
    if (
      !only(v, ['available', 'usage', 'lanes']) ||
      !record(l) ||
      !only(l, ['title', 'lanes', 'names']) ||
      !clean(l.title, 48) ||
      !Array.isArray(l.lanes) ||
      l.lanes.length < 2 ||
      l.lanes.length > 4 ||
      !Array.isArray(l.names) ||
      !l.names.length ||
      l.names.length > 6 ||
      !l.lanes.concat(l.names).every((name) => clean(name, 48))
    )
      throw Error('分区应用草案无效')
  } else if (input.mode === 'scene' || input.mode === 'experiment') {
    const result = v[input.mode]
    if (!only(v, ['available', 'usage', input.mode]) || !record(result) || !clean(result.title, 64))
      throw Error('缺少可预览的应用名称')
    if (input.mode === 'scene') {
      validateScene(result, input.prompt)
    } else if (
      !only(result, ['title', 'plan', 'labels']) ||
      !record(result.labels) ||
      !record(result.plan) ||
      !only(result.plan, ['variables', 'inputs', 'objective', 'constraints']) ||
      !record(result.plan.variables) ||
      !record(result.plan.inputs) ||
      !record(result.plan.objective) ||
      !Array.isArray(result.plan.constraints) ||
      result.plan.constraints.length > 16 ||
      Object.keys(result.plan.variables).length < 1 ||
      Object.keys(result.plan.variables).length > 3 ||
      Object.keys(result.plan.inputs).length > 32 ||
      Object.entries(result.labels).some(([k, s]) => !variableName(k) || !clean(s, 48))
    )
      throw Error('建模草案格式无效')
    // Deep dimensional and expression checks are shared with the offline SDK before preview.
  } else if (input.mode === 'targets') {
    if (
      !only(v, ['available', 'usage', 'targets']) ||
      !record(v.targets) ||
      !only(v.targets, ['left', 'right']) ||
      !lx(v.targets.left) ||
      !lx(v.targets.right)
    )
      throw Error('模型照度无效')
  } else if (input.mode === 'tool') {
    const t = v.tool
    if (
      !only(v, ['available', 'usage', 'tool']) ||
      !record(t) ||
      !only(t, ['title', 'event', 'when', 'action', 'value', 'unit', 'limit', 'anchor']) ||
      !clean(t.title, 48) ||
      !['move', 'drop', 'basket', 'change'].includes(t.event) ||
      !toolExpression(t.when, true) ||
      !['remember', 'show', 'propose'].includes(t.action) ||
      !clean(t.value, 256) ||
      !clean(t.unit, 12, true) ||
      !Number.isInteger(t.limit) ||
      t.limit < 1 ||
      t.limit > 6 ||
      !['wall', 'object', 'floor'].includes(t.anchor)
    )
      throw Error('模型工具草案无效')
    if (
      (t.action === 'remember' && (t.value !== '0' || t.unit !== '')) ||
      (t.action === 'show' && (t.limit !== 1 || !toolExpression(t.value))) ||
      (t.action === 'propose' && (t.unit !== 'cm' || t.limit !== 1 || !/^\d+(?:\.\d+)?$/.test(t.value)))
    )
      throw Error('模型工具动作无效')
  } else {
    const r = v.relation
    if (
      !only(v, ['available', 'usage', 'relation']) ||
      !record(r) ||
      !only(r, ['label', 'unit', 'expression']) ||
      !clean(r.label, 32) ||
      !clean(r.unit, 12, true) ||
      !clean(r.expression, 512) ||
      !/^[A-Za-z0-9_+*/().\s-]+$/.test(r.expression)
    )
      throw Error('模型公式无效')
    const names = r.expression.match(/[A-Za-z][A-Za-z0-9_]*/g) || []
    if (!names.length || names.some((n) => !input.variables.some((x) => x.name === n)))
      throw Error('模型公式变量无效')
  }
  return v
}
const loopback = (s) => s === '127.0.0.1' || s === '::1' || s === '::ffff:127.0.0.1'
export function createModelPlanner({
  plannerPath = defaultPlanner,
  timeoutMs = 90000,
  spawnProcess = spawn,
} = {}) {
  let active = false
  return function modelPlanner(req, res, next) {
    const path = (req.url || '').split('?')[0]
    if (path !== '/api/models/status' && path !== '/api/models/author') return next()
    let done = false,
      child,
      timer
    const finish = (status, result) => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (child && child.exitCode === null && child.signalCode === null) child.kill()
      if (!res.destroyed && !res.writableEnded) {
        res.writeHead(status, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        })
        res.end(JSON.stringify(result))
      }
    }
    const fail = (status, error, usage) =>
      finish(status, { available: false, error, ...(usageValid(usage) ? { usage } : {}) })
    const host = req.headers.host
    try {
      if (
        typeof host !== 'string' ||
        !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(host) ||
        !loopback(req.socket.remoteAddress)
      )
        throw Error()
      const origin = new URL(`http://${host}`).origin
      if (
        (req.headers.origin && req.headers.origin !== origin) ||
        (path.endsWith('/author') && req.headers.origin !== origin) ||
        (req.headers['sec-fetch-site'] &&
          !['same-origin', 'none'].includes(req.headers['sec-fetch-site']))
      )
        throw Error()
    } catch {
      return fail(403, '仅允许本机同源请求')
    }
    const status = path.endsWith('/status')
    if (req.method !== (status ? 'GET' : 'POST')) return fail(405, '请求方法无效')
    if (status && active) return fail(200, '本机模型正在处理另一个请求')
    const run = (input) => {
      if (done) return
      if (active) return fail(429, '本机模型正在处理其他请求')
      active = true
      try {
        child = spawnProcess(plannerPath, [], { stdio: ['pipe', 'pipe', 'pipe'] })
      } catch (error) {
        active = false
        return fail(503, `启动本机模型失败: ${error.message}`)
      }
      let stdout = '',
        stderr = ''
      // The child can terminate abnormally after it has printed a complete
      // receipt. Retain only usage from a fully parsed, validated JSON object.
      const reportedUsage = () => {
        try {
          const data = JSON.parse(stdout)
          return record(data) && usageValid(data.usage) ? data.usage : undefined
        } catch {
          return undefined
        }
      }
      clearTimeout(timer)
      timer = setTimeout(() => fail(504, '本机模型请求超时', reportedUsage()), timeoutMs)
      res.once('close', () => {
        if (!res.writableEnded) {
          done = true
          clearTimeout(timer)
          child.kill()
        }
      })
      child.once('error', (error) => fail(503, `启动本机模型失败: ${error.message}`, reportedUsage()))
      child.stdin.on('error', (error) => {
        if (error.code !== 'EPIPE') fail(502, `写入模型失败: ${error.message}`, reportedUsage())
      })
      child.stdout.on('data', (chunk) => {
        stdout += chunk
        if (Buffer.byteLength(stdout) > 65536) fail(502, '模型输出过长', reportedUsage())
      })
      child.stderr.on('data', (chunk) => {
        stderr += chunk
        if (Buffer.byteLength(stderr) > 65536) fail(502, '模型错误输出过长', reportedUsage())
      })
      child.once('close', (code) => {
        active = false
        if (done) return
        if (code !== 0)
          return fail(502, `模型进程退出 (${code}): ${stderr.slice(0, 512)}`, reportedUsage())
        let result
        try {
          result = JSON.parse(stdout)
          validateModelResult(result, input)
          if (input.mode === 'app' && !result.error && result.app.kind === 'scene')
            result = { ...result, rawApp: result.app, app: mapAppScene(result.app) }
          finish(
            input.mode === 'status' ? 200 : result.error ? (result.available ? 422 : 503) : 200,
            result,
          )
        } catch {
          fail(502, '模型返回了无效回执', result?.usage)
        }
      })
      child.stdin.end(JSON.stringify(input))
    }
    if (status) return run({ mode: 'status' })
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || ''))
      return fail(415, '请求必须为 JSON')
    timer = setTimeout(() => fail(408, '读取请求超时'), timeoutMs)
    // A chunk boundary may split a multi-byte character in the prompt.
    const chunks = []
    let bytes = 0
    req.on('data', (chunk) => {
      bytes += chunk.length
      if (bytes > 8192) {
        fail(413, '请求过长')
        req.resume()
      } else chunks.push(chunk)
    })
    req.once('error', (error) => fail(400, `读取请求失败: ${error.message}`))
    req.once('aborted', () => {
      done = true
      clearTimeout(timer)
    })
    req.once('end', () => {
      if (done) return
      try {
        const body = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
        run(validateModelInput(JSON.parse(body)))
      } catch {
        fail(400, '请求格式无效')
      }
    })
  }
}
export const modelPlanner = createModelPlanner()
