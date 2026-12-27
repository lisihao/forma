/** Forma Micro-ECS. Rows are immutable during observation. Systems are the
 * only writers during dispatch/step, and a failed pass publishes no changes. */
export type Entity<C> = Readonly<{ id: string } & Partial<C>>
export type Action = { type: string; id: string; value?: unknown }
type Key<C> = keyof C & string
type Query<C> = <K extends Key<C>>(...keys: K[]) => (Entity<C> & Required<Pick<C, K>>)[]
export type System<C> = (
  world: {
    query: Query<C>
    set<K extends Key<C>>(id: string, key: K, value: C[K] | undefined): void
  },
  action: Action | undefined,
  dtMs: number,
) => void

// JSON round-trips must not erase undefined, accessors, infinities, holes or
// prototypes. Do this at the boundary, never by serializing an entire frame.
function immutable<T>(input: T, depth = 0): T {
  if (
    input === null ||
    typeof input === 'string' ||
    typeof input === 'boolean' ||
    Number.isFinite(input)
  )
    return input
  if (typeof input !== 'object' || depth > 32) throw Error('Expected finite JSON')
  const array = Array.isArray(input)
  if (Object.getPrototypeOf(input) !== (array ? Array.prototype : Object.prototype))
    throw Error('Expected plain JSON')
  const copy: unknown[] | Record<string, unknown> = array ? [] : {}
  for (const key of Reflect.ownKeys(input)) {
    if (array && key === 'length') continue
    const d = Object.getOwnPropertyDescriptor(input, key)!
    if (
      typeof key !== 'string' ||
      !d.enumerable ||
      !('value' in d) ||
      ['__proto__', 'constructor', 'prototype'].includes(key) ||
      (array && String(copy.length) !== key)
    )
      throw Error('Invalid JSON property')
    const value = immutable(d.value, depth + 1)
    if (Array.isArray(copy)) copy.push(value)
    else copy[key] = value
  }
  if (array && copy.length !== input.length) throw Error('Sparse array')
  return Object.freeze(copy) as T
}

export class MicroECS<C extends object> {
  private rows = new Map<string, Entity<C>>()
  private components = new Map<string, (value: unknown) => boolean>()
  private systems = new Set<System<C>>()
  private dirty = new Map<string, Set<string>>()

  registerComponent<K extends Key<C>>(key: K, valid: (value: unknown) => boolean) {
    if (key === 'id' || !/^[a-z][a-zA-Z0-9_]*$/.test(key) || this.components.has(key))
      throw Error('Invalid or duplicate component: ' + key)
    this.components.set(key, valid)
    return this
  }
  registerSystem(system: System<C>) {
    this.systems.add(system)
    return () => this.systems.delete(system)
  }
  query<K extends Key<C>>(...keys: K[]) {
    return [...this.rows.values()].filter((row): row is Entity<C> & Required<Pick<C, K>> =>
      keys.every((key) => Object.hasOwn(row, key)),
    )
  }
  changed(id?: string, key?: Key<C>): boolean {
    if (id === undefined) return this.dirty.size > 0
    return key === undefined ? this.dirty.has(id) : !!this.dirty.get(id)?.has(key)
  }
  snapshot(): Entity<C>[] {
    return structuredClone(this.query())
  }
  restore(snapshot: readonly Entity<C>[]) {
    if (!Array.isArray(snapshot)) throw Error('Expected an entity array')
    const rows = new Map<string, Entity<C>>()
    for (const row of immutable(snapshot)) {
      if (!row || typeof row.id !== 'string' || !row.id || rows.has(row.id))
        throw Error('Missing or duplicate entity ID')
      for (const [key, value] of Object.entries(row)) {
        if (key !== 'id' && !this.components.get(key)?.(value)) throw Error('Invalid component: ' + key)
      }
      rows.set(row.id, row)
    }
    this.publish(rows)
    return this
  }
  dispatch(action: Action) {
    const input = immutable(action)
    if (
      !input ||
      typeof input.type !== 'string' ||
      !input.type ||
      typeof input.id !== 'string' ||
      !input.id
    )
      throw Error('Invalid action')
    return this.run(input, 0)
  }
  step(dtMs: number) {
    if (!Number.isFinite(dtMs) || dtMs < 0) throw Error('Invalid timestep')
    return this.run(undefined, dtMs)
  }
  private publish(
    rows: Map<string, Entity<C>>,
    touched = new Set([...this.rows.keys(), ...rows.keys()]),
  ) {
    this.dirty.clear()
    for (const id of touched) {
      const from = this.rows.get(id),
        to = rows.get(id)
      const changed = new Set<string>()
      for (const key of new Set([...Object.keys(from ?? {}), ...Object.keys(to ?? {})])) {
        const a = from?.[key as Key<C>],
          b = to?.[key as Key<C>]
        if (a !== b && JSON.stringify(a) !== JSON.stringify(b)) changed.add(key)
      }
      if (changed.size) this.dirty.set(id, changed)
    }
    this.rows = rows
    return this.changed()
  }
  private run(action: Action | undefined, dtMs: number) {
    const rows = new Map(this.rows)
    const touched = new Set<string>()
    let open = true
    const query: Query<C> = <K extends Key<C>>(...keys: K[]) =>
      [...rows.values()].filter((row): row is Entity<C> & Required<Pick<C, K>> =>
        keys.every((key) => Object.hasOwn(row, key)),
      )
    const set = <K extends Key<C>>(id: string, key: K, value: C[K] | undefined) => {
      if (!open) throw Error('System pass has ended')
      const old = rows.get(id)
      const validate = this.components.get(key)
      if (!old || !validate) throw Error('Unknown entity or component')
      const next = { ...old }
      if (value === undefined) delete next[key]
      else {
        const copy = immutable(value)
        if (!validate(copy)) throw Error('Invalid component: ' + key)
        Object.assign(next, { [key]: copy })
      }
      rows.set(id, Object.freeze(next))
      touched.add(id)
    }
    try {
      for (const system of this.systems) system({ query, set }, action, dtMs)
    } finally {
      open = false
    }
    return this.publish(rows, touched)
  }
}
