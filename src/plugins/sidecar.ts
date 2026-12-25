/** Browser-safe wire contract. Sidecars are separate programs, never runtime imports. */
import { z } from 'zod'

export const SIDECAR_VERSION = 1 as const
export const SIDECAR_MAX_BYTES = 1024 * 1024
const token = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9._:-]+$/)
const timestamp = z.number().int().safe().nonnegative()
export const sidecarRequestSchema = z.strictObject({
  version: z.literal(SIDECAR_VERSION),
  id: token,
  operation: token,
  expiresAt: timestamp,
  payload: z.json(),
})
export const sidecarResponseSchema = z.discriminatedUnion('status', [
  z.strictObject({
    version: z.literal(SIDECAR_VERSION),
    id: token,
    operation: token,
    status: z.literal('ok'),
    result: z.json(),
  }),
  z.strictObject({
    version: z.literal(SIDECAR_VERSION),
    id: token,
    operation: token,
    status: z.literal('error'),
    error: z.strictObject({ code: token, message: z.string().min(1).max(4096) }),
  }),
])
export type SidecarRequest = z.infer<typeof sidecarRequestSchema>
export type SidecarResponse = z.infer<typeof sidecarResponseSchema>
export type SidecarErrorCode =
  'invalid' | 'too_large' | 'expired' | 'mismatch' | 'timeout' | 'cancelled' | 'transport' | 'remote'
export class SidecarError extends Error {
  readonly code: SidecarErrorCode
  constructor(code: SidecarErrorCode, message: string) {
    super(message)
    this.name = 'SidecarError'
    this.code = code
  }
}

/** Limit the serialized UTF-8 representation, including the envelope. */
export function encodeSidecar(value: unknown, maxBytes = SIDECAR_MAX_BYTES): string {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1)
    throw new SidecarError('invalid', 'Invalid byte limit')
  let text: string | undefined
  try {
    text = JSON.stringify(value)
  } catch {
    throw new SidecarError('invalid', 'Value is not JSON serializable')
  }
  if (text === undefined) throw new SidecarError('invalid', 'Value is not JSON serializable')
  if (new TextEncoder().encode(text).byteLength > maxBytes)
    throw new SidecarError('too_large', 'Sidecar message exceeds byte limit')
  return text
}

export function parseSidecarRequest(value: unknown, now = Date.now()): SidecarRequest {
  const parsed = sidecarRequestSchema.safeParse(value)
  if (!parsed.success) throw new SidecarError('invalid', 'Invalid sidecar request')
  if (parsed.data.expiresAt <= now) throw new SidecarError('expired', 'Sidecar request expired')
  return parsed.data
}

export function parseSidecarResponse(
  value: unknown,
  request: SidecarRequest,
  now = Date.now(),
): SidecarResponse {
  if (request.expiresAt <= now)
    throw new SidecarError('expired', 'Sidecar response arrived after deadline')
  const parsed = sidecarResponseSchema.safeParse(value)
  if (!parsed.success) throw new SidecarError('invalid', 'Invalid sidecar response')
  if (parsed.data.id !== request.id || parsed.data.operation !== request.operation)
    throw new SidecarError('mismatch', 'Sidecar response does not match request')
  return parsed.data
}
