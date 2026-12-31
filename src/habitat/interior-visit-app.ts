import { assemblySchema, type AssemblyConfig } from '../composer/assembly'
import { ObjectAppController, type ObjectAppSnapshot } from '../composer/object-app'
import type { InteriorPose } from './navigation'

type VisitState = { objectId: string; config: AssemblyConfig; pose: InteriorPose | null }
type Host = {
  current(id: string): AssemblyConfig | undefined
  enter(config: AssemblyConfig, pose?: InteriorPose): boolean
  exit(): void
  pose(): InteriorPose | undefined
}

/** Owns the C1 transitions and a single ephemeral, session-only save. */
export function createInteriorVisitApp(host: Host) {
  let state: VisitState | undefined
  let saved: ObjectAppSnapshot | undefined
  function checked(input: unknown): VisitState {
    if (!input || typeof input !== 'object') throw Error('室内记录无效。')
    const data = input as VisitState
    const config = assemblySchema.parse(data.config)
    const current = typeof data.objectId === 'string' && host.current(data.objectId)
    if (!current || JSON.stringify(current) !== JSON.stringify(config))
      throw Error('模型已更改，不能恢复旧记录。')
    return { objectId: data.objectId, config, pose: data.pose ?? null }
  }
  function enter(input: unknown) {
    const next = checked(input)
    if (!host.enter(next.config, next.pose ?? undefined))
      throw Error('当前模型没有可进入的室内空间，或记录位置已失效。')
    state = next
  }
  const controller = new ObjectAppController((id) =>
    id === 'interior-visit'
      ? {
          enter,
          pause: () => host.exit(),
          resume: enter,
          exit: () => host.exit(),
          save() {
            if (!state) throw Error('当前没有室内记录。')
            const current = checked(state)
            const pose = host.pose()
            if (!pose) throw Error('当前室内视角不可用。')
            state = { ...current, pose }
            return state
          },
        }
      : undefined,
  )
  return {
    get phase() {
      return controller.phase
    },
    get hasSaved() {
      return !!saved
    },
    open(objectId: string, config: AssemblyConfig) {
      controller.open({
        version: 1,
        appId: 'interior-visit',
        objectId,
        controller: 'userAvatar',
        state: { objectId, config, pose: null },
      })
    },
    pause() {
      controller.pause()
    },
    resume() {
      controller.resume()
    },
    close() {
      if (controller.phase !== 'closed') controller.close()
      state = undefined
    },
    save() {
      saved = controller.save()
      return structuredClone(saved)
    },
    reopen(record?: unknown) {
      const candidate = record === undefined ? saved : record
      if (!candidate || typeof candidate !== 'object') throw Error('还没有保存室内记录。')
      const row = candidate as ObjectAppSnapshot
      const next = checked(row.state)
      if (row.appId !== 'interior-visit' || row.objectId !== next.objectId)
        throw Error('室内记录与物件不匹配。')
      controller.restore(candidate)
    },
    clearSaved() {
      saved = undefined
    },
  }
}
