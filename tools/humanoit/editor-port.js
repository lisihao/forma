// Bundled into the local MIT editor only. Invoked with the editor context after
// startup. Keep the private GLB on the transferred port, away from the Vite server.
export function attachEditor(ctx, parentOrigin, token) {
  if (parent === window) return
  let busy = false,
    channel,
    paired = false
  const assistant = ctx.assistant
  async function service(action, input = {}) {
    const r = await fetch('/forma/' + action, {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json', 'X-Forma-Session': token },
      body: JSON.stringify(input),
    })
    const data = await r.json()
    if (!r.ok || data.error) throw Error(data.error || '工作台不可用')
    return data
  }
  async function sync(withMotion) {
    if (ctx.s.look?.clothing === false) throw Error('请先穿好衣服再同步。')
    let state = ctx.snapshot()
    let bytes
    if (withMotion) {
      const { buildRig, exportAnimation } = await import('/src/rig/local.js')
      const { rigSignature } = await import('/src/rig/schema.js')
      const { clips } = await import('/src/motion/clip.js')
      // Use the editor's own neutral recipe on a copy. Do not lock or alter
      // the user's working rig when the Petite package assembles a skeleton.
      if (!state.rig && ctx.runtime.root.assemble) {
        state.rig = { version: 2, mode: 'joints', options: { multi: false, reel: false } }
        state.rig.signature = await rigSignature(state)
      }
      if (!state.rig) {
        const staging = Object.create(ctx)
        staging.snapshot = () => structuredClone(state)
        staging.replace = async (next) => {
          state = next
        }
        staging.notify = () => {}
        await buildRig(staging, 'joints')
      }
      state.rig.options ??= {}
      state.rig.options.clip ??= { id: 'Idle', start: 0, end: Math.min(3, clips.Idle.length) }
      const copy = Object.create(ctx)
      copy.snapshot = () => structuredClone(state)
      copy.resolution = Math.min(1024, ctx.resolution || 1024)
      bytes = await exportAnimation(copy, 'Companion')
    } else {
      const { glb } = await import('/src/studio/rig-export.js')
      const { withBakedHair } = await import('/src/hair-studio/bake.js')
      bytes = await withBakedHair(ctx, () =>
        glb(ctx.stage, 'Companion', Math.min(ctx.resolution || 1024, 1024), null, {
          state,
          textures: true,
        }),
      )
    }
    const out = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes)
    if (out.length > 128 * 1024 * 1024) throw Error('角色超过 128 MB，请降低纹理分辨率。')
    return { file: out.buffer, withMotion }
  }
  function disconnect() {
    paired = false
    if (assistant.enabled) assistant.disable()
  }
  async function dispatch(action, args) {
    if (action === 'status')
      return {
        ready: true,
        control: assistant.control,
        paired: assistant.paired,
        clothed: ctx.s.look?.clothing !== false,
      }
    if (action === 'tools') return service('tools')
    if (action === 'revoke') {
      disconnect()
      return { revoked: true }
    }
    if (action === 'pair') {
      if (args?.control !== true) throw Error('未授权编辑。')
      disconnect()
      assistant.enable(true, { port: 15867 }, { capture: false, files: false })
      const line = await assistant.pairingLine()
      const code = line.match(/\bcode ([a-f0-9-]{36})\b/)?.[1]
      if (!code) throw Error('请在编辑器中重新配对。')
      try {
        const data = await service('pair', { code, port: assistant.port })
        paired = !!data.connected
        return { paired, tools: (await service('tools')).tools }
      } catch (e) {
        disconnect()
        throw e
      }
    }
    if (action === 'invoke') {
      if (!paired || !assistant.paired) throw Error('请先授权本机 MCP。')
      return service('invoke', args)
    }
    if (action === 'sync') return sync(args?.motion !== false)
    throw Error('工作台不支持该操作。')
  }
  async function receive({ data }) {
    const { id, action, args } = data || {}
    if (!Number.isSafeInteger(id)) return
    if (action === 'revoke') {
      disconnect()
      channel.postMessage({ id, value: { revoked: true } })
      return
    }
    if (busy) {
      channel.postMessage({ id, error: '请等待当前操作完成。' })
      return
    }
    busy = true
    try {
      const value = await dispatch(action, args)
      channel.postMessage({ id, value }, value?.file ? [value.file] : [])
    } catch (e) {
      channel.postMessage({ id, error: String(e.message ?? '编辑器操作失败').slice(0, 330) })
    } finally {
      busy = false
    }
  }
  function connect(event) {
    if (
      event.origin !== parentOrigin ||
      event.source !== parent ||
      event.data?.type !== 'forma.humanoit.connect/1' ||
      !event.ports[0]
    )
      return
    window.removeEventListener('message', connect)
    channel = event.ports[0]
    channel.onmessage = receive
    channel.postMessage({ type: 'forma.humanoit.ready/1', clothed: ctx.s.look?.clothing !== false })
  }
  window.addEventListener('message', connect)
  window.addEventListener(
    'pagehide',
    () => {
      disconnect()
      channel?.close()
    },
    { once: true },
  )
  parent.postMessage({ type: 'forma.humanoit.hello/1' }, parentOrigin)
}
