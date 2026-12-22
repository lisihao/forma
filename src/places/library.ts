import type { Pic } from './render'
import { pigments, type Tone } from './props'
import { solid, type Solid } from './solid'

export type Book = {
  name: string
  tone: Tone
  pages?: string[]
  continuous?: boolean
  author?: string
  seed: number
}
const W = 480,
  H = 652,
  LINE_UNITS = 17,
  LINES_PER_PAGE = 16
const LEFT = 'book-page-left',
  RIGHT = 'book-page-right'
function length(s: string): number {
  return Array.from(s).length
}
function check(book: Book): void {
  if (
    !book ||
    typeof book !== 'object' ||
    typeof book.name !== 'string' ||
    !book.name.trim() ||
    length(book.name) > 32 ||
    !Object.hasOwn(pigments, book.tone) ||
    !Number.isFinite(book.seed) ||
    (book.author !== undefined && (typeof book.author !== 'string' || length(book.author) > 32)) ||
    (book.pages !== undefined &&
      (!Array.isArray(book.pages) ||
        book.pages.length > 16 ||
        Array.from({ length: book.pages.length }, (_, i) => book.pages![i]).some(
          (p) => typeof p !== 'string' || length(p) > 800,
        )))
  )
    throw new Error('书籍资料无效：书名及作者最多 32 字，最多 16 段且每段最多 800 字')
}
function segments(text: string): string[] {
  // Keep Unicode grapheme clusters intact, including emoji and combining marks.
  return Array.from(
    new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text),
    (s) => s.segment,
  )
}
function units(s: string): number {
  if (s === '\t') return 2
  if (!/^[\u0000-\u007f]$/.test(s)) return 1
  if (/\s/.test(s)) return 0.35
  if (/[MWmw@%&]/.test(s)) return 1
  if (/[A-Z]/.test(s)) return 0.8
  return 0.62
}
/** Preserve source graphemes and explicit newlines. Closing punctuation stays
 * with its preceding character across automatic line and page breaks. */
const closing = /^[，。、；：！？）》】」』〕〉〗〙’”…％,.!?;:%)\]}>]+$/u
function wrap(text: string): string[] {
  const lines: string[] = []
  let line: string[] = [],
    width = 0
  const push = () => {
    lines.push(line.join(''))
    line = []
    width = 0
  }
  for (const ch of segments(text)) {
    if (ch === '\n' || ch === '\r' || ch === '\r\n') {
      line.push(ch)
      push()
      continue
    }
    const w = units(ch)
    if (line.length && width + w > LINE_UNITS) {
      if (closing.test(ch)) {
        // Move the last base grapheme and its trailing punctuation together.
        let i = line.length - 1
        while (i > 0 && closing.test(line[i])) i--
        if (i > 0) {
          const tail = line.splice(i)
          push()
          line = tail
          width = tail.reduce((n, c) => n + units(c), 0)
        } else if (line.length >= LINE_UNITS) push()
      } else push()
    }
    line.push(ch)
    width += w
  }
  if (line.length || !lines.length) push()
  return lines
}
function pageLines(book: Book): string[][] {
  check(book)
  const source = book.pages?.some((p) => p.length > 0)
    ? book.pages.join(book.continuous ? '' : '\n\n')
    : book.name
  const lines = wrap(source),
    pages: string[][] = []
  for (let i = 0; i < lines.length; i += LINES_PER_PAGE) pages.push(lines.slice(i, i + LINES_PER_PAGE))
  return pages
}
/** Page strings in reading order. Concatenating them preserves the source text. */
export function spreads(book: Book): string[] {
  return pageLines(book).map((lines) => lines.join(''))
}
function context(scale = 1): { ctx: CanvasRenderingContext2D; canvas: HTMLCanvasElement } {
  if (typeof document === 'undefined') throw new Error('书籍图像需要浏览器 Canvas 2D')
  const canvas = document.createElement('canvas')
  canvas.width = W * scale
  canvas.height = H * scale
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
  if (!ctx) throw new Error('无法创建书籍画布')
  ctx.scale(scale, scale)
  return { ctx, canvas }
}
function image(ctx: CanvasRenderingContext2D): Pic {
  const { width: w, height: h } = ctx.canvas
  return { w, h, data: ctx.getImageData(0, 0, w, h).data }
}
function seedHash(seed: number): number {
  let h = 2166136261
  for (const c of String(seed)) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  return h
}
function hex(n: number): string {
  return '#' + n.toString(16).padStart(6, '0')
}
function light(n: number): boolean {
  return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 160
}
function canvasLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = []
  let line = ''
  for (const c of segments(text)) {
    if (c === '\n' || c === '\r' || c === '\r\n') {
      out.push(line)
      line = ''
      continue
    }
    if (line && ctx.measureText(line + c).width > maxWidth) {
      out.push(line)
      line = ''
    }
    line += c
  }
  if (line || !out.length) out.push(line)
  return out
}
/** Draw a procedural cover locally; text is drawn as text, never inserted as HTML. */
export function cover(book: Book): Pic {
  check(book)
  const { ctx } = context(),
    color = pigments[book.tone],
    dark = light(color),
    ink = dark ? '#293532' : '#f1ead8'
  ctx.fillStyle = hex(color)
  ctx.fillRect(0, 0, W, H)
  ctx.fillStyle = dark ? 'rgba(255,255,255,.13)' : 'rgba(5,16,17,.12)'
  ctx.fillRect(0, 0, 22, H)
  ctx.strokeStyle = dark ? 'rgba(41,53,50,.36)' : 'rgba(245,235,210,.45)'
  ctx.lineWidth = 1
  ctx.strokeRect(37, 35, 406, 582)
  ctx.strokeRect(45, 43, 390, 566)
  ctx.fillStyle = ink
  ctx.font = '500 14px system-ui, sans-serif'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText('FORMA  /  THE READING COLLECTION', 65, 80)
  let titleSize = 48,
    titleLines: string[] = []
  do {
    ctx.font = `600 ${titleSize}px "Songti SC", "Noto Serif CJK SC", serif`
    titleLines = canvasLines(ctx, book.name.replace(/[\r\n\t]+/g, ' '), 352)
    if (titleLines.length <= 4) break
    titleSize -= 2
  } while (titleSize >= 18)
  ctx.fillStyle = ink
  ctx.textBaseline = 'top'
  titleLines.forEach((line, i) => ctx.fillText(line, 65, 119 + i * (titleSize + 10)))
  if (book.author) {
    ctx.font = '400 19px "Songti SC", serif'
    ctx.fillText(book.author, 67, 119 + titleLines.length * (titleSize + 10) + 12, 340)
  }
  // Original fine-line botanical/geometric engraving varies deterministically by seed.
  const hash = seedHash(book.seed),
    tilt = ((hash % 17) - 8) * 0.012
  ctx.save()
  ctx.translate(246, titleLines.length >= 3 ? 462 : 444)
  if (titleLines.length >= 3) ctx.scale(0.83, 0.83)
  ctx.rotate(tilt)
  ctx.strokeStyle = ink
  ctx.globalAlpha = 0.68
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.arc(0, 0, 113, 0, Math.PI * 2)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, 104, 0, Math.PI * 2)
  ctx.stroke()
  for (let i = 0; i < 7; i++) {
    const x = (i - 3) * 18
    ctx.beginPath()
    ctx.moveTo(x * 0.25, 91)
    ctx.bezierCurveTo(x * 0.5, 42, x * 1.7, -20, x * 1.15, -88)
    ctx.stroke()
    for (let j = 0; j < 3; j++) {
      const y = 42 - j * 38,
        side = (i + j) % 2 ? 1 : -1
      ctx.beginPath()
      ctx.moveTo(x * 0.65, y)
      ctx.quadraticCurveTo(x * 0.65 + side * 36, y - 17, x * 0.65 + side * 24, y - 31)
      ctx.quadraticCurveTo(x * 0.65 + side * 5, y - 23, x * 0.65, y)
      ctx.stroke()
    }
  }
  ctx.restore()
  ctx.globalAlpha = 1
  ctx.strokeStyle = ink
  ctx.strokeRect(367, 554, 41, 41)
  ctx.font = '500 13px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(String(hash % 100).padStart(2, '0'), 387.5, 574.5)
  ctx.textAlign = 'left'
  ctx.font = '400 13px system-ui, sans-serif'
  ctx.fillText('OBJECTS  ·  STORIES  ·  SPACE', 65, 584)
  return image(ctx)
}
function pagePic(
  book: Book,
  lines: readonly string[],
  pageNumber: number,
  right: boolean,
  blank: boolean,
): Pic {
  const { ctx } = context(2)
  ctx.fillStyle = '#f4eedf'
  ctx.fillRect(0, 0, W, H)
  // Binding shadow falls at the inside edge of each leaf.
  const gradient = ctx.createLinearGradient(right ? 0 : W, 0, right ? 45 : W - 45, 0)
  gradient.addColorStop(0, 'rgba(78,62,43,.18)')
  gradient.addColorStop(1, 'rgba(78,62,43,0)')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, W, H)
  ctx.fillStyle = '#69675b'
  ctx.font = '400 14px "Songti SC", serif'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(book.name, 50, 48, 380)
  ctx.strokeStyle = '#c9c0ac'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(49, 60)
  ctx.lineTo(431, 60)
  ctx.stroke()
  ctx.fillStyle = '#282d29'
  ctx.font = '400 22px "Songti SC", "Noto Serif CJK SC", serif'
  ctx.textBaseline = 'top'
  lines.forEach((line, i) => ctx.fillText(line.replace(/[\r\n]+$/, ''), 50, 90 + i * 29))
  if (blank) {
    ctx.strokeStyle = 'rgba(130,120,100,.15)'
    for (let i = 0; i < 8; i++) {
      ctx.beginPath()
      ctx.moveTo(50, 153 + i * 45)
      ctx.lineTo(430, 153 + i * 45)
      ctx.stroke()
    }
  }
  ctx.font = '400 14px system-ui, sans-serif'
  ctx.fillStyle = '#777468'
  ctx.textAlign = right ? 'right' : 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(String(pageNumber), right ? 430 : 50, 616)
  return image(ctx)
}
/** In dual mode page is the even left-page index; in single mode any page index
 * is valid. Texture keys are fixed and callers group/assign owner afterwards. */
export function openBook(
  book: Book,
  page: number,
  single = false,
): { parts: Solid[]; prints: Record<string, Pic>; pageCount: number } {
  const pages = pageLines(book)
  if (
    typeof single !== 'boolean' ||
    !Number.isInteger(page) ||
    page < 0 ||
    (!single && page % 2 !== 0) ||
    page >= pages.length
  )
    throw new Error('页码索引无效')
  const blank = !book.pages?.some((p) => p.length > 0)
  const prints: Record<string, Pic> = { [LEFT]: pagePic(book, pages[page], page + 1, false, blank) }
  if (single) {
    const parts: Solid[] = [
      solid(
        'box',
        [0, 0.18, -0.01],
        [0.28, 0.36, 0.006],
        pigments[book.tone],
        'cloth',
        undefined,
        0.001,
      ),
      solid('box', [0, 0.18, 0], [0.28, 0.356, 0.012], 0xeee7d9, 'paper', undefined, 0.001),
    ]
    const leaf = solid(
      'box',
      [0, 0.18, 0.0068],
      [0.274, 0.35, 0.0016],
      0xf4eedf,
      'paper',
      undefined,
      0.0003,
    )
    leaf.print = LEFT
    parts.push(leaf)
    return { parts, prints, pageCount: pages.length }
  }
  prints[RIGHT] = pagePic(
    book,
    pages[page + 1] ?? [],
    page + 2,
    true,
    blank || page + 1 >= pages.length,
  )
  const parts: Solid[] = [],
    halfWidth = 0.28,
    angle = 0.12,
    centerZ = (Math.sin(angle) * halfWidth) / 2
  for (const side of [-1, 1]) {
    const yaw = -side * angle,
      x = (side * halfWidth) / 2,
      rot: [number, number, number] = [0, yaw, 0]
    parts.push(
      solid(
        'box',
        [x, 0.18, centerZ - 0.01],
        [halfWidth, 0.36, 0.006],
        pigments[book.tone],
        'cloth',
        rot,
        0.001,
      ),
    )
    parts.push(
      solid('box', [x, 0.18, centerZ], [halfWidth, 0.356, 0.012], 0xeee7d9, 'paper', rot, 0.001),
    )
    const offset = 0.0068
    const leaf = solid(
      'box',
      [x + Math.sin(yaw) * offset, 0.18, centerZ + Math.cos(yaw) * offset],
      [0.274, 0.35, 0.0016],
      0xf4eedf,
      'paper',
      rot,
      0.0003,
    )
    leaf.print = side < 0 ? LEFT : RIGHT
    parts.push(leaf)
  }
  parts.push(
    solid(
      'box',
      [0, 0.18, -0.003],
      [0.013, 0.36, 0.025],
      pigments[book.tone],
      'cloth',
      undefined,
      0.002,
    ),
  )
  return { parts, prints, pageCount: pages.length }
}
