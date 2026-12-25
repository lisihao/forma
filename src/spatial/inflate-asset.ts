/** Bound both the downloaded envelope and the expanded bytes before allocation. */
export async function inflateAsset(
  bytes: Uint8Array,
  limit: number,
  label: string,
): Promise<Uint8Array<ArrayBuffer>> {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > limit)
    throw Error(label + ' compressed size is invalid')
  const stream = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new DecompressionStream('gzip'))
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      total += value.length
      if (total > limit) {
        await reader.cancel()
        throw Error(label + ' exceeds decompression limit')
      }
      chunks.push(value)
    }
  } catch (error) {
    throw Error(label + ' gzip is invalid or exceeds the decompression limit', { cause: error })
  } finally {
    reader.releaseLock()
  }
  const data = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    data.set(chunk, offset)
    offset += chunk.length
  }
  return data
}
