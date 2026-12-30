// A deliberately small wasm32 encoder for the instructions used by the two
// solvers. The source programs name operations and structured control flow.
// All integers and lengths use canonical LEB128; no dependencies or imports.

export type Op =
  | 'add'
  | 'sub'
  | 'mul'
  | 'div_s'
  | 'rem_s'
  | 'and'
  | 'or'
  | 'shl'
  | 'shr_u'
  | 'eq'
  | 'ne'
  | 'lt_s'
  | 'gt_s'
  | 'le_s'
  | 'ge_s'
export type Expr =
  | { kind: 'const'; value: number }
  | { kind: 'get'; name: string }
  | { kind: 'load'; address: Expr }
  | { kind: 'binary'; op: Op; left: Expr; right: Expr }
  | { kind: 'call'; name: string; args: Expr[] }
export type Statement =
  | { kind: 'set'; name: string; value: Expr }
  | { kind: 'store'; address: Expr; value: Expr }
  | { kind: 'if'; condition: Expr; yes: Statement[]; no: Statement[] }
  | { kind: 'while'; condition: Expr; body: Statement[] }
  | { kind: 'return'; value?: Expr }
  | { kind: 'call'; name: string; args: Expr[] }

export const c = (value: number): Expr => ({ kind: 'const', value })
export const g = (name: string): Expr => ({ kind: 'get', name })
export const load = (address: Expr): Expr => ({ kind: 'load', address })
export const op = (op: Op, left: Expr, right: Expr): Expr => ({ kind: 'binary', op, left, right })
export const set = (name: string, value: Expr): Statement => ({ kind: 'set', name, value })
export const store = (address: Expr, value: Expr): Statement => ({ kind: 'store', address, value })
export const iff = (condition: Expr, yes: Statement[], no: Statement[] = []): Statement => ({
  kind: 'if',
  condition,
  yes,
  no,
})
export const loop = (condition: Expr, body: Statement[]): Statement => ({
  kind: 'while',
  condition,
  body,
})
export const ret = (value?: Expr): Statement => ({ kind: 'return', value })
export const call = (name: string, ...args: Expr[]): Statement => ({ kind: 'call', name, args })

export type Func = {
  name: string
  params: string[]
  locals: string[]
  result: boolean
  body: Statement[]
}

const unsigned = (value: number): number[] => {
  if (!Number.isSafeInteger(value) || value < 0) throw Error('invalid unsigned integer')
  const out: number[] = []
  do {
    const next = value % 128
    value = Math.floor(value / 128)
    out.push(next | (value ? 128 : 0))
  } while (value)
  return out
}
const signed = (value: number): number[] => {
  if (!Number.isInteger(value) || value < -2147483648 || value > 2147483647) throw Error('invalid i32')
  const out: number[] = []
  for (;;) {
    const byte = value & 127
    value >>= 7
    const done = (value === 0 && !(byte & 64)) || (value === -1 && !!(byte & 64))
    out.push(byte | (done ? 0 : 128))
    if (done) return out
  }
}
const textBytes = (s: string) => {
  const bytes = [...new TextEncoder().encode(s)]
  return [...unsigned(bytes.length), ...bytes]
}
const section = (id: number, contents: number[]) => [id, ...unsigned(contents.length), ...contents]
const ops: Record<Op, number> = {
  add: 0x6a,
  sub: 0x6b,
  mul: 0x6c,
  div_s: 0x6d,
  rem_s: 0x6f,
  and: 0x71,
  or: 0x72,
  shl: 0x74,
  shr_u: 0x76,
  eq: 0x46,
  ne: 0x47,
  lt_s: 0x48,
  gt_s: 0x4a,
  le_s: 0x4c,
  ge_s: 0x4e,
}
export function encodeModule(functions: Func[]): Uint8Array {
  const ids = new Map(functions.map((f, i) => [f.name, i]))
  if (ids.size !== functions.length || !ids.has('run')) throw Error('invalid function names')
  const index = (names: string[], name: string) => {
    const i = names.indexOf(name)
    if (i < 0) throw Error('unknown local ' + name)
    return unsigned(i)
  }
  const functionId = (name: string) => {
    const value = ids.get(name)
    if (value === undefined) throw Error('unknown function ' + name)
    return unsigned(value)
  }
  const bodies = functions.map((f) => {
    const names = [...f.params, ...f.locals]
    if (new Set(names).size !== names.length) throw Error('duplicate local')
    const expr = (e: Expr): number[] => {
      switch (e.kind) {
        case 'const':
          return [0x41, ...signed(e.value)]
        case 'get':
          return [0x20, ...index(names, e.name)]
        case 'load':
          return [...expr(e.address), 0x28, 2, 0]
        case 'binary':
          return [...expr(e.left), ...expr(e.right), ops[e.op]]
        case 'call':
          return [...e.args.flatMap(expr), 0x10, ...functionId(e.name)]
      }
    }
    const statements = (items: Statement[]): number[] =>
      items.flatMap((s): number[] => {
        switch (s.kind) {
          case 'set':
            return [...expr(s.value), 0x21, ...index(names, s.name)]
          case 'store':
            return [...expr(s.address), ...expr(s.value), 0x36, 2, 0]
          case 'if':
            return [
              ...expr(s.condition),
              0x04,
              0x40,
              ...statements(s.yes),
              ...(s.no.length ? [0x05, ...statements(s.no)] : []),
              0x0b,
            ]
          case 'while':
            return [
              0x02,
              0x40,
              0x03,
              0x40,
              ...expr(s.condition),
              0x45,
              0x0d,
              1,
              ...statements(s.body),
              0x0c,
              0,
              0x0b,
              0x0b,
            ]
          case 'return':
            return [...(s.value ? expr(s.value) : []), 0x0f]
          case 'call':
            return [...s.args.flatMap(expr), 0x10, ...functionId(s.name)]
        }
      })
    const body = [
      ...(f.locals.length ? [1, ...unsigned(f.locals.length), 0x7f] : [0]),
      ...statements(f.body),
      0x0b,
    ]
    return [...unsigned(body.length), ...body]
  })
  const types = functions.flatMap((f) => [
    0x60,
    ...unsigned(f.params.length),
    ...f.params.map(() => 0x7f),
    f.result ? 1 : 0,
    ...(f.result ? [0x7f] : []),
  ])
  const code = [...unsigned(functions.length), ...bodies.flat()]
  return new Uint8Array([
    0,
    0x61,
    0x73,
    0x6d,
    1,
    0,
    0,
    0,
    ...section(1, [...unsigned(functions.length), ...types]),
    ...section(3, [...unsigned(functions.length), ...functions.flatMap((_, i) => unsigned(i))]),
    ...section(5, [1, 1, 1, 1]), // one unshared memory, min = max = one 64 KiB page
    ...section(7, [2, ...textBytes('memory'), 2, 0, ...textBytes('run'), 0, ...functionId('run')]),
    ...section(10, code),
  ])
}
