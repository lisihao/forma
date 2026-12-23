/**
 * 有限 IEEE 754 数值；表达式最多 1024 字符、256 个节点、嵌套 32 层。
 * 支持 abs/round/ceil/floor（一参）、min/max（至少一参）、hypot（二维或三维）。不支持指数或取模。
 * 语法、缺失字段、非有限值、除零、禁用名称及超限均以中文错误拒绝。
 */
export type Dimension = Readonly<Record<string, number>>
export type Units = Readonly<Record<string, Dimension>>
function productUnit(a: Dimension | undefined, b: Dimension | undefined, sign: number) {
  if (!a && !b) return undefined
  const merged = { ...a }
  for (const [k, p] of Object.entries(b ?? {})) {
    if (
      !/^[a-zA-Z][a-zA-Z0-9]{0,31}$/.test(k) ||
      Object.hasOwn(Object.prototype, k) ||
      !Number.isSafeInteger(p)
    )
      throw new Error('无效的量纲')
    merged[k] = (merged[k] ?? 0) + sign * p
    if (merged[k] === 0) delete merged[k]
  }
  return merged
}
// Optional dimensional checks use the very same parse as the numeric expression.
// An untyped literal may share the unit of the other operand in a sum.
function commonUnit(a?: Dimension, b?: Dimension) {
  if (!a || !b) return a ?? b
  if (Object.keys(productUnit(a, b, -1) ?? {}).length) throw new Error('计算式相加或比较的量纲不同')
  return a
}
export function compileExpression(
  source: string,
  units?: Units,
): {
  names: readonly string[]
  evaluate: (env: Readonly<Record<string, number>>) => number
  dimension?: Dimension
} {
  if (typeof source !== 'string' || source.length > 1024)
    throw new Error('表达式必须是长度不超过 1024 的文本')
  type Node = ((env: Readonly<Record<string, number>>) => number) & { dimension?: Dimension }
  const names = new Set<string>()
  const forbidden = new Set(['constructor', 'prototype', '__proto__'])
  const functions: Record<string, { min: number; max: number; run: (...args: number[]) => number }> = {
    abs: { min: 1, max: 1, run: Math.abs },
    round: { min: 1, max: 1, run: Math.round },
    ceil: { min: 1, max: 1, run: Math.ceil },
    floor: { min: 1, max: 1, run: Math.floor },
    hypot: { min: 2, max: 3, run: Math.hypot },
    min: { min: 1, max: 256, run: Math.min },
    max: { min: 1, max: 256, run: Math.max },
  }
  let pos = 0
  let nodes = 0
  let depth = 0
  const finite = (value: number): number => {
    if (!Number.isFinite(value)) throw new Error('计算结果必须是有限数值')
    return value
  }
  const node = (fn: Node, dimension?: Dimension): Node => {
    if (++nodes > 256) throw new Error('表达式过于复杂')
    if (dimension) fn.dimension = dimension
    return fn
  }
  const space = () => {
    while (/\s/.test(source[pos] ?? '') && pos < source.length) pos++
  }
  const take = (text: string): boolean => {
    space()
    if (!source.startsWith(text, pos)) return false
    pos += text.length
    return true
  }
  const nested = (parse: () => Node): Node => {
    if (++depth > 32) throw new Error('表达式嵌套过深')
    try {
      return parse()
    } finally {
      depth--
    }
  }
  const primary = (): Node => {
    space()
    if (take('(')) {
      const inner = nested(comparison)
      if (!take(')')) throw new Error(`位置 ${pos + 1} 缺少右括号`)
      return inner
    }
    const number = /^(?:\d+(?:\.\d*)?|\.\d+)/.exec(source.slice(pos))
    if (number) {
      pos += number[0].length
      const value = finite(Number(number[0]))
      return node(() => value)
    }
    const identifier = /^[A-Za-z][A-Za-z0-9_]*/.exec(source.slice(pos))
    if (!identifier) throw new Error(`位置 ${pos + 1} 需要数值、变量或括号`)
    const name = identifier[0]
    pos += name.length
    if (forbidden.has(name) || Object.prototype.hasOwnProperty.call(Object.prototype, name))
      throw new Error(`禁止使用名称：${name}`)
    if (take('(')) {
      if (!Object.prototype.hasOwnProperty.call(functions, name))
        throw new Error(`不支持的函数：${name}`)
      const spec = functions[name]
      const args: Node[] = []
      if (!take(')')) {
        do {
          args.push(nested(comparison))
        } while (take(','))
        if (!take(')')) throw new Error(`位置 ${pos + 1} 缺少右括号`)
      }
      if (args.length < spec.min || args.length > spec.max)
        throw new Error(`函数 ${name} 的参数数量不正确`)
      return node(
        (env) => finite(spec.run(...args.map((arg) => arg(env)))),
        units
          ? args.reduce<Dimension | undefined>((d, a) => commonUnit(d, a.dimension), undefined)
          : undefined,
      )
    }
    names.add(name)
    if (units && !Object.hasOwn(units, name)) throw new Error('变量缺少量纲信息：' + name)
    return node(
      (env) => {
        if (env == null || !Object.prototype.hasOwnProperty.call(env, name))
          throw new Error(`缺少变量：${name}`)
        const value = env[name]
        if (typeof value !== 'number' || !Number.isFinite(value))
          throw new Error(`变量 ${name} 必须是有限数值`)
        return value
      },
      units ? productUnit(undefined, units[name], 1) : undefined,
    )
  }
  const unary = (): Node => {
    if (take('+')) {
      const operand = nested(unary)
      return node((env) => operand(env), operand.dimension)
    }
    if (take('-')) {
      const operand = nested(unary)
      return node((env) => finite(-operand(env)), operand.dimension)
    }
    return primary()
  }
  const product = (): Node => {
    let left = unary()
    while (true) {
      const op = take('*') ? '*' : take('/') ? '/' : ''
      if (!op) return left
      const prior = left,
        right = unary()
      left = node(
        (env) => {
          const a = prior(env),
            b = right(env)
          if (op === '/' && b === 0) throw new Error('不能除以零')
          return finite(op === '*' ? a * b : a / b)
        },
        units ? productUnit(prior.dimension, right.dimension, op === '/' ? -1 : 1) : undefined,
      )
    }
  }
  const sum = (): Node => {
    let left = product()
    while (true) {
      const op = take('+') ? '+' : take('-') ? '-' : ''
      if (!op) return left
      const prior = left,
        right = product()
      left = node(
        (env) => finite(op === '+' ? prior(env) + right(env) : prior(env) - right(env)),
        units ? commonUnit(prior.dimension, right.dimension) : undefined,
      )
    }
  }
  const comparison = (): Node => {
    let left = sum()
    while (true) {
      const op = ['>=', '<=', '==', '!=', '>', '<'].find(take)
      if (!op) return left
      const prior = left,
        right = sum()
      if (units) commonUnit(prior.dimension, right.dimension)
      left = node(
        (env) => {
          const a = prior(env),
            b = right(env)
          return Number(
            op === '>='
              ? a >= b
              : op === '<='
                ? a <= b
                : op === '=='
                  ? a === b
                  : op === '!='
                    ? a !== b
                    : op === '>'
                      ? a > b
                      : a < b,
          )
        },
        units ? {} : undefined,
      )
    }
  }
  const root = comparison()
  space()
  if (pos !== source.length) throw new Error(`位置 ${pos + 1} 存在无效语法`)
  return {
    names: Object.freeze([...names]),
    evaluate: (env) => root(env),
    ...(root.dimension ? { dimension: root.dimension } : {}),
  }
}
