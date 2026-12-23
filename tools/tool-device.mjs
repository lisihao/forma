/** Local, explicit FoundationModels probe. Writes every receipt as soon as it arrives. */
import http from 'node:http'
import { spawn } from 'node:child_process'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createModelPlanner } from './model-planner.mjs'

const name = process.argv[2]
if (!name || !/^[a-z0-9-]+$/.test(name)) throw Error('Usage: node tools/tool-device.mjs <run-name>')
const prompts = [
  '每次移动家具后，如果通道通畅，把最近三个不同布局保存在墙上，点击可恢复',
  '购物篮变化时，在墙上显示总价打八五折后的金额（元）',
  '移动后如果挡路，在地上建议额外让出10厘米的最近位置',
  '每次购物篮变化时自动下单购买所有商品',
]
const dir = '.local/a5/model'
await mkdir(dir, { recursive: true })
let raw = ''
const server = http.createServer(
  createModelPlanner({
    spawnProcess: (...args) => {
      raw = ''
      const child = spawn(...args)
      child.stdout.on('data', (chunk) => {
        raw += chunk.toString()
      })
      return child
    },
  }),
)
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`
const sha256 = async (path) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex')
const run = {
  name,
  startedAt: new Date().toISOString(),
  fingerprints: {
    swift: await sha256('native/ModelPlanner.swift'),
    binary: await sha256('.local/model-planner'),
    server: await sha256('tools/model-planner.mjs'),
    probe: await sha256('tools/tool-device.mjs'),
  },
  node: process.version,
  cases: [],
}
async function save() {
  await writeFile(`${dir}/${name}.json`, JSON.stringify(run, null, 2) + '\n', { flag: 'w' })
}
try {
  await writeFile(`${dir}/${name}.json`, JSON.stringify(run, null, 2) + '\n', { flag: 'wx' })
} catch (error) {
  server.closeAllConnections()
  server.close()
  throw error
}
try {
  for (const prompt of prompts) {
    const input = { mode: 'tool', prompt },
      start = performance.now()
    try {
      const response = await fetch(`${base}/api/models/author`, {
        method: 'POST',
        headers: { origin: base, 'content-type': 'application/json' },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(100000),
      })
      const receipt = await response.json()
      run.cases.push({
        input,
        status: response.status,
        elapsedMs: Math.round(performance.now() - start),
        receipt,
        nativeOutput: raw,
      })
    } catch (error) {
      run.cases.push({
        input,
        elapsedMs: Math.round(performance.now() - start),
        transportError: String(error),
      })
    }
    await save()
    console.log(JSON.stringify(run.cases.at(-1)))
  }
} finally {
  run.finishedAt = new Date().toISOString()
  await save()
  server.closeAllConnections()
  server.close()
}
