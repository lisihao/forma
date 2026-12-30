import test from 'node:test'
import assert from 'node:assert/strict'
import { access, symlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { createGmailSource, type GmailRunner } from '../tools/design/gmail.js'

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2])
const jpeg = Buffer.from([255, 216, 255, 217])
const webp = Buffer.from('RIFF1234WEBP', 'ascii')
const searchResult = JSON.stringify({
  messages: [
    { id: 'msg_1', subject: '设计参考', from: '客户', date: '2026-12-30', body: 'private body' },
    { id: 'msg_2', subject: '另一封', from: '客户二', date: '2026-12-29' },
  ],
})
const payload = {
  message: {
    id: 'msg_1',
    payload: {
      parts: [
        {
          filename: 'reference.png',
          mimeType: 'image/png',
          body: { attachmentId: 'att_png', size: png.length },
        },
        {
          filename: 'front.jpg',
          mimeType: 'image/jpeg',
          body: { attachmentId: 'att_jpg', size: jpeg.length },
        },
        {
          filename: 'front.webp',
          mimeType: 'image/webp',
          body: { attachmentId: 'att_webp', size: webp.length },
        },
        {
          filename: 'secret.pdf',
          mimeType: 'application/pdf',
          body: { attachmentId: 'att_pdf', size: 3 },
        },
        {
          filename: 'large.png',
          mimeType: 'image/png',
          body: { attachmentId: 'att_large', size: 8 * 1024 * 1024 + 1 },
        },
      ],
    },
  },
}

function fixture() {
  const calls: string[][] = []
  let out = ''
  const run: GmailRunner = async (args) => {
    calls.push(args)
    if (args.includes('search')) return searchResult
    if (args.includes('get')) return JSON.stringify(payload)
    if (args.includes('attachment')) {
      out = args.find((arg) => arg.startsWith('--out='))!.slice(6)
      const body = args.includes('att_png') ? png : args.includes('att_jpg') ? jpeg : webp
      await writeFile(out, body)
      return '{}'
    }
    throw Error('unexpected command')
  }
  return { source: createGmailSource({ run }), calls, path: () => out }
}

test('合成邮件按搜索、选择附件、读取流程工作，响应不含正文或附件原始 ID', async () => {
  const { source, calls, path } = fixture()
  const result = await source.search('subject:设计')
  assert.deepEqual(result[0], { id: 'msg_1', subject: '设计参考', from: '客户', date: '2026-12-30' })
  assert(!JSON.stringify(result).includes('private body'))
  const images = await source.images('msg_1')
  assert.deepEqual(
    images.map(({ name, mime, size }) => ({ name, mime, size })),
    [
      { name: 'reference.png', mime: 'image/png', size: png.length },
      { name: 'front.jpg', mime: 'image/jpeg', size: jpeg.length },
      { name: 'front.webp', mime: 'image/webp', size: webp.length },
    ],
  )
  assert(!JSON.stringify(images).includes('att_png'))
  for (const [i, original] of [png, jpeg, webp].entries()) {
    const image = await source.read('msg_1', images[i].id)
    assert.equal(image.mime, images[i].mime)
    assert.deepEqual(Buffer.from(image.data, 'base64'), original)
    await assert.rejects(access(dirname(path())), { code: 'ENOENT' })
  }
  assert.equal(calls[0].at(-2), '--')
  assert.equal(calls[0].at(-1), 'subject:设计')
})

test('空搜索、未知邮件、猜测附件、重选邮件与新搜索均无法越权', async () => {
  const { source, calls } = fixture()
  await assert.rejects(source.search('  '), /请输入/)
  assert.equal(calls.length, 0)
  await source.search('--help; echo not-executed')
  assert.equal(calls[0].at(-1), '--help; echo not-executed')
  await assert.rejects(source.images('unknown'), /最新搜索/)
  const [image] = await source.images('msg_1')
  await assert.rejects(source.read('msg_1', 'att_png'), /过期/)
  await assert.rejects(source.read('msg_2', image.id), /选择/)
  await source.images('msg_2').catch(() => {})
  await assert.rejects(source.read('msg_1', image.id), /选择/)
  const [newImage] = await source.images('msg_1')
  await source.search('another')
  await assert.rejects(source.read('msg_1', newImage.id), /选择/)
})

test('详情消息不一致时拒绝，另支持扁平附件与 Gmail URL', async () => {
  const run: GmailRunner = async (args) => {
    if (args.includes('thread'))
      return JSON.stringify({ thread: { messages: [{ id: 'msg_1', subject: 'x' }] } })
    if (args.includes('get')) return JSON.stringify({ message: { id: 'msg_2', attachments: [] } })
    throw Error('unexpected')
  }
  const source = createGmailSource({ run })
  assert.equal((await source.search('https://mail.google.com/mail/u/0/#inbox/thread_1'))[0].id, 'msg_1')
  await assert.rejects(source.images('msg_1'), /不符/)
  await assert.rejects(source.search('https://evil.example/mail/u/0/#inbox/thread_1'), /Gmail/)
  const flat = createGmailSource({
    run: async (args) =>
      args.includes('search')
        ? searchResult
        : JSON.stringify({
            id: 'msg_1',
            attachments: [{ attachmentId: 'a', filename: 'x.png', mimeType: 'image/png', size: 8 }],
          }),
  })
  await flat.search('x')
  assert.equal((await flat.images('msg_1'))[0].name, 'x.png')
})

test('拒绝不符图片魔数、大小及符号链接，失败也清理临时目录', async () => {
  let file = ''
  let mode: 'magic' | 'size' | 'link' = 'magic'
  const run: GmailRunner = async (args) => {
    if (args.includes('search')) return searchResult
    if (args.includes('get')) return JSON.stringify(payload)
    file = args.find((x) => x.startsWith('--out='))!.slice(6)
    if (mode === 'link') await symlink('/etc/passwd', file)
    else await writeFile(file, mode === 'magic' ? Buffer.alloc(png.length) : Buffer.alloc(1))
    return '{}'
  }
  const source = createGmailSource({ run })
  await source.search('x')
  const [image] = await source.images('msg_1')
  for (const item of ['magic', 'size', 'link'] as const) {
    mode = item
    await assert.rejects(source.read('msg_1', image.id), /附件|图片/)
    await assert.rejects(access(dirname(file)), { code: 'ENOENT' })
  }
})

test('取消与新的搜索使迟到结果失效，附件临时目录仍清理', async () => {
  let release!: () => void
  let started!: () => void
  const entered = new Promise<void>((resolve) => {
    started = resolve
  })
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let output = ''
  const run: GmailRunner = async (args) => {
    if (args.includes('search')) return searchResult
    if (args.includes('get')) return JSON.stringify(payload)
    output = args.find((x) => x.startsWith('--out='))!.slice(6)
    started()
    await gate
    await writeFile(output, png)
    return '{}'
  }
  const source = createGmailSource({ run })
  await source.search('x')
  const [image] = await source.images('msg_1')
  const pending = source.read('msg_1', image.id)
  await entered
  await source.search('new')
  release()
  await assert.rejects(pending, /取消|过期/)
  await assert.rejects(access(dirname(output)), { code: 'ENOENT' })
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(source.search('x', controller.signal), /取消/)
})
