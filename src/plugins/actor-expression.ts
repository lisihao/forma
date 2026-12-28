import type { ActorPerformance } from './types'

export function easeIn(a: number, b: number, t: number) {
  const p = Math.min(1, Math.max(0, (t - a) / (b - a)))
  return p * p * (3 - 2 * p)
}

/** Lids close faster than they open. The clock belongs to the host, even for speech. */
export function blinkAt(seconds: number) {
  return easeIn(0, 0.076, seconds) * (1 - easeIn(0.093, 0.219, seconds))
}

/** Symmetric ARKit-style coefficients. No silent periodic animation or ambient speech. */
export function expressionAt(cue: ActorPerformance, seconds: number) {
  const t = seconds - cue.startedAt
  const remaining = cue.grip ? Infinity : (cue.durationMs ?? 2400) / 1000 - t
  const weight = easeIn(0, 0.32, t) * easeIn(0, 0.42, remaining)
  const brow = cue.mood ?? 'neutral'
  const speaking = cue.intent === 'speak' || !!cue.line
  // A syllable clock drives the jaw independently of the brow and eyelids.
  const time = t - (cue.intent === 'point' ? 0.48 : 0.09)
  const index = Math.floor(time / 0.182)
  const syllable = cue.line?.[index]
  const voiced = !cue.line || (!!syllable && !/[，。！、：？,.!?\s]/u.test(syllable))
  const phase = time / 0.182 - index
  const jawOpen =
    speaking && voiced && time >= 0
      ? weight *
        (0.53 + 0.27 * Math.sin(index * 4.3 + 0.7)) *
        (0.17 + 0.83 * Math.sin(Math.PI * phase) ** 2)
      : 0
  return {
    weight,
    jawOpen,
    mouthSmile: brow === 'happy' ? weight : 0,
    eyeBlink: Math.max(blinkAt(t - 0.19), blinkAt(t - 2.83)) * easeIn(0, 0.2, remaining),
    browInnerUp: brow === 'concerned' ? weight : brow === 'surprised' ? 0.55 * weight : 0,
    browDown: brow === 'focused' ? weight : 0,
    eyeWide: brow === 'surprised' ? weight : 0,
    eyeSquint: brow === 'happy' ? weight : brow === 'focused' ? 0.38 * weight : 0,
  }
}
