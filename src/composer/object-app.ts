import { z } from 'zod'
import { assertPlainData } from '../modeling/plain-data'

/** A portable application state; the adapter owns presentation, not ownership. */
const snapshotSchema = z.strictObject({
  version: z.literal(1),
  appId: z.string().min(1).max(128),
  objectId: z.string().min(1).max(128),
  controller: z.enum(['userAvatar', 'aiCompanion']),
  state: z.unknown(),
})
export type ObjectAppSnapshot = z.infer<typeof snapshotSchema>
export type ObjectAppAdapter = {
  enter(state: unknown): void
  pause(): void
  resume(state: unknown): void
  exit(): void
  /** Read the current app's data without mutating the world. */
  save(): unknown
}
export type ObjectAppPhase = 'closed' | 'active' | 'paused'

function snapshot(value: unknown): ObjectAppSnapshot {
  assertPlainData(value)
  const result = snapshotSchema.parse(structuredClone(value))
  // A portable archive must survive JSON serialization without silent changes.
  const jsonData = (v: unknown): boolean =>
    v === null ||
    typeof v === 'string' ||
    typeof v === 'boolean' ||
    (typeof v === 'number' && Number.isFinite(v)) ||
    (Array.isArray(v)
      ? v.every(jsonData)
      : typeof v === 'object' && v !== null && Object.values(v).every(jsonData))
  const serialized = JSON.stringify(result)
  if (!jsonData(result) || serialized === undefined || serialized.length > 1_000_000)
    throw Error('应用存档状态无效')
  return result
}

/** One controller owns one physical presentation at a time. Adapters are supplied
 * by plugins; no scene or object-specific names live in this contract. */
export class ObjectAppController {
  private current?: ObjectAppSnapshot
  private status: ObjectAppPhase = 'closed'
  private resident = false
  private readonly resolve: (appId: string) => ObjectAppAdapter | undefined
  constructor(resolve: (appId: string) => ObjectAppAdapter | undefined) {
    this.resolve = resolve
  }
  get phase(): ObjectAppPhase {
    return this.status
  }
  get owner(): ObjectAppSnapshot['controller'] | undefined {
    return this.status === 'active' ? this.current?.controller : undefined
  }
  private adapter(appId: string) {
    const result = this.resolve(appId)
    if (!result) throw Error('未安装应用：' + appId)
    return result
  }
  open(input: ObjectAppSnapshot) {
    if (this.status !== 'closed') throw Error('请先交还当前应用')
    const next = snapshot(input)
    this.adapter(next.appId).enter(structuredClone(next.state))
    this.current = next
    this.resident = true
    this.status = 'active'
  }
  pause() {
    if (this.status !== 'active' || !this.current) throw Error('应用不在运行中')
    const adapter = this.adapter(this.current.appId)
    const state = adapter.save()
    const next = snapshot({ ...this.current, state })
    adapter.pause()
    this.current = next
    this.status = 'paused'
  }
  resume() {
    if (this.status !== 'paused' || !this.current) throw Error('应用未暂停')
    const adapter = this.adapter(this.current.appId)
    if (this.resident) adapter.resume(structuredClone(this.current.state))
    else adapter.enter(structuredClone(this.current.state))
    this.resident = true
    this.status = 'active'
  }
  close() {
    if (this.status === 'closed' || !this.current) throw Error('当前没有可交还的应用')
    if (this.resident) this.adapter(this.current.appId).exit()
    this.current = undefined
    this.resident = false
    this.status = 'closed'
  }
  save(): ObjectAppSnapshot {
    if (!this.current) throw Error('当前没有可保存的应用')
    const state =
      this.status === 'active' ? this.adapter(this.current.appId).save() : this.current.state
    return snapshot({ ...this.current, state })
  }
  /** Restore data without opening a view or claiming control; user explicitly resumes. */
  restore(value: unknown) {
    if (this.status !== 'closed') throw Error('请先交还当前应用')
    const next = snapshot(value)
    this.adapter(next.appId)
    this.current = next
    this.resident = false
    this.status = 'paused'
  }
}
