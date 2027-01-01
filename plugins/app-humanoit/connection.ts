import { attachNativeTools } from './index'
import { local } from '../../src/studio-apps/bridge'

const origin = 'http://127.0.0.1:5872'
type Reply = { resolve: (value: any) => void; reject: (e: Error) => void }
type NativeRow = { name: string; description: string; inputSchema: Record<string, unknown> }
type Catalogue = {
  serverInfo: { version: string; name: string }
  tools: NativeRow[]
  permitted: string[]
}

/** A cross-origin iframe never receives the parent document, account data,
 * filesystem paths or network grants. Its transferred port dies on close. */
export async function connectMirror(target: HTMLElement, signal: AbortSignal) {
  await local('mirror', {}, signal)
  signal.throwIfAborted()
  const iframe = document.createElement('iframe')
  iframe.title = 'Humanoit 本机造型工作台'
  iframe.referrerPolicy = 'no-referrer'
  iframe.allow = "camera 'none'; microphone 'none'; geolocation 'none'; display-capture 'none'"
  iframe.sandbox.add('allow-same-origin', 'allow-scripts', 'allow-forms', 'allow-downloads')
  const pair = new MessageChannel()
  const pending = new Map<number, Reply>()
  let seq = 0,
    restore: (() => void) | undefined
  const stop = new AbortController()
  const lifetime = AbortSignal.any([signal, stop.signal])
  function dispose() {
    if (stop.signal.aborted) return
    stop.abort()
    restore?.()
    for (const r of pending.values()) r.reject(new Error('更衣镜已关闭'))
    pending.clear()
    pair.port1.close()
    iframe.remove()
  }
  signal.addEventListener('abort', dispose, { once: true })
  function ask<T>(action: string, args?: unknown) {
    lifetime.throwIfAborted()
    return new Promise<T>((resolve, reject) => {
      const id = ++seq
      pending.set(id, { resolve, reject })
      pair.port1.postMessage({ id, action, args })
    })
  }
  try {
    await new Promise<void>((resolve, reject) => {
      const handshake = AbortSignal.any([lifetime, AbortSignal.timeout(95000)])
      const fail = () => reject(Error('本机编辑器未就绪，请检查私有资产。'))
      handshake.addEventListener('abort', fail, { once: true })
      const accept = (event: MessageEvent) => {
        if (
          event.origin !== origin ||
          event.source !== iframe.contentWindow ||
          event.data?.type !== 'forma.humanoit.hello/1'
        )
          return
        window.removeEventListener('message', accept)
        iframe.contentWindow!.postMessage({ type: 'forma.humanoit.connect/1' }, origin, [pair.port2])
      }
      pair.port1.onmessage = ({ data }) => {
        if (data.type === 'forma.humanoit.ready/1') {
          handshake.removeEventListener('abort', fail)
          resolve()
          return
        }
        const row = pending.get(data.id)
        if (!row) return
        pending.delete(data.id)
        if (data.error) row.reject(new Error(data.error))
        else row.resolve(data.value)
      }
      window.addEventListener('message', accept, { signal: handshake })
      iframe.src = origin + '/editor'
      target.append(iframe)
    })
    const catalog = await ask<Catalogue>('tools')
    lifetime.throwIfAborted()
    restore = attachNativeTools(iframe, catalog.tools)
    const allowed = new Set(catalog.permitted)
    let paired = false,
      epoch = 0
    return {
      catalog,
      async grant() {
        const version = ++epoch
        const answer = await ask<{ paired: boolean }>('pair', { control: true })
        lifetime.throwIfAborted()
        if (version !== epoch || !answer.paired) throw Error('本次授权已经失效。')
        paired = true
      },
      granted: () => paired && !lifetime.aborted,
      async revoke() {
        epoch++
        paired = false
        await ask('revoke')
      },
      async invoke(name: string, input: unknown) {
        if (!paired || !allowed.has(name)) throw Error('本次会话未授权该操作。')
        const version = epoch
        const reply = await ask<{ data?: Record<string, unknown> }>('invoke', { name, input })
        if (version !== epoch || !paired) throw Error('授权已撤销。')
        return reply.data
      },
      async sync(motion: boolean) {
        const f = await ask<{ file: ArrayBuffer; withMotion: boolean }>('sync', { motion })
        lifetime.throwIfAborted()
        if (
          !(f.file instanceof ArrayBuffer) ||
          f.withMotion !== motion ||
          f.file.byteLength > 128000000
        )
          throw Error('编辑器未提供所选的本机模型。')
        return new File([f.file], 'Humanoit.glb', { type: 'model/gltf-binary' })
      },
      dispose,
    }
  } catch (e) {
    dispose()
    throw e
  }
}
export type MirrorConnection = Awaited<ReturnType<typeof connectMirror>>
