import { initialTileSettings } from './kernel'
import { parameters, type Matter } from './kernel'
import { synthesize, type Bake, type Finish, type Settings } from './worker'

type Consumer = { material: Matter; apply(value: Finish): () => void; release?: () => void }
type Phase =
  | { phase: 'disabled' | 'idle' | 'ready' }
  | { phase: 'loading'; owner: AbortController }
  | { phase: 'error'; message: string }

/** A material belongs to the host that created it. The plugin only owns the
 * temporary finish. Views, widgets and both portals can share the same bake. */
export class MaterialLibrary {
  private readonly consumers = new Set<Consumer>()
  private readonly listeners = new Set<() => void>()
  private readonly tiles = new Map<Matter, Finish>()
  private readonly bake: Bake
  private settings: Settings = { ...initialTileSettings }
  private state: Phase = { phase: 'disabled' }
  constructor(bake: Bake = synthesize) {
    this.bake = bake
  }
  diagnostics() {
    return {
      ...this.settings,
      phase: this.state.phase,
      error: this.state.phase === 'error' ? this.state.message : undefined,
      materials: Array.from(this.tiles.values(), ({ material, ms, seed, size }) => ({
        material,
        ms,
        seed,
        size,
      })),
    }
  }
  watch(listener: () => void) {
    this.listeners.add(listener)
    listener()
    return () => this.listeners.delete(listener)
  }
  private change(next: Phase) {
    const was = this.state
    this.state = next
    if (was.phase === 'loading') was.owner.abort()
    for (const notify of this.listeners) notify()
  }
  private restore(c: Consumer) {
    const release = c.release
    c.release = undefined
    release?.()
  }
  enable() {
    if (this.state.phase !== 'disabled') throw Error('Matsynth is already enabled')
    this.change({ phase: 'idle' })
    this.refresh()
    return () => {
      this.change({ phase: 'disabled' })
      for (const consumer of this.consumers) this.restore(consumer)
      this.tiles.clear()
    }
  }
  configure(settings: Settings) {
    parameters({ material: 'pine', ...settings })
    if (this.state.phase === 'disabled') return
    this.settings = { ...settings }
    this.refresh()
  }
  bind(material: Matter, apply: Consumer['apply']) {
    const consumer: Consumer = { material, apply }
    this.consumers.add(consumer)
    const tile = this.tiles.get(material)
    if (tile) {
      try {
        consumer.release = apply(tile)
      } catch (error) {
        this.consumers.delete(consumer)
        throw error
      }
    }
    if (!tile && this.state.phase !== 'loading') this.refresh()
    return () => {
      if (!this.consumers.delete(consumer)) return
      this.restore(consumer)
      if (![...this.consumers].some((c) => c.material === material)) this.tiles.delete(material)
      if (!this.consumers.size || this.state.phase !== 'loading') this.refresh()
    }
  }
  private refresh() {
    if (this.state.phase === 'disabled') return
    if (!this.consumers.size) {
      this.change({ phase: 'idle' })
      return
    }
    const owner = new AbortController()
    this.change({ phase: 'loading', owner })
    // Collect all synchronous mounts into one batch. Stale completions never
    // publish textures into a new setting, replacement surface or later mount.
    queueMicrotask(() => void this.run(owner))
  }
  private async run(owner: AbortController) {
    const { signal } = owner
    const { seed, size } = this.settings
    try {
      while (!signal.aborted) {
        const needed = new Set([...this.consumers].map((c) => c.material))
        const pending = [...needed].filter((name) => {
          const tile = this.tiles.get(name)
          return !tile || tile.seed !== seed || tile.size !== size
        })
        if (!pending.length) {
          this.change({ phase: 'ready' })
          return
        }
        const results = await this.bake(pending, { seed, size }, signal)
        if (signal.aborted) return
        if (
          results.length !== pending.length ||
          results.some((r, i) => r.material !== pending[i] || r.size !== size || r.seed !== seed)
        )
          throw Error('Matsynth 返回的材质与请求不符')
        for (const tile of results) {
          const active = [...this.consumers].filter((c) => c.material === tile.material)
          if (!active.length) continue
          this.tiles.set(tile.material, tile)
          for (const c of active) {
            this.restore(c)
            c.release = c.apply(tile)
          }
        }
      }
    } catch (error) {
      if (!signal.aborted) {
        for (const c of this.consumers) this.restore(c)
        this.tiles.clear()
        this.change({ phase: 'error', message: error instanceof Error ? error.message : String(error) })
      }
    }
  }
}

// Shared only by cooperating plugins in this player. No work starts in Node,
// or in a world with no consumers. Unmounted bindings are removed immediately.
export const finishes = new MaterialLibrary()
