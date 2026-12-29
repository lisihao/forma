import { z } from 'zod'
import { homeConfig } from '../../plugins/world-co-built-home/config'
import {
  appearanceSchema,
  readLook,
  writeLook,
  type ActorAppearance,
  type ActorLook,
} from '../composer/appearance'
import type { HabitatSpec } from '../composer/habitat'
import { editHabitat } from '../composer/habitat-session'
import type { StudioSession } from '../composer/studio'
import type { ActorCustomizationCapabilities, ActorCustomizationDescriptor } from '../plugins/types'
import { libraryDatabase } from './companion-library'

export type LookRole = 'aiCompanion' | 'userAvatar'
type StoragePort = Pick<Storage, 'getItem' | 'setItem'>
const snapshot = appearanceSchema.omit({ version: true, adapterData: true })
const profile = z.strictObject({
  name: z.string().trim().min(1).max(40),
  look: snapshot.required({ profileId: true }),
})
const collection = z.strictObject({
  version: z.literal(1),
  role: z.enum(['aiCompanion', 'userAvatar']),
  items: z.array(profile).max(64),
  active: snapshot.optional(),
})
type Collection = z.infer<typeof collection>

export async function lookScope(portable: string, path?: string, payloads: string[] = []) {
  // The same path and JSON can be repacked with different actor resources.
  // Bound temporary allocations even for large local point-cloud archives.
  const fingerprints: string[][] = []
  const size = 4 * 1024 * 1024
  for (const text of payloads) {
    const parts: string[] = []
    for (let i = 0; i < text.length; i += size) {
      const bytes = new TextEncoder().encode(text.slice(i, i + size))
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
      parts.push(Array.from(digest, (x) => x.toString(16).padStart(2, '0')).join(''))
    }
    fingerprints.push(parts)
  }
  return (
    'forma.looks.v1/' +
    (await libraryDatabase(JSON.stringify([portable, fingerprints]), undefined, path))
  )
}

export function lookIdentity(spec: HabitatSpec) {
  const home = homeConfig(spec)
  return JSON.stringify([
    spec.meta.id,
    ...(home ? [home.userAvatar.id, home.aiCompanion.id] : [spec.character.name]),
  ])
}

/** One small, atomically replaced record per identity, role and adapter. The
 * gallery never enters the session, the DOM export template or the World IR. */
export class CompanionLooks {
  readonly key: string
  private data: Collection
  private storage?: StoragePort
  warning = ''

  constructor(
    scope: string,
    identity: string,
    actor: string,
    role: LookRole,
    storage?: StoragePort | null,
  ) {
    this.key = [scope, identity, actor, role].join('/')
    this.data = { version: 1, role, items: [] }
    try {
      if (storage === null) throw Error('当前离线文件无法隔离本机造型')
      this.storage = storage ?? globalThis.localStorage
      const raw = this.storage.getItem(this.key)
      if (raw === null) return
      const saved = collection.parse(JSON.parse(raw))
      if (saved.role !== role) throw Error('造型身份不符')
      this.data = saved
    } catch {
      // A corrupt or inaccessible record must not be overwritten on the next frame.
      this.storage = undefined
      this.warning = '本机造型库不可读。新造型仅在本次会话中保留。'
    }
  }

  get items() {
    return structuredClone(this.data.items)
  }
  get active() {
    return structuredClone(this.data.active)
  }

  private write(next: Collection) {
    const value = collection.parse(next)
    if (this.storage) {
      try {
        this.storage.setItem(this.key, JSON.stringify(value))
      } catch {
        throw Error('保存失败，请检查浏览器的本机存储权限和可用空间。')
      }
    }
    this.data = value
  }

  save(name: string, look: ActorLook) {
    name = name.trim()
    if (!name || name.length > 40) throw Error('请填写 1 至 40 个字的造型名称。')
    if (this.data.items.some((item) => item.name === name))
      throw Error('造型名称已存在，请换一个名称。')
    if (this.data.items.length >= 64) throw Error('造型库已满，请先移除一个造型。')
    const suffix = Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) =>
      x.toString(16).padStart(2, '0'),
    ).join('')
    const item = profile.parse({ name, look: { ...look, profileId: 'look-' + suffix } })
    this.write({ ...this.data, items: [...this.data.items, item] })
    return item
  }

  activate(look: ActorLook) {
    if (JSON.stringify(look) !== JSON.stringify(this.data.active))
      this.write({ ...this.data, active: look })
  }

  remove(id: string) {
    const items = this.data.items.filter((item) => item.look.profileId !== id)
    if (items.length === this.data.items.length) return
    const active = this.active
    if (active?.profileId === id) delete active.profileId
    this.write({ ...this.data, items, active })
  }
}

/** Restrict the editable surface to actual capabilities. An omitted descriptor
 * keeps the original actor picker, import, portrait and library controls. */
export function editableLook(
  descriptor?: ActorCustomizationDescriptor,
  mounted?: ActorCustomizationCapabilities | false,
) {
  const caps = descriptor?.capabilities
  if (!descriptor || !caps?.preview || mounted === false || mounted?.preview === false) return
  return {
    ...descriptor,
    morphGroups: caps.morphs && mounted?.morphs !== false ? (descriptor.morphGroups ?? []) : [],
    garmentSlots: caps.garments && mounted?.garments !== false ? (descriptor.garmentSlots ?? []) : [],
    colors: caps.colors && mounted?.colors !== false ? (descriptor.colors ?? []) : [],
    presets: caps.presets && mounted?.presets !== false ? (descriptor.presets ?? []) : [],
    palette: caps.colors && mounted?.colors !== false ? (descriptor.palette ?? []) : [],
  }
}

type Trial = { phase: 'preview' | 'original'; appearance: ActorAppearance }
/** A preview is relative to a single committed revision. There is no stream of
 * pending edits or delayed callbacks that could write after cancel or undo. */
export function fittingDraft(
  session: StudioSession,
  committed: ActorAppearance | undefined,
  preview: (value: ActorAppearance | undefined) => void,
  adapter?: string,
  local?: ActorLook,
) {
  const revision = session.revision
  const valid = () => session.revision === revision && session.status === 'idle'
  const restored = local && writeLook(committed, local, adapter)
  const base = restored ?? committed
  let trial: Trial | undefined
  const display = () => preview(trial?.phase === 'preview' ? trial.appearance : restored)
  return {
    session,
    valid,
    revision,
    get phase() {
      return trial?.phase ?? 'idle'
    },
    get look() {
      return readLook(trial?.phase === 'preview' ? trial.appearance : base, adapter)
    },
    display,
    change(look: ActorLook) {
      if (!valid()) return
      const appearance = writeLook(base, look, adapter)
      trial =
        JSON.stringify(readLook(base, adapter)) === JSON.stringify(readLook(appearance, adapter))
          ? undefined
          : { phase: 'preview', appearance }
      display()
    },
    compare(original: boolean) {
      if (!trial || !valid()) return
      trial.phase = original ? 'original' : 'preview'
      display()
    },
    cancel() {
      trial = undefined
      if (valid()) display()
    },
    apply() {
      if (!valid() || !trial || trial.phase !== 'preview') return false
      const { appearance } = trial
      editHabitat(session, (spec) => {
        spec.character.appearance = appearance
      })
      trial = undefined
      return true
    },
  }
}
