import {
  c,
  encodeModule,
  g,
  iff,
  load,
  loop,
  op,
  ret,
  set,
  store,
  type Expr,
  type Op,
  type Statement,
} from '../../plugins/compute-wasm-local/solvers/encoder'

/** A small, inspectable JSON language. All operations and values are i32. */
export const sourceGrammar = `JSON object {"locals":[name,...],"body":[statement,...]}. The ABI parameters are inPtr, inLen and outPtr. All values are signed i32. Expressions: {"kind":"const","value":i32}, {"kind":"get","name":name}, {"kind":"load","address":expr}, {"kind":"binary","op":op,"left":expr,"right":expr}. Ops: add, sub, mul, and, or, shl, shr_u, eq, ne, lt_s, gt_s, le_s, ge_s. Statements: {"kind":"set","name":name,"value":expr}, {"kind":"store","address":expr,"value":expr}, {"kind":"if","condition":expr,"yes":[statement,...],"no":[statement,...]}, {"kind":"while","condition":expr,"body":[statement,...]}, {"kind":"return","value":expr}. Input i32 values begin at inPtr; inLen is the number of values. Write the effect (0 or 1) and data to outPtr as i32s. Return their total count, 0 for infeasible, -1 for invalid input, -2 for missing data. Addresses are byte offsets. A Worker enforces the execution timeout.`

/** Compact C/JS-like bounded i32 DSL compiled deterministically to ABI-1 Wasm. */
export const calcGrammar = `forma-calc/1 (bounded signed i32, zero imports, 64 KiB fixed memory):
Built-ins: n = input length (i32); in[i] = read-only input element (out-of-bounds returns invalid); buf[i] = scratchpad i32 array (0..4095, out-of-bounds returns invalid).
Statements: let x = expr; | x = expr; | x += expr; | x -= expr; | x++; | x--; | buf[i] = expr; | if (cond) { ... } else if (cond) { ... } else { ... } | while (cond) { ... } | for (let i = 0; i < n; i++) { ... } | emit(e0, ...); | infeasible; | invalid; | missing;
Expressions: integer literals, identifiers, n, in[e], buf[e], (e), unary - !, binary * / % + - << >> < <= > >= == != & | && || (&& and || short-circuit; / and % by 0 return invalid).
No break, continue, functions, floats, strings or arrays other than in[] and buf[].
Every execution path must end with emit(...);, infeasible;, invalid;, or missing;.
Always validate n and input constraints first, returning missing; if n == 0 and invalid; for bad values or malformed lengths.`

const parameters = ['inPtr', 'inLen', 'outPtr']
const operations = new Set([
  'add',
  'sub',
  'mul',
  'div_s',
  'rem_s',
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
const fail = (message = 'Invalid capability source'): never => {
  throw Error(message)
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

function compileJsonAst(source: string): Uint8Array {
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

// ---------- forma-calc/1 recursive-descent parser & lowerer ----------

type TokenKind = 'num' | 'id' | 'sym' | 'eof'
type Token = { kind: TokenKind; value: string; line: number }

const SCRATCH_OFFSET = 32768 // free area inside single 64 KiB page (inPtr=4096, outPtr=8192)
const SCRATCH_LEN = 4096
const INT32_MIN = -2147483648
const INT32_MAX = 2147483647
const MAX_LOCALS = 64
const MAX_NODES = 2048
const MAX_DEPTH = 32

const twoCharSyms = new Set(['<=', '>=', '==', '!=', '&&', '||', '<<', '>>', '+=', '-=', '++', '--'])
const oneCharSyms = new Set([
  '+',
  '-',
  '*',
  '/',
  '%',
  '&',
  '|',
  '!',
  '<',
  '>',
  '=',
  '(',
  ')',
  '{',
  '}',
  '[',
  ']',
  ';',
  ',',
  '?',
  ':',
])
const reserved = new Set([
  'let',
  'const',
  'var',
  'int',
  'if',
  'else',
  'while',
  'for',
  'emit',
  'infeasible',
  'invalid',
  'missing',
  'in',
  'buf',
  'n',
  'inPtr',
  'inLen',
  'outPtr',
])

function tokenize(source: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  let line = 1
  const len = source.length
  while (i < len) {
    const ch = source[i]
    if (ch === '\n') {
      line++
      i++
      continue
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++
      continue
    }
    if (ch === '/' && source[i + 1] === '/') {
      while (i < len && source[i] !== '\n') i++
      continue
    }
    if (ch === '/' && source[i + 1] === '*') {
      const startLine = line
      i += 2
      let closed = false
      while (i < len) {
        if (source[i] === '\n') line++
        if (source[i] === '*' && source[i + 1] === '/') {
          i += 2
          closed = true
          break
        }
        i++
      }
      if (!closed) fail(`Line ${startLine}: unterminated block comment`)
      continue
    }
    if (ch >= '0' && ch <= '9') {
      const start = i
      while (i < len && source[i] >= '0' && source[i] <= '9') i++
      if (i < len && source[i] === '.' && source[i + 1] >= '0' && source[i + 1] <= '9')
        fail(`Line ${line}: floating-point numbers are not supported; use signed i32 integers`)
      tokens.push({ kind: 'num', value: source.slice(start, i), line })
      continue
    }
    if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_') {
      const start = i
      while (
        i < len &&
        ((source[i] >= 'A' && source[i] <= 'Z') ||
          (source[i] >= 'a' && source[i] <= 'z') ||
          (source[i] >= '0' && source[i] <= '9') ||
          source[i] === '_')
      )
        i++
      tokens.push({ kind: 'id', value: source.slice(start, i), line })
      continue
    }
    const two = source.slice(i, i + 2)
    if (twoCharSyms.has(two)) {
      tokens.push({ kind: 'sym', value: two, line })
      i += 2
      continue
    }
    if (oneCharSyms.has(ch)) {
      tokens.push({ kind: 'sym', value: ch, line })
      i++
      continue
    }
    fail(`Line ${line}: unexpected character '${ch}'`)
  }
  tokens.push({ kind: 'eof', value: '', line })
  return tokens
}

type LoweredExpr = { stmts: Statement[]; expr: Expr }

function endsWithReturn(stmts: Statement[]): boolean {
  const last = stmts.at(-1)
  if (!last) return false
  if (last.kind === 'return') return true
  if (last.kind === 'if' && last.no.length > 0)
    return endsWithReturn(last.yes) && endsWithReturn(last.no)
  return false
}

function compileCalc(source: string): Uint8Array {
  const tokens = tokenize(source)
  let pos = 0
  let nodes = 0
  const userLocals = new Set<string>()
  const tempLocals: string[] = []
  const loopLocals: string[] = []
  let loopCount = 0
  let tempInUse = 0

  const peek = () => tokens[pos]
  const next = () => tokens[pos++]
  const checkSym = (value: string) => peek().kind === 'sym' && peek().value === value
  const checkId = (value: string) => peek().kind === 'id' && peek().value === value
  const matchSym = (value: string) => {
    if (checkSym(value)) {
      pos++
      return true
    }
    return false
  }
  const expectSym = (value: string, line = peek().line) => {
    if (!matchSym(value))
      fail(`Line ${peek().line}: expected '${value}'${peek().kind === 'eof' ? ' before end of program' : ` (got '${peek().value}')`} (near line ${line})`)
  }
  const visit = (depth: number, line: number) => {
    if (++nodes > MAX_NODES) fail(`Line ${line}: program exceeds ${MAX_NODES} AST nodes`)
    if (depth > MAX_DEPTH) fail(`Line ${line}: nesting exceeds maximum depth ${MAX_DEPTH}`)
  }
  const totalLocals = () => userLocals.size + tempLocals.length + loopLocals.length
  const declareUser = (name: string, line: number) => {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(name))
      fail(`Line ${line}: invalid variable name '${name}'`)
    if (reserved.has(name))
      fail(`Line ${line}: '${name}' is reserved and cannot be declared as a variable`)
    if (userLocals.has(name)) return name
    if (totalLocals() >= MAX_LOCALS)
      fail(`Line ${line}: exceeded maximum local variable limit (${MAX_LOCALS})`)
    userLocals.add(name)
    return name
  }
  const requireVar = (name: string, line: number): string => {
    if (name === 'n') return 'inLen'
    if (userLocals.has(name)) return name
    if (reserved.has(name)) return fail(`Line ${line}: '${name}' cannot be used as a variable`)
    return fail(`Line ${line}: unknown variable '${name}' — declare with 'let ${name} = 0;'`)
  }
  const allocTemp = (line: number): string => {
    if (tempInUse < tempLocals.length) return tempLocals[tempInUse++]
    if (totalLocals() >= MAX_LOCALS)
      fail(`Line ${line}: exceeded maximum local variable limit (${MAX_LOCALS})`)
    const name = `__t${tempLocals.length}`
    tempLocals.push(name)
    tempInUse++
    return name
  }
  const allocLoopVar = (line: number): string => {
    if (totalLocals() >= MAX_LOCALS)
      fail(`Line ${line}: exceeded maximum local variable limit (${MAX_LOCALS})`)
    const name = `__l${loopCount++}`
    loopLocals.push(name)
    return name
  }
  const withSavedTemps = <T>(fn: () => T): T => {
    const saved = tempInUse
    try {
      return fn()
    } finally {
      tempInUse = saved
    }
  }
  const parseIntLiteral = (raw: string, line: number, negative = false): number => {
    const num = Number(negative ? '-' + raw : raw)
    if (!Number.isSafeInteger(num) || num < INT32_MIN || num > INT32_MAX)
      fail(`Line ${line}: integer literal '${negative ? '-' : ''}${raw}' out of signed i32 range`)
    return num
  }

  function parsePrimary(depth: number): LoweredExpr {
    const tok = peek()
    visit(depth, tok.line)
    if (tok.kind === 'num') {
      next()
      return { stmts: [], expr: c(parseIntLiteral(tok.value, tok.line)) }
    }
    if (tok.kind === 'sym' && tok.value === '(') {
      next()
      const inner = parseTernary(depth + 1)
      expectSym(')', tok.line)
      return inner
    }
    if (tok.kind === 'id') {
      if (tok.value === 'in' || tok.value === 'buf') {
        const arrayName = tok.value
        next()
        expectSym('[', tok.line)
        const idx = parseTernary(depth + 1)
        expectSym(']', tok.line)
        const t = allocTemp(tok.line)
        const maxBound = arrayName === 'in' ? g('inLen') : c(SCRATCH_LEN)
        const baseAddr = arrayName === 'in' ? g('inPtr') : c(SCRATCH_OFFSET)
        const boundsCheck = iff(
          op('or', op('lt_s', g(t), c(0)), op('ge_s', g(t), maxBound)),
          [ret(c(-1))],
        )
        return {
          stmts: [...idx.stmts, set(t, idx.expr), boundsCheck],
          expr: load(op('add', baseAddr, op('shl', g(t), c(2)))),
        }
      }
      if (tok.value === 'n') {
        next()
        return { stmts: [], expr: g('inLen') }
      }
      if (tok.value === 'true') {
        next()
        return { stmts: [], expr: c(1) }
      }
      if (tok.value === 'false') {
        next()
        return { stmts: [], expr: c(0) }
      }
      next()
      if (checkSym('('))
        fail(`Line ${tok.line}: function call '${tok.value}(...)' is not supported in forma-calc/1`)
      return { stmts: [], expr: g(requireVar(tok.value, tok.line)) }
    }
    return fail(`Line ${tok.line}: expected expression (got '${tok.value || 'EOF'}')`)
  }

  function parseUnary(depth: number): LoweredExpr {
    const tok = peek()
    if (tok.kind === 'sym' && tok.value === '-') {
      next()
      if (peek().kind === 'num') {
        const num = next()
        return { stmts: [], expr: c(parseIntLiteral(num.value, num.line, true)) }
      }
      visit(depth, tok.line)
      const inner = parseUnary(depth + 1)
      return { stmts: inner.stmts, expr: op('sub', c(0), inner.expr) }
    }
    if (tok.kind === 'sym' && tok.value === '!') {
      next()
      visit(depth, tok.line)
      const inner = parseUnary(depth + 1)
      return { stmts: inner.stmts, expr: op('eq', inner.expr, c(0)) }
    }
    return parsePrimary(depth)
  }

  function parseBinary(
    depth: number,
    nextLevel: (d: number) => LoweredExpr,
    table: Record<string, Op>,
  ): LoweredExpr {
    let left = nextLevel(depth)
    while (peek().kind === 'sym' && Object.hasOwn(table, peek().value)) {
      const symTok = next()
      const wasmOp = table[symTok.value]
      visit(depth, symTok.line)
      const right = nextLevel(depth + 1)
      if (wasmOp === 'div_s' || wasmOp === 'rem_s') {
        const lt = allocTemp(symTok.line)
        const rt = allocTemp(symTok.line)
        const guard = iff(
          op(
            'or',
            op('eq', g(rt), c(0)),
            op('and', op('eq', g(lt), c(INT32_MIN)), op('eq', g(rt), c(-1))),
          ),
          [ret(c(-1))],
        )
        left = {
          stmts: [...left.stmts, set(lt, left.expr), ...right.stmts, set(rt, right.expr), guard],
          expr: op(wasmOp, g(lt), g(rt)),
        }
      } else {
        if (right.stmts.length > 0) {
          const lt = allocTemp(symTok.line)
          left = {
            stmts: [...left.stmts, set(lt, left.expr), ...right.stmts],
            expr: op(wasmOp, g(lt), right.expr),
          }
        } else {
          left = {
            stmts: left.stmts,
            expr: op(wasmOp, left.expr, right.expr),
          }
        }
      }
    }
    return left
  }

  const parseMul = (d: number) => parseBinary(d, parseUnary, { '*': 'mul', '/': 'div_s', '%': 'rem_s' })
  const parseAdd = (d: number) => parseBinary(d, parseMul, { '+': 'add', '-': 'sub' })
  const parseShift = (d: number) => parseBinary(d, parseAdd, { '<<': 'shl', '>>': 'shr_u' })
  const parseRel = (d: number) =>
    parseBinary(d, parseShift, { '<': 'lt_s', '<=': 'le_s', '>': 'gt_s', '>=': 'ge_s' })
  const parseEq = (d: number) => parseBinary(d, parseRel, { '==': 'eq', '!=': 'ne' })
  const parseBitAnd = (d: number) => parseBinary(d, parseEq, { '&': 'and' })
  const parseBitOr = (d: number) => parseBinary(d, parseBitAnd, { '|': 'or' })

  function parseAnd(depth: number): LoweredExpr {
    let left = parseBitOr(depth)
    while (peek().kind === 'sym' && peek().value === '&&') {
      const tok = next()
      visit(depth, tok.line)
      const t = allocTemp(tok.line)
      const right = parseBitOr(depth + 1)
      left = {
        stmts: [
          ...left.stmts,
          set(t, c(0)),
          iff(left.expr, [...right.stmts, set(t, op('ne', right.expr, c(0)))]),
        ],
        expr: g(t),
      }
    }
    return left
  }

  function parseOr(depth: number): LoweredExpr {
    let left = parseAnd(depth)
    while (peek().kind === 'sym' && peek().value === '||') {
      const tok = next()
      visit(depth, tok.line)
      const t = allocTemp(tok.line)
      const right = parseAnd(depth + 1)
      left = {
        stmts: [
          ...left.stmts,
          set(t, c(1)),
          iff(op('eq', left.expr, c(0)), [...right.stmts, set(t, op('ne', right.expr, c(0)))]),
        ],
        expr: g(t),
      }
    }
    return left
  }

  function parseTernary(depth: number): LoweredExpr {
    const cond = parseOr(depth)
    if (!checkSym('?')) return cond
    const tok = next()
    visit(depth, tok.line)
    const t = allocTemp(tok.line)
    const yes = parseTernary(depth + 1)
    expectSym(':', tok.line)
    const no = parseTernary(depth + 1)
    return {
      stmts: [
        ...cond.stmts,
        iff(cond.expr, [...yes.stmts, set(t, yes.expr)], [...no.stmts, set(t, no.expr)]),
      ],
      expr: g(t),
    }
  }

  function parseSimpleAssign(depth: number, requireDeclared: boolean): Statement[] {
    const tok = peek()
    visit(depth, tok.line)
    if (checkId('let') || checkId('const') || checkId('var') || checkId('int')) {
      next()
      const idTok = next()
      if (idTok.kind !== 'id') fail(`Line ${idTok.line}: expected variable name after '${tok.value}'`)
      const name = declareUser(idTok.value, idTok.line)
      if (!matchSym('=')) return [set(name, c(0))]
      const val = parseTernary(depth + 1)
      return [...val.stmts, set(name, val.expr)]
    }
    if (tok.kind === 'id' && tok.value === 'buf') {
      next()
      expectSym('[', tok.line)
      const idx = parseTernary(depth + 1)
      expectSym(']', tok.line)
      expectSym('=', tok.line)
      const val = parseTernary(depth + 1)
      const t = allocTemp(tok.line)
      return [
        ...idx.stmts,
        set(t, idx.expr),
        iff(op('or', op('lt_s', g(t), c(0)), op('ge_s', g(t), c(SCRATCH_LEN))), [ret(c(-1))]),
        ...val.stmts,
        store(op('add', c(SCRATCH_OFFSET), op('shl', g(t), c(2))), val.expr),
      ]
    }
    if (tok.kind !== 'id')
      fail(`Line ${tok.line}: expected assignment or statement (got '${tok.value || 'EOF'}')`)
    if (tok.value === 'in') fail(`Line ${tok.line}: 'in[]' is read-only; copy values into 'buf[]' to mutate`)
    if (tok.value === 'n') fail(`Line ${tok.line}: 'n' is read-only`)
    const name = requireDeclared ? requireVar(tok.value, tok.line) : declareUser(tok.value, tok.line)
    next()
    if (matchSym('++')) return [set(name, op('add', g(name), c(1)))]
    if (matchSym('--')) return [set(name, op('sub', g(name), c(1)))]
    if (matchSym('+=')) {
      const val = parseTernary(depth + 1)
      return [...val.stmts, set(name, op('add', g(name), val.expr))]
    }
    if (matchSym('-=')) {
      const val = parseTernary(depth + 1)
      return [...val.stmts, set(name, op('sub', g(name), val.expr))]
    }
    expectSym('=', tok.line)
    const val = parseTernary(depth + 1)
    return [...val.stmts, set(name, val.expr)]
  }

  function parseBlock(depth: number): Statement[] {
    const start = peek().line
    expectSym('{', start)
    const out: Statement[] = []
    while (!checkSym('}')) {
      if (peek().kind === 'eof') fail(`Line ${start}: unclosed '{'`)
      out.push(...parseStatement(depth + 1))
    }
    next()
    return out
  }

  function parseBlockOrSingle(depth: number): Statement[] {
    if (checkSym('{')) return parseBlock(depth)
    return parseStatement(depth)
  }

  function parseIf(depth: number): Statement[] {
    const tok = next()
    visit(depth, tok.line)
    const { cond, yes } = withSavedTemps(() => {
      expectSym('(', tok.line)
      const cExpr = parseTernary(depth + 1)
      expectSym(')', tok.line)
      return { cond: cExpr, yes: parseBlockOrSingle(depth + 1) }
    })
    let no: Statement[] = []
    if (checkId('else')) {
      next()
      no = checkId('if') ? parseIf(depth + 1) : parseBlockOrSingle(depth + 1)
    }
    return [...cond.stmts, iff(cond.expr, yes, no)]
  }

  function parseStatement(depth: number): Statement[] {
    const tok = peek()
    visit(depth, tok.line)
    if (tok.kind === 'sym' && tok.value === ';') {
      next()
      return []
    }
    if (tok.kind === 'id' && tok.value === 'break')
      fail(`Line ${tok.line}: 'break' is not supported; use a loop flag local`)
    if (tok.kind === 'id' && tok.value === 'continue')
      fail(`Line ${tok.line}: 'continue' is not supported; guard the remaining body with 'if'`)
    if (tok.kind === 'id' && tok.value === 'function')
      fail(`Line ${tok.line}: user functions are not supported in forma-calc/1; write inline loops`)
    if (tok.kind === 'id' && tok.value === 'return') {
      next()
      if (checkId('emit') || checkId('infeasible') || checkId('invalid') || checkId('missing')) {
        return parseStatement(depth)
      }
      fail(`Line ${tok.line}: use emit(val, ...);, infeasible;, invalid;, or missing; instead of return`)
    }
    if (checkId('if')) return parseIf(depth)
    if (checkId('while')) {
      next()
      const flag = allocLoopVar(tok.line)
      const { cond, body } = withSavedTemps(() => {
        expectSym('(', tok.line)
        const cExpr = parseTernary(depth + 1)
        expectSym(')', tok.line)
        return { cond: cExpr, body: parseBlockOrSingle(depth + 1) }
      })
      return [
        set(flag, c(1)),
        loop(g(flag), [...cond.stmts, iff(op('eq', cond.expr, c(0)), [set(flag, c(0))], body)]),
      ]
    }
    if (checkId('for')) {
      next()
      expectSym('(', tok.line)
      const init = checkSym(';') ? [] : withSavedTemps(() => parseSimpleAssign(depth + 1, true))
      expectSym(';', tok.line)
      const flag = allocLoopVar(tok.line)
      const cond: LoweredExpr = checkSym(';')
        ? { stmts: [], expr: c(1) }
        : withSavedTemps(() => parseTernary(depth + 1))
      expectSym(';', tok.line)
      const step = checkSym(')') ? [] : withSavedTemps(() => parseSimpleAssign(depth + 1, true))
      expectSym(')', tok.line)
      const body = parseBlockOrSingle(depth + 1)
      return [
        ...init,
        set(flag, c(1)),
        loop(g(flag), [
          ...cond.stmts,
          iff(op('eq', cond.expr, c(0)), [set(flag, c(0))], [...body, ...step]),
        ]),
      ]
    }
    if (checkId('emit')) {
      next()
      return withSavedTemps(() => {
        expectSym('(', tok.line)
        const vals: LoweredExpr[] = []
        if (!checkSym(')')) {
          const nextTok = peek()
          if (
            nextTok.kind === 'id' &&
            (nextTok.value === 'invalid' || nextTok.value === 'infeasible' || nextTok.value === 'missing') &&
            tokens[pos + 1]?.kind === 'sym' &&
            tokens[pos + 1]?.value === ')'
          ) {
            fail(
              `Line ${nextTok.line}: write '${nextTok.value};' directly instead of 'emit(${nextTok.value});'`,
            )
          }
          vals.push(parseTernary(depth + 1))
          while (matchSym(',')) vals.push(parseTernary(depth + 1))
        }
        expectSym(')', tok.line)
        if (!vals.length) fail(`Line ${tok.line}: emit(...) requires at least one i32 value`)
        if (vals.length > 255) fail(`Line ${tok.line}: emit(...) supports at most 255 values`)
        expectSym(';', tok.line)
        const stmts: Statement[] = []
        const saved = vals.map((v) => {
          const t = allocTemp(tok.line)
          stmts.push(...v.stmts, set(t, v.expr))
          return t
        })
        stmts.push(store(g('outPtr'), c(1)))
        saved.forEach((t, idx) => {
          stmts.push(store(op('add', g('outPtr'), c(4 * (idx + 1))), g(t)))
        })
        stmts.push(ret(c(1 + saved.length)))
        return stmts
      })
    }
    if (checkId('infeasible')) {
      next()
      expectSym(';', tok.line)
      return [ret(c(0))]
    }
    if (checkId('invalid')) {
      next()
      expectSym(';', tok.line)
      return [ret(c(-1))]
    }
    if (checkId('missing')) {
      next()
      expectSym(';', tok.line)
      return [ret(c(-2))]
    }
    const assign = withSavedTemps(() => parseSimpleAssign(depth, true))
    expectSym(';', tok.line)
    return assign
  }

  const body: Statement[] = []
  while (peek().kind !== 'eof') body.push(...parseStatement(1))
  if (!body.length) fail('Line 1: program is empty')
  if (!endsWithReturn(body))
    fail(
      `Line ${peek().line}: every execution path must end with emit(...);, infeasible;, invalid;, or missing;`,
    )
  const allLocals = [...userLocals, ...tempLocals, ...loopLocals]
  const bytes = encodeModule([
    { name: 'run', params: parameters, locals: allLocals, result: true, body },
  ])
  if (bytes.length > 48 * 1024)
    fail(`Compiled Wasm exceeds 48 KiB limit (${bytes.length} bytes)`)
  if (!WebAssembly.validate(bytes as Uint8Array<ArrayBuffer>))
    fail('Compiled Wasm failed validation')
  return bytes
}

export type FormaFold = {
  format: 'forma-fold/1'
  emptyStatus: 'missing' | 'invalid' | 'ok'
  minLen: number
  invalidWhen: string
  start: number
  stride: 0 | 1 | 2
  initA: string
  initB: string
  itemInvalidWhen: string
  stepWhen: string
  nextA: string
  nextB: string
  infeasibleWhen: string
  output: string
}

function cleanFoldExpr(raw: unknown, field: string, fallback: string): string {
  if (typeof raw !== 'string') return fail(`forma-fold/1 field '${field}' must be a string`)
  if (raw.length > 240) return fail(`forma-fold/1 field '${field}' exceeds 240 characters`)
  if (/[;{}\r\n]/.test(raw))
    return fail(`forma-fold/1 field '${field}' contains disallowed character (; { } or newline)`)
  const trimmed = raw.trim()
  return trimmed || fallback
}

function validateFoldProgram(raw: unknown): FormaFold {
  if (!isRecord(raw) || raw.format !== 'forma-fold/1') return fail('Invalid forma-fold/1 program')
  if (raw.emptyStatus !== 'missing' && raw.emptyStatus !== 'invalid' && raw.emptyStatus !== 'ok')
    return fail("forma-fold/1 field 'emptyStatus' must be 'missing', 'invalid', or 'ok'")
  if (
    typeof raw.minLen !== 'number' ||
    !Number.isInteger(raw.minLen) ||
    raw.minLen < 0 ||
    raw.minLen > 16
  )
    return fail("forma-fold/1 field 'minLen' must be an integer 0..16")
  if (
    typeof raw.start !== 'number' ||
    !Number.isInteger(raw.start) ||
    raw.start < 0 ||
    raw.start > 16
  )
    return fail("forma-fold/1 field 'start' must be an integer 0..16")
  if (raw.stride !== 0 && raw.stride !== 1 && raw.stride !== 2)
    return fail("forma-fold/1 field 'stride' must be 0, 1, or 2")
  const output = cleanFoldExpr(raw.output, 'output', '')
  if (!output) return fail("forma-fold/1 requires a non-empty 'output' expression")
  return {
    format: 'forma-fold/1',
    emptyStatus: raw.emptyStatus,
    minLen: raw.minLen,
    invalidWhen: cleanFoldExpr(raw.invalidWhen, 'invalidWhen', '0'),
    start: raw.start,
    stride: raw.stride,
    initA: cleanFoldExpr(raw.initA, 'initA', '0'),
    initB: cleanFoldExpr(raw.initB, 'initB', '0'),
    itemInvalidWhen: cleanFoldExpr(raw.itemInvalidWhen, 'itemInvalidWhen', '0'),
    stepWhen: cleanFoldExpr(raw.stepWhen, 'stepWhen', '1'),
    nextA: cleanFoldExpr(raw.nextA, 'nextA', 'a'),
    nextB: cleanFoldExpr(raw.nextB, 'nextB', 'b'),
    infeasibleWhen: cleanFoldExpr(raw.infeasibleWhen, 'infeasibleWhen', '0'),
    output,
  }
}

/** Deterministically lower a forma-fold/1 vector expression machine to forma-calc/1 source. */
export function lowerFoldToCalc(raw: FormaFold): string {
  const f = validateFoldProgram(raw)
  const lines: string[] = []
  if (f.emptyStatus === 'missing') lines.push('if (n == 0) { missing; }')
  else if (f.emptyStatus === 'invalid') lines.push('if (n == 0) { invalid; }')
  if (f.minLen > 0) lines.push(`if (n < ${f.minLen}) { invalid; }`)
  if (f.invalidWhen !== '0') lines.push(`if (${f.invalidWhen}) { invalid; }`)
  lines.push(`let a = ${f.initA};`)
  lines.push(`let b = ${f.initB};`)
  if (f.stride > 0) {
    if (f.start > 0) lines.push(`if (n < ${f.start}) { invalid; }`)
    if (f.stride > 1) lines.push(`if ((n - ${f.start}) % ${f.stride} != 0) { invalid; }`)
    lines.push(`for (let i = ${f.start}; i < n; i += ${f.stride}) {`)
    lines.push('  let x = in[i];')
    if (f.stride === 2) lines.push('  let y = in[i + 1];')
    if (f.itemInvalidWhen !== '0') lines.push(`  if (${f.itemInvalidWhen}) { invalid; }`)
    if (f.stepWhen !== '0') {
      lines.push(`  if (${f.stepWhen}) {`)
      lines.push(`    let na = ${f.nextA};`)
      lines.push(`    let nb = ${f.nextB};`)
      lines.push('    a = na;')
      lines.push('    b = nb;')
      lines.push('  }')
    }
    lines.push('}')
  }
  if (f.infeasibleWhen !== '0') lines.push(`if (${f.infeasibleWhen}) { infeasible; }`)
  lines.push(`emit(${f.output});`)
  return lines.join('\n')
}

function compileFold(raw: unknown): Uint8Array {
  const lowered = lowerFoldToCalc(validateFoldProgram(raw))
  try {
    return compileCalc(lowered)
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'invalid expression'
    return fail(`forma-fold/1 compile error: ${detail}`)
  }
}

/** Compact readable key=value representation of a forma-fold/1 spec for repair prompts. */
export function formatFoldSource(source: string): string {
  let parsed: unknown
  try {
    parsed = JSON.parse(source)
  } catch {
    return source
  }
  if (!isRecord(parsed) || parsed.format !== 'forma-fold/1') return source
  const keys: (keyof Omit<FormaFold, 'format'>)[] = [
    'emptyStatus',
    'minLen',
    'invalidWhen',
    'start',
    'stride',
    'initA',
    'initB',
    'itemInvalidWhen',
    'stepWhen',
    'nextA',
    'nextB',
    'infeasibleWhen',
    'output',
  ]
  return keys.map((k) => `${k}=${String(parsed[k] ?? '')}`).join('\n')
}

/** Compile structured JSON AST, forma-fold/1 expression machine, or forma-calc/1 source to one fixed-memory ABI-1 Wasm module. No source is executed. */
export function compileCapability(source: string): Uint8Array {
  if (typeof source !== 'string' || new TextEncoder().encode(source).length > 48 * 1024)
    return fail()
  const trimmed = source.trim()
  if (!trimmed) return fail()
  if (trimmed.startsWith('{')) {
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      return fail()
    }
    if (isRecord(parsed) && parsed.format === 'forma-fold/1') return compileFold(parsed)
    return compileJsonAst(trimmed)
  }
  return compileCalc(trimmed)
}
