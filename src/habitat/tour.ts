/** The tour is a sequence of user actions, not frames. One timer wakes the
 * next cue. Only the live stage schedules frames, and only during motion. */
export const story = [
  [0, 'table', '这行相机，能让书房下雨吗？'],
  [1900, 'enter', '每一行，都成了桌上的实物。'],
  [5900, 'balance', '相机上秤，超出预算 3,400 元。'],
  [9000, 'window', '从暗处扫向窗外，看曝光追上来。'],
  [13200, 'clean', '同一个机位，先看标准 3D。'],
  [15700, 'real', '换回实拍镜头，留意窗光和木纹。'],
  [18800, 'wide', '现在，由你决定雨什么时候停。'],
  [21500, 'law', '写下条件，结余超过三千就放晴。'],
  [25700, 'proof', '小于、等于、大于，逐组离线验算。'],
  [30300, 'accept', '采纳规则。相机还在，雨还没停。'],
  [33800, 'remove', '移下相机，结余变成 7,400 元。'],
  [37100, 'harvest', '雨停了，窗外多了一颗柿子。'],
  [40500, 'return', '如果留下相机呢？'],
  [43000, 'doors', '同一间书房，两种未来。'],
  [46100, 'orbit', '看两架铜秤，和窗外不同的光。'],
  [49600, 'align', '两个未来可以交换物件。'],
  [51900, 'book', '先在 B 里把书稿归架。'],
  [54400, 'carry', '再把 A 的相机迁入 B。'],
  [56400, 'mix', '未来 C 留下相机，也完成了书稿。'],
  [60400, 'adopt', '选定 C，整间书房一起改变。'],
  [64000, 'undo', '撤销一次，回到分叉前。'],
  [67600, 'studio', '换到现代画室，账目一分没变。'],
  [71900, 'sprint', '同一架秤，也能称研发工作量。'],
  [75500, 'inspect', '打开透视台，看看实时渲染开销。'],
  [79800, 'source', '40 行声明，定义一个 Sprint 看板。'],
  [83500, 'idle', '镜头停稳，再看静止重绘次数。'],
  [87000, 'end', '轮到你了。试试自己的表格。'],
] as const
export type TourCue = (typeof story)[number][1]
type Phase = 'idle' | 'playing' | 'interrupted' | 'finished'
type Run = { start: number; cursor: number; cancel?: () => void }
export type TourState = { phase: Phase; cue: TourCue | ''; elapsed: number; caption: string }
type Clock = { now: () => number; after: (ms: number, wake: () => void) => () => void }
const wall: Clock = {
  now: () => performance.now(),
  after(ms, wake) {
    const id = setTimeout(wake, ms)
    return () => clearTimeout(id)
  },
}
const idle: TourState = { phase: 'idle', cue: '', elapsed: 0, caption: '' }

export function liveTour(
  apply: (cue: TourCue) => void,
  publish: (state: TourState) => void,
  fail: (error: unknown) => void,
  clock: Clock = wall,
) {
  let active: Run | undefined
  let state = idle
  const read = (): TourState => ({
    ...state,
    elapsed: active ? clock.now() - active.start : state.elapsed,
  })
  function stop(next: 'idle' | 'interrupted') {
    if (!active && next === 'interrupted') return
    const previous = read()
    const old = active
    active = undefined
    old?.cancel?.()
    state = next === 'idle' ? idle : { ...previous, phase: next, caption: '已交给你操作' }
    publish(read())
  }
  function advance(run: Run) {
    if (run !== active) return
    const [, cue, caption] = story[run.cursor]
    state = { phase: 'playing', cue, caption, elapsed: clock.now() - run.start }
    try {
      apply(cue)
      if (run !== active) return
      const next = story[++run.cursor]
      if (!next) {
        active = undefined
        state = { ...state, phase: 'finished' }
      } else {
        run.cancel = clock.after(Math.max(0, next[0] - (clock.now() - run.start)), () => advance(run))
      }
      publish(read())
    } catch (error) {
      stop('interrupted')
      fail(error)
    }
  }
  return {
    play() {
      active?.cancel?.()
      active = { start: clock.now(), cursor: 0 }
      advance(active)
    },
    interrupt: () => stop('interrupted'),
    exit: () => stop('idle'),
    read,
  }
}
