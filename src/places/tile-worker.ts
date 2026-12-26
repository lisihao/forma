/** No browser APIs beyond the worker mailbox. No GPU context and no model. */
export type Work =
  | { type: 'init'; module?: WebAssembly.Module; bytes?: Uint8Array }
  | { type: 'texture'; id: number; w: number; h: number; data: Uint8ClampedArray }
  | { type: 'scene'; data: Float32Array }
  | { type: 'trim'; keep: number }
  | {
      type: 'draw'
      id: number
      config?: Float32Array
      spans?: Uint16Array
      w: number
      from: number
      to: number
    }
export type Result =
  | { type: 'ready' }
  | { type: 'error'; message: string }
  | { type: 'stripe'; id: number; from: number; to: number; tests: number; data: ArrayBuffer }
type Engine = {
  memory: WebAssembly.Memory
  reserve: (n: number) => number
  release: (ptr: number, n: number) => void
  make_places: () => number
  places_clip: (handle: number, ptr: number, count: number) => number
  places_view: (handle: number, ptr: number) => number
  places_view_lit: (handle: number, ptr: number, len: number) => number
  places_band: (handle: number, output: number, from: number, to: number) => number
  places_scene: (handle: number, buffer: number, n: number) => number
  places_map: (handle: number, id: number, w: number, h: number) => number
  places_trim: (handle: number, keep: number) => void
}
let api: Engine,
  handle = 0,
  configPtr = 0,
  spanPtr = 0,
  output = 0,
  capacity = 0,
  view = 0
function send(msg: Result) {
  self.postMessage(msg, { transfer: msg.type === 'stripe' ? [msg.data] : [] })
}
self.onmessage = async ({ data: m }: MessageEvent<Work>) => {
  try {
    if (m.type === 'init') {
      const instance = m.module
        ? new WebAssembly.Instance(m.module, {})
        : (await WebAssembly.instantiate(m.bytes as BufferSource, {})).instance
      api = instance.exports as unknown as Engine
      configPtr = api.reserve(48 * 4)
      if (!configPtr) throw Error('相机内存分配失败')
      handle = api.make_places()
      if (!handle) throw Error('渲染器内存分配失败')
      send({ type: 'ready' })
      return
    }
    if (m.type === 'trim') {
      api.places_trim(handle, m.keep)
      return
    }
    if (m.type === 'texture') {
      if (m.w * m.h * 4 !== m.data.byteLength) throw Error('纹理长度无效')
      const to = api.places_map(handle, m.id, m.w, m.h)
      if (!to) throw Error('环境或印刷纹理无效')
      new Uint8ClampedArray(api.memory.buffer, to, m.data.byteLength).set(m.data)
      return
    }
    if (m.type === 'scene') {
      const bytes = m.data.byteLength
      const buffer = api.reserve(bytes || 4)
      if (!buffer) throw Error('场景内存分配失败')
      try {
        new Uint8Array(api.memory.buffer, buffer, bytes).set(
          new Uint8Array(m.data.buffer, m.data.byteOffset, bytes),
        )
        if (!api.places_scene(handle, buffer, m.data.length)) throw Error('几何超出渲染范围')
      } finally {
        api.release(buffer, bytes || 4)
      }
      return
    }
    if (m.config) {
      if (
        (m.config.length !== 14 &&
          (m.config.length < 16 || m.config.length > 48 || (m.config.length - 16) % 8)) ||
        m.config[0] !== m.w
      )
        throw Error('相机数据不完整')
      new Float32Array(api.memory.buffer, configPtr, m.config.length).set(m.config)
      const ok =
        m.config.length === 14
          ? api.places_view(handle, configPtr)
          : api.places_view_lit(handle, configPtr, m.config.length)
      if (!ok) throw Error('无法投影当前视角')
      if (m.spans) {
        if (m.spans.length !== 2 * m.config[1] || m.spans.length > 8192) throw Error('局部更新范围无效')
        if (!spanPtr) spanPtr = api.reserve(16384)
        if (!spanPtr) throw Error('更新范围内存分配失败')
        new Uint16Array(api.memory.buffer, spanPtr, m.spans.length).set(m.spans)
        if (!api.places_clip(handle, spanPtr, m.spans.length)) throw Error('局部更新越界')
      }
      view = m.id
    }
    if (view !== m.id || m.from >= m.to || m.from < 0 || m.to > 4096 || m.w < 2 || m.w > 4096)
      throw Error('画面分块不一致')
    const bytes = (m.to - m.from) * m.w * 8
    if (bytes > capacity) {
      if (capacity) api.release(output, capacity)
      capacity = Math.max(bytes, 512 * 1024)
      output = api.reserve(capacity)
      if (!output) {
        capacity = 0
        throw Error('画面内存分配失败')
      }
    }
    const tests = api.places_band(handle, output, m.from, m.to)
    const data = (api.memory.buffer as ArrayBuffer).slice(output, output + bytes)
    send({ type: 'stripe', id: m.id, from: m.from, to: m.to, tests, data })
  } catch (e) {
    send({ type: 'error', message: e instanceof Error ? e.message : '计算分块失败' })
  }
}
