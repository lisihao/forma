// Source of both wasm32 programs. Operations describe Wasm semantics, and the
// encoder translates these trees into standard instructions without a compiler.
// Offsets 4096 and 8192 are caller-provided input/output. Scratch starts at 12000.
import {
  c,
  g,
  load,
  op,
  set,
  store,
  iff,
  loop,
  ret,
  call,
  encodeModule,
  type Expr,
  type Statement,
} from './encoder'

const add = (a: Expr, b: Expr) => op('add', a, b)
const sub = (a: Expr, b: Expr) => op('sub', a, b)
const mul = (a: Expr, b: Expr) => op('mul', a, b)
const and = (a: Expr, b: Expr) => op('and', a, b)
const or = (a: Expr, b: Expr) => op('or', a, b)
const eq = (a: Expr, b: Expr) => op('eq', a, b)
const ne = (a: Expr, b: Expr) => op('ne', a, b)
const lt = (a: Expr, b: Expr) => op('lt_s', a, b)
const gt = (a: Expr, b: Expr) => op('gt_s', a, b)
const le = (a: Expr, b: Expr) => op('le_s', a, b)
const ge = (a: Expr, b: Expr) => op('ge_s', a, b)
const addr = (base: number, n: Expr, stride = 4) => add(c(base), mul(n, c(stride)))
const field = (base: Expr, offset: number) => add(base, c(offset))
const any = (...terms: Expr[]) => terms.reduce(or)
const increment = (name: string) => set(name, add(g(name), c(1)))
const decrement = (name: string) => set(name, sub(g(name), c(1)))
const bad = (condition: Expr, code: number): Statement => iff(condition, [ret(c(code))])
const input = (i: Expr) => load(add(g('p'), mul(i, c(4))))

// Scratch addresses for the recursive scheduler.
const COUNT = 12000,
  HORIZON = 12004,
  CAPACITY = 12008,
  SOURCE = 12012
const OUTPUT = 12016,
  BEST = 12020
const visit = {
  name: 'visit',
  params: ['i', 'score'],
  result: false,
  locals: ['j', 'offset', 'earliest', 'duration', 'slots', 'weight', 'start', 't', 'fits'],
  body: [
    iff(ge(g('score'), load(c(BEST))), [ret()]),
    iff(eq(g('i'), load(c(COUNT))), [
      store(c(BEST), g('score')),
      store(load(c(OUTPUT)), c(1)),
      store(field(load(c(OUTPUT)), 4), g('score')),
      set('j', c(0)),
      loop(lt(g('j'), load(c(COUNT))), [
        store(add(field(load(c(OUTPUT)), 8), mul(g('j'), c(12))), load(addr(12544, g('j')))),
        store(
          add(field(load(c(OUTPUT)), 12), mul(g('j'), c(12))),
          load(add(field(load(c(SOURCE)), 4), mul(g('j'), c(16)))),
        ),
        store(
          add(field(load(c(OUTPUT)), 16), mul(g('j'), c(12))),
          load(add(field(load(c(SOURCE)), 8), mul(g('j'), c(16)))),
        ),
        increment('j'),
      ]),
      ret(),
    ]),
    set('offset', add(load(c(SOURCE)), mul(g('i'), c(16)))),
    set('earliest', load(g('offset'))),
    set('duration', load(field(g('offset'), 4))),
    set('slots', load(field(g('offset'), 8))),
    set('weight', load(field(g('offset'), 12))),
    set('start', g('earliest')),
    loop(le(add(g('start'), g('duration')), load(c(HORIZON))), [
      set('fits', c(1)),
      set('t', g('start')),
      loop(lt(g('t'), add(g('start'), g('duration'))), [
        iff(gt(add(load(addr(12288, g('t'))), g('slots')), load(c(CAPACITY))), [set('fits', c(0))]),
        increment('t'),
      ]),
      iff(g('fits'), [
        store(addr(12544, g('i')), g('start')),
        set('t', g('start')),
        loop(lt(g('t'), add(g('start'), g('duration'))), [
          store(addr(12288, g('t')), add(load(addr(12288, g('t'))), g('slots'))),
          increment('t'),
        ]),
        call(
          'visit',
          add(g('i'), c(1)),
          add(g('score'), mul(sub(g('start'), g('earliest')), g('weight'))),
        ),
        set('t', g('start')),
        loop(lt(g('t'), add(g('start'), g('duration'))), [
          store(addr(12288, g('t')), sub(load(addr(12288, g('t'))), g('slots'))),
          increment('t'),
        ]),
      ]),
      increment('start'),
    ]),
  ],
}
const schedulerRun = {
  name: 'run',
  params: ['p', 'n', 'o'],
  result: true,
  locals: ['count', 'horizon', 'capacity', 'j', 'offset', 'earliest', 'duration', 'slots', 'weight'],
  body: [
    bad(lt(g('n'), c(3)), -2),
    set('count', input(c(0))),
    set('horizon', input(c(1))),
    set('capacity', input(c(2))),
    bad(
      any(
        lt(g('count'), c(1)),
        gt(g('count'), c(5)),
        lt(g('horizon'), c(1)),
        gt(g('horizon'), c(10)),
        lt(g('capacity'), c(1)),
        gt(g('capacity'), c(64)),
      ),
      -1,
    ),
    bad(lt(g('n'), add(c(3), mul(g('count'), c(4)))), -2),
    bad(ne(g('n'), add(c(3), mul(g('count'), c(4)))), -1),
    store(c(COUNT), g('count')),
    store(c(HORIZON), g('horizon')),
    store(c(CAPACITY), g('capacity')),
    store(c(SOURCE), field(g('p'), 12)),
    store(c(OUTPUT), g('o')),
    set('j', c(0)),
    loop(lt(g('j'), g('count')), [
      set('offset', add(field(g('p'), 12), mul(g('j'), c(16)))),
      set('earliest', load(g('offset'))),
      set('duration', load(field(g('offset'), 4))),
      set('slots', load(field(g('offset'), 8))),
      set('weight', load(field(g('offset'), 12))),
      bad(
        any(
          lt(g('earliest'), c(0)),
          ge(g('earliest'), g('horizon')),
          le(g('duration'), c(0)),
          gt(g('duration'), sub(g('horizon'), g('earliest'))),
          le(g('slots'), c(0)),
          gt(g('slots'), c(64)),
          le(g('weight'), c(0)),
          gt(g('weight'), c(10000)),
        ),
        -1,
      ),
      increment('j'),
    ]),
    set('j', c(0)),
    loop(lt(g('j'), g('horizon')), [store(addr(12288, g('j')), c(0)), increment('j')]),
    store(c(BEST), c(2147483647)),
    call('visit', c(0), c(0)),
    iff(eq(load(c(BEST)), c(2147483647)), [ret(c(0))]),
    ret(add(c(2), mul(g('count'), c(3)))),
  ],
}
export const schedulerProgram = () => encodeModule([visit, schedulerRun])

// Shelf dynamic programming on item and available slot suffixes. The two
// branches explicitly preserve order and choose the earliest equal-cost slot.
const table = (i: Expr, slot: Expr) => addr(12288, add(mul(i, c(25)), slot))
const blocked = (slot: Expr) => ne(and(g('mask'), op('shl', c(1), slot)), c(0))
const distance = (slot: Expr) => sub(g('preferred'), slot)
// Signed absolute value is computed with a branch, avoiding host imports.
const costHere = (slot: Expr) =>
  add(mul(g('distance'), g('weight')), load(table(add(g('i'), c(1)), add(slot, c(1)))))
const shelfRun = {
  name: 'run',
  params: ['p', 'n', 'o'],
  result: true,
  locals: [
    'count',
    'width',
    'mask',
    'i',
    'slot',
    'preferred',
    'weight',
    'distance',
    'skip',
    'here',
    'cost',
  ],
  body: [
    bad(lt(g('n'), c(3)), -2),
    set('count', input(c(0))),
    set('width', input(c(1))),
    set('mask', input(c(2))),
    bad(
      any(
        lt(g('count'), c(1)),
        gt(g('count'), c(16)),
        lt(g('width'), c(1)),
        gt(g('width'), c(24)),
        lt(g('mask'), c(0)),
        ne(op('shr_u', g('mask'), g('width')), c(0)),
      ),
      -1,
    ),
    bad(lt(g('n'), add(c(3), mul(g('count'), c(2)))), -2),
    bad(ne(g('n'), add(c(3), mul(g('count'), c(2)))), -1),
    set('i', c(0)),
    loop(lt(g('i'), g('count')), [
      set('preferred', input(add(c(3), mul(g('i'), c(2))))),
      set('weight', input(add(c(4), mul(g('i'), c(2))))),
      bad(
        any(
          lt(g('preferred'), c(0)),
          ge(g('preferred'), g('width')),
          lt(g('weight'), c(1)),
          gt(g('weight'), c(10000)),
        ),
        -1,
      ),
      increment('i'),
    ]),
    set('slot', c(0)),
    loop(le(g('slot'), g('width')), [store(table(g('count'), g('slot')), c(0)), increment('slot')]),
    set('i', sub(g('count'), c(1))),
    loop(ge(g('i'), c(0)), [
      set('preferred', input(add(c(3), mul(g('i'), c(2))))),
      set('weight', input(add(c(4), mul(g('i'), c(2))))),
      store(table(g('i'), g('width')), c(1000000000)),
      set('slot', sub(g('width'), c(1))),
      loop(ge(g('slot'), c(0)), [
        set('skip', load(table(g('i'), add(g('slot'), c(1))))),
        set('distance', distance(g('slot'))),
        iff(lt(g('distance'), c(0)), [set('distance', sub(c(0), g('distance')))]),
        set('here', c(1000000000)),
        iff(eq(blocked(g('slot')), c(0)), [set('here', costHere(g('slot')))]),
        iff(
          lt(g('here'), g('skip')),
          [store(table(g('i'), g('slot')), g('here'))],
          [store(table(g('i'), g('slot')), g('skip'))],
        ),
        decrement('slot'),
      ]),
      decrement('i'),
    ]),
    set('cost', load(table(c(0), c(0)))),
    iff(ge(g('cost'), c(1000000000)), [ret(c(0))]),
    store(g('o'), c(1)),
    store(field(g('o'), 4), g('cost')),
    set('slot', c(0)),
    set('i', c(0)),
    loop(lt(g('i'), g('count')), [
      set('preferred', input(add(c(3), mul(g('i'), c(2))))),
      set('weight', input(add(c(4), mul(g('i'), c(2))))),
      // Scan until the first slot that attains the DP optimum.
      set('here', c(0)),
      loop(and(lt(g('slot'), g('width')), eq(g('here'), c(0))), [
        set('distance', distance(g('slot'))),
        iff(lt(g('distance'), c(0)), [set('distance', sub(c(0), g('distance')))]),
        iff(
          and(eq(blocked(g('slot')), c(0)), eq(load(table(g('i'), g('slot'))), costHere(g('slot')))),
          [set('here', c(1))],
          [increment('slot')],
        ),
      ]),
      store(add(field(g('o'), 8), mul(g('i'), c(12))), g('slot')),
      store(add(field(g('o'), 12), mul(g('i'), c(12))), c(1)),
      store(add(field(g('o'), 16), mul(g('i'), c(12))), g('weight')),
      increment('slot'),
      increment('i'),
    ]),
    ret(add(c(2), mul(g('count'), c(3)))),
  ],
}
export const shelfProgram = () => encodeModule([shelfRun])
