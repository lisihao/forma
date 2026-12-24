export type SystemLoadSample = {
  elapsedMs: number
  SystemLoad: number | null
  SystemPowerIn: number | null
  SystemCurrentIn: number | null
  SystemVoltageIn: number | null
  SystemLoadAccumulatorCount: number | null
  AccumulatedSystemLoad: number | null
  IsCharging: boolean | null
}

export type SystemLoadResult = {
  scope: 'whole_system_supply_proxy'
  limitation: string
  units: string
  intervalMs: number
  durationMs: number
  samples: SystemLoadSample[]
  validity: {
    valid: boolean
    validMeaning: string
    reasons: string[]
    missingFields: string[]
    malformedFields: string[]
    readFailures: number
    repeatedCounters: number
    counterAdvances: number
    duplicateSamples: number
    duplicateAccumulators: number
    longestUnchangedMs: number
    staleLimitMs: number
    counterRollback: boolean
    accumulatorRollback: boolean
    charging: boolean | null
    counterDelta: number | null
    accumulatedDelta: number | null
    longGaps: number
    maxGapMs: number
    truncated: boolean
  }
  average: {
    rawCapturedReadings: {
      SystemLoad: number | null
      SystemPowerIn: number | null
      SystemCurrentIn: number | null
      SystemVoltageIn: number | null
    }
    rawAccumulatorPerCount: number | null
  }
  inputCrossCheck: {
    rawCurrentTimesVoltageDividedByPowerMedian: number | null
    rawRatioMin: number | null
    rawRatioMax: number | null
    samples: number
    interpretation: string
  }
}

export type SystemLoadOptions = {
  intervalMs?: number
  maxSamples?: number
  read?: () => unknown | Promise<unknown>
  now?: () => number
}

export function startSystemLoadSample(options?: SystemLoadOptions): {
  stop(): Promise<SystemLoadResult>
}
