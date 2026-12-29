// @ts-nocheck -- AssemblyScript source compiled by asc, not TypeScript.

// Ordered shelf placement avoiding the mask. Minimize sum(abs(preferred-slot)*weight).
// Input: [count, width, blockedMask, ...preferred,weight].
// Output: [showSummary, cost, ...slot,1,weight]. Ties choose the earliest slots.
function address(item: i32, slot: i32): i32 { return 12288 + 4 * (item * 25 + slot) }

export function run(p: i32, n: i32, o: i32): i32 {
  if (n < 3) return -2
  const count = load<i32>(p), width = load<i32>(p + 4), mask = load<i32>(p + 8)
  if (count < 1 || count > 16 || width < 1 || width > 24 || mask < 0 ||
      (mask >>> width) != 0) return -1
  if (n < 3 + count * 2) return -2
  if (n != 3 + count * 2) return -1
  for (let i = 0; i < count; i++) {
    const preferred = load<i32>(p + 12 + i * 8), weight = load<i32>(p + 16 + i * 8)
    if (preferred < 0 || preferred >= width || weight < 1 || weight > 10000) return -1
  }
  const inf = 1000000000
  for (let slot = 0; slot <= width; slot++) store<i32>(address(count, slot), 0)
  for (let i = count - 1; i >= 0; i--) {
    const preferred = load<i32>(p + 12 + i * 8), weight = load<i32>(p + 16 + i * 8)
    store<i32>(address(i, width), inf)
    for (let slot = width - 1; slot >= 0; slot--) {
      const skip = load<i32>(address(i, slot + 1))
      const here = (mask & (1 << slot)) != 0 ? inf :
        abs<i32>(preferred - slot) * weight + load<i32>(address(i + 1, slot + 1))
      store<i32>(address(i, slot), min<i32>(skip, here))
    }
  }
  const cost = load<i32>(address(0, 0))
  if (cost >= inf) return 0
  store<i32>(o, 1)
  store<i32>(o + 4, cost)
  let slot = 0
  for (let i = 0; i < count; i++) {
    const preferred = load<i32>(p + 12 + i * 8), weight = load<i32>(p + 16 + i * 8)
    while (slot < width && ((mask & (1 << slot)) != 0 ||
      load<i32>(address(i, slot)) != abs<i32>(preferred - slot) * weight +
        load<i32>(address(i + 1, slot + 1)))) slot++
    store<i32>(o + 8 + i * 12, slot)
    store<i32>(o + 12 + i * 12, 1)
    store<i32>(o + 16 + i * 12, weight)
    slot++
  }
  return 2 + count * 3
}
