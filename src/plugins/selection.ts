/** Resolve only registered contribution ids. Resource URLs and source code cannot
 * be selected by untrusted blueprints. Assets with nested bindings use the full
 * registry until resolved, as do general editor sessions. */
export type ExtensionEntry = { id: string; ports: string[]; requires: string[] }
type Linked = {
  world: { skin: string; character: { actor?: string; name: string }; camera?: string }
  physics?: unknown
  objects: readonly { kind: string; type?: string }[]
}
export function requestedEntries<E extends ExtensionEntry>(entries: E[], input?: Linked) {
  if (!input || input.objects.some((o) => o.kind !== 'widget')) return entries
  const { world, objects } = input
  const needed = new Set([
    'worlds:' + world.skin,
    'actors:' + (world.character.actor ?? 'lin'),
    'lenses:' + world.camera,
  ])
  if (input.physics)
    for (const e of entries) for (const p of e.ports) if (p.startsWith('physics:')) needed.add(p)
  for (const o of objects) if (o.type) needed.add('widgets:' + o.type)
  return dependencyClosure(entries, needed)
}

export function dependencyClosure<E extends ExtensionEntry>(entries: E[], request: Iterable<string>) {
  const needed = new Set(request)
  for (let size = 0; size !== needed.size;) {
    size = needed.size
    for (const e of entries)
      if (e.ports.some((p) => needed.has(p))) for (const port of e.requires) needed.add(port)
  }
  return entries.filter((e) => e.ports.some((p) => needed.has(p)))
}
