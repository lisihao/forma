import {
  schedulerBinary,
  schedulerDigest,
  shelfBinary,
  shelfDigest,
} from '../../plugins/compute-wasm-local/solvers'
import type { CapabilityDefinition } from './package-schema'

type Builtin = {
  definition: CapabilityDefinition
  binary: Uint8Array
  target: string
  binding: string
  counterexample: string
}

const jobs = [0, 3, 4, 2, 0, 2, 4, 5, 1, 3, 2, 4, 2, 2, 4, 1]
const books = [1, 2, 2, 5, 3, 1, 6, 4]
const base = {
  version: '1.0.0',
  runtime: 'wasm-local',
  allowedEffects: ['show-summary'],
} satisfies Partial<CapabilityDefinition>
const triples = {
  outputFormat: 'i32[cost,...(start,duration,units)]',
  outputRule: { kind: 'cost-triples', countIndex: 0 },
} as const

// Built-ins are selected by the host. Never let an archive replace their
// encoder, digest, examples, grants or the original P1-A binding identities.
const catalog: Builtin[] = [
  {
    binary: schedulerBinary,
    target: 'desk_book',
    binding: 'book_schedule',
    counterexample: '1 GPU: infeasible',
    definition: {
      ...base,
      id: 'scheduler-wasm',
      digest: schedulerDigest,
      title: { zh: '排程本', en: 'Job scheduler' },
      summary: '翻开书时按已确认的队列重算。',
      verbs: [
        '排程',
        '调度',
        '安排任务',
        '排班',
        'schedule',
        'scheduling',
        'schedule jobs',
        'plan jobs',
      ],
      applicability: { entityKinds: ['book'], entityIds: ['desk_book'] },
      io: {
        ...triples,
        inputFormat: 'i32[count,horizon,capacity,...(earliest,duration,slots,weight)]',
        metricLabel: { zh: '加权等待', en: 'Weighted wait' },
      },
      triggers: ['book-open', 'manual'],
      budget: { maxMemoryBytes: 65536, timeoutMs: 1500, maxOutputBytes: 68 },
      samples: [8, 6, 1].map((capacity) => ({
        key: String(capacity),
        label: capacity + ' 卡',
        values: [4, 8, capacity, ...jobs],
      })),
      requires: 'desk_book, 1-5 jobs, 1-10 periods, 1-64 GPUs',
    },
  },
  {
    binary: shelfBinary,
    target: 'window_shelf',
    binding: 'shelf_fit',
    counterexample: '9 blocked slots: infeasible',
    definition: {
      ...base,
      id: 'shelf-fit-wasm',
      digest: shelfDigest,
      title: { zh: '书架选位', en: 'Shelf placement' },
      summary: '按书序选位，避开预留格。',
      verbs: ['选位', '选书位', '规划书位', 'shelf fit', 'choose slots', 'fit books'],
      applicability: { entityKinds: ['surface', 'asset'] },
      io: {
        ...triples,
        inputFormat: 'i32[count,width,blockedMask,...(preferred,weight)]',
        metricLabel: { zh: '加权移动', en: 'Weighted movement' },
      },
      triggers: ['manual'],
      budget: { maxMemoryBytes: 65536, timeoutMs: 1500, maxOutputBytes: 200 },
      samples: [
        { key: 'open', label: '预留第 3、7 格', values: [4, 9, 68, ...books] },
        { key: 'full', label: '全部占用', values: [4, 9, 511, ...books] },
      ],
      requires: 'shelf or desk asset, 1-16 books, 1-24 positions',
    },
  },
]

export const capabilityIds = catalog.map((row) => row.definition.id)
export const builtin = (id: string) => catalog.find((row) => row.definition.id === id)
export function definition(id: string): CapabilityDefinition {
  const row = builtin(id)
  if (!row) throw Error('未知内置能力，请导入能力包')
  return structuredClone(row.definition)
}

/** The exact P1-A wire form, including the old top-level input and output strings. */
export function legacyDefinition(def: CapabilityDefinition) {
  const { id, version, digest, runtime, io, requires, budget, samples } = def
  return {
    id,
    version,
    digest,
    runtime,
    input: io.inputFormat,
    output: io.outputFormat,
    requires,
    budget,
    samples,
  }
}

export function evidence(id: string) {
  const row = builtin(id)
  if (!row) throw Error('缺少内置制品证据')
  return {
    testVersion: 'world-capabilities/1',
    digest: row.definition.digest,
    counterexample: row.counterexample,
    hostVersion: 'forma.habitat/1 + compute/1',
    measuredLimits: {
      wasmBytes: row.binary.byteLength,
      memoryBytes: 65536,
      sampleOutputBytes: 56,
    },
  }
}
