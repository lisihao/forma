import { openScript, type SceneScript } from './script'
import { solids, type Change, type Layout } from './space-contract'
import { Workspace } from './workspace'

export type AssetBinding = {
  digest: string
  parts: { key: string; proxy: SceneScript['definition']['catalogue'][number]['parts'][number] }[]
}
type Bindings = Record<string, AssetBinding>
type Snapshot = {
  format: 'forma.assets/1'
  script: SceneScript
  bindings: Bindings
  save: ReturnType<Workspace['save']>
}
export type AssetPreview = Readonly<{
  article: string
  digest: string
  revision: number
  bindings: Bindings
  state: Workspace['state']
}>
type Entry = { script: SceneScript; bindings: Bindings; save: ReturnType<Workspace['save']> }
const clone = <T>(value: T): T => structuredClone(value)
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_k, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  )
function exact(value: unknown, keys: string[]) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    canonical(Object.keys(value).sort()) !== canonical(keys.slice().sort())
  )
    throw Error('资源格式无效')
}
function validateBindings(script: SceneScript, bindings: Bindings) {
  if (!bindings || typeof bindings !== 'object' || Array.isArray(bindings)) throw Error('资源绑定无效')
  const articles = script.definition.catalogue.map((a) => a.key)
  if (
    new Set(articles).size !== articles.length ||
    canonical(Object.keys(bindings).sort()) !== canonical(articles.slice().sort())
  )
    throw Error('资源商品标识不匹配')
  for (const article of articles) {
    const b = bindings[article]
    exact(b, ['digest', 'parts'])
    if (
      typeof b.digest !== 'string' ||
      !b.digest.trim() ||
      b.digest.length > 4096 ||
      !Array.isArray(b.parts) ||
      !b.parts.length ||
      b.parts.length > 220
    )
      throw Error('资源版本无效')
    const keys = new Set<string>()
    for (const part of b.parts) {
      exact(part, ['key', 'proxy'])
      if (
        typeof part.key !== 'string' ||
        !part.key.trim() ||
        part.key.length > 4096 ||
        keys.has(part.key)
      )
        throw Error('部件键无效或重复')
      keys.add(part.key)
    }
  }
}
function bound(script: SceneScript, bindings: Bindings): SceneScript {
  validateBindings(script, bindings)
  return {
    ...clone(script),
    definition: {
      ...clone(script.definition),
      catalogue: script.definition.catalogue.map((a) => ({
        ...clone(a),
        parts: bindings[a.key].parts.map((p) => clone(p.proxy)),
      })),
    },
  }
}
function base(entry: Entry) {
  return openScript({ ...bound(entry.script, entry.bindings), changes: [] })
}
function workspace(entry: Entry) {
  return new Workspace(base(entry).definition, clone(entry.save))
}
function proxySignature(binding: AssetBinding) {
  // Normalize optional proxy defaults before checking identity compatibility.
  const pieces = solids(binding.parts.map((p) => p.proxy)).pieces
  return Object.fromEntries(binding.parts.map((p, i) => [p.key, pieces[i]]))
}
function remap(layout: Layout, article: string, oldBinding: AssetBinding, nextBinding: AssetBinding) {
  const byId = new Map(layout.objects.map((o) => [o.id, o.key]))
  const indices = new Map(nextBinding.parts.map((p, i) => [p.key, i]))
  for (const part of layout.parts)
    if (byId.get(part.id) === article) {
      const key = oldBinding.parts[part.index]?.key
      const index = key === undefined ? undefined : indices.get(key)
      if (index === undefined) throw Error('已使用部件无法映射')
      part.index = index
    }
}
/** A session is the sole writer. `workspace` is an isolated read/projection copy. */
export class AssetSession {
  private current: Entry
  private past: Entry[] = []
  private future: Entry[] = []
  private epoch = 0
  private request = 0
  private previews = new WeakMap<AssetPreview, { entry: Entry; epoch: number; request: number }>()
  private digests = new Map<string, string>()
  constructor(script: SceneScript, bindings: Bindings) {
    const source = clone(script),
      resources = clone(bindings)
    const w = openScript(bound(source, resources))
    this.current = { script: { ...source, changes: [] }, bindings: resources, save: w.save() }
    this.checkDigests(resources)
    this.rememberDigests(resources)
  }
  private checkDigests(bindings: Bindings) {
    const seen = new Map(this.digests)
    for (const b of Object.values(bindings)) {
      const value = canonical(b.parts)
      if (seen.has(b.digest) && seen.get(b.digest) !== value) throw Error('相同摘要对应不同资源')
      seen.set(b.digest, value)
    }
  }
  private rememberDigests(bindings: Bindings) {
    for (const b of Object.values(bindings)) this.digests.set(b.digest, canonical(b.parts))
  }
  get workspace() {
    return workspace(this.current)
  }
  get bindings() {
    return clone(this.current.bindings)
  }
  get revision() {
    return this.epoch
  }
  get canUndo() {
    return this.past.length > 0
  }
  get canRedo() {
    return this.future.length > 0
  }
  private change(entry: Entry) {
    this.past.push(this.current)
    if (this.past.length > 64) this.past.shift()
    this.current = entry
    this.future = []
    this.invalidate()
  }
  private invalidate() {
    this.epoch++
    this.request++
    this.previews = new WeakMap()
  }
  apply(change: Change) {
    const w = this.workspace
    w.apply(clone(change))
    const next = { ...this.current, save: w.save() }
    if (canonical(next.save) !== canonical(this.current.save)) this.change(next)
    else this.invalidate()
    return this.workspace.state
  }
  async prepare(article: string, pending: Promise<AssetBinding>): Promise<AssetPreview> {
    if (!Object.hasOwn(this.current.bindings, article)) throw Error('未知商品')
    const epoch = this.epoch,
      request = ++this.request
    const incoming = clone(await pending)
    if (epoch !== this.epoch || request !== this.request) throw Error('资源预览已过期')
    const old = this.current.bindings[article]
    const bindings = clone(this.current.bindings)
    bindings[article] = incoming
    validateBindings(this.current.script, bindings)
    this.checkDigests(bindings)
    if (canonical(proxySignature(old)) !== canonical(proxySignature(incoming)))
      throw Error('部件身份或规格不兼容')
    const save = clone(this.current.save)
    remap(save.world.layout, article, old, incoming)
    for (const tool of save.world.tools)
      for (const layout of tool.memory) remap(layout, article, old, incoming)
    const entry = { script: clone(this.current.script), bindings, save }
    // Workspace validates the complete transformed save under the new definition.
    const w = base(entry)
    save.dependencies = w.save().dependencies
    const verified = workspace(entry)
    const preview: AssetPreview = Object.freeze({
      article,
      digest: incoming.digest,
      revision: epoch,
      bindings: clone(bindings),
      state: clone(verified.state),
    })
    this.previews.set(preview, { entry: clone(entry), epoch, request })
    return preview
  }
  /** A validated, isolated read-only projection source for a still-current preview. */
  previewWorkspace(preview: AssetPreview) {
    const pending = this.previews.get(preview)
    if (!pending || pending.epoch !== this.epoch || pending.request !== this.request)
      throw Error('资源预览已过期')
    return workspace(pending.entry)
  }
  commit(preview: AssetPreview) {
    const pending = this.previews.get(preview)
    if (!pending || pending.epoch !== this.epoch || pending.request !== this.request)
      throw Error('资源预览已过期')
    this.checkDigests(pending.entry.bindings)
    workspace(pending.entry)
    this.rememberDigests(pending.entry.bindings)
    this.change(pending.entry)
    return this.workspace.state
  }
  undo() {
    return this.step(this.past, this.future)
  }
  redo() {
    return this.step(this.future, this.past)
  }
  private step(from: Entry[], to: Entry[]) {
    const previous = from.at(-1)
    const target = previous && clone(previous)
    if (!target) {
      this.invalidate()
      return false
    }
    target.save.sequence = Math.max(target.save.sequence, this.current.save.sequence)
    workspace(target)
    from.pop()
    to.push(this.current)
    this.current = target
    this.invalidate()
    return true
  }
  save(): Snapshot {
    return clone({ format: 'forma.assets/1', ...this.current })
  }
  static reopen(input: unknown) {
    exact(input, ['format', 'script', 'bindings', 'save'])
    const value = clone(input) as Snapshot
    if (
      value.format !== 'forma.assets/1' ||
      !value.script ||
      !Array.isArray(value.script.changes) ||
      value.script.changes.length
    )
      throw Error('不支持的资源存档版本')
    const session = new AssetSession(value.script, value.bindings)
    workspace({ script: value.script, bindings: value.bindings, save: value.save })
    session.current = { script: value.script, bindings: value.bindings, save: value.save }
    return session
  }
}
