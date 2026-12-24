import { Armchair, ArrowUpRight, RotateCw, ShoppingBag, Undo2, X } from 'lucide'
import { button, el, entry, facts, feedback, sheet, close } from './controls'
import { type studioView, number } from './viewport'
import type { ApplicationView } from '../composer/studio'
import type { ProjectAction } from '../composer/application'
import { characterGoal } from '../composer/world-actions'
import { movable, type Projected } from '../spatial/layout'
import { partLabel } from '../spatial/upholstery'
import type { Tool } from '../spatial/program'

type Callbacks = {
  current: () => ApplicationView
  stage: ReturnType<typeof studioView>['stage']
  apply: (change: ProjectAction) => void
  select: (id: string) => void
  done: () => void
}
const yuan = (fen: number) => '¥' + number(fen / 100)
const namedState = (key: string) => (key === 'clearChecks' ? '通道检查通过' : key)
const events: Record<Tool['event'], string> = {
  move: '移动时',
  drop: '放下部件时',
  basket: '购物篮变化时',
  change: '状态变化时',
  tick: '计时',
  click: '点击时',
}
export function toolSummary(t: Tool) {
  const on = t.event === 'tick' ? '每 ' + t.intervalSec + ' 秒' : events[t.event]
  const action = {
    remember: '保留最近 ' + t.limit + ' 个布局',
    show: '显示 ' + t.value + ' ' + t.unit,
    propose: '提议可用位置',
    deny: t.reason,
    set: '写入 ' + t.targetField + ' = ' + t.value,
    state: '记录 ' + t.targetState + ' = ' + t.value,
  }[t.action]
  return on + '，' + (t.when === '1' ? '' : '当 ' + t.when + '，') + action
}
export function sceneFacts(app: ApplicationView) {
  const scene = app.view(),
    room = app.definition.room
  const pairs: [string, string][] = [
    ['房间', number(room.w) + ' × ' + number(room.d) + ' m'],
    ['通道', number(room.clearance) + ' m · ' + (scene.clear ? '可通行' : '请检查布局')],
    ...scene.rows.map(
      (r) =>
        [
          r.item.name,
          (r.item.priceFen === undefined ? '展示' : yuan(r.item.priceFen)) +
            ' · ' +
            r.actor.model.pieces.length +
            ' 个部件',
        ] as [string, string],
    ),
  ]
  if (app.state.budgetFen) pairs.push(['预算', yuan(app.state.budgetFen)])
  for (const person of app.characters) pairs.push([person.role || '人物', person.name])
  for (const [key, value] of Object.entries(app.state.states ?? {}))
    pairs.push([namedState(key), number(value)])
  for (const tool of app.state.tools) pairs.push([tool.def.title, toolSummary(tool.def)])
  return facts(pairs)
}
export function roomControls(o: Callbacks) {
  function basket(id: string) {
    const include = !o.current().state.basket.some((b) => b.id === id)
    o.apply({ op: 'basket', id, include })
    const { totalFen } = o.current().view()
    feedback((include ? '已加入购物篮' : '已从购物篮移出') + ' · 合计 ' + yuan(totalFen))
  }
  function list() {
    const app = o.current(),
      scene = app.view()
    const priced = scene.rows.some((r) => r.item.priceFen !== undefined)
    const rows: HTMLElement[] = []
    for (const r of scene.rows) {
      const line = el('div', undefined, 'roomLine')
      const price = r.item.priceFen
      line.append(
        entry(
          r.item.name,
          [
            price === undefined ? '仅展示' : yuan(price),
            r.fits && !r.loose ? '位置合适' : '请调整位置',
          ].join(' · '),
          () => {
            close()
            o.select(r.id)
          },
        ),
      )
      if (price !== undefined)
        line.append(
          button(app.state.basket.some((b) => b.id === r.id) ? '从篮中移出' : '加入购物篮', () => {
            basket(r.id)
            list()
          }),
        )
      rows.push(line)
    }
    if (priced)
      rows.push(
        facts([
          ['购物篮合计', yuan(scene.totalFen)],
          ...(app.state.budgetFen ? [['预算', yuan(app.state.budgetFen)] as [string, string]] : []),
        ]),
      )
    rows.push(
      el(
        'p',
        '只在本机试摆和计价。拖动抱枕或坐垫可以拆下，拖动底座或按住 Shift 拖动可移动整件。',
        'note',
      ),
    )
    sheet(priced ? '房间与购物篮' : '陈列清单', ...rows)
  }
  function characterPanel(div: HTMLElement, id: string) {
    const app = o.current(),
      person = app.characters.find((c) => c.id === id)
    if (!person) return
    div.hidden = false
    const message = el('div', undefined, 'speech')
    message.append(el('strong', person.name), el('span', person.currentLine))
    div.append(message)
    const host = app.view().rows.find((r) => r.item.model?.pieces.some((p) => p.role === 'seat'))
    if (person.canSit && host && !person.sittingOn) div.append(sitButton(host, id))
    if (person.canWalk !== false)
      div.append(
        button(person.sittingOn ? '起身走开' : '换个位置', () => {
          const { w, d } = app.definition.room
          const spot = person.sittingOn
            ? person.pose
            : { x: person.livePose.x > w / 2 ? w * 0.17 : w * 0.82, z: d * 0.68 }
          o.apply(characterGoal(o.current(), id, spot))
        }),
      )
    div.append(button('看近景', () => o.stage.focusCharacter(id), ArrowUpRight))
    const end = button('', o.done, X)
    end.setAttribute('aria-label', '结束交谈')
    div.append(end)
  }
  function sitButton(row: Projected, id: string) {
    return button(
      '试坐',
      () => {
        const goal = characterGoal(o.current(), id, { sit: row.id })
        o.apply(goal)
        feedback('已选定试坐位置')
      },
      Armchair,
    )
  }
  function objectPanel(div: HTMLElement, id: string) {
    const app = o.current(),
      row = app.view().rows.find((r) => r.id === id)
    if (!row) return
    const price = row.item.priceFen
    if (price !== undefined) {
      div.append(
        el('span', yuan(price), 'roomPrice'),
        button(
          app.state.basket.some((b) => b.id === row.id) ? '移出购物篮' : '加入购物篮',
          () => basket(row.id),
          ShoppingBag,
          'primary',
        ),
      )
    }
    const person = app.characters.find((c) => c.canSit && !c.sittingOn)
    if (person && row.actor.model.pieces.some((p) => p.role === 'seat'))
      div.append(sitButton(row, person.id))
    const rotate = button(
      '转向',
      () =>
        o.apply({
          op: 'move',
          id,
          pose: { ...row.object.pose, yaw: row.object.pose.yaw + Math.PI / 4 },
        }),
      RotateCw,
    )
    const fixed = !!row.item.fixedPose
    if (fixed) div.append(el('span', '位置固定', 'note'))
    else if (row.item.fixedYaw === undefined) div.append(rotate)
    else div.append(el('span', '朝向固定', 'note'))
    const displaced = app.state.layout.parts.filter((p) => p.id === id)
    const model = row.item.model!
    if (displaced.length)
      div.append(button('归位 ' + displaced.length + ' 件', () => o.apply({ op: 'return', id }), Undo2))
    if (!fixed && app.definition.movement?.allowParts !== false && model.pieces.some(movable))
      div.append(
        button('部件', () => {
          sheet(
            row.item.name + ' · 可移动部件',
            el('p', '直接在画面中拖动部件，或从这里拆下。价格仍按整件计算。', 'note'),
            ...model.pieces.flatMap((piece, index) => {
              if (!movable(piece)) return []
              const away = displaced.find((p) => p.index === index)
              return [
                entry(partLabel(model, index), away ? '放回原位' : '取下放到旁边', () => {
                  if (away) o.apply({ op: 'return', id, index })
                  else {
                    const { pose } = row.object,
                      room = app.definition.room
                    const margin = Math.hypot(piece.w, piece.d) / 2 + 0.04
                    const snap = (n: number, max: number) => Math.min(max - margin, Math.max(margin, n))
                    o.apply({
                      op: 'drop',
                      id,
                      index,
                      x: snap(pose.x + model.shape.w / 2 + margin, room.w),
                      z: snap(pose.z + model.shape.d * 0.6, room.d),
                      yaw: pose.yaw,
                      flat: 'auto',
                      host: null,
                    })
                  }
                  close()
                }),
              ]
            }),
          )
        }),
      )
  }
  return { list, characterPanel, objectPanel }
}
