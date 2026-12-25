import type { HabitatMeasure } from './habitat'

/** Translate a declared metric at the condition boundary only. No user text
 * becomes an expression, regex or action. The closed rule grammar still owns
 * every comparison and effect, including model-backed proposals. */
export function measureRule(prompt: string, measure?: HabitatMeasure) {
  if (!measure || typeof prompt !== 'string' || prompt.length > 500) return prompt
  const text = prompt.replace(/\s+/g, '').replace(/^当/, '')
  const aliases = [
    [measure.amount, '支出'],
    [measure.surplus, '结余'],
    [measure.tasks, '待办'],
    ['总量', '支出'],
    ['余量', '结余'],
    ['负载', '支出'],
  ].sort((a, b) => b[0].length - a[0].length)
  for (const [alias, key] of aliases) {
    const label = alias.replace(/\s+/g, '')
    if (!text.startsWith(label)) continue
    const rest = text.slice(label.length)
    const condition =
      /^(超过|大于等于|不少于|至少|大于|高于|小于等于|不超过|至多|小于|低于)(\d+(?:\.\d+)?)/.exec(rest)
    if (!condition) continue
    let tail = rest.slice(condition[0].length)
    if (key !== '待办') {
      const unit = measure.unit === '¥' ? '元' : measure.unit.replace(/\s+/g, '')
      if (tail.startsWith(unit) && /^(?:时|的时候)/.test(tail.slice(unit.length)))
        tail = tail.slice(unit.length)
      if (!/^(?:时|的时候)/.test(tail)) throw Error('条件单位不匹配')
    }
    return key + condition[0] + tail
  }
  return prompt
}
