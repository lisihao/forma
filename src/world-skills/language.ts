import { queryWorld, type AffordanceRegistry } from '../world-query'
import type { EventActor, SkillOptions, SkillTrigger } from './schema'

export type RuleTrigger = Exclude<SkillTrigger, { type: 'skill_invoke' }>
export const timeNames = { day: '白天', dusk: '暮色', night: '夜晚' }
export const actorNames: Record<EventActor, string> = { userAvatar: '我', aiCompanion: '伴侣' }
const actorOf = (word?: string): EventActor | undefined =>
  word ? (word === '我' ? 'userAvatar' : 'aiCompanion') : undefined
export const stateNames = new Map([
  ['open', ['合上', '翻开']],
  ['on', ['熄灭', '亮起']],
  ['playing', ['停止播放', '开始播放']],
  ['occupied', ['空闲', '被占用']],
  ['glowing', ['停止发光', '开始发光']],
])

function period(word: string) {
  return /天亮|白天/u.test(word) ? 'day' : /黄昏|暮色|傍晚/u.test(word) ? 'dusk' : 'night'
}

// "书" is an alias of the book, but also a substring of 书桌 and 书架. Only bind a
// unique live noun. Never discard a second exact match just to make a plan work.
function resolve(registry: AffordanceRegistry, word: string) {
  const name = word.trim()
  const world = registry.snapshot()
  const matches = queryWorld(world, { text: name, limit: 32 })
  const exact = matches.filter(
    (row) =>
      row.id === name ||
      row.labels.zh === name ||
      world.entities.find((e) => e.id === row.id)?.aliases.zh.includes(name),
  )
  const rows = exact.length ? exact : matches
  if (rows.length !== 1) throw Error('请指定唯一的物件')
  return rows[0]
}

function objectEvent(clause: string, registry: AffordanceRegistry, actor?: EventActor) {
  for (const [field, names] of stateNames) {
    for (const [index, verb] of names.entries()) {
      const noun = clause.endsWith(verb)
        ? clause.slice(0, -verb.length)
        : clause.startsWith(verb)
          ? clause.slice(verb.length)
          : ''
      if (!noun.trim()) continue
      const row = resolve(registry, noun)
      if (typeof row.state[field] !== 'boolean') throw Error('请指定一个具有该状态的物件')
      return {
        type: 'entity_state_changed' as const,
        target: row.id,
        field,
        to: index === 1,
        ...(actor && { actor }),
      }
    }
  }
}

/** Qualified object edges take precedence over the legacy clock transition.
 * The ordinary planner still resolves capabilities, arguments and first-use grants. */
export function eventRequest(
  input: string,
  registry: AffordanceRegistry,
):
  | {
      trigger: Exclude<NonNullable<SkillOptions['trigger']>, { type: 'skill_invoke' }>
      request: string
    }
  | undefined {
  const text = input.trim()
  const time =
    /^(?:请)?(?:以后)?(?:每?当)?(?:到了?|进入|切换到)?(天黑|夜晚|晚上|入夜|白天|天亮|黄昏|暮色|傍晚)(.*)$/u.exec(
      text,
    )
  if (time) {
    const [, word, rest] = time
    const to = period(word)
    const clauseText = rest.replace(/^[，,\s]+/u, '')
    const qualified =
      /^(每?当)?\s*(我|伴侣|林岚|她)?\s*(.+?)(的?时候|时|[，,]|(?=就))[，,\s]*(?:就|自动)?(.*)$/u.exec(
        clauseText,
      )
    if (qualified && !/^(?:的?时候|时|后|就|自动)/u.test(clauseText)) {
      const [, when, subject, clause, separator, action] = qualified
      // "天黑时翻开书，然后关灯" remains a clock rule with two actions.
      const conditional = when || subject || !/^[，,]$/u.test(separator) || !/^然后/u.test(action)
      const edge = conditional && objectEvent(clause.trim(), registry, actorOf(subject))
      if (edge) {
        if (!action.trim()) throw Error('请补充触发时要执行的动作')
        // Moving the instrument must not invalidate the taught action. The
        // reviewed plan approaches its live instance with the companion's reach.
        const use =
          /^(?:用|使用|借助)(?:这[只个本件])?(.+?)(?=把|将|来|遥控|控制|打开|关掉|关闭|点亮|熄灭)/u.exec(
            action,
          )
        const request = use ? '走近' + resolve(registry, use[1]).id + '，然后' + action : action
        return { trigger: { ...edge, timeGuard: to, executor: 'aiCompanion' }, request }
      }
    }
    // A partial condition must not turn the user's intended event into an action.
    if (/^(?:每?当|我|伴侣|林岚|她)/u.test(clauseText))
      throw Error('请写明等待的状态变化和触发后的动作')
    const request = rest.replace(/^(?:的?时候|时|后)?[，,\s]*(?:就|自动)?/u, '')
    return { trigger: { type: 'time_changed', to }, request }
  }
  const edge =
    /^(?:请)?(?:以后)?(每?当)?\s*(我|伴侣|林岚|她)?\s*(.+?)(?:的?时候|时)[，,\s]*(?:就|自动)?(.*)$/u.exec(
      text,
    )
  if (!edge) return
  const [, prefix, subject, clause, request] = edge
  const trigger = objectEvent(clause.trim(), registry, actorOf(subject))
  if (trigger) return { trigger, request }
  // “同时查看书本” and “找计时器” are ordinary requests.
  if (prefix) throw Error('无法确认触发条件，请写明时段或物件的状态变化')
}
