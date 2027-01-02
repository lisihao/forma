import { selectLocal, type Decision } from '../studio-apps/bridge'
import { motionContext } from './scope'
import { selectGait, type Gait } from './gait'
// The model chooses a destination. An omitted style is never an invitation
// to guess a different clip. Only explicit style requests override the rig.
export function plannedGait(request: string, available?: readonly Gait[]) {
  const style = /风格化步态|合成步态|\bstyled\b|Mesh2Motion/i.test(request)
    ? 'styled'
    : /真人动捕|动捕步态|\bcaptured\b|ACCAD/i.test(request)
      ? 'captured'
      : undefined
  const gait = selectGait(available, style)
  if (!gait) throw Error('当前角色不支持这套步态。')
  return gait
}
const options = {
  并膝正坐: 'closed',
  双膝向左侧坐: 'sideL',
  双膝向右侧坐: 'sideR',
  左脚交踝: 'anklesL',
  右脚交踝: 'anklesR',
  '跷左腿，左腿在上': 'crossL',
  '跷右腿，右腿在上': 'crossR',
} as const
const hand = { 双手叠放在膝上: 'stack', 双手分开放: 'separate', 双手自由: 'free' } as const
const cues = { 说话并点头: 'talk', 轻轻点头: 'nod', 倾听: 'listen', 挥手打招呼: 'greet' } as const
export async function planMotion(
  tool: string,
  request: string,
  turns: Decision[],
  signal: AbortSignal,
) {
  const context = motionContext()
  if (!context) throw Error('当前角色尚未提供仪态能力。')
  if (['motion.swap', 'motion.stand', 'motion.cancel'].includes(tool)) return {}
  const choose = (key: string, guide: string, list: string[]) => ({ key, guide, choices: list })
  const seats = context.seats,
    where = seats.map((s) => s.title)
  const fields =
    tool === 'motion.gesture'
      ? [choose('gesture', '用户希望的动作', Object.keys(cues))]
      : tool === 'motion.walk'
        ? [choose('seat', '到哪一件家具前', where)]
        : [
            ...(tool === 'motion.sit' && seats.length > 1
              ? [choose('seat', '选择用户要求的实际座椅', where)]
              : []),
            choose('pose', '哪一条腿在上？未提要求时并膝正坐', Object.keys(options)),
            choose('hands', '用户希望双手怎么放，未指明时分开放', Object.keys(hand)),
          ]
  const a = await selectLocal(
    '只选用户实际要求的身体动作与左右侧。左、右以人物自身为准。',
    request,
    fields,
    turns,
    signal,
  )
  if (tool === 'motion.gesture') return { gesture: cues[a.gesture as keyof typeof cues] }
  const seat = seats.find((s) => s.title === a.seat) ?? seats[0]
  if (tool === 'motion.walk')
    return { targetId: seat.ref.objectId, gait: plannedGait(request, context.gaits) }
  return {
    ...(tool === 'motion.sit' && { seat: seat.ref.objectId }),
    pose: options[a.pose as keyof typeof options],
    hands: hand[a.hands as keyof typeof hand],
  }
}
