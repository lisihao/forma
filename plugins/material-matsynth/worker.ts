import { readWorldResource } from '../../src/composer/world-resources'
import { parameters, planes, wasmPath, type Maps, type Matter } from './kernel'

export type Finish = Maps & { material: Matter; size: number; seed: number; ms: number }
export type Settings = { seed: number; size: number }
export type Bake = (materials: Matter[], settings: Settings, signal: AbortSignal) => Promise<Finish[]>

// The player is also bundled by standalone esbuild and imported by Node. Keep
// this short transport in the reviewed bundle, never in user-provided assets.
// A worker announces readiness before receiving any work, then processes one
// tile at a time. Its arena can be reused after transferring each copy.
export const materialWorker = `
let wasm
onmessage = async ({data}) => {
  try {
    if (!wasm) {
      const module = data.module || await WebAssembly.compile(data.bytes)
      wasm = (await WebAssembly.instantiate(module)).exports
      postMessage({ready:true})
      return
    }
    const [id, size, seed] = data.args
    const start = performance.now()
    const ptr = wasm.synthesize(id, size, seed)
    if (!ptr) throw Error('Matsynth rejected the recipe')
    const buffer = wasm.memory.buffer.slice(ptr, ptr + size * size * 10)
    postMessage({index:data.index, buffer, ms:performance.now()-start}, [buffer])
  } catch (error) {
    postMessage({error:String(error)})
  }
}`

async function compile() {
  const bytes = new Uint8Array(await readWorldResource(wasmPath))
  return { module: await WebAssembly.compile(bytes), bytes }
}
let warm: ReturnType<typeof compile> | undefined

/** One warm compilation per player. A cancelled batch has no queued successor
 * in its worker. Terminating also releases the entire WASM heap at rest. */
export const synthesize: Bake = async (materials, settings, signal) => {
  const args = materials.map((material) => parameters({ material, ...settings }))
  if (!args.length) return []
  signal.throwIfAborted()
  const startup = (
    globalThis as typeof globalThis & {
      __formaWarmTiles?: (keys: string[]) => Promise<{ buffer: ArrayBuffer; ms: number }[] | undefined>
    }
  ).__formaWarmTiles
  if (startup) {
    const tiles = await startup(args.map((row) => row.join(',')))
    signal.throwIfAborted()
    if (tiles)
      return tiles.map((tile, i) => ({
        material: materials[i],
        ...settings,
        ms: tile.ms,
        ...planes(tile.buffer, settings.size),
      }))
  }
  warm ??= compile().catch((error) => {
    warm = undefined
    throw error
  })
  const { module, bytes } = await warm
  signal.throwIfAborted()
  const url = URL.createObjectURL(new Blob([materialWorker], { type: 'text/javascript' }))
  let worker: Worker
  try {
    worker = new Worker(url, { name: 'Matsynth' })
  } finally {
    URL.revokeObjectURL(url)
  }
  let release: () => void
  return new Promise<Finish[]>((resolve, reject) => {
    const output: Finish[] = []
    const abort = () => reject(signal.reason)
    const timeout = setTimeout(() => reject(Error('Matsynth 合成超时')), 90_000)
    release = () => {
      clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
      worker.terminate()
    }
    signal.addEventListener('abort', abort, { once: true })
    worker.onerror = (event) => {
      event.preventDefault()
      reject(Error(event.message || '无法启动 Matsynth Worker'))
    }
    worker.onmessageerror = () => reject(Error('无法读取 Matsynth Worker 消息'))
    let started = false
    worker.onmessage = ({ data }) => {
      if (signal.aborted) return
      try {
        if (data?.error) throw Error(String(data.error))
        if (!started) {
          if (data?.ready !== true) throw Error('Matsynth 未完成预热')
          started = true
        } else {
          if (data?.index !== output.length || !Number.isFinite(data.ms) || data.ms < 0)
            throw Error('Matsynth 返回顺序或耗时无效')
          output.push({
            ...settings,
            material: materials[data.index],
            ms: data.ms,
            ...planes(data.buffer, settings.size),
          })
        }
        const index = output.length
        if (index === args.length) resolve(output)
        else worker.postMessage({ index, args: args[index] })
      } catch (error) {
        reject(error)
      }
    }
    try {
      worker.postMessage({ module })
    } catch {
      worker.postMessage({ bytes })
    }
  }).finally(() => release())
}
