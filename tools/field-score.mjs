#!/usr/bin/env node
// Replay exported study records. The tool reports aggregate data only.
import { readFileSync, statSync } from 'node:fs'
import { TextDecoder } from 'node:util'
import { scoreStudy, summarizeStudy } from '../src/field/study.ts'

const maxBytes = 2_000_000
const maximumFiles = 1000
const inputPaths = process.argv.slice(2)

function loadRecord(path) {
  try {
    const stat = statSync(path)
    if (!stat.isFile() || stat.size === 0 || stat.size > maxBytes) throw Error()
    const bytes = readFileSync(path)
    if (!bytes.length || bytes.length > maxBytes) throw Error()
    const record = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    const score = scoreStudy(record)
    if (!score.rows.length) throw Error()
    return { record, score }
  } catch {
    // Avoid leaking the local filename or contents on failure.
    throw Error('无法读取或重放记录，请检查文件格式、事件顺序和大小。')
  }
}

function median(values) {
  if (!values.length) return null
  const sorted = values.slice().sort((a, b) => a - b)
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2
}

function metrics(scores, participant, mode) {
  const relevant = scores.filter((score) => score.participant === participant)
  const rows = relevant.flatMap((score) => score.rows.filter((row) => row.mode === mode))
  const totals = (key) => rows.reduce((sum, row) => sum + (row[key] ?? 0), 0)
  const pairTimes = []
  let pairedInterrupted = 0
  for (const score of relevant) {
    for (const row of score.rows) {
      if (row.mode !== mode || row.outcome !== 'passed') continue
      const other = score.rows.find(
        (candidate) =>
          candidate.pair === row.pair && candidate.mode !== mode && candidate.outcome === 'passed',
      )
      if (!other) continue
      pairTimes.push(row.elapsedMs)
      if (row.interrupted || other.interrupted) pairedInterrupted++
    }
  }
  return {
    mode,
    n: rows.length,
    success: rows.filter((row) => row.outcome === 'passed').length,
    invalid: totals('invalid'),
    moves: totals('moves'),
    extraActions: totals('extraActions'),
    extraActionsMeasured: rows.filter((row) => row.extraActions !== null).length,
    undos: totals('undos'),
    redos: totals('redos'),
    observations: totals('observations'),
    interrupted: rows.filter((row) => row.interrupted).length,
    rejectedSubmits: rows.reduce((sum, row) => sum + row.submits - Number(row.outcome === 'passed'), 0),
    pairedN: pairTimes.length,
    pairedMs: pairTimes.reduce((sum, ms) => sum + ms, 0),
    pairedMedianMs: median(pairTimes),
    pairedInterrupted,
  }
}

try {
  if (!inputPaths.length || inputPaths.length > maximumFiles)
    throw Error('用法：node --import tsx tools/field-score.mjs <record.json> ...，最多 1000 份记录。')
  const inputs = inputPaths.map(loadRecord)
  // summarizeStudy checks duplicate session ids across both participant groups.
  const aggregate = summarizeStudy(inputs.map(({ record }) => record))
  const scores = inputs.map(({ score }) => score)
  const output = Object.fromEntries(
    ['human', 'automation'].map((participant) => [
      participant,
      {
        aggregate: aggregate[participant],
        metrics: ['2d', '3d'].map((mode) => metrics(scores, participant, mode)),
      },
    ]),
  )
  process.stdout.write(JSON.stringify(output, null, 2) + '\n')
} catch (error) {
  process.stderr.write((error instanceof Error ? error.message : '记录汇总失败。') + '\n')
  process.exitCode = 1
}
