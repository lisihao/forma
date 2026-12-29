import type { ComputeRequest, ComputeResult } from '../../src/world-capabilities/contract'

// The worker program is intentionally self-contained. Portable HTML and file://
// players can construct it without a network request or a second JS asset.
const workerProgram = String.raw`
const isNode = typeof process !== 'undefined' && !!process.versions?.node;
const port = isNode ? require('node:worker_threads').parentPort : null;
const subtle = isNode ? require('node:crypto').webcrypto.subtle : crypto.subtle;
const send = message => isNode ? port.postMessage(message) : postMessage(message);

function checkMemory(bytes) {
  if (bytes.length < 8 || bytes[0] !== 0 || bytes[1] !== 97 || bytes[2] !== 115 || bytes[3] !== 109 || bytes[4] !== 1 || bytes[5] !== 0 || bytes[6] !== 0 || bytes[7] !== 0)
    throw Error('Invalid Wasm header');
  let at = 8, memories = 0;
  function uint(end) {
    let value = 0, shift = 0;
    for (let i = 0; i < 5; i++) {
      if (at >= end) throw Error('Truncated Wasm section');
      const byte = bytes[at++];
      if (i === 4 && (byte & 0xf0)) throw Error('Invalid Wasm integer');
      value += (byte & 127) * 2 ** shift;
      if (!(byte & 128)) return value;
      shift += 7;
    }
    throw Error('Invalid Wasm integer');
  }
  while (at < bytes.length) {
    const id = bytes[at++], length = uint(bytes.length), end = at + length;
    if (end > bytes.length) throw Error('Truncated Wasm section');
    if (id === 4) {
      const count = uint(end);
      if (count !== 0 || at !== end) throw Error('Wasm tables are not allowed');
    }
    if (id === 5) {
      const count = uint(end);
      memories += count;
      if (count !== 1 || memories !== 1) throw Error('Exactly one memory is required');
      const flags = uint(end), min = uint(end), max = flags === 1 ? uint(end) : -1;
      if (flags !== 1 || min !== 1 || max !== 1 || at !== end)
        throw Error('Wasm memory must have a one-page maximum');
    }
    at = end;
  }
  if (memories !== 1) throw Error('Exactly one memory is required');
}
async function execute(request) {
  const bytes = new Uint8Array(request.binary);
  const hash = Array.from(new Uint8Array(await subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
  if (hash !== request.digest) throw Error('Wasm SHA-256 digest mismatch');
  checkMemory(bytes);
  const module = await WebAssembly.compile(bytes);
  if (WebAssembly.Module.imports(module).length) throw Error('Wasm imports are not allowed');
  const exports = WebAssembly.Module.exports(module);
  if (exports.length !== 2 || !exports.some(x => x.name === 'memory' && x.kind === 'memory') || !exports.some(x => x.name === 'run' && x.kind === 'function'))
    throw Error('Wasm must export only memory and run');
  const instance = await WebAssembly.instantiate(module, {});
  const memory = instance.exports.memory, run = instance.exports.run;
  if (!(memory instanceof WebAssembly.Memory) || typeof run !== 'function' || run.length !== 3 || memory.buffer.byteLength !== 65536)
    throw Error('Invalid Wasm exports or memory');
  new Int32Array(memory.buffer, 4096, request.input.length).set(request.input);
  const count = run(4096, request.input.length, 8192);
  if (memory.buffer.byteLength !== 65536) throw Error('Wasm memory exceeded its limit');
  if (count === 0) return { status: 'infeasible' };
  if (count === -1) return { status: 'invalid_input' };
  if (count === -2) return { status: 'missing_data' };
  if (!Number.isInteger(count) || count < 1 || count > 256 || count * 4 > request.budget.maxOutputBytes)
    throw Error('Invalid Wasm output length');
  const [effect, ...values] = Array.from(new Int32Array(memory.buffer, 8192, count));
  if (effect !== 0 && effect !== 1) throw Error('Unknown Wasm effect');
  if (effect === 1 && !request.allowedEffects.includes('show-summary')) throw Error('Wasm effect is not allowed');
  return { status: 'ok', data: { type: 'i32-vector', values }, effects: effect === 1 ? [{ type: 'show-summary' }] : [] };
}
const receive = async request => {
  try { send({ result: await execute(request) }); }
  catch (error) { send({ error: error instanceof Error ? error.message : String(error) }); }
};
if (isNode) port.once('message', receive); else self.onmessage = event => receive(event.data);
`

type WorkerMessage = { result?: ComputeResult; error?: string }
type WorkerHandle = {
  post(message: unknown): void
  close(): Promise<void>
  onMessage(listener: (message: WorkerMessage) => void): void
  onError(listener: (error: Error) => void): void
}

async function makeWorker(): Promise<WorkerHandle> {
  if (typeof window !== 'undefined' && typeof Worker !== 'undefined') {
    const url = URL.createObjectURL(new Blob([workerProgram], { type: 'text/javascript' }))
    let worker: Worker
    try {
      worker = new Worker(url)
    } catch (error) {
      URL.revokeObjectURL(url)
      throw error
    }
    return {
      post: (message) => worker.postMessage(message),
      close: async () => {
        worker.terminate()
        URL.revokeObjectURL(url)
      },
      onMessage: (listener) => {
        worker.onmessage = (event: MessageEvent<WorkerMessage>) => listener(event.data)
      },
      onError: (listener) => {
        worker.onerror = (event) => listener(Error(event.message || 'Worker failed'))
      },
    }
  }
  // Keep Node's built-in outside the browser bundle while preserving a real
  // worker_threads Worker when the same adapter runs in Node.
  const nodeThreads =
    typeof process !== 'undefined' && process.getBuiltinModule?.('node:worker_threads')
  if (!nodeThreads) throw Error('Isolated Worker is unavailable')
  const { Worker: NodeWorker } = nodeThreads as typeof import('node:worker_threads')
  const worker = new NodeWorker(workerProgram, { eval: true, execArgv: [] })
  return {
    post: (message) => worker.postMessage(message),
    close: async () => {
      await worker.terminate()
    },
    onMessage: (listener) => {
      worker.on('message', listener)
    },
    onError: (listener) => {
      worker.on('error', listener)
      worker.on('exit', (code) =>
        listener(Error('Worker exited before returning a result (' + code + ')')),
      )
    },
  }
}

function validateResult(
  value: unknown,
  request: Pick<ComputeRequest, 'budget' | 'allowedEffects'>,
): ComputeResult {
  if (!value || typeof value !== 'object' || !('status' in value))
    throw Error('Invalid worker response')
  const result = value as Record<string, unknown>
  if (
    result.status === 'infeasible' ||
    result.status === 'invalid_input' ||
    result.status === 'missing_data'
  )
    return { status: result.status }
  if (
    result.status !== 'ok' ||
    !result.data ||
    typeof result.data !== 'object' ||
    !Array.isArray(result.effects)
  )
    throw Error('Invalid worker response')
  const data = result.data as Record<string, unknown>
  if (
    data.type !== 'i32-vector' ||
    !Array.isArray(data.values) ||
    (data.values.length + 1) * 4 > request.budget.maxOutputBytes ||
    data.values.length > 255 ||
    data.values.some((n) => !Number.isInteger(n) || n < -2147483648 || n > 2147483647)
  )
    throw Error('Invalid worker result data')
  if (
    result.effects.length > 1 ||
    result.effects.some(
      (effect) =>
        !effect ||
        typeof effect !== 'object' ||
        effect.type !== 'show-summary' ||
        !request.allowedEffects.includes('show-summary'),
    )
  )
    throw Error('Invalid worker result effect')
  return {
    status: 'ok',
    data: { type: 'i32-vector', values: data.values },
    effects: result.effects.map(() => ({ type: 'show-summary' })),
  }
}

export async function runWasm(request: ComputeRequest, signal?: AbortSignal): Promise<ComputeResult> {
  signal?.throwIfAborted()
  if (
    !request ||
    !(request.binary instanceof Uint8Array) ||
    request.binary.length > 48 * 1024 ||
    !request.binary.length
  )
    throw Error('Invalid Wasm binary size')
  // Capture the entire request before the first await. A caller may edit its
  // draft while the Worker starts; that must not alter this invocation.
  const binary = Uint8Array.from(request.binary)
  const digest = request.digest
  const suppliedInput = request.input
  const suppliedBudget = request.budget
  const suppliedEffects = request.allowedEffects
  if (Array.isArray(suppliedInput) && suppliedInput.length > 256) return { status: 'invalid_input' }
  if (Array.isArray(suppliedEffects) && suppliedEffects.length > 1)
    throw Error('Invalid Wasm effects permission')
  const input =
    suppliedInput === null ? null : Array.isArray(suppliedInput) ? Array.from(suppliedInput) : undefined
  const budget = suppliedBudget && {
    maxMemoryBytes: suppliedBudget.maxMemoryBytes,
    timeoutMs: suppliedBudget.timeoutMs,
    maxOutputBytes: suppliedBudget.maxOutputBytes,
  }
  const allowedEffects = Array.isArray(suppliedEffects) ? Array.from(suppliedEffects) : undefined
  if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) throw Error('Invalid Wasm digest')
  if (
    !budget ||
    budget.maxMemoryBytes !== 65536 ||
    !Number.isInteger(budget.timeoutMs) ||
    budget.timeoutMs < 1 ||
    budget.timeoutMs > 5000 ||
    !Number.isInteger(budget.maxOutputBytes) ||
    budget.maxOutputBytes < 4 ||
    budget.maxOutputBytes > 1024
  )
    throw Error('Invalid Wasm resource budget')
  if (!allowedEffects || allowedEffects.some((effect) => effect !== 'show-summary'))
    throw Error('Invalid Wasm effects permission')
  if (input === null || (input && input.length === 0)) return { status: 'missing_data' }
  if (
    !input ||
    input.length > 256 ||
    input.some((n) => !Number.isInteger(n) || n < -2147483648 || n > 2147483647)
  )
    return { status: 'invalid_input' }
  const snapshot = { binary, digest, input, budget, allowedEffects }

  const worker = await makeWorker()
  if (signal?.aborted) {
    await worker.close()
    signal.throwIfAborted()
  }
  return new Promise<ComputeResult>((resolve, reject) => {
    let finished = false
    let timer: ReturnType<typeof setTimeout>
    const finish = (outcome: { result: ComputeResult } | { error: unknown }) => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      void worker.close().then(() => {
        if ('error' in outcome) reject(outcome.error)
        else resolve(outcome.result)
      }, reject)
    }
    const abort = () => finish({ error: signal?.reason ?? new DOMException('Aborted', 'AbortError') })
    worker.onMessage((message) => {
      if (typeof message?.error === 'string') finish({ error: Error(message.error) })
      else {
        try {
          finish({ result: validateResult(message?.result, snapshot) })
        } catch (error) {
          finish({ error })
        }
      }
    })
    worker.onError((error) => finish({ error }))
    signal?.addEventListener('abort', abort, { once: true })
    timer = setTimeout(() => finish({ result: { status: 'timeout' } }), snapshot.budget.timeoutMs)
    if (signal?.aborted) abort()
    else {
      try {
        worker.post(snapshot)
      } catch (error) {
        finish({ error })
      }
    }
  })
}
