import { modelBill, type ModelBill } from '../world-ir/compiler'

export type PlannerMode =
  | { source: 'offline_rule' }
  | { source: 'real_model'; settings: Record<string, string> }
  | { source: 'replay'; plan: unknown }
  | { source: 'replay'; loopback: Record<string, string> }

export type PlannerTelemetry = {
  source: PlannerMode['source']
  calls: number
  inputTokens: number | null
  outputTokens: number | null
  elapsedMs: number
  sliceBytes: number
  fullWorldIRBytes: number
  failures: number
  requests: number
  simulatedUsage: { input: number; output: number } | null
  bill: ModelBill | null
}

/** One meter belongs to one planner operation. It never records prompts or settings. */
export class PlannerMeter {
  private readonly started = performance.now()
  private slice = 0
  private full = 0
  private requests = 0
  private usage: { input: number; output: number } | null = null
  private model = 'configured-model'
  private readonly source: PlannerMode['source']
  private readonly secret: string | undefined

  constructor(mode: PlannerMode | { source: 'replay' }) {
    this.source = mode.source
    this.secret = mode.source === 'real_model' ? mode.settings.apiKey : undefined
    if (mode.source === 'real_model') this.servedModel(mode.settings.model)
  }
  measure(sliceBytes: number, fullWorldIRBytes: number): void {
    if (
      !Number.isSafeInteger(sliceBytes) ||
      sliceBytes < 0 ||
      !Number.isSafeInteger(fullWorldIRBytes) ||
      fullWorldIRBytes < 0
    )
      throw Error('Invalid planner byte measurement')
    this.slice = sliceBytes
    this.full = fullWorldIRBytes
  }
  requestStarted(): void {
    this.requests++
  }
  recordUsage(value: { input: number; output: number }): void {
    this.usage = value
  }
  servedModel(name: string | undefined): void {
    // Never copy arbitrary provider text or configuration into telemetry.
    if (
      name &&
      (!this.secret || !name.includes(this.secret)) &&
      /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,255}$/.test(name)
    )
      this.model = name
  }
  finish(failure?: string): PlannerTelemetry {
    const elapsedMs = Math.max(0, performance.now() - this.started)
    const real = this.source === 'real_model'
    const calls = real ? this.requests : 0
    const bill = calls
      ? modelBill.parse({
          provider: 'openai-compat',
          model: this.model,
          mode: 'http',
          calls: [{ elapsedMs, usage: this.usage }],
        })
      : null
    return {
      source: this.source,
      calls,
      inputTokens: real ? (this.usage?.input ?? null) : 0,
      outputTokens: real ? (this.usage?.output ?? null) : 0,
      elapsedMs,
      sliceBytes: this.slice,
      fullWorldIRBytes: this.full,
      failures: failure === undefined ? 0 : 1,
      requests: this.requests,
      simulatedUsage: this.source === 'replay' ? this.usage : null,
      bill,
    }
  }
}
