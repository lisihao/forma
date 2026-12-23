import { type Problem, fitsDecimal } from '../../src/modeling'
import { exam } from './problem'

/** Extra guard prompted by a counterexample shared by the first verifier
 * and second candidate. Check n and n+1 exactly for decimal input magnitudes.
 * Monotonicity of both resource costs makes these two tests sufficient. */
export const trailProblem: Problem = {
  spec: exam.spec,
  witnesses: [
    ...exam.witnesses,
    ...[0.3, 0.6, 1.5, 65.1].map((daylight) => ({
      lapMeters: 100,
      pace: 3,
      daylight,
      carried: 3000,
      reserve: 0,
      consumption: 50,
    })),
  ],
  verify(i, out) {
    if (i.carried < i.reserve || !out)
      return { ok: i.carried < i.reserve && !out, reason: '出发储备检查' }
    const { laps: n } = out
    const enough = (k: number) =>
      fitsDecimal([k, i.lapMeters, i.pace], [1000, i.daylight]) &&
      fitsDecimal([k, i.lapMeters, i.consumption], [1000, i.carried], [1000, i.reserve])
    if (!Number.isInteger(n) || !enough(n) || enough(n + 1))
      return { ok: false, reason: '按十进制读数逐项核对，整数圈数未达到可行最大值' }
    const km = (n * i.lapMeters) / 1000
    const ok =
      Math.abs(out.distance - km) < 1e-8 &&
      Math.abs(out.waterLeft - i.carried + km * i.consumption) < 1e-8 &&
      Math.abs(out.daylightLeft - i.daylight + km * i.pace) < 1e-8
    return { ok, reason: ok ? '本圈可行，再走一圈将超限' : '行程余量与圈数不一致' }
  },
}
