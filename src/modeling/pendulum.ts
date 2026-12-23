/** Ideal, undamped simple pendulum. One beat is one half-cycle. */
export type PendulumInput = { bpm: number; a: number }

const gravity = 9.81
const minAngle = Math.PI / 180
const maxAngle = Math.PI / 3
const pi = '3.141592653589793'
// Period multiplier through the eighth power of the release angle in radians.
const correction = '(1+a*a*(1/16+a*a*(11/3072+a*a*(173/737280+a*a*22931/1321205760))))'

/** Both expressions accept only bpm and a; check valid before evaluating length. */
export const pendulumProgram = {
  valid: `(bpm>=60)*(bpm<=200)*(a>=${minAngle})*(a<=${maxAngle})`,
  outputs: { length: `3600*9.81/(${pi}*${pi}*bpm*bpm*${correction}*${correction})` },
}

function inDomain(input: PendulumInput): boolean {
  return (
    input != null &&
    Number.isFinite(input.bpm) &&
    Number.isFinite(input.a) &&
    input.bpm >= 60 &&
    input.bpm <= 200 &&
    input.a >= minAngle &&
    input.a <= maxAngle
  )
}

/** Convert an amplitude in degrees to radians, rejecting out-of-domain inputs. */
export function pendulumInputs(bpm: number, degrees: number): PendulumInput {
  if (
    !Number.isFinite(bpm) ||
    bpm < 60 ||
    bpm > 200 ||
    !Number.isFinite(degrees) ||
    degrees < 1 ||
    degrees > 60
  ) {
    throw new RangeError('Expected 60–200 BPM and an amplitude of 1–60 degrees')
  }
  return { bpm, a: (degrees * Math.PI) / 180 }
}

// Composite Simpson integration of K(k): independent of the candidate series.
function ellipticK(a: number): number {
  const k = Math.sin(a / 2)
  const n = 128
  const h = Math.PI / (2 * n)
  let sum = 0
  for (let i = 0; i <= n; i++) {
    const s = Math.sin(i * h)
    sum += (i === 0 || i === n ? 1 : i % 2 === 0 ? 2 : 4) / Math.sqrt(1 - k * k * s * s)
  }
  return (sum * h) / 3
}

/** Check the proposed length against the integral, with a 0.001 BPM tolerance. */
export function verifyPendulum(
  input: PendulumInput,
  length: number,
): {
  ok: boolean
  actualBpm: number
  errorBpm: number
  reason: string
} {
  if (!inDomain(input))
    return { ok: false, actualBpm: NaN, errorBpm: NaN, reason: 'Input is outside the model domain' }
  if (!Number.isFinite(length) || length <= 0)
    return { ok: false, actualBpm: NaN, errorBpm: NaN, reason: 'Length must be finite and positive' }
  const actualBpm = (30 * Math.sqrt(gravity / length)) / ellipticK(input.a)
  if (!Number.isFinite(actualBpm) || actualBpm <= 0)
    return { ok: false, actualBpm, errorBpm: NaN, reason: 'Length is outside the numeric range' }
  const errorBpm = Math.abs(actualBpm - input.bpm)
  const ok = errorBpm <= 0.001
  return { ok, actualBpm, errorBpm, reason: ok ? 'Within 0.001 BPM' : 'Tempo error exceeds 0.001 BPM' }
}

/** Angle at elapsed seconds, released from rest at +a. Negative time is allowed.
 * Phase is reduced by the independently integrated period, then an RK4 solve
 * is bounded to one quarter-cycle; it does not accumulate frame-to-frame error.
 */
export function pendulumPose(input: PendulumInput, length: number, seconds: number): number {
  if (!inDomain(input)) throw new RangeError('Input is outside the model domain')
  if (!Number.isFinite(length) || length <= 0 || !Number.isFinite(seconds))
    throw new RangeError('Length and time must be finite; length must be positive')
  const k = ellipticK(input.a)
  const quarter = k * Math.sqrt(length / gravity)
  const period = 4 * quarter
  if (!Number.isFinite(period) || quarter <= 0)
    throw new RangeError('Length is outside the numeric range')
  const remainder = seconds % period
  const phase = remainder < 0 ? remainder + period : remainder
  const q = Math.min(3, Math.floor(phase / quarter))
  const fraction =
    q === 0
      ? phase / quarter
      : q === 1
        ? (2 * quarter - phase) / quarter
        : q === 2
          ? (phase - 2 * quarter) / quarter
          : (period - phase) / quarter
  const steps = 128
  const h = (k * fraction) / steps
  let angle = input.a
  let velocity = 0
  for (let i = 0; i < steps; i++) {
    const a1 = -Math.sin(angle)
    const v2 = velocity + (h * a1) / 2
    const a2 = -Math.sin(angle + (h * velocity) / 2)
    const v3 = velocity + (h * a2) / 2
    const a3 = -Math.sin(angle + (h * v2) / 2)
    const v4 = velocity + h * a3
    const a4 = -Math.sin(angle + h * v3)
    angle += (h * (velocity + 2 * v2 + 2 * v3 + v4)) / 6
    velocity += (h * (a1 + 2 * a2 + 2 * a3 + a4)) / 6
  }
  return q === 1 || q === 2 ? -angle : angle
}
