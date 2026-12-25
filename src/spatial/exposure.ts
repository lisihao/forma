/** Meter the linear image, before tone mapping. A log average favours the centre
 * without letting a small specular reflection set the entire exposure. */
export const meterWidth = 16,
  meterHeight = 12
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x))
export function exposureTarget(samples: Uint8Array) {
  if (samples.length !== meterWidth * meterHeight * 4) throw Error('Invalid light meter grid')
  let weight = 0,
    logSum = 0,
    bright = 0
  for (let y = 0; y < meterHeight; y++)
    for (let x = 0; x < meterWidth; x++) {
      const rad = ((x + 0.5) / meterWidth - 0.5) ** 2 + ((y + 0.5) / meterHeight - 0.5) ** 2
      const w = 0.22 + Math.exp(-8 * rad)
      const i = (y * meterWidth + x) * 4
      const stops = samples[i] * (14 / 255) - 10
      logSum += w * clamp(stops, -6.8, 1.7)
      bright += (w * samples[i + 1]) / 255
      weight += w
    }
  return clamp(0.57 * (Math.log2(0.126) - logSum / weight) - (0.7 * bright) / weight, -1.1, 1.85)
}

type Response = { phase: 'locked' } | { phase: 'adapting'; last: number; speed: number }
/** Critically damped response in stops. The analytic step is stable at slow
 * refresh rates. Only a new meter reading can wake a settled exposure. */
export class Exposure {
  ev = 0
  target = 0
  private response: Response = { phase: 'locked' }
  get moving() {
    return this.response.phase === 'adapting'
  }
  read(target: number, now: number) {
    if (!Number.isFinite(target) || !Number.isFinite(now)) throw Error('Non-finite meter reading')
    if (Math.abs(target - this.target) < 0.075) return
    this.target = target
    if (!this.moving) this.response = { phase: 'adapting', last: now, speed: 0 }
  }
  advance(now: number) {
    const s = this.response
    if (s.phase === 'locked' || now <= s.last) return
    const dt = (now - s.last) * 0.001
    const error = this.ev - this.target,
      omega = error > 0 ? 14 : 10
    const slope = s.speed + omega * error,
      decay = Math.exp(-omega * dt)
    this.ev = this.target + (error + slope * dt) * decay
    s.speed = (s.speed - omega * slope * dt) * decay
    s.last = now
    if (Math.abs(this.target - this.ev) < 0.008 && Math.abs(s.speed) < 0.08) {
      this.ev = this.target
      this.response = { phase: 'locked' }
    }
  }
}
