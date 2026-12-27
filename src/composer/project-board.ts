import { z } from 'zod'
import type { HabitatSpec } from './habitat'

const id = z.string().regex(/^[a-z][a-z0-9_]{0,21}$/)
export const projectBoard = z.strictObject({
  source: id,
  signal: id,
  cups: z
    .array(id)
    .min(1)
    .max(12)
    .refine((a) => new Set(a).size === a.length, '项目杯不可重复'),
})
export const projectRisk = z.enum(['late', 'blocked'])
export const riskLabel = { late: '延期', blocked: '阻塞' }

// The task rows are the only editable progress. A cup is a projection, never a
// second counter. A project with two risky tasks still lights one warning.
export function projectsOf({ board, tasks, widgets }: HabitatSpec) {
  return board?.cups.map((id) => {
    const items = tasks.filter((t) => t.project === id)
    const pending = items.filter((t) => !t.done)
    const completed = items.length - pending.length
    const atRisk = pending.filter((t) => t.risk)
    return {
      id,
      title: widgets?.find((w) => w.id === id)?.title ?? id,
      items,
      completed,
      progress: items.length ? completed / items.length : 0,
      atRisk,
      next: atRisk[0] ?? pending[0],
    }
  })
}
export type ProjectRow = NonNullable<ReturnType<typeof projectsOf>>[number]

export function projectReadings(projects: ProjectRow[]) {
  return {
    project_count: projects.length,
    project_finished: projects.filter((p) => p.progress === 1).length,
    project_risks: projects.filter((p) => p.atRisk.length).length,
  }
}

/** Materialize only on a freshly parsed copy, including offline recompile. */
export function projectLevels(spec: HabitatSpec) {
  const { board, tasks, ecs, widgets } = spec
  if (!board) {
    if (tasks.some((t) => t.project || t.risk)) throw Error('项目任务需要指定项目看板')
    return
  }
  const source = ecs?.find((e) => e.id === board.source)?.transfer
  if (!source || source.when || !widgets?.some((w) => w.id === board.signal))
    throw Error('请指定手动传递物件和项目告警灯')
  if (tasks.some((t) => !t.project || !board.cups.includes(t.project)))
    throw Error('每项任务都需要关联一个项目杯')
  for (const project of projectsOf(spec)!) {
    const cup = ecs?.find((e) => e.id === project.id)
    if (
      !cup?.container ||
      !cup.tags?.includes(source.targetTag) ||
      project.id === board.source ||
      project.id === board.signal
    )
      throw Error('项目杯与传递物件不匹配 ' + project.id)
    cup.container.level = cup.container.capacity * project.progress
  }
}

export function projectLine(projects: ProjectRow[]) {
  const pending = projects.reduce((n, p) => n + p.items.length - p.completed, 0)
  const risky = projects.filter((p) => p.atRisk.length)
  if (risky.length)
    return (
      '待办 ' +
      pending +
      ' 项。' +
      risky.map((p) => p.title + riskLabel[p.atRisk[0].risk!]).join('，') +
      '。点红灯定位。'
    )
  return projects.every((p) => p.progress === 1)
    ? '所有项目都已完成，风险已清零。'
    : '待办 ' + pending + ' 项，当前没有风险。点杯子查看任务。'
}
