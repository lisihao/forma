import * as THREE from 'three'
import { desk } from '../spatial/desk'
import { widgetOnly, measureOf, type HabitatView } from '../composer/habitat'
import { type DesktopItem, rest, type Rest } from '../spatial/desktop-items'

export const balanceOrigin = new THREE.Vector3(desk.x - 0.69, desk.top, desk.z - 0.19)
export function amountText(v: HabitatView, n: number) {
  const { unit } = measureOf(v.spec)
  const formatted = n.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
  return ['¥', '$', '€', '£'].includes(unit) ? unit + formatted : formatted + ' ' + unit
}
export function desktopLabels(v: HabitatView): DesktopItem[] {
  const labels: DesktopItem[] = [
    ...v.ledger.map((l) => ({
      kind: 'tile' as const,
      key: 'entry/' + l.id,
      label: l.name,
      note: amountText(v, l.amount),
      level: 0,
      marked: l.included,
    })),
    ...(v.projects ? [] : v.tasks).map((t) => ({
      kind: 'book' as const,
      key: 'task/' + t.id,
      label: t.name,
      note: t.tags[0] ?? '待办',
      level: t.urgency,
      marked: t.done,
    })),
    {
      kind: 'weight',
      key: 'budget',
      label: measureOf(v.spec).budget,
      note: amountText(v, v.facts.budget),
      level: 0,
      marked: false,
    },
  ]
  if (widgetOnly(v.spec)) labels.pop()
  return labels
}
/** Every entry owns a physical tile. The active expense is on the tray.
 * Others sit in the rail, stamped in red while included. */
export function desktopLayout(
  v: HabitatView,
  left: THREE.Vector3,
  right: THREE.Vector3,
  featured: string | undefined,
) {
  const result = new Map<string, Rest>(),
    l = left.clone().add(balanceOrigin),
    r = right.clone().add(balanceOrigin)
  const active = v.ledger.find((row) => row.id === featured) ?? v.focus
  let rail = 0,
    closed = 0
  const columns = v.ledger.length <= 4 ? 4 : 5
  for (const entry of v.ledger) {
    const key = 'entry/' + entry.id
    if (entry === active && entry.included) {
      result.set(key, rest(l.x, l.y + 0.103, l.z + 0.028, 0.33, 0.041, 0.218, 1.04))
    } else {
      const i = rail++,
        small = v.ledger.length > 4
      result.set(
        key,
        rest(
          desk.x - 1.316 + (i % columns) * (small ? 0.291 : 0.366),
          desk.top + 0.037 + Math.floor(i / columns) * 0.037,
          desk.z + 0.48 - Math.floor(i / columns) * 0.128,
          small ? 0.254 : 0.33,
          0.038,
          small ? 0.164 : 0.228,
          0.145,
          0.012 * Math.cos(i * 1.6),
        ),
      )
    }
  }
  if (!widgetOnly(v.spec)) result.set('budget', rest(r.x, r.y + 0.093, r.z, 0.293, 0.094, 0.188, 0.69))
  if (v.projects) return result
  for (const [i, task] of v.tasks.entries()) {
    const key = 'task/' + task.id
    if (task.done) {
      const n = closed++
      result.set(key, rest(4.96, 0.925 + n * 0.057, 0.54, 0.39, 0.054, 0.36, 0, -0.06))
    } else {
      result.set(
        key,
        rest(
          desk.x + task.x,
          desk.top + 0.0255 + Math.floor(i / 6) * 0.052,
          desk.z + task.z,
          0.412,
          0.048,
          0.408,
          0,
          [0.03, -0.047, 0.063, -0.017][i % 4],
        ),
      )
    }
  }
  return result
}
export function tweenRest(target: Rest, source: Rest | undefined, phase: number) {
  if (!source || phase >= 1) return target
  const delta = source.at.distanceTo(target.at)
  target.at.lerp(source.at, 1 - phase)
  target.at.y += Math.sin(phase * Math.PI) * Math.min(0.32, delta * 0.27)
  target.size.lerp(source.size, 1 - phase)
  target.rotation.x = THREE.MathUtils.lerp(source.rotation.x, target.rotation.x, phase)
  target.rotation.y = THREE.MathUtils.lerp(source.rotation.y, target.rotation.y, phase)
  return target
}
