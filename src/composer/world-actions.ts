import { findSeat, standingSpot, walk } from '../spatial/approach'
import type { ApplicationView } from './studio'
import type { ProjectAction } from './application'
import { parseTool } from '../spatial/program'
import { customUnits } from '../spatial/space-contract'
import { checkReadout, splitExamples } from '../spatial/readout-proof'

/** Resolve a goal against the same geometry used by the motion controller.
 * A failed path is never stored as a successful seating or walk. */
export function characterGoal(
  app: ApplicationView,
  id: string,
  goal: { sit: string } | { x: number; z: number },
): ProjectAction {
  const actor = app.characters.find((c) => c.id === id)
  if (!actor) throw Error('人物不存在')
  const scene = app.view(),
    actors = scene.rows.map((r) => r.actor)
  const from = actor.livePose
  if ('sit' in goal) {
    if (!actor.canSit) throw Error('当前人物无法试坐')
    const row = scene.rows.find((row) => row.id === goal.sit)
    const seat = row && findSeat(scene.room, actors, from, row.actor.owner)
    if (!seat) throw Error('座位缺少支撑或无法走近，请先归位坐垫并留出空地')
    return {
      op: 'moveCharacter',
      characterId: id,
      pose: { ...seat.front, yaw: seat.yaw },
      sittingOn: goal.sit,
    }
  }
  const spot = standingSpot(scene.room, actors, goal)
  if (!spot || walk(scene.room, actors, from, spot).kind !== 'path') throw Error('这里没有可走到的空地')
  return {
    op: 'moveCharacter',
    characterId: id,
    pose: { x: spot.x, z: spot.z, yaw: actor.pose.yaw },
    sittingOn: null,
  }
}

export function compileWorldTool(app: ApplicationView, request: string, draft: unknown) {
  if (app.project.kind !== 'script') throw Error('请先打开一个可交互空间')
  const { check } = splitExamples(request)
  const original = parseTool(draft, customUnits(app.definition))
  const proof = check ? checkReadout(original, check) : undefined
  return { tool: proof?.tool ?? original, proof }
}
