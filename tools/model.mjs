/** stdin is data, never executable. These imports are browser SDK build entries. */
import { readFile } from 'node:fs/promises'
import { admit, describe, modelLimits, ModelFault } from '../dist/models.mjs'
import { tasks } from '../dist/lab-tasks.mjs'

async function json(filename, limit) {
  let text
  if (filename === '-') {
    const pieces = []
    let total = 0
    for await (const chunk of process.stdin) {
      total += chunk.length
      if (total > limit) throw Error('标准输入超过预算')
      pieces.push(chunk)
    }
    text = Buffer.concat(pieces).toString('utf8')
  } else {
    const data = await readFile(filename)
    if (data.length > limit) throw Error('文件超过预算')
    text = data.toString('utf8')
  }
  return JSON.parse(text)
}
async function main(args) {
  const [op, name, file, input] = args
  if (op === 'list' && args.length === 1) return Object.keys(tasks)
  if (!Object.hasOwn(tasks, name)) throw Error('任务应为 gallery、clock 或 trail。用 list 查看。')
  const { problem, card } = tasks[name]
  if (op === 'describe' && args.length === 2) return describe(problem.spec)
  if (op === 'example' && args.length === 2) return card
  if (
    !['check', 'run'].includes(op) ||
    args.length !== (op === 'run' ? 4 : 3) ||
    (file === '-' && input === '-')
  )
    throw Error(
      '用法为 describe <任务>、example <任务>、check <任务> <程序文件> 或 run <任务> <程序文件> <输入文件>。程序可填 @example。一个文件可用 - 从标准输入读取。',
    )
  const candidate = file === '@example' ? card : await json(file, modelLimits.cardBytes * 2)
  const model = admit(problem, candidate)
  const report = { ok: true, task: problem.spec.key, audit: model.audit }
  if (op === 'check') return report
  const payload = await json(input, 1024 * 1024)
  const rows = Array.isArray(payload) ? payload : [payload]
  if (rows.length < 1 || rows.length > 1000) throw Error('一次接受 1 到 1000 组输入')
  return { ...report, results: rows.map((x) => model.run(x)), uses: model.uses }
}
try {
  console.log(JSON.stringify(await main(process.argv.slice(2)), null, 2))
} catch (error) {
  console.error(
    JSON.stringify({
      ok: false,
      error: error instanceof ModelFault ? error.toJSON() : { message: error.message },
    }),
  )
  process.exitCode = 1
}
