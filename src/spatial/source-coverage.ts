import type { FurnitureItem } from './furniture-page'
import { renderable } from './upholstery'

export function sourcePriceFen(item: Pick<FurnitureItem, 'price' | 'currency'>) {
  const value = item.price
  if (
    item.currency !== 'CNY' ||
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value <= 0 ||
    value > 1e9
  )
    return
  const scaled = value * 100,
    rounded = Math.round(scaled)
  if (
    rounded <= 0 ||
    Math.abs(scaled - rounded) > Math.max(1e-6, Number.EPSILON * Math.abs(scaled) * 2)
  )
    return
  return rounded
}

/** The size of a JSON-LD list is not a pagination cursor. A matching
 * cardinality does not prove the site has no more variants or pages. */
export function sourceCoverage(data: {
  items: readonly FurnitureItem[]
  total?: number
  failed: number
  skipped: number
}) {
  if (
    !data ||
    !Array.isArray(data.items) ||
    data.items.length > 1500 ||
    [data.failed, data.skipped, ...(data.total === undefined ? [] : [data.total])].some(
      (n) => !Number.isSafeInteger(n) || n < 0 || n > 1_000_000,
    )
  )
    throw Error('商品覆盖数据无效')
  const seen = new Set<string>()
  const evidence = data.items.map((item) => {
    if (!item || typeof item.id !== 'string' || !item.id || seen.has(item.id))
      throw Error('商品身份缺失或重复')
    seen.add(item.id)
    const dimensions = renderable(item)
    const priced = sourcePriceFen(item) !== undefined
    return { id: item.id, dimensions, priced, heightKnown: dimensions && item.height !== undefined }
  })
  const found = evidence.length,
    reported = data.total
  return {
    found,
    reported,
    coverage:
      reported === undefined
        ? 'unknown'
        : reported < found
          ? 'inconsistent'
          : reported === found
            ? 'count-matched'
            : 'partial',
    dimensions: evidence.filter((r) => r.dimensions).length,
    inferredHeights: evidence.filter((r) => r.dimensions && !r.heightKnown).length,
    unpriced: evidence.filter((r) => !r.priced).length,
    measuredAndPriced: evidence.filter((r) => r.dimensions && r.priced).length,
    failed: data.failed,
    skipped: data.skipped,
    paginationVerified: false,
    evidence,
  } as const
}
