import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join, dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

/** Private, process-scoped MCP client. The child is the editor's own stdio
 * server. Never apply a saved user pairing, relay shell commands or log codes. */
export function nativeMcp(root, origin, home) {
  const child = spawn(process.execPath, [join(root, 'mcp/server.mjs'), origin], {
    cwd: root,
    stdio: ['pipe', 'pipe', 'inherit'],
    env: {
      PATH: dirname(process.execPath) + ':/usr/bin:/bin',
      HOME: home,
      APPDATA: home,
      XDG_CONFIG_HOME: home,
      XDG_DATA_HOME: home,
      TMPDIR: home,
    },
  })
  const waiting = new Map()
  let sequence = 0
  function fail() {
    for (const { reject, timer } of waiting.values()) {
      clearTimeout(timer)
      reject(Error('MCP 服务已关闭'))
    }
    waiting.clear()
  }
  const write = (obj) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...obj }) + '\n')
  child.on('exit', fail)
  child.on('error', fail)
  child.stdin.on('error', fail)
  createInterface({ input: child.stdout }).on('line', (line) => {
    let message
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    if (message.method === 'ping') {
      write({ id: message.id, result: {} })
      return
    }
    const call = waiting.get(message.id)
    if (!call) return
    waiting.delete(message.id)
    clearTimeout(call.timer)
    if (message.error) call.reject(Error(message.error.message))
    else call.resolve(message.result)
  })
  function request(method, params, timeout = 35000) {
    if (child.exitCode !== null || child.stdin.destroyed) throw Error('MCP 进程不可用')
    const id = ++sequence
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(id)
        write({ method: 'notifications/cancelled', params: { requestId: id } })
        reject(Error('MCP 请求超时，请查看编辑器。不会自动重试。'))
      }, timeout)
      waiting.set(id, { resolve, reject, timer })
      write({ method, id, params })
    })
  }
  let tools = []
  async function discover() {
    tools = (await request('tools/list', {})).tools
    return tools
  }
  const ready = request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'Forma-' + randomUUID(), version: '1.0.0' },
  }).then(async (hello) => {
    if (hello.serverInfo.name !== 'humanoit') throw Error('工作台 MCP 标识不匹配')
    write({ method: 'notifications/initialized' })
    await discover()
    return hello.serverInfo
  })
  return {
    ready,
    discover,
    async call(name, args) {
      if (!tools.some((t) => t.name === name)) throw Error('未注册的 Humanoit 工具')
      const result = await request('tools/call', { name, arguments: args }, 120000)
      if (result.isError)
        throw Error(String(result.content?.[0]?.text || '编辑器拒绝本次调用').slice(0, 240))
      return result
    },
    close() {
      child.stdin.end()
      child.kill('SIGTERM')
      fail()
    },
  }
}
