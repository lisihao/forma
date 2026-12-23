import { z } from 'zod'
import { compileTool, type Tool } from './program'
import { readToolIntent } from './tool-intent'

// This contract is made by the caller BEFORE generation. It is never attached
// to the model request. The language has no external effects or instructions.
const decimal = z.number().min(-1e9).max(1e9)
const spec = z.strictObject({
  field: z.enum(['total', 'budget', 'price', 'count', 'items', 'width', 'depth', 'margin', 'x', 'z']),
  event: z.enum(['basket', 'move', 'drop', 'change']),
  anchor: z.enum(['object', 'wall', 'floor']),
  unit: z.string().min(1).max(12),
  examples: z
    .array(z.tuple([decimal, decimal]))
    .min(3)
    .max(12),
})
export type ReadoutCheck = z.infer<typeof spec>
const aliases: Record<string, string> = {
  总价: 'total',
  单价: 'price',
  预算: 'budget',
  件数: 'count',
  物件数: 'items',
  宽度: 'width',
  深度: 'depth',
  余量: 'margin',
}
function checked(input: unknown) {
  const parsed = spec.safeParse(input)
  if (!parsed.success) throw Error('验算需要一个现场字段、输出单位和 3 到 12 组有效数字')
  const { examples } = parsed.data
  if (
    new Set(examples.map(([x]) => x)).size !== examples.length ||
    new Set(examples.map(([, y]) => y)).size < 2
  )
    throw Error('请提供不同输入，并让预期结果至少有两个不同的值')
  return parsed.data
}
export function splitExamples(text: string): { prompt: string; check?: ReadoutCheck } {
  if (typeof text !== 'string' || text.length > 500) throw Error('请使用 500 字以内的要求')
  if (!text.includes('验算')) return { prompt: text }
  const [head, suffix, ...rest] = text.split(/验算\s*[:：]\s*/)
  if (
    !head ||
    !suffix ||
    rest.length ||
    /如果|当.*时|除非|同时|并且|下单|购买|支付|付款|发送|删除|清空|访问|链接|打开网页|然后|网址/.test(
      head,
    )
  )
    throw Error('算例仅适用于单一的无条件显示公式')
  const prefix = head.match(/^(.+?)(?:显示|展示)/u)
  if (!prefix) throw Error('请先指定事件、位置和显示要求')
  const scope = readToolIntent(prefix[0] + '总价')
  if (scope.when !== '1') throw Error('暂不支持用算例确认条件')
  const [label, ...pairs] = suffix
    .normalize('NFKC')
    .replace(/\s/g, '')
    .replaceAll('->', '→')
    .replace(/。$/, '')
    .split(/[,;]/)
  const [key, unit, ...unexpected] = label.split('→')
  if (!key || !unit || unexpected.length) throw Error('用“验算：输入字段→输出单位，输入→结果”标明示例')
  const examples = pairs.map((pair) => {
    const match = pair.match(/^(-?\d+(?:\.\d+)?)→(-?\d+(?:\.\d+)?)$/)
    if (!match) throw Error('验算格式为每组输入数字 → 预期数字')
    return [Number(match[1]), Number(match[2])]
  })
  return {
    prompt: head.trim(),
    check: checked({
      event: scope.event,
      anchor: scope.anchor,
      field: aliases[key] ?? key,
      unit,
      examples,
    }),
  }
}
function* permutations(items: string[]): Generator<string[]> {
  if (!items.length) {
    yield []
    return
  }
  for (const item of new Set(items)) {
    const tail = items.slice()
    tail.splice(tail.indexOf(item), 1)
    for (const rest of permutations(tail)) yield [item, ...rest]
  }
}
function* brackets(inputs: string[], operators: string[]): Generator<string> {
  if (inputs.length === 1) {
    yield inputs[0]
    return
  }
  for (let i = 1; i < inputs.length; i++) {
    for (const left of brackets(inputs.slice(0, i), operators.slice(0, i - 1)))
      for (const right of brackets(inputs.slice(i), operators.slice(i)))
        yield '(' + left + ' ' + operators[i - 1] + ' ' + right + ')'
  }
}
function* reorder(value: string, field: string) {
  const parts = value.replace(/\s/g, '').match(/[a-zA-Z_]\w*|\d+(?:\.\d+)?|[()+*/-]/g)
  if (!parts || parts.join('') !== value.replace(/\s/g, '')) return
  const ops = parts.filter((x) => /^[+*/-]$/.test(x)),
    inputs = parts.filter((x) => !/^[-+*/()]$/.test(x))
  // <= 4! * 3! * Catalan(3) = 720 full binary trees. Reuse exactly the
  // given operands and operators; never fit a new coefficient to the answers.
  if (
    inputs.length > 4 ||
    inputs.length < 2 ||
    inputs.length !== ops.length + 1 ||
    inputs.filter((x) => x === field).length !== 1 ||
    inputs.some((x) => x !== field && !/^\d+(?:\.\d+)?$/.test(x))
  )
    return
  for (const leaves of permutations(inputs))
    for (const order of permutations(ops))
      for (const tree of brackets(leaves, order)) yield tree.slice(1, -1)
}
const equal = (x: number, y: number) =>
  Math.abs(x - y) <= 1e-7 + 32 * Number.EPSILON * Math.max(1, Math.abs(x), Math.abs(y))
/** Check independent examples, never install. The host must expose the
 * proposed change and ask the user to review the original and new formula. */
export function checkReadout(candidate: unknown, evidence: unknown) {
  const check = checked(evidence),
    program = compileTool(candidate),
    tool = program.definition
  if (
    tool.action !== 'show' ||
    tool.when.trim() !== '1' ||
    tool.limit !== 1 ||
    tool.unit !== check.unit ||
    tool.event !== check.event ||
    tool.anchor !== check.anchor ||
    program.stateful
  )
    throw Error('草案中的事件、显示位置、单位或附加条件与验算要求不一致')
  const evaluate = (tool: Tool) => {
    const run = compileTool(tool)
    const results = check.examples.map(([x, y]) => {
      const actual = run.evaluate({ [check.field]: x })
      if (actual === undefined) throw Error('验算无法得到读数')
      return { x, expected: y, actual, pass: equal(actual, y) }
    })
    return { results, run }
  }
  const before = evaluate(tool).results
  if (before.every((t) => t.pass)) return { tool, before, after: before, examined: 1, repaired: false }
  const fail = before.find((t) => !t.pass)!
  const issue =
    '输入 ' + fail.x + ' 时，预期 ' + fail.expected + '，原式得到 ' + Number(fail.actual.toFixed(6))
  const fits: { tool: Tool; after: typeof before; probe: number[] }[] = []
  let examined = 0
  for (const value of reorder(tool.value, check.field)) {
    examined++
    try {
      const next = { ...tool, value }
      const { results, run } = evaluate(next)
      if (!results.every((t) => t.pass)) continue
      // Additional probes reject obvious disagreement, not a proof of equivalence.
      const probe = [0, 0.125, 1, 2, 13.39, 98, 7654].map((x) => run.evaluate({ [check.field]: x })!)
      fits.push({ tool: next, after: results, probe })
    } catch {
      continue
    }
  }
  if (!fits.length) throw Error(issue + '。未找到通过全部算例的同数值改写')
  const best = fits[0]
  if (fits.some((f) => f.probe.some((n, i) => !equal(n, best.probe[i]))))
    throw Error(issue + '。有多个不同解，请补充验算数据')
  return { tool: best.tool, before, after: best.after, examined, repaired: true }
}
