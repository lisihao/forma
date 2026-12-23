/** Compare products of the decimal readings as printed, without an
 * intermediate binary64 product. Useful for auditing discrete thresholds.
 * Does not recover digits already lost before the readings arrived. */
type Decimal = { coefficient: bigint; exponent: number }
function decimal(value: number): Decimal {
  if (!Number.isFinite(value)) throw RangeError('需要有限十进制数')
  const [mantissa, e] = String(value).split('e')
  const [whole, part = ''] = mantissa.split('.')
  return { coefficient: BigInt(whole + part), exponent: Number(e ?? 0) - part.length }
}
function product(ns: readonly number[]): Decimal {
  if (!Array.isArray(ns) || !ns.length || ns.length > 12) throw RangeError('需要 1 到 12 个因子')
  let coefficient = 1n,
    exponent = 0
  for (const n of ns) {
    const v = decimal(n)
    coefficient *= v.coefficient
    exponent += v.exponent
  }
  return { coefficient, exponent }
}
/** True if the left product plus optional reserves fits the right product. */
export function fitsDecimal(
  left: readonly number[],
  right: readonly number[],
  reserve: readonly number[] = [0],
): boolean {
  const a = product(left),
    b = product(right),
    c = product(reserve)
  const scale = Math.min(a.exponent, b.exponent, c.exponent)
  const align = (d: Decimal) => d.coefficient * 10n ** BigInt(d.exponent - scale)
  return align(a) + align(c) <= align(b)
}
