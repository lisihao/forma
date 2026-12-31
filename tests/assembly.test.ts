import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assemblySchema, compileAssembly } from '../src/composer/assembly'

const sample = () => ({
  scale: 0.1,
  design: {
    parameters: [
      { key: 'span', label: '净宽', min: 1, max: 4, step: 0.25, unit: 'm', initial: 2 },
      { key: 'count', label: '数量', min: 1, max: 10, step: 1, unit: '', initial: 3 },
    ],
    steps: [
      {
        id: 'finish',
        title: '饰面',
        after: ['frame'],
        pieces: [{ finish: 'glass', size: ['span', 1, 0.1], at: [0, 1, 0] }],
      },
      {
        id: 'frame',
        title: '框架',
        after: ['base'],
        pieces: [
          {
            finish: 'oak',
            shape: 'cylinder',
            size: [0.1, 1, 0.1],
            at: ['-span/2', 0, 0],
            repeat: 'count',
            offset: ['span/(count+1)', 0, 0],
            rotate: [0, 45, 0],
            radius: 0.02,
            tint: '#FFaabb',
          },
        ],
      },
      {
        id: 'base',
        title: '底座',
        pieces: [{ finish: 'stone', size: ['span + 1', 0.1, 1], at: [0, 0, 0] }],
      },
    ],
  },
})
const parsed = (v: unknown) => assemblySchema.parse(v)

test('compile produces stable topological order, full steps and parametric repetition', () => {
  const input = parsed(sample())
  assert.deepEqual(input.position, [0, 0])
  assert.equal(input.angle, 0)
  assert.deepEqual(input.values, {})
  const result = compileAssembly(input)
  assert.equal(result.progress, 3)
  assert.deepEqual(result.values, { span: 2, count: 3 })
  assert.deepEqual(
    result.steps.map((s) => s.id),
    ['base', 'frame', 'finish'],
  )
  assert.deepEqual(
    result.steps[1].pieces.map((p) => p.at),
    [
      [-1, 0, 0],
      [-0.5, 0, 0],
      [0, 0, 0],
    ],
  )
  assert.deepEqual(result.steps[1].pieces[0], {
    shape: 'cylinder',
    size: [0.1, 1, 0.1],
    at: [-1, 0, 0],
    rotate: [0, 45, 0],
    finish: 'oak',
    tint: '#FFaabb',
    radius: 0.02,
  })
  assert.equal(result.steps[2].pieces[0].shape, 'box')
  assert.equal(result.steps[2].pieces[0].radius, 0)
  const changed = compileAssembly(parsed({ ...sample(), values: { span: 3, count: 2 }, progress: 1 }))
  assert.equal(changed.progress, 1)
  assert.equal(changed.steps.length, 3)
  assert.deepEqual(
    changed.steps[1].pieces.map((p) => p.at),
    [
      [-1.5, 0, 0],
      [-0.5, 0, 0],
    ],
  )
  assert.equal(changed.steps[2].pieces[0].size[0], 3)
})

test('parameter limits, step alignment and unknown data are enforced', () => {
  for (const values of [{ span: 1.2 }, { span: 4.25 }, { span: NaN }, { unknown: 1 }, { count: 2.5 }])
    assert.throws(() => parsed({ ...sample(), values }))
  for (const scale of [0, 0.004, 3.1, Infinity]) assert.throws(() => parsed({ ...sample(), scale }))
  assert.throws(() => parsed({ ...sample(), progress: 4 }))
  const duplicate = sample()
  duplicate.design.parameters.push({ ...duplicate.design.parameters[0] })
  assert.throws(() => parsed(duplicate), /重复参数/)
  const initial = sample()
  initial.design.parameters[0].initial = 2.1
  assert.throws(() => parsed(initial), /初始值/)
})

test('cycles, duplicate or missing dependencies and duplicate step IDs are refused', () => {
  for (const after of [['finish'], ['absent'], ['base', 'base']]) {
    const data = sample()
    data.design.steps[2].after = after
    assert.throws(() => parsed(data))
  }
  const dup = sample()
  dup.design.steps[0].id = 'base'
  assert.throws(() => parsed(dup), /重复步骤/)
})

test('safe arithmetic rejects injections, missing variables, division by zero and invalid geometry', () => {
  for (const value of [
    'span; window.alert(1)',
    'Math.max(2,3)',
    'span > 1',
    'unknown + 1',
    'span/0',
    '-1',
    '0',
    '1e6',
    '1/0',
  ]) {
    const data = sample()
    data.design.steps[0].pieces[0].size[0] = value
    assert.throws(() => parsed(data), value)
  }
  const badRadius = sample()
  const radiusPiece = badRadius.design.steps[1].pieces[0]
  if (!('radius' in radiusPiece)) throw Error('invalid test fixture')
  radiusPiece.radius = -1
  assert.throws(() => parsed(badRadius))
  const badRepeat = sample()
  const repeatPiece = badRepeat.design.steps[1].pieces[0]
  if (!('repeat' in repeatPiece)) throw Error('invalid test fixture')
  repeatPiece.repeat = '2.5'
  assert.throws(() => parsed(badRepeat))
  assert.throws(() => parsed({ ...sample(), scale: 0.1, polluted: true }))
})

test('template, expansion and step limits prevent oversized assemblies', () => {
  const data = sample()
  const expandingPiece = data.design.steps[1].pieces[0]
  if (!('repeat' in expandingPiece)) throw Error('invalid test fixture')
  expandingPiece.repeat = '1536'
  assert.throws(() => parsed(data), /展开构件超过上限/)
  const many = sample()
  many.design.steps[2].pieces = Array.from({ length: 512 }, () => ({
    finish: 'stone',
    size: [1, 1, 1],
    at: [0, 0, 0],
  }))
  assert.throws(() => parsed(many), /模板超过上限/)
  const steps = sample()
  for (let i = 0; i < 26; i++) steps.design.steps.push({ id: 'more' + i, title: 'Step', pieces: [] })
  assert.throws(() => parsed(steps))
})

test('untrusted prototypes and getters are refused before compilation', () => {
  const bad = parsed(sample())
  Object.defineProperty(bad.values, 'span', {
    get() {
      throw Error('getter executed')
    },
    enumerable: true,
  })
  assert.throws(() => compileAssembly(bad), /访问器/)
})

test('reserved state keys, empty steps, equal ranges and out-of-world transforms are rejected', () => {
  for (const name of [
    'progress',
    'total',
    'position',
    'angle',
    'scale',
    'constructor',
    'prototype',
    'skin',
    'actor',
    'lod',
    'camera',
  ]) {
    const data = sample()
    data.design.parameters[0].key = name
    assert.equal(assemblySchema.safeParse(data).success, false, name)
  }
  const zeroRange = sample()
  zeroRange.design.parameters[0].min = zeroRange.design.parameters[0].max
  assert.throws(() => parsed(zeroRange))
  const empty = sample()
  empty.design.steps[0].pieces = []
  assert.throws(() => parsed(empty))
  assert.throws(() => parsed({ ...sample(), position: [10001, 0] }))
  const far = sample()
  far.design.steps[2].pieces[0].at[0] = 100000
  assert.throws(() => parsed({ ...far, scale: 3 }), /世界空间/)
  const manyParameters = sample()
  for (let i = 0; i < 19; i++)
    manyParameters.design.parameters.push({
      key: 'p' + i,
      label: 'P',
      min: 0,
      max: 1,
      step: 1,
      unit: '',
      initial: 0,
    })
  assert.throws(() => parsed(manyParameters))
})

test('compiled output is not shared across later parses or mutable values', () => {
  const raw = sample()
  const input = parsed(raw)
  const first = compileAssembly(input)
  first.steps[1].pieces[0].at[0] = 999
  first.values.span = 99
  const second = compileAssembly(input)
  assert.equal(second.steps[1].pieces[0].at[0], -1)
  assert.equal(second.values.span, 2)
  const changed = compileAssembly(parsed({ ...raw, values: { span: 3 } }))
  assert.equal(changed.steps[1].pieces[0].at[0], -1.5)
})
