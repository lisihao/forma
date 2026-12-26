#!/usr/bin/env node
// Local authoring sidecar: paths come only from the operator's --out argument.
import { readFile, mkdir, open, unlink } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { tsImport } from 'tsx/esm/api'

const { SIDECAR_MAX_BYTES, SidecarError, encodeSidecar, parseSidecarRequest } = await tsImport(
  '../src/plugins/sidecar.ts',
  import.meta.url,
)

const root = fileURLToPath(new URL('../', import.meta.url))
const token = /^[A-Za-z0-9._:-]{1,128}$/
const exact = (x, keys) =>
  x &&
  typeof x === 'object' &&
  !Array.isArray(x) &&
  Object.keys(x).length === keys.length &&
  keys.every((k) => Object.hasOwn(x, k))
class Failure extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}
function checkDeadline(deadline) {
  if (Date.now() >= deadline) throw new Failure('expired', 'Request deadline expired')
}
function chunk(name, data) {
  const type = Buffer.from(name),
    length = Buffer.alloc(4),
    crc = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  crc.writeUInt32BE(crc32(Buffer.concat([type, data])))
  return Buffer.concat([length, type, data, crc])
}
function png(pixels, size, channels, srgb) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8
  header[9] = channels === 4 ? 6 : 0
  const row = size * channels,
    raw = Buffer.alloc((row + 1) * size)
  for (let y = 0; y < size; y++) raw.set(pixels.subarray(y * row, (y + 1) * row), y * (row + 1) + 1)
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    ...(srgb ? [chunk('sRGB', Buffer.from([0]))] : [chunk('gAMA', Buffer.from([0, 1, 134, 160]))]),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
function parseArgs(args) {
  const opts = {}
  const flags = new Set(['--material', '--size', '--seed', '--out'])
  for (let i = 0; i < args.length; i++) {
    const key = args[i]
    if (key === '--stdio') {
      if (opts.stdio) throw new Failure('invalid', 'Duplicate --stdio')
      opts.stdio = true
      continue
    }
    if (
      !flags.has(key) ||
      Object.hasOwn(opts, key) ||
      i + 1 >= args.length ||
      args[i + 1].startsWith('--')
    )
      throw new Failure('invalid', `Invalid argument: ${key}`)
    opts[key] = args[++i]
  }
  if (
    !opts['--out'] ||
    (opts.stdio
      ? Object.keys(opts).length !== 2
      : !['--material', '--size', '--seed'].every((k) => Object.hasOwn(opts, k)))
  )
    throw new Failure('invalid', 'Specify --out and either --stdio or --material, --size and --seed')
  return opts
}
function validateRequest(r) {
  const request = parseSidecarRequest(r)
  if (request.operation !== 'synth-material') throw new Failure('invalid', 'Unsupported operation')
  return request
}
async function generate(payload, out, deadline) {
  if (
    !exact(payload, ['material', 'size', 'seed']) ||
    typeof payload.material !== 'string' ||
    payload.material.length < 1 ||
    payload.material.length > 128 ||
    !Number.isSafeInteger(payload.size) ||
    !Number.isSafeInteger(payload.seed)
  )
    throw new Failure('invalid', 'Invalid material, size or seed')
  checkDeadline(deadline)
  const { createKernel, parameters, wasmPath } = await tsImport(
    '../plugins/material-matsynth/kernel.ts',
    import.meta.url,
  )
  try {
    parameters(payload)
  } catch (error) {
    throw new Failure('invalid', error.message)
  }
  const bytes = await readFile(join(root, 'public', wasmPath))
  checkDeadline(deadline)
  const kernel = await createKernel(new Uint8Array(bytes))
  checkDeadline(deadline)
  const data = kernel(payload)
  checkDeadline(deadline)
  const count = payload.size ** 2
  if (
    !(data.albedo instanceof Uint8Array) ||
    data.albedo.length !== count * 4 ||
    !(data.normal instanceof Uint8Array) ||
    data.normal.length !== count * 4 ||
    !(data.surface instanceof Uint8Array) ||
    data.surface.length !== count * 2
  )
    throw new Failure('kernel', 'Invalid kernel output')
  const height = new Uint8Array(count),
    roughness = new Uint8Array(count)
  for (let i = 0; i < count; i++) {
    height[i] = data.surface[i * 2]
    roughness[i] = data.surface[i * 2 + 1]
  }
  const images = {
    albedo: png(data.albedo, payload.size, 4, true),
    normal: png(data.normal, payload.size, 4, false),
    roughness: png(roughness, payload.size, 1, false),
    height: png(height, payload.size, 1, false),
  }
  const maps = Object.fromEntries(
    Object.entries(images).map(([name, bytes]) => [
      name,
      {
        path: join(out, `${name}.png`),
        sha256: createHash('sha256').update(bytes).digest('hex'),
        colorSpace: name === 'albedo' ? 'srgb' : 'linear',
        ...(name === 'normal' ? { convention: 'opengl-y-up' } : {}),
      },
    ]),
  )
  checkDeadline(deadline)
  await mkdir(out, { recursive: true })
  const written = []
  try {
    for (const [name, bytes] of Object.entries(images)) {
      checkDeadline(deadline)
      const path = join(out, `${name}.png`)
      const file = await open(path, 'wx', 0o644)
      written.push(path)
      try {
        await file.writeFile(bytes)
      } finally {
        await file.close()
      }
    }
    checkDeadline(deadline)
  } catch (error) {
    await Promise.allSettled(written.map((path) => unlink(path)))
    throw error
  }
  return {
    material: payload.material,
    size: payload.size,
    seed: payload.seed,
    maps,
  }
}
async function readInput() {
  const chunks = []
  let length = 0
  for await (const part of process.stdin) {
    length += part.length
    if (length > SIDECAR_MAX_BYTES) throw new Failure('too_large', 'Request exceeds byte limit')
    chunks.push(part)
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
  } catch {
    throw new Failure('invalid', 'Invalid UTF-8 JSON request')
  }
}
async function main() {
  const opts = parseArgs(process.argv.slice(2)),
    out = resolve(opts['--out'])
  if (!opts.stdio) {
    if (!/^-?\d+$/.test(opts['--size']) || !/^-?\d+$/.test(opts['--seed']))
      throw new Failure('invalid', 'Size and seed must be integers')
    const result = await generate(
      { material: opts['--material'], size: Number(opts['--size']), seed: Number(opts['--seed']) },
      out,
      Number.MAX_SAFE_INTEGER,
    )
    process.stdout.write(JSON.stringify(result) + '\n')
    return
  }
  const input = await readInput()
  // An invalid envelope cannot be correlated safely; fail the transport instead.
  if (
    !input ||
    typeof input.id !== 'string' ||
    !token.test(input.id) ||
    typeof input.operation !== 'string' ||
    !token.test(input.operation)
  )
    throw new Failure('invalid', 'Invalid sidecar correlation')
  const envelope = { version: 1, id: input.id, operation: input.operation }
  try {
    const request = validateRequest(input)
    const result = await generate(request.payload, out, request.expiresAt)
    process.stdout.write(encodeSidecar({ ...envelope, status: 'ok', result }))
  } catch (error) {
    process.stdout.write(
      encodeSidecar({
        ...envelope,
        status: 'error',
        error: {
          code: error instanceof Failure || error instanceof SidecarError ? error.code : 'failed',
          message:
            error instanceof Failure || error instanceof SidecarError
              ? error.message
              : 'Material synthesis failed',
        },
      }),
    )
  }
}
main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'Sidecar failed'}\n`)
  process.exitCode = 1
})
