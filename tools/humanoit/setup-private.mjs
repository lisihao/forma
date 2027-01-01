#!/usr/bin/env node
/**
 * Optional, interactive local preparation of Humanoit's private preview.
 * Never invoked on build, startup or import. No noninteractive acceptance
 * switch, credentials, telemetry, editor installers or changes to .env.
 */
import { createHash, randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, resolve, join, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { lstat, mkdir, realpath, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
const origin = 'https://humanoit.dev/character'
const sourceDir = dirname(fileURLToPath(import.meta.url))
const terms = 'https://www.unrealengine.com/eula/unrealengine'
const licenses = 'https://humanoit.dev/licenses/index.html'
const required = [
  'model.json',
  'calibration.bin',
  'body.student',
  'face.student',
  'skinning.student',
  'pose.student',
  'detail.student',
]
const isMaterial = (name) => /^(?:foot\.gz|lining\.bin|makeup-[a-zA-Z0-9]+\.gz)$/.test(name)
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const missing = async (path) => {
  try {
    return await lstat(path)
  } catch (e) {
    if (e.code === 'ENOENT') return
    throw e
  }
}
async function resolved(path) {
  const extra = []
  let closest = resolve(path)
  while (!(await missing(closest))) {
    extra.unshift(basename(closest))
    closest = dirname(closest)
  }
  return join(await realpath(closest), ...extra)
}
export async function privateHome(input) {
  if (!input?.trim()) throw Error('需要仓库外的私有目录。')
  const path = await resolved(input)
  const project = await realpath(resolve(sourceDir, '../..'))
  for (let dir = path; ; dir = dirname(dir)) {
    if (dir === project || (await missing(join(dir, '.git'))))
      throw Error('私有目录不能位于 Git 工作树内。')
    if (dir === dirname(dir)) break
  }
  for (const name of ['', 'CharacterRuntime', 'Materials', 'Library']) {
    const child = join(path, 'PrivateAssets', name)
    const st = await missing(child)
    if (st && (!st.isDirectory() || st.isSymbolicLink() || (await missing(join(child, '.git')))))
      throw Error('私有资产目录必须是仓库外的普通目录。')
  }
  return path
}
function plan(manifest) {
  const table = manifest?.files
  if (manifest?.version !== 1 || !table || typeof table !== 'object' || Array.isArray(table))
    throw Error('无法识别 Humanoit 清单版本。')
  const materials = Object.keys(table).filter(isMaterial).sort()
  if (!materials.length || materials.length > 512) throw Error('缺少有效的 Humanoit 材质清单。')
  let total = 0
  const entries = []
  for (const [folder, names] of [
    ['CharacterRuntime', required],
    ['Materials', materials],
  ]) {
    for (const name of names) {
      const row = table[name]
      if (
        !row ||
        !Number.isSafeInteger(row.bytes) ||
        row.bytes < 1 ||
        !/^([0-9a-f]{64})$/.test(row.sha256) ||
        (total += row.bytes) > 256 * 1024 * 1024
      )
        throw Error('清单文件大小或摘要无效。')
      entries.push({ folder, name, bytes: row.bytes, digest: row.sha256 })
    }
  }
  return entries
}
async function fetchBytes(url, max) {
  const response = await fetch(url, {
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(90000),
  })
  if (!response.ok || !response.body) throw Error('下载失败，HTTP ' + response.status)
  const parts = []
  let n = 0
  for await (const chunk of response.body) {
    if ((n += chunk.byteLength) > max) throw Error('响应超过声明的大小。')
    parts.push(chunk)
  }
  return Buffer.concat(parts)
}
async function replace(path, data) {
  const temp = path + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, data, { flag: 'wx', mode: 0o600 })
    await rename(temp, path)
  } finally {
    await unlink(temp).catch(() => {})
  }
}
async function save(home, base, log) {
  // Fetch only fixed model names and known material names. Hash-addressed
  // downloads are checked before any part of this batch is written.
  const bytes = await fetchBytes(base + '/manifest.json', 2 * 1024 * 1024)
  const entries = plan(JSON.parse(bytes.toString('utf8')))
  const groups = { CharacterRuntime: {}, Materials: {} }
  const staged = []
  let kept = 0
  for (const entry of entries) {
    const { folder, name, bytes, digest } = entry
    const path = join(home, 'PrivateAssets', folder, name)
    groups[folder][name] = digest
    const st = await missing(path)
    if (st && !st.isFile()) throw Error('拒绝链接或非常规文件。')
    if (st?.size === bytes && sha(await readFile(path)) === digest) {
      kept++
      continue
    }
    const data = await fetchBytes(base + '/' + digest, bytes)
    if (data.length !== bytes || sha(data) !== digest) throw Error('SHA-256 校验失败，未安装 ' + name)
    staged.push({ path, data })
  }
  if ((await privateHome(home)) !== home) throw Error('安装目录已变化。')
  for (const dir of [...Object.keys(groups), 'Library']) {
    await mkdir(join(home, 'PrivateAssets', dir), { recursive: true, mode: 0o700 })
  }
  for (const { path, data } of staged) await replace(path, data)
  for (const [folder, map] of Object.entries(groups)) {
    const index = folder === 'Materials' ? 'manifest.json' : 'sha256.json'
    await replace(join(home, 'PrivateAssets', folder, index), JSON.stringify(map))
  }
  log('校验完成。新增或更新 ' + staged.length + ' 项，复用 ' + kept + ' 项。')
  log('Humanoit 的 HUMANOIT_PREVIEW_HOME 可指向 ' + home)
  return { home, verified: entries.length, kept }
}
const defaultHome = () =>
  process.env.HUMANOIT_PREVIEW_HOME ?? join(homedir(), 'Forma-Private-Assets', 'Humanoit')
export async function setup({ home, ask, log = console.log, fixtureOrigin }) {
  const folder = await privateHome(home)
  // A test can use a loopback origin with an unrelated, synthetic consent
  // challenge. That capability never grants access to the real catalogue.
  const fake = fixtureOrigin !== undefined
  if (fake && !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(fixtureOrigin))
    throw Error('测试源只允许本机回环。')
  const challenge = fake ? 'test-fixture-only' : 'I agree'
  log('仅用于本机 Humanoit 编辑器预览，导入已有 GLB 无需安装。')
  log('目标目录 ' + folder)
  log('角色文件包含 Epic MetaHuman 内容，预计约 83 MB。请先阅读适用条款。')
  log('Unreal Engine EULA  ' + terms)
  log('Humanoit 条款与许可  ' + licenses)
  if (
    !ask ||
    (!fake && (!process.stdin.isTTY || !process.stdout.isTTY)) ||
    (
      await ask(
        fake
          ? '确认本机合成测试数据？ '
          : '若你本人同意上述适用条款并决定下载，请输入 I agree。直接回车取消。 ',
      )
    ).trim() !== challenge
  )
    throw Error('未获得明确同意，未联网下载。')
  return save(folder, fake ? fixtureOrigin : origin, log)
}
// Development server only. Accept no caller-controlled home, download
// source, URL, or terms flag. No request on GET or on panel open.
export function humanoitPreviewMiddleware() {
  let busy = false
  return async (req, res, next) => {
    if (req.url !== '/api/humanoit/prepare-private') return next()
    function end(status, data) {
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      })
      res.end(JSON.stringify(data))
    }
    const localhost = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::[0-9]+)?$/
    if (
      !localhost.test(req.headers.host ?? '') ||
      req.headers.origin !== 'http://' + req.headers.host ||
      !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
      req.method !== 'POST' ||
      req.headers['content-type'] !== 'application/json'
    ) {
      return end(403, { error: '仅限本机开发页面主动发起。' })
    }
    let body = ''
    try {
      for await (const part of req) {
        body += part
        if (body.length > 128) return end(413, { error: '确认内容过长。' })
      }
      if (JSON.parse(body)?.confirmation !== 'I agree')
        return end(403, { error: '未确认条款，未下载。' })
    } catch {
      return end(400, { error: '请重新确认条款。' })
    }
    if (busy) return end(409, { error: '已有一个安装正在进行。' })
    busy = true
    try {
      end(200, await save(await privateHome(defaultHome()), origin, () => {}))
    } catch (error) {
      end(400, { error: error.message })
    } finally {
      busy = false
    }
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let terminal
  try {
    const { values } = parseArgs({ options: { home: { type: 'string' }, help: { type: 'boolean' } } })
    if (values.help) {
      console.log('node tools/humanoit/setup-private.mjs [--home 私有目录]\n' + terms + '\n' + licenses)
    } else {
      const home = values.home ?? defaultHome()
      if (process.stdin.isTTY && process.stdout.isTTY)
        terminal = createInterface({ input: process.stdin, output: process.stdout })
      await setup({ home, ask: terminal ? (text) => terminal.question(text) : undefined })
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  } finally {
    terminal?.close()
  }
}
