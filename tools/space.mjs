#!/usr/bin/env node
/** Files and stdin are JSON data only; no input is loaded as code. */
import { createReadStream } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

const LIMIT = 2 * 1024 * 1024
const usage =
  'Usage: node tools/space.mjs describe | new | check <script.json|-> | inspect <script.json|-> | patch <script.json|-> <changes.json|-> | replay <script.json|-> | shot <script.json|->'
async function readBytes(stream) {
  const chunks = []
  let size = 0
  for await (const chunk of stream) {
    size += chunk.length
    if (size > LIMIT) throw Error('JSON 输入超过 2 MiB 上限')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
function finite(value) {
  if (typeof value === 'number' && !Number.isFinite(value)) throw Error('输入或输出包含非有限数字')
  if (value && typeof value === 'object') for (const v of Object.values(value)) finite(v)
}
async function json(file) {
  let bytes
  try {
    bytes = await readBytes(file === '-' ? process.stdin : createReadStream(file))
  } catch (error) {
    if (error instanceof Error && error.message.includes('2 MiB')) throw error
    throw Error('无法读取指定的本地 JSON 输入')
  }
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw Error('输入必须是 UTF-8 JSON')
  }
  let value
  try {
    value = JSON.parse(text)
  } catch {
    throw Error('JSON 格式无效')
  }
  finite(value)
  return value
}
function report(workspace) {
  const state = workspace.state,
    projected = workspace.project()
  return {
    objects: state.layout.objects.length,
    partsMoved: state.layout.parts.length,
    tools: state.tools.length,
    basketItems: state.basket.length,
    totalFen: projected.totalFen,
    budgetFen: state.budgetFen,
    clear: projected.clear,
    revision: workspace.revision,
  }
}
function inspection(workspace) {
  const state = workspace.state,
    catalogue = workspace.definition.catalogue
  return {
    summary: report(workspace),
    catalogue: catalogue.map(({ key, name, priceFen, model, fields }) => ({
      key,
      name,
      priceFen: priceFen ?? null,
      measured: !!model,
      fields: fields ?? {},
      parts: (model?.pieces ?? []).map((p, index) => ({ index, role: p.role })),
    })),
    instances: state.layout.objects.map((o) => {
      const item = catalogue.find((x) => x.key === o.key)
      return {
        id: o.id,
        key: o.key,
        name: item?.name ?? null,
        priceFen: item?.priceFen ?? null,
        pose: o.pose,
        measurements: o.fields,
        parts: (item?.model?.pieces ?? []).map((p, index) => {
          const binding = state.layout.parts.find((b) => b.id === o.id && b.index === index)
          return { id: `${o.id}:${index}`, index, role: p.role, placement: binding ?? null }
        }),
      }
    }),
    focus: state.layout.focus,
    measurements: workspace.definition.measurements ?? {},
    tools: state.tools.map((t) => ({
      id: t.id,
      definition: t.def,
      reading: t.reading ?? null,
      previous: t.previous ?? null,
      subject: t.subject ?? null,
      memories: t.memory.length,
      values: t.memory.map((m) => m.metric ?? null),
    })),
    basket: state.basket,
  }
}
const esc = (text) =>
  String(text)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c],
    )
function shot(w) {
  const room = w.kernel.room(w.state),
    physical = w.kernel.physical(w.state.layout)
  const rect = (r, fill) =>
    `<rect x="${r.x - r.w / 2}" y="${r.z - r.d / 2}" width="${r.w}" height="${r.d}" transform="rotate(${(r.yaw * 180) / Math.PI} ${r.x} ${r.z})" fill="${fill}" stroke="#435569" stroke-width="0.025"/>`
  const obstacles = room.obstacles.map((r) => rect(r, '#bcc3cc')).join('')
  const route = room.route.length
    ? `<polyline points="${room.route.map((p) => `${p.x},${p.z}`).join(' ')}" fill="none" stroke="#af7420" stroke-width="0.035" stroke-dasharray="0.1 0.08"/>`
    : ''
  const objects = physical.entries
    .map((entry) => {
      const name = w.kernel.item(entry.object.key).name
      return `<g>${entry.rects.map((r) => rect(r, '#8ab4ca')).join('')}<text x="${entry.object.pose.x}" y="${entry.object.pose.z}" font-size="0.14" text-anchor="middle" fill="#10202d">${esc(name)} (${esc(entry.object.id)})</text></g>`
    })
    .join('')
  const ground = physical.ground.map((r) => rect(r, '#d6a970')).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -0.5 ${room.w} ${room.d + 0.5}" role="img" aria-label="Schematic top-down layout"><title>Schematic top-down layout (not a realistic rendering)</title><rect x="0" y="0" width="${room.w}" height="${room.d}" fill="#f5f7f9" stroke="#435569" stroke-width="0.025"/><text x="0.05" y="-0.19" font-size="0.16" fill="#10202d">SCHEMATIC TOP VIEW — not a realistic rendering</text>${obstacles}${route}${objects}${ground}</svg>\n`
}
async function main(args) {
  const [op, ...rest] = args
  if (op === 'new' && rest.length === 0)
    return { kind: 'json', value: await json(new URL('../examples/workcell.json', import.meta.url)) }
  if (
    !['describe', 'check', 'inspect', 'patch', 'replay', 'shot'].includes(op) ||
    (op === 'describe'
      ? rest.length !== 0
      : op === 'patch'
        ? rest.length !== 2 || rest.filter((x) => x === '-').length > 1
        : rest.length !== 1)
  )
    throw Error(usage)
  let api
  try {
    api = await import('../dist/spatial.mjs')
  } catch {
    throw Error('空间运行库不可用；请先构建 dist/spatial.mjs')
  }
  if (typeof api.openScript !== 'function' || typeof api.describeSpace !== 'function')
    throw Error('空间运行库接口不完整')
  if (op === 'describe') return { kind: 'json', value: api.describeSpace() }
  const input = await json(rest[0]),
    workspace = api.openScript(input)
  if (op === 'check')
    return {
      kind: 'json',
      value: { ok: true, steps: input.changes.length, summary: report(workspace) },
    }
  if (op === 'inspect') return { kind: 'json', value: inspection(workspace) }
  if (op === 'shot') return { kind: 'svg', value: shot(workspace) }
  if (op === 'replay') {
    const reopened = api.createSpace(workspace.definition, workspace.save())
    if (!isDeepStrictEqual(workspace.state, reopened.state)) throw Error('持久化重开后的状态不一致')
    return {
      kind: 'json',
      value: { ok: true, steps: input.changes.length, reopened: true, summary: report(reopened) },
    }
  }
  const changes = await json(rest[1])
  if (!Array.isArray(changes) || changes.length + input.changes.length > 256)
    throw Error('补丁和原有操作合计不得超过 256 步')
  const reviews = []
  for (let i = 0; i < changes.length; i++) {
    try {
      const p = workspace.preview(changes[i])
      reviews.push({ step: input.changes.length + i + 1, summary: p.summary, examined: p.examined })
      workspace.adopt(p)
    } catch (error) {
      throw Error(`补丁第 ${i + 1} 步失败：${error instanceof Error ? error.message : '无效操作'}`)
    }
  }
  const script = { ...input, changes: [...input.changes, ...changes] },
    verified = api.openScript(script)
  if (!isDeepStrictEqual(workspace.state, verified.state)) throw Error('补丁重放与预览结果不一致')
  return { kind: 'json', value: { ok: true, script, reviews, summary: report(verified) } }
}
try {
  const result = await main(process.argv.slice(2))
  if (result.kind === 'svg') process.stdout.write(result.value)
  else {
    finite(result.value)
    process.stdout.write(JSON.stringify(result.value) + '\n')
  }
} catch (error) {
  const message = error instanceof Error ? error.message : '未知错误'
  process.stderr.write(JSON.stringify({ ok: false, error: message, next: usage }) + '\n')
  process.exitCode = 1
}
