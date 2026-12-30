import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'

export type GmailMessage = { id: string; subject: string; from: string; date: string }
export type GmailImage = { id: string; name: string; mime: string; size: number }
export type GmailRunner = (args: string[], signal: AbortSignal) => Promise<string>
type ImageRef = GmailImage & { attachmentId: string }

const maxImage = 8 * 1024 * 1024
const safeId = /^[A-Za-z0-9][A-Za-z0-9_-]{0,1023}$/
const mimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])
const messageLimit = 20

function runGog(args: string[], signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'gog',
      args,
      {
        encoding: 'utf8',
        maxBuffer: 5 * 1024 * 1024,
        timeout: 30000,
        signal,
        windowsHide: true,
      },
      (error, stdout) => {
        if (error) {
          if (signal.aborted) reject(Error('操作已取消'))
          else if ((error as NodeJS.ErrnoException).code === 'ENOENT')
            reject(Error('未找到 gog，请检查本机安装'))
          else reject(Error('Gmail 读取失败，请检查授权、网络和邮箱配置'))
        } else resolve(stdout)
      },
    )
  })
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
const rows = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const str = (value: unknown) => (typeof value === 'string' ? value : '')
const clean = (value: unknown, max: number) =>
  str(value)
    .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .trim()
    .slice(0, max)
const idOK = (value: unknown): value is string => typeof value === 'string' && safeId.test(value)

function parse(raw: string) {
  try {
    return JSON.parse(raw) as unknown
  } catch {
    throw Error('Gmail 返回格式无效')
  }
}

function headers(message: Record<string, unknown>) {
  const payload = record(message.payload)
  const found: Record<string, string> = {}
  for (const entry of rows(payload?.headers)) {
    const h = record(entry)
    const name = str(h?.name).toLowerCase()
    if (['subject', 'from', 'date'].includes(name) && !Object.hasOwn(found, name))
      found[name] = str(h?.value)
  }
  return found
}

function messageRow(value: unknown): GmailMessage | undefined {
  const row = record(value)
  if (!row || !idOK(row.id)) return
  const h = headers(row)
  return {
    id: row.id,
    subject: clean(row.subject ?? h.subject, 300),
    from: clean(row.from ?? h.from, 300),
    date: clean(row.date ?? h.date, 100),
  }
}

/** Accept a standard Gmail thread URL, but do not guess from arbitrary URLs. */
function threadFromURL(query: string): string | undefined {
  if (!/^https?:\/\//i.test(query)) return
  let url: URL
  try {
    url = new URL(query)
  } catch {
    throw Error('Gmail 链接无效')
  }
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'mail.google.com' ||
    !/^\/mail\/(?:u\/\d+\/)?$/.test(url.pathname)
  )
    throw Error('请使用 Gmail 邮件链接或搜索语法')
  const match =
    /^#(?:inbox|all|starred|sent|drafts|important)\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})$/.exec(url.hash)
  if (!match) throw Error('暂不支持此 Gmail 链接，请输入邮件搜索条件')
  return match[1]
}

function metadata(raw: unknown, expectedId: string): Array<Omit<ImageRef, 'id'>> {
  const top = record(raw)
  if (!top) throw Error('Gmail 返回格式无效')
  const message = record(top?.message) ?? top
  if (message.id !== undefined && message.id !== expectedId) throw Error('邮件详情与所选邮件不符')
  const found: Array<Omit<ImageRef, 'id'>> = []
  const seen = new Set<string>()
  let visited = 0
  function add(value: unknown, nested: boolean) {
    const item = record(value)
    if (!item || ++visited > 1024) return
    const body = record(item.body)
    const attachmentId = nested ? body?.attachmentId : (item.attachmentId ?? item.id)
    const mime = str(item.mimeType ?? item.mime_type ?? item.mime).toLowerCase()
    const rawSize = nested ? body?.size : item.size
    const size =
      typeof rawSize === 'number'
        ? rawSize
        : typeof rawSize === 'string' && /^\d{1,12}$/.test(rawSize)
          ? Number(rawSize)
          : NaN
    const name = clean(item.filename ?? item.fileName ?? item.name, 255).replace(/^.*[\\/]/, '')
    if (
      idOK(attachmentId) &&
      mimeTypes.has(mime) &&
      Number.isSafeInteger(size) &&
      size > 0 &&
      size <= maxImage &&
      name &&
      name !== '.' &&
      name !== '..' &&
      !seen.has(attachmentId)
    ) {
      seen.add(attachmentId)
      found.push({ attachmentId, name, mime, size })
    }
    if (nested) for (const part of rows(item.parts)) add(part, true)
  }
  // gog get may include a flattened attachments list as well as the Gmail API payload.
  for (const item of rows(top?.attachments)) add(item, false)
  if (message !== top) for (const item of rows(message?.attachments)) add(item, false)
  const payload = record(message?.payload)
  if (payload) add(payload, true)
  return found
}

function matchesImage(data: Uint8Array, mime: string) {
  if (mime === 'image/jpeg')
    return data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff
  if (mime === 'image/png')
    return data.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => data[i] === byte)
  return (
    mime === 'image/webp' &&
    data.length >= 12 &&
    Buffer.from(data.subarray(0, 4)).toString('ascii') === 'RIFF' &&
    Buffer.from(data.subarray(8, 12)).toString('ascii') === 'WEBP'
  )
}

async function readFileBounded(path: string, expected: number) {
  let handle
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
    const stat = await handle.stat()
    if (!stat.isFile() || stat.nlink !== 1 || stat.size !== expected || stat.size > maxImage)
      throw Error('附件大小或文件类型不符')
    const buffer = Buffer.alloc(stat.size + 1)
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    if (offset !== stat.size || (await handle.stat()).size !== stat.size)
      throw Error('附件读取过程中发生变化')
    return buffer.subarray(0, offset)
  } catch (error) {
    if (error instanceof Error && /^附件/.test(error.message)) throw error
    throw Error('无法安全读取附件')
  } finally {
    await handle?.close()
  }
}

/** Each source represents one caller session. Never share one across users. */
export function createGmailSource(options: { run?: GmailRunner } = {}) {
  const run = options.run ?? runGog
  let generation = 0
  let lifetime = new AbortController()
  let messages = new Set<string>()
  let selected: { messageId: string; images: Map<string, ImageRef> } | undefined

  function invalidate(clearMessages: boolean) {
    generation++
    lifetime.abort()
    lifetime = new AbortController()
    selected = undefined
    if (clearMessages) messages = new Set()
    return generation
  }
  function alive(revision: number, signal: AbortSignal) {
    if (signal.aborted) throw Error('操作已取消')
    if (generation !== revision) throw Error('邮件选择已过期，请重新选择')
  }
  function combined(signal?: AbortSignal) {
    return signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal
  }

  async function search(query: string, signal?: AbortSignal): Promise<GmailMessage[]> {
    const revision = invalidate(true)
    if (
      typeof query !== 'string' ||
      !query.trim() ||
      query.length > 1024 ||
      /[\x00-\x1f\x7f]/.test(query)
    )
      throw Error('请输入邮件搜索条件')
    const value = query.trim()
    const thread = threadFromURL(value)
    const abort = combined(signal)
    alive(revision, abort)
    const raw = await run(
      thread
        ? ['--json', '--no-input', 'gmail', 'thread', 'get', thread]
        : ['--json', '--no-input', 'gmail', 'messages', 'search', '--max=20', '--', value],
      abort,
    )
    alive(revision, abort)
    const data = parse(raw)
    const root = record(data)
    const source = thread
      ? rows(record(root?.thread)?.messages ?? root?.messages)
      : rows(root?.messages ?? data)
    const output: GmailMessage[] = []
    for (const value of source) {
      const row = messageRow(value)
      if (row && !messages.has(row.id)) {
        messages.add(row.id)
        output.push(row)
        if (output.length === messageLimit) break
      }
    }
    return output
  }

  async function images(messageId: string, signal?: AbortSignal): Promise<GmailImage[]> {
    if (!idOK(messageId) || !messages.has(messageId)) throw Error('请先从最新搜索结果选择邮件')
    const revision = invalidate(false)
    const abort = combined(signal)
    alive(revision, abort)
    const raw = await run(['--json', '--no-input', 'gmail', 'get', '--format=full', messageId], abort)
    alive(revision, abort)
    const found = metadata(parse(raw), messageId)
    const refs = new Map<string, ImageRef>()
    for (const image of found) {
      const id = randomBytes(18).toString('hex')
      refs.set(id, { ...image, id })
    }
    selected = { messageId, images: refs }
    return [...refs.values()].map(({ id, name, mime, size }) => ({ id, name, mime, size }))
  }

  async function read(
    messageId: string,
    imageId: string,
    signal?: AbortSignal,
  ): Promise<{ mime: string; data: string }> {
    const revision = generation
    if (!selected || selected.messageId !== messageId || !messages.has(messageId))
      throw Error('请先选择当前邮件的图片')
    const image = selected.images.get(imageId)
    if (!image) throw Error('图片选择已过期，请重新选择')
    const abort = combined(signal)
    alive(revision, abort)
    const dir = await mkdtemp(join(tmpdir(), 'forma-gmail-'))
    try {
      alive(revision, abort)
      const file = join(dir, 'image.bin')
      await run(
        ['--json', '--no-input', 'gmail', 'attachment', '--out=' + file, messageId, image.attachmentId],
        abort,
      )
      alive(revision, abort)
      const data = await readFileBounded(file, image.size)
      alive(revision, abort)
      if (!matchesImage(data, image.mime)) throw Error('附件内容与图片类型不符')
      return { mime: image.mime, data: data.toString('base64') }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }

  return { search, images, read }
}
