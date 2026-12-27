type Rect = { x: number; y: number; width: number; height: number }
export type Frame = {
  angle: number
  column?: number
  row?: number
  rect?: Rect
  detail?: Rect
  expression?: string
  pose?: string
}
export type Card = {
  schema: 'forma.actor-turntable/1'
  name: string
  image: string
  columns: number
  rows: number
  frames: Frame[]
  attribution: { creator: string; source: string; license: string; changes: string }
  expressions?: string[]
  poses?: string[]
}
const record = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x)
const str = (x: unknown): x is string =>
  typeof x === 'string' && x.trim().length > 0 && x.length <= 2000
const integer = (x: unknown, lo: number, hi: number): x is number =>
  Number.isInteger(x) && (x as number) >= lo && (x as number) <= hi
const labels = (x: unknown) => x === undefined || (Array.isArray(x) && x.length <= 100 && x.every(str))
function validRect(value: unknown): value is { x: number; y: number; width: number; height: number } {
  if (!record(value)) return false
  const { x, y, width, height } = value
  return (
    [x, y, width, height].every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    (x as number) >= 0 &&
    (y as number) >= 0 &&
    (width as number) > 0 &&
    (height as number) > 0 &&
    (x as number) + (width as number) <= 1 &&
    (y as number) + (height as number) <= 1
  )
}
// Convert only labels whose direction is unambiguous. The image itself never implies a view.
function normalizedFrame(value: unknown): unknown {
  if (!record(value)) return value
  const sleepy = record(value.sleepy) ? value.sleepy : undefined
  const fields = sleepy && record(sleepy.fields) ? sleepy.fields : undefined
  const figurecue = record(value.figurecue) ? value.figurecue : undefined
  const list = (x: unknown): string[] => (Array.isArray(x) ? x.filter(str) : str(x) ? [x] : [])
  const tags = [
    ...list(sleepy?.tags),
    ...list(fields?.pose),
    ...list(fields?.mood),
    ...list(figurecue?.action_en),
  ]
  const views = [
    ...list(fields?.camera),
    ...list(figurecue?.camera_view_en),
    ...list(sleepy?.tags),
  ].map((s) => s.toLowerCase().trim())
  const angles: Record<string, number> = {
    front: 0,
    'front view': 0,
    'front-facing': 0,
    正面: 0,
    right: 90,
    'right view': 90,
    'right side': 90,
    右侧: 90,
    back: 180,
    'back view': 180,
    rear: 180,
    'rear view': 180,
    背面: 180,
    left: 270,
    'left view': 270,
    'left side': 270,
    左侧: 270,
  }
  const found = new Set(views.filter((v) => Object.hasOwn(angles, v)).map((v) => angles[v]))
  const angle = value.angle ?? (found.size === 1 ? [...found][0] : undefined)
  const text = tags.join(' ').toLowerCase()
  const mood = /happy|joy|smil|开心|高兴|微笑/.test(text)
    ? 'happy'
    : /concern|worr|担忧|担心/.test(text)
      ? 'concerned'
      : /focus|专注/.test(text)
        ? 'focused'
        : /surpris|惊讶/.test(text)
          ? 'surprised'
          : /neutral|平静|中性/.test(text)
            ? 'neutral'
            : undefined
  const pose = /point|指向/.test(text)
    ? 'point'
    : /speak|talk|说话/.test(text)
      ? 'speak'
      : /look|glance|看向/.test(text)
        ? 'look'
        : /react|反应/.test(text)
          ? 'react'
          : undefined
  return { ...value, angle, expression: value.expression ?? mood, pose: value.pose ?? pose }
}
export function parseCard(input: string): Card {
  if (input.length > 80_000_000) throw Error('角色卡文件过大')
  let x: unknown
  try {
    x = JSON.parse(input)
  } catch {
    throw Error('角色卡 JSON 无效')
  }
  if (
    !record(x) ||
    x.schema !== 'forma.actor-turntable/1' ||
    !str(x.name) ||
    !integer(x.columns, 1, 32) ||
    !integer(x.rows, 1, 32) ||
    typeof x.image !== 'string' ||
    !/^data:image\/(png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(x.image) ||
    x.image.length % 4 !== (x.image.indexOf(',') + 1) % 4 ||
    !record(x.attribution) ||
    !['creator', 'source', 'license', 'changes'].every((k) =>
      str((x.attribution as Record<string, unknown>)[k]),
    ) ||
    !labels(x.expressions) ||
    !labels(x.poses) ||
    !Array.isArray(x.frames) ||
    !x.frames.length ||
    x.frames.length > 1024
  )
    throw Error('角色卡清单无效：需要内嵌 PNG/WebP、角度帧和完整署名')
  x.frames = x.frames.map(normalizedFrame)
  const occupied = new Set<string>()
  for (const frame of x.frames as unknown[]) {
    if (
      !record(frame) ||
      typeof frame.angle !== 'number' ||
      !Number.isFinite(frame.angle) ||
      frame.angle < 0 ||
      frame.angle >= 360 ||
      (frame.rect !== undefined
        ? !validRect(frame.rect)
        : !(integer(frame.column, 0, x.columns - 1) && integer(frame.row, 0, x.rows - 1))) ||
      (frame.detail !== undefined && !validRect(frame.detail)) ||
      (frame.expression !== undefined && !str(frame.expression)) ||
      (frame.pose !== undefined && !str(frame.pose))
    )
      throw Error('角色卡帧无效')
    const key = validRect(frame.rect) ? JSON.stringify(frame.rect) : `${frame.column},${frame.row}`
    if (occupied.has(key)) throw Error('角色卡图集帧重复')
    occupied.add(key)
  }
  return x as Card
}
export function nearestFrame(card: Card, angle: number, expression?: string, pose?: string): Frame {
  const distance = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180)
  let choices = card.frames
  if (expression && choices.some((f) => f.expression === expression))
    choices = choices.filter((f) => f.expression === expression)
  else if (choices.some((f) => !f.expression || f.expression === 'neutral'))
    choices = choices.filter((f) => !f.expression || f.expression === 'neutral')
  if (pose && choices.some((f) => f.pose === pose)) choices = choices.filter((f) => f.pose === pose)
  else if (choices.some((f) => !f.pose || f.pose === 'idle'))
    choices = choices.filter((f) => !f.pose || f.pose === 'idle')
  return choices.reduce((a, b) => (distance(a.angle, angle) <= distance(b.angle, angle) ? a : b))
}
export async function decodeCard(card: Card): Promise<ImageBitmap> {
  const [header, encoded] = card.image.split(',')
  const raw = atob(encoded)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  const bitmap = await createImageBitmap(
    new Blob([bytes], { type: header.slice(5, header.indexOf(';')) }),
    { imageOrientation: 'from-image' },
  )
  if (
    !bitmap.width ||
    !bitmap.height ||
    bitmap.width * bitmap.height > 16_777_216 ||
    bitmap.width > 8192 ||
    bitmap.height > 8192 ||
    bitmap.width % card.columns ||
    bitmap.height % card.rows
  ) {
    bitmap.close()
    throw Error('图集尺寸无效或不能整除行列')
  }
  return bitmap
}
