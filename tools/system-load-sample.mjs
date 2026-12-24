/** Read a narrow AppleSmartBattery telemetry subset.
 *
 * These fields are not a documented, stable Apple power API. Values and the
 * accumulator-derived average remain in their original units. The source
 * reflects whole-system supply telemetry with background activity; it does
 * not attribute consumption to a process, CPU, GPU, or application.
 */
import { execFile } from 'node:child_process'
import { performance } from 'node:perf_hooks'

const telemetryFields = [
  'SystemLoad',
  'SystemPowerIn',
  'SystemCurrentIn',
  'SystemVoltageIn',
  'SystemLoadAccumulatorCount',
  'AccumulatedSystemLoad',
]
const fields = [...telemetryFields, 'IsCharging']
const integers = new Set(['SystemLoadAccumulatorCount', 'AccumulatedSystemLoad'])
const nonnegative = new Set([
  'SystemLoad',
  'SystemPowerIn',
  'SystemVoltageIn',
  'SystemLoadAccumulatorCount',
  'AccumulatedSystemLoad',
])

function execute(path, args, input) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      path,
      args,
      { encoding: 'utf8', timeout: 5000, maxBuffer: 2_000_000 },
      (error, stdout) => (error ? reject(Error('系统遥测读取失败')) : resolve(stdout)),
    )
    // The registry plist is kept in memory and sent only to plutil. Neither
    // the plist nor stderr or other battery properties are persisted.
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

async function readSystemLoad() {
  if (process.platform !== 'darwin') throw Error('此系统不提供 AppleSmartBattery')
  const plist = await execute('/usr/sbin/ioreg', ['-ar', '-c', 'AppleSmartBattery'])
  const values = await Promise.all(
    fields.map(async (field) => {
      const key = field === 'IsCharging' ? field : 'PowerTelemetryData.' + field
      try {
        return (
          await execute('/usr/bin/plutil', ['-extract', '0.' + key, 'raw', '-o', '-', '-'], plist)
        ).trim()
      } catch {
        return null
      }
    }),
  )
  return Object.fromEntries(fields.map((field, i) => [field, values[i]]))
}

function sanitise(raw, elapsedMs) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const sample = { elapsedMs }
  const missing = []
  const malformed = []
  for (const field of fields) {
    const descriptor = Object.getOwnPropertyDescriptor(source, field)
    const input = descriptor && 'value' in descriptor ? descriptor.value : null
    if (input === null || input === undefined || input === '') {
      sample[field] = null
      missing.push(field)
      continue
    }
    if (field === 'IsCharging') {
      const boolean =
        input === true || input === 'true' ? true : input === false || input === 'false' ? false : null
      sample[field] = boolean
      if (boolean === null) malformed.push(field)
      continue
    }
    // plutil emits a primitive decimal string. Never coerce objects, empty
    // strings, scientific notation, infinity, or unsafe integers.
    const number =
      typeof input === 'number'
        ? input
        : typeof input === 'string' && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(input)
          ? Number(input)
          : NaN
    if (
      !Number.isFinite(number) ||
      Math.abs(number) > Number.MAX_SAFE_INTEGER ||
      (integers.has(field) && !Number.isSafeInteger(number)) ||
      (nonnegative.has(field) && number < 0)
    ) {
      sample[field] = null
      malformed.push(field)
    } else sample[field] = number
  }
  return { sample, missing, malformed }
}

function summarise(entries, readFailures, started, ended, intervalMs, truncated) {
  const samples = entries.map(({ sample }) => sample)
  const reasons = new Set()
  if (readFailures) reasons.add('read_failed')
  if (entries.some((e) => e.missing.length)) reasons.add('missing_field')
  if (entries.some((e) => e.malformed.length)) reasons.add('malformed_field')
  if (samples.length < 2) reasons.add('insufficient_samples')
  if (truncated) reasons.add('sample_limit_reached')
  let duplicateSamples = 0
  let duplicateAccumulators = 0
  let repeatedCounters = 0
  let counterAdvances = 0
  let counterRollback = false
  let accumulatorRollback = false
  let inconsistentPair = false
  let clockRollback =
    ended < started ||
    samples.some((sample) => sample.elapsedMs < 0 || sample.elapsedMs > ended - started)
  let longGaps = 0
  let maxGapMs = 0
  const staleLimitMs = Math.max(intervalMs * 3, 3000)
  let lastCounterChangeMs = samples[0]?.elapsedMs ?? 0
  let longestUnchangedMs = 0
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1],
      b = samples[i]
    const gap = b.elapsedMs - a.elapsedMs
    if (gap < 0) clockRollback = true
    maxGapMs = Math.max(maxGapMs, gap)
    if (gap > intervalMs * 3 + 1000) longGaps++
    if (
      a.SystemLoadAccumulatorCount === null ||
      b.SystemLoadAccumulatorCount === null ||
      a.AccumulatedSystemLoad === null ||
      b.AccumulatedSystemLoad === null
    )
      continue
    const count = b.SystemLoadAccumulatorCount - a.SystemLoadAccumulatorCount
    const load = b.AccumulatedSystemLoad - a.AccumulatedSystemLoad
    if (count > 0) {
      counterAdvances++
      longestUnchangedMs = Math.max(longestUnchangedMs, b.elapsedMs - lastCounterChangeMs)
      lastCounterChangeMs = b.elapsedMs
    }
    if (count < 0) counterRollback = true
    if (load < 0) accumulatorRollback = true
    if (count === 0) {
      repeatedCounters++
      if (load === 0) {
        duplicateAccumulators++
        if (fields.every((field) => a[field] === b[field])) duplicateSamples++
      } else inconsistentPair = true
    }
  }
  if (counterRollback) reasons.add('counter_rollback')
  if (accumulatorRollback) reasons.add('accumulator_rollback')
  if (inconsistentPair) reasons.add('accumulator_changed_without_count')
  if (clockRollback) reasons.add('clock_rollback')
  if (samples.length)
    longestUnchangedMs = Math.max(longestUnchangedMs, samples.at(-1).elapsedMs - lastCounterChangeMs)
  if (longestUnchangedMs > staleLimitMs) reasons.add('stale_counter')
  const chargeStates = [...new Set(samples.map((sample) => sample.IsCharging))]
  if (chargeStates.includes(null)) reasons.add('charging_unknown')
  if (chargeStates.includes(true) && chargeStates.includes(false)) reasons.add('charging_changed')
  const first = samples[0],
    last = samples.at(-1)
  const counterDelta =
    first &&
    last &&
    first.SystemLoadAccumulatorCount !== null &&
    last.SystemLoadAccumulatorCount !== null
      ? last.SystemLoadAccumulatorCount - first.SystemLoadAccumulatorCount
      : null
  const accumulatedDelta =
    first && last && first.AccumulatedSystemLoad !== null && last.AccumulatedSystemLoad !== null
      ? last.AccumulatedSystemLoad - first.AccumulatedSystemLoad
      : null
  if (counterDelta !== null && counterDelta <= 0) reasons.add('counter_not_advanced')
  if (counterDelta > 0 && accumulatedDelta === 0) reasons.add('accumulator_not_advanced')
  if (samples.some((sample) => sample.SystemPowerIn > 0 && sample.SystemVoltageIn === 0))
    reasons.add('input_voltage_inconsistent')
  const ratios = samples
    .filter(
      (sample) =>
        Number.isFinite(sample.SystemPowerIn) &&
        sample.SystemPowerIn > 0 &&
        Number.isFinite(sample.SystemVoltageIn) &&
        sample.SystemVoltageIn > 0 &&
        Number.isFinite(sample.SystemCurrentIn),
    )
    .map((sample) => (sample.SystemVoltageIn * sample.SystemCurrentIn) / sample.SystemPowerIn)
    .filter(Number.isFinite)
    .sort((a, b) => a - b)
  const median = ratios.length
    ? (ratios[Math.floor((ratios.length - 1) / 2)] + ratios[Math.floor(ratios.length / 2)]) / 2
    : null
  const mean = {}
  for (const field of telemetryFields) {
    if (integers.has(field)) continue
    const usable = samples.map((sample) => sample[field]).filter((value) => value !== null)
    mean[field] = usable.length ? usable.reduce((sum, value) => sum + value / usable.length, 0) : null
  }
  const valid = reasons.size === 0
  return {
    scope: 'whole_system_supply_proxy',
    limitation: '整体供电遥测代理，包含后台活动，不能归因 CPU、GPU 或单个软件。',
    units: '原始字段，单位未确认；电压乘电流与输入功率的比值只用于量级核对。',
    intervalMs,
    durationMs: Math.max(0, ended - started),
    samples,
    validity: {
      valid,
      validMeaning: '仅表示字段和计数器通过采样检查，未证明底层累积区间与工作负载时间对齐。',
      reasons: [...reasons],
      missingFields: [...new Set(entries.flatMap((e) => e.missing))],
      malformedFields: [...new Set(entries.flatMap((e) => e.malformed))],
      readFailures,
      repeatedCounters,
      counterAdvances,
      duplicateSamples,
      duplicateAccumulators,
      longestUnchangedMs,
      staleLimitMs,
      counterRollback,
      accumulatorRollback,
      charging: chargeStates.length === 1 && chargeStates[0] !== null ? chargeStates[0] : null,
      counterDelta,
      accumulatedDelta,
      longGaps,
      maxGapMs,
      truncated,
    },
    average: {
      // These means give equal weight to captured readings, not elapsed time.
      rawCapturedReadings: mean,
      // Counter-weighted mean between the captured register values. The
      // undocumented firmware update cadence prevents asserting that these
      // values cover precisely the wall-clock workload window.
      rawAccumulatorPerCount:
        valid && counterDelta > 0 && accumulatedDelta !== null ? accumulatedDelta / counterDelta : null,
    },
    inputCrossCheck: {
      rawCurrentTimesVoltageDividedByPowerMedian: median,
      rawRatioMin: ratios.length ? ratios[0] : null,
      rawRatioMax: ratios.length ? ratios.at(-1) : null,
      samples: ratios.length,
      interpretation: '原始量之比，不能据此确立单位或计算瓦数。',
    },
  }
}

/** Start immediately. stop() waits for any active read and captures a final
 * snapshot. The read and clock options support deterministic offline tests. */
export function startSystemLoadSample(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw Error('采样选项无效')
  const {
    intervalMs = 1000,
    maxSamples = 3600,
    read = readSystemLoad,
    now = () => performance.now(),
  } = options
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 50 || intervalMs > 60_000)
    throw Error('采样间隔须为 50 至 60000 毫秒')
  if (!Number.isSafeInteger(maxSamples) || maxSamples < 2 || maxSamples > 3600)
    throw Error('采样数量上限须为 2 至 3600')
  if (typeof read !== 'function' || typeof now !== 'function') throw Error('采样来源或时钟无效')
  const started = now()
  if (!Number.isFinite(started)) throw Error('采样时钟无效')
  const entries = []
  let readFailures = 0,
    truncated = false
  let phase = 'running',
    timer,
    active,
    stopping
  async function take() {
    if (entries.length >= maxSamples) {
      truncated = true
      return
    }
    try {
      const raw = await read()
      const time = now()
      if (!Number.isFinite(time)) throw Error('采样时钟无效')
      entries.push(sanitise(raw, time - started))
    } catch {
      readFailures++
    }
  }
  function pump() {
    active = take().finally(() => {
      active = undefined
      if (phase === 'running' && entries.length < maxSamples) timer = setTimeout(pump, intervalMs)
    })
  }
  pump()
  return {
    stop() {
      if (stopping) return stopping
      phase = 'stopping'
      clearTimeout(timer)
      stopping = (async () => {
        await active
        await take()
        const ended = now()
        if (!Number.isFinite(ended)) throw Error('采样时钟无效')
        phase = 'stopped'
        return summarise(entries, readFailures, started, ended, intervalMs, truncated)
      })()
      return stopping
    },
  }
}
