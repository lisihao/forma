import { spawn, execFile } from 'node:child_process'
import { access } from 'node:fs/promises'
import { constants } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Places is validated independently of the model and the HTTP transport.
const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const only = (obj, names) => Object.keys(obj).every((key) => names.includes(key))
const length = (s) => Array.from(s).length
const text = (v, max, allowEmpty = false, multiline = false) =>
  typeof v === 'string' &&
  (allowEmpty || v.trim().length > 0) &&
  length(v) <= max &&
  !Array.from(v).some((c) => /\p{Cc}/u.test(c) && !(multiline && ['\n', '\r', '\t'].includes(c)))

const placesSets = {
  layout: ['pavilion', 'loft', 'court'],
  sky: ['coast', 'grove', 'dusk'],
  style: ['potter', 'reader'],
  kind: ['vase', 'bowl', 'cup', 'bottle', 'book', 'lamp', 'sculpture', 'planter', 'clock'],
  tone: ['jade', 'ink', 'milk', 'ember', 'ocean', 'honey'],
}
function validUsage(v) {
  return (
    record(v) &&
    only(v, ['input', 'output', 'cached']) &&
    ['input', 'output', 'cached'].every((key) => Number.isSafeInteger(v[key]) && v[key] >= 0) &&
    v.cached <= v.input
  )
}
export function validatePlacesInput(v) {
  if (
    !record(v) ||
    !only(v, ['prompt', 'context', 'mode', 'actions']) ||
    !text(v.prompt, 300, false, true) ||
    !['build', 'talk', 'tool'].includes(v.mode) ||
    !(v.context == null || text(v.context, 600, true, true)) ||
    (v.mode === 'tool' && Object.hasOwn(v, 'actions')) ||
    !(
      v.actions === undefined ||
      (Array.isArray(v.actions) &&
        v.actions.length <= 8 &&
        v.actions.every(
          (a) => text(a, 24) && a === a.trim() && (a === 'none' || /[\u4e00-\u9fff]/u.test(a)),
        ))
    )
  )
    throw new Error('场所请求格式不正确')
  return {
    prompt: v.prompt,
    context: v.context ?? '',
    mode: v.mode,
    ...(v.actions === undefined ? {} : { actions: v.actions }),
  }
}
function goalUnitMatches(prompt, goal, unit) {
  if (typeof prompt !== 'string') return true
  const match = prompt.match(
    new RegExp(
      `(?<![0-9])${goal}\\s*(人民币|毫升|厘米|公斤|分钟|小时|元|块|升|米|次|件|天|杯|步|个)`,
      'u',
    ),
  )
  if (!match) return true
  const canonical = (v) => (['人民币', '块'].includes(v) ? '元' : v)
  return canonical(match[1]) === canonical(unit)
}
export function validatePlacesResult(v, input) {
  if (!record(v)) throw new Error('场所模型输出格式不正确')
  if (Object.hasOwn(v, 'error')) {
    if (!only(v, ['error', 'usage']) || !text(v.error, 1000)) throw new Error('场所模型输出格式不正确')
    return { error: v.error, ...(validUsage(v.usage) ? { usage: v.usage } : {}) }
  }
  if (!validUsage(v.usage)) throw new Error('场所模型用量格式不正确')
  if (input.mode === 'build') {
    const w = v.world
    if (
      !only(v, ['world', 'usage']) ||
      !record(w) ||
      !only(w, ['title', 'layout', 'sky', 'resident', 'style', 'items']) ||
      !text(w.title, 32) ||
      w.title.length > 32 ||
      !text(w.resident, 24) ||
      ['陶艺家', '陶艺师', '读者', '阅读者', '居民', '主人'].includes(w.resident) ||
      !placesSets.layout.includes(w.layout) ||
      !placesSets.sky.includes(w.sky) ||
      !placesSets.style.includes(w.style) ||
      !Array.isArray(w.items) ||
      w.items.length < 1 ||
      w.items.length > 5 ||
      !w.items.every(
        (item) =>
          record(item) &&
          only(item, ['kind', 'name', 'tone']) &&
          placesSets.kind.includes(item.kind) &&
          text(item.name, 32) &&
          item.name.length <= 32 &&
          placesSets.tone.includes(item.tone),
      )
    )
      throw new Error('场所模型输出格式不正确')
    return { world: w, usage: v.usage }
  }
  if (input.mode === 'tool') {
    const t = v.tool
    const bounded = (n) => Number.isInteger(n) && Math.abs(n) <= 1_000_000
    if (
      !only(v, ['tool', 'usage']) ||
      !record(t) ||
      !only(t, ['label', 'unit', 'start', 'step', 'goal', 'action']) ||
      !text(t.label, 12) ||
      t.label.length > 12 ||
      !text(t.unit, 8) ||
      t.unit.length > 8 ||
      !text(t.action, 12) ||
      t.action.length > 12 ||
      !bounded(t.start) ||
      !bounded(t.step) ||
      !bounded(t.goal) ||
      t.step === 0 ||
      !((t.step > 0 && t.goal > t.start) || (t.step < 0 && t.goal < t.start)) ||
      !goalUnitMatches(input.prompt, t.goal, t.unit)
    )
      throw new Error('场所工具输出格式不正确')
    return { tool: t, usage: v.usage }
  }
  if (
    input.mode !== 'talk' ||
    !only(v, ['reply', 'usage']) ||
    !record(v.reply) ||
    !only(v.reply, ['text', 'action']) ||
    !text(v.reply.text, 200) ||
    !(v.reply.action === 'none' || input.actions?.includes(v.reply.action))
  )
    throw new Error('场所对话输出格式不正确')
  return { reply: v.reply, usage: v.usage }
}

const executable = async (binary, accessFile = access, executeFile = execFile) => {
  try {
    await accessFile(binary, constants.X_OK)
  } catch {
    return false
  }
  return new Promise((resolve) =>
    executeFile(binary, ['--available'], { timeout: 4000 }, (err, text) => {
      try {
        resolve(!err && JSON.parse(text).local === true)
      } catch {
        resolve(false)
      }
    }),
  )
}
let inflight = 0

/** Only loopback, same-origin JSON. The local model sees the current intent and a short typed context. */
export async function planner(req, res, next, services = {}) {
  const { accessFile = access, spawnProcess = spawn, executeFile = execFile } = services
  const path = req.url?.split('?')[0]
  if (path !== '/api/places/engine' && path !== '/api/places/plan') return next()
  const binary = fileURLToPath(new URL('../.local/places-planner', import.meta.url))
  const reply = (status, body) => {
    if (res.destroyed || res.writableEnded) return
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    })
    res.end(JSON.stringify(body))
  }
  const host = req.headers.host
  if (
    !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host ?? '') ||
    (req.headers.origin && req.headers.origin !== 'http://' + host) ||
    (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site']))
  )
    return reply(403, { error: '只接受本机页面的请求' })
  const status = path === '/api/places/engine'
  if (req.method !== (status ? 'GET' : 'POST')) return reply(405, { error: '不支持这个请求方法' })
  if (status) return reply(200, { local: await executable(binary, accessFile, executeFile) })
  if (!req.headers['content-type']?.startsWith('application/json'))
    return reply(400, { error: '请提交 JSON' })
  try {
    await accessFile(binary, constants.X_OK)
  } catch {
    return reply(503, { error: '未找到本机模型适配器。可以使用快捷指令或开发台。' })
  }
  let bytes = 0
  const data = []
  try {
    for await (const piece of req) {
      bytes += piece.length
      if (bytes > 8192) return reply(413, { error: '请求太长' })
      data.push(piece)
    }
    let input = JSON.parse(Buffer.concat(data).toString('utf8'))
    try {
      input = validatePlacesInput(input)
    } catch {
      return reply(400, { error: '场所请求格式不正确' })
    }
    if (inflight >= 2) return reply(429, { error: '模型正忙，稍后可以再试' })
    const child = spawnProcess(binary, [], { stdio: ['pipe', 'pipe', 'pipe'] })
    inflight++
    const timeout = setTimeout(() => {
      reply(504, { error: '本机模型响应超过 30 秒，已停止本次生成' })
      child.kill()
    }, 30000)
    res.once('close', () => {
      if (child.exitCode === null) child.kill()
    })
    let text = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      text += chunk
      if (text.length > 32768) {
        reply(502, { error: '模型输出过长' })
        child.kill()
      }
    })
    child.stderr.resume()
    child.on('error', () => reply(503, { error: '本机推理进程未能启动，请重新编译适配器' }))
    child.stdin.on('error', () => reply(503, { error: '未能发送本次描述，请检查本地模型' }))
    child.on('close', (code) => {
      clearTimeout(timeout)
      inflight--
      if (code !== 0) return reply(502, { error: '本机推理意外停止' })
      try {
        const result = JSON.parse(text)
        const validated = validatePlacesResult(result, input)
        return reply(validated.error ? 422 : 200, validated)
      } catch {
        return reply(502, { error: '模型输出无法解析' })
      }
    })
    child.stdin.end(JSON.stringify(input))
  } catch {
    return reply(400, { error: '请求格式不正确' })
  }
}
