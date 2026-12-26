import { expected, ruleValues, type ForgeRule, type WorkspaceLabels } from './proposal'

// Only a stated comparison or an explicit promise to keep the existing rule.
// No model slots are used to infer what the user meant.
const directions: Record<string, ForgeRule['op']> = {
  少于: '<',
  小于: '<',
  超过: '>',
  大于: '>',
  至少: '>=',
  不高于: '<=',
  至多: '<=',
  等于: '==',
}
export function checkIntent(
  prompt: string,
  rule: ForgeRule,
  previous?: ForgeRule,
  workspace?: WorkspaceLabels,
): 'passed' | 'manual' {
  const terms = [
    ...prompt.matchAll(/(少于|小于|超过|大于|至少|不高于|至多|等于|>=|<=|==|>|<)\s*(-?\d+(?:\.\d+)?)/g),
  ]
  if (/保留(?:原来|原有|原先|之前|原)的?(?:预算)?规则|不要改(?:动)?规则/.test(prompt)) {
    if (!previous || terms.length || /不保留|别保留|不要保留|规则除外/.test(prompt)) return 'manual'
    if (JSON.stringify(rule) !== JSON.stringify(previous))
      throw Error('用户要求保留原规则，条件、动作、颜色和提示均应与原版一致。')
    return 'passed'
  }
  if (terms.length !== 1 || /不|没|别|除非|或者|否则|或是|并且/.test(prompt.replace('不高于', '')))
    return 'manual'
  const [term] = terms
  const prefix = prompt
    .slice(0, term.index)
    .trimEnd()
    .replace(/(数量|金额|数)$/, '')
  const suffix = prompt.slice(term.index! + term[0].length).trimStart()
  if (/^[.\d%％万千亿百到至~－-]|^,\d/.test(suffix)) return 'manual'
  const labels: Record<ForgeRule['metric'], (string | undefined)[]> = {
    pending: ['待办', '未完成', workspace?.tasks],
    completed: ['已完成', '完成任务'],
    spent: ['支出', workspace?.amount],
    surplus: ['结余', workspace?.surplus],
    over: ['超支', '超支额', workspace?.over],
  }
  const candidates = (Object.keys(labels) as ForgeRule['metric'][]).filter((metric) =>
    [metric, ...labels[metric]].some((name) => name && prefix.endsWith(name)),
  )
  if (candidates.length !== 1) return 'manual'
  const metric = candidates[0]
  const op = directions[term[1]] ?? (term[1] as ForgeRule['op'])
  const threshold = Number(term[2])
  let values: number[]
  try {
    values = ruleValues(metric, threshold)
  } catch {
    return 'manual'
  }
  const wanted = metric + ' ' + op + ' ' + threshold
  if (rule.metric !== metric) throw Error(`原话要求 ${wanted}，却得到了 ${rule.when}。`)
  // Combine both sets of boundaries. Equivalent discrete ranges (e.g. <4 and
  // <=3 for pending) agree everywhere, unlike a single hit at ==3.
  for (const value of [...ruleValues(metric, rule.threshold), ...values]) {
    const want = expected(op, value, threshold)
    if (want !== expected(rule.op, value, rule.threshold))
      throw Error(
        `原话「${term[0]}」要求 ${wanted}。${metric}=${value} 时应${want ? '' : '不'}触发，${rule.when} 却${want ? '不' : ''}触发。`,
      )
  }
  return 'passed'
}
