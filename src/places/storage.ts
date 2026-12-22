import { type World, type PlaceSpec } from './blueprint'
import { compilePlace } from './place'

/** The host chooses whether to opt in and which local namespace it owns.
 * Only a validated world is persisted. Never persist conversations or prompts. */
export class Shelf {
  private key?: string
  private recent = new Map<string, World>()
  private unknown: unknown[] = []
  private compile: (value: unknown) => World
  problem?: string
  constructor(namespace?: string, compile: (value: unknown) => World = compilePlace) {
    this.compile = compile
    if (!namespace) return
    if (!/^[a-zA-Z0-9_-]{1,40}$/.test(namespace)) throw Error('存档名称格式无效')
    this.key = 'forma:places:1:' + namespace
    try {
      const data = localStorage.getItem(this.key)
      if (!data) return
      if (data.length > 2_000_000) throw Error('存档过大')
      const record = JSON.parse(data)
      if (record?.version !== 1 || !Array.isArray(record.worlds) || record.worlds.length > 10)
        throw Error('未知的存档版本')
      for (const raw of record.worlds) {
        try {
          const w = this.compile(raw)
          this.recent.set(w.title, w)
        } catch {
          this.unknown.push(raw)
          this.problem = '部分存档无法识别，原条目已保留。'
        }
      }
    } catch {
      this.problem = '原有存档无法读取。为保留原件，本次只在内存中保存。'
      this.key = undefined
    }
  }
  get persistent() {
    return !!this.key
  }
  list() {
    return Array.from(this.recent.values()).reverse()
  }
  find(name: string) {
    return this.recent.get(name)
  }
  put(world: World) {
    this.recent.delete(world.title)
    this.recent.set(world.title, structuredClone(world))
    while (this.recent.size + this.unknown.length > 10 && this.recent.size > 1)
      this.recent.delete(this.recent.keys().next().value!)
    if (this.recent.size + this.unknown.length > 10) {
      this.problem = '存档已满，无法覆盖不识别的条目；本次更改只保存在内存中。'
      return
    }
    if (this.key)
      try {
        localStorage.setItem(
          this.key,
          JSON.stringify({ version: 1, worlds: [...this.unknown, ...this.recent.values()] }),
        )
      } catch {
        this.problem = '本次更改只保存在内存中。可以导出空间文件。'
        this.key = undefined
      }
  }
}
export function concise(w: World): PlaceSpec {
  const spec: PlaceSpec = structuredClone(w)
  if (!Object.keys(w.state).length) delete spec.state
  for (const i of spec.items) {
    if (i.yaw === 0) delete i.yaw
    if (i.surface === 'bench') delete i.surface
    if (i.stored === false) delete i.stored
    if (i.loaned === false) delete i.loaned
  }
  return spec
}
