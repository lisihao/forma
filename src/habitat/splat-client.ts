const endpoint = '/api/generate-splat-companion'
const maxPhotoBytes = 12 * 1024 * 1024
const maxResponseBytes = 204 * 1024 * 1024

/** Credentials and input are used only for this request; callers own their in-memory lifetime. */
export async function generateSplatCompanion({
  url,
  token,
  photo,
  signal,
}: {
  url: string
  token: string
  photo: File
  signal: AbortSignal
}): Promise<{ file: File; rig?: unknown }> {
  let target: URL
  try {
    target = new URL(url)
  } catch {
    throw Error('请填写有效的 GPU 服务 URL。')
  }
  const local =
    target.hostname === 'localhost' || target.hostname === '127.0.0.1' || target.hostname === '[::1]'
  if (
    (target.protocol !== 'https:' && !(local && target.protocol === 'http:')) ||
    target.username ||
    target.password ||
    target.search ||
    target.hash
  ) {
    throw new Error('服务地址须使用 HTTPS，本机可用 HTTP。请去掉账户、查询参数和片段。')
  }
  if (target.pathname === '/' || target.pathname === '') target.pathname = endpoint
  if (target.pathname !== endpoint) throw new Error('请填写服务根地址或生成接口（endpoint）。')
  if (typeof token !== 'string' || !/^[\x21-\x7e]+$/.test(token))
    throw new Error('请填写有效的 Bearer Token。')
  if (
    !(photo instanceof File) ||
    !['image/jpeg', 'image/png', 'image/webp'].includes(photo.type) ||
    !photo.size ||
    photo.size > maxPhotoBytes
  ) {
    throw new Error('请选择不超过 12 MiB 的 JPEG、PNG 或 WebP 照片。')
  }
  const response = await fetch(target.href, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': photo.type },
    body: photo,
    signal,
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    credentials: 'omit',
  })
  if (!response.ok) throw new Error(`生成未完成（HTTP ${response.status}）。请核对服务端状态。`)
  const declaredLength = Number(response.headers.get('Content-Length'))
  if (declaredLength > maxResponseBytes) throw new Error('GPU 服务返回的数据过大。')
  // Bound streaming responses as well as responses with a declared length.
  if (!response.body) throw new Error('GPU 服务返回了空内容。')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    total += value.length
    if (total > maxResponseBytes) {
      await reader.cancel()
      throw new Error('GPU 服务返回的数据过大。')
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  let result: unknown
  try {
    result = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    throw new Error('GPU 服务返回的格式无效。')
  }
  if (
    !result ||
    typeof result !== 'object' ||
    !('spz' in result) ||
    typeof result.spz !== 'string' ||
    !result.spz
  ) {
    throw new Error('GPU 服务返回的格式无效。')
  }
  let binary: string
  try {
    binary = atob(result.spz)
  } catch {
    throw new Error('GPU 服务返回的 SPZ 编码无效。')
  }
  if (!binary.length || binary.length > 128_000_000) throw new Error('GPU 服务返回的 SPZ 大小无效。')
  const spz = Uint8Array.from(binary, (char) => char.charCodeAt(0))
  const file = new File([spz], 'companion.spz', { type: 'application/octet-stream' })
  return 'rig' in result ? { file, rig: result.rig } : { file }
}
