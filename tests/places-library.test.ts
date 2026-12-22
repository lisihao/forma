import test from 'node:test'
import assert from 'node:assert/strict'
import { cover, openBook, spreads, type Book } from '../src/places/library.ts'
const book: Book = { name: '山海的房间', author: '陈先生', tone: 'jade', seed: 42 }
// Deterministic Canvas test double checks contracts and the exact text sent to Canvas.
const calls: { kind: string; args: unknown[] }[] = []
const ctx = {
  fillRect: (...a: unknown[]) => calls.push({ kind: 'fillRect', args: a }),
  strokeRect: () => {},
  fillText: (...a: unknown[]) => calls.push({ kind: 'text', args: a }),
  beginPath: () => {},
  arc: () => {},
  stroke: () => {},
  save: () => {},
  restore: () => {},
  translate: () => {},
  scale: () => {},
  rotate: (...a: unknown[]) => calls.push({ kind: 'rotate', args: a }),
  moveTo: () => {},
  lineTo: () => {},
  bezierCurveTo: () => {},
  quadraticCurveTo: () => {},
  measureText: (s: string) => ({ width: Array.from(s).length * 24 }),
  createLinearGradient: () => ({ addColorStop: () => {} }),
  getImageData: (_x: number, _y: number, w: number, h: number) => ({
    data: new Uint8ClampedArray(w * h * 4),
  }),
}
Object.defineProperty(globalThis, 'document', {
  configurable: true,
  value: {
    createElement: (tag: string) => {
      assert.equal(tag, 'canvas')
      const canvas = { width: 0, height: 0, getContext: () => ({ ...ctx, canvas }) }
      return canvas
    },
  },
})

test('中英文长内容和段落分页不丢字、留白不会杜撰', () => {
  const text =
    '书写与记忆。'.repeat(90) + '\n\n' + 'A thoughtful sentence about making space. '.repeat(12)
  const chunks = [text.slice(0, 700), text.slice(700)]
  const pages = spreads({ ...book, pages: chunks })
  assert.ok(pages.length > 2)
  assert.equal(pages.join(''), chunks.join('\n\n'))
  assert.deepEqual(spreads({ ...book, pages: [] }), [book.name])
  assert.ok(spreads({ ...book, pages: ['W'.repeat(800)] }).length >= 3)
  const emoji = '👨‍👩‍👧‍👦'.repeat(22) + ' e\u0301'
  assert.equal(spreads({ ...book, pages: [emoji] }).join(''), emoji)
})
test('封面和展开双页使用本地 Canvas，贴图键固定', () => {
  calls.length = 0
  const art = cover(book)
  assert.deepEqual([art.w, art.h, art.data.length], [480, 652, 480 * 652 * 4])
  assert.ok(calls.some((c) => c.kind === 'text' && c.args[0] === book.name))
  const body = '正文 '.repeat(250),
    b = { ...book, pages: [body] }
  const result = openBook(b, 0)
  assert.ok(result.pageCount > 1)
  assert.deepEqual(Object.keys(result.prints), ['book-page-left', 'book-page-right'])
  assert.equal(result.parts.length, 7)
  for (const page of Object.values(result.prints))
    assert.deepEqual([page.w, page.h, page.data.length], [960, 1304, 960 * 1304 * 4])
  assert.deepEqual(
    result.parts.filter((s) => s.print).map((s) => s.print),
    ['book-page-left', 'book-page-right'],
  )
  for (const p of result.parts) {
    assert.ok(p.at.every(Number.isFinite))
    assert.ok(p.size.every((v) => Number.isFinite(v) && v > 0))
    assert.ok(p.at[1] - p.size[1] / 2 >= -1e-10)
  }
  const plates = result.parts.filter((s) => s.print)
  assert.ok(plates[0].rot![1] > 0 && plates[1].rot![1] < 0)
  assert.equal(openBook({ ...book, pages: [] }, 0).pageCount, 1)
  assert.throws(() => openBook(b, 1))
  assert.throws(() => openBook(b, 1000))
})
test('输入界限、无原型污染与文本绘制', () => {
  assert.throws(() => spreads({ ...book, name: '字'.repeat(33) }))
  assert.throws(() => spreads({ ...book, author: 'A'.repeat(33) }))
  assert.throws(() => spreads({ ...book, pages: Array(17).fill('x') }))
  assert.throws(() => spreads({ ...book, pages: ['文'.repeat(801)] }))
  assert.throws(() => spreads({ ...book, tone: '__proto__' as Book['tone'] }))
  assert.throws(() => spreads({ ...book, seed: Infinity }))
  calls.length = 0
  cover({ ...book, name: '<script>alert(1)</script>' })
  assert.ok(calls.some((c) => c.kind === 'text' && String(c.args[0]).includes('<script>')))
})

test('单页模式支持奇偶页，正面居中且保留 2× 贴图', () => {
  const b = { ...book, pages: ['文字内容，'.repeat(120)] }
  const n = spreads(b).length
  assert.ok(n >= 2)
  const single = openBook(b, 1, true)
  assert.equal(single.pageCount, n)
  assert.deepEqual(Object.keys(single.prints), ['book-page-left'])
  assert.equal(single.parts.length, 3)
  for (const part of single.parts) {
    assert.equal(part.at[0], 0)
    assert.equal(part.rot, undefined)
    assert.ok(part.at[1] - part.size[1] / 2 >= -1e-10)
  }
  assert.equal(single.parts[0].size[0], 0.28)
  assert.equal(single.parts[0].size[1], 0.36)
  assert.equal(single.parts[2].print, 'book-page-left')
  assert.ok(single.parts[2].at[2] > single.parts[1].at[2])
  const pic = single.prints['book-page-left']
  assert.deepEqual([pic.w, pic.h, pic.data.length], [960, 1304, 960 * 1304 * 4])
  assert.throws(() => openBook(b, 1))
  assert.throws(() => openBook(b, n, true))
  assert.throws(() => openBook(b, -1, true))
  assert.equal(openBook({ ...book, pages: [] }, 0, true).pageCount, 1)
})

test('自动换行和分页时不丢字且中文句末标点不落在行首', () => {
  const text = ('甲'.repeat(17) + '。' + '乙'.repeat(16) + '，' + '👨‍👩‍👧‍👦').repeat(14)
  const b = { ...book, pages: [text] },
    pages = spreads(b)
  assert.ok(pages.length > 1)
  assert.equal(pages.join(''), text)
  let painted = ''
  for (let page = 0; page < pages.length; page++) {
    calls.length = 0
    openBook(b, page, true)
    const lines = calls
      .filter(
        (c) =>
          c.kind === 'text' &&
          c.args[1] === 50 &&
          typeof c.args[2] === 'number' &&
          (c.args[2] as number) >= 90 &&
          (c.args[2] as number) < 555,
      )
      .map((c) => String(c.args[0]))
    assert.ok(lines.length <= 16)
    for (const line of lines) assert.ok(!/^[，。、；：！？）》】」』]/u.test(line), `行首标点: ${line}`)
    painted += lines.join('')
  }
  assert.equal(painted, text)
})
