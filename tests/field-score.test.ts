import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { scoreStudy, type StudyEvent, type StudyRecord } from '../src/field/study'

const tool = resolve('tools/field-score.mjs')
const run = (...paths: string[]) =>
  spawnSync(process.execPath, ['--import', 'tsx', tool, ...paths], { encoding: 'utf8' })

function sample(session: string, participant: 'human' | 'automation'): StudyRecord {
  const trial = (id: string, events: StudyEvent[], last: number) => ({
    id,
    events: events.map((event, i) => ({ at: i === events.length - 1 ? last : i, event })),
  })
  return {
    format: 'forma.study/1',
    session,
    participant,
    group: 0,
    trials: [
      trial(
        'p1A',
        [
          { type: 'submit' },
          { type: 'move', id: 'VN93', dest: 4 },
          { type: 'undo' },
          { type: 'redo' },
          { type: 'observe' },
          { type: 'hidden' },
          { type: 'move', id: 'HL06', dest: 2 },
          { type: 'submit' },
        ],
        1000,
      ),
      trial('p2A', [{ type: 'skip' }], 50),
      trial('p3A', [{ type: 'skip' }], 50),
      trial(
        'p1B',
        [
          { type: 'move', id: 'B09', dest: 3 },
          { type: 'move', id: 'B10', dest: 5 },
          { type: 'submit' },
        ],
        5000,
      ),
      trial('p2B', [{ type: 'skip' }], 50),
      trial('p3B', [{ type: 'skip' }], 50),
    ],
  }
}
function scratch(fn: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'forma-field-score-'))
  try {
    fn(dir)
  } finally {
    rmSync(dir, { force: true, recursive: true })
  }
}
function put(dir: string, name: string, value: unknown) {
  const path = join(dir, name)
  writeFileSync(path, JSON.stringify(value))
  return path
}

test('replays and pairs only successful tasks from the same session and participant', () => {
  scratch((dir) => {
    const h1 = sample('human_001', 'human')
    const h2 = sample('human_002', 'human')
    h2.trials[3] = { id: 'p1B', events: [{ at: 6000, event: { type: 'skip' } }] }
    const a1 = sample('agent_001', 'automation')
    assert.equal(scoreStudy(h1).rows[3].outcome, 'passed')
    const paths = [put(dir, 'h1.json', h1), put(dir, 'h2.json', h2), put(dir, 'a1.json', a1)]
    const output = run(...paths)
    assert.equal(output.status, 0, output.stderr)
    assert.equal(output.stderr, '')
    const result = JSON.parse(output.stdout)
    assert.equal(result.human.aggregate.sessions, 2)
    assert.equal(result.human.aggregate.trials, 12)
    assert.equal(result.human.aggregate.outcomes.passed, 3)
    assert.equal(result.automation.aggregate.sessions, 1)
    assert.equal(result.automation.aggregate.outcomes.passed, 2)
    assert.equal(result.human.aggregate.pairs[0].eligible, 1)
    const [two, three] = result.human.metrics
    assert.equal(two.mode, '2d')
    assert.equal(two.n, 6)
    assert.equal(two.success, 2)
    assert.equal(two.invalid, 2)
    assert.equal(two.moves, 4)
    assert.equal(two.rejectedSubmits, 2)
    assert.equal(two.undos, 2)
    assert.equal(two.redos, 2)
    assert.equal(two.observations, 2)
    assert.equal(two.interrupted, 2)
    assert.equal(two.pairedN, 1)
    assert.equal(two.pairedMs, 1000)
    assert.equal(two.pairedMedianMs, 1000)
    assert.equal(two.pairedInterrupted, 1)
    assert.equal(two.extraActions, 6)
    assert.equal(two.extraActionsMeasured, 2)
    assert.equal(three.n, 6)
    assert.equal(three.success, 1)
    assert.equal(three.pairedN, 1)
    assert.equal(three.pairedMs, 5000)
    assert.equal(three.pairedMedianMs, 5000)
    assert.equal(three.pairedInterrupted, 1)
    assert.equal(result.automation.metrics[0].pairedMs, 1000)
    for (const secret of ['human_001', 'human_002', 'agent_001', dir, 'h1.json'])
      assert.ok(!output.stdout.includes(secret))
  })
})

test('returns null median when no successful pair exists', () => {
  scratch((dir) => {
    const record = sample('nopaired_1', 'automation')
    record.trials = record.trials.slice(0, 3)
    const output = run(put(dir, 'prefix.json', record))
    assert.equal(output.status, 0, output.stderr)
    const result = JSON.parse(output.stdout)
    assert.deepEqual(
      result.human.metrics.map((m: { pairedMedianMs: number | null }) => m.pairedMedianMs),
      [null, null],
    )
    assert.equal(result.automation.metrics[0].pairedMs, 0)
    assert.equal(result.automation.metrics[0].pairedMedianMs, null)
  })
})

test('calculates even-sample median only across matched successful rows', () => {
  scratch((dir) => {
    const first = sample('median_01', 'human')
    const second = sample('median_02', 'human')
    const third = sample('median_03', 'human')
    second.trials[0].events.at(-1)!.at = 3000
    second.trials[3].events.at(-1)!.at = 9000
    third.trials[0].events.at(-1)!.at = 70000
    third.trials[3] = { id: 'p1B', events: [{ at: 70000, event: { type: 'skip' } }] }
    const out = run(put(dir, 'one', first), put(dir, 'two', second), put(dir, 'three', third))
    assert.equal(out.status, 0, out.stderr)
    const [two, three] = JSON.parse(out.stdout).human.metrics
    assert.equal(two.success, 3)
    assert.equal(two.pairedN, 2)
    assert.equal(two.pairedMs, 4000)
    assert.equal(two.pairedMedianMs, 2000)
    assert.equal(three.pairedN, 2)
    assert.equal(three.pairedMs, 14000)
    assert.equal(three.pairedMedianMs, 7000)
  })
})

test('rejects duplicates and invalid or empty files without partial JSON', () => {
  scratch((dir) => {
    const good = put(dir, 'good.json', sample('duplicate_1', 'automation'))
    const duplicate = put(dir, 'duplicate.json', sample('duplicate_1', 'human'))
    const emptyTrials = put(dir, 'empty-trials.json', { ...sample('empty_001', 'human'), trials: [] })
    const unfinished = sample('unfinished_1', 'human')
    unfinished.trials[0].events.pop()
    const unfinishedPath = put(dir, 'unfinished.json', unfinished)
    const forged = sample('forged_001', 'human')
    forged.trials[0].events[0] = { at: 0, event: { type: 'quit' } }
    const forgedPath = put(dir, 'forged.json', forged)
    const malformed = join(dir, 'bad.json')
    const empty = join(dir, 'empty.json')
    const invalidUtf8 = join(dir, 'invalid-utf8.json')
    const big = join(dir, 'big.json')
    writeFileSync(malformed, '{')
    writeFileSync(empty, '')
    writeFileSync(invalidUtf8, Buffer.from([0x7b, 0xff, 0x7d]))
    writeFileSync(big, Buffer.alloc(2_000_001, 0x20))
    for (const files of [
      [],
      [good, duplicate],
      [good, malformed],
      [good, empty],
      [good, invalidUtf8],
      [good, big],
      [good, emptyTrials],
      [good, unfinishedPath],
      [good, forgedPath],
      [good, dir],
      [good, join(dir, 'missing')],
    ]) {
      const result = run(...files)
      assert.notEqual(result.status, 0, files.join(' '))
      assert.equal(result.stdout, '')
      assert.notEqual(result.stderr, '')
      assert.ok(!result.stderr.includes(dir))
    }
  })
})
