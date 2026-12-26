type Kernel = {
  memory: WebAssembly.Memory
  reserve(bytes: number): number
  release(ptr: number, bytes: number): void
  make_interior(ptr: number, width: number, height: number): number
  drop_interior(ptr: number): void
  draw_interior(
    ptr: number,
    out: number,
    params: number,
    length: number,
    from: number,
    to: number,
  ): number
}
type Input =
  | { type: 'init'; module?: WebAssembly.Module; bytes?: Uint8Array }
  | { type: 'photo'; pixels: Uint8ClampedArray; width: number; height: number }
  | { type: 'tile'; id: number; config: number[]; from: number; to: number }
const capacityFloats = 30 + 220 * 18 + 512 * 2 + 2 // includes the source lens
let kernel: Kernel,
  params = 0,
  scene = 0,
  output = 0,
  capacity = 0
const send = (data: unknown, transfer: Transferable[] = []) => self.postMessage(data, { transfer })
self.onmessage = async ({ data }: MessageEvent<Input>) => {
  try {
    if (data.type === 'init') {
      const instantiated = data.module
        ? await WebAssembly.instantiate(data.module, {})
        : (await WebAssembly.instantiate(data.bytes as BufferSource, {})).instance
      kernel = instantiated.exports as unknown as Kernel
      params = kernel.reserve(capacityFloats * 4)
      send({ type: 'ready' })
    } else if (data.type === 'photo') {
      const { width, height, pixels } = data
      if (
        !Number.isInteger(width) ||
        !Number.isInteger(height) ||
        width < 2 ||
        height < 2 ||
        width > 3072 ||
        height > 3072 ||
        width * height > 3500000 ||
        pixels.length !== width * height * 4
      )
        throw new Error('无效的照片尺寸')
      const ptr = kernel.reserve(pixels.byteLength)
      new Uint8Array(kernel.memory.buffer, ptr, pixels.byteLength).set(pixels)
      const next = kernel.make_interior(ptr, width, height)
      if (!next) {
        kernel.release(ptr, pixels.byteLength)
        throw new Error('照片加载失败')
      }
      if (scene) kernel.drop_interior(scene)
      scene = next
    } else {
      const { id, config, from, to } = data
      const w = config[0],
        h = config[1]
      if (
        !scene ||
        !Number.isInteger(w) ||
        !Number.isInteger(h) ||
        w < 2 ||
        h < 2 ||
        w > 4096 ||
        h > 4096 ||
        !Number.isInteger(from) ||
        !Number.isInteger(to) ||
        from < 0 ||
        from >= to ||
        to > h ||
        config.length < 30 ||
        config.length > capacityFloats ||
        !config.every(Number.isFinite)
      )
        throw new Error('无效的空间帧参数')
      const n = w * (to - from),
        bytes = n * 9
      if (capacity < bytes) {
        if (output) kernel.release(output, capacity)
        output = kernel.reserve(bytes)
        capacity = bytes
      }
      new Float32Array(kernel.memory.buffer, params, config.length).set(config)
      if (!kernel.draw_interior(scene, output, params, config.length, from, to))
        throw new Error('空间几何参数无效')
      const pixels = new Uint32Array(kernel.memory.buffer, output, n).slice()
      const depths = new Uint32Array(kernel.memory.buffer, output + 4 * n, n).slice()
      const parts = new Uint8Array(kernel.memory.buffer, output + 8 * n, n).slice()
      send({ type: 'tile', id, from, to, pixels, depths, parts }, [
        pixels.buffer,
        depths.buffer,
        parts.buffer,
      ])
    }
  } catch (e) {
    send({ type: 'error', message: e instanceof Error ? e.message : String(e) })
  }
}
export {}
