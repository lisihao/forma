/** Forma compute ABI 1. Only signed i32 values cross the Worker boundary.
 * The caller supplies a trusted digest, independently of the bytes being checked. */
export type ComputeBudget = {
  maxMemoryBytes: number
  timeoutMs: number
  maxOutputBytes: number
}
export type ComputeEffect = 'show-summary'
export type ComputeRequest = {
  binary: Uint8Array
  digest: string
  budget: ComputeBudget
  input: readonly number[] | null
  allowedEffects: readonly ComputeEffect[]
}
export type ComputeResult =
  | {
      status: 'ok'
      data: { type: 'i32-vector'; values: number[] }
      effects: { type: ComputeEffect }[]
    }
  | { status: 'infeasible' | 'invalid_input' | 'missing_data' | 'timeout' }
