// @ts-nocheck -- AssemblyScript source compiled by asc, not TypeScript.

// Deterministic branch-and-bound for a small non-preemptive resource queue.
// Input: [count, horizon, capacity, ...earliest,duration,slots,weight].
// Output: [showSummary, cost, ...start,duration,slots]. Indices are zero based.
let count: i32, horizon: i32, capacity: i32, source: i32, output: i32
let best: i32

function visit(i: i32, cost: i32): void {
  if (cost >= best) return
  if (i == count) {
    best = cost
    store<i32>(output, 1)
    store<i32>(output + 4, cost)
    for (let j = 0; j < count; j++) {
      store<i32>(output + 8 + j * 12, load<i32>(12544 + 4 * j))
      store<i32>(output + 12 + j * 12, load<i32>(source + j * 16 + 4))
      store<i32>(output + 16 + j * 12, load<i32>(source + j * 16 + 8))
    }
    return
  }
  const offset = source + i * 16
  const earliest = load<i32>(offset), duration = load<i32>(offset + 4)
  const slots = load<i32>(offset + 8), weight = load<i32>(offset + 12)
  for (let start = earliest; start + duration <= horizon; start++) {
    let fits = true
    for (let t = start; t < start + duration; t++) {
      if (load<i32>(12288 + t * 4) + slots > capacity) { fits = false; break }
    }
    if (!fits) continue
    store<i32>(12544 + i * 4, start)
    for (let t = start; t < start + duration; t++)
      store<i32>(12288 + t * 4, load<i32>(12288 + t * 4) + slots)
    visit(i + 1, cost + (start - earliest) * weight)
    for (let t = start; t < start + duration; t++)
      store<i32>(12288 + t * 4, load<i32>(12288 + t * 4) - slots)
  }
}

export function run(p: i32, n: i32, o: i32): i32 {
  if (n < 3) return -2
  count = load<i32>(p)
  horizon = load<i32>(p + 4)
  capacity = load<i32>(p + 8)
  if (count < 1 || count > 5 || horizon < 1 || horizon > 10 ||
      capacity < 1 || capacity > 64) return -1
  if (n < 3 + count * 4) return -2
  if (n != 3 + count * 4) return -1
  source = p + 12
  output = o
  for (let j = 0; j < count; j++) {
    const offset = source + j * 16
    const earliest = load<i32>(offset), duration = load<i32>(offset + 4)
    const slots = load<i32>(offset + 8), weight = load<i32>(offset + 12)
    if (earliest < 0 || earliest >= horizon || duration <= 0 ||
        duration > horizon - earliest || slots <= 0 || slots > 64 ||
        weight <= 0 || weight > 10000) return -1
  }
  memory.fill(12288, 0, 256)
  best = 2147483647
  visit(0, 0)
  return best == 2147483647 ? 0 : 2 + count * 3
}
