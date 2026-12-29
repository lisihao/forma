import { queryWorld, type AffordanceRegistry } from '../world-query'
import type { SkillTrigger } from './schema'

export type RuleTrigger = Exclude<SkillTrigger, { type: 'skill_invoke' }>
export const timeNames = { day: '白天', dusk: '暮色', night: '夜晚' }
export const stateNames = new Map([
  ['open', ['合上', '翻开']],
  ['on', ['熄灭', '亮起']],
  ['playing', ['停止播放', '开始播放']],
  ['occupied', ['空闲', '被占用']],
  ['glowing', ['停止发光', '开始发光']],
])

/** Parse only an event prefix. Q4E-2 owns verbs, action parameters and binding. */
export function eventRequest(
  input: string,
  registry: AffordanceRegistry,
): { trigger: RuleTrigger; request: string } | undefined {
  const text = input.trim()
  const time =
    /^(?:请|以后)?(?:每?当)?(?:到了?|进入|切换到)?(天黑|夜晚|晚上|入夜|白天|天亮|黄昏|暮色|傍晚)(?:的?时候|时|后)?[，,\s]*(?:就|自动)?(.*)$/u.exec(
      text,
    )
  if (time) {
    const [, word, request] = time
    const to = /天亮|白天/u.test(word) ? 'day' : /黄昏|暮色|傍晚/u.test(word) ? 'dusk' : 'night'
    return { trigger: { type: 'time_changed', to }, request }
  }
  const edge = /^(每?当)?(.+?)(?:的?时候|时)[，,\s]*(?:就|自动)?(.*)$/u.exec(text)
  if (!edge) return
  const [, prefix, clause, request] = edge
  for (const [field, names] of stateNames) {
    const index = names.findIndex((name) => clause.endsWith(name))
    if (index < 0) continue
    const text = clause.slice(0, -names[index].length).trim()
    const rows = queryWorld(registry.snapshot(), { text, limit: 2 })
    if (rows.length !== 1 || typeof rows[0].state[field] !== 'boolean')
      throw Error('请指定一个具有该状态的物件')
    return {
      trigger: { type: 'entity_state_changed', target: rows[0].id, field, to: index === 1 },
      request,
    }
  }
  // “同时查看书本” and “找计时器” are ordinary requests.
  if (prefix) throw Error('无法确认触发条件，请写明时段或物件的状态变化')
}
