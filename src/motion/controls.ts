import { eligible, playablePacks } from './community'
import { el, button } from '../studio/controls'
import type { MotionDirector } from '../habitat/motion-director'
import type { HabitatStage } from '../habitat/stage'
import { motionIntent, type HandMode, type Pose, type Vec3 } from './contracts'

export function motionControls(
  director: MotionDirector,
  stage: HabitatStage,
  run: (tool: string, args: Record<string, unknown>) => Promise<void>,
  notify: (line: string) => void,
) {
  const seats = el('select')
  seats.id = 'motion-seat'
  seats.setAttribute('aria-label', '座位')
  for (const entry of director.seats) seats.add(new Option(entry.d.title, entry.d.ref.objectId))
  if (director.snapshot()) seats.value = director.snapshot()!.seat
  let view = 'full'
  const place = () => director.seats.find((c) => c.d.ref.objectId === seats.value)!
  const row = (...kids: HTMLElement[]) => {
    const r = el('div', undefined, 'apps-row')
    r.append(...kids)
    return r
  }
  const cmd = (id: string, label: string, work: () => unknown, primary = false) => {
    const b = button(label, work, undefined, primary ? 'primary' : '')
    b.id = 'motion-' + id
    return b
  }
  const send = (op: string, args: Record<string, unknown> = {}) => run('motion.' + op, args)
  const look = (v: string, f = director.frame) => {
    view = v
    const report = director.diagnostics().report
    const seat = f?.seat ?? place()?.sample('preview')
    if (!seat) return
    const [x, h, z] = seat.originWorldM,
      angle = Math.atan2(seat.front[0], seat.front[2])
    let at: Vec3 = [x, h + 0.28, z + 0.11],
      yaw = angle + 0.32,
      pitch = 0.12,
      zoom = 1.182
    if (f && !f.pose) {
      at = [f.root[0], 0.865 + f.root[1], f.root[2]]
      zoom = 1.11
    }
    if (v === 'side') {
      yaw = angle + 1.13
      zoom = 1.18
    }
    if (v === 'hands' && report) {
      const [a, b] = report.palms
      at = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]
      pitch = 0.51
      yaw = angle + 0.48
      zoom = 5.4
    }
    if (v === 'feet' && report) {
      const [a, b] = report.feet
      at = [(a[0] + b[0]) / 2, h * 0.41, (a[2] + b[2]) / 2 + 0.045]
      pitch = 0.11
      yaw = angle + 0.79
      zoom = 3.85
    }
    if (v === 'wide') {
      at = [x, 0.92, z + 1.5]
      yaw = angle + 1.02
      zoom = 0.78
      pitch = 0.15
    }
    stage.frameAt(at, yaw, pitch, zoom)
  }
  const pose = (id: Pose, label: string, hands: HandMode = 'separate') =>
    cmd(id, label, () => send('pose', { pose: id, hands }))
  const group = el('div', undefined, 'motion-controls')
  const subtitle = el('small', '落座后选坐姿。双手叠放时，可以交谈或换腿。')
  const extras = el('div', undefined, 'apps-row')
  const refreshPacks = () => {
    const seated = !!director.snapshot()?.pose
    const available = playablePacks()
    subtitle.textContent =
      seated && available.some((p) => p.mask === 'fullBody')
        ? '双手叠放时可以交谈或换腿，播放全身动作请先起身。'
        : '落座后选坐姿。双手叠放时，可以交谈或换腿。'
    const choices = available.filter((p) => eligible(p, seated))
    extras.hidden = !choices.length
    extras.replaceChildren(
      ...choices.map((p) => cmd('pack-' + p.id, p.title, () => run('motion-' + p.id + '.play', {}))),
    )
  }
  const draw = () =>
    group.replaceChildren(
      row(
        seats,
        cmd('walk', '走近', () => send('walk', { targetId: seats.value, gait: 'styled' })),
        cmd(
          'sit',
          '落座',
          () => send('sit', { seat: seats.value, pose: 'closed', hands: 'separate' }),
          true,
        ),
      ),
      subtitle,
      row(pose('closed', '并膝'), pose('sideL', '侧坐'), pose('anklesL', '交踝')),
      row(
        pose('crossL', '左腿叠手', 'stack'),
        pose('crossR', '右腿叠手', 'stack'),
        cmd('swap', '换腿', () => send('swap')),
      ),
      row(
        cmd('talk', '交谈', () => send('gesture', { gesture: 'talk' })),
        cmd('nod', '点头', () => send('gesture', { gesture: 'nod' })),
        cmd('stand', '起身', () => send('stand')),
        cmd('cancel', '停下', () => send('cancel')),
      ),
      extras,
      el('small', '查看角度'),
      row(
        ...['全景', '正面', '侧面', '手部', '鞋底'].map((label, i) => {
          const key = ['wide', 'full', 'side', 'hands', 'feet'][i]
          return cmd(key, label, () => look(key))
        }),
      ),
    )
  draw()
  refreshPacks()
  let lastSeat = !!director.snapshot()?.pose,
    reframeClip = false
  director.follow = (f) => {
    if (lastSeat !== !!director.snapshot()?.pose) {
      lastSeat = !lastSeat
      refreshPacks()
    }
    if (reframeClip && f?.layers.some((l) => l.id.startsWith('vrma:'))) {
      reframeClip = false
      const y = f.seat && f.pose ? f.seat.originWorldM[1] + 0.53 : f.root[1] + 1.27
      stage.frameAt([f.root[0], y, f.root[2]], f.yaw + 0.1, 0.06, 1.53)
    }
    if (!f || !['approach', 'align', 'descent', 'rise'].includes(f.phase)) return
    const entry = place()
    if (!entry) return
    const yaw = entry.d.yaw
    const t =
      f.phase === 'approach' ? f.u : f.phase === 'align' && f.root[2] > entry.d.origin[2] + 0.45 ? 0 : 1
    const sitting = f.phase === 'rise' || f.phase === 'descent' ? f.seated : 0
    const arc = 1.23 - 0.98 * t
    const at: Vec3 = [f.root[0], f.root[1] + 0.868 - 0.155 * sitting, f.root[2] - 0.19 * sitting]
    stage.frameAt(at, yaw + arc, 0.105, 1.09 + 0.09 * sitting)
  }
  async function effect(name: string, raw: unknown) {
    const op = name.split('.')[1],
      args = raw as { seat?: string; pose: Pose; hands: HandMode; targetId?: string; gesture?: string }
    if (args.seat || args.targetId) seats.value = (args.seat ?? args.targetId)!
    const base = { v: 1, id: crypto.randomUUID(), actorId: 'aiCompanion', op }
    const data =
      op === 'sit'
        ? { seat: place().d.ref, style: 'composed' }
        : op === 'cancel'
          ? { requestId: director.pending ?? 'none' }
          : args
    const intent = motionIntent.parse({ ...base, ...data })
    const result = await director.submit(
      intent,
      op === 'sit' ? { pose: args.pose, hands: args.hands } : undefined,
    )
    if (result.reason && result.reason !== 'cancelled')
      throw Error(
        result.reason === 'unreachable'
          ? '通道被挡住了。请先移开障碍物。'
          : result.reason === 'standRequired'
            ? '播放全身动作请先起身。'
            : result.reason === 'busy'
              ? '动作还在进行，请稍候或先停下。'
              : result.reason === 'assetMissing'
                ? '动作资源未就绪，请检查本机资源。'
                : '当前状态无法执行这项动作。',
      )
    reframeClip = op === 'clip'
    if (op === 'pose' || op === 'swap') look(view === 'wide' ? 'full' : view)
    notify(
      (
        {
          sit: '走向' + place().d.title + '，落座后保持姿态。',
          pose: '正在调整坐姿。',
          swap: '先抬手，再换腿。',
          stand: '收腿起身。',
          walk: '正在走近。',
          gesture: '正在回应。',
          clip: '正在表演。',
          cancel: '已停下。',
        } as Record<string, string>
      )[op],
    )
    return result
  }
  return {
    group,
    draw: refreshPacks,
    effect,
    look,
    close: () => {
      director.follow = undefined
    },
  }
}
