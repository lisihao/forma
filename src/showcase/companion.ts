import type { HabitatStage } from '../habitat/stage'
import { motionIntent } from '../motion/contracts'
import { motionContext } from '../motion/scope'
import type { cameraDirector, Surface } from './camera'

// Buttons use the same live seats and motion tools as the studio. No
// pre-recorded animation or demo-specific world coordinates are needed.
export function nextSeat({ from }: Surface) {
  return motionContext()
    ?.seats.slice()
    .sort((a, b) => {
      const dist = (p: number[]) => Math.hypot(p[0] - from.x, p[2] - from.z)
      return dist(a.origin) - dist(b.origin)
    })[0]
}

export async function perform(
  stage: HabitatStage,
  camera: ReturnType<typeof cameraDirector>,
  surface: Surface,
  name: string,
  data: unknown,
  signal: AbortSignal,
  watch?: (director: import('../habitat/motion-director').MotionDirector) => void,
) {
  const director = await stage.motionRoom()
  signal.throwIfAborted()
  if (!director) throw Error('当前伴侣不支持这个动作。')
  const op = name.slice('motion.'.length)
  const fields = data as Record<string, unknown>
  const seat = director.seats.find((s) => s.d.ref.objectId === fields.seat)
  const id = crypto.randomUUID()
  const request = motionIntent.parse({
    v: 1,
    id,
    actorId: 'aiCompanion',
    op,
    ...(op === 'sit' ? { seat: seat?.d.ref, style: 'composed' } : fields),
  })
  const stop = () => {
    if (director.pending === id) director.interrupt()
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    const result = await director.submit(
      request,
      op === 'sit' && fields.pose
        ? {
            pose: fields.pose as import('../motion/contracts').Pose,
            hands: fields.hands as import('../motion/contracts').HandMode,
          }
        : undefined,
    )
    watch?.(director)
    if (result.reason === 'unreachable') throw Error('通道被挡住了。请先移开障碍物。')
    signal.throwIfAborted()
    if (result.reason) throw Error('动作未执行。请等伴侣停稳后再试。')
    const follow = op === 'clip' || watch ? undefined : camera.track()
    while (director.pending === id) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      signal.throwIfAborted()
      watch?.(director)
      const f = director.frame
      if (f && f.requestId === id) follow?.(f)
    }
    const receipt = director.events.findLast((e) => e.id === id)
    if (receipt?.reason === 'unreachable') throw Error('通道被挡住了。已停在原地。')
    if (!receipt || !['settled', 'completed'].includes(receipt.event)) throw Error('动作已中断。')
    // Project subsequent shots and hand-drawn spells at the new position.
    const origin = stage.workSurface()?.from
    if (origin) surface.from.copy(origin)
    return receipt
  } finally {
    signal.removeEventListener('abort', stop)
  }
}
