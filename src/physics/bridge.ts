import { parseCommand, parseObservation, parseScene, parseState, physicsCapabilities } from './schema'
import type {
  PhysicsCapabilities,
  PhysicsCommand,
  PhysicsObservation,
  PhysicsProvider,
  PhysicsScene,
  PhysicsState,
} from './types'

/** A transport exchanges one complete JSON-RPC request and response. It must
 * reject on transport failure; a rejection does not imply remote nonexecution. */
export type SimulationTransport = (request: string) => Promise<string>

export class SimulationRpcError extends Error {
  readonly code: number
  readonly data?: unknown
  constructor(code: number, message: string, data?: unknown) {
    super(message)
    this.code = code
    this.data = data
    this.name = 'SimulationRpcError'
  }
}

/** JSON-RPC 2.0 client; no network transport or simulator is bundled.
 * Methods are physics.reset({scene}), physics.act({command}),
 * physics.step({dtMs}), physics.observe({}), physics.snapshot({}),
 * physics.restore({state}), and physics.dispose({}). Mutations return null.
 * The caller supplies the capabilities advertised by the selected peer. */
export class SimulationBridgeProvider implements PhysicsProvider {
  readonly id = 'simulation-bridge'
  readonly title = 'Simulation bridge'
  readonly tier = 'simulation-bridge' as const
  readonly capabilities: Readonly<PhysicsCapabilities>
  private readonly transport: SimulationTransport
  private scene?: PhysicsScene
  private nextId = 0
  private disposed = false
  private uncertain = false
  private disposal?: Promise<void>
  private pending: Promise<void> = Promise.resolve()

  constructor(transport: SimulationTransport, capabilities: PhysicsCapabilities) {
    this.transport = transport
    this.capabilities = Object.freeze(physicsCapabilities.parse(capabilities))
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    if (this.disposed) return Promise.reject(Error('Simulation bridge is disposed'))
    const result = this.pending.then(operation)
    this.pending = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  private async request(method: string, params: object): Promise<unknown> {
    const id = ++this.nextId
    // Exactly one transport call per request, including failed or lost receipts.
    const raw = await this.transport(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
    let response: unknown
    try {
      response = JSON.parse(raw)
    } catch {
      throw Error('Invalid JSON-RPC response JSON')
    }
    if (!response || typeof response !== 'object' || Array.isArray(response))
      throw Error('Invalid JSON-RPC response')
    const record = response as Record<string, unknown>
    const hasResult = Object.hasOwn(record, 'result'),
      hasError = Object.hasOwn(record, 'error')
    if (record.jsonrpc !== '2.0' || record.id !== id || hasResult === hasError)
      throw Error('Invalid JSON-RPC response or request ID')
    if (hasError) {
      const error = record.error
      if (!error || typeof error !== 'object' || Array.isArray(error))
        throw Error('Invalid JSON-RPC error')
      const detail = error as Record<string, unknown>
      if (!Number.isInteger(detail.code) || typeof detail.message !== 'string')
        throw Error('Invalid JSON-RPC error')
      throw new SimulationRpcError(detail.code as number, detail.message, detail.data)
    }
    return record.result
  }

  private requireScene(): PhysicsScene {
    if (!this.scene) throw Error('Please load a physics scene first')
    return this.scene
  }
  /** Call only after the peer has been reconciled and any in-flight effect has
   * settled. Snapshot alone cannot establish that a lost request is finished. */
  acknowledgeUnknownOutcome(): void {
    this.uncertain = false
  }

  private async mutation(method: string, params: object): Promise<void> {
    if (this.uncertain) throw Error('Reconcile the unknown simulation outcome before another mutation')
    try {
      if ((await this.request(method, params)) !== null) throw Error('Invalid JSON-RPC mutation result')
    } catch (error) {
      if (!(error instanceof SimulationRpcError)) this.uncertain = true
      throw error
    }
  }
  load(scene: PhysicsScene): Promise<void> {
    return this.reset(scene)
  }
  reset(scene?: PhysicsScene): Promise<void> {
    return this.enqueue(async () => {
      const validated = parseScene(scene ?? this.requireScene())
      if (this.uncertain)
        throw Error('Reconcile the unknown simulation outcome before another mutation')
      // Reset may have executed even if its receipt is lost. Avoid assuming
      // either the old or new scene until another reset succeeds.
      this.scene = undefined
      await this.mutation('physics.reset', { scene: validated })
      this.scene = validated
    })
  }
  act(command: PhysicsCommand): Promise<void> {
    return this.enqueue(async () => {
      this.requireScene()
      await this.mutation('physics.act', { command: parseCommand(command) })
    })
  }
  step(dtMs: number): Promise<void> {
    return this.enqueue(async () => {
      this.requireScene()
      if (!Number.isFinite(dtMs) || dtMs < 0 || dtMs > 60000)
        throw Error('Physics step must be between 0 and 60000 ms')
      await this.mutation('physics.step', { dtMs })
    })
  }
  observe(): Promise<PhysicsObservation> {
    return this.enqueue(async () =>
      parseObservation(this.requireScene(), await this.request('physics.observe', {})),
    )
  }
  snapshot(): Promise<PhysicsState> {
    return this.enqueue(async () =>
      parseState(this.requireScene(), await this.request('physics.snapshot', {})),
    )
  }
  restore(state: PhysicsState): Promise<void> {
    return this.enqueue(async () => {
      await this.mutation('physics.restore', { state: parseState(this.requireScene(), state) })
    })
  }
  dispose(): Promise<void> {
    if (this.disposal) return this.disposal
    this.disposed = true
    const result = this.pending.then(async () => {
      this.scene = undefined
      await this.mutation('physics.dispose', {})
    })
    this.pending = result.then(
      () => undefined,
      () => undefined,
    )
    this.disposal = result
    return result
  }
}
