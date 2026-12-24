#!/usr/bin/env node
/** Offline, JSON-in/JSON-out entry point for the stack SDK. */
import { createReadStream } from 'node:fs'

const usage =
  '用法：node tools/field.mjs describe | compile <清单.json|-> | inspect <场景.json|-> | move <场景.json|-> <货物编号> <A1/B3/-> | solve <场景.json|-> | draft <清单.json> <回执.json> <需求>'
const maxBytes = 2_000_000
async function readJson(path) {
  const chunks = []
  let size = 0
  for await (const chunk of path === '-' ? process.stdin : createReadStream(path)) {
    size += chunk.length
    if (size > maxBytes) throw Error('输入文件不得超过 2 MB')
    chunks.push(chunk)
  }
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
  } catch {
    throw Error('输入必须是有效的 UTF-8')
  }
  try {
    return JSON.parse(text)
  } catch {
    throw Error('输入不是有效的 JSON')
  }
}
function specInput(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && Object.hasOwn(raw, 'prompt')) {
    if (typeof raw.prompt !== 'string') throw Error('示例的 prompt 必须是字符串')
    const { prompt, ...spec } = raw
    return spec
  }
  return raw
}
function destination(value, columns) {
  if (value === '-') return -1
  const match = /^([AB])([1-5])$/i.exec(value)
  if (!match || Number(match[2]) > columns) throw Error('目标货位无效，请使用 A1、B3 或 -')
  return (match[1].toUpperCase() === 'B' ? columns : 0) + Number(match[2]) - 1
}
try {
  const [command, ...args] = process.argv.slice(2)
  const counts = { describe: 0, compile: 1, inspect: 1, move: 3, solve: 1, draft: 3 }
  if (!Object.hasOwn(counts, command ?? '') || args.length !== counts[command]) throw Error(usage)
  if (command === 'draft' && (args[0] === '-' || args[1] === '-'))
    throw Error('draft 的清单与回执须使用文件路径')
  const spatial = await import('../dist/spatial.mjs')
  const { parseStackSpec, compileStack, openStackScript, solveStack } = spatial
  if (
    ![parseStackSpec, compileStack, openStackScript, solveStack].every((fn) => typeof fn === 'function')
  )
    throw Error('空间运行库缺少分层接口，请使用匹配版本的构建')
  let result
  switch (command) {
    case 'describe':
      result = {
        version: 1,
        commands: {
          compile: '清单转规范场景脚本',
          inspect: '检查场景与合规状态',
          move: '移动顶层货物并输出新场景',
          solve: '有界搜索最少移动',
          draft: '核对模型回执并生成待确认草案',
        },
        maxInputBytes: maxBytes,
        destinations: 'A1/B3 或 -（待装区）',
        network: false,
      }
      break
    case 'compile':
      result = compileStack(specInput(await readJson(args[0])))
      break
    case 'inspect': {
      const app = openStackScript(await readJson(args[0]))
      result = { spec: app.spec, assessment: app.assessment }
      break
    }
    case 'move': {
      const app = openStackScript(await readJson(args[0]))
      app.move(args[1], destination(args[2], app.spec.plan.columns))
      result = app.script
      break
    }
    case 'solve': {
      const app = openStackScript(await readJson(args[0]))
      result = solveStack(app.spec)
      break
    }
    case 'draft': {
      const composer = await import('../dist/composer.mjs')
      if (
        !composer.stackReceiptSchema ||
        typeof composer.readStackPolicy !== 'function' ||
        typeof composer.bindStackPolicy !== 'function'
      )
        throw Error('编排运行库缺少分层接口，请使用匹配版本的构建')
      const spec = parseStackSpec(specInput(await readJson(args[0])))
      const parsedReceipt = composer.stackReceiptSchema.safeParse(await readJson(args[1]))
      if (!parsedReceipt.success)
        throw Error('模型回执无效 · ' + parsedReceipt.error.issues[0].path.join('.'))
      const receipt = parsedReceipt.data
      const decision = composer.readStackPolicy(args[2], receipt.stack)
      if (decision.decision !== 'apply') result = decision
      else {
        const bound = composer.bindStackPolicy(spec, decision.plan)
        result = {
          ...decision,
          requiresConfirmation: true,
          returned: bound.returned,
          script: bound.app.script,
          assessment: bound.app.assessment,
        }
      }
      break
    }
  }
  process.stdout.write(JSON.stringify(result) + '\n')
} catch (error) {
  const message = error instanceof Error ? error.message : '操作失败'
  process.stderr.write(JSON.stringify({ ok: false, error: message }) + '\n')
  process.exitCode = 1
}
