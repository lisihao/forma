/** Node-only adapters for the versioned sidecar JSON protocol. */
import { spawn } from 'node:child_process'
import {
  SIDECAR_MAX_BYTES,
  SidecarError,
  encodeSidecar,
  parseSidecarRequest,
  parseSidecarResponse,
  type SidecarRequest,
  type SidecarResponse,
} from '../src/plugins/sidecar'

type Options = { signal?: AbortSignal; timeoutMs?: number; maxBytes?: number }
function prepare(input: SidecarRequest, options: Options) {
  const request = parseSidecarRequest(input)
  const maxBytes = options.maxBytes ?? SIDECAR_MAX_BYTES
  const body = encodeSidecar(request, maxBytes)
  const timeout = options.timeoutMs ?? 90_000
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 2_147_483_647)
    throw new SidecarError('invalid', 'Invalid timeout')
  return { request, maxBytes, body, timeout: Math.min(timeout, request.expiresAt - Date.now()) }
}
function decode(text: string, request: SidecarRequest): SidecarResponse {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new SidecarError('invalid', 'Sidecar returned invalid JSON')
  }
  const response = parseSidecarResponse(data, request)
  if (response.status === 'error')
    throw new SidecarError('remote', `${response.error.code}: ${response.error.message}`)
  return response
}
function control(options: Options, timeout: number) {
  const controller = new AbortController()
  let reason: 'cancelled' | 'timeout' = 'cancelled'
  const abort = () => controller.abort()
  if (options.signal?.aborted) abort()
  else options.signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(
    () => {
      reason = 'timeout'
      controller.abort()
    },
    Math.max(0, timeout),
  )
  return {
    controller,
    reason: () => reason,
    dispose: () => {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', abort)
    },
  }
}

/** A single UTF-8 JSON request on stdin; one JSON response on stdout. No shell is used. */
export async function runSidecar(
  program: string,
  args: string[],
  input: SidecarRequest,
  options: Options = {},
): Promise<SidecarResponse> {
  const { request, body, maxBytes, timeout } = prepare(input, options)
  const ctl = control(options, timeout)
  try {
    if (ctl.controller.signal.aborted) throw new SidecarError('cancelled', 'Sidecar request cancelled')
    return await new Promise<SidecarResponse>((resolve, reject) => {
      const child = spawn(program, args, { stdio: ['pipe', 'pipe', 'pipe'] })
      let settled = false,
        stdout = Buffer.alloc(0),
        stderr = Buffer.alloc(0)
      const finish = (error?: Error, value?: SidecarResponse) => {
        if (settled) return
        settled = true
        ctl.controller.signal.removeEventListener('abort', onAbort)
        if (error) {
          child.kill('SIGKILL')
          reject(error)
        } else resolve(value!)
      }
      const onAbort = () => finish(new SidecarError(ctl.reason(), `Sidecar request ${ctl.reason()}`))
      ctl.controller.signal.addEventListener('abort', onAbort, { once: true })
      child.on('error', (error) =>
        finish(new SidecarError('transport', `Sidecar process: ${error.message}`)),
      )
      child.stdin.on('error', (error) =>
        finish(new SidecarError('transport', `Sidecar stdin: ${error.message}`)),
      )
      child.stdout.on('data', (chunk: Buffer) => {
        if (stdout.length + chunk.length > maxBytes)
          return finish(new SidecarError('too_large', 'Sidecar stdout exceeds byte limit'))
        stdout = Buffer.concat([stdout, chunk])
      })
      child.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length + chunk.length > maxBytes)
          return finish(new SidecarError('too_large', 'Sidecar stderr exceeds byte limit'))
        stderr = Buffer.concat([stderr, chunk])
      })
      child.on('close', (code, signal) => {
        if (settled) return
        if (code !== 0)
          return finish(
            new SidecarError(
              'transport',
              `Sidecar exited ${code ?? signal}: ${stderr.toString('utf8').slice(0, 512)}`,
            ),
          )
        try {
          finish(undefined, decode(stdout.toString('utf8'), request))
        } catch (error) {
          finish(error as Error)
        }
      })
      child.stdin.end(body)
    })
  } finally {
    ctl.dispose()
  }
}

/** POST to an explicitly configured literal loopback address; redirects are forbidden. */
export async function postSidecar(
  url: string,
  input: SidecarRequest,
  options: Options = {},
): Promise<SidecarResponse> {
  let target: URL
  try {
    target = new URL(url)
  } catch {
    throw new SidecarError('invalid', 'Invalid sidecar URL')
  }
  if (
    target.protocol !== 'http:' ||
    !['127.0.0.1', '[::1]'].includes(target.hostname) ||
    target.username ||
    target.password ||
    target.hash
  )
    throw new SidecarError('invalid', 'Sidecar URL must be a credential-free literal loopback HTTP URL')
  const { request, body, maxBytes, timeout } = prepare(input, options)
  const ctl = control(options, timeout)
  try {
    const response = await fetch(target, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      signal: ctl.controller.signal,
      redirect: 'error',
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw new SidecarError('transport', `Sidecar HTTP status ${response.status}`)
    }
    const reader = response.body?.getReader()
    if (!reader) throw new SidecarError('transport', 'Sidecar HTTP response has no body')
    const chunks: Uint8Array[] = []
    let bytes = 0
    try {
      while (true) {
        const part = await reader.read()
        if (part.done) break
        bytes += part.value.byteLength
        if (bytes > maxBytes) {
          await reader.cancel()
          throw new SidecarError('too_large', 'Sidecar HTTP response exceeds byte limit')
        }
        chunks.push(part.value)
      }
    } finally {
      reader.releaseLock()
    }
    return decode(Buffer.concat(chunks).toString('utf8'), request)
  } catch (error) {
    if (ctl.controller.signal.aborted)
      throw new SidecarError(ctl.reason(), `Sidecar request ${ctl.reason()}`)
    if (error instanceof SidecarError) throw error
    throw new SidecarError(
      'transport',
      `Sidecar HTTP: ${error instanceof Error ? error.message : String(error)}`,
    )
  } finally {
    ctl.dispose()
  }
}
