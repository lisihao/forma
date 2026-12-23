import test from 'node:test'
import assert from 'node:assert/strict'
import { validateModelInput, validateModelResult } from '../tools/model-planner.mjs'

const input = { mode: 'tool', prompt: '移动后记住布局' } as const
const usage = { input: 50, output: 20, cached: 0 }
const tool = {
  title: '最近布局',
  event: 'move',
  when: 'clear == 1',
  action: 'remember',
  value: '0',
  unit: '',
  limit: 3,
  anchor: 'wall',
}
const receipt = { available: true, usage, tool }
test('accepts bounded tool input and rejects unrelated fields', () => {
  assert.deepEqual(validateModelInput(input), input)
  assert.throws(() => validateModelInput({ ...input, extra: 1 }))
  assert.throws(() => validateModelInput({ ...input, prompt: '' }))
})
test('accepts tool receipts, retains clarify and usage', () => {
  assert.deepEqual(validateModelResult(receipt, input), receipt)
  assert.deepEqual(validateModelResult({ available: true, error: '请说明位置', usage }, input), {
    available: true,
    error: '请说明位置',
    usage,
  })
  assert.doesNotThrow(() =>
    validateModelResult(
      {
        ...receipt,
        tool: {
          ...tool,
          action: 'show',
          value: 'total * 0.85',
          unit: '元',
          limit: 1,
          event: 'basket',
          when: '1',
        },
      },
      input,
    ),
  )
  assert.doesNotThrow(() =>
    validateModelResult(
      {
        ...receipt,
        tool: {
          ...tool,
          action: 'propose',
          value: '10',
          unit: 'cm',
          limit: 1,
          anchor: 'floor',
          when: 'clear == 0',
        },
      },
      input,
    ),
  )
})
test('rejects malformed tool receipts at server boundary', () => {
  for (const change of [
    { event: 'buy' },
    { action: 'buy' },
    { anchor: 'web' },
    { limit: 7 },
    { unit: 'cm' },
    { value: '1' },
    { title: '' },
    { when: 'clear == 1 && items > 1' },
    { when: 'secret == 1' },
  ])
    assert.throws(() => validateModelResult({ ...receipt, tool: { ...tool, ...change } }, input))
  assert.throws(() => validateModelResult({ ...receipt, usage: { ...usage, cached: 51 } }, input))
  assert.throws(() => validateModelResult({ ...receipt, extra: 'x' }, input))
})
