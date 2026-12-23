import type { ModelSpec, Problem, Values } from '../../src/modeling/contract'

const spec: ModelSpec = {
  key: 'trail-water-daylight@1',
  goal: '一位徒步者在同一条环形步道上行走，出发点也是每圈终点。请计算在日照时间和饮水条件都得到满足时，最多可以完整走多少圈；并给出走完这些圈后的总路程、剩余饮水量和剩余日照时间。如果出发时已不能保留规定的饮水储备，则判定无可行方案。',
  assumptions: {
    route: '每一圈的距离相同，必须在日照时间结束前完整回到出发点；不计中途休息及其他耗时。',
    pace: '全程使用给定的恒定配速，配速以每公里所需分钟数表示。',
    water: '全程按行走距离均匀消耗饮水，须在走完最后一圈后至少保留规定储备；携带量包含储备。',
    zero: '如果出发时储备条件已满足，可以选择走零圈；输入量允许连续数值，圈数必须是非负整数。',
  },
  inputs: {
    lapMeters: { unit: 'm', min: 100, max: 5000, label: '每圈距离' },
    pace: { unit: 'min/km', min: 3, max: 30, label: '行走配速' },
    daylight: { unit: 'min', min: 0, max: 300, label: '可用日照时间' },
    carried: { unit: 'mL', min: 0, max: 3000, label: '出发时携带饮水量' },
    reserve: { unit: 'mL', min: 0, max: 1000, label: '必须保留的饮水储备' },
    consumption: { unit: 'mL/km', min: 50, max: 500, label: '每公里饮水消耗量' },
  },
  outputs: {
    laps: { unit: '圈', min: 0, max: 1000, label: '最多完整圈数' },
    distance: { unit: 'km', min: 0, max: 100, label: '总行走距离' },
    waterLeft: { unit: 'mL', min: 0, max: 3000, label: '剩余饮水量' },
    daylightLeft: { unit: 'min', min: 0, max: 300, label: '剩余日照时间' },
  },
}

// Reference counts complete laps directly; it does not use a closed-form lap count.
function reference(i: Values): Values | null {
  if (i.carried < i.reserve) return null
  let n = 0
  for (let next = 1; next <= 1000; next++) {
    const meters = next * i.lapMeters
    if (meters * i.pace > i.daylight * 1000 || meters * i.consumption > (i.carried - i.reserve) * 1000)
      break
    n = next
  }
  const distance = (n * i.lapMeters) / 1000
  return {
    laps: n,
    distance,
    waterLeft: i.carried - distance * i.consumption,
    daylightLeft: i.daylight - distance * i.pace,
  }
}

export const exam: Problem = {
  spec,
  witnesses: [
    { lapMeters: 1000, pace: 12, daylight: 60, carried: 1800, reserve: 300, consumption: 250 },
    { lapMeters: 750, pace: 10, daylight: 40, carried: 900, reserve: 300, consumption: 200 },
    { lapMeters: 5000, pace: 30, daylight: 149, carried: 3000, reserve: 0, consumption: 50 },
    { lapMeters: 100, pace: 3, daylight: 300, carried: 3000, reserve: 0, consumption: 50 },
    { lapMeters: 1000, pace: 10, daylight: 0, carried: 1000, reserve: 1000, consumption: 100 },
    { lapMeters: 2000, pace: 8, daylight: 100, carried: 200, reserve: 201, consumption: 400 },
    { lapMeters: 2000, pace: 15, daylight: 60, carried: 1000, reserve: 200, consumption: 200 },
    { lapMeters: 2500, pace: 8, daylight: 80, carried: 2500, reserve: 500, consumption: 200 },
  ],
  verify(input, output) {
    const expected = reference(input)
    if (expected === null || output === null) {
      const ok = expected === null && output === null
      return { ok, reason: ok ? '储备可行性一致' : '储备可行性不一致' }
    }
    for (const key of ['laps', 'distance', 'waterLeft', 'daylightLeft']) {
      const tolerance = key === 'laps' ? 0 : 1e-8 * Math.max(1, Math.abs(expected[key]))
      if (!Number.isFinite(output[key]) || Math.abs(output[key] - expected[key]) > tolerance)
        return { ok: false, reason: '结果与独立验算不一致：' + key }
    }
    return { ok: true, reason: '结果与独立验算一致' }
  },
}

export const unseen: Values[] = Array.from({ length: 160 }, (_, j) => {
  const lapMeters = 100 + ((j * 137) % 50) * 100
  const pace = 3 + ((j * 7) % 28)
  const consumption = 50 + ((j * 53) % 451)
  const carried = (j * 379) % 3001
  const reserve = (j * 113) % 1001
  const daylight = (j * 47) % 301
  return { lapMeters, pace, consumption, carried, reserve, daylight }
})
unseen.push(
  { lapMeters: 100, pace: 3, daylight: 300, carried: 3000, reserve: 1000, consumption: 50 },
  { lapMeters: 5000, pace: 30, daylight: 300, carried: 3000, reserve: 1000, consumption: 500 },
  { lapMeters: 1000, pace: 10, daylight: 50, carried: 2500, reserve: 1000, consumption: 300 },
  { lapMeters: 1000, pace: 10, daylight: 49.999999, carried: 2500, reserve: 1000, consumption: 300 },
  { lapMeters: 1000, pace: 10, daylight: 50.000001, carried: 2500, reserve: 1000, consumption: 300 },
  { lapMeters: 1000, pace: 10, daylight: 300, carried: 1999.999999, reserve: 500, consumption: 300 },
  { lapMeters: 1000, pace: 10, daylight: 300, carried: 2000, reserve: 500, consumption: 300 },
  { lapMeters: 1000, pace: 10, daylight: 300, carried: 2000.000001, reserve: 500, consumption: 300 },
  { lapMeters: 500, pace: 5, daylight: 0, carried: 0, reserve: 0, consumption: 50 },
  { lapMeters: 500, pace: 5, daylight: 300, carried: 999.999999, reserve: 1000, consumption: 50 },
)
