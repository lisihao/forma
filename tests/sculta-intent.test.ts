import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkIntent } from '../plugins/forge-sculta/intent'
import type { ForgeRule } from '../plugins/forge-sculta/proposal'

const rule: ForgeRule = {
  metric: 'pending',
  op: '==',
  threshold: 3,
  when: 'pending == 3',
  actions: ['lift'],
  color: 'warm',
  message: '',
}

test('explicit intent yields a useful counterexample', () => {
  assert.throws(
    () => checkIntent('待办少于 4 项时升起', rule),
    /少于 4.*pending=2.*应触发.*== 3.*不触发/,
  )
  assert.equal(
    checkIntent('待办少于 4 项时升起', { ...rule, op: '<', threshold: 4, when: 'pending < 4' }),
    'passed',
  )
  assert.equal(
    checkIntent('pending < 4', { ...rule, op: '<=', threshold: 3, when: 'pending <= 3' }),
    'passed',
  )
})

test('preservation and uncertain language are handled conservatively', () => {
  assert.equal(checkIntent('灯座加宽 2 mm，保留原来的预算规则', rule, rule), 'passed')
  assert.throws(() => checkIntent('保留原规则', { ...rule, color: 'amber' }, rule), /保留原规则/)
  assert.throws(() => checkIntent('不要改规则', { ...rule, threshold: 2 }, rule), /保留原规则/)
  assert.equal(checkIntent('保留原来的预算规则', rule), 'manual')
  assert.equal(checkIntent('待办少于 4 时不要升起', rule), 'manual')
  assert.equal(checkIntent('待办少于 4 或超过 8', rule), 'manual')
  assert.equal(checkIntent('待办快完成时升起', rule), 'manual')
})
