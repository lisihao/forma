export type Viewpoint = {
  by: 'walk' | 'drone'
  at: [number, number, number, number, number, number]
  sun: number
}

function valid(value: Viewpoint): boolean {
  return (
    (value.by === 'walk' || value.by === 'drone') &&
    Array.isArray(value.at) &&
    value.at.length === 6 &&
    value.at.every(Number.isFinite) &&
    Math.abs(value.at[4]) <= Math.PI / 2 &&
    value.at[5] >= 0.65 &&
    value.at[5] <= 3 &&
    Number.isInteger(value.sun) &&
    value.sun >= 0 &&
    value.sun < 1440
  )
}

/** Decimal string conversion preserves the exact IEEE-754 values on round trip. */
export function encodeViewpoint(value: Viewpoint): string {
  if (!valid(value)) throw new RangeError('Invalid viewpoint')
  return `#at=${value.at.join(',')}&sun=${value.sun}&by=${value.by}`
}

export function parseViewpoint(hash: string): Viewpoint | undefined {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash)
  if (['at', 'sun', 'by'].some((key) => params.getAll(key).length !== 1)) return undefined
  const parts = params.get('at')!.split(',')
  const sun = params.get('sun')!
  if (parts.length !== 6 || [...parts, sun].some((part) => !part.trim())) return undefined
  const value = { at: parts.map(Number), sun: Number(sun), by: params.get('by') } as Viewpoint
  return valid(value) ? value : undefined
}
