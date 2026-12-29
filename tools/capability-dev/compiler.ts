import {
  encodeModule,
  type Expr,
  type Op,
  type Statement,
} from '../../plugins/compute-wasm-local/solvers/encoder'

/** A small, inspectable JSON language. All operations and values are i32. */
export const sourceGrammar = `JSON object {"locals":[name,...],"body":[statement,...]}. The ABI parameters are inPtr, inLen and outPtr. All values are signed i32. Expressions: {"kind":"const","value":i32}, {"kind":"get","name":name}, {"kind":"load","address":expr}, {"kind":"binary","op":op,"left":expr,"right":expr}. Ops: add, sub, mul, and, or, shl, shr_u, eq, ne, lt_s, gt_s, le_s, ge_s. Statements: {"kind":"set","name":name,"value":expr}, {"kind":"store","address":expr,"value":expr}, {"kind":"if","condition":expr,"yes":[statement,...],"no":[statement,...]}, {"kind":"while","condition":expr,"body":[statement,...]}, {"kind":"return","value":expr}. Input i32 values begin at inPtr; inLen is the number of values. Write the effect (0 or 1) and data to outPtr as i32s. Return their total count, 0 for infeasible, -1 for invalid input, -2 for missing data. Addresses are byte offsets. A Worker enforces the execution timeout.`

const parameters = ['inPtr', 'inLen', 'outPtr']
const operations = new Set([
  'add',
  'sub',
  'mul',
  'and',
  'or',
  'shl',
  'shr_u',
  'eq',
  'ne',
  'lt_s',
  'gt_s',
  'le_s',
  'ge_s',
])
const fail = (): never => {
  throw Error('Invalid capability source')
}
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
function object(value: unknown, fields: string[]): Record<string, unknown> {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== fields.length ||
    fields.some((key) => !Object.hasOwn(value, key))
  )
    return fail()
  return value
}

/** Compile structured source to one fixed-memory ABI-1 Wasm module. No source is executed. */
export function compileCapability(source: string): Uint8Array {
  if (typeof source !== 'string' || new TextEncoder().encode(source).length > 48 * 1024) return fail()
  let parsed: unknown
  try {
    parsed = JSON.parse(source)
  } catch {
    return fail()
  }
  const program = object(parsed, ['locals', 'body'])
  if (!Array.isArray(program.locals) || program.locals.length > 64) return fail()
  const locals = program.locals
  if (locals.some((name) => typeof name !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(name)))
    return fail()
  const names = new Set<string>([...parameters, ...(locals as string[])])
  if (names.size !== parameters.length + locals.length) return fail()
  let nodes = 0
  const visit = (depth: number) => {
    if (++nodes > 2048 || depth > 32) fail()
  }
  const identifier = (value: unknown): string => {
    if (typeof value !== 'string' || !names.has(value)) return fail()
    return value
  }
  const expression = (value: unknown, depth: number): Expr => {
    visit(depth)
    if (!isRecord(value)) return fail()
    switch (value.kind) {
      case 'const': {
        const item = object(value, ['kind', 'value'])
        if (
          typeof item.value !== 'number' ||
          !Number.isInteger(item.value) ||
          item.value < -2147483648 ||
          item.value > 2147483647
        )
          return fail()
        return { kind: 'const', value: item.value }
      }
      case 'get': {
        const item = object(value, ['kind', 'name'])
        return { kind: 'get', name: identifier(item.name) }
      }
      case 'load': {
        const item = object(value, ['kind', 'address'])
        return { kind: 'load', address: expression(item.address, depth + 1) }
      }
      case 'binary': {
        const item = object(value, ['kind', 'op', 'left', 'right'])
        if (typeof item.op !== 'string' || !operations.has(item.op)) return fail()
        return {
          kind: 'binary',
          op: item.op as Op,
          left: expression(item.left, depth + 1),
          right: expression(item.right, depth + 1),
        }
      }
      default:
        return fail()
    }
  }
  const statements = (value: unknown, depth: number): Statement[] => {
    if (!Array.isArray(value) || value.length > 2048) return fail()
    return value.map((entry): Statement => {
      visit(depth)
      if (!isRecord(entry)) return fail()
      switch (entry.kind) {
        case 'set': {
          const item = object(entry, ['kind', 'name', 'value'])
          return { kind: 'set', name: identifier(item.name), value: expression(item.value, depth + 1) }
        }
        case 'store': {
          const item = object(entry, ['kind', 'address', 'value'])
          return {
            kind: 'store',
            address: expression(item.address, depth + 1),
            value: expression(item.value, depth + 1),
          }
        }
        case 'if': {
          const item = object(entry, ['kind', 'condition', 'yes', 'no'])
          return {
            kind: 'if',
            condition: expression(item.condition, depth + 1),
            yes: statements(item.yes, depth + 1),
            no: statements(item.no, depth + 1),
          }
        }
        case 'while': {
          const item = object(entry, ['kind', 'condition', 'body'])
          return {
            kind: 'while',
            condition: expression(item.condition, depth + 1),
            body: statements(item.body, depth + 1),
          }
        }
        case 'return': {
          const item = object(entry, ['kind', 'value'])
          return { kind: 'return', value: expression(item.value, depth + 1) }
        }
        default:
          return fail()
      }
    })
  }
  const body = statements(program.body, 1)
  const bytes = encodeModule([
    { name: 'run', params: parameters, locals: locals as string[], result: true, body },
  ])
  if (bytes.length > 48 * 1024 || !WebAssembly.validate(bytes as Uint8Array<ArrayBuffer>)) return fail()
  return bytes
}
