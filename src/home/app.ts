import { defaultOrbit, project } from '../spatial/interior'
import { SpatialStage } from '../spatial/stage'
import { LocalNarrator } from '../spatial/voice'
import type { Change, Review } from '../spatial/space-contract'
import type { MotionFrame } from '../spatial/motion'
import { resource, embedded } from '../spatial/assets'
import { arrange, initial, LocalSessions, type RoomSession } from './session'
import { shot, hostSpot } from './frame'
import { type UI, type SiteView, cm, clamp } from './context'
import {
  $,
  btn,
  bind,
  button,
  clearNotice,
  el,
  errorText,
  hide,
  init,
  label,
  notice,
  panel,
  pressed,
  report,
  safely,
  tiny,
} from './ui'
import { basket, compare, prepareShelf, shelf, showDetails, bindShelf } from './catalogue'
import { guidePins, pins, priceTag } from './pins'
import { toolPanel, ledger, toolsOnStage } from './author'
import { limits, sourcePanel, roomPanel } from './imports'
import {
  confirmText,
  guidePanel,
  inspectAisle,
  layoutPanel,
  looseObstructions,
  more,
  onFloor,
  parts,
  prompts,
  request,
  restorePiece,
  smallMove,
  turn,
} from './actions'
import { gestures } from './gestures'
import { label as itemName } from './selection'
const start = performance.now()
const params = new URLSearchParams(location.search)
const fresh = params.has('fresh')
const backend =
  params.get('backend') === 'cpu' ? 'cpu' : params.get('backend') === 'gpu' ? 'gpu' : 'auto'
const storage = new LocalSessions()
const narrator = new LocalNarrator(params.has('diagnostics') && params.has('muteVoice'))
let voice = false
const stageNode = $('stage')
const ratio = () => stageNode.clientWidth / stageNode.clientHeight
let pending: Review | undefined
let layoutRevision = 0
let lastGeometry = ''
let dialogueTimer = 0
let order = 0
let drawId = 0
let lastPhase = ''
let guidance: { revision: number; message: string; spoken: boolean } | undefined
let firstPerson = true
type Entrance = {
  stage: SpatialStage
  frame: number
  revision: number
  action: Parameters<UI['agent']>[0]
  owner: number
  timer: number
}
let entrance: Entrance | undefined
function cancelEntrance() {
  if (entrance) window.clearTimeout(entrance.timer)
  entrance = undefined
}
let lastReceipt = ''
let committing = false
let endClean = false
let ui: UI
let handle: ReturnType<typeof gestures>
const persist = () => {
  if (params.get('persist') !== 'off')
    void storage.save(ui.session).catch(() => notice('浏览器未能保存本次更改', true))
}
const current = () => ui.session.world
const quiet = () => {
  window.clearTimeout(dialogueTimer)
  narrator.cancel()
  ui?.stage?.hush()
  hide('dialogue')
  if (guidance?.spoken && ui?.stage?.motion?.phase === 'standing') guidance = undefined
}
function draw(motion = false) {
  if (ui.mode === 'list') return
  const { stage, session } = ui
  const face = ui.mode === 'face' ? stage.person?.eyes : undefined
  const spec = shot(session.home, ui.view, ui.orbit, ui.visible, ratio(), face)
  if (face) spec.attentive = !matchMedia('(prefers-reduced-motion: reduce)').matches
  if (document.body.classList.contains('clean')) spec.guides = false
  drawId = stage.show(spec, layoutRevision, motion, ui.visible)
  label('resetView', Math.round(ui.orbit.zoom * 100) + '%')
}
function syncGeometry() {
  const l = current().state.layout
  const geometry = JSON.stringify([
    l.objects.map((o) => [o.id, o.pose]),
    l.parts,
    ui.view.room,
    ui.session.home.error,
    ui.session.home.photo,
  ])
  if (geometry !== lastGeometry) {
    if (lastGeometry) {
      quiet()
      guidance = undefined
      cancelEntrance()
    }
    lastGeometry = geometry
    layoutRevision++
  }
}
function panelLocked(active: boolean) {
  if (committing === active) return
  committing = active
  for (const id of ['pair', 'rules', 'request', 'shelf']) {
    $(id).inert = active
  }
  $('viewport').inert = active
}
function quick() {
  const q = $('quick')
  q.replaceChildren()
  const add = (title: string, fn: () => unknown, kind?: Parameters<typeof button>[3], cls = '') => {
    const b = button(title, fn, cls, kind)
    q.append(b)
    return b
  }
  const split = () => q.append(el('i'))
  const mode = ui.mode
  if (pending) {
    add('取消', () => cancelPreview(), 'X')
    split()
    const b = add(
      pending.change.op === 'restore' ? '恢复布局' : '采用摆位',
      () => {
        const next = pending!
        if (current().revision !== next.revision) {
          cancelPreview()
          throw Error('布局已变化，原建议已过期')
        }
        ui.commit(next)
        notice('已采用，可撤销')
      },
      'Check',
      'strong',
    )
    b.id = 'adopt'
  } else if (mode === 'face') {
    add('回客厅', () => ui.show('room'), 'ArrowLeft')
    add('笑一个', () => ui.say('当然。这样摆，客厅看起来更开阔了。', 'delighted'), 'Smile')
    add('聊聊', () => guidePanel(ui), 'MessageCircle')
  } else if (mode === 'inspect') {
    add('回客厅', () => ui.show('room'), 'ArrowLeft')
    add(
      '看背面',
      () => {
        ui.orbit.angle += Math.PI
        draw()
      },
      'RotateCw',
    )
    add('商品', () => showDetails(ui, ui.focus().item.key), 'Sofa')
    if (ui.view.focus?.item.priceFen !== undefined) add('选购', toggleBasket, 'ShoppingBag', 'strong')
  } else if (ui.part) {
    add(
      '放地上',
      () => {
        onFloor(ui)
        ui.part = undefined
        ui.refresh()
      },
      'ArrowUpRight',
    )
    q.append(tiny('旋转部件', () => turn(ui, 1), 'RotateCw'))
    add('归位', () => restorePiece(ui), 'RefreshCcw')
    add(
      '放下',
      () => {
        ui.part = undefined
        ui.refresh()
      },
      'Check',
    )
  } else if (ui.view.focus) {
    add('摆位', () => layoutPanel(ui), 'Move3d')
    add('拆垫', () => parts(ui), 'Hand')
    split()
    q.append(
      tiny('左转 15°', () => turn(ui, -1), 'RotateCcw'),
      tiny('右转 15°', () => turn(ui, 1), 'RotateCw'),
    )
    split()
    add('细看', () => ui.show('inspect'), 'ZoomIn')
    if (innerWidth > 760) add('新工具', () => toolPanel(ui), 'Sparkles')
  } else add('从下方选择商品', () => sourcePanel(ui), 'Globe2')
  const hint = pending
    ? confirmText(ui)
    : ui.part
      ? '拖动部件，或点选落点'
      : mode === 'inspect'
        ? '拖动旋转 · 滚轮缩放'
        : mode === 'plan'
          ? '拖动试摆 · 查看通道'
          : mode === 'face'
            ? '拖动改变观察角度'
            : ui.multi
              ? '从下方点选，可在房间里同时摆放'
              : '拖动沙发或林岚 · 长按取垫 · 拖空白环看'
  label('touchHint', hint)
}
function controls() {
  const isList = ui.mode === 'list'
  document.body.classList.toggle('reading', isList)
  hide('comparison', !isList)
  for (const id of ['room', 'plan', 'list']) pressed(btn(id), id === ui.mode)
  btn('undo').disabled = !current().canUndo
  btn('redo').disabled = !current().canRedo
  const room = ui.session.home
  const span = btn('photo').querySelector('span')!
  span.textContent = room.label + ' · ' + room.room.w + ' × ' + room.room.d + ' m'
  if (isList) compare(ui)
  shelf(ui)
  priceTag(ui)
  toolsOnStage(ui)
  quick()
}
function refresh() {
  ui.view = current().project()
  if (ui.part && ui.view.focus?.id !== ui.part.id) ui.part = undefined
  if (!ui.view.focus && ui.mode === 'inspect') {
    ui.mode = 'room'
    ui.orbit = defaultOrbit()
  }
  syncGeometry()
  controls()
  draw()
}
function cancelPreview() {
  pending = undefined
  panelLocked(false)
  refresh()
}
function commit(c: Change | Review) {
  const world = current()
  if (guidance) {
    guidance = undefined
    quiet()
    layoutRevision++ // invalidate the guide timeline even when non-geometric facts change
  }
  const review = 'after' in c ? c : world.preview(c)
  world.adopt(review)
  clearNotice()
  pending = undefined
  panelLocked(false)
  if (review.change.op === 'rules') ui.session.options = arrange(ui.session)
  if (review.change.op !== 'focus')
    lastReceipt = review.summary + (review.examined ? ' · ' + review.examined + ' 个候选' : '')
  persist()
  refresh()
}
function show(mode: SiteView) {
  if (mode === 'face' && !ui.stage.person) throw Error('导购还没有准备好')
  if (mode === 'inspect' && !ui.view.focus) throw Error('请先试摆一件商品')
  cancelEntrance()
  if (guidance) layoutRevision++
  guidance = undefined
  clearNotice()
  pending = undefined
  panelLocked(false)
  ui.part = undefined
  ui.mode = mode
  ui.orbit = defaultOrbit(mode === 'inspect' ? 'inspect' : mode === 'plan' ? 'plan' : 'room')
  quiet()
  refresh()
}
function toggleBasket() {
  const id = ui.focus().id
  const include = !current().state.basket.some((row) => row.id === id)
  ui.commit({ op: 'basket', id, include })
  notice(include ? '已加入本机购物篮' : '已从购物篮移除')
}
function choose(key: string) {
  const f = ui.session.options.find((row) => row.key === key)
  if (!f?.spot) {
    showDetails(ui, key)
    return
  }
  const spot = ui.multi ? undefined : f.spot
  const review = current().preview({ op: ui.multi ? 'add' : 'trial', key, pose: spot })
  ui.part = undefined
  if (ui.mode !== 'plan') {
    ui.mode = 'room'
    ui.orbit = defaultOrbit()
  }
  commit(review)
  if (f.status === 'aside') notice('这款超出预算，仍可单独试摆')
  if (f.status === 'unpriced') notice('这款商品价格或币种待核实，不能加入购物篮')
}
function confirm(review: Review) {
  if (guidance) {
    guidance = undefined
    quiet()
    layoutRevision++
  }
  if (ui.mode !== 'room' && ui.mode !== 'plan') ui.show('room')
  ui.part = undefined
  pending = review
  panelLocked(true)
  ui.view = current().project(review.after)
  controls()
  draw()
  notice(
    '预览 · ' + confirmText(ui) + (review.examined ? ' · 已检查 ' + review.examined + ' 个候选' : ''),
  )
}
function speak(text: string, mood: Parameters<UI['say']>[1] = 'warm') {
  quiet()
  label('sentence', text)
  hide('dialogue', false)
  const seconds = clamp(text.length * 0.15, 3.1, 8)
  if (ui.visible && ui.stage.motion) ui.stage.speak(mood, seconds)
  guidePins(ui)
  dialogueTimer = window.setTimeout(quiet, voice ? 30000 : seconds * 1000 + 950)
  if (voice && ui.visible && ui.stage.motion) {
    try {
      narrator.speak(text, {
        start: () => ui.stage.speak(mood, Math.min(29, Math.max(seconds, text.length * 0.27))),
        word: (word) => ui.stage.syllable(word),
        end: (error) => {
          ui.stage.hush()
          window.clearTimeout(dialogueTimer)
          if (error) {
            notice(error, true)
            voice = false
          }
          dialogueTimer = window.setTimeout(quiet, error ? 4500 : 1100)
        },
      })
    } catch (e) {
      voice = false
      notice(errorText(e), true)
    }
  }
}
function motionUpdate(frame: MotionFrame) {
  stageNode.classList.toggle(
    'with-sitter',
    frame.phase === 'seated' || frame.phase === 'sitting' || frame.phase === 'rising',
  )
  if (lastPhase !== frame.phase) {
    const prev = lastPhase
    lastPhase = frame.phase
    if (frame.phase === 'pointing' && guidance && !guidance.spoken) {
      const known = guidance
      known.spoken = true
      queueMicrotask(() => {
        if (
          guidance === known &&
          current().revision === known.revision &&
          ui.stage.motion?.phase === 'pointing'
        )
          speak(known.message, 'concerned')
      })
    }
    if (frame.phase === 'standing' && guidance?.spoken && $('dialogue').hidden) guidance = undefined
    if (prev === 'sitting' && frame.phase === 'seated' && frame.target) {
      const known = frame.target
      queueMicrotask(() => {
        if (ui.stage.motion?.target === known)
          speak('这处坐面约 ' + cm(known.surface.y) + ' 厘米高。你可以转到侧面看看脚下的空间。', 'warm')
      })
    }
  }
  guidePins(ui)
  if (entrance) queueMicrotask(resumeEntrance)
}
function resumeEntrance() {
  const next = entrance
  if (!next) return
  if (
    ui.stage !== next.stage ||
    ui.mode !== 'room' ||
    !ui.visible ||
    current().revision !== next.revision ||
    pending
  ) {
    cancelEntrance()
    return
  }
  if (!ui.stage.motion || ui.stage.frame?.revision !== drawId || drawId < next.frame) return
  cancelEntrance()
  safely(() => performAction(next.action, next.owner))
}
function guideAct(action: Parameters<UI['agent']>[0], owner?: number) {
  cancelEntrance()
  guidance = undefined
  if (ui.mode !== 'room') ui.show('room')
  if (!ui.visible) ui.present(true)
  quiet()
  const loose = action === 'point' ? looseObstructions(ui)[0] : undefined
  const conflict = ui.view.rows.find((r) => r.blocked)
  if (action === 'point' && !loose && !conflict) {
    speak('当前家具和地上部件没有发现侵入预留通道。房间的固定障碍仍需另外检查。', 'explain')
    return
  }
  const subject = action === 'point' ? (loose?.row ?? conflict) : ui.view.focus
  const plannedAction = loose ? (`point-part:${loose.binding.index}` as const) : action
  if (!subject && action === 'sit') throw Error('房间里还没有可试坐的沙发')
  const target = owner ?? subject?.actor.owner ?? 1
  if (ui.stage.frame?.revision === drawId && ui.stage.motion)
    return performAction(plannedAction, target)
  // CPU frames and the first skinned asset can arrive independently. A
  // single intent survives their order, but never a scene change or a retry.
  const timer = window.setTimeout(() => {
    cancelEntrance()
    notice('导购还没有就绪，这次指令未执行', true)
  }, 12000)
  entrance = {
    action: plannedAction,
    owner: target,
    stage: ui.stage,
    frame: drawId,
    revision: current().revision,
    timer,
  }
}
function performAction(action: Parameters<UI['agent']>[0], owner: number) {
  if (action === 'point' || action.startsWith('point-part:')) {
    const part = action === 'point' ? undefined : Number(action.slice('point-part:'.length))
    const loose =
      part === undefined
        ? undefined
        : looseObstructions(ui).find((v) => v.row.actor.owner === owner && v.binding.index === part)
    const conflict =
      part === undefined ? ui.view.rows.find((r) => r.actor.owner === owner && r.blocked) : loose?.row
    if (!conflict) return speak('布局已变化，请重新检查通道。', 'explain')
    const item = itemName(ui.choice(conflict.item.key).item)
    const matches = ui.view.rows.filter((r) => r.item.key === conflict.item.key)
    const name = matches.length > 1 ? '第 ' + (matches.indexOf(conflict) + 1) + ' 件 ' + item : item
    const label = loose ? name + '的' + loose.label : name
    const margin = loose?.margin ?? conflict.margin
    const message =
      label +
      ' 侵入预留通道约 ' +
      Math.max(1, -cm(margin)) +
      ' 厘米（含测量误差）。' +
      (loose ? '点通道标记，可以手动将这件部件归位。' : '点通道标记可以查看摆位建议，采纳前由你确认。')
    try {
      ui.stage.act(action, owner)
    } catch (error) {
      return speak(
        label +
          '侵入预留通道，暂时无法指示：' +
          errorText(error) +
          '。' +
          (loose ? '点通道标记可以手动归位。' : ''),
        'concerned',
      )
    }
    guidance = { revision: current().revision, message, spoken: false }
    return
  }
  ui.stage.act(action, owner)
}
async function startPerson(s: SpatialStage) {
  try {
    await s.loadGuide()
    if (ui.stage === s && ui.visible && firstPerson) {
      firstPerson = false
      guidePins(ui)
    }
  } catch (e) {
    if (ui.stage === s) {
      cancelEntrance()
      ui.visible = false
      notice('导购未载入 · ' + errorText(e), true, 7300)
      refresh()
    }
  }
}
async function mount(session: RoomSession) {
  if (ui) clearNotice()
  cancelEntrance()
  const seq = ++order
  const stage = new SpatialStage($('viewport'), {
    backend,
    guide: {
      home: hostSpot(session.home),
      geometry: '/guide/lin.fgm',
      texture: ['/guide/lin.png', '/guide/wardrobe.png'],
    },
    onRoom(f) {
      if (seq !== order) return
      if (!ui.ready) ui.ready = performance.now()
      hide('waiting')
      pins(ui, f.camera)
    },
    onGuide(frame) {
      if (seq === order) motionUpdate(frame)
    },
    error: (msg) => {
      if (seq === order) notice(msg, true, 6000)
    },
  })
  if (ui?.stage) ui.stage.stop()
  ui = {
    session,
    stage,
    storage,
    view: session.world.project(),
    mode: 'room',
    orbit: defaultOrbit(),
    visible: params.get('guide') !== 'off',
    multi: false,
    start,
    ready: ui?.ready ?? 0,
    ledger: ui?.ledger ?? [],
    choice(key) {
      const v = ui.session.choices.find((c) => c.item.id === key)
      if (!v) throw Error('商品不在当前来源内')
      return v
    },
    focus() {
      const focus = ui.view.focus
      if (!focus) throw Error('请先选择一个物件')
      return focus
    },
    commit,
    choose,
    confirm,
    refresh,
    show,
    preview(review) {
      if (pending) return
      if (guidance) {
        guidance = undefined
        quiet()
        layoutRevision++
        if (ui.stage.motion) safely(() => ui.stage.act('stop', 0))
      }
      ui.view = current().project(review?.after)
      priceTag(ui)
      draw(!!review)
    },
    take(id, index) {
      if (ui.view.focus?.id !== id) commit({ op: 'focus', id })
      ui.part = { id, index }
      refresh()
      notice('已拿起，拖放到地板或另一张沙发上', false, 1840)
    },
    change(next) {
      quiet()
      pending = undefined
      panelLocked(false)
      void mount(next).then(persist).catch(report)
    },
    agent: guideAct,
    say: speak,
    voice: () => voice,
    toggleVoice: () => {
      if (!voice && !narrator.available) throw Error('没有可用的本地普通话语音，请继续使用字幕')
      voice = !voice
      if (voice) speak('你好，我是林岚。我们来试试这张沙发吧。', 'warm')
      else quiet()
    },
    present(visible) {
      if (!visible) {
        cancelEntrance()
        guidance = undefined
      }
      ui.visible = visible
      if (!visible && ui.mode === 'face') ui.show('room')
      if (visible && !stage.assets) void startPerson(stage)
      quiet()
      refresh()
    },
  }
  hide('waiting', false)
  await stage.start(session.pixels)
  if (seq !== order) {
    stage.stop()
    return
  }
  prepareShelf(ui)
  lastPhase = ''
  lastGeometry = ''
  refresh()
  if (ui.visible) void startPerson(stage)
}
function historyChange(redo: boolean) {
  clearNotice()
  if (pending) cancelPreview()
  if (handle.active()) handle.cancel()
  if (!(redo ? current().redo() : current().undo())) return
  ui.part = undefined
  ui.session.options = arrange(ui.session)
  persist()
  refresh()
}
function zoom(amount: number) {
  ui.orbit.zoom = clamp(ui.orbit.zoom * amount, 0.72, 7)
  draw()
}
function clean(active: boolean) {
  endClean = active
  document.body.classList.toggle('clean', active)
  hide('exitClean', !active)
  requestAnimationFrame(() => draw())
}
function attach() {
  bindShelf()
  handle = gestures(
    new Proxy({} as UI, {
      get: (_, key) => Reflect.get(ui, key),
      set: (_, key, v) => Reflect.set(ui, key, v),
    }),
    draw,
    () => guidePanel(ui),
    quiet,
  )
  let dwell = 0
  $('viewport').addEventListener('pointermove', (e) => {
    window.clearTimeout(dwell)
    if (
      e.buttons ||
      !ui.visible ||
      ui.mode !== 'room' ||
      pending ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return
    const v = $('viewport').getBoundingClientRect()
    const p = { x: (e.clientX - v.x) / v.width, y: (e.clientY - v.y) / v.height }
    dwell = window.setTimeout(() => {
      if (
        handle.active() ||
        panel.open ||
        !ui.stage.person ||
        ui.mode !== 'room' ||
        pending ||
        !ui.visible
      )
        return
      if (ui.stage.hitsGuide(p)) {
        const c = ui.stage.frame?.camera
        if (c) ui.stage.attend({ x: c.x, y: c.y, z: c.z })
        return
      }
      const hit = ui.stage.hit(p)
      const obj = ui.view.rows.find((r) => r.actor.owner === hit?.owner)
      if (obj) ui.stage.attend({ ...obj.object.pose, y: obj.actor.model.height * 0.6 })
    }, 210)
  })
  bind('prompts', () => prompts(ui))
  $<HTMLFormElement>('request').onsubmit = (e) => {
    e.preventDefault()
    const input = $<HTMLInputElement>('intent')
    safely(() => request(ui, input.value))
    input.blur()
  }
  bind('ledger', () => ledger(ui))
  bind('basket', () => basket(ui))
  bind('buy', toggleBasket)
  bind('details', () => showDetails(ui, ui.focus().item.key))
  bind('more', () => more(ui))
  for (const mode of ['room', 'plan', 'list'] as const) bind(mode, () => ui.show(mode))
  bind('source', () => sourcePanel(ui))
  bind('rules', () => limits(ui))
  bind('photo', () => roomPanel(ui))
  bind('undo', () => historyChange(false))
  bind('redo', () => historyChange(true))
  bind('pair', () => {
    ui.multi = !ui.multi
    pressed(btn('pair'), ui.multi)
    quick()
    notice(ui.multi ? '下一件会放在现有家具旁' : '下一件会替换当前试摆')
  })
  bind('part', () => {
    ui.part = undefined
    refresh()
  })
  bind('talk', () => guidePanel(ui))
  bind('quiet', quiet)
  bind('sit', () => {
    const phase = ui.stage.motion?.phase
    ui.agent(phase === 'seated' ? 'stand' : phase === 'standing' ? 'sit' : 'stop')
  })
  bind('status', () => inspectAisle(ui))
  bind('out', () => zoom(1 / 1.16))
  bind('in', () => zoom(1.16))
  bind('resetView', () => {
    ui.orbit = defaultOrbit(ui.orbit.mode)
    draw()
  })
  bind('clean', () => clean(true))
  bind('exitClean', () => clean(false))
  window.addEventListener('keydown', (e) => {
    if (panel.open || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)
      return
    const key = e.key.toLowerCase()
    if (key === 'escape') {
      if (handle.active()) {
        handle.cancel()
        return
      }
      if (endClean) clean(false)
      else if (pending) cancelPreview()
      else if (ui.part) {
        ui.part = undefined
        refresh()
      } else if (ui.mode !== 'room') ui.show('room')
      else quiet()
      return
    }
    if (e.metaKey || e.ctrlKey) {
      if (key === 'z') {
        e.preventDefault()
        historyChange(e.shiftKey)
      }
      return
    }
    if (pending || handle.active() || ui.mode === 'list') return
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'q', 'e', '+', '-'].includes(key)) {
      e.preventDefault()
      safely(() => {
        if (key === '+' || key === '-') return zoom(key === '+' ? 1.1 : 1 / 1.1)
        const x = key === 'arrowleft' ? -1 : key === 'arrowright' ? 1 : 0,
          z = key === 'arrowup' ? 1 : key === 'arrowdown' ? -1 : 0
        if (ui.mode === 'face') {
          ui.orbit.slide = clamp(
            ui.orbit.slide + (x || (key === 'q' ? -1 : key === 'e' ? 1 : 0)) * 0.18,
            -0.74,
            0.74,
          )
          ui.orbit.panY = clamp(ui.orbit.panY + 0.06 * z, -0.52, 0.52)
          draw()
        } else if (ui.mode === 'inspect') {
          ui.orbit.angle += (x || (key === 'q' ? -1 : key === 'e' ? 1 : 0)) * 0.22
          ui.orbit.pitch = clamp(ui.orbit.pitch + 0.07 * z, -0.2, 1.36)
          draw()
        } else if (key === 'q' || key === 'e') turn(ui, key === 'q' ? -1 : 1)
        else smallMove(ui, x * (e.shiftKey ? 0.2 : 0.05), z * (e.shiftKey ? 0.2 : 0.05))
      })
    }
  })
  let previous = ratio()
  new ResizeObserver(() => {
    const r = ratio()
    if (Math.abs(previous - r) < 0.003) return
    previous = r
    controls()
    draw()
  }).observe(stageNode)
  if (params.has('diagnostics')) {
    const expose = () => ({
      frame: ui.stage.frame,
      stats: ui.stage.stats,
      revision: current().revision,
      issued: drawId,
      mode: ui.mode,
      ready: ui.ready - ui.start,
      idle: ui.stage.idle,
      view: ui.view,
      world: current().state,
      part: ui.part,
      receipt: lastReceipt,
      motion: ui.stage.motion,
      person: ui.stage.person,
      offers: ui.session.options,
      proposals: pending?.summary,
      storage: storage.status,
      ledger: ui.ledger,
      focus: ui.view.focus?.id,
      voice: { enabled: voice, speaking: narrator.speaking, available: !!narrator.available },
    })
    Object.defineProperty(window, 'formaRoom', {
      value: Object.freeze({
        inspect: () => structuredClone(expose()),
        occlusion: (p: { x: number; y: number }) => ui.stage.occlusion(p),
        pick: (p: { x: number; y: number }) => ui.stage.hit(p),
        project: (p: { x: number; y: number; z: number }) =>
          ui.stage.frame ? project(ui.stage.frame.camera, p) : undefined,
      }),
    })
  }
}
async function run() {
  init()
  if (embedded) {
    const logo = document.querySelector<HTMLImageElement>('#brand img')!
    logo.src = resource('/forma.svg')
    $('brand').setAttribute('href', '#')
  }
  let session: RoomSession | undefined
  if (!fresh && params.get('persist') !== 'off') {
    try {
      session = await storage.load()
    } catch (e) {
      notice('未载入旧方案 · ' + errorText(e), true, 5800)
    }
  }
  await mount(session ?? (await initial()))
  attach()
}
void run().catch((e) => {
  hide('waiting', false)
  label('waiting', '无法准备客厅 · ' + errorText(e))
  report(e)
})
