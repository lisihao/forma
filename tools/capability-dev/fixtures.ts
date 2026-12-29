import {
  c,
  g,
  iff,
  load,
  loop,
  op,
  ret,
  set,
  store,
} from '../../plugins/compute-wasm-local/solvers/encoder'
import { availableRuntime, type DevelopmentTask, type WorldProjection } from './contract'

const prompt = '给书加一个限额合计，超出限额时报告无解。'

/** Public demo brief, independent of solver source. Only one example is disclosed up front. */
export function demoTask(): DevelopmentTask {
  return {
    definition: {
      id: 'capped-total',
      version: '1.0.0',
      title: { zh: '限额合计', en: 'Capped total' },
      summary: '合计各项，超过限额时报告无解。',
      verbs: ['合计', '限额', 'total'],
      runtime: 'wasm-local',
      applicability: { entityKinds: ['book'] },
      io: {
        inputFormat:
          'i32[limit, ...items], 1–255 items, every value 0..1000000. Reject malformed input before checking the limit.',
        outputFormat: 'i32[sum] if sum <= limit, otherwise infeasible',
        metricLabel: { zh: '合计', en: 'Total' },
        outputRule: { kind: 'cost-scalars', minLength: 1, maxLength: 1 },
      },
      triggers: ['manual'],
      allowedEffects: ['show-summary'],
      budget: { maxMemoryBytes: 65536, timeoutMs: 1500, maxOutputBytes: 8 },
      samples: [{ key: 'within', label: '限额内', values: [8, 2, 3] }],
      requires: '至少一项。限额和每项均为 0 至 1000000 的整数。',
    },
    cases: [
      { name: 'within', input: [8, 2, 3], expectedStatus: 'ok', expectedCost: 5 },
      { name: 'exact limit', input: [7, 3, 3, 1], expectedStatus: 'ok', expectedCost: 7 },
      { name: 'above limit', input: [4, 2, 3], expectedStatus: 'infeasible' },
      { name: 'negative item', input: [8, -1], expectedStatus: 'invalid_input' },
      { name: 'no items', input: [5], expectedStatus: 'invalid_input' },
      { name: 'no data', input: null, expectedStatus: 'missing_data' },
    ],
    counterexample: '限额为 4 时，2 加 3 超出限额，必须返回 infeasible。',
  }
}

export function demoProjection(): WorldProjection {
  const book = {
    id: 'desk_book',
    kind: 'book',
    label: '书本',
    state: { open: true },
    relations: [{ kind: 'on', targetId: 'study_desk' }],
  }
  return {
    format: 'forma.world-projection/1',
    worldId: 'co-built-home',
    worldRevision: 1,
    entityRevision: 1,
    capturedAt: new Date().toISOString(),
    target: {
      ...structuredClone(book),
      instanceOf: 'asset://co-built-home/desk-book@1',
      generation: 1,
    },
    entities: [
      { ...book, capabilities: ['open'] },
      {
        id: 'desk_cup',
        kind: 'cup',
        label: '茶杯',
        state: { filled: true },
        relations: [{ kind: 'on', targetId: 'study_desk' }],
        capabilities: ['move'],
      },
    ],
    installedCapabilities: [],
    availableRuntime: { ...availableRuntime, allowedEffects: ['show-summary'] },
    request: { prompt, targetId: book.id },
    budget: { maxRepairs: 2, timeoutMs: 30000, allowRealModel: false },
  }
}

// The replay's first draft forgets the ceiling. The local rule always includes it.
export function totalSource(checkLimit = true) {
  const item = g('value')
  return JSON.stringify({
    locals: ['index', 'value', 'sum'],
    body: [
      iff(op('lt_s', g('inLen'), c(2)), [ret(c(-1))]),
      loop(op('lt_s', g('index'), g('inLen')), [
        set('value', load(op('add', g('inPtr'), op('mul', g('index'), c(4))))),
        iff(op('or', op('lt_s', item, c(0)), op('gt_s', item, c(1000000))), [ret(c(-1))]),
        iff(g('index'), [set('sum', op('add', g('sum'), item))]),
        set('index', op('add', g('index'), c(1))),
      ]),
      ...(checkLimit ? [iff(op('gt_s', g('sum'), load(g('inPtr'))), [ret(c(0))])] : []),
      store(g('outPtr'), c(1)),
      store(op('add', g('outPtr'), c(4)), g('sum')),
      ret(c(2)),
    ],
  })
}

export function demoReplay(repair = true) {
  return {
    source: 'fixed_replay' as const,
    drafts: repair ? [totalSource(false), totalSource()] : Array<string>(3).fill(totalSource(false)),
  }
}
