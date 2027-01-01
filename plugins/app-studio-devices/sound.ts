/** Original generative instrumental for both the offline Web Audio device
 * and the optional macOS output. No samples or recordings are fetched. */
export type Station = 'jazz' | 'sea'
export const sampleRate = 24000
const hz = (key: number) => 440 * 2 ** ((key - 69) / 12)
const tau = Math.PI * 2
const bars = [
  [41, 57, 60, 64, 67],
  [45, 55, 59, 60, 64],
  [38, 53, 57, 60, 64],
  [43, 53, 57, 59, 64],
  [40, 54, 55, 59, 62],
  [45, 55, 60, 64, 71],
  [42, 52, 57, 61, 64],
  [43, 53, 59, 62, 69],
]
export function synth(station: Station) {
  const rate = sampleRate,
    beat = 60 / 82,
    size = Math.round(rate * beat * 4 * bars.length)
  const left = new Float32Array(size),
    right = new Float32Array(size)
  let seed = 86105
  const noise = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 2147483648 - 1
  }
  function tone(key: number, at: number, duration: number, gain: number, pan: number, bass = false) {
    const len = Math.round(rate * duration * beat),
      start = Math.round(at * rate * beat),
      inc = (tau * hz(key)) / rate
    for (let j = 0; j < len; j++) {
      const t = j / rate,
        x = inc * j
      const env =
        (1 - Math.exp(-t * (bass ? 185 : 109))) *
        Math.exp(-t * (bass ? 3.3 : 1.72)) *
        Math.min(1, (len - j) / 1550)
      const m = 0.72 * Math.exp(-3.5 * t)
      const v = bass
        ? Math.sin(x + 0.23 * m * Math.sin(2 * x)) + 0.25 * Math.sin(2 * x) * Math.exp(-2 * t)
        : Math.sin(x + 0.42 * m * Math.sin(2.007 * x)) +
          0.19 * Math.sin(2.003 * x) * m +
          0.08 * Math.sin(3.01 * x) * m
      const k = (start + j) % size
      left[k] += gain * env * v * (1 - pan)
      right[k] += gain * env * v * (1 + pan)
    }
  }
  // Two correlated wave bands and a slow, independent stereo spread.
  let low = 0,
    roll = 0,
    breeze = 0
  for (let i = 0; i < size; i++) {
    const s = (i / size) * tau
    const wind =
      (0.66 + 0.26 * Math.sin(3 * s + 0.8) + 0.08 * Math.cos(7 * s)) *
      (station === 'sea' ? 0.72 : 0.037)
    low += 0.063 * (noise() - low)
    roll += 0.012 * (low - roll)
    breeze += 0.21 * (noise() - breeze)
    const air = (low * 0.38 + roll * 0.59) * wind
    left[i] = air + 0.061 * breeze * wind
    right[i] = air - 0.061 * breeze * wind
  }
  for (const [i, [root, ...chord]] of bars.entries()) {
    const at = i * 4
    if (station === 'sea') {
      tone(chord[2] + 12, at + 0.29, 3.8, 0.031, 0.33)
      if (i % 2) tone(chord[0] + 12, at + 2.35, 2.45, 0.018, -0.46)
      continue
    }
    tone(root, at, 1.8, 0.17, -0.09, true)
    tone(i % 2 ? root + 7 : root + 12, at + 2, 1.39, 0.105, -0.092, true)
    for (const [k, n] of chord.entries()) {
      tone(n, at + (i % 2 ? 0.52 : 0.04) + k * 0.019, 2.48, 0.062, 0.16 - k * 0.085)
      if (k > 0) tone(n, at + 2.65 + k * 0.015, 1.28, 0.034, -0.2)
    }
    const order = [2, 3, 1, 0, 1, 3, 0, 2],
      key = chord[order[i]] + 12
    tone(key, at + (i % 3 === 0 ? 0.66 : 1), 1.6, 0.072, 0.28)
    if (i % 2 === 0) tone(chord[(order[i] + 1) % 4] + 12, at + 1.67, 1.1, 0.045, 0.3)
    if (i % 3 === 1) tone(chord[1] + 12, at + 3.62, 0.74, 0.039, 0.21)
    for (const offset of [0, 1, 1.66, 2, 3, 3.66]) {
      let prev = 0
      const start = Math.round((at + offset) * beat * rate)
      for (let j = 0; j < rate * 0.22; j++) {
        const x = noise(),
          v = (x - prev) * Math.exp(-j / (rate * 0.038)) * (offset % 2 === 1 ? 0.017 : 0.006)
        prev = x
        const k = (start + j) % size
        left[k] += v
        right[k] += 0.66 * v
      }
    }
  }
  for (let i = 0; i < size; i++) {
    const t = Math.min(1, i / 650, (size - i) / 820)
    left[i] *= t
    right[i] *= t
  }
  return [left, right]
}
