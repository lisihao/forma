import { homeConfig, homeSchema } from '../../plugins/world-co-built-home/config'
import type { HabitatSpec } from '../composer/habitat'
import { editHabitat } from '../composer/habitat-session'
import type { StudioSession } from '../composer/studio'
import { compileSkill, type CompiledSkill, type SkillOptions } from './schema'

function editLibrary(spec: HabitatSpec, update: (items: CompiledSkill[]) => void) {
  if (spec.automation) {
    update(spec.automation.skills.items)
    return
  }
  const widget = spec.widgets?.find((w) => w.id === 'home_console' && w.type === 'home-console')
  const config = homeConfig(spec)
  if (!widget || !config) throw Error('当前世界没有书房')
  const items = config.skills?.items ?? []
  update(items)
  if (items.length) config.skills = { version: 1, items }
  else delete config.skills
  widget.config = homeSchema.parse(config)
}

/** Used both on an accepted plan and inside the planner's detached first-use grant preview. */
export function addSkill(spec: HabitatSpec, revision: number, plan: unknown, options: SkillOptions) {
  let saved!: CompiledSkill
  editLibrary(spec, (items) => {
    let n = revision + 1
    while (items.some((s) => s.id === 'skill_' + n)) n++
    saved = compileSkill('skill_' + n, plan, options)
    items.push(saved)
  })
  return saved
}

export function saveSkill(session: StudioSession, plan: unknown, options: SkillOptions = {}) {
  let saved!: CompiledSkill
  editHabitat(session, (spec) => {
    saved = addSkill(spec, session.revision, plan, options)
  })
  return saved
}

function changeSkill(session: StudioSession, id: string, operation: 'toggle' | 'delete') {
  editHabitat(session, (spec) =>
    editLibrary(spec, (items) => {
      const index = items.findIndex((s) => s.id === id)
      if (index < 0) throw Error('未找到已保存的技能')
      if (operation === 'delete') items.splice(index, 1)
      else items[index].enabled = !items[index].enabled
    }),
  )
}
export const toggleSkill = (session: StudioSession, id: string) => changeSkill(session, id, 'toggle')
export const deleteSkill = (session: StudioSession, id: string) => changeSkill(session, id, 'delete')
