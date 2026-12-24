import type { Dimension } from './expression'

/** Parse named units without implicit conversion. */
export function symbolicDimension(x: unknown): Dimension {
  if (typeof x !== 'string' || x.length > 128 || !x.length) throw new Error('无效单位')
  if (x === '1') return {}
  const parts = x.split(/([*/])/)
  const result: Record<string, number> = Object.create(null)
  let sign = 1
  for (let i = 0; i < parts.length; i++) {
    if (i % 2) {
      sign = parts[i] === '/' ? -1 : 1
      continue
    }
    const m = /^([A-Za-z][A-Za-z0-9]{0,31})(?:\^(-?[1-9][0-9]?))?$/.exec(parts[i])
    if (!m || Object.hasOwn(Object.prototype, m[1])) throw new Error(`无效单位：${x}`)
    result[m[1]] = (result[m[1]] ?? 0) + sign * Number(m[2] ?? 1)
    if (Math.abs(result[m[1]]) > 100) throw new Error('单位指数过大')
    if (!result[m[1]]) delete result[m[1]]
  }
  return result
}
